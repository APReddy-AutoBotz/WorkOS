import assert from 'node:assert/strict';
import {assertTimedApprovalAudits} from './support/timed-approval-audit-test.mjs';
import {assertCanonicalRevocationAudit} from './support/canonical-delegation-audit.mjs';
import { fileURLToPath } from 'node:url';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import { startFixtureServer } from './support/compiled-fixture-server.mjs';
import { chromium } from 'playwright';
import { cancellationAuditRows } from './support/commercial-cancellation-audit-test.mjs';
import { assertCommercialPolicyPublication } from './support/commercial-policy-publication-audit-test.mjs';
import {
  commercialFixture as f,
  withCommercialDatabase,
  migrateCommercialDatabase,
  withCommercialApi,
} from './support/commercial-drafting-test.mjs';
import { seedCapacity } from './support/worker-capacity-test.mjs';
import { workPermissions } from './support/work-assignment-test.mjs';
import { shiftCapacityDate as shift } from '../shared/worker-capacity.mjs';
import { processCommercialStageNotices } from '../server/modules/commercial-rates/stage-notices.mjs';
import {assertApprovalStageIntent,seedRequiredApprovalStageChannels} from './support/approval-stage-channels-test.mjs';
const root = fileURLToPath(new URL('../', import.meta.url)),
  base = '/api/v1/rate-candidates';
await withCommercialDatabase(async ({ pool, databaseUrl }) => {
  await migrateCommercialDatabase(pool);
  const fx = await seedCapacity(pool),
    ids = fx.identities,
    keys = [
      'commercial.rate_candidates.view',
      'commercial.rate_candidates.manage',
      'commercial.cost_candidates.view',
      'commercial.cost_candidates.manage',
    ];
  const managerWorker='synthetic-candidate-correction-owner';
  await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)
    values($1,$1,'Synthetic commercial change owner',$2,'Reviewer','Finance','US','director-commercial','Active',$3,$4)`,
  [managerWorker,`${managerWorker}@example.test`,f.organizationId,f.legalEntityId]);
  await pool.query('update users set employee_record_id=$2,employee_id=$2 where id=$1',[ids.manager.id,managerWorker]);
  Object.assign(ids.manager,{employeeRecordId:managerWorker,employeeId:managerWorker});
  await pool.query(`insert into role_permissions(role_name,permission_key,enabled)
    values('Admin','notifications.manage',true),('Admin','settings.manage',true)
    on conflict(role_name,permission_key) do update set enabled=true`);
  const correctionDeliveries=[];
  for (const k of keys)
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
  await pool.query(
    "insert into role_permissions(role_name,permission_key,enabled)values('Admin','commercial.cost_approvals.decide',true),('Employee','notifications.view',true),('Employee','employees.view',true)on conflict(role_name,permission_key)do update set enabled=true",
  );
  for (const k of [
    'commercial.contracts.view',
    'commercial.rate_candidates.view',
    'commercial.rate_approvals.decide',
    'approvals.view',
  ])
    await pool.query(
      "insert into role_permissions(role_name,permission_key,enabled)values('Employee',$1,true)on conflict(role_name,permission_key)do update set enabled=true",
      [k],
    );
  await pool.query(
    "insert into user_roles(user_id,role_id)select $1,id from roles where name='Admin' on conflict do nothing",
    [ids.denied.id],
  );
  const delegate = {
    id:randomUUID(), username:'synthetic-commercial-delegate', role:'Employee',
    employeeId:'synthetic-commercial-delegate-worker', employeeRecordId:'synthetic-commercial-delegate-worker',
  };
  await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)
    values($1,$1,'Synthetic commercial delegate','delegate@example.test','Reviewer','Finance','US','director-commercial','Active',$2,$3)`,
    [delegate.employeeRecordId,f.organizationId,f.legalEntityId]);
  await pool.query("insert into users(id,username,email,status,employee_record_id,employee_id) values($1,$2,$3,'Active',$4,$4)",
    [delegate.id,delegate.username,delegate.username+'@example.test',delegate.employeeRecordId]);
  await pool.query("insert into user_roles(user_id,role_id) select $1,id from roles where name in ('Employee','Admin')",[delegate.id]);
  await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,true)',
    [delegate.id,f.organizationId,f.legalEntityId]);
  await withCommercialApi(
    {
      databaseUrl,
      identities: ids,
      timeZone: 'Pacific/Kiritimati',
      onServerError: (s) => process.stderr.write(s),
    },
    async ({ tokenFor, baseUrl: apiUrl, request }) => {
      const ok = (r, status = 201) => {
          assert.equal(r.status, status, JSON.stringify(r.body));
          return r.body;
        },
        last = shift(fx.today, 90);
      const approvalRoot = '/api/v1/commercial-candidate-approvals';
      const overdueRequests = (candidateId, identity) => request(
        approvalRoot + '/requests?' + new URLSearchParams({candidateId, overdueOnly:'true'}), {identity});
      const stageDueAt = async (approvalId, sequence) => (await pool.query(`select created_at+interval '5 minutes' as due_at
        from commercial_candidate_approval_events where instance_id=$1 and transition_sequence=$2
          and event_key='approval.action_required'`, [approvalId, sequence])).rows[0].due_at.toISOString();
      const moveTestClock = async (table, trigger, update, parameters) => {
        const c = await pool.connect();
        try {
          await c.query('begin');
          await c.query(`alter table ${table} disable trigger ${trigger}`);
          await c.query(update, parameters);
          await c.query(`alter table ${table} enable trigger ${trigger}`);
          await c.query('commit');
        } catch (error) {
          await c.query('rollback');
          throw error;
        } finally {
          c.release();
        }
      };
      const elapseStage = (approvalId, minutes=6, sequence=0) => moveTestClock(
        'commercial_candidate_approval_events','immutable_commercial_candidate_approval_events',
        `update commercial_candidate_approval_events set created_at=statement_timestamp()-make_interval(mins=>$2)
         where instance_id=$1 and transition_sequence=$3 and event_key='approval.action_required'`, [approvalId,minutes,sequence]);
      const timingAttempts = async (instanceId) => (await pool.query(`select e.id,e.kind,a.attempt,a.failure,
        (select count(*)::int from commercial_stage_notice_receipts r where r.event_id=e.id and r.attempt=a.attempt) as receipts
        from commercial_stage_notice_events e join commercial_candidate_approval_events action on action.id=e.action_id
        join commercial_stage_notice_attempts a on a.event_id=e.id
        where action.instance_id=$1 order by e.kind,a.attempt`,[instanceId])).rows;
      const inboxRoute = '/api/v1/work-approvals/inbox';
      const correctionKey='approval.rejected_or_correction_required';
      async function captureCorrection(decision, recipients, redactedValue) {
        const {rows:events}=await pool.query(`select e.id,e.operation_id,t.operation_id as decision_operation_id
          from commercial_candidate_approval_events e join commercial_candidate_approval_transitions t
            on t.instance_id=e.instance_id and t.sequence=e.transition_sequence
          where t.id=$1 and e.event_key=$2`,[decision.id,correctionKey]);
        assert.equal(events.length,1);
        const [event]=events;
        assert.equal(event.operation_id,event.decision_operation_id);
        const {rows}=await pool.query(`select d.id,r.id as in_app_recipient_id,r.user_id,r.reasons,r.in_app,r.channel_decision,
          d.status,d.channel,d.recipient_reasons,d.operation_id from commercial_candidate_approval_recipients r
          join protected_approval_channel_deliveries d on d.in_app_recipient_id=r.id and d.event_id=r.event_id
          where r.event_id=$1 and d.source_kind='CommercialCandidate'`,[event.id]);
        assert.equal(rows.length,recipients.length);
        for (const [identity,reasons] of recipients) {
          const projection=rows.find(row=>row.user_id===identity.id);
          assert(projection);
          assert.deepEqual(projection.reasons,reasons);
          assert.deepEqual(projection.recipient_reasons,reasons);
          assert.deepEqual([projection.in_app,projection.channel_decision,projection.status,projection.channel,projection.operation_id],
            [true,'Required','Pending','Email',event.operation_id]);
          const inbox=ok(await request(inboxRoute,{identity}),200);
          const original=inbox.notifications.filter(row=>row.eventId===event.id);
          assert.equal(original.length,1);
          assert.equal(original[0].id,projection.in_app_recipient_id);
          assert.equal(original[0].operationId,event.operation_id);
          assert(!JSON.stringify(original[0]).includes(redactedValue));
          correctionDeliveries.push(projection.id);
        }
      }
      const grantRoute = '/api/v1/work-approvals/delegations';
      const grantDefinition = (kind,candidateId,role,startsIn) => ({
        delegateUserId:delegate.id,role,clockBasis:'UTC',cohort:'NewInstances',sourceKinds:[kind],
        commercialCandidateIds:[candidateId],startsAt:new Date(Date.now()+startsIn).toISOString(),
        endsAt:new Date(Date.now()+15*60_000).toISOString(),
      });
      const waitForGrant = async d => {
        const remaining = Date.parse(d.startsAt)-Date.now()+100;
        if (remaining>0) await delay(remaining);
      };
      const assertDecision = async (approval,identity,decision,reason) => {
        const lookup = ok(await request(approvalRoot+'/instances/'+approval.id,{identity}),200);
        return request(approvalRoot+'/instances/'+approval.id+'/decisions',{method:'POST',identity,body:{
          expectedOwnerKey:lookup.ownerKey,requestId:randomUUID(),expectedCandidateId:approval.candidateId,
          expectedSequence:lookup.approval.state.sequence,expectedOwnerEventId:approval.ownerEventId,
          expectedPolicyId:approval.policy.id,decision,reason,
        }});
      };
      const revokeGrant = async (grant,identity) => {
        const history = ok(await request(grantRoute,{identity}),200);
        const result=await request(grantRoute+'/'+grant.id+'/revoke',{method:'POST',identity,body:{
          expectedOwnerKey:history.ownerKey,requestId:randomUUID(),reason:'Synthetic commercial grant revoked',
        }});
        const revoked=ok(result).delegation;
        await assertCanonicalRevocationAudit(pool,{grant,result,actor:identity});
        return revoked;
      };
      const browserNotice = async (context, origin, receipt, title) => {
        const page = await context.newPage();
        await page.goto(origin + '/tests/fixtures/commercial-approval-inbox.html');
        const inbox = page.getByRole('region',{name:'Canonical work approval notifications'});
        await inbox.getByRole('button',{name:'Load my governed notifications'}).click();
        const card = inbox.getByRole('article',{name:'Governed notification '+receipt.id});
        await card.getByRole('heading',{name:title,exact:true}).waitFor();
        await card.getByRole('button',{name:'Mark governed notification read '+receipt.id}).click();
        await card.getByText(/Read \d{4}-/).waitFor();
        await page.close();
      };
      const contract = ok(
        await request('/contracts', {
          method: 'POST',
          body: {
            number: 'SYN-UI-RATE',
            clientId: f.clientId,
            name: 'Synthetic UI contract',
            model: 'time_and_materials',
            startsOn: fx.today,
            endsOn: last,
            effectiveFrom: fx.today,
            currency: 'USD',
            value: '1000.0000',
            billingTerms: 'Synthetic terms',
            documents: [],
            reason: 'Synthetic UI contract',
          },
        }),
      );
      const engagement = ok(
        await request('/engagements', {
          method: 'POST',
          body: {
            code: 'SYN-UI-ENG',
            name: 'Synthetic UI engagement',
            model: 'time_and_materials',
            ownerId: f.ownerId,
            startsOn: fx.today,
            endsOn: last,
            currency: 'USD',
            budget: '1000.0000',
            clientId: f.clientId,
            contractId: contract.id,
            contractVersionId: contract.versions[0].id,
            attributionId: null,
            reason: 'Synthetic UI engagement',
          },
        }),
      );
      const fixture = await startFixtureServer({
        root: fileURLToPath(new URL('../', import.meta.url)),
        fixtures: ['commercial-approval-inbox', 'rate-candidates'],
        apiUrl,
      });
      let browser;
      try {
        const origin = fixture.url;
        browser = await chromium.launch({ headless: true });
        const ctx = await browser.newContext({
          viewport: { width: 1800, height: 1400 },
          timezoneId: 'Pacific/Kiritimati',
        });
        await ctx.addInitScript(
          ({ user, scope, token }) => {
            sessionStorage.setItem('workos_session', JSON.stringify(user));
            sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
            sessionStorage.setItem('workos_api_token', token);
          },
          {
            user: {
              id: ids.manager.employeeRecordId,
              employeeId: ids.manager.employeeId,
              userName: ids.manager.username,
              name: 'Synthetic rate actor',
              role: 'Admin',
              permissionRole: 'Admin',
              permissions: [
                ...workPermissions,
                'commercial.contracts.view',
                'commercial.contracts.manage',
                'employees.manage',
                'notifications.view',
                ...keys,
              ],
            },
            scope: { organizationId: f.organizationId, legalEntityId: f.legalEntityId },
            token: tokenFor(ids.manager),
          },
        );
        const p = await ctx.newPage(),
          writes = [],
          errors = [],
          external = [];
        p.setDefaultTimeout(25000);
        p.on('pageerror', (e) => errors.push(e.stack ?? e.message));
        p.on('request', (q) => {
          if (/^https?:/.test(q.url()) && new URL(q.url()).origin !== origin) external.push(q.url());
          if (q.method() === 'POST' && new URL(q.url()).pathname === base + '/candidates')
            writes.push(q.postDataJSON());
        });
        const reply = (path, method = 'GET') =>
            p.waitForResponse((r) => new URL(r.url()).pathname === path && r.request().method() === method),
          body = async (w, status = 200) => {
            const r = await w;
            assert.equal(r.status(), status, await r.text());
            return r.json();
          };
        await p.goto(origin + '/tests/fixtures/rate-candidates.html');
        const billing = p.getByRole('region', { name: 'Billing rate candidates', exact: true });
        await billing.getByLabel('Candidate source', { exact: true }).selectOption('contract:' + contract.id);
        let w = reply(base + '/candidates');
        await billing.getByRole('button', { name: 'Load candidates', exact: true }).click();
        await body(w);
        const fill = async (area, value) => {
          await area.getByLabel('Effective from UTC', { exact: true }).fill(fx.today);
          await area.getByLabel('Effective to UTC', { exact: true }).fill(last);
          await area.getByLabel('Currency', { exact: true }).fill('USD');
          await area.getByLabel('Unit code', { exact: true }).fill('HOUR');
          await area.getByLabel('Exact rate amount', { exact: true }).fill(value);
          await area.getByLabel('Explicit priority', { exact: true }).fill('10');
          await area.getByLabel('Candidate reason', { exact: true }).fill('Synthetic unapproved candidate');
          await area.getByLabel('Confirm this unapproved candidate', { exact: true }).check();
        };
        await fill(billing, '12345678901234.1234');
        await p.route(
          '**/api/v1/rate-candidates/candidates',
          async (route) => {
            const accepted = await route.fetch();
            assert.equal(accepted.status(), 201, await accepted.text());
            await route.abort('failed');
          },
          { times: 1 },
        );
        await billing.getByRole('button', { name: 'Record candidate', exact: true }).click();
        await billing.getByText(/may still be in flight/).waitFor();
        const original = writes.at(-1);
        w = reply(base + '/receipts/' + original.requestId);
        await billing.getByRole('button', { name: 'Read original candidate receipt', exact: true }).click();
        const receipt = await body(w);
        assert.equal(receipt.candidate.amount, '12345678901234.1234');
        assert.equal(writes.length, 1);
        w = reply(base + '/candidates');
        await billing.getByRole('button', { name: 'Load candidates', exact: true }).click();
        await body(w);
        await billing.getByRole('button', { name: 'Change owner for version 1', exact: true }).click();
        const owner = billing.getByRole('region', { name: 'Candidate change owner', exact: true });
        w = reply(base + '/owners/' + receipt.candidate.id);
        await owner.getByRole('button', { name: 'Inspect change owner', exact: true }).click();
        await body(w);
        await owner.getByText('No owner has been assigned.').waitFor();
        await owner.getByRole('searchbox', { name: 'Find an eligible owner' }).fill(managerWorker);
        await owner.getByRole('radio', {
          name: 'Synthetic commercial change owner · ' + managerWorker + ' · Admin', exact: true,
        }).check();
        await owner.getByLabel('Owner change reason', { exact: true }).fill('Synthetic owner assignment');
        w = reply(base + '/owners', 'POST');
        await owner.getByRole('button', { name: 'Record change owner', exact: true }).click();
        const assigned = await body(w, 201);
        assert.equal(assigned.owner.ownerUserId, ids.manager.id);
        w = reply(base + '/owners/' + receipt.candidate.id);
        await owner.getByRole('button', { name: 'Inspect change owner', exact: true }).click();
        const ownerView = await body(w);
        assert.equal(ownerView.current.eligible, true);
        await owner.getByText(/Currently eligible/).waitFor();
        await owner.getByRole('button', { name: 'Close owner editor', exact: true }).click();
        await billing.getByRole('button', { name: 'Review approval for version 1', exact: true }).click();
        const review = billing.getByRole('region', { name: 'Commercial candidate approval', exact: true });
        let waitPolicy = reply('/api/v1/commercial-candidate-approvals/policies');
        await review.getByRole('button', { name: 'Load approval and owner', exact: true }).click();
        await body(waitPolicy);
        await review.getByLabel('Policy effective date UTC', { exact: true }).fill(fx.today);
        await review.getByLabel('Minutes allowed per stage (optional)').fill('1.5');
        assert(await review.getByRole('button', {name:'Record approval policy', exact:true}).isDisabled());
        await review.getByLabel('Minutes allowed per stage (optional)').fill('5');
        await review.getByLabel('Remind commercial approver before the deadline (minutes)').fill('2');
        await review.getByLabel('Escalation account ID (optional)').fill(ids.reader.id);
        await review.getByLabel('Overdue notification title').fill('Validation commerciale en retard');
        await review.getByLabel('Overdue notification body').fill('Étape {{stageNumber}} · {{sourceRef}}');
        await review.getByLabel('Template locale', { exact: true }).fill('fr');
        await review.getByLabel('Completion in-app preference', { exact: true }).selectOption('no');
        await review.getByLabel('Approver account 1', { exact: true }).fill(ids.denied.id);
        await review.getByLabel('Approver role 1', { exact: true }).fill('TeamLead');
        await review.getByRole('button', { name: 'Add approval stage', exact: true }).click();
        await review.getByLabel('Approver account 2', { exact: true }).fill(ids.reader.id);
        await review.getByLabel('Approver role 2', { exact: true }).fill('Employee');
        for (const key of [
          'approval.action_required',
          'approval.rejected_or_correction_required',
          'approval.completed',
        ]) {
          await review.getByLabel('Subject ' + key, { exact: true }).fill('Review {{stageNumber}}');
          await review.getByLabel('Body ' + key, { exact: true }).fill('Source {{sourceRef}}');
        }
        await review.getByLabel('Policy reason', { exact: true }).fill('Synthetic approval policy');
        await p.route('**/api/v1/commercial-candidate-approvals/policies', route => route.fulfill({
          status: 503, json: {error:{code:'POLICY_VALIDATION_UNAVAILABLE', message:'Private diagnostic'}},
        }), {times:1});
        await review.getByRole('button', {name:'Record approval policy', exact:true}).click();
        await review.getByRole('status').filter({hasText:'Ask an administrator to check the setup'}).waitFor();
        assert.equal(await review.getByText('Private diagnostic').count(), 0);
        assert.equal(await review.getByText('Read original approval receipt').count(), 0);
        assert.equal(await review.getByText('Record approval policy').count(), 0);
        await review.getByRole('button', {name:'Load approval and owner', exact:true}).click();
        assert.equal(await review.getByLabel('Policy reason', {exact:true}).inputValue(), 'Synthetic approval policy');
        waitPolicy = reply('/api/v1/commercial-candidate-approvals/policies', 'POST');
        await review.getByRole('button', { name: 'Record approval policy', exact: true }).click();
        const configured = await body(waitPolicy, 201);
        assert.equal(configured.policy.definition.stageDueMinutes, 5);
        assert.deepEqual((await pool.query(`select old_value,new_value from audit_logs
          where action='Configure Stage Notifications' and entity_id=$1`,[configured.policy.id])).rows,[{
          old_value:null,new_value:{reminderLeadMinutes:2,escalationUserId:ids.reader.id,overdueTemplateConfigured:true},
        }]);
        await assertCommercialPolicyPublication(pool, {
          entityType: 'CommercialCandidateApproval', policy: configured.policy, date: fx.today, actor: ids.manager,
          legacyAfter: { approvalEventId: configured.policy.id, instanceId: configured.policy.id, stageDueMinutes: 5 },
        });
        const schedulePolicies = async (saved) => {
          let latest = saved.policy;
          const {stageDueMinutes: originalDuration,reminderLeadMinutes:_lead,escalationUserId:_target,
            overdueTemplate:_template,...untimed} = saved.policy.definition;
          for (let day = 1; day <= 11; day++) {
            const previous = latest;
            latest = ok(
              await request('/api/v1/commercial-candidate-approvals/policies', {
                method: 'POST',
                identity: ids.manager,
                body: {
                  expectedOwnerKey: saved.ownerKey,
                  requestId: crypto.randomUUID(),
                  expectedLatestId: previous.id,
                  effectiveFrom: shift(fx.today, day),
                  definition: day === 11 ? untimed : {...untimed, stageDueMinutes:7},
                  reason: 'Synthetic scheduled candidate policy',
                },
              }),
            ).policy;
            if (day === 1 || day === 11) {
              await assertCommercialPolicyPublication(pool, {
                entityType: 'CommercialCandidateApproval', policy: latest, date: shift(fx.today, day), actor: ids.manager,
                prior: previous, priorDate: shift(fx.today, day - 1),
                changedRules: day === 1
                  ? ['stageDueMinutes', ...['reminderLeadMinutes', 'escalationUserId', 'overdueTemplate']
                      .filter(field => Object.hasOwn(saved.policy.definition, field))]
                  : ['stageDueMinutes'],
                legacyBefore: { approvalEventId: previous.id, stageDueMinutes: day === 1 ? originalDuration : 7 },
                legacyAfter: { approvalEventId: latest.id, instanceId: latest.id, stageDueMinutes: day === 1 ? 7 : null },
              });
            }
          }
        };
        const assertEffective = (page, id) => {
          assert.equal(page.effectivePolicy.id, id);
          assert.ok(page.truncated && !page.policies.some((p) => p.id === id));
        };
        await schedulePolicies(configured);
        await review
          .getByText('Operation recorded. Reload the current source before another action.')
          .waitFor();
        waitPolicy = reply('/api/v1/commercial-candidate-approvals/policies');
        await review.getByRole('button', { name: 'Load approval and owner', exact: true }).click();
        assertEffective(await body(waitPolicy), configured.policy.id);
        await review.getByLabel('Approval policy', { exact: true }).selectOption(configured.policy.id);
        const promptPath = approvalRoot + '/prompts';
        let promptRequest;
        await p.route('**' + promptPath, async route => {
          promptRequest = route.request().postDataJSON();
          const accepted = await route.fetch();
          assert.equal(accepted.status(), 201, await accepted.text());
          await route.abort('failed');
        }, {times: 1});
        const sendPrompt = review.getByRole('button', {name: 'Send pre-submission approval prompt'});
        await sendPrompt.click();
        await review.getByText(/may still be in flight/).waitFor();
        assert(promptRequest);
        const promptReceipt = reply(approvalRoot + '/receipts/prompt/' + promptRequest.requestId);
        await review.getByRole('button', {name: 'Read original approval receipt'}).click();
        const prompt = (await body(promptReceipt)).prompt;
        await review.getByText(/The original in-app prompt was confirmed/).waitFor();
        assert(await sendPrompt.isDisabled());
        const requesterInbox = ok(await request(inboxRoute), 200);
        const preSubmissionCard = requesterInbox.notifications.find(n => n.eventId === prompt.id);
        assert(preSubmissionCard);
        assert.equal(preSubmissionCard.eventKey, 'commercial.approval_required');
        assert.deepEqual(preSubmissionCard.reasons, ['commercial_change_owner', 'requester']);
        assert.equal(preSubmissionCard.locale, 'fr');
        const approverInbox = ok(await request(inboxRoute, {identity:ids.denied}), 200);
        assert(!approverInbox.notifications.some(n => n.eventId === prompt.id || n.candidateId === prompt.candidateId));
        const requesterPage = await ctx.newPage();
        await requesterPage.goto(origin + '/tests/fixtures/commercial-approval-inbox.html');
        const requesterRegion = requesterPage.getByRole('region',{name:'Canonical work approval notifications'});
        await requesterRegion.getByRole('button',{name:'Load my governed notifications'}).click();
        const promptCard = requesterRegion.getByRole('article',{name:'Governed notification '+preSubmissionCard.id});
        await promptCard.getByRole('heading', {name:'Approbation commerciale requise'}).waitFor();
        await promptCard.getByRole('button', {name:'Mark governed notification read ' + preSubmissionCard.id}).click();
        await promptCard.getByText(/Read \d{4}-/).waitFor();
        await requesterPage.close();
        await review
          .getByLabel('Approval request reason', { exact: true })
          .fill('Synthetic approval request');
        let sentRequest, submitted, acceptedResolve;
        const approvalAccepted = new Promise((resolve) => {
          acceptedResolve = resolve;
        });
        await p.route(
          '**/api/v1/commercial-candidate-approvals/requests',
          async (route) => {
            sentRequest = route.request().postDataJSON();
            const result = await route.fetch();
            assert.equal(result.status(), 201, await result.text());
            submitted = await result.json();
            acceptedResolve();
            await route.abort('failed');
          },
          { times: 1 },
        );
        await review.getByRole('button', { name: 'Request candidate approval', exact: true }).click();
        await approvalAccepted;
        await review.getByText(/may still be in flight/).waitFor();
        assert(sentRequest && submitted);
        assert.equal(submitted.approval.state.status, 'Pending');
        assert.deepEqual(submitted.approval.stageTiming, {dueAt:await stageDueAt(submitted.approval.id, 0),overdue:false});
        assert.deepEqual(ok(await overdueRequests(configured.policy.candidateId, ids.denied), 200).approvals, []);
        await elapseStage(submitted.approval.id,4);
        await Promise.all([processCommercialStageNotices(pool),processCommercialStageNotices(pool)]);
        const reminder = ok(await request(inboxRoute,{identity:ids.denied}),200).notifications.find(
          n=>n.instanceId===submitted.approval.id && n.reminder);
        assert.equal(reminder?.eventKey,'approval.action_required');
        assert.deepEqual((await timingAttempts(submitted.approval.id)).map(a=>[a.kind,a.attempt,a.failure,a.receipts]),
          [['Reminder',1,null,1]]);
        const escalationAccess = (enabled) => pool.query(`update role_permissions set enabled=$1
          where role_name='Employee' and permission_key='commercial.rate_candidates.view'`,[enabled]);
        await escalationAccess(false);
        await elapseStage(submitted.approval.id);
        await processCommercialStageNotices(pool);
        const unavailable = (await timingAttempts(submitted.approval.id)).find(a=>a.kind==='Overdue');
        assert.deepEqual([unavailable?.attempt,unavailable?.failure,unavailable?.receipts],[1,'RECIPIENT_UNAVAILABLE',0]);
        await assertTimedApprovalAudits(pool,f,submitted.approval.id,'CommercialCandidate',[
          ['Reminder',1,1,'REMINDER_WINDOW'],['Overdue',1,0,'RECIPIENT_UNAVAILABLE'],
        ]);
        let waitRequest = reply(
          '/api/v1/commercial-candidate-approvals/receipts/request/' + sentRequest.requestId,
        );
        await review.getByRole('button', { name: 'Read original approval receipt', exact: true }).click();
        const recovered = await body(waitRequest);
        assert.equal(recovered.approval.id, submitted.approval.id);
        assert.deepEqual(recovered.approval.stageTiming, {dueAt:await stageDueAt(submitted.approval.id, 0),overdue:true});
        await review.getByText('The original request was confirmed by read-only receipt. Reload.').waitFor();
        await review.getByRole('button', { name: 'Close commercial approval', exact: true }).click();
        const rc = await browser.newContext({
          viewport: { width: 1800, height: 1400 },
          timezoneId: 'Pacific/Kiritimati',
        });
        await rc.addInitScript(
          ({ user, scope, token }) => {
            sessionStorage.setItem('workos_session', JSON.stringify(user));
            sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
            sessionStorage.setItem('workos_api_token', token);
          },
          {
            user: {
              id: ids.denied.id,
              employeeId: ids.denied.id,
              userName: ids.denied.username,
              name: 'Synthetic approver',
              role: 'TeamLead',
              permissionRole: 'TeamLead',
              permissions: [
                ...workPermissions,
                'commercial.contracts.view',
                'commercial.rate_candidates.view',
                'commercial.rate_approvals.decide',
                'notifications.view',
                'approvals.view',
                'employees.view',
              ],
            },
            scope: { organizationId: f.organizationId, legalEntityId: f.legalEntityId },
            token: tokenFor(ids.denied),
          },
        );
        const rp = await rc.newPage();
        await browserNotice(rc,origin,reminder,'Reminder - Review 1');
        await escalationAccess(true);
        await processCommercialStageNotices(pool);
        assert.equal((await timingAttempts(submitted.approval.id)).filter(a=>a.kind==='Overdue').length,1);
        const instancePath = approvalRoot+'/instances/'+submitted.approval.id;
        const escalationOnly = ok(await request(instancePath,{identity:ids.reader}),200);
        const deniedDecision = await request(instancePath+'/decisions',{identity:ids.reader,method:'POST',body:{
          expectedOwnerKey:escalationOnly.ownerKey,requestId:crypto.randomUUID(),
          expectedCandidateId:configured.policy.candidateId,expectedOwnerEventId:submitted.approval.ownerEventId,
          expectedPolicyId:configured.policy.id,expectedSequence:0,decision:'Approved',reason:'Synthetic scope refusal',
        }});
        assert.equal(deniedDecision.status,409,JSON.stringify(deniedDecision.body));
        assert.equal(deniedDecision.body.error.code,'COMMERCIAL_APPROVAL_CONFLICT');
        assert.equal(ok(await request(instancePath,{identity:ids.denied}),200).approval.state.sequence,0);
        rp.setDefaultTimeout(25000);
        await rp.goto(origin + '/tests/fixtures/rate-candidates.html');
        const rb = rp.getByRole('region', { name: 'Billing rate candidates', exact: true });
        await rb.getByLabel('Candidate source', { exact: true }).selectOption('contract:' + contract.id);
        let rw = rp.waitForResponse((r) => new URL(r.url()).pathname === base + '/candidates');
        await rb.getByRole('button', { name: 'Load candidates', exact: true }).click();
        assert.equal((await rw).status(), 200);
        await rb.getByRole('button', { name: 'Review approval for version 1', exact: true }).click();
        const rview = rb.getByRole('region', { name: 'Commercial candidate approval', exact: true });
        rw = rp.waitForResponse(
          (r) =>
            new URL(r.url()).pathname === '/api/v1/commercial-candidate-approvals/requests' &&
            r.request().method() === 'GET',
        );
        await rview.getByRole('button', { name: 'Load overdue approvals', exact: true }).click();
        const overdue = await rw;
        assert.equal(overdue.status(), 200);
        assert.equal(new URL(overdue.url()).searchParams.get('overdueOnly'), 'true');
        assert.deepEqual((await overdue.json()).approvals.map((x) => x.id), [submitted.approval.id]);
        await rview.getByLabel('Approval request', { exact: true }).selectOption(submitted.approval.id);
        await rview.getByText(/Stage due.*UTC.*Overdue/).waitFor();
        assert.equal(await rview.locator('time').getAttribute('datetime'), recovered.approval.stageTiming.dueAt);
        await rview.getByLabel('Commercial decision', { exact: true }).selectOption('Approved');
        await rview
          .getByLabel('Commercial decision reason', { exact: true })
          .fill('Synthetic stage decision');
        rw = rp.waitForResponse(
          (r) =>
            new URL(r.url()).pathname ===
              '/api/v1/commercial-candidate-approvals/instances/' + submitted.approval.id + '/decisions' &&
            r.request().method() === 'POST',
        );
        await rview.getByRole('button', { name: 'Record commercial decision', exact: true }).click();
        const decided = await rw;
        assert.equal(decided.status(), 201, await decided.text());
        const advanced = (await decided.json()).approval;
        assert.deepEqual(advanced.state, {
          status: 'Pending',
          sequence: 1,
          currentStage: 1,
        });
        assert.deepEqual(advanced.stageTiming, {dueAt:await stageDueAt(advanced.id, 1),overdue:false});
        assert.deepEqual(ok(await overdueRequests(configured.policy.candidateId, ids.denied), 200).approvals, []);
        await moveTestClock('commercial_stage_notice_attempts','guard_commercial_stage_notice_attempt',
          `update commercial_stage_notice_attempts set created_at=statement_timestamp()-interval '2 minutes'
           where event_id=$1 and attempt=1`,[unavailable.id]);
        await Promise.all([processCommercialStageNotices(pool),processCommercialStageNotices(pool)]);
        assert.deepEqual((await timingAttempts(submitted.approval.id)).filter(a=>a.kind==='Overdue')
          .map(a=>[a.attempt,a.failure,a.receipts]),[[1,'RECIPIENT_UNAVAILABLE',0],[2,null,2]]);
        const escalationInbox = ok(await request(inboxRoute,{identity:ids.reader}),200);
        const escalated = escalationInbox.notifications.find(n=>n.instanceId===submitted.approval.id && n.operationId==='deadline');
        assert.deepEqual(escalated?.reasons,['escalation_target']);
        assert.equal(escalated?.locale,'fr');
        const reviewerInbox = ok(await request(inboxRoute,{identity:ids.denied}),200);
        const reviewerOverdue = reviewerInbox.notifications.find(n=>n.instanceId===submitted.approval.id && n.operationId==='deadline');
        assert.equal(reviewerOverdue.readAt,null);
        assert.equal((await request(inboxRoute+'/'+reviewerOverdue.id+'/read',{identity:ids.reader,method:'POST',
          body:{expectedOwnerKey:escalationInbox.ownerKey}})).status,404);
        await rc.close();
        const fc = await browser.newContext({
          viewport: { width: 1800, height: 1400 },
          timezoneId: 'Pacific/Kiritimati',
        });
        await fc.addInitScript(
          ({ user, scope, token }) => {
            sessionStorage.setItem('workos_session', JSON.stringify(user));
            sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
            sessionStorage.setItem('workos_api_token', token);
          },
          {
            user: {
              id: ids.reader.employeeRecordId,
              employeeId: ids.reader.employeeId,
              userName: ids.reader.username,
              name: 'Synthetic final approver',
              role: 'Employee',
              permissionRole: 'Employee',
              permissions: [
                ...workPermissions,
                'commercial.contracts.view',
                'commercial.rate_candidates.view',
                'commercial.rate_approvals.decide',
                'notifications.view',
                'approvals.view',
                'employees.view',
              ],
            },
            scope: { organizationId: f.organizationId, legalEntityId: f.legalEntityId },
            token: tokenFor(ids.reader),
          },
        );
        const fp = await fc.newPage();
        await browserNotice(fc,origin,escalated,'Validation commerciale en retard');
        fp.setDefaultTimeout(25000);
        await fp.goto(origin + '/tests/fixtures/rate-candidates.html');
        const fb = fp.getByRole('region', { name: 'Billing rate candidates', exact: true });
        await fb.getByLabel('Candidate source', { exact: true }).selectOption('contract:' + contract.id);
        let fw = fp.waitForResponse((r) => new URL(r.url()).pathname === base + '/candidates');
        await fb.getByRole('button', { name: 'Load candidates', exact: true }).click();
        const finalLoaded = await fw;
        assert.equal(finalLoaded.status(), 200);
        const finalLoadedBody = await finalLoaded.json();
        assert.equal(finalLoadedBody.candidates.length, 1);
        await fb.getByRole('button', { name: 'Review approval for version 1', exact: true }).click();
        const fview = fb.getByRole('region', { name: 'Commercial candidate approval', exact: true });
        fw = fp.waitForResponse(
          (r) =>
            new URL(r.url()).pathname === '/api/v1/commercial-candidate-approvals/requests' &&
            r.request().method() === 'GET',
        );
        await fview.getByRole('button', { name: 'Load approval and owner', exact: true }).click();
        assert.equal((await fw).status(), 200);
        await fview.getByLabel('Approval request', { exact: true }).selectOption(submitted.approval.id);
        await fview.getByLabel('Commercial decision', { exact: true }).selectOption('Approved');
        await fview
          .getByLabel('Commercial decision reason', { exact: true })
          .fill('Synthetic final decision');
        fw = fp.waitForResponse(
          (r) =>
            new URL(r.url()).pathname ===
              '/api/v1/commercial-candidate-approvals/instances/' + submitted.approval.id + '/decisions' &&
            r.request().method() === 'POST',
        );
        await fview.getByRole('button', { name: 'Record commercial decision', exact: true }).click();
        const finalDecision = await fw;
        assert.equal(finalDecision.status(), 201, await finalDecision.text());
        const finished = (await finalDecision.json()).approval;
        assert.equal(finished.state.status, 'Approved');
        assert.equal(finished.stageTiming, undefined);
        const unboundBilling = ok(await request(approvalRoot+'/requests',{method:'POST',body:{
          ...sentRequest,requestId:randomUUID(),reason:'Synthetic billing review before the grant',
        }})).approval;
        const billingGrantInput = grantDefinition('CommercialBilling',configured.policy.candidateId,'Employee',1600);
        const billingGrantOwner = ok(await request(grantRoute,{identity:ids.reader}),200).ownerKey;
        const adoptBilling = definition => request(grantRoute,{method:'POST',identity:ids.reader,body:{
          expectedOwnerKey:billingGrantOwner,requestId:randomUUID(),definition,reason:'Synthetic billing delegation',
        }});
        assert.equal((await adoptBilling({...billingGrantInput,sourceKinds:['CommercialCost']})).status,422);
        const billingGrant = ok(await adoptBilling(billingGrantInput)).delegation;
        assert.equal((await adoptBilling(billingGrantInput)).status,409);
        await waitForGrant(billingGrantInput);
        const oldAdvanced = ok(await assertDecision(unboundBilling,ids.denied,'Approved','Synthetic older review advances')).approval;
        assert.equal(oldAdvanced.delegations,undefined);
        assert.equal((await assertDecision(oldAdvanced,delegate,'Rejected','Synthetic pre-grant review denied')).status,409);
        ok(await request(approvalRoot+'/instances/'+unboundBilling.id+'/cancellations',{method:'POST',body:{
          expectedOwnerKey:sentRequest.expectedOwnerKey,requestId:randomUUID(),expectedSequence:1,
          reason:'Synthetic earlier review cancelled for a fresh request',
        }}));
        const delegatedBilling = ok(await request(approvalRoot+'/requests',{method:'POST',body:{
          ...sentRequest,requestId:randomUUID(),reason:'Synthetic prospective billing review',
        }})).approval;
        assert.equal(delegatedBilling.delegations[0].eligible,false);
        assert.equal((await assertDecision(delegatedBilling,delegate,'Rejected','Synthetic wrong-stage decision')).status,409);
        const advancedDelegation = ok(await assertDecision(delegatedBilling,ids.denied,'Approved','Synthetic named first stage')).approval;
        const billingPin = advancedDelegation.delegations[0];
        assert.equal(billingPin.delegationId,billingGrant.id);
        assert.equal(billingPin.eligible,true);
        const billingInbox = ok(await request(inboxRoute,{identity:delegate}),200);
        assert(billingInbox.notifications.some(n=>n.instanceId===delegatedBilling.id && n.transitionSequence===1 && !n.reminder));
        await elapseStage(delegatedBilling.id,4,1);
        await processCommercialStageNotices(pool);
        assert.deepEqual((await timingAttempts(delegatedBilling.id)).map(a=>[a.kind,a.attempt,a.failure,a.receipts]),
          [['Reminder',1,null,2]]);
        assert(ok(await request(inboxRoute,{identity:delegate}),200).notifications
          .some(n=>n.instanceId===delegatedBilling.id && n.transitionSequence===1 && n.reminder));
        await seedRequiredApprovalStageChannels(pool,ids.manager.id);
        await elapseStage(delegatedBilling.id,6,1);
        await processCommercialStageNotices(pool);
        const delegatedDeadline = ok(await request(inboxRoute,{identity:delegate}),200).notifications
          .find(n=>n.instanceId===delegatedBilling.id && n.operationId==='deadline');
        assert.deepEqual(delegatedDeadline?.reasons,['current_stage_approver']);
        await assertApprovalStageIntent(pool,delegatedDeadline,delegate.id,'CommercialCandidate');
        ok(await request('/api/organization-setup/module-releases/notifications',{method:'PUT',body:{
          enabled:true,expectedRevision:0,evidence:'Synthetic commercial candidate correction rehearsal',
        }}));
        ok(await request('/api/notifications/protected-approval-channels/Email',{method:'PUT',body:{
          expectedOrganizationId:f.organizationId,expectedLegalEntityId:f.legalEntityId,expectedRevision:0,
          mode:'Required',locale:'en-US',subject:'Synthetic candidate correction notice',
          body:'Open the signed-in workspace to review your notice.',reason:'Synthetic candidate correction rehearsal',
        }}));
        const delegatedBillingReceipt = ok(await assertDecision(delegatedBilling,delegate,'Rejected','Synthetic delegated billing decision')).approval;
        assert.equal(delegatedBillingReceipt.transitions[1].actorId,delegate.id);
        assert.equal(delegatedBillingReceipt.transitions[1].delegationBindingId,billingPin.id);
        await captureCorrection(delegatedBillingReceipt.transitions[1],[[ids.manager,['commercial_change_owner','requester']]],
          '12345678901234.1234');
        assert((await revokeGrant(billingGrant,ids.reader)).revokedAt);
        assert.equal(ok(await request(approvalRoot+'/instances/'+delegatedBilling.id,{identity:delegate}),200)
          .approval.transitions[1].delegationBindingId,billingPin.id);
        await fc.close();

        const originalReview = ok(await request(approvalRoot+'/requests',{method:'POST',body:{
          ...sentRequest,requestId:randomUUID(),reason:'Synthetic pending review before reviewer scope loss',
        }})).approval;
        const retainedFirstStage = ok(await assertDecision(originalReview,ids.denied,'Approved','Synthetic first stage retained')).approval;
        const originalPath = approvalRoot+'/instances/'+originalReview.id;
        const setReviewerScope = active => pool.query(
          'update user_organization_scopes set active=$4 where user_id=$1 and organization_id=$2 and legal_entity_id=$3',
          [ids.reader.id,f.organizationId,f.legalEntityId,active]);
        await setReviewerScope(false);
        try {
          const lookup = ok(await request(originalPath+'?includeStageAvailability=true'),200);
          assert.equal(lookup.approval.current,true);
          assert.equal(lookup.approval.stageReviewerUnavailable,true);
          assert.equal(ok(await request(originalPath),200).approval.stageReviewerUnavailable,undefined);
          const bulkInspection = ok(await request(originalPath+'/review-source?kind=billing&includeStageAvailability=true',
            {identity:ids.denied}),200);
          assert.equal(bulkInspection.approval.stageReviewerUnavailable,true);
          const decideBlocked = await request(originalPath+'/decisions',{method:'POST',identity:ids.reader,body:{
            expectedOwnerKey:lookup.ownerKey,requestId:randomUUID(),expectedCandidateId:originalReview.candidateId,
            expectedOwnerEventId:originalReview.ownerEventId,expectedPolicyId:configured.policy.id,
            expectedSequence:1,decision:'Approved',reason:'Synthetic former reviewer decision',
          }});
          assert.equal(decideBlocked.status,403);
          const cancellationPath = originalPath+'/cancellations';
          const cancelReason = 'Synthetic scoped reviewer recovery';
          const cancelBody = {
            expectedOwnerKey:lookup.ownerKey,requestId:randomUUID(),expectedSequence:1,reason:cancelReason,
          };
          const reviewerContext = ok(await request(originalPath,{identity:ids.denied}),200);
          assert.equal((await request(cancellationPath,{method:'POST',identity:ids.denied,body:{
            ...cancelBody,expectedOwnerKey:reviewerContext.ownerKey,
          }})).status,403);
          assert.deepEqual(await cancellationAuditRows(pool,originalReview.id),[]);
          assert.deepEqual(ok(await request(originalPath),200).approval.transitions,retainedFirstStage.transitions);

          const loadReviews = async () => {
            const pendingLoad = reply(approvalRoot+'/requests');
            await review.getByRole('button',{name:'Load approval and owner',exact:true}).click();
            return body(pendingLoad);
          };
          await billing.getByRole('button',{name:'Review approval for version 1',exact:true}).click();
          await loadReviews();
          await review.getByLabel('Approval request',{exact:true}).selectOption(originalReview.id);
          await review.getByText(/The named reviewer has lost decision authority/).waitFor();
          await review.getByLabel('Commercial cancellation reason',{exact:true}).fill(cancelReason);
          let cancelled, cancellationOperation;
          await p.route('**'+cancellationPath,async route=>{
            const response=await route.fetch();
            assert.equal(response.status(),201,await response.text());
            ({approval:cancelled}=await response.json());
            cancellationOperation=response.headers()['x-operation-id'];
            await route.abort('failed');
          },{times:1});
          await review.getByRole('button',{name:'Cancel commercial review',exact:true}).click();
          await review.getByText(/Original cancellation request .* may still be in flight/).waitFor();
          await review.getByText(/The operation could not be confirmed/).waitFor();
          assert(cancelled?.cancellation);
          const receiptWait=reply(approvalRoot+'/receipts/cancellation/'+cancelled.cancellation.requestId);
          await review.getByRole('button',{name:'Read original approval receipt',exact:true}).click();
          const recoveredCancellation=(await body(receiptWait)).approval;
          assert.deepEqual(recoveredCancellation.cancellation,cancelled.cancellation);
          assert.deepEqual(recoveredCancellation.transitions,retainedFirstStage.transitions);
          assert.equal(recoveredCancellation.state.status,'Cancelled');
          const [audit]=await cancellationAuditRows(pool,originalReview.id);
          assert.deepEqual([audit.operation_id,audit.user_id,audit.active_role,audit.legal_entity_id,audit.old_value,audit.new_value],
            [cancellationOperation,ids.manager.id,'Admin',f.legalEntityId,
              {instanceId:originalReview.id,status:'Pending'},
              {instanceId:originalReview.id,cancellationId:cancelled.cancellation.id,status:'Cancelled'}]);

          const policies = ok(await request(approvalRoot+'/policies?'+new URLSearchParams({
            candidateId:originalReview.candidateId,includeEffective:'true',
          })),200);
          const replacementPolicy = ok(await request(approvalRoot+'/policies',{method:'POST',body:{
            expectedOwnerKey:policies.ownerKey,requestId:randomUUID(),expectedLatestId:policies.policies[0].id,
            effectiveFrom:fx.today,definition:{...configured.policy.definition,
              stages:[configured.policy.definition.stages[0],{userId:delegate.id,role:'Employee'}],
              escalationUserId:delegate.id},
            reason:'Synthetic replacement reviewer policy',
          }})).policy;
          await review.getByText('The original request was confirmed by read-only receipt. Reload.',{exact:true}).waitFor();
          await loadReviews();
          await review.getByLabel('Approval request',{exact:true}).selectOption(originalReview.id);
          await review.getByText(/Cancellation recorded by .* Synthetic scoped reviewer recovery/).waitFor();
          await review.getByLabel('Approval policy',{exact:true}).selectOption(replacementPolicy.id);
          await review.getByLabel('Approval request reason',{exact:true}).fill('Synthetic review under the replacement policy');
          const submittedWait=reply(approvalRoot+'/requests','POST');
          await review.getByRole('button',{name:'Request candidate approval',exact:true}).click();
          const fresh=(await body(submittedWait,201)).approval;
          assert.equal(fresh.policy.id,replacementPolicy.id);
          assert.notEqual(fresh.id,originalReview.id);
          assert.equal(fresh.state.sequence,0);
          const freshAdvanced=ok(await assertDecision(fresh,ids.denied,'Approved','Synthetic replacement first stage')).approval;
          assert.equal(ok(await request(approvalRoot+'/instances/'+fresh.id+'?includeStageAvailability=true'),200)
            .approval.stageReviewerUnavailable,undefined);
          const freshFinal=ok(await assertDecision(freshAdvanced,delegate,'Approved','Synthetic replacement reviewer decision')).approval;
          assert.equal(freshFinal.state.status,'Approved');
          assert.equal(freshFinal.transitions[1].actorId,delegate.id);
          assert.equal((await assertDecision(cancelled,delegate,'Approved','Synthetic cancelled review finality')).status,409);
          assert.deepEqual(ok(await request(originalPath),200).approval,recoveredCancellation);
        } finally {
          await setReviewerScope(true);
        }
        await review.getByRole('button',{name:'Close commercial approval',exact:true}).click();

        await billing.getByLabel('Engagement for preview', { exact: true }).selectOption(engagement.id);
        await billing.getByLabel('Preview as-of UTC', { exact: true }).fill(fx.today);
        w = reply(base + '/preview');
        await billing.getByRole('button', { name: 'Preview resolution', exact: true }).click();
        assert.equal((await body(w)).result, 'candidate');
        await billing.getByText(/Preview: candidate.*12345678901234.1234/).waitFor();
        await p.getByRole('link', { name: 'Directory', exact: true }).click();
        await p.getByLabel('Directory search', { exact: true }).fill('SYNTHETIC-COMMERCIAL-LOCAL');
        w = reply('/api/v1/workforce-directory');
        await p.getByRole('button', { name: 'Load scoped directory', exact: true }).click();
        await body(w);
        w = reply('/api/v1/workforce-directory');
        await p
          .getByRole('button', { name: 'Open reporting context SYNTHETIC-COMMERCIAL-LOCAL', exact: true })
          .click();
        await body(w);
        await p.getByRole('button', { name: 'Inspect selected worker cost candidates', exact: true }).click();
        const cost = p.getByRole('region', { name: 'Worker cost candidates', exact: true });
        w = reply(base + '/candidates');
        await cost.getByRole('button', { name: 'Load candidates', exact: true }).click();
        await body(w);
        await fill(cost, '73.0123');
        w = reply(base + '/candidates', 'POST');
        await cost.getByRole('button', { name: 'Record candidate', exact: true }).click();
        const costReceipt = await body(w, 201);
        assert.equal(costReceipt.candidate.amount, '73.0123');
        w = reply(base + '/candidates');
        await cost.getByRole('button', { name: 'Load candidates', exact: true }).click();
        await body(w);
        await cost.getByRole('button', { name: 'Change owner for version 1', exact: true }).click();
        const costOwner = cost.getByRole('region', { name: 'Candidate change owner', exact: true });
        w = reply(base + '/owners/' + costReceipt.candidate.id);
        await costOwner.getByRole('button', { name: 'Inspect change owner', exact: true }).click();
        await body(w);
        await costOwner.getByRole('searchbox', { name: 'Find an eligible owner' }).fill(managerWorker);
        await costOwner.getByRole('radio', {
          name: 'Synthetic commercial change owner · ' + managerWorker + ' · Admin', exact: true,
        }).check();
        await costOwner
          .getByLabel('Owner change reason', { exact: true })
          .fill('Synthetic confidential owner');
        w = reply(base + '/owners', 'POST');
        await costOwner.getByRole('button', { name: 'Record change owner', exact: true }).click();
        const costAssigned = await body(w, 201);
        assert.equal(costAssigned.owner.candidateId, costReceipt.candidate.id);
        await costOwner.getByRole('button', { name: 'Close owner editor', exact: true }).click();
        await cost.getByRole('button', { name: 'Review approval for version 1', exact: true }).click();
        const ca = cost.getByRole('region', { name: 'Commercial candidate approval', exact: true });
        let cp = reply('/api/v1/commercial-candidate-approvals/policies');
        await ca.getByRole('button', { name: 'Load approval and owner', exact: true }).click();
        await body(cp);
        await ca.getByLabel('Policy effective date UTC', { exact: true }).fill(fx.today);
        await ca.getByLabel('Minutes allowed per stage (optional)').fill('5');
        await ca.getByLabel('Remind commercial approver before the deadline (minutes)').fill('2');
        await ca.getByLabel('Escalation account ID (optional)').fill(ids.denied.id);
        await ca.getByLabel('Template locale', { exact: true }).fill('en-US');
        await ca.getByLabel('Completion in-app preference', { exact: true }).selectOption('no');
        await ca.getByLabel('Approver account 1', { exact: true }).fill(ids.denied.id);
        await ca.getByLabel('Approver role 1', { exact: true }).fill('Admin');
        for (const key of [
          'approval.action_required',
          'approval.rejected_or_correction_required',
          'approval.completed',
        ]) {
          await ca.getByLabel('Subject ' + key, { exact: true }).fill('Review {{stageNumber}}');
          await ca.getByLabel('Body ' + key, { exact: true }).fill('Source {{sourceRef}}');
        }
        await ca.getByLabel('Policy reason', { exact: true }).fill('Synthetic cost policy');
        cp = reply('/api/v1/commercial-candidate-approvals/policies', 'POST');
        await ca.getByRole('button', { name: 'Record approval policy', exact: true }).click();
        const costPolicy = await body(cp, 201);
        await schedulePolicies(costPolicy);
        const readPolicy = (candidateId, identity) =>
          request(
            '/api/v1/commercial-candidate-approvals/policies?' +
              new URLSearchParams({ candidateId, includeEffective: 'true' }),
            { identity },
          );
        assert.equal((await readPolicy(configured.policy.candidateId, ids.denied)).status, 200);
        assert.equal((await readPolicy(costPolicy.policy.candidateId, ids.denied)).status, 403);
        await ca.getByText('Operation recorded. Reload the current source before another action.').waitFor();
        cp = reply('/api/v1/commercial-candidate-approvals/policies');
        await ca.getByRole('button', { name: 'Load approval and owner', exact: true }).click();
        assertEffective(await body(cp), costPolicy.policy.id);
        await ca.getByLabel('Approval policy', { exact: true }).selectOption(costPolicy.policy.id);
        await ca.getByLabel('Approval request reason', { exact: true }).fill('Synthetic cost request');
        cp = reply('/api/v1/commercial-candidate-approvals/requests', 'POST');
        await ca.getByRole('button', { name: 'Request candidate approval', exact: true }).click();
        const costRequest = await body(cp, 201);
        assert.deepEqual(await timingAttempts(costRequest.approval.id),[]);
        assert.equal((await overdueRequests(costPolicy.policy.candidateId, ids.denied)).status, 403);
        await ca.getByRole('button', { name: 'Close commercial approval', exact: true }).click();
        const crc = await browser.newContext({
          viewport: { width: 1800, height: 1400 },
          timezoneId: 'Pacific/Kiritimati',
        });
        const costIdentity = { ...ids.denied, role: 'Admin' };
        await crc.addInitScript(
          ({ user, scope, token }) => {
            sessionStorage.setItem('workos_session', JSON.stringify(user));
            sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
            sessionStorage.setItem('workos_api_token', token);
          },
          {
            user: {
              id: costIdentity.id,
              employeeId: costIdentity.id,
              userName: costIdentity.username,
              name: 'Synthetic cost reviewer',
              role: 'Admin',
              permissionRole: 'Admin',
              permissions: [
                ...workPermissions,
                'commercial.contracts.view',
                ...keys,
                'commercial.cost_approvals.decide',
                'notifications.view',
                'approvals.view',
                'employees.view',
              ],
            },
            scope: { organizationId: f.organizationId, legalEntityId: f.legalEntityId },
            token: tokenFor(costIdentity),
          },
        );
        const crp = await crc.newPage();
        crp.setDefaultTimeout(25000);
        await crp.goto(origin + '/tests/fixtures/rate-candidates.html');
        await crp.getByRole('link', { name: 'Directory', exact: true }).click();
        await crp.getByLabel('Directory search', { exact: true }).fill('SYNTHETIC-COMMERCIAL-LOCAL');
        let crw = crp.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/workforce-directory');
        await crp.getByRole('button', { name: 'Load scoped directory', exact: true }).click();
        assert.equal((await crw).status(), 200);
        crw = crp.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/workforce-directory');
        await crp
          .getByRole('button', { name: 'Open reporting context SYNTHETIC-COMMERCIAL-LOCAL', exact: true })
          .click();
        assert.equal((await crw).status(), 200);
        await crp
          .getByRole('button', { name: 'Inspect selected worker cost candidates', exact: true })
          .click();
        const crCost = crp.getByRole('region', { name: 'Worker cost candidates', exact: true });
        crw = crp.waitForResponse((r) => new URL(r.url()).pathname === base + '/candidates');
        await crCost.getByRole('button', { name: 'Load candidates', exact: true }).click();
        assert.equal((await crw).status(), 200);
        await crCost.getByRole('button', { name: 'Review approval for version 1', exact: true }).click();
        const crApproval = crCost.getByRole('region', { name: 'Commercial candidate approval', exact: true });
        crw = crp.waitForResponse(
          (r) =>
            new URL(r.url()).pathname === '/api/v1/commercial-candidate-approvals/requests' &&
            r.request().method() === 'GET',
        );
        await crApproval.getByRole('button', { name: 'Load approval and owner', exact: true }).click();
        const costReviews = await crw;
        assert.equal(costReviews.status(), 200);
        assert.deepEqual((await costReviews.json()).approvals.map((x) => x.id), [costRequest.approval.id]);
        await crApproval
          .getByLabel('Approval request', { exact: true })
          .selectOption(costRequest.approval.id);
        await crApproval.getByText(/Stage due.*UTC/).waitFor();
        await crApproval.getByLabel('Commercial decision', { exact: true }).selectOption('Rejected');
        await crApproval
          .getByLabel('Commercial decision reason', { exact: true })
          .fill('Synthetic private cost review');
        crw = crp.waitForResponse(
          (r) =>
            new URL(r.url()).pathname ===
              '/api/v1/commercial-candidate-approvals/instances/' + costRequest.approval.id + '/decisions' &&
            r.request().method() === 'POST',
        );
        await crApproval.getByRole('button', { name: 'Record commercial decision', exact: true }).click();
        const costDecided = await crw;
        assert.equal(costDecided.status(), 201, await costDecided.text());
        const rejected = (await costDecided.json()).approval;
        assert.equal(rejected.state.status, 'Rejected');
        assert.equal(rejected.stageTiming, undefined);
        assert.deepEqual(ok(await overdueRequests(costPolicy.policy.candidateId, costIdentity), 200).approvals, []);
        await elapseStage(costRequest.approval.id);
        await processCommercialStageNotices(pool);
        const costEscalation = ok(await request(inboxRoute,{identity:costIdentity}),200).notifications.find(
          n=>n.instanceId===costRequest.approval.id && n.operationId==='deadline');
        assert.deepEqual(costEscalation?.reasons,['current_stage_approver','escalation_target']);
        assert(!JSON.stringify(costEscalation).includes('73.0123'));
        const outOfRole = ok(await request(inboxRoute,{identity:ids.denied}),200);
        assert(!outOfRole.notifications.some(n=>n.id===costEscalation.id));
        assert.equal((await request(inboxRoute+'/'+costEscalation.id+'/read',{identity:ids.denied,method:'POST',
          body:{expectedOwnerKey:outOfRole.ownerKey}})).status,404);
        await crApproval.getByText('Operation recorded. Reload the current source before another action.').waitFor();
        await crApproval.getByRole('button',{name:'Load approval and owner'}).click();
        await crApproval.getByLabel('Approval request',{exact:true}).selectOption(costRequest.approval.id);
        await crApproval.getByRole('region',{name:'Commercial stage delivery history'}).getByText(/Overdue · Delivered · Attempts 1/).waitFor();
        const gp = await crc.newPage();
        await gp.goto(origin + '/tests/fixtures/commercial-approval-inbox.html');
        const grantForm = gp.getByRole('region',{name:'Prospective canonical delegation'});
        const choices = gp.waitForResponse(r=>new URL(r.url()).pathname===grantRoute+'/choices');
        await grantForm.getByRole('button',{name:'Load canonical delegation configuration'}).click();
        assert.equal((await body(choices)).commercialDelegation,true);
        const costGrantInput = grantDefinition('CommercialCost',costPolicy.policy.candidateId,'Admin',6500);
        await grantForm.getByLabel('Existing delegate account').selectOption(delegate.id);
        await grantForm.getByLabel('Delegated held role').selectOption('Admin');
        await grantForm.getByLabel('Delegation source kinds').selectOption('CommercialCost');
        await grantForm.getByLabel('Commercial candidate IDs').fill(costPolicy.policy.candidateId);
        await grantForm.getByLabel('Delegation clock').selectOption('UTC');
        await grantForm.getByLabel('Delegation cohort').selectOption('NewInstances');
        await grantForm.getByLabel('Delegation starts UTC').fill(costGrantInput.startsAt);
        await grantForm.getByLabel('Delegation ends UTC').fill(costGrantInput.endsAt);
        await grantForm.getByLabel('Delegation adoption reason').fill('Synthetic confidential candidate delegation');
        const adoption = gp.waitForResponse(r=>new URL(r.url()).pathname===grantRoute && r.request().method()==='POST');
        await grantForm.getByRole('button',{name:'Review delegation'}).click();
        const reviewScope = grantForm.getByRole('dialog',{name:'Review delegation'});
        await reviewScope.getByText(costPolicy.policy.candidateId,{exact:true}).waitFor();
        await reviewScope.getByRole('button',{name:'Confirm delegation'}).click();
        const costGrant = (await body(adoption,201)).delegation;
        assert.deepEqual(costGrant.definition,costGrantInput);
        const generalAudit = (await pool.query("select new_value from audit_logs where entity_id=$1 and action='Adopt Prospective Canonical Delegation'",[costGrant.id])).rows[0].new_value;
        assert.equal(generalAudit.delegationId,costGrant.id);
        assert(!JSON.stringify(generalAudit).includes(costPolicy.policy.candidateId));
        assert(!JSON.stringify(generalAudit).includes('73.0123'));
        await waitForGrant(costGrantInput);
        const requestCostReview = async () => ok(await request(approvalRoot+'/requests',{method:'POST',body:{
          expectedOwnerKey:costAssigned.ownerKey,requestId:randomUUID(),candidateId:costPolicy.policy.candidateId,
          expectedOwnerEventId:costAssigned.owner.id,expectedPolicyId:costPolicy.policy.id,reason:'Synthetic prospective cost review',
        }})).approval;
        const delegatedCost = await requestCostReview();
        const costPin = delegatedCost.delegations[0];
        assert.equal(costPin.delegationId,costGrant.id);
        assert.equal(costPin.eligible,true);
        const adminDelegate = {...delegate,role:'Admin'};
        const delegateInbox = ok(await request(inboxRoute,{identity:adminDelegate}),200);
        const delegatedAction = delegateInbox.notifications.find(n=>n.instanceId===delegatedCost.id && !n.reminder);
        assert(delegatedAction);
        assert(!JSON.stringify(delegatedAction).includes('73.0123'));
        const alternateInbox = ok(await request(inboxRoute,{identity:delegate}),200);
        assert(!alternateInbox.notifications.some(n=>n.id===delegatedAction.id));
        assert.equal((await request(inboxRoute+'/'+delegatedAction.id+'/read',{identity:delegate,method:'POST',
          body:{expectedOwnerKey:alternateInbox.ownerKey}})).status,404);
        assert(!ok(await request(grantRoute,{identity:delegate}),200).delegations.some(g=>g.id===costGrant.id));
        assert(ok(await request(grantRoute,{identity:adminDelegate}),200).delegations.some(g=>g.id===costGrant.id));
        assert.equal((await readPolicy(costPolicy.policy.candidateId,delegate)).status,403);
        const costReminder = await readTimedCostNotice('reminder',4);
        const costDeadline = await readTimedCostNotice('deadline',6);
        assert.equal(costReminder.eventKey,'approval.action_required');
        assert.equal(costReminder.templateId,delegatedAction.templateId);
        assert.equal(costReminder.title,delegatedAction.title);
        assert.equal(costReminder.body,delegatedAction.body);
        assert.equal(costDeadline.eventKey,'approval.overdue_or_escalated');
        assert.notEqual(costReminder.id,costDeadline.id);
        assert.deepEqual((await timingAttempts(delegatedCost.id)).map(a=>[a.kind,a.attempt,a.failure,a.receipts]),
          [['Overdue',1,null,2],['Reminder',1,null,2]]);
        await assertApprovalStageIntent(pool,costDeadline,delegate.id,'CommercialCandidate');

        async function readTimedCostNotice(operationId, minutes) {
          await elapseStage(delegatedCost.id,minutes);
          await Promise.all([processCommercialStageNotices(pool),processCommercialStageNotices(pool)]);
          const read = async identity => ok(await request(inboxRoute,{identity}),200).notifications
            .filter(n=>n.instanceId===delegatedCost.id&&n.operationId===operationId);
          const [delegated,named,wrongRole] = await Promise.all([read(adminDelegate),read(costIdentity),read(delegate)]);
          assert.equal(delegated.length,1);
          assert.equal(named.length,1);
          assert.deepEqual(wrongRole,[]);
          assert.deepEqual(delegated[0].reasons,['current_stage_approver']);
          assert.equal(delegated[0].eventId,named[0].eventId);
          assert.equal(delegated[0].transitionSequence,delegatedAction.transitionSequence);
          assert(!JSON.stringify(delegated[0]).includes('73.0123'));
          return delegated[0];
        }

        const dc = await browser.newContext({viewport:{width:1800,height:1400},timezoneId:'Pacific/Kiritimati'});
        await dc.addInitScript(({user,scope,token})=>{
          sessionStorage.setItem('workos_session',JSON.stringify(user));
          sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
          sessionStorage.setItem('workos_api_token',token);
        },{
          user:{id:delegate.employeeRecordId,employeeId:delegate.employeeId,userName:delegate.username,
            name:'Synthetic delegated cost reviewer',role:'Admin',permissionRole:'Admin',
            permissions:[...workPermissions,'commercial.contracts.view',...keys,'commercial.cost_approvals.decide',
              'notifications.view','approvals.view','employees.view']},
          scope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId},token:tokenFor(adminDelegate),
        });
        await browserNotice(dc,origin,delegatedAction,'Review 1');
        await browserNotice(dc,origin,costReminder,'Reminder - Review 1');
        const dp = await dc.newPage();
        dp.setDefaultTimeout(25000);
        await dp.goto(origin + '/tests/fixtures/rate-candidates.html');
        await dp.getByRole('link',{name:'Directory',exact:true}).click();
        await dp.getByLabel('Directory search',{exact:true}).fill('SYNTHETIC-COMMERCIAL-LOCAL');
        await dp.getByRole('button',{name:'Load scoped directory',exact:true}).click();
        await dp.getByRole('button',{name:'Open reporting context SYNTHETIC-COMMERCIAL-LOCAL',exact:true}).click();
        await dp.getByRole('button',{name:'Inspect selected worker cost candidates',exact:true}).click();
        const delegateCost = dp.getByRole('region',{name:'Worker cost candidates',exact:true});
        await delegateCost.getByRole('button',{name:'Load candidates',exact:true}).click();
        await delegateCost.getByRole('button',{name:'Review approval for version 1',exact:true}).click();
        const delegatedReview = delegateCost.getByRole('region',{name:'Commercial candidate approval',exact:true});
        await delegatedReview.getByRole('button',{name:'Load approval and owner',exact:true}).click();
        await delegatedReview.getByLabel('Approval request',{exact:true}).selectOption(delegatedCost.id);
        await delegatedReview.getByRole('region',{name:'Retained canonical delegation evidence'}).getByText(/Stage 1: named account/).waitFor();
        await delegatedReview.getByLabel('Commercial decision',{exact:true}).selectOption('Rejected');
        await delegatedReview.getByLabel('Commercial decision reason',{exact:true}).fill('Synthetic delegated confidential cost decision');
        const costReply = dp.waitForResponse(r=>new URL(r.url()).pathname===approvalRoot+'/instances/'+delegatedCost.id+'/decisions' &&
          r.request().method()==='POST');
        await delegatedReview.getByRole('button',{name:'Record commercial decision',exact:true}).click();
        const delegatedCostReceipt = (await body(costReply,201)).approval;
        assert.equal(delegatedCostReceipt.transitions[0].actorId,delegate.id);
        assert.equal(delegatedCostReceipt.transitions[0].delegationBindingId,costPin.id);
        await captureCorrection(delegatedCostReceipt.transitions[0],[[ids.manager,['commercial_change_owner','requester']],
          [ids.reader,['affected_worker']]],'73.0123');
        const roleLostReview = await requestCostReview();
        assert.equal(roleLostReview.delegations[0].eligible,true);
        const removedRole = await pool.query(`delete from user_roles ur using roles r
          where ur.user_id=$1 and ur.role_id=r.id and r.name='Admin' returning ur.role_id`,[delegate.id]);
        assert.equal(removedRole.rowCount,1);
        try {
          for (const minutes of [4,6]) {
            await elapseStage(roleLostReview.id,minutes);
            await processCommercialStageNotices(pool);
          }
          assert.deepEqual((await timingAttempts(roleLostReview.id)).map(a=>[a.kind,a.attempt,a.failure,a.receipts]),
            [['Overdue',1,null,1],['Reminder',1,null,1]]);
          const timedReceipts = ok(await request(inboxRoute,{identity:costIdentity}),200).notifications
            .filter(n=>n.instanceId===roleLostReview.id&&['reminder','deadline'].includes(n.operationId));
          assert.deepEqual(timedReceipts.map(n=>[n.operationId,n.reasons]).sort(),[
            ['deadline',['current_stage_approver','escalation_target']],['reminder',['current_stage_approver']],
          ]);
          assert(timedReceipts.every(n=>!JSON.stringify(n).includes('73.0123')));
          assert.equal((await pool.query(`select id from approval_stage_channel_deliveries where account_id=$1
            and source_kind='CommercialCandidate' and event_id=any($2::text[])`,
          [delegate.id,timedReceipts.map(n=>n.eventId)])).rowCount,0);
        } finally {
          await pool.query('insert into user_roles(user_id,role_id) values($1,$2)',[delegate.id,removedRole.rows[0].role_id]);
        }
        await revokeGrant(costGrant,costIdentity);
        await delegatedReview.getByRole('button',{name:'Load approval and owner',exact:true}).click();
        await delegatedReview.getByLabel('Approval request',{exact:true}).selectOption(delegatedCost.id);
        await delegatedReview.getByRole('region',{name:'Retained canonical delegation evidence'})
          .getByText('Actual actor '+delegate.id,{exact:false}).waitFor();
        await dc.close();
        await crc.close();
        const wc = await browser.newContext({ viewport: { width: 1400, height: 1000 }, timezoneId: 'UTC' });
        await wc.addInitScript(
          ({ user, scope, token }) => {
            sessionStorage.setItem('workos_session', JSON.stringify(user));
            sessionStorage.setItem('workos_organization_scope', JSON.stringify(scope));
            sessionStorage.setItem('workos_api_token', token);
          },
          {
            user: {
              id: ids.reader.employeeRecordId,
              employeeId: ids.reader.employeeId,
              userName: ids.reader.username,
              name: 'Synthetic affected worker',
              role: 'Employee',
              permissionRole: 'Employee',
              permissions: ['employees.view', 'notifications.view'],
            },
            scope: { organizationId: f.organizationId, legalEntityId: f.legalEntityId },
            token: tokenFor(ids.reader),
          },
        );
        const wp = await wc.newPage();
        wp.setDefaultTimeout(25000);
        await wp.goto(origin + '/tests/fixtures/commercial-approval-inbox.html');
        const inbox = wp.getByRole('region', { name: 'Canonical work approval notifications', exact: true });
        let ww = wp.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/work-approvals/inbox');
        await inbox.getByRole('button', { name: 'Load my governed notifications', exact: true }).click();
        const wr = await ww;
        assert.equal(wr.status(), 200, await wr.text());
        const bodyInbox = await wr.json(),
          workerNotice = bodyInbox.notifications.find(
            (n) => n.kind === 'commercial-candidate-approval' && n.instanceId === costRequest.approval.id,
          );
        assert(workerNotice);
        assert.deepEqual(workerNotice.reasons, ['affected_worker']);
        assert(!JSON.stringify(workerNotice).includes('73.0123'));
        assert(!JSON.stringify(workerNotice).includes('Synthetic private cost review'));
        const article = inbox.getByRole('article', {
          name: 'Governed notification ' + workerNotice.id,
          exact: true,
        });
        await article.waitFor();
        assert(!((await article.textContent()) ?? '').includes('73.0123'));
        ww = wp.waitForResponse(
          (r) => new URL(r.url()).pathname === '/api/v1/work-approvals/inbox/' + workerNotice.id + '/read',
        );
        await article
          .getByRole('button', { name: 'Mark governed notification read ' + workerNotice.id, exact: true })
          .click();
        assert.equal((await ww).status(), 200);
        await wc.close();
        await cost.getByLabel('Preview as-of UTC', { exact: true }).fill(fx.today);
        w = reply(base + '/preview');
        await cost.getByRole('button', { name: 'Preview resolution', exact: true }).click();
        assert.equal((await body(w)).candidate.amount, '73.0123');
        await cost.getByText(/Preview: candidate.*73.0123/).waitFor();
        const prior = (
          await pool.query('select amount::text,request_id from commercial_rate_candidates where id=$1', [
            costReceipt.candidate.id,
          ])
        ).rows[0];
        w = reply(base + '/candidates');
        await cost.getByRole('button', { name: 'Load candidates', exact: true }).click();
        await body(w);
        await fill(cost, '74.0000');
        await cost.getByLabel('Effective from UTC', { exact: true }).fill(shift(fx.today, 1));
        await cost.getByLabel('Confirm this unapproved candidate', { exact: true }).check();
        let release, accepted;
        const held = new Promise((r) => {
            release = r;
          }),
          received = new Promise((r) => {
            accepted = r;
          });
        await p.route(
          '**/api/v1/rate-candidates/candidates',
          async (route) => {
            const response = await route.fetch();
            assert.equal(response.status(), 201, await response.text());
            accepted();
            await held;
            await route.fulfill({ response });
          },
          { times: 1 },
        );
        await cost.getByRole('button', { name: 'Record candidate', exact: true }).click();
        await received;
        await p.evaluate(() => window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
        release();
        await p
          .getByText(
            'Account, role or scope changed. Directory and unsent handoffs cleared. Reload explicitly.',
            { exact: true },
          )
          .waitFor();
        assert.equal(await cost.count(), 0);
        assert.deepEqual(
          (
            await pool.query('select amount::text,request_id from commercial_rate_candidates where id=$1', [
              costReceipt.candidate.id,
            ])
          ).rows[0],
          prior,
        );
        assert.deepEqual(errors, []);
        assert.deepEqual(external, []);
        await ctx.close();
        console.log(
          'Commercial approval React/API/PostgreSQL receipt:',
          JSON.stringify({
            commercialBindingChoice: true,
            workerScopeHandoff: true,
            decimalExact: true,
            previewOnly: true,
            lostAckReadOnly: true,
            scopeChangeClears: true,
            acceptedLateOwnerSuppressed: true,
            priorEvidenceRetained: true,
            unavailableReviewerRecovery: true,
            confidentialDelegateTimingAndRoleLoss: true,
            noExternalRequests: true,
          }),
        );
      } finally {
        await browser?.close();
        await fixture.close();
      }
    },
  );
  await withCommercialApi({databaseUrl,identities:ids,runBackgroundWorkers:true},async ()=>{
    assert.equal(correctionDeliveries.length,3);
    const deadline=Date.now()+68000;
    let attempts;
    do {
      ({rows:attempts}=await pool.query(`select d.id,d.status,a.attempt,a.provider,a.outcome
        from protected_approval_channel_deliveries d left join protected_approval_channel_attempts a on a.delivery_id=d.id
        where d.id=any($1::uuid[]) order by d.id,a.attempt`,[correctionDeliveries]));
      if (attempts.length===correctionDeliveries.length&&attempts.every(row=>row.status==='Accepted')) break;
      await delay(300);
    } while (Date.now()<deadline);
    assert.deepEqual(attempts,[...correctionDeliveries].sort().map(id=>({id,status:'Accepted',attempt:1,provider:'mock',outcome:'Accepted'})));
  });
  console.log('Delegated billing-rate and confidential-cost corrections retained the required redacted in-app receipts and three accepted mock Emails.');
});
