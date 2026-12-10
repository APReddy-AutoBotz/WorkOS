import {expectedMigrationsFrom, includeReleaseGrant, chargeReportPermissionKeys, retentionPermissionKeys, workReopenPermissionDefinition, milestoneEarnedPermissionKeys} from './support/expected-migrations.mjs';
import {stagedCommercialPermissionKeys} from './support/rate-candidate-permission-expectations.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, copyFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runMigrations } from '../server/migrate.mjs';
import {
  commercialFixture as f,
  commercialServerDir,
  withCommercialDatabase,
  migrateCommercialDatabase,
  withCommercialApi,
} from './support/commercial-drafting-test.mjs';
import { seedCapacity } from './support/worker-capacity-test.mjs';
import { shiftCapacityDate as shift } from '../shared/worker-capacity.mjs';
const ok = (r, n = 200) => {
  assert.equal(r.status, n, JSON.stringify(r.body));
  return r.body;
};
await withCommercialDatabase(async ({ pool, databaseUrl }) => {
  const dir = await mkdtemp(join(tmpdir(), 'workos-adoption-upgrade-'));
  try {
    await mkdir(join(dir, 'migrations'));
    await copyFile(join(commercialServerDir, 'schema.sql'), join(dir, 'schema.sql'));
    for (const n of await readdir(join(commercialServerDir, 'migrations')))
      if (/^\d{3}[a-z]?_.*\.sql$/.test(n) && n < '065d_wos06_approved_rate_adoptions.sql')
        await copyFile(join(commercialServerDir, 'migrations', n), join(dir, 'migrations', n));
    await runMigrations({ pool, rootDir: dir, logger: { log() {} } });
    const fx = await seedCapacity(pool),
      admin = fx.identities.manager,
      reviewer = fx.identities.denied;
    for (const k of ['commercial.rate_candidates.view', 'commercial.rate_candidates.manage'])
      await pool.query(
        "insert into role_permissions(role_name,permission_key,enabled)values('Admin',$1,true)on conflict(role_name,permission_key)do update set enabled=true",
        [k],
      );
    for (const k of [
      'commercial.contracts.view',
      'commercial.rate_candidates.view',
      'commercial.rate_approvals.decide',
      'notifications.view',
      'approvals.view',
      'employees.view',
    ])
      await pool.query(
        "insert into role_permissions(role_name,permission_key,enabled)values('TeamLead',$1,true)on conflict(role_name,permission_key)do update set enabled=true",
        [k],
      );
    await withCommercialApi({ databaseUrl, identities: fx.identities }, async ({ request }) => {
      const contract = ok(
          await request('/contracts', {
            method: 'POST',
            body: {
              number: 'SYN-ADOPTION-UPGRADE',
              clientId: f.clientId,
              name: 'Synthetic contract',
              model: 'time_and_materials',
              startsOn: fx.today,
              endsOn: shift(fx.today, 20),
              effectiveFrom: fx.today,
              currency: 'USD',
              value: '100.0000',
              billingTerms: 'Synthetic terms',
              documents: [],
              reason: 'Synthetic fixture',
            },
          }),
          201,
        ),
        candidate = ok(
          await request('/api/v1/rate-candidates/candidates', {
            method: 'POST',
            body: {
              requestId: randomUUID(),
              streamId: randomUUID(),
              expectedLatestId: null,
              kind: 'billing',
              bindingType: 'contract',
              bindingId: contract.id,
              effectiveFrom: fx.today,
              effectiveTo: shift(fx.today, 20),
              currency: 'USD',
              unit: 'HOUR',
              amount: '27.1234',
              priority: 9,
              reason: 'Synthetic candidate',
            },
          }),
          201,
        ).candidate,
        owner = ok(
          await request('/api/v1/rate-candidates/owners', {
            method: 'POST',
            body: {
              requestId: randomUUID(),
              candidateId: candidate.id,
              expectedOwnerEventId: null,
              ownerUserId: admin.id,
              ownerRole: 'Admin',
              reason: 'Synthetic owner',
            },
          }),
          201,
        ),
        definition = {
          entityType: 'CommercialCandidate',
          kind: 'billing',
          candidateId: candidate.id,
          stages: [{ userId: reviewer.id, role: 'TeamLead' }],
          locale: 'en-US',
          templates: [
            'approval.action_required',
            'approval.rejected_or_correction_required',
            'approval.completed',
          ].map((key) => ({ key, subject: 'Review {{stageNumber}}', body: 'Source {{sourceRef}}' })),
          completionInApp: false,
        },
        policy = ok(
          await request('/api/v1/commercial-candidate-approvals/policies', {
            method: 'POST',
            body: {
              expectedOwnerKey: owner.ownerKey,
              requestId: randomUUID(),
              expectedLatestId: null,
              effectiveFrom: fx.today,
              definition,
              reason: 'Synthetic policy',
            },
          }),
          201,
        ).policy,
        approval = ok(
          await request('/api/v1/commercial-candidate-approvals/requests', {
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
        view = ok(
          await request('/api/v1/commercial-candidate-approvals/instances/' + approval.id, {
            identity: reviewer,
          }),
        );
      ok(
        await request('/api/v1/commercial-candidate-approvals/instances/' + approval.id + '/decisions', {
          method: 'POST',
          identity: reviewer,
          body: {
            expectedOwnerKey: view.ownerKey,
            requestId: randomUUID(),
            expectedCandidateId: candidate.id,
            expectedOwnerEventId: owner.owner.id,
            expectedPolicyId: policy.id,
            expectedSequence: 0,
            decision: 'Approved',
            reason: 'Synthetic approval',
          },
        }),
        201,
      );
      const tables = [
          'commercial_rate_candidates',
          'commercial_candidate_owners',
          'commercial_candidate_approval_policies',
          'commercial_candidate_approval_instances',
          'commercial_candidate_approval_transitions',
          'commercial_candidate_approval_events',
          'commercial_candidate_approval_recipients',
          'commercial_candidate_approval_deliveries',
          'approval_records',
          'permission_definitions',
          'role_permissions',
          'user_permission_grants',
          'audit_logs',
          'employees',
          'timesheets',
          'timesheet_entries',
        ],
        snapshot = async () =>
          Object.fromEntries(
            await Promise.all(
              tables.map(async (t) => [
                t,
                (await pool.query('select to_jsonb(t)v from ' + t + ' t order by to_jsonb(t)::text')).rows,
              ]),
            ),
          ),
        before = await snapshot();
      assert(
        before.commercial_candidate_approval_transitions.length > 0 &&
          before.commercial_candidate_approval_events.length > 0,
      );
      assert.deepEqual((await migrateCommercialDatabase(pool)).applied, expectedMigrationsFrom('065d_wos06_approved_rate_adoptions'));
      await includeReleaseGrant(pool, before.role_permissions);
      const upgraded = await snapshot(),
        newKeys = [
          ...stagedCommercialPermissionKeys,
          workReopenPermissionDefinition.permission_key,
          ...chargeReportPermissionKeys, ...milestoneEarnedPermissionKeys,
          'commercial.milestone_billing.view',
          'commercial.milestone_billing.manage',
          'commercial.milestone_billing.decide', 'periods.financial_reopen','commercial.reversal_eligibility.create','commercial.purchase_orders.release','commercial.fixed_fee_eligibility.issue','commercial.service_units.policy','commercial.service_units.value','commercial.service_units.issue','commercial.service_cost.view','commercial.service_cost.record','commercial.service_margin.view','commercial.service_margin.record','commercial.fixed_fee_cost.view','commercial.fixed_fee_cost.record','commercial.fixed_fee_forecast.record','commercial.fixed_fee_elapsed.record','commercial.fixed_fee_margin.view','commercial.fixed_fee_progress.record','commercial.fixed_fee_transition.approve','commercial.fixed_fee_statement.sign','commercial.fixed_fee_risk.configure','commercial.po_risk.configure','commercial.retainer_risk.configure','commercial.project_costs.prepare','commercial.project_costs.decide','commercial.service_margin_risk.configure','commercial.service_periods.issue','commercial.service_periods.value','commercial.service_periods.decide','commercial.service_units.decide','commercial.service_units.capture','commercial.retainer_statements.prepare','commercial.retainer_statements.decide','commercial.retainer_eligibility.issue',
          'commercial.tm_valuation.view',
          'commercial.tm_valuation.create',
          'commercial.tm_billing.view',
          'commercial.tm_billing.manage',
          'commercial.tm_billing.decide',
          'commercial.invoice_drafts.view',
          'commercial.invoice_drafts.prepare',
          'commercial.invoice_drafts.own',
          'commercial.invoice_drafts.cancel','commercial.invoice_approval.manage','commercial.invoice_approval.decide','commercial.invoice_export.view', 'commercial.invoice_export.create', 'commercial.invoice_export.deliver', 'commercial.invoice_export.configure', 'commercial.invoice_export.recover_notices', 'integrations.invoice_alert_routes.manage', 'commercial.invoice_batch.confirm',
        ],
        added = upgraded.permission_definitions.filter((x) => newKeys.includes(x.v.permission_key));
      assert.deepEqual(added.map((x) => x.v.permission_key).sort(), [...newKeys].sort());
      assert.deepEqual(
        upgraded.permission_definitions.filter((x) => ![...newKeys, 'releases.manage', ...retentionPermissionKeys].includes(x.v.permission_key)),
        before.permission_definitions,
      );
      assert.deepEqual({ ...upgraded, permission_definitions: before.permission_definitions }, before);
      assert.equal(
        (
          await pool.query(
            'select count(*)::int n from role_permissions where permission_key=any($1::text[])',
            [newKeys],
          )
        ).rows[0].n,
        0,
      );
      assert.equal(
        (
          await pool.query(
            'select count(*)::int n from user_permission_grants where permission_key=any($1::text[])',
            [newKeys],
          )
        ).rows[0].n,
        0,
      );
      assert.equal((await pool.query('select count(*)::int n from commercial_rate_adoptions')).rows[0].n, 0);
      assert.deepEqual((await migrateCommercialDatabase(pool)).applied, []);
      assert.deepEqual(await snapshot(), upgraded);
      const inspect = ok(await request('/api/v1/approved-rate-sources/candidates/' + candidate.id)),
        oldReview = inspect.reviews.find((x) => x.approvalId === approval.id);
      assert(
        oldReview && !oldReview.current,
        'Unadopted pre-upgrade approval lacks authority-change history',
      );
      const stale = await request('/api/v1/approved-rate-sources/adoptions', {
        method: 'POST',
        body: {
          expectedOwnerKey: inspect.ownerKey,
          requestId: randomUUID(),
          candidateId: candidate.id,
          expectedOwnerEventId: oldReview.ownerEventId,
          approvalId: oldReview.approvalId,
          expectedPolicyId: oldReview.policyId,
          expectedFinalTransitionId: oldReview.finalTransitionId,
          reason: 'Synthetic stale adoption',
        },
      });
      assert.equal(stale.status, 409);
      assert.equal((await pool.query('select count(*)::int n from commercial_rate_adoptions')).rows[0].n, 0);
      const freshPolicy = ok(
          await request('/api/v1/commercial-candidate-approvals/policies', {
            method: 'POST',
            body: {
              expectedOwnerKey: owner.ownerKey,
              requestId: randomUUID(),
              expectedLatestId: policy.id,
              effectiveFrom: fx.today,
              definition,
              reason: 'Synthetic fresh review policy',
            },
          }),
          201,
        ).policy,
        freshReview = ok(
          await request('/api/v1/commercial-candidate-approvals/requests', {
            method: 'POST',
            body: {
              expectedOwnerKey: owner.ownerKey,
              requestId: randomUUID(),
              candidateId: candidate.id,
              expectedOwnerEventId: owner.owner.id,
              expectedPolicyId: freshPolicy.id,
              reason: 'Synthetic fresh review',
            },
          }),
          201,
        ).approval,
        freshView = ok(
          await request('/api/v1/commercial-candidate-approvals/instances/' + freshReview.id, {
            identity: reviewer,
          }),
        );
      ok(
        await request('/api/v1/commercial-candidate-approvals/instances/' + freshReview.id + '/decisions', {
          method: 'POST',
          identity: reviewer,
          body: {
            expectedOwnerKey: freshView.ownerKey,
            requestId: randomUUID(),
            expectedCandidateId: candidate.id,
            expectedOwnerEventId: owner.owner.id,
            expectedPolicyId: freshPolicy.id,
            expectedSequence: 0,
            decision: 'Approved',
            reason: 'Synthetic fresh approval',
          },
        }),
        201,
      );
      const ready = ok(await request('/api/v1/approved-rate-sources/candidates/' + candidate.id)),
        r = ready.reviews.find((x) => x.approvalId === freshReview.id);
      assert(r?.current);
      const adopted = ok(
        await request('/api/v1/approved-rate-sources/adoptions', {
          method: 'POST',
          body: {
            expectedOwnerKey: ready.ownerKey,
            requestId: randomUUID(),
            candidateId: candidate.id,
            expectedOwnerEventId: r.ownerEventId,
            approvalId: r.approvalId,
            expectedPolicyId: r.policyId,
            expectedFinalTransitionId: r.finalTransitionId,
            reason: 'Synthetic adoption after fresh review',
          },
        }),
        201,
      );
      assert.equal(adopted.adoption.approvalId, freshReview.id);
      assert.equal(
        (
          await pool.query(
            'select count(*)::int n from commercial_candidate_approval_transitions where instance_id=$1',
            [approval.id],
          )
        ).rows[0].n,
        1,
        'Original approved history remains immutable',
      );
      console.log(
        'Populated upgrade/replay preserves history and grants; unadopted history requires fresh review before adoption.',
      );
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
