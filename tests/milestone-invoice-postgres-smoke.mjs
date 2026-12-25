import {verifyCorrectionReviewReplacement} from './support/invoice-correction-replacement-test.mjs';
import {assertBillingEligibilityConflict} from './support/billing-eligibility-conflict-test.mjs';
import {expectedMigrationsFrom} from './support/expected-migrations.mjs';
import {waitForAdvisoryWaiter} from './support/lifecycle-lock-test.mjs';
import {lockCommercialLifecycle} from '../server/modules/commercial-drafting/project-mutation.mjs';
import {assertReviewCancellationAudit,reviewCancellationAudit,withLegacyReviewAudit} from './support/invoice-review-audit-test.mjs';
import { runMigrations } from '../server/migration-runner.mjs';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import {assertInvoiceCorrectionDecisionAudit} from './support/invoice-correction-decision-audit.mjs';
import {assertPoCommitmentAudit} from './support/invoice-po-commitment-audit-test.mjs';
import {assertReversalLifecycleAudit,withIncompleteReversalAudit} from './support/invoice-reversal-lifecycle-audit-test.mjs';
import { randomUUID } from 'node:crypto';
import {
  commercialFixture as f,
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
import { shiftCapacityDate } from '../shared/worker-capacity.mjs';
import { INVOICE_EXPORT_EVENT_KEYS } from '../shared/invoice-export-notification.mjs';
import { fileURLToPath } from 'node:url';
import { startFixtureServer } from './support/compiled-fixture-server.mjs';
import { readApprovedCreditsAwaitingRegistration, readClosureApprovedCreditDependencies } from '../server/modules/commercial-drafting/closure-approved-credits.mjs';
import { readMilestoneSettlement, readClosureMilestoneDependencies } from '../server/modules/commercial-drafting/closure-milestone-settlement.mjs';
import { readClosureBillingCounts } from '../server/modules/commercial-drafting/closure-billing.mjs';
import { readClosureBillingRegisterDependencies } from '../server/modules/commercial-drafting/closure-billing-preflight.mjs';
import { readBillingEligibilityReviews, readClosureBillingEligibilityDependencies } from '../server/modules/commercial-drafting/closure-eligibility-reviews.mjs';
import { readClosurePurchaseOrders, readClosurePurchaseOrderDependencies } from '../server/modules/commercial-drafting/closure-purchase-orders.mjs';
import { chromium } from 'playwright';

const ok = (r, status = 200) => {
  assert.equal(r.status, status, JSON.stringify(r.body));
  return r.body;
};
const events = ['approval.action_required', 'approval.rejected_or_correction_required', 'approval.completed'];
await withCommercialDatabase(async ({pool})=>{
  await withCommercialMigrationsThrough(182,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
  assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom('183_wos06_invoice_settlement_lifecycle_lock'));
  assert.deepEqual((await migrateCommercialDatabase(pool)).applied,[]);
});

for (const verifyPurchaseOrder of [false, true]) await withCommercialDatabase(async ({ pool, databaseUrl }) => {
  await withCommercialMigrationsThrough(verifyPurchaseOrder ? 81 : 67,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
  const fx = await seedWorkApproval(pool),
    ids = fx.identities;
  await grantAmendmentPermissions(pool);
  const permissions = [
    'commercial.contracts.view',
    'commercial.contracts.manage',
    ...(verifyPurchaseOrder ? ['commercial.purchase_orders.release'] : []),
    'commercial.milestone_billing.view',
    'commercial.milestone_billing.manage',
    'commercial.milestone_billing.decide',
    'approvals.view',
    'commercial.tm_billing.view',
    'commercial.invoice_drafts.view',
    'commercial.invoice_drafts.prepare',
    'commercial.invoice_drafts.own',
    'commercial.invoice_drafts.cancel',
    'commercial.invoice_approval.manage',
    'commercial.invoice_approval.decide',
    'reports.export',
    'commercial.invoice_export.view',
    'commercial.invoice_export.create',
    'commercial.invoice_export.configure',
    'integrations.invoice_alert_routes.manage',
    'commercial.invoice_batch.confirm',
    'employees.view',
    'projects.view',
    'allocations.view',
    'timesheets.submit',
    'notifications.view',
  ];
  for (const permission of permissions)
    await pool.query(
      "insert into role_permissions(role_name,permission_key,enabled)values('Admin',$1,true)on conflict(role_name,permission_key)do update set enabled=true",
      [permission],
    );
  await withCommercialApi(
    { databaseUrl, identities: ids, unbatchedMaxAgeDays: 0, onServerError: (s) => process.stderr.write(s) },
    async ({ request, baseUrl: apiUrl, tokenFor }) => {
      const end = shiftCapacityDate(fx.today, 30),
        roots = await createAmendmentHierarchy(request, 'SYN-MILESTONE', {
          contract: {
            model: 'milestone',
            startsOn: fx.today,
            endsOn: end,
            effectiveFrom: fx.today,
            currency: 'USD',
          },
          engagement: { startsOn: fx.today, endsOn: end, currency: 'USD' },
          project: { startsOn: fx.today, endsOn: end },
        });
      const poNumber = 'SYN-MILESTONE-PO';
      if (verifyPurchaseOrder) {
        const po = ok(await request('/purchase-orders', {
          method: 'POST',
          identity: ids.requester,
          body: {
            number: poNumber,
            contractId: roots.contract.id,
            contractVersionId: roots.pin,
            currency: 'USD',
            value: '150',
            warningThresholdPercent: '80',
            startsOn: fx.today,
            endsOn: fx.today,
            reason: 'Synthetic acceptance-date purchase order',
          },
        }), 201);
        ok(await request('/purchase-orders/' + po.id + '/release', {
          method: 'POST',
          body: {
            contractVersionId: roots.pin,
            approvalReference: 'SYN-RELEASE',
            reason: 'Verify the accepted milestone limit',
          },
        }), 201);
      }
      const milestone = ok(
        await request('/milestones', {
          method: 'POST',
          body: {
            engagementId: roots.engagement.id,
            code: 'SYN-MILESTONE-1',
            name: 'Synthetic delivery',
            dueOn: shiftCapacityDate(fx.today,1),
            amount: '125.1500',
            currency: 'USD',
            reason: 'Synthetic milestone',
          },
        }),
        201,
      );
      const closurePath = `/lifecycle/Engagement/${roots.engagement.id}/readiness`;
      const reviewCounts = (pending,needsRevalidation=0)=>({pending,needsRevalidation});
      const settlementActor={organizationScope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId},
        user:{sub:ids.manager.id,activeRole:ids.manager.role}};
      // This part runs before upgrade, when the full readiness endpoint needs
      // workforce schema that the historical fixture intentionally lacks.
      const milestoneReviews=async (actor=settlementActor)=>(await readBillingEligibilityReviews(
        pool,actor,[roots.engagement.id],null,()=>'true',
      )).milestone;
      const readSettlement=(client=pool)=>readMilestoneSettlement(client,settlementActor,[roots.engagement.id]);
      const readMilestoneBlockers=(client=pool)=>readClosureMilestoneDependencies(client,settlementActor,[roots.engagement.id]);
      const readCreditBlockers=(client=pool)=>readClosureApprovedCreditDependencies(client,settlementActor,[roots.engagement.id],null);
      const readLedger=async client=>(await readClosureBillingCounts(client,settlementActor,[roots.engagement.id],null,()=>'true')).billingLedger.MILESTONE_ACCEPTANCE;
      const readRegisterBlockers=client=>readClosureBillingRegisterDependencies(client,settlementActor,[roots.engagement.id],null);
      const readTerms=async client=>(await readClosureBillingCounts(client,settlementActor,[roots.engagement.id],null,()=>'true')).billingByContractVersion.MILESTONE_ACCEPTANCE;
      const ledgerCharge=(state,confirmationExceptions=0)=>({currency:'USD',state,count:1,gross:'125.15',credits:'0',net:'125.15',confirmationExceptions});
      const confirmedCredit={currency:'USD',state:'confirmed',count:1,gross:'0',credits:'-125.15',net:'-125.15',confirmationExceptions:0};
      const expectedSettlement=(changes={},reconciled=false)=>({
        acceptedCount:1,reconciledCount:reconciled?1:0,unverifiedCount:0,truncated:false,
        milestones:[{milestoneId:milestone.id,engagementId:roots.engagement.id,engagementCode:roots.engagement.code,
          code:'SYN-MILESTONE-1',reconciled,evidence:{currency:'USD',charge:'125.15',registeredCredits:'0',confirmedNet:null,
            missingRegistration:0,pendingConfirmation:1,pendingCorrections:0,correctionsAwaitingRegistration:0,...changes}}],
      });
      const route = '/api/v1/milestone-billing',
        initial = ok(await request(route + '/policies?engagementId=' + roots.engagement.id)),
        definition = {
          entityType: 'MilestoneBillingEligibility',
          engagementId: roots.engagement.id,
          evidenceKinds: ['INTERNAL_ASSERTION', 'CLIENT_EVIDENCE_ASSERTION'],
          stages: [
            { userId: ids.manager.id, role: 'Admin' },
            { userId: ids.second.id, role: 'Admin' },
          ],
          locale: 'en-US',
          templates: events.map((key) => ({
            key,
            subject: 'Review {{sourceRef}}',
            body: 'Stage {{stageNumber}}',
          })),
          completionInApp: false,
        };
      const policy = ok(
        await request(route + '/policies', {
          method: 'POST',
          body: {
            expectedOwnerKey: initial.ownerKey,
            requestId: randomUUID(),
            engagementId: roots.engagement.id,
            expectedLatestId: null,
            effectiveFrom: fx.today,
            definition,
            reason: 'Synthetic policy',
          },
        }),
        201,
      ).policy;
      const requesterKey = await readApprovalOwner(request, ids.requester),
        evidence = [
          {
            kind: 'INTERNAL_ASSERTION',
            reference: 'Synthetic internal acceptance',
            url: 'https://example.test/internal',
          },
          {
            kind: 'CLIENT_EVIDENCE_ASSERTION',
            reference: 'Synthetic client evidence',
            url: 'https://example.test/client',
          },
        ],
        requestBody = {
          expectedOwnerKey: requesterKey,
          requestId: randomUUID(),
          milestoneId: milestone.id,
          expectedPolicyId: policy.id,
          ownerUserId: ids.requester.id,
          ownerRole: 'Admin',
          evidence,
          reason: 'Synthetic review',
        };
      assert.equal(
        (
          await request(route + '/requests', {
            method: 'POST',
            identity: ids.requester,
            body: { ...requestBody, evidence: evidence.slice(0, 1) },
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await pool.query(
            "select count(*)::int n from billing_eligibility_events where source_type='MILESTONE_ACCEPTANCE'",
          )
        ).rows[0].n,
        0,
      );
      await pool.query(
        "create function synthetic_milestone_recipient_failure() returns trigger language plpgsql as $$begin raise exception 'Synthetic recipient refusal' using errcode='MBE03';end$$;create trigger synthetic_milestone_recipient_failure before insert on milestone_billing_recipients for each row execute function synthetic_milestone_recipient_failure()",
      );
      assert.equal(
        (await request(route + '/requests', { method: 'POST', identity: ids.requester, body: requestBody }))
          .status,
        409,
      );
      assert.equal(
        (await pool.query('select count(*)::int n from milestone_billing_instances')).rows[0].n,
        0,
      );
      await pool.query(
        'drop trigger synthetic_milestone_recipient_failure on milestone_billing_recipients;drop function synthetic_milestone_recipient_failure()',
      );
      const requestRace = await Promise.all([
        request(route + '/requests', { method: 'POST', identity: ids.requester, body: requestBody }),
        request(route + '/requests', { method: 'POST', identity: ids.requester, body: requestBody }),
      ]);
      assert.deepEqual(requestRace.map((r) => r.status).sort(), [200, 201]);
      const created = ok(
        requestRace.find((r) => r.status === 201),
        201,
      ).approval;
      assert.equal(created.state.status, 'Pending');
      assert.deepEqual(await milestoneReviews(),reviewCounts(1));
      assert.deepEqual(await readClosureBillingEligibilityDependencies(pool,settlementActor,[roots.engagement.id],roots.project.id),
        {milestone:['awaitingDecision'],tm:[]});
      assert.equal(await milestoneReviews({...settlementActor,organizationScope:{
        ...settlementActor.organizationScope,legalEntityId:'synthetic-unassigned-entity',
      }}),null);
      assert.equal(
        ok(await request(route + '/requests', { method: 'POST', identity: ids.requester, body: requestBody }))
          .replayed,
        true,
      );
      const legacy = ok(await request('/api/approvals'));
      assert(!legacy.some((x) => x.entity_type === 'MilestoneBillingEligibilityApproval'));
      const compatibility = (
        await pool.query(
          "select id from approval_records where entity_type='MilestoneBillingEligibilityApproval' and entity_id=$1",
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
      const decision = async (identity, sequence, decision = 'Approved', requestId = randomUUID()) =>
        request(route + '/instances/' + created.id + '/decisions', {
          method: 'POST',
          identity,
          body: {
            expectedOwnerKey: await readApprovalOwner(request, identity),
            requestId,
            expectedSequence: sequence,
            decision,
            reason: 'Synthetic decision',
          },
        });
      assert.equal((await decision(ids.requester, 0)).status, 409);
      const firstKey = randomUUID(),
        first = ok(await decision(ids.manager, 0, 'Approved', firstKey), 201);
      assert.equal(first.approval.state.status, 'Pending');
      assert.equal(first.eventId, null);
      assert.deepEqual(await milestoneReviews(),reviewCounts(1));
      if (verifyPurchaseOrder) {
        await pool.query("update users set status='Inactive' where id=$1",[ids.second.id]);
        try {
          assert.deepEqual(await milestoneReviews(),reviewCounts(0,1));
        } finally {
          await pool.query("update users set status='Active' where id=$1",[ids.second.id]);
        }
        assert.deepEqual(await milestoneReviews(),reviewCounts(1));
      }
      assert.deepEqual(await readSettlement(),{acceptedCount:0,reconciledCount:0,unverifiedCount:0,truncated:false,milestones:[]});
      assert.deepEqual(await readMilestoneBlockers(),['milestonesAwaitingAcceptance']);
      assert.equal(ok(await decision(ids.manager, 0, 'Approved', firstKey)).replayed, true);
      assert.equal(
        (
          await pool.query(
            "select count(*)::int n from approved_unbilled_items where source_type='MILESTONE_ACCEPTANCE'",
          )
        ).rows[0].n,
        0,
      );
      const finalKey = randomUUID(),
        final = ok(await decision(ids.second, 1, 'Approved', finalKey), 201);
      assert.equal(final.approval.state.status, 'Approved');
      assert.deepEqual(await milestoneReviews(),reviewCounts(0));
      assert(final.eventId && final.itemId);
      assert.equal(ok(await decision(ids.second, 1, 'Approved', finalKey)).itemId, final.itemId);
      const register = ok(await request(route + '/register'));
      assert.equal(register.batchSupport, true);
      assert.equal(register.items.length, 1);
      assert.equal(register.items[0].id, final.itemId);
      assert.equal(register.items[0].evidence.milestoneId, milestone.id);
      assert.equal(register.items[0].currency, 'USD');
      assert.deepEqual(await readSettlement(),expectedSettlement());
      assert.deepEqual(await readMilestoneBlockers(),['milestoneChargesAwaitingSettlement']);
      assert.deepEqual(await readRegisterBlockers(pool),['awaitingBillingConfirmation']);
      assert.equal(await readMilestoneSettlement(pool,{...settlementActor,organizationScope:{
        ...settlementActor.organizationScope,legalEntityId:'synthetic-unassigned-entity',
      }},[roots.engagement.id]),null);
      const unchecked=await pool.connect();
      try {
        await unchecked.query('begin');
        await unchecked.query(`create temporary table approved_unbilled_items on commit drop as
          select * from public.approved_unbilled_items where id<>$1`,[final.itemId]);
        assert.deepEqual(await readSettlement(unchecked),expectedSettlement({missingRegistration:1,pendingConfirmation:0}));
        assert.deepEqual(await readLedger(unchecked),[ledgerCharge('missingRegistration')]);
        assert.deepEqual(await readTerms(unchecked),[{...ledgerCharge('missingRegistration'),contractVersionId:roots.pin,contractVersion:1}]);
        assert.deepEqual(await readRegisterBlockers(unchecked),['missingRegisterItem']);
        await unchecked.query(`insert into approved_unbilled_items
          select * from public.approved_unbilled_items where id=$1`,[final.itemId]);
        await unchecked.query('update approved_unbilled_items set version=version+1 where id=$1',[final.itemId]);
        assert.deepEqual(await readSettlement(unchecked),expectedSettlement({missingRegistration:1,pendingConfirmation:0}));
        assert.deepEqual(await readLedger(unchecked),[ledgerCharge('missingRegistration')]);
        assert.deepEqual(await readRegisterBlockers(unchecked),['missingRegisterItem']);
        await unchecked.query('drop table pg_temp.approved_unbilled_items');
        await unchecked.query(`create temporary table billing_eligibility_events on commit drop as
          select * from public.billing_eligibility_events where id=$1`,[final.eventId]);
        await unchecked.query(`update billing_eligibility_events set billing_evidence=billing_evidence-'contractVersionId'`);
        assert.deepEqual(await readTerms(unchecked),[{...ledgerCharge('awaitingConfirmation'),contractVersionId:null,contractVersion:null}]);
        assert.deepEqual(await readRegisterBlockers(unchecked),['awaitingBillingConfirmation','unverifiedBillingSource']);
        await unchecked.query('update billing_eligibility_events set milestone_decision_id=null');
        assert.deepEqual(await readMilestoneBlockers(unchecked),['unverifiedMilestoneSettlement','milestoneChargesAwaitingSettlement']);
      } finally {
        try {await unchecked.query('rollback');} finally {unchecked.release();}
      }
      assert.equal(
        (
          await pool.query(
            "select count(*)::int n from billing_eligibility_events where source_type='MILESTONE_ACCEPTANCE'",
          )
        ).rows[0].n,
        1,
      );
      await assert.rejects(
        pool.query("update approved_unbilled_items set source_type='TM_SNAPSHOT' where id=$1", [
          final.itemId,
        ]),
        (e) => e.code === '55000',
      );
      assert.equal((await request(route + '/register', { identity: ids.reader })).status, 403);
      console.log('Milestone review, event and register verified.');
      const drafts = '/api/v1/invoice-drafts',
        invoiceApproval = '/api/v1/invoice-batch-approvals';
      const reportPath =
        drafts + '/reconciliation?' + new URLSearchParams({ engagementId: roots.engagement.id });
      const available = ok(await request(reportPath, { identity: ids.manager }));
      assert.equal(available.version, 'workos.milestone-reconciliation/1');
      assert.equal(available.items[0].milestoneId, milestone.id);
      assert.equal(available.items[0].status, 'AVAILABLE');
      assert.equal(available.exceptionCount, 0);
      const portfolioPath = (start, end, source) =>
        drafts + '/reconciliation/portfolio?' + new URLSearchParams({ start, end, source });
      const eligibleDate = available.items[0].eligibleOn;
      const portfolio = ok(
        await request(portfolioPath(eligibleDate, eligibleDate, 'both'), { identity: ids.manager }),
      );
      assert.deepEqual(portfolio.controls, available.controls);
      assert.deepEqual(portfolio.totals, available.totals);
      assert.deepEqual(
        ok(
          await request(portfolioPath(eligibleDate, eligibleDate, 'time_and_materials'), {
            identity: ids.manager,
          }),
        ).controls,
        [],
      );
      assert.deepEqual(
        ok(await request(portfolioPath('2000-01-01', '2000-01-01', 'milestone'), { identity: ids.manager }))
          .controls,
        [],
      );
      assert.equal(
        (await request(portfolioPath(eligibleDate, '2000-01-01', 'both'), { identity: ids.manager })).status,
        400,
      );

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
          periodBasis: 'ELIGIBLE_DATE',
          ownerUserId: ids.manager.id,
          ownerRole: 'Admin',
        },
        reason: 'Synthetic invoice draft',
      };
      const uiDraft = ok(await request(drafts + '/batches', { method: 'POST', body: create }), 201);
      // Revoking the owner's role permission would permanently invalidate the draft.
      const readerGrants = [
        'commercial.contracts.view', 'commercial.tm_billing.view', 'commercial.invoice_drafts.view',
        'employees.view', 'notifications.view', 'commercial.milestone_billing.view',
      ];
      const verifyRevocation = async lineCount => {
        const inspect = () => request(drafts + '/batches/' + uiDraft.batch.id, { identity: ids.reader });
        const added = await pool.query(
          'insert into user_permission_grants(user_id,permission_key) select $1,unnest($2::text[]) on conflict do nothing returning permission_key',
          [ids.reader.id, readerGrants],
        );
        const remove = keys => pool.query(
          'delete from user_permission_grants where user_id=$1 and permission_key=any($2::text[])',
          [ids.reader.id, keys],
        );
        try {
          assert.ok(added.rows.some(row => row.permission_key === 'commercial.milestone_billing.view'));
          assert.equal(ok(await inspect()).lines.length, lineCount);
          assert.equal((await remove(['commercial.milestone_billing.view'])).rowCount, 1);
          assert.equal((await inspect()).status, 403);
        } finally {
          await remove(added.rows.map(row => row.permission_key));
        }
      };
      await verifyRevocation(0);
      const vite = await startFixtureServer({
        root: fileURLToPath(new URL('../', import.meta.url)),
        fixtures: ['milestone-invoice-draft', 'milestone-invoice-confirmation', 'invoice-csv', 'commercial-lifecycle'],
        apiUrl,
      });
      let browser, context;
      try {
        const origin = vite.url;
        browser = await chromium.launch({
          headless: true,
          ...(process.env.WORKOS_CHROMIUM_PATH ? {executablePath: process.env.WORKOS_CHROMIUM_PATH} : {}),
        });
        context = await browser.newContext({ viewport: { width: 1600, height: 1200 }, timezoneId: 'UTC' });
        await context.addInitScript(
          ({ user, scope, token }) => {
            sessionStorage.setItem('workos_session', JSON.stringify(user));
            sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
            sessionStorage.setItem('workos_api_token', token);
          },
          {
            user: {
              id: ids.manager.id,
              employeeId: ids.manager.id,
              userName: ids.manager.username,
              role: 'Admin',
              permissionRole: 'Admin',
              permissions,
            },
            scope: { organizationId: f.organizationId, legalEntityId: f.legalEntityId },
            token: tokenFor(ids.manager),
          },
        );
        const page = await context.newPage();
        page.setDefaultTimeout(20000);
        const query = new URLSearchParams({
          engagement: roots.engagement.id,
          client: roots.contract.clientId,
          contract: roots.contract.id,
        });
        await page.goto(origin + '/tests/fixtures/milestone-invoice-draft.html?' + query);
        const ui = page.getByRole('region', { name: 'Invoice-ready draft batches' });
        await ui.getByRole('button', { name: 'Load drafts and available items' }).click();
        await ui.getByLabel('Invoice draft', { exact: true }).selectOption(uiDraft.batch.id);
        await ui.getByRole('button', { name: 'Inspect invoice draft' }).click();
        await ui.getByLabel('Available invoice item').selectOption('milestone:' + final.itemId);
        await ui.getByLabel('Invoice item reason').fill('Synthetic browser reservation');
        await ui.getByRole('button', { name: 'Reserve selected whole item' }).click();
        await ui.getByText('Item reserved. Available items refreshed.').waitFor();
        assert.equal(await ui.getByLabel('Invoice draft', {exact:true}).inputValue(), uiDraft.batch.id);
        assert.equal(await ui.getByLabel('Invoice item reason').inputValue(), '');
        await ui.getByText(/Retained lines 1/).waitFor();
        await ui.getByText('1. Accepted milestone', {exact:true}).waitFor();
        await verifyRevocation(1);
        await ui.getByText('Supporting evidence', { exact: true }).click();
        for (const assertion of evidence) {
          const link = ui.getByRole('link', { name: assertion.reference, exact: true });
          assert.equal(await link.getAttribute('href'), assertion.url);
          assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
        }
        await ui.getByLabel('Invoice cancellation reason').fill('Synthetic browser cancellation');
        await ui.getByRole('button', { name: 'Review cancellation' }).click();
        const cancelDialog = ui.getByRole('dialog', { name: 'Review invoice cancellation' });
        await cancelDialog.getByText('Synthetic browser cancellation').waitFor();
        await cancelDialog.getByText('Review reserved items').click();
        await cancelDialog.getByText(new RegExp(final.itemId)).waitFor();
        await cancelDialog.getByRole('button', { name: 'Confirm cancellation' }).click();
        await ui
          .getByText('Batch cancelled. Reload to check which items are eligible again.')
          .waitFor();
        assert.equal(
          (
            await pool.query('select count(*)::int n from invoice_draft_occupancies where item_id=$1', [
              final.itemId,
            ])
          ).rows[0].n,
          0,
        );

        console.log('Real React/API/PostgreSQL milestone reservation and cancellation verified.');
        const competitors = await Promise.all([
          request(drafts + '/batches', { method: 'POST', body: { ...create, requestId: randomUUID() } }),
          request(drafts + '/batches', { method: 'POST', body: { ...create, requestId: randomUUID() } }),
        ]);
        const candidates = competitors.map((x) => ok(x, 201));
        assert(candidates.every((x) => x.batch.sourceType === 'MILESTONE_ACCEPTANCE'));
        const commands = candidates.map((x) => ({
          expectedOwnerKey: x.ownerKey,
          requestId: randomUUID(),
          itemId: final.itemId,
          itemVersion: 1,
          expectedLineCount: 0,
          reason: 'Synthetic competing milestone reservation',
        }));
        const contested = await Promise.all(
          candidates.map((x, i) =>
            request(drafts + '/batches/' + x.batch.id + '/lines', { method: 'POST', body: commands[i] }),
          ),
        );
        assert.deepEqual(contested.map((x) => x.status).sort(), [201, 409]);
        const winner = contested.findIndex((x) => x.status === 201),
          draft = candidates[winner],
          acquire = commands[winner];
        assert.equal(
          ok(
            await request(drafts + '/batches/' + draft.batch.id + '/lines', {
              method: 'POST',
              body: acquire,
            }),
          ).replayed,
          true,
        );
        assert.equal(
          (
            await pool.query('select count(*)::int n from invoice_draft_occupancies where item_id=$1', [
              final.itemId,
            ])
          ).rows[0].n,
          1,
        );
        const retained = ok(await request(drafts + '/batches/' + draft.batch.id));
        assert.equal(retained.lines[0].sourceType, 'MILESTONE_ACCEPTANCE');
        assert.equal(retained.lines[0].snapshotId, null);
        assert.equal(retained.total.amount, '125.15');
        console.log('Milestone draft, unique occupancy and replay verified.');
        const invoicePolicyDefinition = {
          entityType: 'InvoiceBatch',
          engagementId: roots.engagement.id,
          stages: [
            { userId: ids.manager.id, role: 'Admin' },
            { userId: ids.second.id, role: 'Admin' },
          ],
          locale: 'en-US',
          templates: events.map((key) => ({
            key,
            subject: 'Review {{sourceRef}}',
            body: 'Stage {{stageNumber}}',
          })),
          completionInApp: true,
        };
        const requesterInvoiceKey = await readApprovalOwner(request, ids.requester),
          invoicePolicy = ok(
            await request(invoiceApproval + '/policies', {
              method: 'POST',
              identity: ids.requester,
              body: {
                expectedOwnerKey: requesterInvoiceKey,
                requestId: randomUUID(),
                engagementId: roots.engagement.id,
                expectedLatestId: null,
                effectiveFrom: fx.today,
                definition: invoicePolicyDefinition,
                reason: 'Synthetic invoice approval policy',
              },
            }),
            201,
          ).policy;
        const invoiceSource = ok(
          await request(invoiceApproval + '/sources/' + draft.batch.id, { identity: ids.requester }),
        ).batch;
        assert.equal(invoiceSource.sourceType, 'MILESTONE_ACCEPTANCE');
        const submit = {
          expectedOwnerKey: requesterInvoiceKey,
          requestId: randomUUID(),
          batchId: draft.batch.id,
          expectedPolicyId: invoicePolicy.id,
          expectedLineCount: invoiceSource.lineCount,
          expectedLineageHash: invoiceSource.lineageHash,
          reason: 'Synthetic invoice review',
        };
        const firstReview = ok(
          await request(invoiceApproval + '/requests', {
            method: 'POST',
            identity: ids.requester,
            body: submit,
          }),
          201,
        ).approval;
        assert.equal(firstReview.state.status, 'Pending');
        assert.equal(
          ok(
            await request(invoiceApproval + '/requests', {
              method: 'POST',
              identity: ids.requester,
              body: submit,
            }),
          ).replayed,
          true,
        );
        if (verifyPurchaseOrder) {
          const upgrade=await withCommercialMigrationsThrough(221,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
          const recoveryUpgrade=expectedMigrationsFrom('222_wos06_invoice_correction_review_replacement');
          assert.deepEqual(upgrade.applied,expectedMigrationsFrom('082_wos06_invoice_review_identity').slice(0,-recoveryUpgrade.length));
          const instancePath=invoiceApproval+'/instances/'+firstReview.id;
          const actorView=()=>request(instancePath,{identity:ids.manager});
          assert.equal(ok(await actorView()).approval.current,true);
          const linkedId='synthetic-invoice-reassigned-worker';
          await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,
            primary_country_director_id,status,organization_id,legal_entity_id)
            values($1,$1,'Synthetic review worker','review-worker@example.test','Consultant','Delivery','US',
              'director-commercial','Active',$2,$3)`,[linkedId,f.organizationId,f.legalEntityId]);
          await pool.query('update users set employee_record_id=$1 where id=$2',[linkedId,ids.second.id]);
          assert.equal(ok(await actorView()).approval.current,false);
          await pool.query('update users set employee_record_id=null where id=$1',[ids.second.id]);
          const stale=ok(await actorView());
          assert.equal(stale.approval.current,false);
          const blocked=await request(instancePath+'/decisions',{method:'POST',identity:ids.manager,body:{
            expectedOwnerKey:stale.ownerKey,requestId:randomUUID(),expectedSequence:0,decision:'Approved',
            reason:'Attempt decision after second reviewer identity was reassigned',
          }});
          assert.equal(blocked.status,409,JSON.stringify(blocked.body));
          assert.equal((await pool.query('select 1 from invoice_batch_approval_transitions where instance_id=$1',[firstReview.id])).rowCount,0);
        }
        const withdraw = () => request(invoiceApproval + '/instances/' + firstReview.id + '/withdrawals', {
          method: 'POST',
          identity: ids.requester,
          body: {
            expectedOwnerKey: requesterInvoiceKey,
            requestId: randomUUID(),
            reason: 'Synthetic review withdrawal',
          },
        });
        const withdrawalResponse = verifyPurchaseOrder
          ? await withdraw() : await withLegacyReviewAudit(pool,true,withdraw);
        const withdrawn = ok(withdrawalResponse,201);
        if (verifyPurchaseOrder) {
          await assertReviewCancellationAudit(pool,{instanceId:firstReview.id,batchId:draft.batch.id,
            actor:ids.requester,headers:withdrawalResponse.response.headers,reason:'Scoped review withdrawal.'});
        } else {
          const historicalAudit = await reviewCancellationAudit(pool,firstReview.id);
          assert.equal(historicalAudit.length,1);
          assert.equal(historicalAudit[0].old_value,null);
          assert.deepEqual(historicalAudit[0].new_value,{batchId:draft.batch.id,instanceId:firstReview.id,
            invalidationId:historicalAudit[0].entity_id});
        }
        assert.equal(withdrawn.approval.state.status, 'Cancelled');
        assert.equal(ok(await request(drafts + '/batches/' + draft.batch.id)).batch.state, 'Draft');
        assert.equal(
          (
            await pool.query('select count(*)::int n from invoice_draft_occupancies where item_id=$1', [
              final.itemId,
            ])
          ).rows[0].n,
          1,
        );
        const currentSource = ok(
            await request(invoiceApproval + '/sources/' + draft.batch.id, { identity: ids.requester }),
          ).batch,
          submitAgain = {
            ...submit,
            requestId: randomUUID(),
            expectedLineCount: currentSource.lineCount,
            expectedLineageHash: currentSource.lineageHash,
          },
          review = ok(
            await request(invoiceApproval + '/requests', {
              method: 'POST',
              identity: ids.requester,
              body: submitAgain,
            }),
            201,
          ).approval;
        const inbox = ok(await request('/api/v1/work-approvals/inbox', { identity: ids.manager })),
          notice = inbox.notifications.find(
            (x) => x.kind === 'invoice-batch-approval' && x.instanceId === review.id,
          );
        assert(notice);
        assert(
          ok(
            await request('/api/v1/work-approvals/inbox/' + notice.id + '/read', {
              method: 'POST',
              identity: ids.manager,
              body: { expectedOwnerKey: inbox.ownerKey },
            }),
          ).notification.readAt,
        );
        const managerView = ok(
            await request(invoiceApproval + '/instances/' + review.id, { identity: ids.manager }),
          ),
          stageCommand = {
            expectedOwnerKey: managerView.ownerKey,
            requestId: randomUUID(),
            expectedSequence: 0,
            decision: 'Approved',
            reason: 'Synthetic invoice decision',
          };
        await pool.query(
          "create function synthetic_invoice_recipient_failure() returns trigger language plpgsql as $$begin raise exception 'Synthetic recipient refusal' using errcode='IBA03';end$$;create trigger synthetic_invoice_recipient_failure before insert on invoice_batch_approval_recipients for each row execute function synthetic_invoice_recipient_failure()",
        );
        assert.equal(
          (
            await request(invoiceApproval + '/instances/' + review.id + '/decisions', {
              method: 'POST',
              identity: ids.manager,
              body: stageCommand,
            })
          ).status,
          409,
        );
        assert.equal(
          (
            await pool.query(
              'select count(*)::int n from invoice_batch_approval_transitions where instance_id=$1',
              [review.id],
            )
          ).rows[0].n,
          0,
        );
        await pool.query(
          'drop trigger synthetic_invoice_recipient_failure on invoice_batch_approval_recipients;drop function synthetic_invoice_recipient_failure()',
        );
        const decisions = await Promise.all([
          request(invoiceApproval + '/instances/' + review.id + '/decisions', {
            method: 'POST',
            identity: ids.manager,
            body: stageCommand,
          }),
          request(invoiceApproval + '/instances/' + review.id + '/decisions', {
            method: 'POST',
            identity: ids.manager,
            body: stageCommand,
          }),
        ]);
        assert.deepEqual(decisions.map((x) => x.status).sort(), [200, 201]);
        assert.equal(ok(await request(drafts + '/batches/' + draft.batch.id)).batch.state, 'Under Review');
        const inspectForCancellation = async state => {
          await ui.getByRole('button', { name: 'Load drafts and available items' }).click();
          await ui.getByLabel('Invoice draft', { exact: true }).selectOption(draft.batch.id);
          await ui.getByRole('button', { name: 'Inspect invoice draft' }).click();
          const inspected = ui.getByRole('region', { name: 'Inspected invoice draft' });
          await inspected.getByText(state, {exact:true}).waitFor();
          const references = inspected.getByText('Owner and draft references', {exact:true});
          await references.press('Enter');
          await inspected.getByText('Owner ' + draft.batch.ownerUserId + ' (' + draft.batch.ownerRole + ') · Client ' + draft.batch.clientId, {exact:true}).waitFor();
          await references.press('Enter');
          return inspected;
        };
        const pendingPanel = await inspectForCancellation('Under Review');
        await pendingPanel.getByLabel('Invoice cancellation reason').fill('Synthetic pending cancellation');
        await pendingPanel.getByRole('button', { name: 'Review cancellation' }).click();
        await cancelDialog.getByText(/also cancels the pending review/).waitFor();
        const secondView = ok(
          await request(invoiceApproval + '/instances/' + review.id, { identity: ids.second }),
        );
        assert.equal(
          ok(
            await request(invoiceApproval + '/instances/' + review.id + '/decisions', {
              method: 'POST',
              identity: ids.second,
              body: {
                expectedOwnerKey: secondView.ownerKey,
                requestId: randomUUID(),
                expectedSequence: 1,
                decision: 'Approved',
                reason: 'Synthetic final invoice decision',
              },
            }),
            201,
          ).approval.state.status,
          'Approved',
        );
        console.log('Milestone invoice staged approval verified.');
        // The final decision landed after the dialog opened. The stale token must never cancel the approved batch.
        const refusal = page.waitForResponse(r => r.request().method() === 'POST' &&
          r.url().endsWith(drafts + '/batches/' + draft.batch.id + '/cancellations'));
        await cancelDialog.getByRole('button', { name: 'Confirm cancellation' }).click();
        const conflict = await refusal;
        assert.equal(conflict.status(), 409);
        assert.equal((await conflict.json()).error.code, 'INVOICE_CANCELLATION_STALE');
        await ui.getByText(/Cancellation conflicted with the current batch/).waitFor();
        const approvedPanel = await inspectForCancellation('Approved');
        const freshReason = approvedPanel.getByLabel('Invoice cancellation reason');
        assert.equal(await freshReason.inputValue(), '');
        await freshReason.fill('Synthetic approved preview');
        await approvedPanel.getByRole('button', { name: 'Review cancellation' }).click();
        await cancelDialog.getByText('Approved → Cancelled').waitFor();
        await cancelDialog.getByText(/replacement needs a new batch and a new approval/).waitFor();
        await cancelDialog.getByRole('button', { name: 'Keep batch' }).click();
        assert.equal((await pool.query('select count(*)::int n from invoice_draft_occupancies where batch_id=$1',
          [draft.batch.id])).rows[0].n, 1);
        assert.equal((await pool.query('select count(*)::int n from invoice_draft_cancellations where batch_id=$1',
          [draft.batch.id])).rows[0].n, 0);
        const config = '/api/v1/invoice-export-notice-config',
          configOwner = await readApprovalOwner(request, ids.manager),
          alert = ok(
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
                reason: 'Synthetic route',
              },
            }),
            201,
          ).route;
        const noticeDefinition = {
          entityType: 'InvoiceExport',
          engagementId: roots.engagement.id,
          financeOwner: { userId: ids.manager.id, role: 'Admin' },
          integrationAdmin: { userId: ids.second.id, role: 'Admin' },
          alertRouteId: alert.id,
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
        const csv = '/api/v1/invoice-csv',
          inspection = ok(await request(csv + '/batches/' + draft.batch.id)),
          csvSource = inspection.batch;
        assert.equal(csvSource.sourceType, 'MILESTONE_ACCEPTANCE');
        assert.equal(csvSource.sourceCurrent, true);
        const poLine = csvSource.lines[0];
        const orderPath = csv + '/batches/' + draft.batch.id + '/lines/' + poLine.lineId + '/purchase-order';
        const orderTotals=(committed,consumed,count=0,amount='0',remaining='24.8500')=>({
          currency:'USD',committed,consumed,remaining,confirmationExceptions:{count,amount},
        });
        const committedOrder=orderTotals('125.1500','0');
        const confirmedOrder=orderTotals('0','125.1500');
        const closureOrders=async()=>ok(await request(closurePath)).evidence;
        const orderPreflight=(client=pool)=>readClosurePurchaseOrderDependencies(client,settlementActor,roots.contract.id);
        if (verifyPurchaseOrder) {
          await page.goto(origin+'/tests/fixtures/invoice-csv.html?'+query);
          const orderUi=page.getByRole('region',{name:'Invoice CSV export'});
          await orderUi.getByLabel('Invoice export engagement').selectOption(roots.engagement.id);
          await orderUi.getByRole('button',{name:'Load invoice export batches'}).click();
          await orderUi.getByLabel('Invoice export batch').selectOption(draft.batch.id);
          await orderUi.getByRole('button',{name:'Inspect invoice export source'}).click();
          await orderUi.getByRole('button',{name:'Inspect order allocation'}).click();
          await orderUi.getByLabel('Released order number').fill(poNumber);
          await orderUi.getByLabel('Allocation reason').fill('Reserve independently accepted charge');
          const committedResponse=page.waitForResponse(r=>r.url().endsWith(orderPath) && r.request().method()==='POST');
          const firstCheck=await pool.connect();
          try {
            await firstCheck.query('begin');
            await lockCommercialLifecycle(firstCheck,f);
            for (const relation of ['commercial_po_line_commitments','invoice_batch_confirmations']) {
              await assert.rejects(pool.query(`insert into ${relation}(organization_id,legal_entity_id) values($1,$2)`,
                [f.organizationId,f.legalEntityId]),{code:'40001'},'direct writes use the lifecycle retry guard');
            }
            await orderUi.getByRole('button',{name:'Commit invoice line'}).click();
            await waitForAdvisoryWaiter(pool,firstCheck.processID);
            assert.equal((await firstCheck.query('select id from invoice_draft_batches where id=$1 for update nowait',[draft.batch.id])).rowCount,1);
            assert.deepEqual(await orderPreflight(firstCheck),{blockers:[],hasUnusedAuthority:true});
            await firstCheck.query('commit');
          } finally {await firstCheck.query('rollback');firstCheck.release();}
          const committed=await committedResponse;
          assert.equal(committed.status(),201,await committed.text());
          await orderUi.getByText(/Order committed 125\.15 · Gross consumed 0\.00 · Available 24\.85 · Warning threshold reached/).waitFor();
          const replay=ok(await request(orderPath,{method:'POST',body:{expectedOwnerKey:inspection.ownerKey,
            number:poNumber,reason:'Reserve independently accepted charge'}}));
          assert.equal(replay.replayed,true);
          const {rows:[releasedOrder]}=await pool.query('select id from commercial_purchase_orders where contract_id=$1 and number=$2',
            [roots.contract.id,poNumber]);
          await assertPoCommitmentAudit(pool,{scope:f,actor:ids.manager,lineId:poLine.lineId,batchId:draft.batch.id,
            orderId:releasedOrder.id,sourceType:'MILESTONE_ACCEPTANCE',reason:'Reserve independently accepted charge',
            headers:new Headers(await committed.allHeaders()),balances:['150','24.85']});
          const evidence=await closureOrders();
          assert.deepEqual(evidence.purchaseOrderBalances,[committedOrder]);
          assert.equal(evidence.ordersWithCommittedBalance,1);
          assert.deepEqual(await orderPreflight(),{blockers:['purchaseOrderCommitmentsAwaitingConfirmation'],hasUnusedAuthority:true});
        }
        const exportCommand = {
          expectedOwnerKey: inspection.ownerKey,
          requestId: randomUUID(),
          batchId: draft.batch.id,
          approvalId: csvSource.approvalId,
          finalTransitionId: csvSource.finalTransitionId,
          lineageHash: csvSource.lineageHash,
          schemaVersion: 'workos.invoice-milestone-csv/1',
          expectedLineCount: csvSource.control.lineCount,
          expectedTotal: csvSource.control.total,
          reason: 'Synthetic invoice export',
        };
        const exports = await Promise.all([
          request(csv + '/exports', { method: 'POST', body: exportCommand }),
          request(csv + '/exports', { method: 'POST', body: exportCommand }),
        ]);
        assert.deepEqual(exports.map((x) => x.status).sort(), [200, 201], JSON.stringify(exports.map(x=>x.body.error)));
        const artifact = ok(
          exports.find((x) => x.status === 201),
          201,
        ).artifact;
        assert.equal(artifact.schemaVersion, 'workos.invoice-milestone-csv/1');
        const bytes = (
          await pool.query(
            "select payload,encode(digest(payload,'sha256'),'hex') hash from invoice_csv_artifacts where id=$1",
            [artifact.id],
          )
        ).rows[0];
        assert.deepEqual(Buffer.from(artifact.payloadBase64, 'base64'), bytes.payload);
        assert.equal(bytes.hash, artifact.sha256);
        const sqlBytes = (
          await pool.query(
            'select milestone_invoice_csv_bytes(b) payload from invoice_draft_batches b where b.id=$1',
            [draft.batch.id],
          )
        ).rows[0];
        assert.deepEqual(sqlBytes.payload, bytes.payload);
        const confirmSource = ok(await request(csv + '/confirmation-sources/' + draft.batch.id)).source;
        assert.equal(confirmSource.sourceType, 'MILESTONE_ACCEPTANCE');
        await page.goto(origin + '/tests/fixtures/milestone-invoice-draft.html?' + query);
        const exportedPanel = await inspectForCancellation('Exported');
        assert.equal(await exportedPanel.getByRole('button', { name: 'Review cancellation' }).count(), 0);
        await page.goto(origin + '/tests/fixtures/milestone-invoice-confirmation.html?' + query);
        const confirmationUi = page.getByRole('region', { name: 'Invoice billing confirmation' });
        await confirmationUi.getByLabel('Invoice confirmation engagement').selectOption(roots.engagement.id);
        await confirmationUi.getByRole('button', { name: 'Load invoice confirmation batches' }).click();
        await confirmationUi.getByLabel('Invoice confirmation batch').selectOption(draft.batch.id);
        const inspected = page.waitForResponse((r) =>
          r.url().endsWith(csv + '/confirmation-sources/' + draft.batch.id),
        );
        await confirmationUi.getByRole('button', { name: 'Inspect exported invoice artifact' }).click();
        assert.equal((await (await inspected).json()).source.artifactSha256, artifact.sha256);
        await confirmationUi.getByLabel('Invoice confirmation reference').waitFor();
        const confirm = {
          expectedOwnerKey: inspection.ownerKey,
          requestId: randomUUID(),
          batchId: draft.batch.id,
          artifactId: artifact.id,
          artifactVersion: artifact.version,
          artifactSha256: artifact.sha256,
          currency: artifact.currency,
          total: artifact.total,
          reference: 'SYNTHETIC-REFERENCE',
          reason: 'Synthetic manual attestation',
        };
        assert.equal(
          (
            await request(csv + '/confirmations', {
              method: 'POST',
              body: { ...confirm, artifactSha256: 'b'.repeat(64) },
            })
          ).status,
          409,
        );
        const confirmOriginal = async () => {
          const requestConfirmation=()=>request(csv + '/confirmations', { method: 'POST', body: confirm });
          const confirmations = verifyPurchaseOrder ? await confirmWithLifecycleReads(requestConfirmation) : await Promise.all([
            requestConfirmation(),requestConfirmation(),
          ]);
          assert.deepEqual(confirmations.map(x => x.status).sort(), [200, 201]);
          const saved=ok(confirmations.find(x => x.status === 201),201).confirmation;
          assert.equal(saved.method,'MANUAL_ATTESTATION');
          return saved;
        };
        async function confirmWithLifecycleReads(requestConfirmation) {
          await pool.query(`create function synthetic_confirmation_barrier() returns trigger language plpgsql as $$
            begin perform pg_advisory_xact_lock(hashtextextended('synthetic-invoice-confirmation-barrier',0)); return new; end $$;
            create trigger synthetic_confirmation_barrier after insert on invoice_batch_confirmations
            for each row execute function synthetic_confirmation_barrier()`);
          const lifecycleReader=await pool.connect(), observer=await pool.connect();
          let writing, waiting, retrying;
          try {
            await lifecycleReader.query('begin');
            await lockCommercialLifecycle(lifecycleReader,f);
            await observer.query('begin');
            await observer.query("select pg_advisory_xact_lock(hashtextextended('synthetic-invoice-confirmation-barrier',0))");
            writing=requestConfirmation();
            await waitForAdvisoryWaiter(pool,lifecycleReader.processID);
            assert.equal((await lifecycleReader.query('select id from invoice_draft_batches where id=$1 for update nowait',[draft.batch.id])).rowCount,1);
            assert.deepEqual(await orderPreflight(lifecycleReader),{blockers:['purchaseOrderCommitmentsAwaitingConfirmation'],hasUnusedAuthority:true});
            await lifecycleReader.query('commit');

            const confirmingWriter=await waitForAdvisoryWaiter(pool,observer.processID);
            await lifecycleReader.query('begin');
            waiting=lockCommercialLifecycle(lifecycleReader,f);
            await waitForAdvisoryWaiter(pool,confirmingWriter,lifecycleReader.processID);
            retrying=requestConfirmation();
            await observer.query('commit');
            await waiting;
            assert.deepEqual(await orderPreflight(lifecycleReader),{blockers:[],hasUnusedAuthority:true});
            await lifecycleReader.query('commit');
            return await Promise.all([writing,retrying]);
          } finally {
            await observer.query('rollback');
            await waiting?.catch(()=>{});
            await lifecycleReader.query('rollback');
            await Promise.allSettled([writing,retrying]);
            lifecycleReader.release();
            observer.release();
            await pool.query('drop trigger synthetic_confirmation_barrier on invoice_batch_confirmations; drop function synthetic_confirmation_barrier()');
          }
        }
        if (verifyPurchaseOrder) {
          assert.deepEqual((await closureOrders()).purchaseOrderBalances,[committedOrder],'export keeps the amount committed');
          const receipt=await confirmOriginal();
          assert.deepEqual(ok(await request(closurePath)).evidence.milestoneSettlement,
            expectedSettlement({pendingConfirmation:0,confirmedNet:'125.15'},true));
          const poBalance=ok(await request(orderPath)).commitment;
          assert.deepEqual([poBalance.committed,poBalance.consumed,poBalance.remaining],['0','125.1500','24.8500']);
          const closureTypePaths=[['Contract',roots.contract.id],['Engagement',roots.engagement.id],['Project',roots.project.id]];
          for (const [type,id] of closureTypePaths) {
            const evidence=ok(await request(`/lifecycle/${type}/${id}/readiness`)).evidence;
            assert.deepEqual(evidence.purchaseOrderBalances,[confirmedOrder]);
            assert.equal(evidence.ordersWithCommittedBalance,0);
            const preflight=ok(await request(`/lifecycle/${type}/${id}/preflight`));
            assert.deepEqual(preflight.purchaseOrderDependencies,{blockers:[],hasUnusedAuthority:true});
            assert.ok(preflight.terminalBlockers.includes('unusedPurchaseOrderAuthority'));
            assert.equal(preflight.available,false);
            assert.deepEqual(preflight.ownershipBlockers,[]);
          }
          const orderEvidence=await pool.connect();
          let mismatch;
          try {
            await orderEvidence.query('begin');
            const readOrder=()=>readClosurePurchaseOrders(orderEvidence,settlementActor,roots.contract.id);
            await orderEvidence.query(`create temporary table invoice_batch_confirmations on commit drop as
              select * from public.invoice_batch_confirmations where batch_id=$1`,[draft.batch.id]);
            await orderEvidence.query(`update invoice_batch_confirmations set artifact_sha256=repeat('0',64)`);
            mismatch=await readOrder();
            assert.deepEqual(mismatch,{committedOrders:1,balances:[orderTotals('125.1500','0',1,'125.1500')]});
            assert.deepEqual(await orderPreflight(orderEvidence),{blockers:['purchaseOrderConfirmationMismatch'],hasUnusedAuthority:true});
            await orderEvidence.query(`update invoice_batch_confirmations set artifact_sha256=$1`,[artifact.sha256]);
            assert.deepEqual(await readOrder(),{committedOrders:0,balances:[confirmedOrder]});
            await orderEvidence.query(`create temporary table invoice_draft_occupancies on commit drop as
              select * from public.invoice_draft_occupancies where line_id=$1`,[poLine.lineId]);
            await orderEvidence.query('update invoice_draft_occupancies set item_version=item_version+1');
            assert.deepEqual(await readOrder(),mismatch);
            assert.deepEqual(await orderPreflight(orderEvidence),{blockers:['unverifiedPurchaseOrderCommitments'],hasUnusedAuthority:false});
            await orderEvidence.query('delete from invoice_batch_confirmations');
            await orderEvidence.query(`create temporary table invoice_draft_cancellations on commit drop as
              select batch_id,organization_id,legal_entity_id from public.invoice_draft_cancellations with no data`);
            await orderEvidence.query('insert into invoice_draft_cancellations values($1,$2,$3)',[draft.batch.id,f.organizationId,f.legalEntityId]);
            assert.deepEqual(await readOrder(),{committedOrders:0,balances:[orderTotals('0','0',0,'0','150.0000')]});
            assert.deepEqual(await orderPreflight(orderEvidence),{blockers:[],hasUnusedAuthority:true});
          } finally {
            try {await orderEvidence.query('rollback');} finally {orderEvidence.release();}
          }
          assert.equal(await readClosurePurchaseOrders(pool,{...settlementActor,organizationScope:{
            ...settlementActor.organizationScope,legalEntityId:'synthetic-unassigned-entity',
          }},roots.contract.id),null);
          const orderDesk=await context.newPage();
          await orderDesk.goto(origin+'/tests/fixtures/commercial-lifecycle.html');
          const inspectOrder=()=>orderDesk.getByRole('button',{name:'Inspect closure dependencies for '+roots.engagement.code,exact:true}).click();
          const orderRow=orderDesk.getByRole('region',{name:'Released purchase order balances for the contract'})
            .getByRole('row').filter({has:orderDesk.getByRole('rowheader',{name:'USD',exact:true})});
          await inspectOrder();
          await orderRow.getByRole('cell',{name:'None',exact:true}).waitFor();
          assert.deepEqual(await orderRow.getByRole('cell').allTextContents(),['0','125.1500','24.8500','None']);
          await orderDesk.route('**'+closurePath,async route=>{
            const response=await route.fetch();
            const readiness=await response.json();
            readiness.evidence.purchaseOrderBalances=mismatch.balances;
            readiness.evidence.ordersWithCommittedBalance=mismatch.committedOrders;
            await route.fulfill({response,json:readiness});
          });
          await inspectOrder();
          await orderRow.getByRole('cell',{name:'1 · 125.1500 held',exact:true}).waitFor();
          assert.deepEqual(await orderRow.getByRole('cell').allTextContents(),['125.1500','0','24.8500','1 · 125.1500 held']);
          await orderDesk.close();
          await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='commercial.milestone_billing.view'");
          assert.equal((await request(orderPath)).status, 403);
          assert.equal((await request(orderPath, {
            method: 'POST',
            body: {
              expectedOwnerKey: inspection.ownerKey,
              number: poNumber,
              reason: 'Reserve independently accepted charge',
            },
          })).status, 403);
          await pool.query("update role_permissions set enabled=true where role_name='Admin' and permission_key='commercial.milestone_billing.view'");
          const adjustmentId=randomUUID();
          const adjustmentPath=csv+'/batches/'+draft.batch.id+'/lines/'+csvSource.lines[0].lineId+'/adjustments/'+adjustmentId;
          const adjustmentPolicy=ok(await request(invoiceApproval+'/policies',{
            method:'POST',identity:ids.requester,body:{expectedOwnerKey:requesterInvoiceKey,requestId:randomUUID(),
              engagementId:roots.engagement.id,expectedLatestId:invoicePolicy.id,effectiveFrom:fx.today,
              definition:{...invoicePolicyDefinition,stages:[{userId:ids.second.id,role:'Admin'}],namedChargeAdjustments:true},
              reason:'Synthetic milestone discount review policy'},
          }),201).policy;
          const currentOwner=await readApprovalOwner(request,ids.manager);
          const postAdjustment=(suffix,body)=>request(adjustmentPath+suffix,{method:'POST',body});
          const adjustment={expectedOwnerKey:currentOwner,artifactId:artifact.id,sha256:artifact.sha256,
            inspectedState:'Billed/Confirmed',kind:'Discount',amount:'25.15',reason:'Synthetic milestone discount'};
          const requestAdjustment=()=>postAdjustment('',adjustment);
          await withIncompleteReversalAudit(pool,requestAdjustment);
          assert.equal((await pool.query('select id from invoice_line_reversal_requests where id=$1',[adjustmentId])).rowCount,0);
          const adjustmentWrite=await requestAdjustment();
          const discount=ok(adjustmentWrite,201).request;
          assert.equal(ok(await requestAdjustment()).replayed,true);
          const discountAudit={scope:f,actor:ids.manager,reason:adjustment.reason};
          await assertReversalLifecycleAudit(pool,{...discountAudit,entityType:'Invoice Line Reversal Request',
            id:discount.id,action:'Request Charge Adjustment',headers:adjustmentWrite.response.headers,
            before:{requestId:null},after:{requestId:discount.id,lineId:csvSource.lines[0].lineId,artifactId:artifact.id,
              confirmationId:receipt.id,batchId:draft.batch.id,sha256:artifact.sha256,kind:'Discount',
              amount:'25.15',currency:artifact.currency,inspectedState:'Billed/Confirmed'}});
          assert.deepEqual(await readSettlement(),expectedSettlement({pendingConfirmation:0,confirmedNet:'125.15',pendingCorrections:1}));
          assert.deepEqual(await readMilestoneBlockers(),['milestoneCorrectionsAwaitingApproval']);
          const submitDiscount=()=>postAdjustment('/review',{expectedOwnerKey:currentOwner,requestId:adjustmentId,
            policyId:adjustmentPolicy.id,inspectedState:'Billed/Confirmed'});
          await withIncompleteReversalAudit(pool,submitDiscount);
          assert.equal(ok(await request(adjustmentPath+'/review')).review,null);
          const reviewWrite=await submitDiscount();
          const original=ok(reviewWrite,201).review;
          assert.equal(ok(await submitDiscount()).replayed,true);
          const {rows:[{delivery_id:deliveryId}]}=await pool.query('select delivery_id from invoice_reversal_reviews where id=$1',[original.id]);
          await assertReversalLifecycleAudit(pool,{...discountAudit,entityType:'Invoice Reversal Review',
            id:original.id,action:'Submit Charge Adjustment',headers:reviewWrite.response.headers,
            before:{requestId:adjustmentId,reviewId:null},
            after:{reviewId:original.id,requestId:adjustmentId,lineId:discount.lineId,batchId:draft.batch.id,
              policyId:adjustmentPolicy.id,confirmationId:receipt.id,reviewerId:ids.second.id,reviewerRole:ids.second.role,
              deliveryId,state:'Pending'}});
          const {review,replace:replaceApproved}=await verifyCorrectionReviewReplacement({pool,request,path:adjustmentPath,
            scope:f,requester:ids.manager,reviewer:ids.second,original,ownerKey:currentOwner,batchId:draft.batch.id,lineId:discount.lineId});
          assert.deepEqual(await readSettlement(),expectedSettlement({pendingConfirmation:0,confirmedNet:'125.15',pendingCorrections:1}));
          assert.deepEqual(await readMilestoneBlockers(),['milestoneCorrectionsAwaitingApproval']);
          const decisionPath='/api/v1/work-approvals/reversal-reviews/'+review.id;
          const beforeDiscount=ok(await request(decisionPath,{identity:ids.second})).review;
          const discountReason='Approve synthetic milestone discount';
          const discountWrite=await request(decisionPath+'/decisions',{
            method:'POST',identity:ids.second,body:{expectedOwnerKey:await readApprovalOwner(request,ids.second),expectedSequence:0,
              policyId:adjustmentPolicy.id,confirmationId:receipt.id,decision:'Approved',reason:discountReason},
          });
          const decision=ok(discountWrite,201).review;
          assert.equal(decision.status,'Approved');
          assert.equal((await replaceApproved({expectedSequence:1})).status,409);
          await assertInvoiceCorrectionDecisionAudit(pool,{before:beforeDiscount,after:decision,actor:ids.second,
            reason:discountReason,headers:discountWrite.response.headers});
          assert.deepEqual(await readSettlement(),
            expectedSettlement({pendingConfirmation:0,confirmedNet:'125.15',correctionsAwaitingRegistration:1}));
          assert.deepEqual(await readMilestoneBlockers(),['milestoneCreditsAwaitingRegistration']);
          assert.deepEqual(await readCreditBlockers(),['approvedCreditsAwaitingRegistration']);
          const malformed=await pool.connect();
          try {
            await malformed.query('begin');
            await malformed.query(`create temporary table invoice_reversal_reviews on commit drop as
              select * from public.invoice_reversal_reviews where id=$1`,[review.id]);
            await malformed.query('update invoice_reversal_reviews set policy_id=$1',[randomUUID()]);
            assert.deepEqual(await readCreditBlockers(malformed),['unverifiedApprovedCreditSource']);
          } finally {await malformed.query('rollback');malformed.release();}
          await pool.query("insert into role_permissions(role_name,permission_key,enabled)values('Admin','commercial.reversal_eligibility.create',true) on conflict(role_name,permission_key) do update set enabled=true");
          const eligible=ok(await request(adjustmentPath+'/eligibility'));
          const issuanceReason='Register synthetic milestone discount';
          const issueDiscount=(reason=issuanceReason)=>postAdjustment('/eligibility',{expectedOwnerKey:currentOwner,reviewId:review.id,
            decisionId:eligible.source.decisionId,confirmationId:receipt.id,eligibleOn:eligible.serverDate,reason});
          await withIncompleteReversalAudit(pool,issueDiscount);
          assert.equal(ok(await request(adjustmentPath+'/eligibility')).receipt,null);
          assert.equal((await pool.query('select id from billing_eligibility_events where reversal_decision_id=$1',[eligible.source.decisionId])).rowCount,0);
          const issueWrite=await issueDiscount();
          const registered=ok(issueWrite,201).receipt;
          assert.equal(ok(await issueDiscount()).replayed,true);
          await assertBillingEligibilityConflict(pool,f,'CHARGE_ADJUSTMENT',()=>
            issueDiscount('Repeat the registered milestone discount with a different reason'));
          await assertReversalLifecycleAudit(pool,{...discountAudit,reason:issuanceReason,entityType:'Billing Eligibility Event',
            id:registered.eventId,action:'Issue Charge Adjustment',headers:issueWrite.response.headers,
            before:{decisionId:eligible.source.decisionId,eventId:null},
            after:{eventId:registered.eventId,itemId:registered.itemId,reviewId:review.id,requestId:adjustmentId,
              decisionId:eligible.source.decisionId,originalEventId:eligible.source.originalEventId,confirmationId:receipt.id,
              currency:eligible.source.currency,amount:'-25.15',eligibleOn:eligible.serverDate}});
          assert.equal(registered.amount,'-25.15');
          assert.deepEqual(await readCreditBlockers(),[]);
          const missingCreditItem=await pool.connect();
          try {
            await missingCreditItem.query('begin');
            await missingCreditItem.query(`create temporary table approved_unbilled_items on commit drop as
              select * from public.approved_unbilled_items where event_id<>$1`,[registered.eventId]);
            assert.deepEqual(await readCreditBlockers(missingCreditItem),['approvedCreditsAwaitingRegistration']);
          } finally {await missingCreditItem.query('rollback');missingCreditItem.release();}
          assert.deepEqual((await closureOrders()).purchaseOrderBalances,[confirmedOrder],'a credit does not replenish purchase authority');
          assert.deepEqual(await readSettlement(),expectedSettlement({registeredCredits:'-25.15',confirmedNet:'125.15'}));
          return;
        }
        assert.deepEqual(
          (await pool.query('select payload from invoice_csv_artifacts where id=$1', [artifact.id])).rows[0]
            .payload,
          bytes.payload,
        );
        const line = csvSource.lines[0], reversalPath = csv + '/batches/' + draft.batch.id + '/lines/' + line.lineId + '/reversal-request';
        const command = { artifactId: artifact.id, sha256: artifact.sha256, expectedOwnerKey: inspection.ownerKey,
          inspectedState: 'Exported', reason: 'Synthetic downstream full reversal review' };
        const submitReversal = (overrides = {}) => request(reversalPath, { method: 'POST', body: { ...command, ...overrides } });
        assert.equal(ok(await request(reversalPath)).request, null);
        assert.equal((await request(reversalPath.replace(line.lineId, randomUUID()))).status, 404);
        for (const values of [{ inspectedState: 'Billed/Confirmed' }, { expectedOwnerKey: '0'.repeat(64) }, { sha256: '0'.repeat(64) }])
          assert.equal((await submitReversal(values)).status, 409);
        assert.equal((await submitReversal({ amount: '1.00' })).status, 400);
        await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='commercial.invoice_drafts.prepare'");
        assert.equal((await submitReversal()).status, 403);
        await pool.query("update role_permissions set enabled=true where role_name='Admin' and permission_key='commercial.invoice_drafts.prepare'");
        await pool.query("create function synthetic_refuse_reversal_audit() returns trigger language plpgsql as $$begin if new.module='Invoice Corrections' then raise exception 'synthetic audit refusal'; end if; return new; end$$; create trigger synthetic_refuse_reversal before insert on audit_logs for each row execute function synthetic_refuse_reversal_audit()");
        assert.equal((await submitReversal()).status, 503);
        assert.equal(ok(await request(reversalPath)).request, null);
        await pool.query('drop trigger synthetic_refuse_reversal on audit_logs');
        await assert.rejects(pool.query(
          `insert into invoice_line_reversal_requests(id,organization_id,legal_entity_id,line_id,artifact_id,confirmation_id,actor_id,active_role,reason,operation_id)
           select $1,c.organization_id,c.legal_entity_id,$2,c.id,null,c.actor_id,c.active_role,$3,'synthetic-missing-audit'
           from invoice_csv_artifacts c where c.id=$4`,
          [randomUUID(), line.lineId, command.reason, artifact.id],
        ), e => e.code === '23514' && e.message.includes('matching audit evidence'));
        const requests = await Promise.all([submitReversal(), submitReversal()]);
        assert.deepEqual(requests.map(x => x.status).sort(), [200, 201]);
        const retainedReversal = ok(await request(reversalPath)).request;
        assert.equal(retainedReversal.reason, command.reason);
        assert.deepEqual(await readSettlement(),expectedSettlement({pendingCorrections:1}));
        assert.deepEqual(ok(await request(reversalPath + '/review-route')).route, { status: 'NO_REVERSAL_POLICY' });
        const noPolicyReview = await request(reversalPath + '/review', {
          method: 'POST', body: { expectedOwnerKey: inspection.ownerKey, requestId: retainedReversal.id, policyId: invoicePolicy.id, inspectedState: 'Exported' },
        });
        assert.equal(noPolicyReview.status, 409);
        assert.equal(ok(await request(reversalPath + '/review')).review, null);
        const enabledPolicy = ok(await request(invoiceApproval + '/policies', {
          method:'POST',identity:ids.requester,body:{expectedOwnerKey:requesterInvoiceKey,requestId:randomUUID(),
            engagementId:roots.engagement.id,expectedLatestId:invoicePolicy.id,effectiveFrom:fx.today,
            definition:{...invoicePolicyDefinition,stages:[{userId:ids.second.id,role:'Admin'}],fullLineReversals:true},
            reason:'Synthetic milestone correction review policy'},
        }),201).policy;
        const milestoneReview = ok(await request(reversalPath + '/review',{
          method:'POST',body:{expectedOwnerKey:inspection.ownerKey,requestId:retainedReversal.id,policyId:enabledPolicy.id,inspectedState:'Exported'},
        }),201).review;
        const correctionPath = '/api/v1/work-approvals/reversal-reviews/' + milestoneReview.id;
        const correctionSource = ok(await request(correctionPath,{identity:ids.second})).review;
        assert.equal(correctionSource.sourceType,'MILESTONE_ACCEPTANCE');
        assert.equal(correctionSource.confirmationId,null);
        const readMilestoneCredits=(projectId=null)=>readApprovedCreditsAwaitingRegistration(pool,{
          organizationScope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId},
          user:{sub:ids.manager.id,activeRole:ids.manager.role},
        },[roots.engagement.id],projectId);
        assert.deepEqual(await readMilestoneCredits(),[],'pending review is not an approved credit');
        assert.deepEqual(await readSettlement(),expectedSettlement({pendingCorrections:1}));
        const acceptedCorrection = ok(await request(correctionPath+'/decisions',{
          method:'POST',identity:ids.second,body:{expectedOwnerKey:await readApprovalOwner(request,ids.second),expectedSequence:0,
            policyId:enabledPolicy.id,confirmationId:correctionSource.confirmationId,decision:'Approved',reason:'Synthetic milestone reversal approval'},
        }),201).review;
        assert.equal(acceptedCorrection.status,'Approved');
        assert.deepEqual(await readSettlement(),expectedSettlement({correctionsAwaitingRegistration:1}));
        const creditPath = reversalPath + '/eligibility';
        const credit = ok(await request(creditPath));
        assert.equal(credit.source.amount,'-'+correctionSource.amount);
        assert.equal(credit.source.confirmationId,correctionSource.confirmationId);
        const expectedCredit=[{currency:credit.source.currency,count:1,amount:credit.source.amount}];
        assert.deepEqual(await readMilestoneCredits(),expectedCredit);
        assert.deepEqual(await readMilestoneCredits(roots.project.id),expectedCredit);
        await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='commercial.invoice_drafts.prepare'");
        assert.equal(await readMilestoneCredits(),null);
        assert.equal(await readSettlement(),null);
        await pool.query("update role_permissions set enabled=true where role_name='Admin' and permission_key='commercial.invoice_drafts.prepare'");
        const issue = (reason='Synthetic milestone credit') => request(creditPath,{method:'POST',body:{
          expectedOwnerKey:inspection.ownerKey, reviewId:milestoneReview.id, decisionId:credit.source.decisionId,
          confirmationId:credit.source.confirmationId,eligibleOn:credit.serverDate,reason,
        }});
        assert.equal((await issue()).status,403);
        await pool.query("insert into role_permissions(role_name,permission_key,enabled)values('Admin','commercial.reversal_eligibility.create',true) on conflict(role_name,permission_key) do update set enabled=true");
        const lifecycleReader=await pool.connect();
        let issuing;
        try {
          await lifecycleReader.query('begin');
          await lockCommercialLifecycle(lifecycleReader,f);
          issuing=Promise.all([issue(),issue()]);
          await waitForAdvisoryWaiter(pool,lifecycleReader.processID);
          assert.equal((await lifecycleReader.query('select id from invoice_draft_batches where id=$1 for update nowait',[draft.batch.id])).rowCount,1,
            'correction issuance waits for the lifecycle reader before locking the invoice batch');
          assert.equal((await lifecycleReader.query('select id from billing_eligibility_events where reversal_decision_id=$1',[credit.source.decisionId])).rowCount,0);
          await lifecycleReader.query('commit');
        } finally {
          await lifecycleReader.query('rollback');
          lifecycleReader.release();
          await issuing?.catch(()=>{});
        }
        const issues=await issuing;
        assert.deepEqual(issues.map(x=>x.status).sort(),[200,201],JSON.stringify(issues));
        const issued = ok(await request(creditPath)).receipt;
        assert.equal(issued.amount,credit.source.amount);
        await assertBillingEligibilityConflict(pool,f,'FULL_LINE_REVERSAL',()=>
          issue('Repeat the registered full reversal with a different reason'));
        assert.deepEqual(await readMilestoneCredits(),[],'registration moves the obligation out of the pre-registration count');
        assert.deepEqual(await readSettlement(),expectedSettlement({registeredCredits:'-125.15',pendingConfirmation:2}));
        const correctionDraftPath='/api/v1/invoice-csv/batches/'+artifact.batchId+'/correction-drafts';
        const prepare={expectedOwnerKey:inspection.ownerKey,requestId:randomUUID(),reason:'Synthetic correction reserve',itemIds:[issued.itemId]};
        const reserve=(overrides={})=>request(correctionDraftPath,{method:'POST',body:{...prepare,...overrides}});
        assert.equal((await reserve({amount:'-1'})).status,400);
        assert.equal((await reserve({itemIds:[issued.itemId,randomUUID()]})).status,409);
        await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='commercial.invoice_drafts.own'");
        assert.equal((await reserve()).status,403);
        await pool.query("update role_permissions set enabled=true where role_name='Admin' and permission_key='commercial.invoice_drafts.own'");
        await pool.query("create function synthetic_block_reservation() returns trigger language plpgsql as $$begin raise exception 'synthetic audit failure';end$$;create trigger synthetic_block_credit before insert on audit_logs for each row when(new.action='Reserve Correction Credits') execute function synthetic_block_reservation()");
        assert.equal((await reserve()).status,503);
        await pool.query('drop trigger synthetic_block_credit on audit_logs');
        assert.equal((await pool.query('select count(*)::int n from invoice_draft_occupancies where item_id=$1',[issued.itemId])).rows[0].n,0);
        const reservations=await Promise.all([reserve(),reserve()]);
        assert.deepEqual(reservations.map(v=>v.status).sort(),[200,201],JSON.stringify(reservations));
        const reserved=reservations[0].body.receipt;
        assert.equal(reserved.total,issued.amount);
        const conflictEvents=async()=>(await pool.query(`select entity_id,request_payload,response_payload
          from integration_event_logs where organization_id=$1 and legal_entity_id=$2
            and event_type='InvoiceDraftOccupancyConflict'`,[f.organizationId,f.legalEntityId])).rows;
        const beforeConflicts=await conflictEvents();
        const conflictRequestId=randomUUID();
        const duplicate=await reserve({requestId:conflictRequestId});
        assert.equal(duplicate.status,409);
        assert.equal(duplicate.body.error.code,'CORRECTION_DRAFT');
        assert.equal((await reserve({requestId:conflictRequestId})).status,409);
        const afterConflicts=await conflictEvents();
        assert.equal(afterConflicts.length,beforeConflicts.length+1);
        const correctionEvents=afterConflicts.filter(event=>event.response_payload.operationId===duplicate.response.headers.get('x-operation-id'));
        assert.deepEqual(correctionEvents,[{entity_id:null,request_payload:null,response_payload:{
          operationId:duplicate.response.headers.get('x-operation-id'),
          correlationId:duplicate.response.headers.get('x-correlation-id'),
        }}]);
        assert.equal((await pool.query('select count(*)::int n from invoice_draft_occupancies where item_id=$1',[issued.itemId])).rows[0].n,1);
        const beforeEvidence=await pool.query('select to_jsonb(l) as line from invoice_draft_lines l where batch_id=$1',[reserved.batchId]);
        assert.deepEqual((await withCommercialMigrationsThrough(69,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}))).applied,['068_wos06_correction_review_evidence', '069_wos06_correction_batch_approval']);
        assert.deepEqual((await pool.query('select to_jsonb(l) as line from invoice_draft_lines l where batch_id=$1',[reserved.batchId])).rows,beforeEvidence.rows);
        const evidencePath=correctionDraftPath+'/'+reserved.batchId;
        const proof=ok(await request(evidencePath));
        assert.equal(proof.header.ownerCurrent,true);
        assert.equal(proof.header.total,issued.amount);
        assert.equal(proof.lines[0].artifactSha256,artifact.sha256);
        assert.equal(proof.lines[0].eventId,issued.eventId);
        assert.equal(proof.lines[0].reserved,true);
        assert.equal((await request(evidencePath+'?role=Admin')).status,400);
        const connection=await pool.connect();
        try {
          await connection.query('begin');
          await connection.query("set constraints all immediate");
          await connection.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='commercial.milestone_billing.view'");
          await connection.query("update role_permissions set enabled=true where role_name='Admin' and permission_key='commercial.milestone_billing.view'");
          assert.equal((await connection.query('select invoice_draft_owner_current(b) as current from invoice_draft_batches b where id=$1',[reserved.batchId])).rows[0].current,false);
          assert.equal((await connection.query('select count(*)::int n from invoice_draft_owner_losses where batch_id=$1',[reserved.batchId])).rows[0].n,1);
        } finally {
          await connection.query('rollback');
          connection.release();
        }

        assert.equal((await reserve({reason:'Changed command'})).status,409);
        assert.equal((await reserve({requestId:randomUUID()})).status,409);
        const cancelCredit={expectedOwnerKey:inspection.ownerKey,batchId:reserved.batchId,requestId:randomUUID(),reason:'Synthetic correction release'};
        assert.equal(ok(await request(correctionDraftPath+'/cancel',{method:'POST',body:cancelCredit}),201).receipt.state,'Cancelled');
        assert.equal(ok(await request(correctionDraftPath+'/cancel',{method:'POST',body:cancelCredit})).replayed,true);
        const retainedProof=ok(await request(evidencePath));
        assert.equal(retainedProof.header.state,'Cancelled');
        assert.equal(retainedProof.lines[0].reserved,false);
        assert.equal(retainedProof.header.lineageHash,proof.header.lineageHash);
        const reviewerKey=await readApprovalOwner(request,ids.second);
        const reviewerOwned=ok(await request(correctionDraftPath,{method:'POST',identity:ids.second,
          body:{...prepare,requestId:randomUUID(),expectedOwnerKey:reviewerKey}}),201).receipt;
        const conflictSource=ok(await request(invoiceApproval+'/sources/'+reviewerOwned.batchId)).batch;
        assert.equal((await request(invoiceApproval+'/requests',{method:'POST',body:{...submit,batchId:reviewerOwned.batchId,
          requestId:randomUUID(),expectedOwnerKey:inspection.ownerKey,expectedPolicyId:enabledPolicy.id,
          expectedLineCount:conflictSource.lineCount,expectedLineageHash:conflictSource.lineageHash}})).status,403);
        assert.equal((await pool.query('select count(*)::int n from invoice_batch_approval_instances where batch_id=$1',[reviewerOwned.batchId])).rows[0].n,0);
        ok(await request(correctionDraftPath+'/cancel',{method:'POST',body:{...cancelCredit,batchId:reviewerOwned.batchId,requestId:randomUUID()}}),201);
        const replacement=ok(await reserve({requestId:randomUUID()}),201).receipt;
        const correctionSourcePath=invoiceApproval+'/sources/'+replacement.batchId;
        const correction=ok(await request(correctionSourcePath)).batch;
        assert.equal(correction.sourceType,'FULL_LINE_REVERSAL');
        assert.equal(correction.total,issued.amount);
        const correctionSubmit={...submit,batchId:replacement.batchId,expectedOwnerKey:inspection.ownerKey,expectedPolicyId:enabledPolicy.id,
          expectedLineCount:correction.lineCount,expectedLineageHash:correction.lineageHash,requestId:randomUUID()};
        assert.equal((await request(invoiceApproval+'/requests',{method:'POST',body:{...correctionSubmit,expectedLineageHash:'0'.repeat(64)}})).status,409);
        const correctionReview=ok(await request(invoiceApproval+'/requests',{method:'POST',body:correctionSubmit}),201).approval;
        assert.equal(correctionReview.total,replacement.total);
        assert.equal(ok(await request(invoiceApproval+'/requests',{method:'POST',body:correctionSubmit})).replayed,true);
        const correctionDecisionPath=invoiceApproval+'/instances/'+correctionReview.id+'/decisions';
        const choice={...stageCommand,expectedOwnerKey:await readApprovalOwner(request,ids.second),requestId:randomUUID()};
        assert.equal((await request(correctionDecisionPath,{method:'POST',body:{...choice,expectedOwnerKey:inspection.ownerKey}})).status,409);
        assert.equal(ok(await request(correctionDecisionPath,{method:'POST',identity:ids.second,body:choice}),201).approval.state.status,'Approved');
        assert.equal(ok(await request(correctionDecisionPath,{method:'POST',identity:ids.second,body:choice})).replayed,true);
        assert.equal(ok(await request(correctionSourcePath)).batch.state,'Approved');
        assert.equal(ok(await request(correctionDraftPath+'/'+replacement.batchId)).header.state,'Approved');
        const releaseApproved={...cancelCredit,batchId:replacement.batchId,requestId:randomUUID()};
        assert.equal((await request(correctionDraftPath+'/cancel',{method:'POST',body:releaseApproved})).status,409);
        assert.equal(ok(await request(correctionDraftPath+'/cancel',{method:'POST',body:{...releaseApproved,expectedState:'Approved'}}),201).receipt.state,'Cancelled');
        assert.equal((await pool.query('select count(*)::int n from invoice_batch_approval_transitions where instance_id=$1 and decision=$2',[correctionReview.id,'Approved'])).rows[0].n,1);

        const finalBatch=ok(await reserve({requestId:randomUUID()}),201).receipt.batchId;
        const finalDraft=ok(await request(invoiceApproval+'/sources/'+finalBatch)).batch;
        const finalReview=ok(await request(invoiceApproval+'/requests',{method:'POST',body:{...correctionSubmit,batchId:finalBatch,
          requestId:randomUUID(),expectedLineageHash:finalDraft.lineageHash}}),201).approval;
        ok(await request(invoiceApproval+'/instances/'+finalReview.id+'/decisions',{method:'POST',identity:ids.second,body:{...choice,requestId:randomUUID()}}),201);
        const pinnedBefore=ok(await request(invoiceApproval+'/instances/'+finalReview.id)).approval;
        assert.deepEqual((await withCommercialMigrationsThrough(70,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}))).applied,['070_wos06_credit_export_lineage']);
        assert.deepEqual(ok(await request(invoiceApproval+'/instances/'+finalReview.id)).approval,pinnedBefore);
        const ready=ok(await request(csv+'/batches/'+finalBatch)).batch;
        const creditCommand={...exportCommand,batchId:finalBatch,requestId:randomUUID(),approvalId:finalReview.id,finalTransitionId:ready.finalTransitionId,
          lineageHash:ready.lineageHash,schemaVersion:'workos.invoice-credit-csv/1',expectedTotal:issued.amount,expectedLineCount:1};
        const issueCsv=(overrides={})=>request(csv+'/exports',{method:'POST',body:{...creditCommand,...overrides}});
        assert.equal((await issueCsv({expectedTotal:issued.amount.slice(1)})).status,409);
        await pool.query("create function synthetic_refuse_credit_export() returns trigger language plpgsql as $$begin raise exception 'Synthetic credit audit refusal';end$$;create trigger synthetic_refuse_credit_export before insert on audit_logs for each row when(new.action='Accept CSV') execute function synthetic_refuse_credit_export()");
        assert.equal((await issueCsv()).status,503);
        const linkPath=csv+'/batches/'+draft.batch.id+'/exported-credits';
        assert.deepEqual(ok(await request(linkPath)).lines,[]);
        await pool.query('drop trigger synthetic_refuse_credit_export on audit_logs');
        const attempts=await Promise.all([issueCsv(),issueCsv()]);
        assert.deepEqual(attempts.map(v=>v.status).sort(),[200,201],JSON.stringify(attempts));
        const acceptedCredit=attempts[0].body.artifact;
        assert.equal(acceptedCredit.total,issued.amount);
        assert.equal(acceptedCredit.schemaVersion,'workos.invoice-credit-csv/1');
        assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom('071_wos06_credit_billing_confirmation'));
        const preflight=async (type='Engagement',id=roots.engagement.id)=>ok(await request(`/lifecycle/${type}/${id}/preflight`));
        for(const [type,id] of [['Contract',roots.contract.id],['Engagement',roots.engagement.id],['Project',roots.project.id]]) {
          const result=await preflight(type,id);
          assert.deepEqual(result.billingRegisterBlockers,['awaitingBillingConfirmation']);
          assert.deepEqual(result.milestoneBlockers,['milestoneChargesAwaitingSettlement']);
          assert.deepEqual(result.approvedCreditBlockers,[]);
        }
        const creditSource=ok(await request(csv+'/confirmation-sources/'+finalBatch)).source;
        assert.deepEqual(ok(await request(closurePath)).evidence.unregisteredApprovedCredits,[]);
        const outstanding = async () => ok(await request(closurePath)).evidence;
        const outstandingAmounts=[{currency:artifact.currency,count:2,gross:artifact.total,credits:issued.amount,net:'0'}];
        const twoUnconfirmed=expectedSettlement({registeredCredits:'-125.15',pendingConfirmation:2});
        for(const path of [closurePath,`/lifecycle/Contract/${roots.contract.id}/readiness`,`/lifecycle/Project/${roots.project.id}/readiness`]) {
          const evidence=ok(await request(path)).evidence;
          assert.equal(evidence.unconfirmedMilestoneItems,2,'each exported line awaits confirmation even when the net is zero');
          assert.deepEqual(evidence.unconfirmedBillingBalances.MILESTONE_ACCEPTANCE,outstandingAmounts);
          assert.deepEqual(evidence.milestoneSettlement,twoUnconfirmed);
        }
        await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='commercial.invoice_export.view'");
        const hidden=await outstanding();
        assert.equal(hidden.unconfirmedMilestoneItems,null,'losing invoice reconciliation access hides the count immediately');
        assert.equal(hidden.unconfirmedBillingBalances.MILESTONE_ACCEPTANCE,null);
        assert.equal(hidden.billingLedger.MILESTONE_ACCEPTANCE,null);
        assert.equal(hidden.billingByContractVersion.MILESTONE_ACCEPTANCE,null);
        assert.equal(hidden.milestoneSettlement,null);
        await pool.query("update role_permissions set enabled=true where role_name='Admin' and permission_key='commercial.invoice_export.view'");
        assert.equal(creditSource.sourceType,'FULL_LINE_REVERSAL');
        const creditAttestation={...confirm,requestId:randomUUID(),batchId:finalBatch,artifactId:acceptedCredit.id,
          artifactSha256:acceptedCredit.sha256,total:issued.amount,reference:'Synthetic applied credit'};
        assert.equal(ok(await request(linkPath)).lines[0].applicationAttested,false);
        const applyCredit=(changes={})=>request(csv+'/confirmations',{method:'POST',body:{...creditAttestation,...changes}});
        assert.equal((await applyCredit({total:issued.amount.slice(1)})).status,400);
        assert.equal((await applyCredit({artifactSha256:'0'.repeat(64)})).status,409);
        assert.equal((await request(csv+'/confirmation-sources/'+finalBatch,{identity:ids.reader})).status,403);
        await pool.query("create trigger synthetic_refuse_credit_receipt before insert on audit_logs for each row when(new.action='Record Manual Attestation') execute function synthetic_refuse_credit_export()");
        assert.equal((await applyCredit()).status,503);
        assert.equal(ok(await request(csv+'/confirmation-sources/'+finalBatch)).source.state,'Exported');
        assert.deepEqual((await outstanding()).unconfirmedBillingBalances.MILESTONE_ACCEPTANCE,outstandingAmounts);
        assert.deepEqual((await outstanding()).milestoneSettlement,twoUnconfirmed);
        assert.equal(ok(await request(linkPath)).lines[0].applicationAttested,false);
        await pool.query('drop trigger synthetic_refuse_credit_receipt on audit_logs');
        const receipts=await Promise.all([applyCredit(),applyCredit()]);
        assert.deepEqual(receipts.map(v=>v.status).sort(),[200,201],JSON.stringify(receipts));
        const recovered=ok(await request(csv+'/confirmation-receipts/'+creditAttestation.requestId)).confirmation;
        const closure=ok(await request(`/lifecycle/Engagement/${roots.engagement.id}/readiness`));
        assert.equal(closure.evidence.unacceptedMilestones,0,'billing confirmation and credit leave the original milestone accepted');
        assert.equal(closure.evidence.unconfirmedMilestoneItems,1,'only the original charge remains after confirming the credit');
        assert.deepEqual(closure.evidence.unconfirmedBillingBalances.MILESTONE_ACCEPTANCE,
          [{currency:artifact.currency,count:1,gross:artifact.total,credits:'0',net:artifact.total}]);
        assert.deepEqual(closure.evidence.billingLedger.MILESTONE_ACCEPTANCE,[ledgerCharge('awaitingConfirmation'),confirmedCredit]);
        assert.deepEqual(closure.evidence.milestoneSettlement,expectedSettlement({registeredCredits:'-125.15',confirmedNet:'-125.15'}));
        assert.equal(closure.available,false);
        assert.equal(recovered.total,issued.amount);
        assert.equal(recovered.reference,creditAttestation.reference);
        assert.equal(ok(await request(csv+'/confirmation-sources/'+finalBatch)).source.state,'Billed/Confirmed');
        await confirmOriginal();
        const confirmed=await outstanding();
        assert.equal(confirmed.unconfirmedMilestoneItems,0,'each issued register item has a matching confirmed artifact');
        assert.deepEqual(confirmed.unconfirmedBillingBalances.MILESTONE_ACCEPTANCE,[]);
        assert.deepEqual(confirmed.billingLedger.MILESTONE_ACCEPTANCE,
          [{...ledgerCharge('confirmed'),count:2,credits:'-125.15',net:'0'}]);
        assert.deepEqual(confirmed.billingByContractVersion.MILESTONE_ACCEPTANCE,
          confirmed.billingLedger.MILESTONE_ACCEPTANCE.map(row=>({...row,contractVersionId:roots.pin,contractVersion:1})));
        assert.deepEqual(confirmed.milestoneSettlement,
          expectedSettlement({registeredCredits:'-125.15',confirmedNet:'0',pendingConfirmation:0},true));
        const confirmedPreflight=await preflight();
        assert.deepEqual(confirmedPreflight.billingRegisterBlockers,[],'each positive and signed register item requires its own exact confirmation');
        assert.deepEqual(confirmedPreflight.milestoneBlockers,[]);
        assert.deepEqual(confirmedPreflight.approvedCreditBlockers,[]);
        if (!verifyPurchaseOrder) assert.ok(confirmedPreflight.unresolvedChecks.includes('purchaseOrders'));
        assert.equal(confirmedPreflight.available,false);
        const mismatched=await pool.connect();
        try {
          await mismatched.query('begin');
          await mismatched.query(`create temporary table invoice_batch_confirmations on commit drop as
            select * from public.invoice_batch_confirmations where batch_id=any($1::uuid[])`,[[draft.batch.id,finalBatch]]);
          await mismatched.query("update invoice_batch_confirmations set artifact_sha256=repeat('0',64) where batch_id=$1",[draft.batch.id]);
          assert.deepEqual(await readSettlement(mismatched),
            expectedSettlement({registeredCredits:'-125.15',confirmedNet:'-125.15'}));
          assert.deepEqual(await readLedger(mismatched),[ledgerCharge('awaitingConfirmation',1),confirmedCredit]);
          assert.deepEqual(await readRegisterBlockers(mismatched),['billingConfirmationMismatch']);
        } finally {
          try {await mismatched.query('rollback');} finally {mismatched.release();}
        }
        const settlementDesk=await context.newPage();
        await settlementDesk.goto(origin+'/tests/fixtures/commercial-lifecycle.html');
        await settlementDesk.getByRole('button',{name:'Inspect closure dependencies for '+roots.engagement.code,exact:true}).click();
        const reviewSummary=settlementDesk.getByRole('region',{name:'Billing eligibility reviews'});
        await reviewSummary.getByText('Milestone acceptance reviews',{exact:true}).waitFor();
        assert.equal(await reviewSummary.locator('dd').first().textContent(),'0 pending · 0 need revalidation');
        const settlementRow=settlementDesk.getByRole('table',{name:'Milestone billing settlement'})
          .getByRole('row').filter({has:settlementDesk.getByRole('rowheader',{name:'SYN-MILESTONE-1',exact:true})});
        await settlementRow.getByRole('cell',{name:'Reconciled',exact:true}).waitFor();
        assert.deepEqual(await settlementRow.getByRole('cell').allTextContents(),['USD','125.15','-125.15','0','Reconciled']);
        const ledger=settlementDesk.getByRole('table',{name:'Confirmed billing and register exceptions'});
        const ledgerRow=ledger.getByRole('row').filter({has:settlementDesk.getByRole('rowheader',{name:'Milestones',exact:true})});
        await ledgerRow.getByRole('cell',{name:'Confirmed',exact:true}).waitFor();
        assert.deepEqual(await ledgerRow.getByRole('cell').allTextContents(),['USD','Confirmed','2','125.15','-125.15','0']);
        await settlementDesk.getByText('Billing by retained contract version',{exact:true}).click();
        const termRow=settlementDesk.getByRole('table',{name:'Billing by retained contract version'})
          .getByRole('row').filter({has:settlementDesk.getByRole('rowheader',{name:'Milestones',exact:true})});
        assert.deepEqual(await termRow.getByRole('cell').allTextContents(),['Version 1','USD','Confirmed','2','125.15','-125.15','0']);
        await settlementDesk.close();
        assert.equal(ok(await request(csv+'/confirmation-sources/'+draft.batch.id)).confirmation.reference,confirm.reference);
        const reverse=ok(await request(linkPath)).lines;
        assert.equal(reverse.length,1);
        assert.equal(reverse[0].applicationAttested,true);
        assert.ok(!JSON.stringify(reverse).includes(creditAttestation.reference));
        assert.equal(reverse[0].artifactId,acceptedCredit.id);
        assert.equal(reverse[0].originalArtifactId,artifact.id);
        assert.equal(reverse[0].sha256,acceptedCredit.sha256);
        assert.equal(ok(await request(csv+'/artifacts/'+artifact.id)).artifact.payloadBase64,artifact.payloadBase64);
        assert.equal(ok(await request(csv+'/artifacts/'+acceptedCredit.id)).artifact.payloadBase64,acceptedCredit.payloadBase64);
        assert.equal((await request(correctionDraftPath+'/cancel',{method:'POST',body:{...releaseApproved,batchId:finalBatch,requestId:randomUUID(),expectedState:'Approved'}})).status,409);
        const creditRegister = '/api/v1/invoice-csv/issued-credits?engagementId='+encodeURIComponent(roots.engagement.id);
        assert.deepEqual(ok(await request(creditRegister)).credits.map(row=>row.itemId),[issued.itemId]);
        assert.equal(issued.originalEventId,credit.source.originalEventId);

        assert.equal(ok(await request(reversalPath+'/review')).review.state,'Approved');


        const validReviewPolicy = async definition => (await pool.query('select valid_invoice_batch_approval_policy($1::jsonb) valid', [JSON.stringify(definition)])).rows[0].valid;
        assert.equal(await validReviewPolicy({ ...invoicePolicyDefinition, fullLineReversals: true }), true);
        assert.equal(await validReviewPolicy({ ...invoicePolicyDefinition, fullLineReversals: 'true' }), false);
        assert.equal(await validReviewPolicy({ ...invoicePolicyDefinition, fullLineReversals: true, stages: [invoicePolicyDefinition.stages[0], invoicePolicyDefinition.stages[0]] }), false);

        assert.equal(retainedReversal.confirmationId,null);
        assert.equal((await submitReversal({ reason: 'Synthetic changed motive' })).status, 409);
        assert.equal((await pool.query("select count(*)::int n from audit_logs where entity_id=$1 and module='Invoice Corrections' and reason=$2", [retainedReversal.id, command.reason])).rows[0].n, 1);
        assert.equal((await pool.query("select count(*)::int n from invoice_draft_occupancies where line_id=$1", [line.lineId])).rows[0].n, 1);
        const reportExportPath = drafts + '/reconciliation/exports';
        const reportExportCommand = {
          engagementId: roots.engagement.id,
          expectedOwnerKey: available.ownerKey,
          expectedReportToken: available.reportToken,
          requestId: randomUUID(),
          reason: 'Synthetic control reconciliation',
        };
        assert.equal(
          (
            await request(reportExportPath, {
              method: 'POST',
              identity: ids.manager,
              body: reportExportCommand,
            })
          ).status,
          409,
        );
        await page.goto(origin + '/tests/fixtures/invoice-csv.html?' + query);
        const reconciliationUi = page.getByRole('region', { name: 'Billing reconciliation' });
        await reconciliationUi.getByLabel('Reconciliation engagement').selectOption(roots.engagement.id);
        const loaded = page.waitForResponse((r) => new URL(r.url()).pathname === drafts + '/reconciliation');
        await reconciliationUi.getByRole('button', { name: 'Load billing reconciliation' }).click();
        const reconciled = await (await loaded).json();
        assert.equal(reconciled.exceptionCount, 0);
        assert.equal(reconciled.items.length, 2);
        const row = reconciled.items.find(item => item.sourceType === 'MILESTONE_ACCEPTANCE');
        const signed = reconciled.items.find(item => item.sourceType === 'FULL_LINE_REVERSAL');
        assert.equal(signed.milestoneId, milestone.id);
        assert.equal(signed.itemId, issued.itemId);
        assert.equal(signed.confirmationId, recovered.id);
        assert.equal(signed.history.length, 3);
        assert(signed.controlOk);
        assert.equal(row.artifactId, artifact.id);
        assert.equal(row.snapshotId, null);
        assert.equal(row.eligibilityApprovalId, created.id);
        assert.equal(row.eligibilityDecisionId, row.evidence.decisionId);
        assert.equal(row.history.length, 1);
        assert.equal(row.history[0].batchState, 'Cancelled');
        assert(row.controlOk);
        for (const boundary of [
          'EVENT_BACKED_SOURCE',
          'ELIGIBILITY_EVENT',
          'REGISTER_ITEM',
          'CURRENT_OCCUPANCY',
          'CURRENT_LINE',
          'EXPORTED_LINE',
          'MANUALLY_CONFIRMED_LINE',
          'HISTORICAL_RELEASED_LINE',
        ]) {
          const control = reconciled.controls.find(
            (x) => x.currency === row.currency && x.boundary === boundary,
          );
          const historical = boundary === 'HISTORICAL_RELEASED_LINE';
          assert.equal(control.lineCount, historical ? 4 : 2);
          assert.equal(control.amount, historical ? '-250.3' : '0');
        }
        await reconciliationUi.getByLabel('Report export reason').fill('Synthetic reconciled milestone');
        const download = page.waitForEvent('download');
        const exported = page.waitForResponse((r) => new URL(r.url()).pathname === reportExportPath);
        await reconciliationUi.getByRole('button', { name: 'Download audited reconciliation CSV' }).click();
        const exportedResponse = await exported;
        assert.equal(exportedResponse.status(), 201);
        const artifactReport = await exportedResponse.json(),
          saved = await download;
        assert(saved.suggestedFilename().startsWith('milestone-billing-reconciliation-'));
        assert.equal(await readFile(await saved.path(), 'utf8'), artifactReport.csv);
        assert(artifactReport.csv.split('\r\n')[0].includes('milestone_id'));
        assert(artifactReport.csv.includes(milestone.id));
        assert.equal(
          (
            await pool.query(
              "select count(*)::int n from audit_logs where action='Export Milestone Billing Reconciliation' and entity_id=$1",
              [artifactReport.requestId],
            )
          ).rows[0].n,
          1,
        );
        const inboxPath = '/api/v1/work-approvals/inbox';
        const exportInbox = ok(await request(inboxPath, { identity: ids.manager }));
        const exportNotice = exportInbox.notifications.find(
          (n) => n.kind === 'invoice-export' && n.batchId === draft.batch.id,
        );
        assert(exportNotice);
        const secondRoots = await createAmendmentHierarchy(request, 'SYN-PORTFOLIO-SECOND', {
          contract: {
            model: 'milestone',
            startsOn: fx.today,
            endsOn: end,
            effectiveFrom: fx.today,
            currency: 'USD',
          },
          engagement: { startsOn: fx.today, endsOn: end, currency: 'USD' },
          project: { startsOn: fx.today, endsOn: end },
        });
        const engagementId = secondRoots.engagement.id;
        const secondMilestone = ok(
          await request('/milestones', {
            method: 'POST',
            body: {
              engagementId,
              code: 'SYN-PORTFOLIO-M2',
              name: 'Second portfolio delivery',
              dueOn: fx.today,
              amount: '25.0000',
              currency: 'USD',
              reason: 'Verify cross-engagement totals',
            },
          }),
          201,
        );
        const secondPolicy = ok(
          await request(route + '/policies', {
            method: 'POST',
            body: {
              expectedOwnerKey: initial.ownerKey,
              requestId: randomUUID(),
              engagementId,
              expectedLatestId: null,
              effectiveFrom: fx.today,
              definition: { ...definition, engagementId },
              reason: 'Scoped second engagement policy',
            },
          }),
          201,
        ).policy;
        const secondReview = ok(
          await request(route + '/requests', {
            method: 'POST',
            identity: ids.requester,
            body: {
              ...requestBody,
              requestId: randomUUID(),
              milestoneId: secondMilestone.id,
              expectedPolicyId: secondPolicy.id,
            },
          }),
          201,
        ).approval;
        for (const [type,id] of [['Contract',secondRoots.contract.id],['Engagement',engagementId],['Project',secondRoots.project.id]]) {
          const readiness=ok(await request(`/lifecycle/${type}/${id}/readiness`));
          assert.deepEqual(readiness.evidence.billingEligibilityReviews.milestone,reviewCounts(1));
        }
        assert.deepEqual(ok(await request(closurePath)).evidence.billingEligibilityReviews.milestone,reviewCounts(0));
        const reviewDesk=await context.newPage();
        await reviewDesk.goto(origin+'/tests/fixtures/commercial-lifecycle.html');
        await reviewDesk.getByRole('button',{name:'Inspect closure dependencies for '+secondRoots.project.code,exact:true}).click();
        const pendingSummary=reviewDesk.getByRole('region',{name:'Billing eligibility reviews'});
        await pendingSummary.getByText('Milestone acceptance reviews in the engagement',{exact:true}).waitFor();
        assert.equal(await pendingSummary.locator('dd').first().textContent(),'1 pending · 0 need revalidation');
        await reviewDesk.close();
        for (const [expectedSequence, identity] of [ids.manager, ids.second].entries()) {
          ok(
            await request(route + '/instances/' + secondReview.id + '/decisions', {
              method: 'POST',
              identity,
              body: {
                expectedOwnerKey: await readApprovalOwner(request, identity),
                requestId: randomUUID(),
                expectedSequence,
                decision: 'Approved',
                reason: 'Synthetic portfolio approval',
              },
            }),
            201,
          );
        }
        const combined = ok(
          await request(portfolioPath(eligibleDate, eligibleDate, 'both') + '&forExport=true', {
            identity: ids.manager,
          }),
        );
        assert.equal(combined.exceptionCount, 0);
        assert.equal(combined.aging.maxAgeDays, 0);
        assert.deepEqual(combined.aging.signals, []);
        assert.deepEqual(
          combined.controls.find((x) => x.boundary === 'REGISTER_ITEM'),
          credit.serverDate === eligibleDate
            ? { currency: 'USD', boundary: 'REGISTER_ITEM', lineCount: 3, amount: '25' }
            : { currency: 'USD', boundary: 'REGISTER_ITEM', lineCount: 2, amount: '150.15' },
        );
        assert.equal(
          combined.controls.find((x) => x.boundary === 'MANUALLY_CONFIRMED_LINE').amount,
          credit.serverDate === eligibleDate ? '0' : '125.15',
        );
        const portfolioExportPath = drafts + '/reconciliation/portfolio/exports',
          portfolioCommand = {
            start: eligibleDate,
            end: eligibleDate,
            source: 'both',
            expectedOwnerKey: combined.ownerKey,
            expectedReportToken: combined.reportToken,
            requestId: randomUUID(),
            reason: 'Synthetic combined totals',
          };
        const race = await Promise.all(
          [1, 2].map(() =>
            request(portfolioExportPath, { method: 'POST', identity: ids.manager, body: portfolioCommand }),
          ),
        );
        assert.deepEqual(race.map((x) => x.status).sort(), [201, 409]);
        const combinedCsv = race.find((x) => x.status === 201).body.csv;
        assert.match(combinedCsv, /AGING_POLICY/);
        for (const boundary of ['REGISTER_ITEM','MANUALLY_CONFIRMED_LINE']) {
          const control = combined.controls.find(x => x.boundary === boundary && x.currency === 'USD');
          assert.ok(combinedCsv.includes(`"USD","${boundary}","${control.lineCount}","${control.amount}"`));
        }
        await pool.query(
          "update role_permissions set enabled=false where role_name='Admin' and permission_key='commercial.milestone_billing.view'",
        );
        assert.equal((await request('/api/v1/invoice-csv/issued-credits?engagementId='+encodeURIComponent(roots.engagement.id))).status,403);
        assert.equal(
          (
            await request(portfolioExportPath, {
              method: 'POST',
              identity: ids.manager,
              body: { ...portfolioCommand, requestId: randomUUID() },
            })
          ).status,
          403,
        );
        for (const path of [
          drafts + '/batches/' + draft.batch.id,
          invoiceApproval + '/sources/' + draft.batch.id,
          invoiceApproval + '/receipts/policy/' + invoicePolicy.requestId,
          reversalPath,
          csv + '/artifacts/' + artifact.id,
        ]) {
          assert.equal((await request(path, { identity: ids.requester })).status, 403, path);
        }
        assert(
          !ok(await request(drafts + '/batches', { identity: ids.manager })).batches.some(
            (b) => b.id === draft.batch.id,
          ),
        );
        assert.equal((await request(reportPath, { identity: ids.manager })).status, 403);
        assert.equal(
          (
            await request(reportExportPath, {
              method: 'POST',
              identity: ids.manager,
              body: { ...reportExportCommand, expectedReportToken: reconciled.reportToken },
            })
          ).status,
          403,
        );
        const afterLoss = ok(await request(inboxPath, { identity: ids.manager }));
        for (const n of [notice, exportNotice]) {
          assert(!afterLoss.notifications.some((row) => row.id === n.id));
          assert.equal(
            (
              await request(inboxPath + '/' + n.id + '/read', {
                method: 'POST',
                identity: ids.manager,
                body: { expectedOwnerKey: afterLoss.ownerKey },
              })
            ).status,
            404,
          );
        }
        console.log('Milestone export, immutable bytes and manual attestation verified.');
      } finally {
        await context?.close();
        await browser?.close();
        await vite.close();
      }
    },
  );
});
console.log('Scoped milestone evidence, staged decision and register journey passed.');
