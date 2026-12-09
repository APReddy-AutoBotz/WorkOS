import {expectedMigrationsFrom, includeReleaseGrant, retentionPermissionKeys} from './support/expected-migrations.mjs';
import {expectedMilestoneUpgradeSnapshot} from './support/milestone-upgrade-expectations.mjs';
import { mkdtemp, mkdir, copyFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runMigrations } from '../server/migrate.mjs';
import { recordAuditEvent } from '../server/modules/audit/audit-record.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  commercialServerDir,
  withCommercialDatabase,
  withCommercialMigrationsThrough,
  migrateCommercialDatabase,
  withCommercialApi,
} from './support/commercial-drafting-test.mjs';
import { seedWorkApproval, readApprovalOwner } from './support/work-approval-test.mjs';
import {
  grantAmendmentPermissions,
  createAmendmentHierarchy,
} from './support/commercial-amendments-test.mjs';
import { shiftCapacityDate as shift } from '../shared/worker-capacity.mjs';
const ok = (v, n = 200) => {
  assert.equal(v.status, n, JSON.stringify(v.body));
  return v.body;
};
async function recordLegacyAction(pool, draft, ids, today) {
  const client = await pool.connect();
  const templateId = randomUUID(), eventId = randomUUID();
  const {organization_id: organizationId, legal_entity_id: legalEntityId} = (await client.query(
    'select organization_id,legal_entity_id from invoice_draft_batches where id=$1', [draft.id]
  )).rows[0];
  const req = {
    user: {sub:ids.requester.id, activeRole:'Admin', username:ids.requester.username},
    organizationScope: {organizationId, legalEntityId},
  };
  const context = fields => client.query("select set_config('workos.invoice_action_context',$1,true)", [
    JSON.stringify({...req.organizationScope, actorId:req.user.sub, activeRole:req.user.activeRole,
      operationId:req.operationId, templateId, ...fields}),
  ]);
  const audit = (action, entityType, entityId, newValue) => recordAuditEvent(client, req, {
    module:'Invoice Action Notice', action, entityType, entityId, newValue, details:'Synthetic original receipt',
  });
  try {
    await client.query('begin');
    req.operationId = randomUUID();
    await context({});
    const definition = {entityType:'InvoiceBatch', engagementId:draft.engagementId, locale:'en-US',
      key:'invoice_batch.action_required', subject:'Review {{sourceRef}}', body:'Inspect {{sourceRef}}.'};
    await client.query(`insert into invoice_action_templates(id,organization_id,legal_entity_id,engagement_id,
      sequence,effective_from,definition,actor_id,active_role,request_id,request_fingerprint,reason,operation_id)
      values($1,$2,$3,$4,1,$5,$6,$7,'Admin',$8,repeat('a',64),'Synthetic earlier template',$9)`,
    [templateId, organizationId, legalEntityId, draft.engagementId, today, definition, ids.requester.id, randomUUID(), req.operationId]);
    await audit('Configure Template','InvoiceActionTemplate',templateId,{templateId,engagementId:draft.engagementId});
    req.operationId = randomUUID();
    await context({eventId,batchId:draft.id});
    const lineageHash = (await client.query('select invoice_batch_lineage_hash($1) as lineage', [draft.id])).rows[0].lineage;
    await client.query(`insert into invoice_action_events(id,organization_id,legal_entity_id,batch_id,template_id,
      event_key,policy_class,trigger_kind,lineage_hash,line_count,locale,title,body,actor_id,active_role,
      request_id,request_fingerprint,reason,operation_id)
      values($1,$2,$3,$4,$5,'invoice_batch.action_required','ACTION_REQUIRED','EMPTY_DRAFT_ASSESSMENT',$6,
        0,'en-US',$7,$8,$9,'Admin',$10,repeat('b',64),'Synthetic earlier assessment',$11)`,
    [eventId, organizationId, legalEntityId, draft.id, templateId, lineageHash, 'Review invoice-batch/' + draft.id,
      'Inspect invoice-batch/' + draft.id + '.', ids.requester.id, randomUUID(), req.operationId]);
    await audit('Assess Empty Draft','InvoiceActionEvent',eventId,{eventId,batchId:draft.id,templateId,lineageHash});
    for (const [userId, reason] of [[ids.manager.id,'invoice_batch_owner'],[ids.requester.id,'finance_preparer']]) {
      const recipientId = randomUUID();
      await client.query(`insert into invoice_action_recipients(id,event_id,user_id,reasons,in_app,channel_decision)
        values($1,$2,$3,$4,true,'Required')`, [recipientId,eventId,userId,[reason]]);
      await client.query(`insert into invoice_action_deliveries(id,recipient_id,channel,status,attempt)
        values($1,$2,'InApp','Delivered',1)`, [randomUUID(),recipientId]);
    }
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}
await withCommercialDatabase(async ({ pool, databaseUrl }) => {
  const dir = await mkdtemp(join(tmpdir(), 'invoice-action-065k-upgrade-'));
  try {
    await mkdir(join(dir, 'migrations'));
    await copyFile(join(commercialServerDir, 'schema.sql'), join(dir, 'schema.sql'));
    for (const name of await readdir(join(commercialServerDir, 'migrations')))
      if (/^\d{3}[a-z]?_[a-z0-9_]+\.sql$/.test(name) && name < '065l_wos06_invoice_action_required.sql')
        await copyFile(join(commercialServerDir, 'migrations', name), join(dir, 'migrations', name));
    await runMigrations({ pool, rootDir: dir, logger: { log() {} } });
    const fx = await seedWorkApproval(pool),
      ids = fx.identities;
    await grantAmendmentPermissions(pool);
    for (const k of [
      'commercial.tm_billing.view',
      'commercial.invoice_drafts.view',
      'commercial.invoice_drafts.prepare',
      'commercial.invoice_drafts.own',
      'commercial.invoice_drafts.cancel',
      'commercial.invoice_approval.manage',
      'commercial.contracts.manage',
    ])
      await pool.query(
        "insert into role_permissions(role_name,permission_key,enabled)values('Admin',$1,true)on conflict(role_name,permission_key)do update set enabled=true",
        [k],
      );
    await withCommercialApi(
      { databaseUrl, identities: ids, onServerError: (s) => process.stderr.write(s) },
      async ({ request }) => {
        const end = shift(fx.today, 30),
          roots = await createAmendmentHierarchy(request, 'SYN-ACTION-UPGRADE', {
            contract: {
              model: 'time_and_materials',
              startsOn: fx.today,
              endsOn: end,
              effectiveFrom: fx.today,
              currency: 'USD',
            },
            engagement: { startsOn: fx.today, endsOn: end, currency: 'USD' },
            project: { startsOn: fx.today, endsOn: end },
          }),
          ownerKey = await readApprovalOwner(request, ids.requester),
          draft = ok(
            await request('/api/v1/invoice-drafts/batches', {
              method: 'POST',
              identity: ids.requester,
              body: {
                expectedOwnerKey: ownerKey,
                requestId: randomUUID(),
                definition: {
                  clientId: roots.contract.clientId,
                  contractId: roots.contract.id,
                  engagementId: roots.engagement.id,
                  currency: 'USD',
                  periodStart: fx.today,
                  periodEnd: fx.today,
                  periodBasis: 'WORK_DATE',
                  ownerUserId: ids.manager.id,
                  ownerRole: 'Admin',
                },
                reason: 'Synthetic upgrade draft',
              },
            }),
            201,
          ).batch;
        const tables = [
            'users',
            'user_roles',
            'user_organization_scopes',
            'role_permissions',
            'user_permission_grants',
            'invoice_draft_batches',
            'invoice_draft_lines',
            'invoice_draft_occupancies',
            'invoice_batch_approval_instances',
            'invoice_batch_approval_transitions',
            'invoice_csv_artifacts',
            'invoice_export_notice_events',
            'audit_logs',
          ],
          snapshot = async (selected = tables) =>
            Object.fromEntries(
              await Promise.all(
                selected.map(async (t) => [
                  t,
                  (await pool.query('select to_jsonb(t) v from ' + t + ' t order by to_jsonb(t)::text')).rows,
                ]),
              ),
            ),
          before = await snapshot();
        assert(before.invoice_draft_batches.some((x) => x.v.id === draft.id));
        assert.equal((await pool.query("select to_regclass('invoice_action_events') t")).rows[0].t, null);
        await withCommercialMigrationsThrough(167, async rootDir => {
          assert.deepEqual((await runMigrations({pool,rootDir,logger:{log(){}}})).applied,
            expectedMigrationsFrom('065l_wos06_invoice_action_required')
              .filter(version => version <= '167_wos07_commercial_risk_channels'));
        });
        await includeReleaseGrant(pool, before.role_permissions, ['releases.manage']);
        assert.deepEqual(await snapshot(), expectedMilestoneUpgradeSnapshot(before));
        const legacyTables = [
          'invoice_action_templates',
          'invoice_action_events',
          'invoice_action_recipients',
          'invoice_action_deliveries',
          'invoice_action_reads',
        ];
        for (const t of legacyTables)
          assert.equal((await pool.query('select count(*)::int n from ' + t)).rows[0].n, 0);
        await recordLegacyAction(pool, draft, ids, fx.today);
        const prior = await snapshot([...tables,...legacyTables]);
        assert.equal(prior.invoice_action_events.length,1);
        assert.equal(prior.invoice_action_deliveries.length,2);
        assert.deepEqual((await migrateCommercialDatabase(pool)).applied, expectedMigrationsFrom('168_wos07_invoice_action_remediation'));
        await includeReleaseGrant(pool, prior.role_permissions, retentionPermissionKeys);
        assert.deepEqual(await snapshot([...tables,...legacyTables]),prior);
        for (const t of ['invoice_action_channel_policies','invoice_action_channel_deliveries','invoice_action_channel_attempts'])
          assert.equal((await pool.query('select count(*)::int n from ' + t)).rows[0].n, 0);
        assert.deepEqual((await migrateCommercialDatabase(pool)).applied, []);
        assert.deepEqual(await snapshot([...tables,...legacyTables]),prior);
        console.log(
          'Synthetic 065k and populated 167 upgrades preserve drafts, identities, grants, audit, old in-app receipts and replay.',
        );
      },
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
