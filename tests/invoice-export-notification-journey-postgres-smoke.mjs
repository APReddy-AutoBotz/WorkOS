import {checkProviderRecovery} from './support/invoice-recovery.mjs';
import { INVOICE_EXPORT_EVENT_KEYS } from '../shared/invoice-export-notification.mjs';
import assert from 'node:assert/strict';
import {assertCsvOperationAudit, readCsvOperationAudit} from './support/invoice-csv-audit-test.mjs';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {recordAuditEvent} from '../server/modules/audit/audit-record.mjs';
import {createOperationalAlertRoute} from '../server/modules/integrations/operational-alert-route.mjs';
import {runMigrations} from '../server/migrate.mjs';
import {processIntegrationAlerts} from '../server/modules/integrations/integration-alert-service.mjs';
import {processInvoiceOperationalAlerts} from '../server/modules/invoice-export/operational-alert-worker.mjs';
import {assertInvoiceSuccessDispatch,assertInvoiceSuccessProjection,configureInvoiceSuccessChannels,
  linkInvoiceSuccessRecipient,invoiceSuccessProjection} from './support/invoice-success-channel-test.mjs';
import {assertInformationalDigestDispatch, configureInformationalDigests} from './support/informational-digest-test.mjs';
import {
  commercialFixture as f,
  withCommercialDatabase,
  migrateCommercialDatabase,
  withCommercialMigrationsThrough,
  withCommercialApi,
} from './support/commercial-drafting-test.mjs';
import {
  seedWorkApproval,
  adoptStagedPolicy,
  submitStagedWork,
  readApprovalOwner,
  WORK_APPROVAL_BASE as work,
} from './support/work-approval-test.mjs';
import { actualCatalog } from './support/actual-work-test.mjs';
import {
  grantAmendmentPermissions,
  createAmendmentHierarchy,
} from './support/commercial-amendments-test.mjs';
import { shiftCapacityDate as shift } from '../shared/worker-capacity.mjs';
import { expectedMigrationsFrom } from './support/expected-migrations.mjs';
import { waitForAdvisoryWaiter, waitForOrganizationScopeLock } from './support/lifecycle-lock-test.mjs';
const permanentRejection = process.argv.includes('--provider-rejected');
const digestJourney = process.argv.includes('--digest');
const providerJourney = permanentRejection || digestJourney || process.argv.includes('--provider');
const base = '/api/v1/governed-tm-valuations',
  candidates = '/api/v1/rate-candidates',
  approvals = '/api/v1/commercial-candidate-approvals',
  adoptions = '/api/v1/approved-rate-sources',
  ok = (v, n = 200) => {
    assert.equal(v.status, n, JSON.stringify(v.body));
    return v.body;
  };
const readProviderAudits = async (pool, exportId = null) => (await pool.query(`
  select action,entity_id,user_id,active_role,source,organization_id,legal_entity_id,reason,
    operation_id,correlation_id,old_value,new_value
  from audit_logs where module='Invoice Export' and entity_type='InvoiceProviderExport'
    and ($1::text is null or entity_id=$1)
  order by created_at,id
`, [exportId])).rows;

const assertProviderAudit = (audit, response, {action, actor, exportId, oldValue, newValue}) => {
  assert.deepEqual(audit, {
    action, entity_id: exportId, user_id: actor.id, active_role: actor.role, source: 'Web',
    organization_id: f.organizationId, legal_entity_id: f.legalEntityId,
    reason: 'Scoped delivery of an approved invoice batch.',
    operation_id: response.response.headers.get('x-operation-id'),
    correlation_id: response.response.headers.get('x-correlation-id'),
    old_value: oldValue, new_value: newValue,
  });
  assert(audit.operation_id);
  assert(audit.correlation_id);
};

const withProviderAuditRefusal = async (pool, exercise) => {
  await pool.query(`
    create function synthetic_provider_audit_refusal() returns trigger language plpgsql as $$
    begin
      if new.module='Invoice Export' and new.entity_type='InvoiceProviderExport' then
        raise exception 'Synthetic finance export audit refusal';
      end if;
      return new;
    end $$;
    create trigger synthetic_provider_audit_refusal before insert on audit_logs
    for each row execute function synthetic_provider_audit_refusal();
  `);
  try {
    await exercise();
  } finally {
    await pool.query('drop trigger synthetic_provider_audit_refusal on audit_logs');
    await pool.query('drop function synthetic_provider_audit_refusal()');
  }
};

const assertDeliveryWaitsForScope = async (pool, deliver) => {
  const publisher = await pool.connect();
  let profile;
  let delivery;
  try {
    await publisher.query('begin');
    await publisher.query(
      'select id from legal_entities where organization_id=$1 and id=$2 for no key update',
      [f.organizationId,f.legalEntityId],
    );
    const updated = await publisher.query(`
      update legal_entity_profile_versions set status='Inactive'
      where organization_id=$1 and legal_entity_id=$2 and status='Active'
        and current_date between effective_from and coalesce(effective_to,'infinity'::date)
      returning id
    `, [f.organizationId,f.legalEntityId]);
    assert.equal(updated.rowCount,1);
    profile = updated.rows[0];
    delivery = deliver();
    await waitForOrganizationScopeLock(pool, publisher.processID);
    await publisher.query('commit');
    const denied = await delivery;
    assert.equal(denied.status,403,JSON.stringify(denied.body));
    assert.equal(denied.body.code ?? denied.body.error?.code,'ORG_SCOPE_DENIED');
  } finally {
    await publisher.query('rollback');
    publisher.release();
    await Promise.allSettled([delivery]);
    if (profile) await pool.query("update legal_entity_profile_versions set status='Active' where id=$1", [profile.id]);
  }
};

const closureBillingBlockers = async (request, projectId) =>
  ok(await request('/lifecycle/Project/'+projectId+'/preflight')).billingRegisterBlockers;

await withCommercialDatabase(async ({ pool, databaseUrl }) => {
  if (digestJourney) {
    await withCommercialMigrationsThrough(170,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
  } else {
    await migrateCommercialDatabase(pool);
  }
  assert.equal(
    (
      await pool.query(
        "select count(*)::int n from role_permissions where permission_key like 'commercial.tm_billing.%'",
      )
    ).rows[0].n,
    0,
  );
  assert.equal(
    (
      await pool.query(
        "select count(*)::int n from user_permission_grants where permission_key like 'commercial.tm_billing.%'",
      )
    ).rows[0].n,
    0,
  );
  const fx = await seedWorkApproval(pool),
    ids = fx.identities;
  if (digestJourney) {
    const {rows:[preference]} = await pool.query(`insert into notification_preferences
      (employee_id,event_type,in_app,email,teams) values($1,'approval.completed',false,true,false) returning *`,
    [ids.reader.employeeRecordId]);
    assert.deepEqual((await migrateCommercialDatabase(pool)).applied,
      expectedMigrationsFrom('171_wos07_informational_digests'));
    assert.equal((await pool.query('select 1 from informational_preference_versions')).rowCount,0);
    const {rows:[upgraded]} = await pool.query('select * from notification_preferences where id=$1',[preference.id]);
    assert.deepEqual(upgraded,{...preference,email_frequency:'Immediate',teams_frequency:'Immediate'});
  }
  let providerSuccess;
  let closureReceipt;
  if (digestJourney) {
    const employee = await linkInvoiceSuccessRecipient(pool,ids.requester);
    Object.assign(ids.requester,{employeeId:employee,employeeRecordId:employee});
  } else if (providerJourney && !permanentRejection) await linkInvoiceSuccessRecipient(pool,ids.manager);
  await grantAmendmentPermissions(pool);
  for (const k of [
    'commercial.rate_candidates.view',
    'commercial.rate_candidates.manage',
    'commercial.cost_candidates.view',
    'commercial.cost_candidates.manage',
    'commercial.rate_approvals.decide',
    'commercial.cost_approvals.decide',
    'commercial.tm_valuation.view',
    'commercial.tm_valuation.create',
    'commercial.tm_billing.view',
    'commercial.tm_billing.manage',
    'commercial.tm_billing.decide',
    'commercial.invoice_drafts.view',
    'commercial.invoice_drafts.prepare',
    'commercial.invoice_drafts.own',
    'commercial.invoice_drafts.cancel',
    'commercial.invoice_approval.manage',
    'commercial.invoice_approval.decide',
    'commercial.invoice_export.view',
    'commercial.invoice_export.create',
    'commercial.invoice_export.configure',
    'integrations.invoice_alert_routes.manage',
  ])
    await pool.query(
      "insert into role_permissions(role_name,permission_key,enabled)values('Admin',$1,true)on conflict(role_name,permission_key)do update set enabled=true",
      [k],
    );
  if (providerJourney && !digestJourney) {
    await pool.query(`insert into user_permission_grants(user_id,permission_key)
      select $1,unnest($2::text[]) on conflict do nothing`,[ids.manager.id,[
      'commercial.lifecycle.manage','employees.view','projects.view','allocations.view','timesheets.submit','approvals.view',
      'commercial.invoice_batch.confirm',
    ]]);
  }
  const sessionSecret = randomBytes(48).toString('base64url');
  await withCommercialApi(
    { databaseUrl, identities: ids, sessionSecret, financeProviderFixture: permanentRejection ? 'reject' : providerJourney,
      opsAlertReceiver:providerJourney, onServerError: (s) => process.stderr.write(s) },
    async ({ request }) => {
      const integrationHealth = '/api/integrations/health';
      const health = ok(await request(integrationHealth));
      assert.equal(health.financeExportMode, providerJourney ? 'https' : 'csv');
      assert.equal(health.latestFinanceDelivery, null, 'configuration alone has no attempt result');
      const publicHealth = JSON.stringify(health);
      const fixtureDestination = 'https://finance.example.invalid/fixture';
      assert(!publicHealth.includes(sessionSecret));
      assert(!publicHealth.includes(fixtureDestination));
      assert(!publicHealth.includes(createHash('sha256').update(fixtureDestination).digest('hex')));
      const unsignedHealth = await request(integrationHealth, { authenticated: false });
      assert.equal(unsignedHealth.status, 401);
      assert.equal(unsignedHealth.body.financeExportMode, undefined);
      const end = shift(fx.today, 30),
        roots = await createAmendmentHierarchy(request, 'SYN-TM-VAL', {
          contract: {
            model: 'time_and_materials',
            startsOn: fx.today,
            endsOn: end,
            effectiveFrom: fx.today,
            currency: 'USD',
          },
          engagement: { startsOn: fx.today, endsOn: end, currency: 'USD' },
          project: { startsOn: fx.today, endsOn: end },
        });
      ok(
        await request('/api/v1/work-categories/catalogs', {
          method: 'POST',
          body: {
            expectedLatestId: null,
            effectiveFrom: fx.today,
            definition: actualCatalog,
            reason: 'Synthetic category',
          },
        }),
        201,
      );
      await adoptStagedPolicy(request, ids, fx.today);
      ok(
        await request('/api/allocations', {
          method: 'POST',
          body: {
            employee_id: f.ownerId,
            project_id: roots.project.id,
            percentage: 20,
            start_date: fx.today,
            end_date: fx.today,
            billable: true,
            status: 'Active',
          },
        }),
      );
      const keys = [
          'approval.action_required',
          'approval.rejected_or_correction_required',
          'approval.completed',
        ],
        makeRate = async (kind, amount, priority = 1, adoptNow = true, currency = 'USD') => {
          const bindingType = kind === 'billing' ? 'contract' : 'worker',
            bindingId = kind === 'billing' ? roots.contract.id : f.ownerId,
            candidate = ok(
              await request(candidates + '/candidates', {
                method: 'POST',
                body: {
                  requestId: randomUUID(),
                  streamId: randomUUID(),
                  expectedLatestId: null,
                  kind,
                  bindingType,
                  bindingId,
                  effectiveFrom: fx.today,
                  effectiveTo: end,
                  currency,
                  unit: 'HOUR',
                  amount,
                  priority,
                  reason: 'Synthetic governed source',
                },
              }),
              201,
            ).candidate,
            owner = ok(
              await request(candidates + '/owners', {
                method: 'POST',
                body: {
                  requestId: randomUUID(),
                  candidateId: candidate.id,
                  expectedOwnerEventId: null,
                  ownerUserId: ids.manager.id,
                  ownerRole: 'Admin',
                  reason: 'Synthetic rate owner',
                },
              }),
              201,
            ),
            definition = {
              entityType: 'CommercialCandidate',
              kind,
              candidateId: candidate.id,
              stages: [{ userId: ids.second.id, role: 'Admin' }],
              locale: 'en-US',
              templates: keys.map((key) => ({
                key,
                subject: 'Review {{stageNumber}}',
                body: 'Source {{sourceRef}}',
              })),
              completionInApp: false,
            },
            policy = ok(
              await request(approvals + '/policies', {
                method: 'POST',
                body: {
                  expectedOwnerKey: owner.ownerKey,
                  requestId: randomUUID(),
                  expectedLatestId: null,
                  effectiveFrom: fx.today,
                  definition,
                  reason: 'Synthetic rate policy',
                },
              }),
              201,
            ).policy,
            approval = ok(
              await request(approvals + '/requests', {
                method: 'POST',
                body: {
                  expectedOwnerKey: owner.ownerKey,
                  requestId: randomUUID(),
                  candidateId: candidate.id,
                  expectedOwnerEventId: owner.owner.id,
                  expectedPolicyId: policy.id,
                  reason: 'Synthetic review',
                },
              }),
              201,
            ).approval,
            actor = ok(await request(approvals + '/instances/' + approval.id, { identity: ids.second }));
          ok(
            await request(approvals + '/instances/' + approval.id + '/decisions', {
              method: 'POST',
              identity: ids.second,
              body: {
                expectedOwnerKey: actor.ownerKey,
                requestId: randomUUID(),
                expectedCandidateId: candidate.id,
                expectedOwnerEventId: owner.owner.id,
                expectedPolicyId: policy.id,
                expectedSequence: 0,
                decision: 'Approved',
                reason: 'Synthetic source review',
              },
            }),
            201,
          );
          const inspected = ok(await request(adoptions + '/candidates/' + candidate.id)),
            r = inspected.reviews[0];
          const adoptionCommand = {
            expectedOwnerKey: inspected.ownerKey,
            requestId: randomUUID(),
            candidateId: candidate.id,
            expectedOwnerEventId: r.ownerEventId,
            approvalId: r.approvalId,
            expectedPolicyId: r.policyId,
            expectedFinalTransitionId: r.finalTransitionId,
            reason: 'Synthetic source adoption',
          };
          return adoptNow
            ? ok(await request(adoptions + '/adoptions', { method: 'POST', body: adoptionCommand }), 201)
                .adoption
            : adoptionCommand;
        };
      const billing = await makeRate('billing', '100.1234'),
        cost = await makeRate('cost', '40.0020'),
        policies = ok(await request(base + '/policies?engagementId=' + roots.engagement.id)),
        definition = {
          version: 'governed-tm/1',
          currency: 'USD',
          precision: 2,
          rounding: 'HALF_UP',
          aggregation: 'PER_ENTRY',
          capTreatment: 'NONE',
          exclusions: 'NONE',
          unit: 'HOUR',
          approvalTreatment: 'NONE',
        },
        policyCmd = {
          expectedOwnerKey: policies.ownerKey,
          requestId: randomUUID(),
          engagementId: roots.engagement.id,
          expectedLatestId: null,
          effectiveFrom: fx.today,
          definition,
          reason: 'Synthetic selected T&M policy',
        },
        policy = ok(await request(base + '/policies', { method: 'POST', body: policyCmd }), 201).policy;
      assert.equal(ok(await request(base + '/policies', { method: 'POST', body: policyCmd })).replayed, true);
      assert.equal(
        (
          await request(base + '/policies', {
            method: 'POST',
            body: { ...policyCmd, reason: 'Synthetic changed reason' },
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await request(base + '/policies', {
            method: 'POST',
            body: { ...policyCmd, requestId: randomUUID() },
          })
        ).status,
        409,
      );
      const invalidPolicy = { ...definition };
      delete invalidPolicy.approvalTreatment;
      assert.equal(
        (
          await request(base + '/policies', {
            method: 'POST',
            body: {
              ...policyCmd,
              requestId: randomUUID(),
              expectedLatestId: policy.id,
              definition: invalidPolicy,
            },
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await request(base + '/policies', {
            method: 'POST',
            body: {
              ...policyCmd,
              requestId: randomUUID(),
              expectedLatestId: policy.id,
              definition: { ...definition, approvalTreatment: 'REQUIRED' },
            },
          })
        ).status,
        400,
      );
      const submitted = await submitStagedWork(request, ids.reader, fx.today, {
          entries: [
            {
              project_id: roots.project.id,
              work_type: 'Project Work',
              category_code: 'BILL',
              work_date: fx.today,
              hours: '1.25',
              billable: true,
              remark: 'Synthetic approved work',
            },
            {
              project_id: roots.project.id,
              work_type: 'Project Work',
              category_code: 'BILL',
              work_date: fx.today,
              hours: '2.5',
              billable: true,
              remark: 'Synthetic other work',
            },
            {
              project_id: roots.project.id,
              work_type: 'Project Work',
              category_code: 'BILL',
              work_date: fx.today,
              hours: '3.75',
              billable: true,
              remark: 'Synthetic concurrent work',
            },
          ],
        }),
        evidence = (
          await pool.query('select * from work_submission_evidence where id=$1', [
            submitted.instance.submissionId,
          ])
        ).rows[0],
        entry = evidence.entries[0];
      const decideWork = async (identity) => {
        const current = ok(await request(work + '/instances/' + submitted.instance.id)).instance;
        return ok(
          await request(work + '/instances/' + submitted.instance.id + '/decisions', {
            method: 'POST',
            identity,
            body: {
              expectedOwnerKey: await readApprovalOwner(request, identity),
              expectedSourceToken: current.sourceToken,
              expectedSequence: current.state.sequence,
              requestId: randomUUID(),
              decision: 'Approved',
              reason: 'Synthetic approved work stage',
            },
          }),
          201,
        ).receipt;
      };
      await decideWork(ids.manager);
      await decideWork(ids.second);
      const calc = ok(
        await request(base + '/valuations', {
          method: 'POST',
          body: {
            expectedOwnerKey: policies.ownerKey,
            requestId: randomUUID(),
            engagementId: roots.engagement.id,
            policyId: policy.id,
            submissionId: evidence.id,
            entryId: entry.entryId,
            billingAdoptionId: billing.id,
            costAdoptionId: cost.id,
            reason: 'Synthetic calculation',
          },
        }),
        201,
      ).valuation;
      const calc2 = ok(
        await request(base + '/valuations', {
          method: 'POST',
          body: {
            expectedOwnerKey: policies.ownerKey,
            requestId: randomUUID(),
            engagementId: roots.engagement.id,
            policyId: policy.id,
            submissionId: evidence.id,
            entryId: evidence.entries.find((x) => x.hours === '2.5').entryId,
            billingAdoptionId: billing.id,
            costAdoptionId: cost.id,
            reason: 'Synthetic other calculation',
          },
        }),
        201,
      ).valuation;
      const calc3 = ok(
        await request(base + '/valuations', {
          method: 'POST',
          body: {
            expectedOwnerKey: policies.ownerKey,
            requestId: randomUUID(),
            engagementId: roots.engagement.id,
            policyId: policy.id,
            submissionId: evidence.id,
            entryId: evidence.entries.find((x) => x.hours === '3.75').entryId,
            billingAdoptionId: billing.id,
            costAdoptionId: cost.id,
            reason: 'Synthetic concurrent calculation',
          },
        }),
        201,
      ).valuation;
      const b = '/api/v1/tm-billing-eligibility',
        initial = ok(await request(b + '/policies?engagementId=' + roots.engagement.id)),
        approvalDefinition = {
          entityType: 'TmBillingEligibility',
          engagementId: roots.engagement.id,
          stages: [
            { userId: ids.manager.id, role: 'Admin' },
            { userId: ids.second.id, role: 'Admin' },
          ],
          locale: 'en-US',
          templates: keys.map((key) => ({
            key,
            subject: 'Review {{sourceRef}}',
            body: 'Stage {{stageNumber}}',
          })),
          completionInApp: true,
        };
      const policyResult = ok(
        await request(b + '/policies', {
          method: 'POST',
          body: {
            expectedOwnerKey: initial.ownerKey,
            requestId: randomUUID(),
            engagementId: roots.engagement.id,
            expectedLatestId: null,
            effectiveFrom: fx.today,
            definition: approvalDefinition,
            reason: 'Synthetic billing policy',
          },
        }),
        201,
      ).policy;
      const requesterKey = await readApprovalOwner(request, ids.requester),
        requestBody = {
          expectedOwnerKey: requesterKey,
          requestId: randomUUID(),
          snapshotId: calc.id,
          expectedPolicyId: policyResult.id,
          ownerUserId: ids.manager.id,
          ownerRole: 'Admin',
          reason: 'Synthetic billing review',
        };
      let created = ok(
        await request(b + '/requests', { method: 'POST', identity: ids.requester, body: requestBody }),
        201,
      ).approval;
      assert.equal(created.state.status, 'Pending');
      assert.equal((await pool.query('select count(*)::int n from billing_eligibility_events')).rows[0].n, 0);
      assert.equal(
        ok(await request(b + '/requests', { method: 'POST', identity: ids.requester, body: requestBody }))
          .replayed,
        true,
      );
      assert.equal(
        (
          await request(b + '/requests', {
            method: 'POST',
            identity: ids.requester,
            body: { ...requestBody, reason: 'Changed synthetic reason' },
          })
        ).status,
        409,
      );
      await assert.rejects(
        pool.query(
          'insert into tm_billing_eligibility_policies(id,organization_id,legal_entity_id,engagement_id,sequence,previous_id,effective_from,definition,actor_id,active_role,request_id,request_fingerprint,reason,operation_id)values($1,$2,$3,$4,2,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,$13)',
          [
            randomUUID(),
            f.organizationId,
            f.legalEntityId,
            roots.engagement.id,
            policyResult.id,
            fx.today,
            JSON.stringify(approvalDefinition),
            ids.manager.id,
            'Admin',
            randomUUID(),
            'a'.repeat(64),
            'Synthetic direct denial',
            'synthetic-direct',
          ],
        ),
        (e) => e.code === 'TBE01',
      );
      for (const k of [
        'commercial.contracts.view',
        'commercial.tm_billing.view',
        'employees.view',
        'notifications.view',
      ])
        await pool.query(
          "insert into role_permissions(role_name,permission_key,enabled)values('Employee',$1,true)on conflict(role_name,permission_key)do update set enabled=true",
          [k],
        );
      const limited = ok(await request(b + '/sources/' + calc.id, { identity: ids.reader }));
      assert(!JSON.stringify(limited).includes('costAdoptionId'));
      assert(!JSON.stringify(limited).includes('costValue'));
      assert(!JSON.stringify(limited).includes('marginValue'));
      assert.equal((await request(base + '/valuations/' + calc.id, { identity: ids.reader })).status, 403);
      for (const k of [
        'commercial.contracts.view',
        'commercial.tm_billing.view',
        'employees.view',
        'notifications.view',
      ])
        await pool.query(
          "insert into role_permissions(role_name,permission_key,enabled)values('TeamLead',$1,true)on conflict(role_name,permission_key)do update set enabled=true",
          [k],
        );
      assert.equal(
        (await request(b + '/sources/' + calc.id, { identity: ids.denied })).status,
        404,
        'A billing viewer cannot inspect a foreign worker',
      );
      assert.equal(ok(await request(b + '/register', { identity: ids.denied })).items.length, 0);
      assert.equal(
        (
          await request(b + '/requests', {
            method: 'POST',
            identity: ids.reader,
            body: { ...requestBody, expectedOwnerKey: await readApprovalOwner(request, ids.reader) },
          })
        ).status,
        403,
        'View access does not grant review management',
      );

      const decision = async (identity, expectedSequence) => {
        const reply = ok(await request(b + '/instances/' + created.id, { identity }));
        return request(b + '/instances/' + created.id + '/decisions', {
          method: 'POST',
          identity,
          body: {
            expectedOwnerKey: reply.ownerKey,
            requestId: randomUUID(),
            expectedSequence,
            decision: 'Approved',
            reason: 'Synthetic billing decision',
          },
        });
      };
      await pool.query("update users set status='Inactive' where id=$1", [ids.manager.id]);
      await pool.query("update users set status='Active' where id=$1", [ids.manager.id]);
      const revived = await decision(ids.manager, 0);
      assert.equal(
        revived.status,
        409,
        'An owner eligibility loss must require a fresh review even after access is restored',
      );
      assert.equal((await pool.query('select count(*)::int n from billing_eligibility_events')).rows[0].n, 0);
      const cancelled = await request(b + '/instances/' + created.id + '/cancellations', {
        method: 'POST',
        identity: ids.requester,
        body: {
          expectedOwnerKey: requesterKey,
          requestId: randomUUID(),
          reason: 'Synthetic stale review cancellation',
        },
      });
      assert.equal(cancelled.status, 201, JSON.stringify(cancelled.body));
      created = ok(
        await request(b + '/requests', {
          method: 'POST',
          identity: ids.requester,
          body: { ...requestBody, requestId: randomUUID() },
        }),
        201,
      ).approval;
      const inbox = ok(await request(work + '/inbox', { identity: ids.manager })),
        notice = inbox.notifications.find(
          (x) => x.kind === 'tm-billing-eligibility' && x.instanceId === created.id,
        );
      assert(notice);
      assert(!JSON.stringify(notice).includes('costValue'));
      assert(
        ok(
          await request(work + '/inbox/' + notice.id + '/read', {
            method: 'POST',
            identity: ids.manager,
            body: { expectedOwnerKey: inbox.ownerKey },
          }),
        ).notification.readAt,
      );
      const legacy = ok(await request('/api/approvals'));
      assert(!legacy.some((x) => x.entity_type === 'TmBillingEligibilityApproval'));
      const compatibility = (
        await pool.query(
          "select id from approval_records where entity_type='TmBillingEligibilityApproval' and entity_id=$1",
          [created.id],
        )
      ).rows[0];
      assert.equal(
        (
          await request('/api/approvals/' + compatibility.id + '/status', {
            method: 'PATCH',
            body: { status: 'Approved' },
          })
        ).status,
        404,
      );
      const stage0 = ok(await request(b + '/instances/' + created.id, { identity: ids.manager })),
        stage0Body = {
          expectedOwnerKey: stage0.ownerKey,
          requestId: randomUUID(),
          expectedSequence: 0,
          decision: 'Approved',
          reason: 'Synthetic stage decision',
        };
      await pool.query(
        "create function synthetic_tm_billing_notice_refusal() returns trigger language plpgsql as $$begin raise exception 'synthetic recipient refusal' using errcode='TBE04';end$$",
      );
      await pool.query(
        'create trigger synthetic_tm_billing_notice_refusal before insert on tm_billing_eligibility_recipients for each row execute function synthetic_tm_billing_notice_refusal()',
      );
      const refused = await request(b + '/instances/' + created.id + '/decisions', {
        method: 'POST',
        identity: ids.manager,
        body: stage0Body,
      });
      assert.equal(refused.status, 409);
      assert.equal(
        (
          await pool.query(
            'select count(*)::int n from tm_billing_eligibility_transitions where instance_id=$1',
            [created.id],
          )
        ).rows[0].n,
        0,
      );
      assert.equal((await pool.query('select count(*)::int n from billing_eligibility_events')).rows[0].n, 0);
      await pool.query(
        'drop trigger synthetic_tm_billing_notice_refusal on tm_billing_eligibility_recipients;drop function synthetic_tm_billing_notice_refusal()',
      );
      assert.equal(
        (
          await request(b + '/instances/' + created.id + '/decisions', {
            method: 'POST',
            identity: ids.manager,
            body: stage0Body,
          })
        ).status,
        201,
      );
      assert.equal((await pool.query('select count(*)::int n from billing_eligibility_events')).rows[0].n, 0);
      await pool.query(
        "insert into notification_preferences(employee_id,event_type,in_app)values($1,'approval.completed',false),($1,'approval.rejected_or_correction_required',false) on conflict(employee_id,event_type)do update set in_app=excluded.in_app",
        [f.ownerId],
      );
      const stage1 = ok(await request(b + '/instances/' + created.id, { identity: ids.second })),
        stage1Body = {
          expectedOwnerKey: stage1.ownerKey,
          requestId: randomUUID(),
          expectedSequence: 1,
          decision: 'Approved',
          reason: 'Synthetic final decision',
        };
      await pool.query(
        "create function synthetic_tm_billing_audit_failure()returns trigger language plpgsql as $$begin if new.module='T&M Billing Eligibility' and new.action='Decide Review' then raise exception 'synthetic audit refusal' using errcode='TBE04';end if;return new;end$$;create trigger synthetic_tm_billing_audit_failure before insert on audit_logs for each row execute function synthetic_tm_billing_audit_failure()",
      );
      const auditFailure = await request(b + '/instances/' + created.id + '/decisions', {
        method: 'POST',
        identity: ids.second,
        body: stage1Body,
      });
      assert.equal(auditFailure.status, 409);
      assert.equal(
        (
          await pool.query('select count(*)::int n from billing_eligibility_events where instance_id=$1', [
            created.id,
          ])
        ).rows[0].n,
        0,
      );
      assert.equal(
        (
          await pool.query(
            'select count(*)::int n from tm_billing_eligibility_transitions where instance_id=$1',
            [created.id],
          )
        ).rows[0].n,
        1,
      );
      await pool.query(
        'drop trigger synthetic_tm_billing_audit_failure on audit_logs;drop function synthetic_tm_billing_audit_failure()',
      );
      await pool.query(
        "create function synthetic_tm_decider_loss()returns trigger language plpgsql as $$begin if new.sequence=2 then update users set status='Inactive' where id=new.actor_id;end if;return new;end$$;create trigger synthetic_tm_decider_loss after insert on tm_billing_eligibility_transitions for each row execute function synthetic_tm_decider_loss()",
      );
      const decisionLoss = await request(b + '/instances/' + created.id + '/decisions', {
        method: 'POST',
        identity: ids.second,
        body: stage1Body,
      });
      assert.equal(
        decisionLoss.status,
        403,
        'Decider loss in the same transaction must refuse final approval',
      );
      assert.equal(
        (
          await pool.query('select count(*)::int n from billing_eligibility_events where instance_id=$1', [
            created.id,
          ])
        ).rows[0].n,
        0,
      );
      assert.equal(
        (await pool.query('select status from users where id=$1', [ids.second.id])).rows[0].status,
        'Active',
      );
      await pool.query(
        'drop trigger synthetic_tm_decider_loss on tm_billing_eligibility_transitions;drop function synthetic_tm_decider_loss()',
      );
      const both = await Promise.all([
        request(b + '/instances/' + created.id + '/decisions', {
          method: 'POST',
          identity: ids.second,
          body: stage1Body,
        }),
        request(b + '/instances/' + created.id + '/decisions', {
          method: 'POST',
          identity: ids.second,
          body: stage1Body,
        }),
      ]);
      assert.deepEqual(both.map((x) => x.status).sort(), [200, 201]);
      const final = ok(
        both.find((x) => x.status === 201),
        201,
      );
      assert.equal(final.approval.state.status, 'Approved');

      {
        const route = '/api/v1/invoice-drafts',
          approvalRoute = '/api/v1/invoice-batch-approvals',
          item = ok(await request(b + '/register')).items[0];
        assert(item);
        const create = {
            expectedOwnerKey: initial.ownerKey,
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
            reason: 'Synthetic invoice draft',
          },
          draft = ok(await request(route + '/batches', { method: 'POST', body: create }), 201);
        ok(
          await request(route + '/batches/' + draft.batch.id + '/lines', {
            method: 'POST',
            body: {
              expectedOwnerKey: draft.ownerKey,
              requestId: randomUUID(),
              itemId: item.id,
              itemVersion: 1,
              expectedLineCount: 0,
              reason: 'Synthetic reserve',
            },
          }),
          201,
        );
        const policyInput = {
            entityType: 'InvoiceBatch',
            engagementId: roots.engagement.id,
            stages: [
              { userId: ids.manager.id, role: 'Admin' },
              { userId: ids.second.id, role: 'Admin' },
            ],
            locale: 'en-US',
            templates: keys.map((key) => ({
              key,
              subject: 'Review {{sourceRef}}',
              body: 'Stage {{stageNumber}}',
            })),
            completionInApp: true,
          },
          invoiceRequesterKey = await readApprovalOwner(request, ids.requester),
          policy = ok(
            await request(approvalRoute + '/policies', {
              method: 'POST',
              identity: ids.requester,
              body: {
                expectedOwnerKey: invoiceRequesterKey,
                requestId: randomUUID(),
                engagementId: roots.engagement.id,
                expectedLatestId: null,
                effectiveFrom: fx.today,
                definition: policyInput,
                reason: 'Synthetic invoice policy',
              },
            }),
            201,
          ).policy,
          source = ok(
            await request(approvalRoute + '/sources/' + draft.batch.id, { identity: ids.requester }),
          ).batch,
          requestCommand = {
            expectedOwnerKey: invoiceRequesterKey,
            requestId: randomUUID(),
            batchId: draft.batch.id,
            expectedPolicyId: policy.id,
            expectedLineCount: source.lineCount,
            expectedLineageHash: source.lineageHash,
            reason: 'Synthetic invoice review',
          },
          submitted = ok(
            await request(approvalRoute + '/requests', {
              method: 'POST',
              identity: ids.requester,
              body: requestCommand,
            }),
            201,
          ).approval;
        assert.equal(submitted.state.status, 'Pending');
        assert.equal(ok(await request(route + '/batches/' + draft.batch.id)).batch.state, 'Under Review');
        assert.equal(
          (
            await pool.query('select count(*)::int n from invoice_draft_occupancies where batch_id=$1', [
              draft.batch.id,
            ])
          ).rows[0].n,
          1,
        );
        assert.equal(
          ok(
            await request(approvalRoute + '/requests', {
              method: 'POST',
              identity: ids.requester,
              body: requestCommand,
            }),
          ).replayed,
          true,
        );
        const inbox = ok(await request(work + '/inbox', { identity: ids.manager }));
        assert(
          inbox.notifications.some(
            (x) => x.kind === 'invoice-batch-approval' && x.instanceId === submitted.id,
          ),
        );
        const beforeExport = ok(await request('/api/v1/invoice-csv/batches/' + draft.batch.id));
        assert.equal(beforeExport.batch.state, 'Under Review');
        const rejectedEarly = await request('/api/v1/invoice-csv/exports', {
          method: 'POST',
          body: {
            expectedOwnerKey: beforeExport.ownerKey,
            requestId: randomUUID(),
            batchId: draft.batch.id,
            approvalId: randomUUID(),
            finalTransitionId: randomUUID(),
            lineageHash: 'a'.repeat(64),
            schemaVersion: 'workos.invoice-tm-csv/1',
            expectedLineCount: 1,
            expectedTotal: '1',
            reason: 'Synthetic pending refusal',
          },
        });
        assert.equal(rejectedEarly.status, 409);
        const decision = async (who, sequence, kind = 'Approved') => {
          const v = ok(await request(approvalRoute + '/instances/' + submitted.id, { identity: who }));
          return request(approvalRoute + '/instances/' + submitted.id + '/decisions', {
            method: 'POST',
            identity: who,
            body: {
              expectedOwnerKey: v.ownerKey,
              requestId: randomUUID(),
              expectedSequence: sequence,
              decision: kind,
              reason: 'Synthetic invoice stage',
            },
          });
        };
        assert.equal((await decision(ids.manager, 0)).status, 201);
        assert.equal(ok(await request(route + '/batches/' + draft.batch.id)).batch.state, 'Under Review');
        assert.equal(
          (
            await pool.query('select count(*)::int n from invoice_draft_occupancies where batch_id=$1', [
              draft.batch.id,
            ])
          ).rows[0].n,
          1,
        );
        if (digestJourney) await configureInformationalDigests(pool,request,ids);
        const final = ok(await decision(ids.second, 1), 201);
        assert.equal(final.approval.state.status, 'Approved');
        assert.equal(ok(await request(route + '/batches/' + draft.batch.id)).batch.state, 'Approved');
        const config = '/api/v1/invoice-export-notice-config',
          configOwner = await readApprovalOwner(request, ids.manager),
          routeConfig = ok(
            await request(config + '/routes', {
              identity: ids.manager,
              method: 'POST',
              body: {
                expectedOwnerKey: configOwner,
                requestId: randomUUID(),
                routeKey: randomUUID(),
                expectedLatestId: null,
                label: providerJourney ? 'Synthetic HTTPS alert' : 'Synthetic internal alert',
                ...(providerJourney ? { routeKind: 'OPS_HTTPS' } : {}),
                active: true,
                reason: 'Synthetic route configuration',
              },
            }),
            201,
          ).route,
          noticeDefinition = {
            entityType: 'InvoiceExport',
            engagementId: roots.engagement.id,
            financeOwner: {userId:digestJourney ? ids.requester.id :
              providerJourney && !permanentRejection ? ids.second.id : ids.manager.id, role:'Admin'},
            integrationAdmin: { userId: ids.second.id, role: 'Admin' },
            alertRouteId: routeConfig.id,
            locale: 'en-US',
            templates: INVOICE_EXPORT_EVENT_KEYS.map((key) => ({
              key,
              subject: 'Invoice {{sourceRef}}',
              body: 'Synthetic status {{sourceRef}}',
            })),
            completionInApp: true,
          };
        ok(
          await request(config + '/policies', {
            identity: ids.manager,
            method: 'POST',
            body: {
              expectedOwnerKey: configOwner,
              requestId: randomUUID(),
              expectedLatestId: null,
              effectiveFrom: fx.today,
              definition: noticeDefinition,
              reason: 'Synthetic notice policy',
            },
          }),
          201,
        );
        const csv = '/api/v1/invoice-csv';
        for (const k of [
          'commercial.invoice_drafts.view',
          'commercial.invoice_export.view',
          'commercial.invoice_export.create',
          'commercial.invoice_export.configure',
          'integrations.invoice_alert_routes.manage',
        ])
          await pool.query(
            "insert into role_permissions(role_name,permission_key,enabled)values('TeamLead',$1,true)on conflict(role_name,permission_key)do update set enabled=true",
            [k],
          );
        assert.equal(
          (await request(csv + '/batches/' + draft.batch.id, { identity: ids.denied })).status,
          404,
          'Foreign worker scope cannot inspect the retained invoice',
        );
        assert.equal(
          (await request(csv + '/batches/' + draft.batch.id, { identity: ids.reader })).status,
          403,
          'Worker view does not confer invoice export permission',
        );
        await assert.rejects(
          pool.query(
            "insert into invoice_csv_failures(id,batch_id,organization_id,legal_entity_id,actor_id,active_role,request_id,request_fingerprint,reason,code,operation_id)values($1,$2,$3,$4,$5,'Admin',$6,$7,'Synthetic direct refusal','ARTIFACT_GENERATION_FAILED','synthetic-direct')",
            [
              randomUUID(),
              draft.batch.id,
              f.organizationId,
              f.legalEntityId,
              ids.manager.id,
              randomUUID(),
              'a'.repeat(64),
            ],
          ),
          (e) => e.code === 'ICV01',
        );
        const inspected = ok(await request(csv + '/batches/' + draft.batch.id)),
          sourceCsv = inspected.batch;
        assert.equal(sourceCsv.state, 'Approved');
        assert.equal(sourceCsv.sourceCurrent, true);
        assert.equal(sourceCsv.control.lineCount, 1);
        const cmd = {
          expectedOwnerKey: inspected.ownerKey,
          requestId: randomUUID(),
          batchId: draft.batch.id,
          approvalId: sourceCsv.approvalId,
          finalTransitionId: sourceCsv.finalTransitionId,
          lineageHash: sourceCsv.lineageHash,
          schemaVersion: 'workos.invoice-tm-csv/1',
          expectedLineCount: sourceCsv.control.lineCount,
          expectedTotal: sourceCsv.control.total,
          reason: 'Synthetic invoice export',
        };
        if (!digestJourney) await configureInvoiceSuccessChannels(pool,request,ids.manager,{
          optIn:providerJourney && !permanentRejection, denied:ids.reader,
        });
        if (providerJourney) {
          const noSuccessIntent = async () =>
            assert.equal((await pool.query('select 1 from invoice_success_channel_deliveries')).rowCount,0);
          const reserve = () => request(csv + '/provider-exports', {method:'POST', body:cmd});
          assert.equal((await reserve()).status,403);
          await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('Admin','commercial.invoice_export.deliver',true)");
          if (!digestJourney) {
            await withProviderAuditRefusal(pool, async () => {
              const refused = await reserve();
              assert.equal(refused.status, 503, JSON.stringify(refused.body));
              assert.equal((await pool.query('select 1 from invoice_provider_exports where batch_id=$1', [cmd.batchId])).rowCount, 0);
              assert.deepEqual(await readProviderAudits(pool), []);
            });
          }
          const reserveResponse = await reserve();
          const reservation = ok(reserveResponse,201);
          const auditRows = () => readProviderAudits(pool, reservation.exportId);
          const {rows:[retained]} = await pool.query(
            'select sha256,approval_id,final_transition_id,schema_version from invoice_provider_exports where id=$1',
            [reservation.exportId],
          );
          assert.deepEqual([retained.approval_id, retained.final_transition_id, retained.schema_version],
            [cmd.approvalId, cmd.finalTransitionId, cmd.schemaVersion]);
          const reservedAuditState = {
            batchId: cmd.batchId, approvalId: cmd.approvalId, finalTransitionId: cmd.finalTransitionId,
            schemaVersion: cmd.schemaVersion, sha256: retained.sha256, batchState: 'Approved',
            deliveryStatus: 'reserved', attemptId: null, artifactId: null,
          };
          const [reservedAudit] = await auditRows();
          assertProviderAudit(reservedAudit, reserveResponse, {
            action: 'Reserve provider delivery', actor: ids.manager, exportId: reservation.exportId,
            oldValue: null, newValue: reservedAuditState,
          });
          const assertAttemptAudit = async (response, previousState, deliveryStatus, count) => {
            const audits = await auditRows();
            assert.equal(audits.length, count);
            const {rows:[attempt]} = await pool.query(
              'select id, artifact_id from invoice_provider_attempts where export_id=$1 and result=$2',
              [reservation.exportId, deliveryStatus],
            );
            const nextState = {...reservedAuditState, deliveryStatus, attemptId: attempt.id,
              artifactId: attempt.artifact_id, batchState: attempt.artifact_id ? 'Exported' : 'Approved'};
            assertProviderAudit(audits.at(-1), response, {
              action: 'Record provider delivery result', actor: ids.manager, exportId: reservation.exportId,
              oldValue: previousState, newValue: nextState,
            });
            return nextState;
          };
          const assertProviderFailureExportAudit = async (response, attemptId, code) => {
            const {rows:[failure]} = await pool.query(`
              select id,batch_id as "batchId",code,operation_id as "operationId"
              from invoice_csv_failures where id=$1
            `, [attemptId]);
            assert.equal(failure.code,code);
            await assertCsvOperationAudit(pool,response,ids.manager,failure);
            return failure;
          };
          const expectUnconfirmed = async () => {
            if (!digestJourney) assert.deepEqual(await closureBillingBlockers(request,roots.project.id),['awaitingBillingConfirmation']);
          };
          await expectUnconfirmed();
          await noSuccessIntent();
          const verifyOperationalAlert = async () => {
            await pool.query(`insert into role_permissions(role_name,permission_key,enabled)
              values ('Admin','integrations.identity',true),('Admin','settings.manage',true),('Admin','notifications.view',true)
              on conflict (role_name,permission_key) do update set enabled=true`);
            const owner = {userId:ids.manager.id, role:'Admin'};
            const policy = ok(await request('/api/v1/integration-alerts/policies/finance_https', {method:'PUT', body:{enabled:true,
              expectedPolicyId:null, requestId:randomUUID(), failureLimit:1, windowMinutes:5,
              integrationAdministrator:owner, operationsOwner:owner, locale:'en-GB', subject:'Finance delivery requires attention',
              message:'{{failureCount}} delivery failed or could not be confirmed.', reason:'Synthetic finance health policy'}})).policy;
            const received = [];
            const alertRoute = createOperationalAlertRoute({endpoint:'https://operations.example.invalid/alerts', token:randomUUID(),
              async fetchImpl(_url, options) {
                const body = JSON.parse(options.body);
                received.push(body);
                return Response.json({status:'accepted', operationId:body.operationId});
              }});
            const sample = hash => processIntegrationAlerts(pool, {route:alertRoute, sources:{finance_https:hash}, audit:recordAuditEvent,
              logError:code => {throw new Error(code);}});
            const {rows:[destination]} = await pool.query('select destination_hash from invoice_provider_exports where id=$1', [reservation.exportId]);
            await sample('b'.repeat(64));
            assert.equal(received.length, 0, 'attempts against a different finance destination cannot open an alert');
            await sample(destination.destination_hash);
            assert.equal(received.length, 1);
            assert.equal(received[0].provider, 'finance_https');
            assert.equal(received[0].failures, 1);
            assert.equal(received[0].organizationId, f.organizationId);
            assert.equal(received[0].legalEntityId, f.legalEntityId);
            assert.equal((await pool.query('select 1 from integration_alert_incidents where policy_id=$1', [policy.id])).rowCount, 1);
            const dispatchInvoiceAlert = () =>
              processInvoiceOperationalAlerts(pool, { route: alertRoute, audit: recordAuditEvent });
            assert.equal(await dispatchInvoiceAlert(), true);
            assert.equal(await dispatchInvoiceAlert(), false);
            assert.equal(received.length, 2);
            const { rows: [invoiceAlert] } = await pool.query(`
              select e.id, e.created_at, f.code, a.result
              from invoice_export_notice_events e
              join invoice_csv_failures f on f.id=e.failure_id
              join invoice_export_alert_outbox q on q.event_id=e.id
              join invoice_export_operational_alert_attempts a on a.outbox_id=q.id
              where e.batch_id=$1 and q.route_id=$2
            `, [cmd.batchId, routeConfig.id]);
            assert.equal(invoiceAlert.result, 'accepted');
            assert.equal(invoiceAlert.code, permanentRejection ? 'PROVIDER_DELIVERY_REJECTED' : 'PROVIDER_DELIVERY_UNCONFIRMED');
            assert.deepEqual(received[1], {
              schemaVersion: 'workos-invoice-export-alert/1',
              operationId: `invoice-export-alert/${invoiceAlert.id}`,
              correlationId: invoiceAlert.id,
              eventKey: 'invoice_batch.export_failed',
              policyClass: 'OPERATIONAL_CRITICAL',
              organizationId: f.organizationId,
              legalEntityId: f.legalEntityId,
              observedAt: invoiceAlert.created_at.toISOString(),
            });
          };
          const deliver = () => request(csv + '/provider-exports/' + reservation.exportId + '/deliver',
            {method:'POST',body:{expectedOwnerKey:cmd.expectedOwnerKey}});
          assert.equal(ok(await reserve()).exportId,reservation.exportId);
          assert.deepEqual(await auditRows(), [reservedAudit]);
          const cancel = async () => {
            const inspected = ok(await request(route + '/batches/' + cmd.batchId + '?forCancellation=true'));
            return request(route + '/batches/' + cmd.batchId + '/cancellations',{method:'POST',
              body:{expectedOwnerKey:inspected.ownerKey,expectedCancellationToken:inspected.cancellationToken,
                requestId:randomUUID(),expectedLineCount:1,reason:'Replace rejected export'}});
          };
          assert.equal(ok(await request(integrationHealth)).latestFinanceDelivery,null,'a reservation alone has no delivery result');
          const assertFinanceDeliveryHealth = async (status, attemptId) => {
            const read = ok(await request(integrationHealth)).latestFinanceDelivery;
            const {rows:[attempt]} = await pool.query('select attempted_at from invoice_provider_attempts where id=$1',[attemptId]);
            assert.deepEqual(Object.keys(read).sort(),['recordedAt','status']);
            assert.equal(read.status,status);
            assert.equal(new Date(read.recordedAt).toISOString(),attempt.attempted_at.toISOString());
          };
          checkProviderRecovery(databaseUrl, 1, 0);
          if (permanentRejection) {
            const rejectedResponse = await deliver();
            assert.equal(ok(rejectedResponse,201).deliveryStatus,'permanently_rejected');
            const rejectedState = await assertAttemptAudit(rejectedResponse, reservedAuditState, 'permanently_rejected', 2);
            await assertFinanceDeliveryHealth('permanently_rejected',rejectedState.attemptId);
            checkProviderRecovery(databaseUrl, 0, 0);
            const failure = await assertProviderFailureExportAudit(
              rejectedResponse,rejectedState.attemptId,'PROVIDER_DELIVERY_REJECTED',
            );
            const exportedFailureAudit = await readCsvOperationAudit(pool,failure.id);
            await expectUnconfirmed();
            await noSuccessIntent();
            await verifyOperationalAlert();
            const rejectedAudits = await auditRows();
            assert.equal(ok(await deliver()).replayed,true);
            assert.deepEqual(await auditRows(), rejectedAudits);
            assert.deepEqual(await readCsvOperationAudit(pool,failure.id),exportedFailureAudit);
            assert.equal(ok(await request(csv + '/batches/' + cmd.batchId)).batch.state,'Approved');
            assert.equal((await pool.query('select 1 from invoice_draft_occupancies where batch_id=$1',[cmd.batchId])).rowCount,1);
            ok(await cancel(),201);
            await expectUnconfirmed();
            assert.equal(ok(await request(csv + '/batches/' + cmd.batchId)).batch.state,'Cancelled');
            assert.equal((await pool.query('select 1 from invoice_draft_occupancies where batch_id=$1',[cmd.batchId])).rowCount,0);
            assert.equal((await pool.query('select 1 from invoice_provider_attempts where export_id=$1',[reservation.exportId])).rowCount,1);
            console.log('Exact permanent rejection, replay and protected cancellation releasing occupancy passed.');
            return;
          }
          const deliverWhileCheckingClosure = async () => {
            if (digestJourney) return deliver();
            await pool.query(`create function hold_provider_attempt_for_closure_test() returns trigger language plpgsql as $$
              begin perform pg_advisory_xact_lock(hashtextextended('synthetic-provider-closure-hold',0)); return new; end $$;
              create trigger zz_hold_provider_attempt_for_closure_test after insert on invoice_provider_attempts
              for each row execute function hold_provider_attempt_for_closure_test()`);
            const latch=await pool.connect();
            let delivery;
            try {
              await latch.query('begin');
              await latch.query("select pg_advisory_xact_lock(hashtextextended('synthetic-provider-closure-hold',0))");
              delivery=deliver();
              await waitForAdvisoryWaiter(pool,latch.processID);
              await expectUnconfirmed();
              await latch.query('commit');
              return await delivery;
            } finally {
              await latch.query('rollback');latch.release();
              await Promise.allSettled([delivery]);
              await pool.query('drop trigger zz_hold_provider_attempt_for_closure_test on invoice_provider_attempts;drop function hold_provider_attempt_for_closure_test()');
            }
          };
          if (!digestJourney) {
            await assertDeliveryWaitsForScope(pool, deliver);
            assert.deepEqual(await auditRows(), [reservedAudit]);
            assert.equal((await pool.query('select 1 from invoice_provider_attempts where export_id=$1',
              [reservation.exportId])).rowCount, 0);
          }
          const unconfirmedResponse = await deliverWhileCheckingClosure();
          assert.equal(ok(unconfirmedResponse,201).deliveryStatus,'unconfirmed');
          const unconfirmedAuditState = await assertAttemptAudit(unconfirmedResponse, reservedAuditState, 'unconfirmed', 2);
          await assertFinanceDeliveryHealth('unconfirmed',unconfirmedAuditState.attemptId);
          checkProviderRecovery(databaseUrl, 1, 0);
          await assertProviderFailureExportAudit(unconfirmedResponse,unconfirmedAuditState.attemptId,'PROVIDER_DELIVERY_UNCONFIRMED');
          await expectUnconfirmed();
          await noSuccessIntent();
          await verifyOperationalAlert();
          const failureEvents = await pool.query(
            `select e.id from invoice_export_notice_events e join invoice_csv_failures f on f.id=e.failure_id
             where f.batch_id=$1 and f.code='PROVIDER_DELIVERY_UNCONFIRMED'`, [cmd.batchId]);
          assert.equal(failureEvents.rowCount,1);
          assert.equal(ok(await request(csv + '/batches/' + cmd.batchId)).batch.state,'Approved');
          assert.equal((await request(csv + '/exports',{method:'POST',body:cmd})).status,409);
          const pendingCancellation = await cancel();
          assert.equal(pendingCancellation.status,409);
          assert.equal(pendingCancellation.body.error.code,'INVOICE_PROVIDER_PENDING');
          if (!digestJourney) {
            const beforeRefusal = await auditRows();
            await withProviderAuditRefusal(pool, async () => {
              const refused = await deliver();
              assert.equal(refused.status, 503, JSON.stringify(refused.body));
              assert.deepEqual(await auditRows(), beforeRefusal);
              assert.equal((await pool.query('select 1 from invoice_provider_attempts where export_id=$1', [reservation.exportId])).rowCount, 1);
              assert.equal((await pool.query('select 1 from invoice_csv_artifacts where batch_id=$1', [cmd.batchId])).rowCount, 0);
              assert.equal((await pool.query('select 1 from invoice_draft_occupancies where batch_id=$1', [cmd.batchId])).rowCount, 1);
              assert.equal(ok(await request(csv + '/batches/' + cmd.batchId)).batch.state, 'Approved');
              await noSuccessIntent();
            });
          }
          const acceptedResponse = await deliver();
          const accepted = ok(acceptedResponse,201);
          const acceptedState = await assertAttemptAudit(acceptedResponse, unconfirmedAuditState, 'accepted', 3);
          checkProviderRecovery(databaseUrl, 0, 1);
          await assertFinanceDeliveryHealth('accepted',acceptedState.attemptId);
          if (!digestJourney) {
            await pool.query(
              'insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,true) on conflict do nothing',
              [ids.manager.id,f.organizationId,f.otherLegalEntityId],
            );
            const other = ok(await request(integrationHealth,{scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}}));
            assert.equal(other.financeExportMode,'https');
            assert.equal(other.latestFinanceDelivery,null,'another authorized legal entity does not inherit the result');
            await withCommercialApi({
              databaseUrl,identities:ids,financeProviderFixture:true,
              financeProviderEndpoint:'https://finance.example.invalid/replacement',
            },async({request:replacementRequest})=>{
              const replacement = ok(await replacementRequest(integrationHealth));
              assert.equal(replacement.financeExportMode,'https');
              assert.equal(replacement.latestFinanceDelivery,null,'replacing the destination does not inherit the prior result');
            });
          }
          assert.equal(acceptedState.artifactId, accepted.artifact.id);
          assert.equal(acceptedState.sha256, accepted.artifact.sha256);
          const acceptedExportAudit = await assertCsvOperationAudit(pool,acceptedResponse,ids.manager,accepted.artifact);
          await expectUnconfirmed();
          const projected = digestJourney ? await invoiceSuccessProjection(pool,accepted.artifact.id)
            : await assertInvoiceSuccessProjection(pool,accepted.artifact.id,'FinanceAcceptance',ids.manager.id,true,ids.second.id);
          const acceptedAudits = await auditRows();
          assert.equal(ok(await deliver()).artifact.id,accepted.artifact.id);
          assert.deepEqual(await auditRows(), acceptedAudits);
          assert.deepEqual(await readCsvOperationAudit(pool,accepted.artifact.id),acceptedExportAudit);
          assert.deepEqual((await invoiceSuccessProjection(pool,accepted.artifact.id)).map(row=>row.id),projected.map(row=>row.id));
          assert.equal(ok(await request(csv + '/batches/' + cmd.batchId)).batch.state,'Exported');
          const attempts = await pool.query('select result from invoice_provider_attempts where export_id=$1 order by attempted_at',[reservation.exportId]);
          assert.deepEqual(attempts.rows.map(x=>x.result),['unconfirmed','accepted']);
          assert.equal((await pool.query('select id from invoice_export_notice_events where artifact_id=$1',
            [accepted.artifact.id])).rowCount,1);
          const visible = ok(await request(work + '/inbox',{identity:ids.manager})).notifications;
          assert.equal(visible.some(item=>item.eventId===projected[0].event_id),digestJourney);
          const financeInbox = ok(await request(work + '/inbox',{identity:digestJourney ? ids.requester : ids.second})).notifications;
          assert.equal(financeInbox.some(item=>item.eventId===projected[0].event_id),!digestJourney);
          providerSuccess = accepted.artifact.id;
          if (!digestJourney) closureReceipt = {projectId:roots.project.id,ownerKey:accepted.ownerKey,artifact:accepted.artifact};
          console.log('Provider receipt loss, protected retry, CSV/cancellation exclusion and final replay passed.');
          return;
        }
        await assert.rejects(
          pool.query(
            "insert into invoice_csv_request_keys(organization_id,legal_entity_id,actor_id,request_id,result_kind,result_id)values($1,$2,$3,$4,'artifact',$5)",
            [f.organizationId, f.legalEntityId, ids.manager.id, randomUUID(), randomUUID()],
          ),
          (e) => e.code === 'ICV03',
        );
        await pool.query(
          "create function synthetic_csv_audit_refusal()returns trigger language plpgsql as $$begin if new.module='Invoice CSV' then raise exception 'synthetic audit refusal' using errcode='ICV03';end if;return new;end$$;create trigger synthetic_csv_audit_refusal before insert on audit_logs for each row execute function synthetic_csv_audit_refusal()",
        );
        assert.equal((await request(csv + '/exports', { method: 'POST', body: cmd })).status, 409);
        assert.equal((await pool.query('select count(*)::int n from invoice_csv_request_keys')).rows[0].n, 0);
        assert.equal(ok(await request(csv + '/batches/' + draft.batch.id)).batch.state, 'Approved');
        await pool.query(
          'drop trigger synthetic_csv_audit_refusal on audit_logs;drop function synthetic_csv_audit_refusal()',
        );
        await pool.query(`
          create function strip_synthetic_csv_state_audit() returns trigger language plpgsql as $$
          begin
            if new.module='Invoice CSV' and new.action='Accept CSV' then
              new.old_value=null;
              new.new_value=new.new_value - array['batchState','artifactVersion','approvalId','finalTransitionId','schemaVersion'];
            end if;
            return new;
          end $$;
          create trigger strip_synthetic_csv_state_audit before insert on audit_logs
          for each row execute function strip_synthetic_csv_state_audit()
        `);
        try {
          const refused = await request(csv + '/exports',{method:'POST',body:cmd});
          assert.equal(refused.status,409,JSON.stringify(refused.body));
          assert.equal(ok(await request(csv + '/batches/' + cmd.batchId)).batch.state,'Approved');
          assert.equal((await pool.query('select from invoice_csv_artifacts where batch_id=$1',[cmd.batchId])).rowCount,0);
          assert.equal((await pool.query('select from invoice_export_notice_events where batch_id=$1',[cmd.batchId])).rowCount,0);
          assert.equal((await pool.query('select from invoice_csv_request_keys where request_id=$1',[cmd.requestId])).rowCount,0);
        } finally {
          await pool.query('drop trigger strip_synthetic_csv_state_audit on audit_logs');
          await pool.query('drop function strip_synthetic_csv_state_audit()');
        }
        const raced = await Promise.all([
          request(csv + '/exports', { method: 'POST', body: cmd }),
          request(csv + '/exports', { method: 'POST', body: cmd }),
        ]);
        assert.deepEqual(raced.map((x) => x.status).sort(), [200, 201]);
        const acceptedResponse = raced.find((x) => x.status === 201);
        const result = ok(acceptedResponse,201);
        assert(result.artifact);
        const exportAudit = await assertCsvOperationAudit(pool,acceptedResponse,ids.manager,result.artifact);
        const [projectedCsv] = await assertInvoiceSuccessProjection(pool,result.artifact.id,'CsvArtifact',ids.manager.id);
        await assert.rejects(pool.query(`insert into invoice_success_channel_deliveries(
          organization_id,legal_entity_id,policy_id,channel,source_kind,event_id,in_app_recipient_id,
          account_id,employee_id,link_generation,operation_id,canonical_template_id,canonical_locale,
          recipient_reasons,destination_fingerprint,channel_decision,status,next_attempt_at)
          select organization_id,legal_entity_id,policy_id,channel,source_kind,event_id,in_app_recipient_id,
            $2,employee_id,link_generation,operation_id,canonical_template_id,canonical_locale,
            recipient_reasons,destination_fingerprint,channel_decision,status,next_attempt_at
          from invoice_success_channel_deliveries where id=$1`,[projectedCsv.id,ids.second.id]),{code:'INS01'});
        assert.equal(result.failure, null);
        const saved = (
          await pool.query(
            "select payload,encode(digest(payload,'sha256'),'hex') hash from invoice_csv_artifacts where id=$1",
            [result.artifact.id],
          )
        ).rows[0];
        assert.deepEqual(Buffer.from(result.artifact.payloadBase64, 'base64'), saved.payload);
        assert.equal(saved.hash, result.artifact.sha256);
        // Direct retained-artifact URLs enforce the same permission and worker scope as batch inspection.
        const artifactPath = csv + '/artifacts/' + result.artifact.id;
        for (const [identity, status, label] of [
          [ids.reader, 403, 'employee without export permission'],
          [ids.denied, 404, 'export-enabled actor outside worker scope'],
        ]) {
          const deniedArtifact = await request(artifactPath, { identity });
          assert.equal(deniedArtifact.status, status, label + ' cannot retrieve retained CSV by artifact ID');
          for (const field of ['artifact', 'payloadBase64', 'sha256', 'total', 'currency'])
            assert.equal(
              Object.hasOwn(deniedArtifact.body, field),
              false,
              label + ' error must not expose ' + field,
            );
        }
        const status = ok(await request(csv + '/notification-status/' + cmd.requestId)).status;
        assert.equal(status.state, 'Recorded');
        assert.equal(status.eventKey, 'invoice_batch.exported_or_billed_confirmed');
        assert.equal(status.alertOutbox, null);
        const notice = (
          await pool.query('select * from invoice_export_notice_events where artifact_id=$1', [
            result.artifact.id,
          ])
        ).rows[0];
        assert.equal(notice.event_key, 'invoice_batch.exported_or_billed_confirmed');
        assert.equal(notice.policy_class, 'INFORMATIONAL');
        const recipients = (
          await pool.query('select * from invoice_export_notice_recipients where event_id=$1', [notice.id])
        ).rows;
        assert.equal(recipients.length, 1);
        assert.deepEqual(recipients[0].reasons, ['finance_billing_owner', 'invoice_batch_owner']);
        assert.equal(recipients[0].channel_decision, 'Enabled');
        assert.equal(
          (
            await pool.query(
              'select count(*)::int n from invoice_export_notice_deliveries where recipient_id=$1',
              [recipients[0].id],
            )
          ).rows[0].n,
          1,
        );
        const exportInbox = ok(await request(work + '/inbox', { identity: ids.manager })),
          exportNotice = exportInbox.notifications.find(
            (x) => x.kind === 'invoice-export' && x.eventId === notice.id,
          );
        assert(exportNotice);
        assert.equal(exportNotice.batchId, draft.batch.id);
        assert(
          ok(
            await request(work + '/inbox/' + exportNotice.id + '/read', {
              identity: ids.manager,
              method: 'POST',
              body: { expectedOwnerKey: exportInbox.ownerKey },
            }),
          ).notification.readAt,
        );
        assert.equal(
          (
            await request(work + '/inbox/' + exportNotice.id + '/read', {
              identity: ids.second,
              method: 'POST',
              body: { expectedOwnerKey: await readApprovalOwner(request, ids.second) },
            })
          ).status,
          404,
        );
        await assert.rejects(
          pool.query('update invoice_csv_artifacts set reason=$1 where id=$2', [
            'Synthetic rewrite',
            result.artifact.id,
          ]),
          (e) => e.code === '55000',
        );
        await assert.rejects(
          pool.query('delete from invoice_csv_artifacts where id=$1', [result.artifact.id]),
          (e) => e.code === '55000',
        );
        assert.equal(
          (
            await request(
              '/api/approvals/' +
                (
                  await pool.query(
                    "select id from approval_records where entity_type='InvoiceBatchApproval' and entity_id=$1",
                    [submitted.id],
                  )
                ).rows[0].id +
                '/status',
              { method: 'PATCH', body: { status: 'Approved' } },
            )
          ).status,
          404,
        );
        assert.equal(ok(await request(csv + '/batches/' + draft.batch.id)).batch.state, 'Exported');
        assert.equal(ok(await request(csv + '/exports', { method: 'POST', body: cmd })).replayed, true);
        assert.deepEqual(await readCsvOperationAudit(pool,result.artifact.id),exportAudit);
        assert.equal(
          (
            await request(csv + '/exports', {
              method: 'POST',
              body: { ...cmd, reason: 'Changed synthetic request' },
            })
          ).status,
          409,
        );
        assert.deepEqual(ok(await request(csv + '/receipts/' + cmd.requestId)).artifact, result.artifact);
        assert.deepEqual(
          ok(await request(csv + '/artifacts/' + result.artifact.id)).artifact,
          result.artifact,
        );
        assert.equal(
          (
            await pool.query(
              'select count(*)::int n from invoice_export_notice_events where artifact_id=$1',
              [result.artifact.id],
            )
          ).rows[0].n,
          1,
        );
        assert.equal(
          (
            await request(route + '/batches/' + draft.batch.id + '/cancellations', {
              method: 'POST',
              body: {
                expectedOwnerKey: draft.ownerKey,
                requestId: randomUUID(),
                expectedLineCount: 1,
                reason: 'Synthetic prohibited cancel',
              },
            })
          ).status,
          409,
        );
        assert.equal(
          (
            await pool.query('select count(*)::int n from invoice_draft_occupancies where batch_id=$1', [
              draft.batch.id,
            ])
          ).rows[0].n,
          1,
        );
        assert.equal((await pool.query('select count(*)::int n from invoice_csv_request_keys')).rows[0].n, 1);
        console.log('Invoice CSV diagnostic real API/PostgreSQL passed.');
      }
    },
  );
  if (providerSuccess && digestJourney) {
    await assertInformationalDigestDispatch(pool,databaseUrl,ids,providerSuccess);
  } else if (providerSuccess) {
    await assertInvoiceSuccessDispatch(pool,databaseUrl,ids,providerSuccess);
    console.log('Accepted finance result delivered opt-in Email and Teams once with in-app disabled.');
    const {projectId,ownerKey,artifact} = closureReceipt;
    await withCommercialApi({databaseUrl,identities:ids},async({request})=>{
      const csvHealth = ok(await request('/api/integrations/health'));
      assert.equal(csvHealth.financeExportMode,'csv');
      assert.equal(csvHealth.latestFinanceDelivery,null,'CSV-only deployments do not report the former HTTPS destination');
      const confirmation={
        expectedOwnerKey:ownerKey,requestId:randomUUID(),batchId:artifact.batchId,artifactId:artifact.id,
        artifactVersion:artifact.version,artifactSha256:artifact.sha256,currency:artifact.currency,total:artifact.total,
        reference:'SYNTHETIC-DOWNSTREAM-RECEIPT',reason:'Synthetic exact downstream confirmation',
      };
      const confirm=body=>request('/api/v1/invoice-csv/confirmations',{method:'POST',body});
      assert.equal((await confirm({...confirmation,artifactSha256:'0'.repeat(64)})).status,409);
      assert.deepEqual(await closureBillingBlockers(request,projectId),['awaitingBillingConfirmation']);
      const result=ok(await confirm(confirmation),201);
      assert.equal(result.confirmation.artifactId,artifact.id);
      assert.deepEqual(await closureBillingBlockers(request,projectId),[]);
      assert.equal(ok(await confirm(confirmation)).confirmation.id,result.confirmation.id);
      console.log('Closure billing stayed outstanding through receipt loss and recovery and cleared only after the exact downstream confirmation.');
    });
  }
});
