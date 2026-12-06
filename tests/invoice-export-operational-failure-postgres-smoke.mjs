import { emitInvoiceExportNotice } from '../server/modules/invoice-export/notice-producer.mjs';
import { processInvoiceOperationalAlerts } from '../server/modules/invoice-export/operational-alert-worker.mjs';
import { createOperationalAlertRoute } from '../server/modules/integrations/operational-alert-route.mjs';
import { recordAuditEvent } from '../server/modules/audit/audit-record.mjs';
import { capacityCanonical, capacityHash } from '../server/modules/planning/worker-capacity-service.mjs';
import { INVOICE_EXPORT_EVENT_KEYS } from '../shared/invoice-export-notification.mjs';
import assert from 'node:assert/strict';
import {readDeliveryHealth} from '../server/delivery-health.mjs';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import {
  commercialFixture as f,
  withCommercialDatabase,
  migrateCommercialDatabase,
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
const base = '/api/v1/governed-tm-valuations',
  candidates = '/api/v1/rate-candidates',
  approvals = '/api/v1/commercial-candidate-approvals',
  adoptions = '/api/v1/approved-rate-sources',
  ok = (v, n = 200) => {
    assert.equal(v.status, n, JSON.stringify(v.body));
    return v.body;
  };
await withCommercialDatabase(async ({ pool, databaseUrl }) => {
  await migrateCommercialDatabase(pool);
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
  await withCommercialApi(
    { databaseUrl, identities: ids, opsAlertReceiver: true, onServerError: (s) => process.stderr.write(s) },
    async ({ request }) => {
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
                label: 'Synthetic internal alert',
                active: true,
                reason: 'Synthetic route configuration',
              },
            }),
            201,
          ).route,
          noticeDefinition = {
            entityType: 'InvoiceExport',
            engagementId: roots.engagement.id,
            financeOwner: { userId: ids.manager.id, role: 'Admin' },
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
        const internalPolicy = ok(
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
        ).policy;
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
        async function recordSyntheticFailure() {
          const failureId = randomUUID(),
            failureCmd = { ...cmd, requestId: randomUUID(), reason: 'Synthetic confirmed generation failure' },
            operationId = randomUUID(),
            failureFp = capacityHash(capacityCanonical(failureCmd)),
            fc = await pool.connect();
          try {
            await fc.query('begin');
            await fc.query("select set_config('workos.invoice_csv_context',$1,true)", [
              JSON.stringify({
                batchId: draft.batch.id,
                failureId,
                organizationId: f.organizationId,
                legalEntityId: f.legalEntityId,
                actorId: ids.manager.id,
                activeRole: 'Admin',
                operationId,
              }),
            ]);
            await fc.query(
              "insert into invoice_csv_failures(id,batch_id,organization_id,legal_entity_id,actor_id,active_role,request_id,request_fingerprint,reason,code,operation_id)values($1,$2,$3,$4,$5,'Admin',$6,$7,$8,'ARTIFACT_GENERATION_FAILED',$9)",
              [
                failureId,
                draft.batch.id,
                f.organizationId,
                f.legalEntityId,
                ids.manager.id,
                failureCmd.requestId,
                failureFp,
                failureCmd.reason,
                operationId,
              ],
            );
            await fc.query(
              "insert into audit_logs(user_id,user_name,user_role,active_role,module,action,entity_type,entity_id,new_value,details,organization_id,legal_entity_id,operation_id)values($1,'Synthetic actor','Admin','Admin','Invoice CSV','Record CSV Failure','InvoiceCsvOperation',$2,$3::jsonb,'Synthetic failure audit',$4,$5,$6)",
              [
                ids.manager.id,
                failureId,
                JSON.stringify({ batchId: draft.batch.id, failureId, code: 'ARTIFACT_GENERATION_FAILED' }),
                f.organizationId,
                f.legalEntityId,
                operationId,
              ],
            );
            const batchRow = (
                await fc.query('select * from invoice_draft_batches where id=$1', [draft.batch.id])
              ).rows[0],
              policyRow = (
                await fc.query(
                  'select * from invoice_export_notice_policies where engagement_id=$1 order by sequence desc limit 1',
                  [roots.engagement.id],
                )
              ).rows[0];
            await emitInvoiceExportNotice(
              fc,
              { user: { sub: ids.manager.id, activeRole: 'Admin' }, operationId },
              { batch: batchRow, policy: policyRow, resultId: failureId, kind: 'failure' },
            );
            await fc.query('commit');
          } catch (error) {
            await fc.query('rollback');
            throw error;
          } finally {
            fc.release();
          }
          const { rows: [event] } = await pool.query(
            'select * from invoice_export_notice_events where failure_id=$1', [failureId],
          );
          return { failureId, failureCmd, event };
        }
        const { failureId, failureCmd, event: failureEvent } = await recordSyntheticFailure();
        assert.equal(failureEvent.event_key, 'invoice_batch.export_failed');
        assert.equal(failureEvent.policy_class, 'OPERATIONAL_CRITICAL');
        const failedRecipients = (
          await pool.query('select * from invoice_export_notice_recipients where event_id=$1', [
            failureEvent.id,
          ])
        ).rows;
        const deliveryHealth = await readDeliveryHealth(pool);
        assert.ok(deliveryHealth.pendingInvoiceAlerts > 0);
        assert.ok(Number.isInteger(deliveryHealth.oldestPendingSeconds) && deliveryHealth.oldestPendingSeconds >= 0);
        assert.equal(failedRecipients.length, 2);
        assert(failedRecipients.every((x) => x.in_app && x.channel_decision === 'Required'));
        assert(failedRecipients.some((x) => x.reasons.includes('integration_administrator')));
        assert.equal(
          (
            await pool.query('select status from invoice_export_alert_outbox where event_id=$1', [
              failureEvent.id,
            ])
          ).rows[0].status,
          'Pending',
        );
        assert.equal(
          ok(await request(csv + '/exports', { method: 'POST', body: failureCmd })).replayed,
          true,
        );
        assert.equal(
          ok(await request(csv + '/notification-status/' + failureCmd.requestId)).status.alertOutbox,
          'Pending',
        );
        assert.equal(ok(await request(csv + '/batches/' + draft.batch.id)).batch.state, 'Approved');
        assert.equal(
          (
            await pool.query('select count(*)::int n from invoice_export_notice_events where failure_id=$1', [
              failureId,
            ])
          ).rows[0].n,
          1,
        );
        const routeInput = {
          expectedOwnerKey: configOwner,
          requestId: randomUUID(),
          routeKey: randomUUID(),
          expectedLatestId: null,
          label: 'Synthetic HTTPS alert',
          active: true,
          routeKind: 'OPS_HTTPS',
          reason: 'Synthetic HTTPS receiver configuration',
        };
        const saveRoute = (body, options = {}) =>
          request(config + '/routes', { method: 'POST', body, ...options });
        assert.equal((await saveRoute({ ...routeInput, destinationHash: 'a'.repeat(64) })).status, 400);
        assert.equal((await saveRoute(routeInput, {
          scope: { organizationId: randomUUID(), legalEntityId: randomUUID() },
        })).status, 403);
        const httpsRoute = ok(await saveRoute(routeInput), 201).route;
        assert.equal(httpsRoute.routeKind, 'OPS_HTTPS');
        const httpsPolicy = ok(await request(config + '/policies', {
          method: 'POST',
          body: {
            expectedOwnerKey: configOwner,
            requestId: randomUUID(),
            expectedLatestId: internalPolicy.id,
            effectiveFrom: fx.today,
            definition: { ...noticeDefinition, alertRouteId: httpsRoute.id },
            reason: 'Synthetic HTTPS notice policy',
          },
        }), 201).policy;
        const external = await recordSyntheticFailure();
        assert.equal(external.event.policy_id, httpsPolicy.id);
        const readAlertStatus = async (entry) =>
          ok(await request(csv + '/notification-status/' + entry.failureCmd.requestId)).status.alertOutbox;
        assert.equal(await readAlertStatus(external), 'Pending');
        assert.equal((await request(csv + '/notification-status/' + external.failureCmd.requestId, {
          identity: ids.second,
        })).status, 404);
        const { rows: externalRecipients } = await pool.query(
          'select user_id, in_app, channel_decision from invoice_export_notice_recipients where event_id=$1',
          [external.event.id],
        );
        assert.deepEqual(new Set(externalRecipients.map((row) => row.user_id)),
          new Set([ids.manager.id, ids.second.id]));
        assert(externalRecipients.every((row) => row.in_app && row.channel_decision === 'Required'));
        const sent = [];
        const fetchImpl = async (url, options) => {
          const message = JSON.parse(options.body);
          sent.push({ url: url.href, key: options.headers['idempotency-key'], message });
          return Response.json({ status: 'accepted', operationId: sent.length === 1 ? randomUUID() : message.operationId });
        };
        const endpoint = 'https://operations.example.invalid/alerts',
          token = randomUUID(),
          receiver = createOperationalAlertRoute({ endpoint, token, fetchImpl }),
          movedReceiver = createOperationalAlertRoute({ endpoint: endpoint + '/moved', token, fetchImpl });
        const runDispatch = (route) => processInvoiceOperationalAlerts(pool, { route, audit: recordAuditEvent });
        assert.equal(await runDispatch(receiver), true);
        assert.equal(await readAlertStatus(external), 'Unconfirmed');
        assert.equal(await runDispatch(receiver), false);
        const attempts = async (entry) => (await pool.query(
          `select a.attempt, a.result, a.next_attempt_at, a.attempted_at,
              greatest(0, ceil(extract(epoch from (a.next_attempt_at - clock_timestamp())) * 1000))::int as remaining
            from invoice_export_operational_alert_attempts a
            join invoice_export_alert_outbox q on q.id=a.outbox_id
            where q.event_id=$1 order by a.attempt`,
          [entry.event.id],
        )).rows;
        const [firstAttempt] = await attempts(external);
        assert.equal(firstAttempt.next_attempt_at - firstAttempt.attempted_at, 60_000);
        const suspended = await recordSyntheticFailure();
        const {rows:[profile]} = await pool.query(`update legal_entity_profile_versions set status='Inactive'
          where (organization_id,legal_entity_id)=($1,$2) and status='Active'
            and current_date between effective_from and coalesce(effective_to,'infinity'::date) returning id`,
          [f.organizationId,f.legalEntityId]);
        assert.ok(profile);
        try {
          assert.equal(await runDispatch(receiver), true);
          assert.equal(sent.length, 1, 'an inactive effective profile must stop the invoice alert');
        } finally {
          await pool.query("update legal_entity_profile_versions set status='Active' where id=$1", [profile.id]);
        }
        assert.equal(await readAlertStatus(suspended), 'RouteUnavailable');
        const [heldAttempt] = await attempts(suspended);
        assert.equal(heldAttempt.result, 'route_unavailable');
        const pendingAlerts = (await readDeliveryHealth(pool)).pendingInvoiceAlerts;
        const retryDeadline = performance.now() + 75_000;
        for (;;) {
          const [externalAttempts, suspendedAttempts] = await Promise.all([attempts(external), attempts(suspended)]);
          const remaining = Math.max(externalAttempts[0].remaining, suspendedAttempts[0].remaining);
          if (remaining === 0) break;
          assert.ok(performance.now() < retryDeadline, 'PostgreSQL must advance both retry schedules');
          await wait(remaining);
        }
        await pool.query("update legal_entities set status='Inactive' where id=$1", [f.legalEntityId]);
        try {
          const workers = await Promise.all(Array.from({length:3}, () => runDispatch(receiver)));
          assert.equal(workers.filter(Boolean).length, 2);
        } finally {
          await pool.query("update legal_entities set status='Active' where id=$1", [f.legalEntityId]);
        }
        assert.equal(await readAlertStatus(external), 'Accepted');
        assert.equal(await readAlertStatus(suspended), 'Accepted');
        assert.deepEqual((await attempts(suspended)).map(({attempt,result}) => [attempt,result]),
          [[1,'route_unavailable'],[2,'accepted']]);
        assert.equal((await readDeliveryHealth(pool)).pendingInvoiceAlerts, pendingAlerts - 2);
        assert.equal(await runDispatch(movedReceiver), false);
        const displaced = await recordSyntheticFailure();
        assert.equal(await runDispatch(movedReceiver), true);
        assert.equal(await readAlertStatus(displaced), 'RouteUnavailable');
        assert.deepEqual((await attempts(displaced)).map(({ attempt, result }) => [attempt, result]),
          [[1, 'route_unavailable']]);
        assert.deepEqual((await attempts(external)).map(({ attempt, result }) => [attempt, result]),
          [[1, 'unconfirmed'], [2, 'accepted']]);
        const dispatchOperationId = `invoice-export-alert/${external.event.id}`;
        const { rows: dispatchAudit } = await pool.query(
          `select user_id, active_role, source, organization_id, legal_entity_id, correlation_id, old_value, new_value
            from audit_logs where operation_id=$1 and action='Dispatch Invoice Export Alert'
            order by (new_value->>'attempt')::int`, [dispatchOperationId],
        );
        assert.deepEqual(dispatchAudit, ['unconfirmed', 'accepted'].map((result, index) => ({
          user_id: 'system',
          active_role: 'system',
          source: 'System',
          organization_id: f.organizationId,
          legal_entity_id: f.legalEntityId,
          correlation_id: external.event.id,
          old_value: { attempt: index },
          new_value: { attempt: index + 1, result, routeId: httpsRoute.id },
        })));
        await assert.rejects(pool.query(
          `update invoice_export_operational_alert_attempts set result='route_unavailable'
            where outbox_id=(select id from invoice_export_alert_outbox where event_id=$1)`,
          [external.event.id],
        ), { code: '55000' });
        const routedAlert = entry => {
          const operationId = `invoice-export-alert/${entry.event.id}`;
          return {
            url:endpoint, key:operationId,
            message:{
              schemaVersion:'workos-invoice-export-alert/1', operationId, correlationId:entry.event.id,
              eventKey:'invoice_batch.export_failed', policyClass:'OPERATIONAL_CRITICAL',
              organizationId:f.organizationId, legalEntityId:f.legalEntityId,
              observedAt:entry.event.created_at.toISOString(),
            },
          };
        };
        assert.equal(sent.length, 3);
        assert.deepEqual(sent.filter(row => row.key === dispatchOperationId), Array(2).fill(routedAlert(external)));
        const suspendedDelivery = routedAlert(suspended);
        assert.deepEqual(sent.filter(row => row.key === suspendedDelivery.key), [suspendedDelivery]);
        assert.equal(ok(await request(csv + '/exports', { method: 'POST', body: external.failureCmd })).replayed, true);
        assert.equal(await readAlertStatus({ failureCmd }), 'Pending');
        assert.equal(ok(await request(csv + '/batches/' + draft.batch.id)).batch.state, 'Approved');
        console.log('Invoice operational alert dispatch, scoped HTTPS receipts, retry and concurrency passed.');
        await assert.rejects(
          pool.query(
            "insert into invoice_csv_request_keys(organization_id,legal_entity_id,actor_id,request_id,result_kind,result_id)values($1,$2,$3,$4,'artifact',$5)",
            [f.organizationId, f.legalEntityId, ids.manager.id, randomUUID(), randomUUID()],
          ),
          (e) => e.code === 'ICV03',
        );
        const requestKeys = 'select request_id, result_kind, result_id from invoice_csv_request_keys order by request_id';
        const requestKeysBeforeRefusal = (await pool.query(requestKeys)).rows;
        await pool.query(
          "create function synthetic_csv_audit_refusal()returns trigger language plpgsql as $$begin if new.module='Invoice CSV' then raise exception 'synthetic audit refusal' using errcode='ICV03';end if;return new;end$$;create trigger synthetic_csv_audit_refusal before insert on audit_logs for each row execute function synthetic_csv_audit_refusal()",
        );
        assert.equal((await request(csv + '/exports', { method: 'POST', body: cmd })).status, 409);
        assert.deepEqual((await pool.query(requestKeys)).rows, requestKeysBeforeRefusal);
        assert.equal(ok(await request(csv + '/batches/' + draft.batch.id)).batch.state, 'Approved');
        await pool.query(
          'drop trigger synthetic_csv_audit_refusal on audit_logs;drop function synthetic_csv_audit_refusal()',
        );
        const raced = await Promise.all([
          request(csv + '/exports', { method: 'POST', body: cmd }),
          request(csv + '/exports', { method: 'POST', body: cmd }),
        ]);
        assert.deepEqual(raced.map((x) => x.status).sort(), [200, 201]);
        const result = ok(
          raced.find((x) => x.status === 201),
          201,
        );
        assert(result.artifact);
        assert.equal(result.failure, null);
        const saved = (
          await pool.query(
            "select payload,encode(digest(payload,'sha256'),'hex') hash from invoice_csv_artifacts where id=$1",
            [result.artifact.id],
          )
        ).rows[0];
        assert.deepEqual(Buffer.from(result.artifact.payloadBase64, 'base64'), saved.payload);
        assert.equal(saved.hash, result.artifact.sha256);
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
        const requestKeysAfterExport = (await pool.query(requestKeys)).rows;
        assert.deepEqual(requestKeysAfterExport.filter(row => row.request_id !== cmd.requestId), requestKeysBeforeRefusal);
        assert.deepEqual(requestKeysAfterExport.find(row => row.request_id === cmd.requestId),
          {request_id:cmd.requestId,result_kind:'artifact',result_id:result.artifact.id});
        console.log('Invoice CSV diagnostic real API/PostgreSQL passed.');
      }
    },
  );
});
