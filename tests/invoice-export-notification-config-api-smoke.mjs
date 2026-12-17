import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  withCommercialDatabase,
  migrateCommercialDatabase,
  withCommercialApi,
  withCommercialMigrationsThrough,
  commercialFixture as scope,
} from './support/commercial-drafting-test.mjs';
import { runMigrations } from '../server/migration-runner.mjs';
import { expectedMigrationsFrom } from './support/expected-migrations.mjs';
import { seedWorkApproval, readApprovalOwner } from './support/work-approval-test.mjs';
import {
  grantAmendmentPermissions,
  createAmendmentHierarchy,
} from './support/commercial-amendments-test.mjs';
import { shiftCapacityDate } from '../shared/worker-capacity.mjs';
import { INVOICE_EXPORT_EVENT_KEYS } from '../shared/invoice-export-notification.mjs';
const ok = (x, n = 200) => {
  assert.equal(x.status, n, JSON.stringify(x.body));
  return x.body;
};
const migration='204_wos06_invoice_notice_configuration_audit';
const routeSnapshot=(route)=>({
  routeId:route.id,routeKey:route.routeKey,sequence:route.sequence,
  routeKind:route.routeKind,active:route.active,receiverPinned:route.routeKind==='OPS_HTTPS',
});
const policySnapshot=(policy)=>({
  policyId:policy.id,engagementId:policy.engagementId,routeId:policy.definition.alertRouteId,
  sequence:policy.sequence,effectiveFrom:policy.effectiveFrom,locale:policy.definition.locale,
  completionInApp:policy.definition.completionInApp,
});

await withCommercialDatabase(async ({ pool, databaseUrl }) => {
  await withCommercialMigrationsThrough(203,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
  const fx = await seedWorkApproval(pool),
    ids = fx.identities;
  await grantAmendmentPermissions(pool);
  for (const k of [
    'commercial.tm_billing.view',
    'commercial.invoice_drafts.view',
    'commercial.invoice_export.view',
    'commercial.invoice_export.configure',
    'integrations.invoice_alert_routes.manage',
  ])
    await pool.query(
      "insert into role_permissions(role_name,permission_key,enabled)values('Admin',$1,true)on conflict(role_name,permission_key)do update set enabled=true",
      [k],
    );
  await withCommercialApi(
    { databaseUrl, identities: ids, opsAlertReceiver:true, onServerError: (s) => process.stderr.write(s) },
    async ({ request }) => {
      const end = shiftCapacityDate(fx.today, 30),
        roots = await createAmendmentHierarchy(request, 'SYN-NOTICE', {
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
        base = '/api/v1/invoice-export-notice-config',
        owner = await readApprovalOwner(request, ids.manager),
        cmd = {
          expectedOwnerKey: owner,
          requestId: randomUUID(),
          routeKey: randomUUID(),
          expectedLatestId: null,
          label: 'Synthetic internal alert route',
          active: true,
          reason: 'Synthetic route configuration',
        };
      const post=(path,body)=>request(base+path,{identity:ids.manager,method:'POST',body});
      const readAudit=async id=>(await pool.query(`
        select action,entity_type,user_id,active_role,organization_id,legal_entity_id,
          old_value,new_value,source,operation_id,correlation_id,reason,created_at
        from audit_logs where module='Invoice Export Notifications' and entity_id=$1`,[id])).rows;
      async function assertAudit(response, id, kind, before, after) {
        const rows=await readAudit(id);
        assert.equal(rows.length,1);
        const [audit]=rows;
        const [action,type]=kind==='route'?['Configure Alert Route','InvoiceAlertRoute']:
          ['Configure Invoice Notification','InvoiceExportNoticePolicy'];
        assert.deepEqual(
          [audit.action,audit.entity_type,audit.user_id,audit.active_role,audit.organization_id,audit.legal_entity_id,audit.source],
          [action,type,ids.manager.id,ids.manager.role,scope.organizationId,scope.legalEntityId,'Web'],
        );
        assert.equal(audit.operation_id,response.response.headers.get('x-operation-id'));
        assert.equal(audit.correlation_id,response.response.headers.get('x-correlation-id'));
        assert.ok(audit.reason && audit.created_at instanceof Date);
        assert.deepEqual(audit.old_value,before);
        assert.deepEqual(audit.new_value,after);
      }
      async function rejectIncompleteAudit(path, command, record) {
        await pool.query(`
          create function omit_invoice_configuration_audit_before() returns trigger language plpgsql as $$
          begin new.old_value:=null; return new; end $$;
          create trigger omit_invoice_configuration_audit_before before insert on audit_logs for each row
          when (new.module='Invoice Export Notifications') execute function omit_invoice_configuration_audit_before()
        `);
        try {
          const result=await post(path,command);
          assert.equal(ok(result,409).error.code,'INVOICE_NOTICE_CONFLICT');
          const receipt=await request(base+record+'-receipts/'+command.requestId,{identity:ids.manager});
          assert.equal(receipt.status,404);
          const {rows:[{n}]}=await pool.query('select count(*)::int n from audit_logs where operation_id=$1',
            [result.response.headers.get('x-operation-id')]);
          assert.equal(n,0);
        } finally {
          await pool.query('drop trigger omit_invoice_configuration_audit_before on audit_logs; drop function omit_invoice_configuration_audit_before()');
        }
      }

      const legacyCmd={...cmd,routeKey:randomUUID(),requestId:randomUUID()};
      const legacy=ok(await post('/routes',legacyCmd),201).route;
      const legacyReceipt=await readAudit(legacy.id);
      assert.equal(legacyReceipt.length,1);
      assert.equal(legacyReceipt[0].old_value,null);
      assert.deepEqual(legacyReceipt[0].new_value,{routeId:legacy.id,routeKey:legacy.routeKey});
      assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom(migration));
      assert.deepEqual((await migrateCommercialDatabase(pool)).applied,[]);
      assert.equal(ok(await post('/routes',legacyCmd)).replayed,true);
      assert.deepEqual(await readAudit(legacy.id),legacyReceipt);
      const legacyEdit=await post('/routes',{...legacyCmd,requestId:randomUUID(),expectedLatestId:legacy.id,active:false});
      const disabled=ok(legacyEdit,201).route;
      await assertAudit(legacyEdit,disabled.id,'route',routeSnapshot(legacy),
        {...routeSnapshot(disabled),labelChanged:false,receiverChanged:false});

      const createdResponse=await post('/routes',cmd);
      const created = ok(createdResponse,201);
      assert.equal(created.route.routeKind, 'INTERNAL_OUTBOX');
      assert.equal(
        ok(await request(base + '/routes', { identity: ids.manager, method: 'POST', body: cmd })).replayed,
        true,
      );
      assert.equal(
        (
          await request(base + '/routes', {
            identity: ids.manager,
            method: 'POST',
            body: { ...cmd, label: 'Changed route' },
          })
        ).status,
        409,
      );
      assert.equal(
        ok(await request(base + '/route-receipts/' + cmd.requestId, { identity: ids.manager })).route.id,
        created.route.id,
      );
      assert.equal(
        (await request(base + '/route-receipts/' + cmd.requestId, { identity: ids.reader })).status,
        403,
      );
      const definition = {
          entityType: 'InvoiceExport',
          engagementId: roots.engagement.id,
          financeOwner: { userId: ids.manager.id, role: 'Admin' },
          integrationAdmin: { userId: ids.second.id, role: 'Admin' },
          alertRouteId: created.route.id,
          locale: 'en-US',
          templates: INVOICE_EXPORT_EVENT_KEYS.map((key) => ({
            key,
            subject: 'Invoice {{sourceRef}}',
            body: 'Synthetic status {{sourceRef}}',
          })),
          completionInApp: true,
        },
        policyCmd = {
          expectedOwnerKey: owner,
          requestId: randomUUID(),
          expectedLatestId: null,
          effectiveFrom: fx.today,
          definition,
          reason: 'Synthetic prospective notification policy',
        };
      const policyResponse=await post('/policies',policyCmd);
      const policy=ok(policyResponse,201);
      assert.equal(policy.policy.definition.engagementId, roots.engagement.id);
      assert.equal(policy.policy.effectiveFrom, fx.today);
      assert.equal(
        ok(await request(base + '/policies', { identity: ids.manager, method: 'POST', body: policyCmd }))
          .replayed,
        true,
      );
      assert.equal(
        (
          await request(base + '/policies', {
            identity: ids.manager,
            method: 'POST',
            body: { ...policyCmd, reason: 'Changed reason' },
          })
        ).status,
        409,
      );
      assert.equal(
        ok(await request(base + '/policy-receipts/' + policyCmd.requestId, { identity: ids.manager })).policy
          .id,
        policy.policy.id,
      );
      assert.equal(
        (
          await request(base + '/policies', {
            identity: ids.manager,
            method: 'POST',
            body: {
              ...policyCmd,
              requestId: randomUUID(),
              expectedLatestId: policy.policy.id,
              definition: { ...definition, integrationAdmin: { userId: ids.reader.id, role: 'Admin' } },
            },
          })
        ).status,
        403,
      );
      await assertAudit(createdResponse,created.route.id,'route',null,
        {...routeSnapshot(created.route),labelChanged:true,receiverChanged:false});
      await assertAudit(policyResponse,policy.policy.id,'policy',null,
        {...policySnapshot(policy.policy),financeOwnerChanged:true,integrationAdminChanged:true,templatesChanged:true});

      const routeCommand={...cmd,requestId:randomUUID(),expectedLatestId:created.route.id,label:'Protected replacement label'};
      await rejectIncompleteAudit('/routes',routeCommand,'/route');
      const routes=await Promise.all([post('/routes',routeCommand),post('/routes',{...routeCommand,requestId:randomUUID()})]);
      assert.deepEqual(routes.map(response=>response.status).sort(),[201,409]);
      const routeResponse=routes.find(response=>response.status===201);
      const route=routeResponse.body.route;
      await assertAudit(routeResponse,route.id,'route',routeSnapshot(created.route),
        {...routeSnapshot(route),labelChanged:true,receiverChanged:false});

      const nextDefinition={
        ...definition,alertRouteId:route.id,locale:'fr-CA',completionInApp:false,
        financeOwner:definition.integrationAdmin,integrationAdmin:definition.financeOwner,
        templates:definition.templates.map(template=>({...template,body:'Protected revised text {{sourceRef}}'})),
      };
      const nextPolicyCommand={...policyCmd,requestId:randomUUID(),expectedLatestId:policy.policy.id,
        effectiveFrom:shiftCapacityDate(fx.today,1),definition:nextDefinition};
      await rejectIncompleteAudit('/policies',nextPolicyCommand,'/policy');
      const policyRevision=await post('/policies',nextPolicyCommand);
      const nextPolicy=ok(policyRevision,201).policy;
      assert.equal(ok(await post('/policies',nextPolicyCommand)).replayed,true);
      await assertAudit(policyRevision,nextPolicy.id,'policy',policySnapshot(policy.policy),
        {...policySnapshot(nextPolicy),financeOwnerChanged:true,integrationAdminChanged:true,templatesChanged:true});

      const reorder=await post('/policies',{...nextPolicyCommand,requestId:randomUUID(),expectedLatestId:nextPolicy.id,
        definition:{...nextDefinition,templates:[...nextDefinition.templates].reverse()}});
      const reordered=ok(reorder,201).policy;
      await assertAudit(reorder,reordered.id,'policy',policySnapshot(nextPolicy),
        {...policySnapshot(reordered),financeOwnerChanged:false,integrationAdminChanged:false,templatesChanged:false});

      const httpsCmd={...cmd,routeKey:randomUUID(),requestId:randomUUID(),routeKind:'OPS_HTTPS'};
      const httpsResponse=await post('/routes',httpsCmd);
      const https=ok(httpsResponse,201).route;
      await assertAudit(httpsResponse,https.id,'route',null,
        {...routeSnapshot(https),labelChanged:true,receiverChanged:true});
      const disableResponse=await post('/routes',{...httpsCmd,requestId:randomUUID(),expectedLatestId:https.id,active:false});
      const httpsDisabled=ok(disableResponse,201).route;
      await assertAudit(disableResponse,httpsDisabled.id,'route',routeSnapshot(https),
        {...routeSnapshot(httpsDisabled),labelChanged:false,receiverChanged:false});

      assert.equal(
        (await pool.query('select count(*)::int n from invoice_export_notice_events')).rows[0].n,
        0,
      );
      console.log(
        'Invoice notice configuration passed populated upgrade, exact scoped audits, protected fields, rollback, race and replay.',
      );
    },
  );
});
