import {captureInvoices, compareInvoices, checkReferenceErrors} from './support/invoice-recovery.mjs';
import {assertFinalInvoiceReview} from './support/invoice-approval-finality.mjs';
import {assertInvoiceSuccessProjection,configureInvoiceSuccessChannels,invoiceSuccessProjection,
  invoiceSuccessSettings} from './support/invoice-success-channel-test.mjs';
import { INVOICE_EXPORT_EVENT_KEYS } from '../shared/invoice-export-notification.mjs';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {waitForAdvisoryWaiter} from './support/lifecycle-lock-test.mjs';
import {assertNoticeRecoveryAudit, noticeRecoveryState, readNoticeRecoveryAudit} from './support/invoice-notice-recovery-audit-test.mjs';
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
    'settings.manage',
    'timesheets.reopen_approved',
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
    'commercial.invoice_export.recover_notices',
    'integrations.invoice_alert_routes.manage',
    'commercial.invoice_batch.confirm',
  ])
    await pool.query(
      "insert into role_permissions(role_name,permission_key,enabled)values('Admin',$1,true)on conflict(role_name,permission_key)do update set enabled=true",
      [k],
    );
  await withCommercialApi(
    { databaseUrl, identities: ids, onServerError: (s) => process.stderr.write(s) },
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
      const correctionPath=work+'/instances/'+submitted.instance.id+'/correction-evidence';
      const inspectWork=async()=>ok(await request(correctionPath)).correctionEvidence;
      const inspectReferences=async()=>(await inspectWork()).retainedReferences;
      assert.deepEqual(await inspectReferences(),[]);
      const expectedOwnerKey=await readApprovalOwner(request,ids.manager);
      const {policy:reopenPolicy}=ok(await request(work+'/reopen-policy',{method:'POST',body:{
        expectedOwnerKey,expectedLatestId:null,enabled:true,reason:'Synthetic correction policy for the valuation race'}}),201);
      const observedReopen=(await inspectWork()).reopen;
      assert.equal(observedReopen.policyId,reopenPolicy.id);
      assert.equal(observedReopen.eligibility,'eligible',JSON.stringify(observedReopen));
      const reopenPath=correctionPath.replace('/correction-evidence','/reopenings');
      const reopen=()=>request(reopenPath,{method:'POST',body:{
        expectedOwnerKey,policyId:reopenPolicy.id,inspectionKey:observedReopen.inspectionKey,
        requestId:randomUUID(),reason:'Synthetic inspected reopen before a valuation'}});
      const firstValuation=()=>request(base + '/valuations', {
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
        });
      await pool.query(`create function delay_test_valuation_after_source_lock() returns trigger language plpgsql as $$begin
        perform pg_advisory_xact_lock(hashtextextended('synthetic-work-reopen-valuation',0));return new;end $$;
        create trigger z_test_delay_valuation before insert on commercial_tm_valuations
        for each row execute function delay_test_valuation_after_source_lock()`);
      const barrier=await pool.connect();
      let valuationAttempt,reopenAttempt;
      try {
        await barrier.query('begin');
        await barrier.query("select pg_advisory_xact_lock(hashtextextended('synthetic-work-reopen-valuation',0))");
        valuationAttempt=firstValuation();
        const valuationPid=await waitForAdvisoryWaiter(pool,barrier.processID);
        reopenAttempt=reopen();
        const deadline=Date.now()+5000;
        let waiting=false;
        do {
          const {rows:[observed]}=await pool.query(`select exists(select from pg_stat_activity
            where datname=current_database() and $1::integer=any(pg_blocking_pids(pid))) waiting`,[valuationPid]);
          waiting=observed.waiting;
          if (!waiting) await delay(25);
        } while (!waiting && Date.now()<deadline);
        assert(waiting,'Reopen should wait for the competing valuation’s timesheet share lock.');
      } finally {
        await barrier.query('rollback');
        barrier.release();
        await Promise.allSettled([valuationAttempt,reopenAttempt]);
        await pool.query('drop trigger z_test_delay_valuation on commercial_tm_valuations;drop function delay_test_valuation_after_source_lock()');
      }
      const calc=ok(await valuationAttempt,201).valuation;
      const raced=await reopenAttempt;
      assert.equal(raced.status,409,JSON.stringify(raced.body));
      assert.equal((await pool.query('select status from timesheets where id=$1',[submitted.instance.timesheetId])).rows[0].status,'Approved');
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
      const valuationReferences=['tmValuation'];
      assert.deepEqual(await inspectReferences(),valuationReferences);
      assert.equal((await inspectWork()).reopen.eligibility,'downstream');
      const staleReopen=await reopen();
      assert.equal(staleReopen.status,409,JSON.stringify(staleReopen.body));
      const periodRange={engagementId:roots.engagement.id,start:fx.today,end:fx.today};
      const period=ok(await request(base+'/period-summary?'+new URLSearchParams({...periodRange,includeMembershipKey:'true'})));
      ok(await request(base+'/period-versions',{method:'POST',body:{...periodRange,membershipKey:period.membershipKey,
        expectedOwnerKey:period.ownerKey}}),201);
      valuationReferences.push('tmPeriodSnapshot');
      assert.deepEqual(await inspectReferences(),valuationReferences);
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
      const reviewReferences=[...valuationReferences,'billingReview'];
      assert.deepEqual(await inspectReferences(),reviewReferences);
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
      const registerReferences=[...reviewReferences,'billingEligibility','billingRegister'];
      assert.deepEqual(await inspectReferences(),registerReferences);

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
        const earlierDraft=ok(await request(route+'/batches',{method:'POST',body:{...create,requestId:randomUUID()}}),201);
        const reserveEarlier={expectedOwnerKey:earlierDraft.ownerKey,requestId:randomUUID(),
          itemId:item.id,itemVersion:1,expectedLineCount:0,reason:'Synthetic earlier invoice reservation'};
        ok(await request(route+'/batches/'+earlierDraft.batch.id+'/lines',{method:'POST',body:reserveEarlier}),201);
        const lineReferences=[...registerReferences,'invoiceDraftLine'];
        const reservedReferences=[...lineReferences,'invoiceReservation'];
        assert.deepEqual(await inspectReferences(),reservedReferences);
        ok(await request(route+'/batches/'+earlierDraft.batch.id+'/cancellations',{method:'POST',body:{
          expectedOwnerKey:earlierDraft.ownerKey,requestId:randomUUID(),expectedLineCount:1,reason:'Synthetic released reservation'}}),201);
        assert.deepEqual(await inspectReferences(),lineReferences);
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
        assert.deepEqual(await inspectReferences(),reservedReferences);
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
        const invoiceReviewReferences=[...reservedReferences,'invoiceReview'];
        assert.deepEqual(await inspectReferences(),invoiceReviewReferences);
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
        await assertFinalInvoiceReview({pool, request, batchId: draft.batch.id, instanceId: submitted.id,
          requester: ids.requester, ownerKey: invoiceRequesterKey, state: 'Approved'});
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
        const priceLine=ok(await request(csv+'/batches/'+draft.batch.id)).batch.lines[0];
        const retainedPrice=ok(await request(csv+'/batches/'+draft.batch.id+'/lines/'+priceLine.lineId+'/pricing')).pricing;
        assert.equal(retainedPrice.version,'governed-tm/1');
        assert.equal(retainedPrice.ceiling,null);
        assert.equal(retainedPrice.roundingBasis,retainedPrice.rawAmount);
        assert.equal(retainedPrice.snapshotId,priceLine.snapshotId);

        for (const k of [
          'commercial.invoice_drafts.view',
          'commercial.invoice_export.view',
          'commercial.invoice_export.create',
          'commercial.invoice_batch.confirm',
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
        await configureInvoiceSuccessChannels(pool,request,ids.manager);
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
        const approvedCapture = captureInvoices(databaseUrl);
        assert.equal(approvedCapture.artifacts, 0);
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
        // Queue two distinct requests behind a locked batch so both inspect the same approval.
        const gate = await pool.connect();
        const attempts = [];
        const queueExport = async (body, blocker) => {
          attempts.push(request(csv + '/exports', { method: 'POST', body }));
          const deadline = Date.now() + 5000;
          do {
            const {rows:[waiting]} = await pool.query(`select pid from pg_stat_activity
              where datname=current_database() and $1::integer=any(pg_blocking_pids(pid))`, [blocker]);
            if (waiting) return waiting.pid;
            await delay(25);
          } while (Date.now() < deadline);
          assert.fail('The competing invoice export did not wait for the batch lock.');
        };
        const other = {...cmd, requestId:randomUUID()};
        try {
          await gate.query('begin');
          await gate.query('select id from invoice_draft_batches where id=$1 for update', [cmd.batchId]);
          const first = await queueExport(cmd, gate.processID);
          await queueExport(other, first);
          attempts.push(request(csv + '/exports', { method: 'POST', body: cmd }));
        } finally {
          await gate.query('rollback');
          gate.release();
          await Promise.allSettled(attempts);
        }
        const [accepted, conflict, replay] = await Promise.all(attempts);
        assert.equal(conflict.status, 409, JSON.stringify(conflict.body));
        assert.equal(conflict.body.error.code, 'INVOICE_CSV_SOURCE');
        assert.equal((await request(csv + '/receipts/' + other.requestId)).status, 404);
        const raced = [accepted, replay];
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
        const visibleOutstanding=async()=>ok(await request('/lifecycle/Project/'+roots.project.id+'/readiness')).evidence.tmBilling.visibleUnconfirmedItems;
        const outstandingBefore=await visibleOutstanding();
        assert.ok(outstandingBefore>0);
        compareInvoices(databaseUrl, approvedCapture, {matches:false, artifacts:1, confirmations:0, unresolved:0});
        const beforeConfirmation = captureInvoices(databaseUrl);
        const confirmationPath = csv + '/confirmations',
          inspection = ok(await request(csv + '/confirmation-sources/' + draft.batch.id)),
          confirmationSource = inspection.source;
        assert.equal(confirmationSource.state, 'Exported');
        const exportReferences=[...invoiceReviewReferences,'invoiceExport'];
        assert.deepEqual(await inspectReferences(),exportReferences);
        await assertFinalInvoiceReview({pool, request, batchId: draft.batch.id, instanceId: submitted.id,
          requester: ids.requester, ownerKey: invoiceRequesterKey, state: 'Exported'});
        assert.equal(confirmationSource.artifactSha256, result.artifact.sha256);
        assert.equal(
          (await request(csv + '/confirmation-sources/' + draft.batch.id, { identity: ids.reader })).status,
          403,
        );
        assert.equal(
          (await request(csv + '/confirmation-sources/' + draft.batch.id, { identity: ids.denied })).status,
          404,
        );
        const confirmationCmd = {
          expectedOwnerKey: inspection.ownerKey,
          requestId: randomUUID(),
          batchId: draft.batch.id,
          artifactId: result.artifact.id,
          artifactVersion: result.artifact.version,
          artifactSha256: result.artifact.sha256,
          currency: result.artifact.currency,
          total: result.artifact.total,
          reference: 'SYNTHETIC-INVOICE-REFERENCE',
          reason: 'Synthetic manual attestation',
        };
        assert.equal(
          (
            await request(confirmationPath, {
              method: 'POST',
              body: { ...confirmationCmd, artifactSha256: 'b'.repeat(64) },
            })
          ).status,
          409,
        );
        await assert.rejects(
          pool.query(
            "insert into invoice_batch_confirmations(id,organization_id,legal_entity_id,batch_id,artifact_id,artifact_version,artifact_sha256,currency,total,confirmation_kind,external_reference,actor_id,active_role,request_id,request_fingerprint,reason,operation_id)values($1,$2,$3,$4,$5,1,$6,$7,$8,'MANUAL_ATTESTATION','SYNTHETIC-DIRECT',$9,'Admin',$10,$11,'Synthetic direct refusal','synthetic-direct')",
            [
              randomUUID(),
              f.organizationId,
              f.legalEntityId,
              draft.batch.id,
              result.artifact.id,
              result.artifact.sha256,
              result.artifact.currency,
              result.artifact.total,
              ids.manager.id,
              randomUUID(),
              'a'.repeat(64),
            ],
          ),
          (e) => e.code === 'IBC01',
        );
        await pool.query(`
          create function downgrade_synthetic_confirmation_audit() returns trigger language plpgsql as $$
          begin
            if new.module='Invoice Billing Confirmation' and new.action='Record Manual Attestation' then
              new.old_value=null;
              new.new_value=new.new_value - array['batchState','artifactVersion'];
            end if;
            return new;
          end $$;
          create trigger downgrade_synthetic_confirmation_audit before insert on audit_logs
          for each row execute function downgrade_synthetic_confirmation_audit()
        `);
        try {
          const refused = await request(confirmationPath, {method: 'POST', body: confirmationCmd});
          assert.equal(refused.status, 409, JSON.stringify(refused.body));
          const {rows:[retained]} = await pool.query(`
            select invoice_batch_governed_state($1::uuid) as state,
              exists(select from invoice_batch_confirmations where batch_id=$1) as confirmation,
              exists(select from invoice_export_notice_events where batch_id=$1 and confirmation_id is not null) as notice,
              exists(select from audit_logs where module='Invoice Billing Confirmation') as audit
          `, [draft.batch.id]);
          assert.deepEqual(retained, {state:'Exported', confirmation:false, notice:false, audit:false});
        } finally {
          await pool.query('drop trigger downgrade_synthetic_confirmation_audit on audit_logs');
          await pool.query('drop function downgrade_synthetic_confirmation_audit()');
        }
        await pool.query(`create function refuse_invoice_success_queue() returns trigger language plpgsql as $$
          begin raise exception 'Synthetic optional queue refusal'; end $$;
          create trigger refuse_invoice_success_queue before insert on invoice_success_channel_deliveries
          for each row execute function refuse_invoice_success_queue()`);
        const confirmations = await Promise.all([
          request(confirmationPath, { method: 'POST', body: confirmationCmd }),
          request(confirmationPath, { method: 'POST', body: confirmationCmd }),
        ]).finally(() => pool.query(`drop trigger refuse_invoice_success_queue on invoice_success_channel_deliveries;
          drop function refuse_invoice_success_queue()`));
        assert.deepEqual(confirmations.map((x) => x.status).sort(), [200, 201]);
        const confirmedResponse = confirmations.find((x) => x.status === 201);
        const confirmed = ok(confirmedResponse, 201).confirmation;
        assert.deepEqual(ok(confirmations.find((x) => x.status === 200)).confirmation, confirmed);
        assert.equal(confirmed.method, 'MANUAL_ATTESTATION');
        compareInvoices(databaseUrl, beforeConfirmation, {matches:false, artifacts:1, confirmations:1, unresolved:0});
        const completed = captureInvoices(databaseUrl);
        compareInvoices(databaseUrl, completed, {matches:true, artifacts:1, confirmations:1, unresolved:0});
        checkReferenceErrors(databaseUrl, completed);
        const priorAudit=(await pool.query('select count(*) from audit_logs')).rows[0].count;
        assert.deepEqual(await inspectReferences(),[...exportReferences,'invoiceConfirmation']);
        assert.equal((await request(correctionPath,{identity:ids.reader})).status,403);
        assert.equal((await request(correctionPath,{scope:{organizationId:f.organizationId,legalEntityId:'synthetic-other-entity'}})).status,403);
        assert.equal((await pool.query('select count(*) from audit_logs')).rows[0].count,priorAudit);
        assert.equal(confirmed.reference, confirmationCmd.reference);
        assert.equal(confirmed.artifactSha256, result.artifact.sha256);
        assert.deepEqual(await invoiceSuccessProjection(pool,confirmed.id),[]);
        const confirmationStatus = csv + '/confirmation-notification-status/' + confirmationCmd.requestId;
        const incomplete = ok(await request(confirmationStatus)).status;
        assert.equal(incomplete.state,'DeliveryIncomplete');
        assert.equal('channelFailureRecorded' in incomplete, false);
        const historyPath = confirmationStatus + '?history=1';
        assert.deepEqual(ok(await request(historyPath)).status, {...incomplete,channelFailureRecorded:true});
        const exportPath = csv + '/notification-status/' + result.artifact.requestId;
        const originalStatus = ok(await request(exportPath)).status;
        assert.equal('channelFailureRecorded' in originalStatus,false);
        assert.deepEqual(ok(await request(exportPath+'?history=1')).status,{...originalStatus,channelFailureRecorded:false});
        for (const path of [confirmationStatus,exportPath]) {
          assert.equal((await request(path+'?history=true')).status,400);
          for (const options of [{identity:ids.reader},{scope:{organizationId:f.organizationId,legalEntityId:'synthetic-other-entity'}}]) {
            const denied=await request(path+'?history=1',options);
            assert.ok([403,404].includes(denied.status));
            assert.doesNotMatch(JSON.stringify(denied.body),/channelFailureRecorded|InvoiceExportSuccess/);
          }
        }
        assert.equal(ok(await request(invoiceSuccessSettings)).enqueueFailures,1);
        const recoveryPath = csv + '/notice-recovery-sources/' + draft.batch.id;
        const {targets} = ok(await request(recoveryPath));
        assert(targets.some(target=>target.id===incomplete.eventId && target.kind==='event'));
        const beforeRecipients = (await pool.query('select * from invoice_export_notice_recipients where event_id=$1',[incomplete.eventId])).rows;
        assert.equal(beforeRecipients.length,1);
        const recoveryCommand = {
          expectedOwnerKey:await readApprovalOwner(request,ids.manager),
          requestId:randomUUID(),batchId:draft.batch.id,eventId:incomplete.eventId,producerFailureId:null,
          reason:'Synthetic external queue recovery',
        };
        const recover = (body=recoveryCommand, identity=ids.manager) => request(csv + '/notice-recoveries',{
          method:'POST',identity,body,
        });
        assert.equal((await recover({
          ...recoveryCommand,expectedOwnerKey:await readApprovalOwner(request,ids.reader),
        },ids.reader)).status,403);
        const recoveredResponse = await recover();
        const recovered = ok(recoveredResponse,201).recovery;
        const preserved = await assertNoticeRecoveryAudit(pool,recoveredResponse,ids.manager,
          noticeRecoveryState('DeliveryIncomplete',incomplete.eventId,beforeRecipients.length,true),
          noticeRecoveryState('Recorded',incomplete.eventId,beforeRecipients.length));
        assert.equal(ok(await recover()).recovery.id,recovered.id);
        assert.deepEqual(await readNoticeRecoveryAudit(pool,recovered.id),preserved);
        assert.equal((await recover({...recoveryCommand,requestId:randomUUID()})).status,409);
        assert.equal(ok(await request(confirmationStatus)).status.state,'Recorded');
        assert(!ok(await request(recoveryPath)).targets.some(target=>target.id===incomplete.eventId));
        assert.deepEqual((await pool.query('select * from invoice_export_notice_recipients where event_id=$1',[incomplete.eventId])).rows,beforeRecipients);
        // Recovery resolves the current task without erasing the original enqueue failure.
        assert.deepEqual(ok(await request(historyPath)).status,
          {...incomplete,state:'Recorded',channelFailureRecorded:true});
        await assertInvoiceSuccessProjection(pool,confirmed.id,'BillingConfirmation',ids.manager.id);
        await assertInvoiceSuccessProjection(pool,result.artifact.id,'CsvArtifact',ids.manager.id);
        await assert.rejects(
          pool.query('update invoice_batch_confirmations set external_reference=$1 where id=$2', [
            'Synthetic rewrite',
            confirmed.id,
          ]),
          (e) => e.code === '55000',
        );
        await assert.rejects(
          pool.query('delete from invoice_batch_confirmations where id=$1', [confirmed.id]),
          (e) => e.code === '55000',
        );
        assert.equal(
          (
            await request(confirmationPath, {
              method: 'POST',
              body: { ...confirmationCmd, reference: 'CHANGED-SYNTHETIC-REFERENCE' },
            })
          ).status,
          409,
        );
        assert.equal(
          (
            await request(confirmationPath, {
              identity: ids.second,
              method: 'POST',
              body: {
                ...confirmationCmd,
                expectedOwnerKey: await readApprovalOwner(request, ids.second),
                requestId: randomUUID(),
              },
            })
          ).status,
          409,
        );
        const {rows: confirmationAudits} = await pool.query(`
          select entity_type,action,user_id,active_role,source,organization_id,legal_entity_id,
            operation_id,correlation_id,reason,old_value,new_value
          from audit_logs where module='Invoice Billing Confirmation' and entity_id=$1
        `, [confirmed.id]);
        const artifactEvidence = {batchId: draft.batch.id, artifactId: result.artifact.id,
          artifactVersion: result.artifact.version, sha256: result.artifact.sha256};
        const operation = confirmedResponse.response.headers.get('x-operation-id');
        const correlation = confirmedResponse.response.headers.get('x-correlation-id');
        assert(operation);
        assert(correlation);
        assert.equal(confirmed.operationId, operation);
        assert.deepEqual(confirmationAudits, [{
          entity_type:'InvoiceBatchConfirmation', action:'Record Manual Attestation',
          user_id:ids.manager.id, active_role:ids.manager.role, source:'Web',
          organization_id:f.organizationId, legal_entity_id:f.legalEntityId,
          operation_id:operation, correlation_id:correlation, reason:'Scoped user attestation.',
          old_value:{...artifactEvidence, batchState:'Exported', confirmationId:null},
          new_value:{...artifactEvidence, batchState:'Billed/Confirmed', confirmationId:confirmed.id},
        }]);
        assert.equal(await visibleOutstanding(),outstandingBefore-1);
        assert.equal(
          ok(await request(csv + '/confirmation-sources/' + draft.batch.id)).source.state,
          'Billed/Confirmed',
        );
        await assertFinalInvoiceReview({pool, request, batchId: draft.batch.id, instanceId: submitted.id,
          requester: ids.requester, ownerKey: invoiceRequesterKey, state: 'Billed/Confirmed'});
        assert.equal(
          ok(await request(csv + '/confirmation-receipts/' + confirmationCmd.requestId)).confirmation.id,
          confirmed.id,
        );
        assert.equal(
          (
            await request(confirmationPath, {
              method: 'POST',
              body: { ...confirmationCmd, requestId: randomUUID() },
            })
          ).status,
          409,
        );
        const confirmationNotice = (
          await pool.query('select * from invoice_export_notice_events where confirmation_id=$1', [
            confirmed.id,
          ])
        ).rows[0];
        assert.equal(confirmationNotice.event_key, 'invoice_batch.exported_or_billed_confirmed');
        assert.equal(confirmationNotice.operation_id, confirmed.operationId);
        assert.equal(
          (
            await pool.query(
              'select count(*)::int n from invoice_export_notice_events where confirmation_id=$1',
              [confirmed.id],
            )
          ).rows[0].n,
          1,
        );
        assert.equal(
          (
            await pool.query('select count(*)::int n from invoice_draft_occupancies where batch_id=$1', [
              draft.batch.id,
            ])
          ).rows[0].n,
          1,
        );
        assert.deepEqual(
          (await pool.query('select payload from invoice_csv_artifacts where id=$1', [result.artifact.id]))
            .rows[0].payload,
          saved.payload,
        );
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
        assert.equal(ok(await request(csv + '/batches/' + draft.batch.id)).batch.state, 'Billed/Confirmed');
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
        assert.equal((await pool.query('select count(*)::int n from invoice_csv_request_keys')).rows[0].n, 1);
        console.log('Invoice CSV diagnostic real API/PostgreSQL passed.');
      }
    },
  );
});
