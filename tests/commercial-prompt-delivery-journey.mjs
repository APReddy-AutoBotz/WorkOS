import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {commercialFixture as f, withCommercialDatabase, migrateCommercialDatabase, withCommercialApi} from './support/commercial-drafting-test.mjs';
import {seedCapacity} from './support/worker-capacity-test.mjs';
import {grantAmendmentPermissions, createAmendmentHierarchy, seedApplicableAmendmentVersion, amendmentWorkspace,
  amendmentApply, amendmentInput, amendmentPreview, addUtcDays} from './support/commercial-amendments-test.mjs';

const event = 'commercial.approval_required';
const channelPath = `/api/notifications/commercial-prompt-channels/${event}`;
const inboxPath = '/api/v1/work-approvals/inbox';
const accept = ({status, body}, expected = 200) => {
  assert.equal(status, expected, JSON.stringify(body));
  return body;
};

async function waitFor(read, ready, message) {
  const until = Date.now() + 90_000;
  let last;
  while (Date.now() < until) {
    last = await read();
    if (ready(last)) return last;
    await delay(750);
  }
  assert.fail(`${message}: ${JSON.stringify(last)}`);
}

await withCommercialDatabase(async ({pool, databaseUrl}) => {
  await migrateCommercialDatabase(pool);
  const {identities, today} = await seedCapacity(pool);
  await grantAmendmentPermissions(pool);
  const author = identities.manager, owner = identities.reader, reviewer = identities.denied;
  const authorWorker = 'synthetic-commercial-prompt-author';
  await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,status,organization_id,legal_entity_id)
    values ($1,$1,'Synthetic proposal author','synthetic-proposer@example.test','Consultant','Delivery','US','director-commercial','Active',$2,$3)`,
  [authorWorker, f.organizationId, f.legalEntityId]);
  await pool.query('update users set employee_record_id=$1,employee_id=$1 where id=$2',[authorWorker,author.id]);
  author.employeeRecordId = authorWorker;
  author.employeeId = authorWorker;
  const grant = (account, keys) => pool.query(`insert into user_permission_grants(user_id,permission_key)
    select $1,unnest($2::text[]) on conflict do nothing`, [account.id,keys]);
  await grant(author,['notifications.view','notifications.manage','settings.manage','releases.manage','commercial.budget_approvals.configure']);
  await grant(owner,['notifications.view']);
  await grant(reviewer,['commercial.contracts.view','notifications.view','approvals.view','commercial.budget_approvals.decide']);
  await pool.query(`insert into teams_user_links(employee_id,teams_user_id,teams_tenant_id)
    values ($1,'synthetic-commercial-prompt-link','synthetic-commercial-tenant')`, [f.ownerId]);
  await pool.query(`insert into notification_preferences(employee_id,event_type,in_app,email,teams)
    values ($1,$3,false,false,false),($2,$3,false,false,true)`, [authorWorker,f.ownerId,event]);

  await withCommercialApi({databaseUrl,identities,runBackgroundWorkers:true,onServerError:message=>console.error(message)},async ({request}) => {
    const post = (path, body, identity) => request(path,{method:'POST',body,identity});
    for (const module of ['notifications','teams']) accept(await request(`/api/organization-setup/module-releases/${module}`, {
      method:'PUT', body:{enabled:true,expectedRevision:0,evidence:'Synthetic commercial prompt rehearsal'},
    }),201);
    const policy = {expectedOrganizationId:f.organizationId,expectedLegalEntityId:f.legalEntityId,expectedRevision:0,
      mode:'Required',locale:'en-GB',subject:'Review pending commercial terms',body:'Open the signed-in workspace to complete the approval request.',
      reason:'Synthetic commercial notice policy'};
    const publish = (channel, body, identity) => request(`${channelPath}/${channel}`,{method:'PUT',body,identity});
    assert.equal((await publish('Email',policy,owner)).status,403);
    assert.equal((await publish('Email',{...policy,expectedLegalEntityId:f.otherLegalEntityId})).status,409);
    accept(await publish('Email',policy),201);
    accept(await publish('Teams',{...policy,mode:'Optional'}),201);

    const roots=await createAmendmentHierarchy(request,'SYN-PROMPT-CHANNELS');
    const effectiveOn=addUtcDays(today,4);
    const version=await seedApplicableAmendmentVersion(pool,author,roots.contract,today);
    const contract=await amendmentWorkspace(request,'Contract',roots.contract.id);
    await amendmentApply(request,'Contract',roots.contract.id,amendmentInput(contract,version,{effectiveOn}));
    const id=roots.engagement.id, path=`/amendments/Engagement/${id}`;
    const workspace=await amendmentWorkspace(request,'Engagement',id);
    const reviewPolicy=accept(await post(`${path}/budget-policy`,{expectedPolicyId:null,effectiveFrom:today,enabled:true,
      ownerRole:owner.role,stages:[{userId:reviewer.id,role:reviewer.role}],reason:'Synthetic commercial submission policy'}),201);
    async function createDraft(budget) {
      const command=amendmentInput(workspace,version,{effectiveOn,budget,approvalReference:'Staged budget review'});
      const preview=await amendmentPreview(request,'Engagement',id,command);
      const input={draftId:randomUUID(),expectedPolicyId:reviewPolicy.id,amendment:{...command,previewToken:preview.previewToken}};
      const draft=accept(await post(`${path}/budget-drafts`, input),201);
      assert.deepEqual(accept(await post(`${path}/budget-drafts`, input),201),draft);
      const card=accept(await request(inboxPath,{identity:owner})).notifications.find(n=>n.draftId===draft.id&&n.eventKey===event);
      assert.deepEqual(card?.reasons,['commercial_change_owner']);
      assert.equal(card.channelDecision,'Required');
      return {draft,card};
    }
    const deliveries = async id => (await pool.query(`select d.account_id,d.channel,d.status,d.channel_decision,d.recipient_reasons,
        a.outcome,a.code from commercial_prompt_channel_deliveries d left join commercial_prompt_channel_attempts a
        on (a.delivery_id,a.attempt)=(d.id,d.attempt_count) where d.event_id=$1 order by d.channel,d.account_id`, [id])).rows;
    const current=await createDraft('7800.0000');
    const accepted=await waitFor(()=>deliveries(current.card.eventId),rows=>rows.filter(row=>row.status==='Accepted').length===3,
      'The current commercial draft did not complete configured delivery');
    assert.equal(accepted.length,4);
    assert.deepEqual(accepted.filter(row=>row.channel==='Teams').map(row=>[row.account_id,row.status]).sort(),
      [[author.id,'Suppressed'],[owner.id,'Accepted']].sort());
    assert.equal(accepted.filter(row=>row.channel==='Email'&&row.channel_decision==='Required'&&row.status==='Accepted').length,2);
    assert.deepEqual(accepted.find(row=>row.account_id===author.id).recipient_reasons,['requester']);

    const stale=await createDraft('7900.0000');
    await assert.rejects(pool.query(`insert into commercial_prompt_channel_deliveries(organization_id,legal_entity_id,policy_id,channel,
      source_kind,event_id,in_app_recipient_id,account_id,employee_id,link_generation,operation_id,canonical_template_id,
      canonical_locale,recipient_reasons,destination_fingerprint,channel_decision,status,next_attempt_at)
      select organization_id,legal_entity_id,policy_id,channel,source_kind,event_id||'/synthetic-forgery',in_app_recipient_id,
        account_id,employee_id,link_generation,operation_id,canonical_template_id,canonical_locale,recipient_reasons,
        destination_fingerprint,channel_decision,status,next_attempt_at
      from commercial_prompt_channel_deliveries where event_id=$1 limit 1`, [stale.card.eventId]),{code:'CPN01'});
    const pending=accept(await post(`${path}/budget-drafts/${stale.draft.id}/submit`,{requestId:randomUUID()}),201);
    assert.equal(pending.status,'Pending');
    const suppressed=await waitFor(()=>deliveries(stale.card.eventId),rows=>rows.length===4&&rows.every(r=>r.status==='Suppressed'),
      'Queued commercial prompts were not fenced after generic submission');
    assert.equal(suppressed.filter(r=>r.code==='RECIPIENT_NOT_AUTHORIZED').length,3);
    assert.equal(suppressed.filter(r=>r.outcome==='Accepted').length,0);
    const approval=accept(await request(inboxPath,{identity:reviewer})).notifications.find(n=>n.draftId===stale.draft.id);
    assert.equal(approval?.eventKey,'approval.action_required');
    assert.deepEqual(await deliveries(approval.eventId),[]);
  });
});
console.log('Commercial pre-submission Email/Teams, duplicate, forged receipt and post-submission dispatch fences passed.');
