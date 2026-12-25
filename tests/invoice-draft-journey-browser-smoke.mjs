import { fileURLToPath } from 'node:url';
import { startFixtureServer } from './support/compiled-fixture-server.mjs';
import { chooseInvoiceOwner, exerciseOwnerDirectory } from './support/invoice-owner-journey.mjs';
import { chromium } from 'playwright';
import { workPermissions } from './support/work-assignment-test.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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

      const route = '/api/v1/invoice-drafts',
        available = ok(await request(b + '/register')).items;
      assert.equal(available.length, 1);
      const item = available[0];
      const selectedOwner = await exerciseOwnerDirectory(pool, request, ids, roots.engagement.id);
      const fixture = await startFixtureServer({
        root: fileURLToPath(new URL('../', import.meta.url)),
        fixtures: ['invoice-draft'],
        apiUrl,
      });
      let browser, ctx;
      try {
        const origin = fixture.url;
        browser = await chromium.launch({ headless: true });
        ctx = await browser.newContext({ viewport: { width: 1800, height: 1400 }, timezoneId: 'UTC' });
        await ctx.addInitScript(
          ({ user, scope, token }) => {
            sessionStorage.setItem('workos_session', JSON.stringify(user));
            sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
            sessionStorage.setItem('workos_api_token', token);
          },
          {
            user: {
              id: ids.requester.id,
              employeeId: ids.requester.id,
              userName: ids.requester.username,
              name: 'Synthetic invoice actor',
              role: 'Admin',
              permissionRole: 'Admin',
              permissions: [
                ...workPermissions,
                'notifications.view',
                'commercial.contracts.view',
                'commercial.tm_billing.view',
                'commercial.invoice_drafts.view',
                'commercial.invoice_drafts.prepare',
                'commercial.invoice_drafts.cancel',
              ],
            },
            scope: { organizationId: f.organizationId, legalEntityId: f.legalEntityId },
            token: tokenFor(ids.requester),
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
        const query = new URLSearchParams({
          engagement: roots.engagement.id,
          client: roots.contract.clientId,
          contract: roots.contract.id,
        });
        await p.goto(origin + '/tests/fixtures/invoice-draft.html?' + query);
        const ui = p.getByRole('region', { name: 'Invoice-ready draft batches' }),
          wait = (path, method = 'GET') =>
            p.waitForResponse((r) => new URL(r.url()).pathname === path && r.request().method() === method),
          body = async (w, status = 200) => {
            const r = await w;
            assert.equal(r.status(), status, await r.text());
            return r.json();
          };
        const load = async () => {
          const a = wait(route + '/batches'),
            r = wait(b + '/register');
          await ui.getByRole('button', { name: 'Load drafts and available items' }).click();
          return [await body(a), await body(r)];
        };
        const loadButton = ui.getByRole('button', { name: 'Load drafts and available items' });
        const receiptButton = ui.getByRole('button', { name: 'Read original invoice draft receipt' });
        const readOnlyWrites = [];
        const countWrites = req => {
          if (req.method() !== 'GET' && new URL(req.url()).pathname.startsWith(route + '/')) readOnlyWrites.push(req.method());
        };
        p.on('request', countWrites);
        const failOnce = (path, status) => p.route('**' + path, intercepted =>
          intercepted.fulfill({ status, json: { error: 'Synthetic unavailable source' } }), { times: 1 });
        await failOnce(b + '/register', 503);
        await loadButton.click();
        await ui.getByText('Invoice drafts or available items could not be loaded. Try loading them again.').waitFor();
        assert.equal(await ui.getByLabel('Invoice draft', { exact: true }).count(), 0);
        assert.equal(await receiptButton.count(), 0);
        let list = await load();
        await ui.getByText('No invoice drafts are visible in the current scope.').waitFor();
        assert.deepEqual(readOnlyWrites, []);
        p.off('request', countWrites);
        assert.equal(list[1].items.length, 1);
        await ui.getByLabel('Invoice engagement').selectOption(roots.engagement.id);
        await ui.getByLabel('Invoice period start').fill(fx.today);
        await ui.getByLabel('Invoice period end').fill(fx.today);
        await ui.getByLabel('Invoice period basis').selectOption('WORK_DATE');
        await failOnce(route + '/owner-choices?*', 503);
        await ui.getByRole('button',{name:'Find owners'}).click();
        await ui.getByText('Owner search is unavailable. Check the engagement and try again.').waitFor();
        assert.equal(await ui.getByRole('listitem').count(),0);
        await chooseInvoiceOwner(ui, selectedOwner);
        const prepare = ui.getByRole('group', { name: 'Create an invoice draft' });
        const originalViewport = p.viewportSize();
        await p.setViewportSize({ width: 360, height: 740 });
        assert.ok(await prepare.evaluate(node => node.scrollWidth <= node.clientWidth &&
          node.getBoundingClientRect().right <= window.innerWidth));
        await p.setViewportSize(originalViewport);
        await ui.getByLabel('Invoice draft reason').fill('a'.repeat(1001));
        await prepare.getByText('Enter a reason of 3 to 1,000 characters.').waitFor();
        assert.ok(await prepare.getByRole('button', { name: 'Create invoice Draft' }).isDisabled());
        await ui.getByLabel('Invoice draft reason').fill('Synthetic draft');
        await ui.getByLabel('Confirm the displayed client, contract and currency').check();
        let created, notify;
        const confirmed = new Promise((resolve) => {
          notify = resolve;
        });
        await p.route(
          '**/api/v1/invoice-drafts/batches',
          async (intercepted) => {
            const response = await intercepted.fetch();
            assert.equal(response.status(), 201, await response.text());
            created = await response.json();
            notify();
            await intercepted.abort('failed');
          },
          { times: 1 },
        );
        await ui.getByRole('button', { name: 'Create invoice Draft' }).click();
        await confirmed;
        assert.equal(created.batch.ownerUserId, selectedOwner.id);
        assert.equal(created.batch.ownerRole, 'Admin');
        await ui.getByText(/may still be in flight/).waitFor();
        await failOnce(route + '/receipts/batch/' + created.batch.requestId, 503);
        await receiptButton.click();
        await ui.getByText('The original receipt is unavailable. Check the receipt again before making another change.').waitFor();
        assert.ok(await loadButton.isDisabled());
        await failOnce(route + '/receipts/batch/' + created.batch.requestId, 403);
        await receiptButton.click();
        await ui.getByText('Receipt access could not be confirmed. Check your role and scope before checking the original receipt again.').waitFor();
        assert.equal(await ui.getByLabel('Invoice draft reason').count(), 0);
        assert.ok(await loadButton.isDisabled());
        assert.ok((await ui.innerText()).includes(created.batch.requestId));
        const receipt = wait(route + '/receipts/batch/' + created.batch.requestId);
        p.on('request', countWrites);
        await failOnce(b + '/register', 503);
        await ui.getByRole('button', { name: 'Read original invoice draft receipt' }).click();
        assert.equal((await body(receipt)).batch.id, created.batch.id);
        await ui.getByText(/Original receipt confirmed. The latest details are unavailable/).waitFor();
        assert.equal(await receiptButton.count(), 0);
        assert.equal(await ui.getByLabel('Invoice draft', {exact:true}).count(), 0);
        const retryRefresh = ui.getByRole('button', {name:'Retry draft refresh'});
        // The saved draft can fall outside the first page of visible drafts.
        await p.route('**' + route + '/batches', intercepted => intercepted.fulfill({json:list[0]}), {times:1});
        await retryRefresh.press('Enter');
        await ui.getByText('Original receipt confirmed. Available items refreshed.').waitFor();
        assert.equal(await ui.getByLabel('Invoice draft', {exact:true}).inputValue(), created.batch.id);
        await ui.getByText(/Retained lines 0/).waitFor();
        assert.equal(await retryRefresh.count(), 0);
        p.off('request', countWrites);
        assert.deepEqual(readOnlyWrites, []);
        assert.equal((await pool.query('select count(*)::int n from invoice_draft_batches')).rows[0].n, 1);
        let post;
        // Put the actual eligible item on a second page behind unrelated register entries.
        const cursor = randomUUID();
        let secondPage;
        await p.route('**' + b + '/register', async intercepted => {
          const response = await intercepted.fetch();
          secondPage = await response.json();
          const [actual] = secondPage.items;
          assert.equal(actual.id, item.id);
          const outside = {
            ...actual, id: cursor,
            evidence: {...actual.evidence, workDate: shift(created.batch.periodStart, -1)},
          };
          await intercepted.fulfill({response, json: {...secondPage, nextAfter: cursor, items: [
            {...actual, id: randomUUID(), clientId: 'other-client'}, outside,
          ]}});
        }, {times: 1});
        await p.route('**' + b + '/register?after=' + cursor, intercepted =>
          intercepted.fulfill({json: secondPage}), {times: 1});
        await load();
        const createDraft = ui.getByRole('button', { name: 'Create invoice Draft' });
        const draftConfirmation = ui.getByLabel('Confirm the displayed client, contract and currency');
        await createDraft.waitFor();
        assert.equal(await draftConfirmation.isChecked(), false, 'recovered batch must not pre-confirm a new draft');
        assert.equal(await createDraft.isDisabled(), true);
        assert.equal(await ui.getByRole('group', {name: 'Batch owner', exact: true}).count(), 0);
        assert.ok(!(await ui.innerText()).includes(selectedOwner.name));
        for (const label of ['Invoice engagement', 'Invoice period start', 'Invoice period end',
          'Invoice period basis', 'Invoice draft reason']) {
          assert.equal(await ui.getByLabel(label, { exact: true }).inputValue(), '', label);
        }
        await ui.getByLabel('Invoice draft', { exact: true }).selectOption(created.batch.id);
        let read = wait(route + '/batches/' + created.batch.id);
        await ui.getByRole('button', { name: 'Inspect invoice draft' }).click();
        await body(read);
        const availablePicker = ui.getByLabel('Available invoice item');
        await ui.getByText(/No matching items loaded yet/).waitFor();
        assert.equal(await availablePicker.locator('option').count(), 1);
        const compact = ui.getByRole('button', {name:/^Available item /});
        const matches = ui.getByRole('group', {name:'Matching time entries'});
        await p.setViewportSize({width:320,height:740});
        await compact.waitFor();
        assert.ok(await compact.isDisabled());
        assert.equal(await availablePicker.isVisible(), false);
        await ui.getByRole('button', {name: 'More available items', exact: true}).press('Enter');
        const option = availablePicker.locator('option').nth(1);
        await option.waitFor({state: 'attached'});
        assert.equal(await availablePicker.locator('option').count(), 2);
        assert.equal(await option.getAttribute('value'), item.id);
        assert.ok((await option.innerText()).includes('Work ' + item.evidence.workDate));
        assert.ok((await option.innerText()).includes('Eligible ' + item.eligibleOn));
        const displayDate = iso => new Intl.DateTimeFormat('en-GB', {
          day:'numeric', month:'short', year:'numeric', timeZone:'UTC',
        }).format(new Date(iso + 'T00:00:00Z'));
        const choice = matches.getByRole('button', {name:/Work /});
        await compact.press('Enter');
        await choice.waitFor();
        assert.equal(await matches.getByRole('button').count(), 1);
        await choice.press('Escape');
        assert.equal(await compact.getAttribute('aria-expanded'), 'false');
        assert.ok(await compact.evaluate(el => document.activeElement === el));
        assert.equal(await availablePicker.inputValue(), '');
        for (const width of [320,375]) {
          await p.setViewportSize({width,height:740});
          await compact.press('Enter');
          await choice.waitFor();
          await choice.press('Enter');
          assert.ok(await compact.evaluate(el => document.activeElement === el));
          assert.equal(await availablePicker.inputValue(), item.id);
          const text = await compact.innerText();
          assert.ok(text.includes('Work ' + displayDate(item.evidence.workDate)));
          assert.ok(text.includes('Eligible ' + displayDate(item.eligibleOn)));
          assert.ok(text.includes('USD 125.15'));
          assert.ok(await compact.evaluate(el => el.getBoundingClientRect().right <= innerWidth &&
            [el,...el.querySelectorAll('span')].every(node => node.scrollWidth <= node.clientWidth)));
          await ui.getByLabel('Invoice item reason').fill('Preserve this reason');
          await compact.press('Enter');
          assert.equal(await choice.getAttribute('aria-pressed'), 'true');
          await choice.press('Enter');
          assert.equal(await ui.getByLabel('Invoice item reason').inputValue(), 'Preserve this reason');
          await p.setViewportSize(originalViewport);
          await availablePicker.waitFor();
          assert.equal(await availablePicker.inputValue(), item.id);
          assert.equal(await ui.getByLabel('Invoice item reason').inputValue(), 'Preserve this reason');
          await p.setViewportSize({width,height:740});
          await compact.press('Enter');
          await matches.getByRole('button',{name:'Clear selection'}).press('Enter');
          assert.equal(await availablePicker.inputValue(), '');
          assert.equal(await ui.getByLabel('Invoice item reason').inputValue(), '');
          assert.ok(await ui.getByRole('button',{name:'Reserve selected whole item'}).isDisabled());
        }
        await p.setViewportSize(originalViewport);
        const cancelReason = ui.getByLabel('Invoice cancellation reason');
        const review = ui.getByRole('button', { name: 'Review cancellation' });
        const dialog = ui.getByRole('dialog', { name: 'Review invoice cancellation' });
        const cancelPath = route + '/batches/' + created.batch.id + '/cancellations';
        const writes = [];
        p.on('request', req => {
          if (req.method() === 'POST' && new URL(req.url()).pathname === cancelPath) writes.push(req.postDataJSON());
        });
        await cancelReason.fill('  ab  ');
        assert(await review.isDisabled());
        await cancelReason.fill('Synthetic empty draft');
        await review.click();
        await dialog.getByText('There are no reserved items to release.').waitFor();
        await p.keyboard.press('Escape');
        await dialog.waitFor({state:'hidden'});
        assert(await review.evaluate(el => document.activeElement === el));
        await ui.getByLabel('Available invoice item').selectOption(item.id);
        const itemReason = ui.getByLabel('Invoice item reason');
        const references = ui.getByText('Item references', {exact: true});
        await references.press('Enter');
        await ui.getByText('Item ' + item.id + ' version 1 · Event ' + item.eventId).waitFor();
        await ui.getByText('Submission ' + item.evidence.submissionId + ' · Snapshot ' + item.snapshotId).waitFor();
        const reserve = ui.getByRole('button', { name: 'Reserve selected whole item' });
        await itemReason.fill('First selection');
        await ui.getByLabel('Available invoice item').selectOption('');
        assert.equal(await references.count(), 0);
        assert.equal(await itemReason.inputValue(), '');
        assert.ok(await reserve.isDisabled());
        await ui.getByLabel('Available invoice item').selectOption(item.id);
        await itemReason.fill('a'.repeat(1001));
        assert.ok(await reserve.isDisabled());
        await itemReason.fill('Synthetic reserve');
        await ui.getByLabel('Invoice engagement').selectOption(roots.engagement.id);
        await ui.getByLabel('Invoice draft reason').fill('Another draft in progress');
        const refreshedRegister = wait(b + '/register');
        read = wait(route + '/batches/' + created.batch.id);
        post = wait(route + '/batches/' + created.batch.id + '/lines', 'POST');
        await ui.getByRole('button', { name: 'Reserve selected whole item' }).click();
        const line = await body(post, 201);
        assert.equal(line.total.amount, '125.15');
        await ui.getByText('Item reserved. Available items refreshed.').waitFor();
        assert.equal((await body(refreshedRegister)).items.length, 0);
        assert.equal(await ui.getByLabel('Invoice draft', {exact:true}).inputValue(), created.batch.id);
        assert.equal(await ui.getByLabel('Available invoice item').inputValue(), '');
        assert.ok(await reserve.isDisabled());
        let detail = await body(read);
        assert.equal(detail.lines[0].id, line.line.id);
        await ui.getByText(/Retained lines 1/).waitFor();
        await ui.getByText('No available time entries match this draft and its period.').waitFor();
        const inspectedDraft = ui.getByRole('region', {name:'Inspected invoice draft'});
        const summaryText = await inspectedDraft.innerText();
        assert.match(summaryText, /1\. Work on /);
        assert.ok(!summaryText.includes('Cancelled draft totals'));
        for (const id of [created.batch.id, created.batch.ownerUserId, line.line.itemId, line.line.eventId, line.line.snapshotId])
          assert.ok(!summaryText.includes(id));
        const referencesButton = inspectedDraft.getByText('Owner and draft references', {exact:true});
        await referencesButton.press('Enter');
        assert.ok((await inspectedDraft.innerText()).includes(created.batch.ownerUserId));
        await referencesButton.press('Enter');
        await ui.getByText('Supporting evidence', { exact: true }).click();
        await inspectedDraft.getByText('Snapshot ' + line.line.snapshotId, {exact:true}).waitFor();
        assert.ok((await inspectedDraft.innerText()).includes(line.line.eventId));
        assert.equal(await ui.getByLabel('Invoice draft reason').inputValue(), 'Another draft in progress');
        assert.equal(await itemReason.inputValue(), '');
        const source = detail.lines[0].evidence;
        await ui.getByText('Work entry ' + source.entryId + ' · Submission ' + source.submissionId).waitFor();
        await ui.getByText('Work approval decision ' + source.decisionId).waitFor();
        await ui.getByText('Adopted billing rate ' + source.billingAdoptionId).waitFor();
        assert.equal(await cancelReason.inputValue(), '');
        await cancelReason.fill('Synthetic old reason');
        await ui.getByRole('button', { name: 'Inspect invoice draft' }).click();
        await ui.getByText(/Retained lines 1/).waitFor();
        assert.equal(await cancelReason.inputValue(), '');
        await cancelReason.fill('Synthetic preserve reservation');
        await p.setViewportSize({ width: 375, height: 720 });
        assert(await ui.evaluate(el => el.scrollWidth <= el.clientWidth));
        await review.click();
        await dialog.getByText('Draft → Cancelled').waitFor();
        await dialog.getByText('USD 125.15', { exact: true }).waitFor();
        await dialog.getByText(/releases 1 reserved item/).waitFor();
        await dialog.getByText(new RegExp(created.batch.id)).waitFor();
        assert(await dialog.evaluate(el => {
          const bounds = el.getBoundingClientRect();
          return bounds.left >= 0 && bounds.right <= window.innerWidth && el.scrollWidth <= el.clientWidth;
        }));
        await dialog.getByText('Review reserved items').click();
        await dialog.getByText(new RegExp(line.line.eventId)).waitFor();
        await dialog.getByRole('button', { name: 'Keep batch' }).click();
        assert(await review.evaluate(el => document.activeElement === el));
        await review.click();
        await p.evaluate(() => window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
        await ui.getByText(/Unsent invoice draft inputs were cleared/).waitFor();
        assert.equal(await dialog.count(), 0);
        assert.equal(writes.length, 0);
        await p.setViewportSize({ width: 1800, height: 1400 });
        await load();
        await ui.getByLabel('Invoice draft', { exact: true }).selectOption(created.batch.id);
        read = wait(route + '/batches/' + created.batch.id);
        await ui.getByRole('button', { name: 'Inspect invoice draft' }).click();
        const inspected = await body(read);
        assert.equal(await cancelReason.inputValue(), '');
        await cancelReason.fill('  Synthetic cancellation  ');
        await review.click();
        await dialog.getByText('Synthetic cancellation', { exact: true }).waitFor();
        assert.equal(writes.length, 0);
        let acknowledge;
        const accepted = new Promise(resolve => { acknowledge = resolve; });
        await p.route('**' + cancelPath, async intercepted => {
          const committed = await intercepted.fetch();
          acknowledge(committed);
          await intercepted.abort('failed');
        }, { times: 1 });
        await dialog.getByRole('button', { name: 'Confirm cancellation' }).click();
        const { cancellation } = await body(accepted, 201);
        assert.equal(writes.length, 1);
        assert.equal(writes[0].expectedCancellationToken, inspected.cancellationToken);
        assert.equal(writes[0].expectedLineCount, 1);
        assert.equal(writes[0].reason, 'Synthetic cancellation');
        assert.equal(writes[0].requestId, cancellation.requestId);
        await ui.getByText(/may still be in flight/).waitFor();
        assert(await review.isDisabled());
        const readCancellation = wait(route + '/receipts/cancellation/' + cancellation.requestId);
        await ui.getByRole('button', { name: 'Read original invoice draft receipt' }).click();
        assert.equal((await body(readCancellation)).cancellation.id, cancellation.id);
        await ui.getByText('Cancellation confirmed by the original receipt. Reload the register.').waitFor();
        assert.equal(writes.length, 1);
        list = await load();
        assert.equal(list[1].items[0].id, item.id);
        await ui.getByLabel('Invoice draft', { exact: true }).selectOption(created.batch.id);
        read = wait(route + '/batches/' + created.batch.id);
        await ui.getByRole('button', { name: 'Inspect invoice draft' }).click();
        detail = await body(read);
        assert.equal(detail.batch.state, 'Cancelled');
        await ui.getByText(/Retained lines 1/).waitFor();
        await ui.getByText('Cancelled draft totals are historical.').waitFor();
        assert.equal(await review.count(), 0);
        assert.equal(detail.lines[0].id, line.line.id);
        assert.equal(detail.total.amount, '125.15');
        p.on('request', countWrites);
        await ui.getByLabel('Invoice engagement').selectOption(roots.engagement.id);
        await ui.getByLabel('Invoice draft reason').fill('Separate unfinished draft');
        for (const [status, message] of [
          [404, 'This invoice draft is no longer available. Reload the list to choose another draft.'],
          [403, 'Invoice access could not be confirmed. Check your role and scope, then reload.'],
        ]) {
          await failOnce(route + '/batches/' + created.batch.id + '?forCancellation=true', status);
          await ui.getByRole('button', { name: 'Inspect invoice draft' }).click();
          await ui.getByText(message).waitFor();
          assert.equal(await ui.getByLabel('Invoice draft', { exact: true }).count(), 0);
          assert.equal(await receiptButton.count(), 0);
          assert.ok(!(await ui.innerText()).includes('125.15'));
          await load();
          assert.equal(await ui.getByLabel('Invoice draft reason').inputValue(),
            status === 404 ? 'Separate unfinished draft' : '');
          await ui.getByLabel('Invoice draft', { exact: true }).selectOption(created.batch.id);
          await ui.getByRole('button', { name: 'Inspect invoice draft' }).click();
          await ui.getByText(/Retained lines 1/).waitFor();
        }
        assert.deepEqual(readOnlyWrites, []);
        p.off('request', countWrites);
        await p.evaluate(() => window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
        await ui
          .getByText('Account, role or scope changed. Unsent invoice draft inputs were cleared.')
          .waitFor();
        assert.equal(await ui.getByLabel('Invoice draft', { exact: true }).count(), 0);
        assert.deepEqual(errors, []);
        assert.deepEqual(external, []);
        console.log(
          'invoice Draft real React/API/PostgreSQL create, lost-response reconciliation, reserve, cancel and scope-switch journey passed.',
        );
      } finally {
        if (ctx) await ctx.close();
        if (browser) await browser.close();
        await fixture.close();
      }
    },
  );
});
