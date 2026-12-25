import { fileURLToPath } from 'node:url';
import { startFixtureServer } from './support/compiled-fixture-server.mjs';
import { chromium } from 'playwright';
import { workPermissions } from './support/work-assignment-test.mjs';
import assert from 'node:assert/strict';
import {assertTimedApprovalAudits} from './support/timed-approval-audit-test.mjs';
import {assertReviewCancellationAudit} from './support/invoice-review-audit-test.mjs';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { processInvoiceStageNotices } from '../server/modules/invoice-approval/stage-notices.mjs';
import {assertApprovalStageIntent,seedRequiredApprovalStageChannels} from './support/approval-stage-channels-test.mjs';
import { assertCommercialPolicyPublication } from './support/commercial-policy-publication-audit-test.mjs';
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
  const escalation = {id:randomUUID(), username:'synthetic-invoice-escalation', role:'Admin'};
  await pool.query("insert into users(id,username,email,status) values($1,$2,$3,'Active')",
    [escalation.id,escalation.username,escalation.username+'@example.test']);
  await pool.query("insert into user_roles(user_id,role_id) select $1,id from roles where name='Admin'",[escalation.id]);
  await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,true)',
    [escalation.id,f.organizationId,f.legalEntityId]);
  const delegate = {
    id:randomUUID(), username:'synthetic-invoice-delegate', role:'Admin',
    employeeRecordId:'synthetic-invoice-delegate-worker', employeeId:'synthetic-invoice-delegate-worker',
  };
  await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)
    values($1,$1,'Synthetic invoice delegate','delegate@example.test','Reviewer','Finance','US','director-commercial','Active',$2,$3)`,
    [delegate.employeeRecordId,f.organizationId,f.legalEntityId]);
  await pool.query("insert into users(id,username,email,status,employee_record_id,employee_id) values($1,$2,$3,'Active',$4,$4)",
    [delegate.id,delegate.username,delegate.username+'@example.test',delegate.employeeRecordId]);
  await pool.query("insert into user_roles(user_id,role_id) select $1,id from roles where name='Admin'",[delegate.id]);
  await pool.query("insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,true)",
    [delegate.id,f.organizationId,f.legalEntityId]);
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
  ])
    await pool.query(
      "insert into role_permissions(role_name,permission_key,enabled)values('Admin',$1,true)on conflict(role_name,permission_key)do update set enabled=true",
      [k],
    );
  await withCommercialApi(
    { databaseUrl, identities: ids, onServerError: (s) => process.stderr.write(s) },
    async ({ request, tokenFor, baseUrl: apiUrl }) => {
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
          item = ok(await request(b + '/register')).items[0],
          draft = ok(
            await request(route + '/batches', {
              method: 'POST',
              body: {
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
            }),
            201,
          );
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
        const invoiceRequesterKey = await readApprovalOwner(request, ids.requester),
          policyInput = {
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
          };
        const fixture = await startFixtureServer({
          root: fileURLToPath(new URL('../', import.meta.url)),
          fixtures: ['invoice-approval'],
          apiUrl,
        });
        let browser;
        const contexts = [];
        try {
          const origin = fixture.url;
          browser = await chromium.launch({ headless: true });
          const open = async (identity) => {
            const ctx = await browser.newContext({
              viewport: { width: 1800, height: 1400 },
              timezoneId: 'UTC',
            });
            contexts.push(ctx);
            await ctx.addInitScript(
              ({ user, scope, token }) => {
                sessionStorage.setItem('workos_session', JSON.stringify(user));
                sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
                sessionStorage.setItem('workos_api_token', token);
              },
              {
                user: {
                  id: identity.employeeRecordId || identity.employeeId || identity.id,
                  employeeId: identity.employeeId || identity.id,
                  userName: identity.username,
                  name: 'Synthetic invoice actor',
                  role: 'Admin',
                  permissionRole: 'Admin',
                  permissions: [
                    ...workPermissions,
                    'notifications.view',
                    'commercial.contracts.view',
                    'commercial.contracts.manage',
                    'commercial.tm_billing.view',
                    'commercial.invoice_drafts.view',
                    'commercial.invoice_drafts.prepare',
                    'commercial.invoice_drafts.cancel',
                    'commercial.invoice_approval.manage',
                    'commercial.invoice_approval.decide',
                  ],
                },
                scope: { organizationId: f.organizationId, legalEntityId: f.legalEntityId },
                token: tokenFor(identity),
              },
            );
            const p = await ctx.newPage(),
              errors = [],
              external = [];
            p.setDefaultTimeout(25000);
            p.on('pageerror', (e) => errors.push(e.stack ?? e.message));
            p.on('request', (q) => {
              if (/^https?:/.test(q.url()) && new URL(q.url()).origin !== origin) external.push(q.url());
            });
            await p.goto(
              origin +
                '/tests/fixtures/invoice-approval.html?' +
                new URLSearchParams({ engagement: roots.engagement.id }),
            );
            const ui = p.getByRole('region', { name: 'Invoice batch approvals' });
            await ui.getByLabel('Invoice approval engagement').selectOption(roots.engagement.id);
            return { p, ui, errors, external };
          };
          const wait = (p, path, method = 'GET') =>
              p.waitForResponse((r) => new URL(r.url()).pathname === path && r.request().method() === method),
            body = async (w, status = 200) => {
              const r = await w;
              assert.equal(r.status(), status, await r.text());
              return r.json();
            };
          const load = async ({ p, ui }) => {
            const pol = wait(p, approvalRoute + '/policies'),
              ins = wait(p, approvalRoute + '/instances'),
              drafts = wait(p, route + '/batches');
            await ui.getByRole('button', { name: 'Load invoice batches and reviews' }).click();
            const [selection] = await Promise.all([body(pol), body(ins), body(drafts)]);
            return selection;
          };
          const requester = await open(ids.requester);
          assert.equal((await load(requester)).effectivePolicy, null);
          let { p, ui } = requester;
          await ui.getByLabel('Invoice approval policy effective from').fill(fx.today);
          await ui.getByLabel('Invoice approval policy locale').fill('fr');
          await ui.getByLabel('Invoice review stage duration in minutes').fill('2');
          await ui.getByLabel('Remind invoice approvers before the deadline').fill('1');
          await ui.getByLabel('Invoice escalation account ID').fill(escalation.id);
          await ui.getByLabel('Overdue notification title').fill('Facture en retard');
          await ui.getByLabel('Overdue notification body').fill('Étape {{stageNumber}} pour {{sourceRef}}.');
          await ui.getByLabel('Invoice approval completion in-app').selectOption('yes');
          await ui.getByLabel('Invoice approval stage 1 user ID').fill(ids.manager.id);
          await ui.getByLabel('Invoice approval stage 1 role').fill('Admin');
          await ui.getByRole('button', { name: 'Add invoice approval stage' }).click();
          await ui.getByLabel('Invoice approval stage 2 user ID').fill(ids.second.id);
          await ui.getByLabel('Invoice approval stage 2 role').fill('Admin');
          for (const k of keys) {
            await ui.getByLabel(k + ' invoice approval subject').fill('Review {{sourceRef}}');
            await ui.getByLabel(k + ' invoice approval body').fill('Stage {{stageNumber}}');
          }
          await ui.getByLabel('Invoice approval policy reason').fill('Synthetic policy');
          let policyWait = wait(p, approvalRoute + '/policies', 'POST');
          await ui.getByRole('button', { name: 'Record invoice approval policy' }).click();
          const savedPolicy = await body(policyWait, 201),
            policy = savedPolicy.policy;
          assert.equal(policy.definition.stageDueMinutes, 2);
          assert.equal(policy.definition.reminderLeadMinutes, 1);
          assert.equal(policy.definition.escalationUserId, escalation.id);
          const settingsAudit = await pool.query(`select old_value,new_value from audit_logs
            where module='Invoice Batch Approval' and action='Configure Stage Notifications' and entity_id=$1`,[policy.id]);
          assert.deepEqual(settingsAudit.rows,[{old_value:null,new_value:{
            reminderLeadMinutes:1,escalationUserId:escalation.id,overdueTemplateConfigured:true,
          }}]);
          const invalidEscalation = await request(approvalRoute + '/policies', {
            method:'POST', identity:ids.requester,
            body:{expectedOwnerKey:await readApprovalOwner(request,ids.requester),requestId:randomUUID(),
              engagementId:roots.engagement.id,expectedLatestId:policy.id,effectiveFrom:shift(fx.today,1),
              reason:'Synthetic unavailable escalation account',definition:{...policy.definition,escalationUserId:ids.reader.id}},
          });
          assert.equal(invalidEscalation.status,403,JSON.stringify(invalidEscalation.body));
          await assertCommercialPolicyPublication(pool, {
            entityType: 'InvoiceBatchPolicy', policy, date: fx.today, actor: ids.requester,
            legacyAfter: { policyId: policy.id, engagementId: roots.engagement.id, stageDueMinutes: 2 },
          });
          await ui
            .getByText('Operation recorded. Reload the current batch and reviews before another action.')
            .waitFor();
          let latest = policy;
          for (let day = 1; day <= 21; day++) {
            latest = ok(
              await request(approvalRoute + '/policies', {
                method: 'POST',
                identity: ids.requester,
                body: {
                  expectedOwnerKey: savedPolicy.ownerKey,
                  requestId: randomUUID(),
                  expectedLatestId: latest.id,
                  engagementId: roots.engagement.id,
                  effectiveFrom: shift(fx.today, day),
                  definition: policy.definition,
                  reason: 'Synthetic scheduled invoice review',
                },
              }),
              201,
            ).policy;
          }
          const scheduled = await load(requester);
          assert.equal(scheduled.effectivePolicy.id, policy.id);
          assert.ok(scheduled.truncated && !scheduled.policies.some((row) => row.id === policy.id));
          await ui.getByLabel('Invoice approval policy effective from').fill(shift(fx.today, 22));
          await ui.getByLabel('Invoice review stage duration in minutes').fill('');
          policyWait = wait(p, approvalRoute + '/policies', 'POST');
          await ui.getByRole('button', { name: 'Record invoice approval policy' }).click();
          const nextPolicy = (await body(policyWait, 201)).policy;
          assert.equal(nextPolicy.definition.stageDueMinutes, undefined);
          await assertCommercialPolicyPublication(pool, {
            entityType: 'InvoiceBatchPolicy', policy: nextPolicy, date: shift(fx.today, 22), actor: ids.requester,
            prior: latest, priorDate: shift(fx.today, 21),
            changedRules: ['stageDueMinutes', 'reminderLeadMinutes', 'escalationUserId', 'overdueTemplate'],
            legacyBefore: { policyId: latest.id, stageDueMinutes: 2 },
            legacyAfter: { policyId: nextPolicy.id, engagementId: roots.engagement.id, stageDueMinutes: null },
          });
          const unauditedDeadlineRequest = randomUUID();
          await pool.query(`create function omit_invoice_deadline_audit() returns trigger language plpgsql as $$
            begin new.new_value := new.new_value - 'stageDueMinutes'; return new; end $$;
            create trigger omit_invoice_deadline_audit before insert on audit_logs for each row
              when (new.action='Configure Policy' and new.module='Invoice Batch Approval')
              execute function omit_invoice_deadline_audit()`);
          try {
            const unaudited = await request(approvalRoute + '/policies', {
              method:'POST', identity:ids.requester,
              body:{expectedOwnerKey:await readApprovalOwner(request,ids.requester), requestId:unauditedDeadlineRequest,
                engagementId:roots.engagement.id, expectedLatestId:nextPolicy.id, effectiveFrom:shift(fx.today,23),
                definition:{...policy.definition,stageDueMinutes:2}, reason:'Synthetic missing deadline audit'},
            });
            assert.equal(unaudited.status, 409, JSON.stringify(unaudited.body));
            const persisted = await pool.query('select 1 from invoice_batch_approval_policies where request_id=$1', [unauditedDeadlineRequest]);
            assert.equal(persisted.rowCount, 0);
          } finally {
            await pool.query('drop trigger omit_invoice_deadline_audit on audit_logs; drop function omit_invoice_deadline_audit()');
          }
          assert.equal(nextPolicy.previousId, latest.id);
          await ui
            .getByText('Operation recorded. Reload the current batch and reviews before another action.')
            .waitFor();
          assert.equal((await load(requester)).effectivePolicy.id, policy.id);
          const query = '?engagementId=' + encodeURIComponent(roots.engagement.id) + '&includeEffective=true';
          assert.equal(
            (await request(approvalRoute + '/policies' + query, { identity: ids.reader })).status,
            403,
          );

          await ui.getByLabel('Invoice approval Draft').selectOption(draft.batch.id);
          let w = wait(p, approvalRoute + '/sources/' + draft.batch.id);
          await ui.getByRole('button', { name: 'Inspect invoice Draft source' }).click();
          const source = await body(w);
          assert.equal(source.batch.lineCount, 1);
          assert.equal(
            await ui.getByRole('button', { name: 'Submit invoice Draft for review' }).isDisabled(),
            true,
          );
          assert.equal(
            (
              await request(approvalRoute + '/requests', {
                method: 'POST',
                identity: ids.requester,
                body: {
                  expectedOwnerKey: source.ownerKey,
                  requestId: randomUUID(),
                  batchId: draft.batch.id,
                  expectedPolicyId: nextPolicy.id,
                  expectedLineCount: source.batch.lineCount,
                  expectedLineageHash: source.batch.lineageHash,
                  reason: 'Synthetic future policy refused',
                },
              })
            ).status,
            403,
          );
          assert.equal(
            (
              await pool.query(
                'select count(*)::int n from invoice_batch_approval_instances where batch_id=$1',
                [draft.batch.id],
              )
            ).rows[0].n,
            0,
          );
          await ui.getByLabel('I inspected the retained lineage and control total').check();
          await ui.getByLabel('Invoice batch review policy').selectOption(policy.id);
          await ui.getByLabel('Invoice approval request reason').fill('Synthetic review');
          const submitDraft = ui.getByRole('button', { name: 'Submit invoice Draft for review' });
          const sourceRegion = ui.getByRole('region', { name: 'Inspected invoice Draft source' });
          const approvalReason = ui.getByLabel('Invoice approval request reason');
          const reviewPolicy = ui.getByLabel('Invoice batch review policy');
          const lineageCheck = ui.getByLabel('I inspected the retained lineage and control total');
          const inspectDraft = ui.getByRole('button', { name: 'Inspect invoice Draft source' });
          assert.equal(await submitDraft.isEnabled(), true);
          const routeSummary = ui.getByRole('region', { name: 'Invoice review route' });
          await routeSummary.getByText('Policy version ' + policy.sequence + ' · effective ' + policy.effectiveFrom + ' UTC').waitFor();
          const reviewers = routeSummary.getByRole('listitem');
          assert.equal(await reviewers.count(), 2);
          for (const [index, account] of [ids.manager, ids.second].entries()) {
            const reviewer = reviewers.nth(index);
            assert.equal(await reviewer.locator('strong').textContent(), 'Stage ' + (index + 1) + ' · Admin');
            assert.ok((await reviewer.innerText()).includes(account.id));
          }
          assert.ok((await sourceRegion.innerText()).includes(source.batch.currency + ' ' + source.batch.total));
          const draftForm = ui.getByRole('group', { name: 'Submit an inspected invoice Draft' });
          const previousViewport = p.viewportSize();
          await p.setViewportSize({ width: 360, height: 740 });
          await sourceRegion.getByText(draft.batch.id, { exact: true }).waitFor();
          const inspectTimeLine = async (container, line) => {
            const list = container.getByRole('list', { name: 'Retained invoice lines' });
            const row = list.getByRole('listitem');
            assert.equal(await row.count(), 1);
            assert.equal(await row.locator('time').innerText(), line.evidence.workDate);
            assert.equal(await row.locator('time').getAttribute('datetime'), line.evidence.workDate);
            // The single retained line can have more trailing zeroes than the control total.
            assert.equal(line.amount.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, ''), source.batch.total);
            await row.getByText(line.currency + ' ' + source.batch.total, { exact: true }).waitFor();
            const references = row.getByText('Line ' + line.sequence + ' references', { exact: true });
            const event = row.getByText(new RegExp(line.eventId));
            assert.equal(await event.isVisible(), false);
            await references.press('Enter');
            await event.waitFor();
            const visible = await row.innerText();
            for (const id of [line.itemId, line.snapshotId, line.evidence.entryId]) assert.ok(visible.includes(id));
            assert.ok(await row.evaluate(el => el.scrollWidth <= el.clientWidth));
            await references.press('Enter');
            assert.equal(await event.isVisible(), false);
          };
          await inspectTimeLine(sourceRegion, source.batch.lines[0]);
          assert.ok(await ui.evaluate(el => el.scrollWidth <= el.clientWidth), 'review controls fit the panel');
          assert.ok(await draftForm.evaluate(node => node.scrollWidth <= node.clientWidth &&
            node.getBoundingClientRect().right <= window.innerWidth), 'draft controls and evidence fit a narrow screen');
          await p.setViewportSize(previousViewport);
          await p.route('**' + approvalRoute + '/sources/' + draft.batch.id,
            route => route.abort('failed'), { times: 1 });
          await inspectDraft.click();
          await ui.getByRole('status').filter({ hasText: /draft could not be inspected/ }).waitFor();
          assert.equal(await submitDraft.isDisabled(), true, 'failed reinspection must retire the previous confirmation');
          assert.equal(await sourceRegion.count(), 0);
          assert.equal(await approvalReason.inputValue(), 'Synthetic review');
          await inspectDraft.click();
          await sourceRegion.waitFor();
          assert.equal(await lineageCheck.isChecked(), false);
          assert.equal(await submitDraft.isDisabled(), true);
          await lineageCheck.check();
          assert.equal(await submitDraft.isEnabled(), true);
          await ui.getByLabel('Invoice approval Draft').selectOption('');
          assert.equal(await approvalReason.inputValue(), '');
          assert.equal(await reviewPolicy.inputValue(), '');
          assert.equal(await routeSummary.count(), 0);
          await ui.getByLabel('Invoice approval Draft').selectOption(draft.batch.id);
          await inspectDraft.click();
          await sourceRegion.waitFor();
          assert.equal(await lineageCheck.isChecked(), false);
          await lineageCheck.check();
          await reviewPolicy.selectOption(policy.id);
          await approvalReason.fill('a'.repeat(1001));
          assert.equal(await submitDraft.isDisabled(), true);
          await ui.getByRole('alert').filter({ hasText: '1,000 characters' }).waitFor();
          await approvalReason.fill('Synthetic review');
          assert.equal(await submitDraft.isEnabled(), true);
          // A refusal ends this attempt. Only a new inspection can authorize the next one.
          const reloadReviews = ui.getByRole('button', { name: 'Load invoice batches and reviews' });
          const receiptButton = ui.getByRole('button', { name: 'Read original invoice approval receipt' });
          await p.setViewportSize({ width: 360, height: 740 });
          for (const [status, code, message] of [
            [403, 'INVOICE_APPROVAL_AUTHORITY', 'check the review route and reporting lines'],
            [409, 'INVOICE_APPROVAL_CONTEXT', 'Check your account, role and organization'],
            [409, 'INVOICE_APPROVAL_SOURCE', 'inspect the lines and total again'],
            [409, 'INVOICE_APPROVAL_POLICY', 'check the effective policy'],
            [409, 'INVOICE_APPROVAL_STALE', 'The review stage changed'],
            [409, 'INVOICE_APPROVAL_KEY', 'verify what was recorded'],
            [409, 'INVOICE_APPROVAL_CONFLICT', 'conflicted with the current records'],
            [400, 'INVOICE_APPROVAL_INVALID', 'check your selections and reason'],
            [422, 'INVALID', 'Some details were invalid'],
          ]) {
            await p.route('**' + approvalRoute + '/requests', intercepted =>
              intercepted.fulfill({ status, json: { error: { code, message: 'Private fixture detail' } } }),
            { times: 1 });
            await submitDraft.press('Enter');
            const guidance = ui.getByRole('alert').filter({ hasText: message });
            await guidance.waitFor();
            await p.waitForFunction(el => el === document.activeElement, await guidance.elementHandle());
            assert.ok(await guidance.evaluate(el => el.scrollWidth <= el.clientWidth));
            assert.ok(!(await ui.innerText()).includes('Private fixture detail'));
            assert.equal(await receiptButton.count(), 0);
            assert.equal(await submitDraft.count(), 0);
            assert.equal(await sourceRegion.count(), 0);
            await p.keyboard.press('Tab');
            assert.ok(await reloadReviews.evaluate(el => el === document.activeElement));
            await reloadReviews.press('Enter');
            await ui.getByLabel('Invoice approval Draft').selectOption(draft.batch.id);
            assert.equal(await guidance.count(), 0);
            await inspectDraft.click();
            await sourceRegion.waitFor();
            assert.equal(await lineageCheck.isChecked(), false);
            assert.equal(await submitDraft.isDisabled(), true);
            await lineageCheck.check();
            await reviewPolicy.selectOption(policy.id);
            await approvalReason.fill('Synthetic review');
          }
          await p.setViewportSize(previousViewport);
          let accepted, notify;
          const done = new Promise((resolve) => {
            notify = resolve;
          });
          await p.route(
            '**/api/v1/invoice-batch-approvals/requests',
            async (intercepted) => {
              const response = await intercepted.fetch();
              assert.equal(response.status(), 201, await response.text());
              accepted = await response.json();
              notify();
              await intercepted.abort('failed');
            },
            { times: 1 },
          );
          await ui.getByRole('button', { name: 'Submit invoice Draft for review' }).click();
          await done;
          let review = accepted.approval;
          await ui.getByText(/may still be in flight/).waitFor();
          // A failed receipt read cannot turn an unconfirmed write into a fresh submission.
          await p.route('**' + approvalRoute + '/receipts/request/' + review.requestId,
            intercepted => intercepted.fulfill({ status: 403, json: { code: 'INVOICE_APPROVAL_AUTHORITY' } }),
            { times: 1 });
          const deniedRead = wait(p, approvalRoute + '/receipts/request/' + review.requestId);
          await receiptButton.click();
          assert.equal((await deniedRead).status(), 403);
          await ui.getByText(/may still be in flight/).waitFor();
          assert.equal(await reloadReviews.isDisabled(), true);
          assert.equal(await ui.getByText('Invoice review action refused').count(), 0);
          w = wait(p, approvalRoute + '/receipts/request/' + review.requestId);
          await ui.getByRole('button', { name: 'Read original invoice approval receipt' }).click();
          assert.equal((await body(w)).approval.id, review.id);
          await ui.getByText('The original request was confirmed by a read-only receipt. Reload.').waitFor();
          assert.equal(
            (
              await pool.query(
                'select count(*)::int n from invoice_batch_approval_instances where batch_id=$1',
                [draft.batch.id],
              )
            ).rows[0].n,
            1,
          );
          assert.equal(ok(await request(route + '/batches/' + draft.batch.id)).batch.state, 'Under Review');
          // Refreshing the queue must retire the old inspection before any response, including a failed one.
          await load(requester);
          const reviewPicker = ui.getByLabel('Invoice batch review', { exact:true });
          const reviewPanel = ui.getByRole('region', { name:'Inspected invoice review' });
          const inspectReview = ui.getByRole('button', { name:'Inspect invoice review' });
          const openCurrentReview = async () => {
            await reviewPicker.selectOption(review.id);
            await inspectReview.click();
            await reviewPanel.getByLabel('Invoice approval withdrawal reason').fill('Synthetic unsent reason');
            assert(await reviewPanel.getByRole('button', { name:'Review withdrawal' }).isEnabled());
          };
          const queueWrites = [];
          const trackWrites = req => {
            if (new URL(req.url()).pathname.startsWith(approvalRoute + '/') && req.method() !== 'GET')
              queueWrites.push(req.method());
          };
          p.on('request', trackWrites);
          await openCurrentReview();
          const policyReason = ui.getByLabel('Invoice approval policy reason');
          await policyReason.fill('Unrelated synthetic policy input');
          const queuePath = url => url.pathname === approvalRoute + '/instances';
          let releaseRefresh;
          const held = new Promise(resolve => { releaseRefresh = resolve; });
          await p.route(queuePath, async route => {
            await held;
            await route.fulfill({ status:503, json:{} });
          }, { times:1 });
          const refreshing = p.waitForRequest(req => queuePath(new URL(req.url())));
          await ui.getByRole('button', { name:'Show overdue invoice reviews' }).click();
          await refreshing;
          try {
            assert.equal(await reviewPanel.count(), 0, 'retire inspected review while the filter is loading');
            await ui.getByText('Loading invoice reviews…').waitFor();
          } finally {
            releaseRefresh();
          }
          const retryQueue = ui.getByRole('button', { name:'Retry overdue invoice reviews' });
          await retryQueue.waitFor();
          await ui.getByText(/Invoice reviews could not be loaded/).waitFor();
          assert.equal(await reviewPanel.count(), 0);
          assert.equal(await reviewPicker.count(), 0);
          assert.equal(await ui.getByText(/No overdue invoice reviews/).count(), 0);
          assert.equal(await policyReason.inputValue(), 'Unrelated synthetic policy input');
          const retried = wait(p, approvalRoute + '/instances');
          await retryQueue.click();
          assert.equal(new URL((await retried).url()).searchParams.get('timing'), 'overdue');
          // Simulate a full page followed by a repeated cursor. Never use the synthetic rows for a write.
          await p.route(queuePath, async route => {
            const result = await (await route.fetch()).json();
            const rows = [result.approvals[0], ...Array.from({length:49}, () => ({ ...result.approvals[0], id:randomUUID() }))]
              .sort((a,b) => a.id.localeCompare(b.id));
            await route.fulfill({ json:{ ...result, approvals:rows, nextAfter:rows.at(-1).id } });
          }, { times:1 });
          await ui.getByRole('button', { name:'Show all invoice reviews' }).click();
          await reviewPicker.waitFor();
          assert.equal(await reviewPicker.inputValue(), '');
          assert(await inspectReview.isDisabled());
          await openCurrentReview();
          const more = ui.getByRole('button', { name:'More invoice reviews' });
          await p.route(queuePath, async route => {
            const after = new URL(route.request().url()).searchParams.get('after');
            const result = await (await route.fetch()).json();
            await route.fulfill({ json:{ ...result, approvals:[], nextAfter:after } });
          }, { times:1 });
          await more.click();
          const retryAll = ui.getByRole('button', { name:'Retry all invoice reviews' });
          await retryAll.waitFor();
          assert.equal(await more.count(), 0);
          assert.equal(await reviewPanel.count(), 0);
          const restarted = wait(p, approvalRoute + '/instances');
          await retryAll.click();
          assert.equal(new URL((await restarted).url()).searchParams.has('after'), false);
          await openCurrentReview();
          await p.route(queuePath, route => route.fulfill({ status:403, json:{} }), { times:1 });
          await ui.getByRole('button', { name:'Show overdue invoice reviews' }).click();
          await ui.getByText(/Invoice approval access could not be verified/).waitFor();
          assert.equal(await reviewPicker.count(), 0);
          assert.equal(await reviewPanel.count(), 0);
          assert.equal(await policyReason.count(), 0);
          await load(requester);
          await reviewPicker.waitFor();
          assert.equal(await policyReason.inputValue(), '');
          assert.equal(await reviewPicker.inputValue(), '');
          assert.deepEqual(queueWrites, []);
          p.off('request', trackWrites);
          const timedReviewId = review.id;
          await seedRequiredApprovalStageChannels(pool,ids.manager.id);
          const grantPath = '/api/v1/work-approvals/delegations';
          const namedSecond = await open(ids.second);
          const grantsUi = namedSecond.p.getByRole('region',{name:'Prospective canonical delegation'});
          const grantChoices = wait(namedSecond.p,grantPath+'/choices');
          await grantsUi.getByRole('button',{name:'Load canonical delegation configuration'}).click();
          assert.equal((await body(grantChoices)).invoiceDelegation,true);
          const since = new Date(Date.now()+45_000).toISOString();
          const until = new Date(Date.now()+20*60_000).toISOString();
          const grantDefinition = {
            delegateUserId:delegate.id,role:'Admin',invoiceBatchIds:[draft.batch.id],sourceKinds:['Invoice'],
            clockBasis:'UTC',cohort:'NewInstances',startsAt:since,endsAt:until,
          };
          const outOfScopeGrant = await request(grantPath,{method:'POST',identity:ids.second,body:{
            expectedOwnerKey:await readApprovalOwner(request,ids.second),requestId:randomUUID(),
            definition:{...grantDefinition,invoiceBatchIds:[randomUUID()]},reason:'Synthetic unscoped invoice delegation',
          }});
          assert.equal(outOfScopeGrant.status,422,JSON.stringify(outOfScopeGrant.body));
          await grantsUi.getByLabel('Existing delegate account').selectOption(delegate.id);
          await grantsUi.getByLabel('Delegated held role').selectOption('Admin');
          await grantsUi.getByLabel('Delegation source kinds').selectOption('Invoice');
          await grantsUi.getByLabel('Invoice batch IDs').fill(draft.batch.id);
          await grantsUi.getByLabel('Delegation clock').selectOption('UTC');
          await grantsUi.getByLabel('Delegation cohort').selectOption('NewInstances');
          await grantsUi.getByLabel('Delegation starts UTC').fill(since);
          await grantsUi.getByLabel('Delegation ends UTC').fill(until);
          await grantsUi.getByLabel('Delegation adoption reason').fill('Synthetic prospective invoice delegation');
          const grantWait = wait(namedSecond.p,grantPath,'POST');
          await grantsUi.getByRole('button',{name:'Review delegation'}).click();
          const reviewScope = grantsUi.getByRole('dialog',{name:'Review delegation'});
          await reviewScope.getByText(draft.batch.id,{exact:true}).waitFor();
          await reviewScope.getByRole('button',{name:'Confirm delegation'}).click();
          const grant = (await body(grantWait,201)).delegation;
          assert.deepEqual(grant.definition,grantDefinition);
          const duplicateGrant = await request(grantPath,{method:'POST',identity:ids.second,body:{
            expectedOwnerKey:await readApprovalOwner(request,ids.second),requestId:randomUUID(),
            definition:grantDefinition,reason:'Synthetic overlapping invoice delegation',
          }});
          assert.equal(duplicateGrant.status,409,JSON.stringify(duplicateGrant.body));
          assert.equal(ok(await request(approvalRoute+'/instances/'+timedReviewId,{identity:delegate})).approval.delegations,undefined);
          const firstDeadline = new Date(Date.parse(review.createdAt) + 120_000).toISOString();
          assert.deepEqual(review.stageDeadline, {
            stage:0, dueAt:firstDeadline, observedAt:review.stageDeadline?.observedAt, overdue:false,
          });
          const overduePath = approvalRoute + '/instances?' + new URLSearchParams({engagementId:roots.engagement.id, timing:'overdue'});
          assert.deepEqual(ok(await request(overduePath)).approvals, []);
          const attempts = async (kind, instanceId = timedReviewId, stage = 0) => (await pool.query(`select a.attempt,a.failure,a.created_at,count(r.id)::int as receipts
            from invoice_stage_notice_clocks c join invoice_stage_notice_events e on e.action_id=c.action_id
            join invoice_stage_notice_attempts a on a.event_id=e.id
            left join invoice_stage_notice_receipts r on (r.event_id,r.attempt)=(a.event_id,a.attempt)
            where c.instance_id=$1 and c.stage=$2 and e.kind=$3 group by a.event_id,a.attempt order by a.attempt`,
          [instanceId,stage,kind])).rows;
          const waitUntil = async (time) => {
            const remaining = time-Date.now()+80;
            if (remaining>0) await delay(remaining);
          };
          await processInvoiceStageNotices(pool);
          assert.deepEqual(await attempts('Reminder'), []);
          await waitUntil(Date.parse(firstDeadline)-60_000);
          await Promise.all([processInvoiceStageNotices(pool),processInvoiceStageNotices(pool)]);
          assert.deepEqual((await attempts('Reminder')).map(x=>[x.attempt,x.failure,x.receipts]), [[1,null,1]]);
          const setEscalationScope = active => pool.query(`update user_organization_scopes set active=$1
            where user_id=$2 and organization_id=$3 and legal_entity_id=$4`,[active,escalation.id,f.organizationId,f.legalEntityId]);
          await setEscalationScope(false);
          let failedDelivery;
          try {
            await waitUntil(Date.parse(firstDeadline));
            await Promise.all([processInvoiceStageNotices(pool),processInvoiceStageNotices(pool)]);
            const overdueAttempts = await attempts('Overdue');
            assert.deepEqual(overdueAttempts.map(x=>[x.attempt,x.failure,x.receipts]), [[1,'RECIPIENT_UNAVAILABLE',0]]);
            await assertTimedApprovalAudits(pool,f,timedReviewId,'InvoiceBatch',[
              ['Reminder',1,1,'REMINDER_WINDOW'],['Overdue',1,0,'RECIPIENT_UNAVAILABLE'],
            ]);
            failedDelivery = overdueAttempts[0].created_at;
          } finally {
            await setEscalationScope(true);
          }
          await processInvoiceStageNotices(pool);
          assert.equal((await attempts('Overdue')).length,1);
          const escalationView = ok(await request(approvalRoute+'/instances/'+timedReviewId,{identity:escalation}));
          const forbiddenDecision = await request(approvalRoute+'/instances/'+timedReviewId+'/decisions',{
            method:'POST', identity:escalation,
            body:{expectedOwnerKey:escalationView.ownerKey,requestId:randomUUID(),expectedSequence:0,
              decision:'Approved',reason:'Synthetic escalation target cannot decide'},
          });
          assert.equal(forbiddenDecision.status,409,JSON.stringify(forbiddenDecision.body));
          assert.equal(forbiddenDecision.body.error.code,'INVOICE_APPROVAL_CONFLICT');
          assert.deepEqual(ok(await request(approvalRoute+'/instances/'+timedReviewId)).approval.state,
            {status:'Pending',sequence:0,currentStage:0});
          await load(requester);
          const overdueResponse = p.waitForResponse(response => {
            const url = new URL(response.url());
            return url.pathname === approvalRoute + '/instances' && url.searchParams.get('timing') === 'overdue';
          });
          await ui.getByRole('button', {name:'Show overdue invoice reviews'}).click();
          const overdue = await body(overdueResponse);
          assert.deepEqual(overdue.approvals.map(row => row.id), [review.id]);
          assert.equal(overdue.approvals[0].stageDeadline.overdue, true);
          assert.equal((await request(overduePath, {identity:ids.reader})).status, 403);
          const outside = await request(overduePath, {scope:{organizationId:f.organizationId, legalEntityId:f.otherLegalEntityId}});
          assert.equal(outside.status, 403);
          assert.equal(outside.body.approvals, undefined);
          await ui.getByText('Showing overdue invoice review stages.').waitFor();
          await ui.getByLabel('Invoice batch review', {exact:true}).selectOption(review.id);
          await ui.getByRole('button', {name:'Inspect invoice review'}).click();
          await ui.getByRole('region', {name:'Inspected invoice review'}).getByText(/Stage 1 due.*Overdue/).waitFor();
          assert.deepEqual(ok(await request(overduePath + '&after=' + review.id)).approvals, []);
          const loadInbox = async identity => {
            const notifications=[];
            let after, ownerKey;
            do {
              const page=ok(await request(`${work}/inbox${after?`?after=${encodeURIComponent(after)}`:''}`,{identity}));
              notifications.push(...page.notifications);
              ownerKey=page.ownerKey;
              after=page.nextAfter;
            } while (after);
            return {notifications,ownerKey};
          };
          let delegatedOverdue;
          for (const [identity, sequence] of [
            [ids.manager, 0],
            [delegate, 1],
          ]) {
            const actor = await open(identity);
            await load(actor);
            const a = actor.ui,
              page = actor.p;
            if (sequence === 0) {
              const inbox = page.getByRole('region', { name: 'Canonical work approval notifications' }),
                inboxWait = wait(page, work + '/inbox');
              await inbox.getByRole('button', { name: 'Load my governed notifications' }).click();
              const inboxData = await body(inboxWait),
                notice = inboxData.notifications.find(
                  (x) => x.kind === 'invoice-batch-approval' && x.instanceId === review.id && !x.reminder,
                );
              assert(notice, 'Named approver receives canonical in-app event');
              const card = inbox.getByRole('article', { name: 'Governed notification ' + notice.id });
              await card.getByText(/Invoice batch/).waitFor();
              const readWait = wait(page, work + '/inbox/' + notice.id + '/read', 'POST');
              await card
                .getByRole('button', { name: 'Mark governed notification read ' + notice.id })
                .click();
              assert((await body(readWait)).notification.readAt);
              const reminder = inboxData.notifications.find(x=>x.kind==='invoice-batch-approval'&&x.instanceId===timedReviewId&&x.reminder);
              assert.equal(reminder?.readAt,null);
              const reminderCard = inbox.getByRole('article',{name:'Governed notification '+reminder.id});
              await reminderCard.getByRole('heading',{name:/Reminder - /}).waitFor();
              const reminderRead = wait(page,work+'/inbox/'+reminder.id+'/read','POST');
              await reminderCard.getByRole('button',{name:'Mark governed notification read '+reminder.id}).click();
              assert((await body(reminderRead)).notification.readAt);
            }
            if (sequence === 0) {
              const bulk = page.getByRole('region', { name: 'Reviewed invoice bulk decisions' });
              await bulk.getByLabel('Invoice bulk engagement').selectOption(roots.engagement.id);
              await bulk.getByLabel('Invoice bulk review reference').fill(review.id);
              w = wait(page, approvalRoute + '/instances/' + review.id);
              await bulk.getByRole('button', { name: 'Inspect invoice bulk source' }).click();
              const inspected = await body(w);
              assert.equal(inspected.batch.lineCount, 1);
              assert.equal(inspected.approval.delegations,undefined);
              await bulk.getByLabel('Invoice bulk decision').selectOption('Approved');
              await bulk.getByLabel('Invoice bulk reason').fill('Synthetic reviewed decision');
              await bulk.getByLabel('I inspected this retained source and stage').check();
              await bulk.getByRole('button', { name: 'Add reviewed invoice' }).click();
              const staleReview = review,
                staleRow = bulk.getByRole('article', { name: 'Reviewed invoice ' + staleReview.id });
              const {rows:[retainedIdentity]} = await pool.query(
                'select generations from invoice_review_identity_receipts where instance_id=$1',[staleReview.id]);
              const alternateWorker = 'synthetic-invoice-reassigned-reviewer';
              await pool.query(`insert into employees
                (id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)
                values($1,$1,'Synthetic reassigned reviewer','invoice-reassigned@example.test','Reviewer','Finance',
                  'US','director-commercial','Active',$2,$3)`,[alternateWorker,f.organizationId,f.legalEntityId]);
              const {rows:[originalLink]} = await pool.query(
                'select employee_record_id,employee_id from users where id=$1',[ids.manager.id]);
              await pool.query('update users set employee_record_id=$2,employee_id=$2 where id=$1',[ids.manager.id,alternateWorker]);
              try {
                const stale = ok(await request(approvalRoute + '/instances/' + staleReview.id,{identity:ids.requester}));
                assert.equal(stale.approval.current,false);
                assert.equal(stale.batch.state,'Under Review');
                assert.deepEqual(stale.approval.state,staleReview.state);
              } finally {
                await pool.query('update users set employee_record_id=$2,employee_id=$3 where id=$1',
                  [ids.manager.id,originalLink.employee_record_id,originalLink.employee_id]);
              }
              const inspectStale = async viewer => {
                await load(viewer);
                await viewer.ui.getByLabel('Invoice batch review',{exact:true}).selectOption(staleReview.id);
                const selectedReview = wait(viewer.p,approvalRoute + '/instances/' + staleReview.id);
                await viewer.ui.getByRole('button',{name:'Inspect invoice review'}).click();
                assert.equal((await body(selectedReview)).approval.current,false,'restoring the old link still requires a new review');
              };
              await inspectStale(actor);
              const reviewerPanel = a.getByRole('region',{name:'Inspected invoice review'});
              await reviewerPanel.getByText('This review is stale. The original requester can withdraw it and submit a fresh review.').waitFor();
              assert.equal(await reviewerPanel.getByRole('button',{name:'Review invoice decision'}).count(),0);
              assert.equal(await reviewerPanel.getByRole('button',{name:'Review withdrawal'}).count(),0);
              const staleDecision = await request(approvalRoute + '/instances/' + staleReview.id + '/decisions',{
                method:'POST',identity:ids.manager,
                body:{expectedOwnerKey:inspected.ownerKey,expectedSequence:staleReview.state.sequence,
                  requestId:randomUUID(),decision:'Approved',reason:'Synthetic refusal after reviewer relink'},
              });
              assert.equal(staleDecision.status,409,JSON.stringify(staleDecision.body));

              await inspectStale(requester);
              const recovery = requester.ui.getByRole('region',{name:'Inspected invoice review'});
              await recovery.getByText('This review is stale. Withdraw it, inspect the draft again and submit a fresh review under the effective policy.').waitFor();
              const withdrawButton = recovery.getByRole('button',{name:'Review withdrawal'});
              assert.equal(await withdrawButton.isDisabled(),true);
              await recovery.getByLabel('Invoice approval withdrawal reason').fill('Synthetic reviewer link changed');
              let withdrawals = 0;
              requester.p.on('request', req => {
                if (req.method() === 'POST' && req.url().endsWith('/' + staleReview.id + '/withdrawals')) withdrawals++;
              });
              const withdrawalDialog = recovery.getByRole('dialog', { name: 'Review withdrawal' });
              await withdrawButton.click();
              await withdrawalDialog.getByText(/This review is stale/).waitFor();
              await withdrawalDialog.getByText('Synthetic reviewer link changed').waitFor();
              await withdrawalDialog.getByRole('button', { name: 'Cancel' }).click();
              assert(await withdrawButton.evaluate(el => el === document.activeElement));
              await withdrawButton.click();
              await requester.p.evaluate(() => window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
              await recovery.waitFor({ state: 'detached' });
              assert.equal(withdrawals, 0);
              await inspectStale(requester);
              assert.equal(await recovery.getByLabel('Invoice approval withdrawal reason').inputValue(), '');
              await recovery.getByLabel('Invoice approval withdrawal reason').fill('Synthetic reviewer link changed');
              const withdrawalUrl = '**' + approvalRoute + '/instances/' + staleReview.id + '/withdrawals';
              let acknowledgeWithdrawal;
              const acceptedWithdrawal = new Promise(resolve=>{ acknowledgeWithdrawal=resolve; });
              await requester.p.route(withdrawalUrl, async route => {
                const committed = await route.fetch();
                acknowledgeWithdrawal(committed);
                await route.abort('failed');
              }, {times:1});
              await withdrawButton.click();
              await withdrawalDialog.getByRole('button', { name: 'Confirm withdrawal' }).click();
              const withdrawal = await acceptedWithdrawal;
              assert.equal(withdrawals, 1);
              const {approval:cancelled} = await body(withdrawal,201);
              const receiptButton = requester.ui.getByRole('button',{name:'Read original invoice approval receipt'});
              await receiptButton.waitFor();
              const withdrawalReceipt = wait(requester.p,approvalRoute + '/receipts/withdrawal/' + cancelled.cancellation.requestId);
              await receiptButton.click();
              const recoveredReceipt = await body(withdrawalReceipt);
              assert.equal(recoveredReceipt.approval.cancellation.id,cancelled.cancellation.id);
              assert.equal(cancelled.state.status,'Cancelled');
              assert.deepEqual(cancelled.transitions,staleReview.transitions);
              assert.equal(cancelled.cancellation.reason,'Synthetic reviewer link changed');
              await assertReviewCancellationAudit(pool, {
                instanceId:staleReview.id,batchId:draft.batch.id,actor:ids.requester,
                headers:new Headers(withdrawal.headers()),reason:'Scoped review withdrawal.',
              });
              assert.deepEqual((await pool.query(
                'select generations from invoice_review_identity_receipts where instance_id=$1',[staleReview.id])).rows[0],retainedIdentity);
              const submitAgain = async () => {
                const nextSource = ok(
                  await request(approvalRoute + '/sources/' + draft.batch.id, { identity: ids.requester }),
                );
                return ok(
                  await request(approvalRoute + '/requests', {
                    method: 'POST',
                    identity: ids.requester,
                    body: {
                      expectedOwnerKey: nextSource.ownerKey,
                      requestId: randomUUID(),
                      batchId: draft.batch.id,
                      expectedPolicyId: policy.id,
                      expectedLineCount: nextSource.batch.lineCount,
                      expectedLineageHash: nextSource.batch.lineageHash,
                      reason: 'Synthetic fresh review',
                    },
                  }),
                  201,
                ).approval;
              };
              const reopenedSource = wait(requester.p,approvalRoute + '/sources/' + draft.batch.id);
              await requester.ui.getByRole('button',{name:'Inspect withdrawn invoice draft'}).click();
              const {batch:reopened} = await body(reopenedSource);
              assert.equal(reopened.id,draft.batch.id);
              assert.equal(reopened.state,'Draft');
              assert.equal(reopened.lineageHash,staleReview.lineageHash);
              await requester.ui.getByRole('region',{name:'Inspected invoice Draft source'}).waitFor();
              const freshSubmit = requester.ui.getByRole('button',{name:'Submit invoice Draft for review'});
              assert.equal(await freshSubmit.isDisabled(),true);
              await requester.ui.getByLabel('Invoice batch review policy').selectOption(policy.id);
              await requester.ui.getByLabel('Invoice approval request reason').fill('Synthetic fresh review after relink');
              assert.equal(await freshSubmit.isDisabled(),true,'resubmission requires a fresh lineage confirmation');
              await requester.ui.getByLabel('I inspected the retained lineage and control total').check();
              const submitted = wait(requester.p,approvalRoute + '/requests','POST');
              await freshSubmit.click();
              review = (await body(submitted,201)).approval;
              assert.notEqual(review.id,staleReview.id);
              assert.equal(review.sequence,staleReview.sequence+1);
              assert.equal(review.policy.id,policy.id);
              assert.equal(review.current,true);
              assert.deepEqual(review.transitions,[]);
              const {rows:[newIdentity]} = await pool.query(
                'select generations from invoice_review_identity_receipts where instance_id=$1',[review.id]);
              assert.ok(Number(newIdentity.generations[ids.manager.id])>Number(retainedIdentity.generations[ids.manager.id]));
              assert.equal(
                (
                  await pool.query(
                    'select count(*)::int n from invoice_draft_occupancies where batch_id=$1',
                    [draft.batch.id],
                  )
                ).rows[0].n,
                1,
              );
              const queue = async (region, p, instance, choice, why) => {
                await region.getByLabel('Invoice bulk review reference').fill(instance.id);
                const lookup = wait(p, approvalRoute + '/instances/' + instance.id);
                await region.getByRole('button', { name: 'Inspect invoice bulk source' }).click();
                await body(lookup);
                await region.getByText('named approver ' + ids.manager.id, { exact: false }).waitFor();
                await region.getByText('stage 1', { exact: false }).waitFor();
                await region.getByLabel('Invoice bulk decision').selectOption(choice);
                await region.getByLabel('Invoice bulk reason').fill(why);
                await region.getByLabel('I inspected this retained source and stage').check();
                await region.getByRole('button', { name: 'Add reviewed invoice' }).click();
                return region.getByRole('article', { name: 'Reviewed invoice ' + instance.id });
              };
              const selfBulk = requester.p.getByRole('region', { name: 'Reviewed invoice bulk decisions' });
              await selfBulk.getByLabel('Invoice bulk engagement').selectOption(roots.engagement.id);
              const selfRow = await queue(
                selfBulk,
                requester.p,
                review,
                'Approved',
                'Synthetic self refusal',
              );
              let selfReply = wait(
                requester.p,
                approvalRoute + '/instances/' + review.id + '/decisions',
                'POST',
              );
              await selfBulk.getByRole('button', { name: 'Execute reviewed invoice decisions' }).click();
              assert.equal((await selfReply).status(), 409);
              await selfRow.getByText(/Denied/).waitFor();
              assert.equal(
                (
                  await pool.query(
                    'select count(*)::int n from invoice_batch_approval_transitions where instance_id=$1',
                    [review.id],
                  )
                ).rows[0].n,
                0,
              );
              const rejectedReview = review;
              let rejectedRow = await queue(
                bulk,
                page,
                rejectedReview,
                'Rejected',
                'Synthetic reviewed rejection',
              );
              await pool.query(
                "create function synthetic_invoice_bulk_recipient_refusal() returns trigger language plpgsql as $$begin raise exception 'synthetic recipient refusal' using errcode='IBA03';end$$;create trigger synthetic_invoice_bulk_recipient_refusal before insert on invoice_batch_approval_recipients for each row execute function synthetic_invoice_bulk_recipient_refusal()",
              );
              w = wait(page, approvalRoute + '/instances/' + rejectedReview.id + '/decisions', 'POST');
              await bulk.getByRole('button', { name: 'Execute reviewed invoice decisions' }).click();
              assert.equal((await w).status(), 409);
              await staleRow.getByText(/Denied/).waitFor();
              await rejectedRow.getByText(/Denied/).waitFor();
              assert.equal(
                (
                  await pool.query(
                    'select count(*)::int n from invoice_batch_approval_transitions where instance_id=$1',
                    [rejectedReview.id],
                  )
                ).rows[0].n,
                0,
              );
              assert.equal(
                (
                  await pool.query(
                    'select count(*)::int n from invoice_draft_occupancies where batch_id=$1',
                    [draft.batch.id],
                  )
                ).rows[0].n,
                1,
              );
              await pool.query(
                'drop trigger synthetic_invoice_bulk_recipient_refusal on invoice_batch_approval_recipients;drop function synthetic_invoice_bulk_recipient_refusal()',
              );
              await rejectedRow
                .getByRole('button', { name: 'Remove reviewed invoice ' + rejectedReview.id })
                .click();
              rejectedRow = await queue(
                bulk,
                page,
                rejectedReview,
                'Rejected',
                'Synthetic deliberate fresh review',
              );
              w = wait(page, approvalRoute + '/instances/' + rejectedReview.id + '/decisions', 'POST');
              await bulk.getByRole('button', { name: 'Execute reviewed invoice decisions' }).click();
              assert.equal((await body(w, 201)).approval.state.status, 'Rejected');
              await rejectedRow.getByText(/Confirmed/).waitFor();
              assert.equal(
                (
                  await pool.query(
                    'select count(*)::int n from invoice_batch_approval_transitions where instance_id=$1',
                    [staleReview.id],
                  )
                ).rows[0].n,
                0,
              );
              assert.equal(
                (
                  await pool.query(
                    'select count(*)::int n from invoice_draft_occupancies where batch_id=$1',
                    [draft.batch.id],
                  )
                ).rows[0].n,
                1,
              );
              review = await submitAgain();
              const row = await queue(bulk, page, review, 'Approved', 'Synthetic current decision');
              let recorded, finished;
              const confirmed = new Promise((resolve) => {
                finished = resolve;
              });
              await page.route(
                '**/api/v1/invoice-batch-approvals/instances/' + review.id + '/decisions',
                async (intercepted) => {
                  const response = await intercepted.fetch();
                  assert.equal(response.status(), 201, await response.text());
                  recorded = await response.json();
                  finished();
                  await intercepted.abort('failed');
                },
                { times: 1 },
              );
              await bulk.getByRole('button', { name: 'Execute reviewed invoice decisions' }).click();
              await confirmed;
              await row.getByText(/Uncertain/).waitFor();
              assert.equal(
                await row.getByRole('button', { name: 'Remove reviewed invoice ' + review.id }).isDisabled(),
                true,
              );
              assert.equal(
                (
                  await pool.query(
                    'select count(*)::int n from invoice_batch_approval_transitions where instance_id=$1',
                    [review.id],
                  )
                ).rows[0].n,
                1,
              );
              assert.equal(
                await bulk.getByRole('button', { name: 'Execute reviewed invoice decisions' }).isDisabled(),
                true,
              );
              const originalScope = await page.evaluate(() =>
                sessionStorage.getItem('workos_organization_scope'),
              );
              await page.evaluate(() => {
                const scope = JSON.parse(sessionStorage.getItem('workos_organization_scope'));
                sessionStorage.setItem(
                  'workos_organization_scope',
                  JSON.stringify({ ...scope, legalEntityId: 'synthetic-other-entity' }),
                );
                window.dispatchEvent(new Event('workos:organization-scope-changed'));
              });
              await bulk.getByRole('button', { name: 'Show queue for current account and scope' }).click();
              assert.equal(
                await bulk.getByRole('article').count(),
                0,
                'A different entity cannot see prior decisions or reasons',
              );
              await page.evaluate((scope) => {
                sessionStorage.setItem('workos_organization_scope', scope);
                window.dispatchEvent(new Event('workos:organization-scope-changed'));
              }, originalScope);
              await bulk.getByRole('button', { name: 'Show queue for current account and scope' }).click();
              await row.getByText(/Uncertain/).waitFor();
              const requestId = recorded.approval.transitions[0].requestId;
              w = wait(page, approvalRoute + '/receipts/decision/' + requestId);
              await row.getByRole('button', { name: 'Read original invoice decision receipt' }).click();
              assert.equal((await body(w)).approval.state.sequence, 1);
              await row.getByText(/Confirmed/).waitFor();
              assert.equal(
                await row.getByRole('button', { name: 'Remove reviewed invoice ' + review.id }).isEnabled(),
                true,
              );
              await load(actor);
              await a.getByLabel('Invoice batch review', { exact: true }).selectOption(review.id);
              w = wait(page, approvalRoute + '/instances/' + review.id);
              await a.getByRole('button', { name: 'Inspect invoice review' }).click();
              assert.equal((await body(w)).approval.state.currentStage, 1);
              await a.getByText(/Read only. A named reviewer or eligible delegate/).waitFor();
              assert.equal(await a.getByLabel('Invoice approval decision', { exact: true }).count(), 0);
            } else {
              await a.getByLabel('Invoice batch review', { exact: true }).selectOption(review.id);
              w = wait(page, approvalRoute + '/instances/' + review.id);
              await a.getByRole('button', { name: 'Inspect invoice review' }).click();
              const inspected = await body(w);
              assert.equal(inspected.batch.lineCount, 1);
              const delegated = inspected.approval.delegations[0];
              assert.equal(delegated.delegationId,grant.id);
              assert.equal(delegated.delegateUserId,delegate.id);
              assert.equal(delegated.eligible,true);
              const delegatedInbox = ok(await request(work+'/inbox',{identity:delegate}));
              assert(delegatedInbox.notifications.some(n=>n.instanceId===review.id &&
                n.eventKey==='approval.action_required' && n.transitionSequence===1));
              await a.getByRole('region',{name:'Retained canonical delegation evidence'}).getByText(/Stage 2: named account/).waitFor();
              const secondDeadline = new Date(Date.parse(inspected.approval.transitions[0].createdAt) + 120_000).toISOString();
              assert.deepEqual(inspected.approval.stageDeadline, {
                stage:1, dueAt:secondDeadline, observedAt:inspected.approval.stageDeadline?.observedAt, overdue:false,
              });
              assert.deepEqual(ok(await request(overduePath)).approvals, []);
              await waitUntil(Date.parse(secondDeadline)-60_000);
              await processInvoiceStageNotices(pool);
              for (const receiptOwner of [ids.second,delegate]) {
                const inbox = ok(await request(work+'/inbox',{identity:receiptOwner}));
                assert(inbox.notifications.some(n=>n.instanceId===review.id && n.transitionSequence===1 && n.reminder===true));
              }
              assert.deepEqual(await attempts('Overdue',review.id,1),[]);
              await waitUntil(Date.parse(secondDeadline));
              await Promise.all([processInvoiceStageNotices(pool),processInvoiceStageNotices(pool)]);
              assert.deepEqual((await attempts('Overdue',review.id,1)).map(row=>[row.attempt,row.failure,row.receipts]),[[1,null,3]]);
              const overdueReceipts=await Promise.all([
                [ids.second,'current_stage_approver'],[delegate,'current_stage_approver'],[escalation,'escalation_target'],
              ].map(async ([recipient,reason])=>{
                const currentInbox=await loadInbox(recipient);
                const matches=currentInbox.notifications.filter(n=>n.instanceId===review.id&&
                  n.transitionSequence===1&&n.eventKey==='approval.overdue_or_escalated');
                assert.equal(matches.length,1);
                const [receipt]=matches;
                assert.deepEqual(receipt.reasons,[reason]);
                assert.equal(receipt.policyClass,'CONTROL_MANDATORY');
                assert.equal(receipt.locale,'fr');
                await assertApprovalStageIntent(pool,receipt,recipient.id,'InvoiceBatch');
                return receipt;
              }));
              assert.equal(new Set(overdueReceipts.map(row=>row.eventId)).size,1);
              assert.equal(new Set(overdueReceipts.map(row=>row.operationId)).size,1);
              assert.equal(new Set(overdueReceipts.map(row=>row.deliveryId)).size,3);
              [,delegatedOverdue]=overdueReceipts;
              assert.deepEqual(ok(await request(overduePath,{identity:delegate})).approvals.map(row=>row.id),[review.id]);
              const openReview = a.getByRole('button', { name: 'Review invoice decision' });
              const decisionDialog = a.getByRole('dialog', { name: 'Review invoice decision' });
              const choice = a.getByLabel('Invoice approval decision', { exact: true });
              const reason = a.getByLabel('Invoice approval decision reason');
              let decisionPosts = 0;
              page.on('request', req => {
                if (req.method() === 'POST' && req.url().endsWith('/' + review.id + '/decisions')) decisionPosts++;
              });
              await choice.selectOption('Rejected');
              await reason.fill('   ab   ');
              assert(await openReview.isDisabled());
              await reason.fill('Synthetic disputed amount');
              const viewport = page.viewportSize();
              await page.setViewportSize({ width: 375, height: 720 });
              await openReview.click();
              await decisionDialog.getByRole('button', { name: 'Confirm rejection' }).waitFor();
              await decisionDialog.getByText(/· Reject batch$/).waitFor();
              await decisionDialog.getByText('Synthetic disputed amount').waitFor();
              assert(await decisionDialog.evaluate(el => {
                const bounds = el.getBoundingClientRect();
                return bounds.left >= 0 && bounds.right <= window.innerWidth && el.scrollWidth <= el.clientWidth;
              }));
              await page.keyboard.press('Escape');
              await decisionDialog.waitFor({ state: 'hidden' });
              assert(await openReview.evaluate(el => el === document.activeElement));
              if (viewport) await page.setViewportSize(viewport);
              w = wait(page, approvalRoute + '/instances/' + review.id);
              await a.getByRole('button', { name: 'Inspect invoice review' }).click();
              await body(w);
              assert.equal(await choice.inputValue(), '');
              assert.equal(await reason.inputValue(), '');
              assert.equal(decisionPosts, 0);
              await choice.selectOption('Approved');
              await a.getByLabel('Invoice approval decision reason').fill('Synthetic stage');
              w = wait(page, approvalRoute + '/instances/' + review.id + '/decisions', 'POST');
              await a.getByRole('button', { name: 'Review invoice decision' }).click();
              await decisionDialog.getByText(/· Approve stage$/).waitFor();
              const totalText = inspected.approval.currency + ' ' + inspected.approval.total;
              await decisionDialog.getByText(totalText, { exact: true }).and(decisionDialog.locator('p')).waitFor();
              await decisionDialog.getByText('Synthetic stage', { exact: true }).waitFor();
              await decisionDialog.getByText(new RegExp(delegated.id)).waitFor();
              await decisionDialog.getByText(new RegExp(review.id)).waitFor();
              await decisionDialog.getByText(/Inspect batch lines/).click();
              await inspectTimeLine(decisionDialog, inspected.batch.lines[0]);
              const references = decisionDialog.getByText('Batch references', { exact: true });
              const lineage = decisionDialog.getByText('Retained lineage ' + review.lineageHash, { exact: true });
              assert.equal(await lineage.isVisible(), false);
              await references.press('Enter');
              await lineage.waitFor();
              await decisionDialog.getByText('Batch ' + inspected.batch.id, { exact: true }).waitFor();
              await references.press('Enter');
              assert.equal(await lineage.isVisible(), false);
              assert.ok(await references.evaluate(el => document.activeElement === el));
              assert.equal(decisionPosts, 0);
              await decisionDialog.getByRole('button', { name: 'Confirm approval' }).click();
              const decided = await body(w, 201);
              assert.equal(decisionPosts, 1);
              assert.equal(decided.approval.state.sequence, sequence + 1);
              assert.equal(decided.approval.transitions[1].actorId,delegate.id);
              assert.equal(decided.approval.transitions[1].delegationBindingId,delegated.id);
              assert.equal(decided.approval.stageDeadline, undefined);
            }
            assert.equal(
              (
                await pool.query('select count(*)::int n from invoice_draft_occupancies where batch_id=$1', [
                  draft.batch.id,
                ])
              ).rows[0].n,
              1,
            );
            assert.deepEqual(actor.errors, []);
            assert.deepEqual(actor.external, []);
          }
          assert.equal(ok(await request(route + '/batches/' + draft.batch.id)).batch.state, 'Approved');
          ok(await request(grantPath+'/'+grant.id+'/revoke',{method:'POST',identity:ids.second,body:{
            expectedOwnerKey:await readApprovalOwner(request,ids.second),requestId:randomUUID(),reason:'Synthetic invoice delegation revoked',
          }}),201);
          const retainedReview = ok(await request(approvalRoute+'/instances/'+review.id,{identity:delegate})).approval;
          assert.equal(retainedReview.delegations[0].eligible,false);
          assert.equal(retainedReview.transitions[1].delegationBindingId,retainedReview.delegations[0].id);
          const revokedInbox=await loadInbox(delegate);
          assert(revokedInbox.notifications.some(row=>row.id===delegatedOverdue.id));
          const readDelegate=expectedOwnerKey=>request(`${work}/inbox/${delegatedOverdue.id}/read`,{method:'POST',identity:delegate,
            body:{expectedOwnerKey}});
          const setDelegateScope=active=>pool.query(`update user_organization_scopes set active=$1
            where user_id=$2 and (organization_id,legal_entity_id)=($3,$4)`,[active,delegate.id,f.organizationId,f.legalEntityId]);
          await setDelegateScope(false);
          try {
            assert.equal((await readDelegate(revokedInbox.ownerKey)).status,403);
          } finally { await setDelegateScope(true); }
          assert(ok(await readDelegate(await readApprovalOwner(request,delegate))).notification.readAt);
          const namedAfterRevocation=await loadInbox(ids.second);
          const retainedOverdue=namedAfterRevocation.notifications.find(row=>row.eventId===delegatedOverdue.eventId);
          assert(retainedOverdue);
          const readNamed=ok(await request(`${work}/inbox/${retainedOverdue.id}/read`,{method:'POST',identity:ids.second,
            body:{expectedOwnerKey:namedAfterRevocation.ownerKey}}));
          assert(readNamed.notification.readAt);
          console.log('Delegated invoice stage overdue produced one event, three scoped Email intents and scope-checked historical receipts.');
          await waitUntil(failedDelivery.getTime()+60_000);
          await Promise.all([processInvoiceStageNotices(pool),processInvoiceStageNotices(pool)]);
          assert.deepEqual((await attempts('Overdue')).map(x=>[x.attempt,x.failure,x.receipts]),
            [[1,'RECIPIENT_UNAVAILABLE',0],[2,null,2]]);
          const owner = ok(await request(work + '/inbox',{identity:escalation}));
          const escalated = owner.notifications.find(x=>x.instanceId===timedReviewId&&x.eventKey==='approval.overdue_or_escalated');
          assert.deepEqual(escalated?.reasons,['escalation_target']);
          assert.equal(escalated.policyClass,'CONTROL_MANDATORY');
          assert.equal(escalated.locale,'fr');
          assert.equal(escalated.title,'Facture en retard');
          assert.equal(escalated.body,'Étape 1 pour invoice-batch/'+draft.batch.id+'.');
          const named = ok(await request(work + '/inbox',{identity:ids.manager}));
          const namedNotice = named.notifications.find(x=>x.eventId===escalated.eventId);
          assert.deepEqual(namedNotice?.reasons,['current_stage_approver']);
          await assertApprovalStageIntent(pool,namedNotice,ids.manager.id,'InvoiceBatch');
          await assertApprovalStageIntent(pool,escalated,escalation.id,'InvoiceBatch');
          const readEscalation = (identity, expectedOwnerKey) => request(work+'/inbox/'+escalated.id+'/read',{
            method:'POST', identity, body:{expectedOwnerKey},
          });
          assert.equal((await readEscalation(ids.manager,named.ownerKey)).status,404);
          const escalationBrowser = await open(escalation);
          const escalationInbox = escalationBrowser.p.getByRole('region',{name:'Canonical work approval notifications'});
          await escalationInbox.getByRole('button',{name:'Load my governed notifications'}).click();
          const overdueCard = escalationInbox.getByRole('article',{name:'Governed notification '+escalated.id});
          await overdueCard.getByRole('heading',{name:'Facture en retard'}).waitFor();
          const escalatedRead = wait(escalationBrowser.p,work+'/inbox/'+escalated.id+'/read','POST');
          await overdueCard.getByRole('button',{name:'Mark governed notification read '+escalated.id}).click();
          assert((await body(escalatedRead)).notification.readAt);
          assert.equal(ok(await request(work+'/inbox',{identity:ids.manager})).notifications.find(x=>x.id===namedNotice.id).readAt,null);
          const retainedTiming = ok(await request(approvalRoute+'/instances/'+timedReviewId)).approval.stageNoticeDeliveries;
          assert.deepEqual(retainedTiming.map(x=>[x.stage,x.kind,x.attempts,x.status]),
            [[0,'Reminder',1,'Delivered'],[0,'Overdue',2,'Delivered']]);
          await requester.p.evaluate(() =>
            window.dispatchEvent(new Event('workos:organization-scope-switch-requested')),
          );
          await requester.ui
            .getByText('Account, role or scope changed. Unsent invoice approval inputs were cleared.')
            .waitFor();
          assert.deepEqual(requester.errors, []);
          assert.deepEqual(requester.external, []);
          console.log('Real React/API/PostgreSQL invoice review passed two named stages, reviewer relink recovery and withdrawal receipt reconciliation.');
        } finally {
          for (const ctx of contexts) await ctx.close();
          if (browser) await browser.close();
          await fixture.close();
        }
      }
    },
  );
});
