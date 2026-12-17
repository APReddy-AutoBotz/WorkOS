import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { commercialFixture as f, migrateCommercialDatabase, withCommercialApi, withCommercialDatabase } from './support/commercial-drafting-test.mjs';
import { startFixtureServer } from './support/compiled-fixture-server.mjs';
import { seedCapacity } from './support/worker-capacity-test.mjs';
import { shiftCapacityDate } from '../shared/worker-capacity.mjs';

const api = '/api/v1/commercial-candidate-approvals';
const rates = '/api/v1/rate-candidates';
const scope = {organizationId:f.organizationId,legalEntityId:f.legalEntityId};
const required = ['commercial.contracts.view','commercial.rate_candidates.view','commercial.cost_candidates.view',
  'commercial.rate_approvals.decide','commercial.cost_approvals.decide','approvals.view','notifications.view','employees.view'];
const templates = ['approval.action_required','approval.rejected_or_correction_required','approval.completed']
  .map(key=>({key,subject:'Synthetic review {{stageNumber}}',body:'Review {{sourceRef}}'}));
const expectStatus = (response,status=201) => {
  assert.equal(response.status,status,JSON.stringify(response.body));
  return response.body;
};

await withCommercialDatabase(async ({pool,databaseUrl})=>{
  await migrateCommercialDatabase(pool);
  const {identities,today}=await seedCapacity(pool);
  const reviewer={...identities.denied,role:'Admin'};
  const ratePermissions=[...required,'commercial.rate_candidates.manage','commercial.cost_candidates.manage'];
  await pool.query(`insert into role_permissions(role_name,permission_key,enabled)
    select 'Admin',permission,true from unnest($1::text[]) permission
    on conflict(role_name,permission_key) do update set enabled=true`,[ratePermissions]);
  await pool.query("insert into user_roles(user_id,role_id) select $1,id from roles where name='Admin'",[reviewer.id]);

  await withCommercialApi({databaseUrl,identities,onServerError:message=>process.stderr.write(message)},async ({request,tokenFor,baseUrl})=>{
    const ends=shiftCapacityDate(today,40);
    const contract=expectStatus(await request('/contracts',{method:'POST',body:{
      number:'SYN-REVIEW-BULK',clientId:f.clientId,name:'Synthetic commercial review contract',
      model:'time_and_materials',startsOn:today,endsOn:ends,effectiveFrom:today,currency:'USD',value:'1000.0000',
      billingTerms:'Synthetic terms',documents:[],reason:'Synthetic review fixture',
    }}));

    async function prepare(kind,amount) {
      const billing=kind==='billing';
      const creation=expectStatus(await request(rates+'/candidates',{method:'POST',body:{
        requestId:randomUUID(),streamId:randomUUID(),expectedLatestId:null,kind,
        bindingType:billing?'contract':'worker',bindingId:billing?contract.id:f.ownerId,
        effectiveFrom:today,effectiveTo:ends,currency:'USD',unit:'HOUR',amount,priority:10,reason:'Synthetic rate candidate',
      }}));
      const candidateId=creation.candidate.id;
      const owner=expectStatus(await request(rates+'/owners',{method:'POST',body:{
        requestId:randomUUID(),candidateId,expectedOwnerEventId:null,
        ownerUserId:identities.manager.id,ownerRole:'Admin',reason:'Synthetic owner appointment',
      }})).owner;
      const policy=expectStatus(await request(api+'/policies',{method:'POST',body:{
        expectedOwnerKey:creation.ownerKey,requestId:randomUUID(),expectedLatestId:null,effectiveFrom:today,
        definition:{entityType:'CommercialCandidate',candidateId,kind,locale:'en-US',templates,completionInApp:false,
          stages:[{userId:reviewer.id,role:reviewer.role}]},
        reason:'Synthetic staged decision policy',
      }})).policy;
      return expectStatus(await request(api+'/requests',{method:'POST',body:{
        expectedOwnerKey:creation.ownerKey,requestId:randomUUID(),candidateId,expectedOwnerEventId:owner.id,
        expectedPolicyId:policy.id,reason:'Synthetic review request',
      }})).approval;
    }

    const before=await prepare('billing','31.1234');
    const lost=await prepare('billing','32.1003');
    const cost=await prepare('cost','73.0831');
    const inspection=(id,kind)=>api+'/instances/'+id+'/review-source?'+new URLSearchParams({kind});
    const decisionPath=id=>api+'/instances/'+id+'/decisions';
    const unauthorized=await request(inspection(cost.id,'cost'),{identity:identities.denied});
    assert.equal(unauthorized.status,403);
    assert(!JSON.stringify(unauthorized.body).includes('73.0831'));
    assert.equal(unauthorized.body.candidate,undefined);
    const wrongKind=await request(inspection(cost.id,'billing'),{identity:reviewer});
    assert.equal(wrongKind.status,404);
    assert.equal(wrongKind.body.candidate,undefined);
    const otherScope={...scope,legalEntityId:f.otherLegalEntityId};
    const outside=await request(inspection(cost.id,'cost'),{identity:reviewer,scope:otherScope});
    assert.equal(outside.status,403);
    assert.equal(outside.body.candidate,undefined);

    const fixture=await startFixtureServer({
      root:fileURLToPath(new URL('../',import.meta.url)),fixtures:['rate-candidates'],apiUrl:baseUrl,
    });
    let browser;
    try {
      browser=await chromium.launch({headless:true});
      const ctx=await browser.newContext({viewport:{width:1440,height:1000}});
      await ctx.addInitScript(({user,scope,token})=>{
        sessionStorage.setItem('workos_session',JSON.stringify(user));
        sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
        sessionStorage.setItem('workos_api_token',token);
      },{
        user:{id:reviewer.id,employeeId:reviewer.id,userName:reviewer.username,name:'Synthetic commercial reviewer',
          role:reviewer.role,permissionRole:reviewer.role,permissions:required},
        scope,token:tokenFor(reviewer),
      });
      const page=await ctx.newPage();
      const sent=[], errors=[], outsideTraffic=[];
      page.on('pageerror',error=>errors.push(error.message));
      page.on('request',event=>{
        const target=new URL(event.url());
        if(target.origin!==fixture.url)outsideTraffic.push(target.origin);
        if(event.method()==='POST' && target.pathname.startsWith(api+'/instances/') && target.pathname.endsWith('/decisions'))
          sent.push({path:target.pathname,body:event.postDataJSON()});
      });
      await page.goto(fixture.url+'/tests/fixtures/rate-candidates.html');
      const desk=page.getByRole('region',{name:'Reviewed commercial decisions',exact:true});
      const execute=desk.getByRole('button',{name:'Execute reviewed commercial decisions'});
      const row=id=>desk.getByRole('article',{name:'Reviewed commercial '+id,exact:true});
      async function queue(approval,kind,price,decision,reason) {
        await desk.getByLabel('Candidate type').selectOption(kind);
        await desk.getByLabel('Commercial review reference').fill(approval.id);
        await desk.getByRole('button',{name:'Inspect commercial bulk source'}).click();
        const source=desk.getByRole('article',{name:'Commercial bulk retained source'});
        await source.getByText(new RegExp(price.replace('.','\\.'))).waitFor();
        await source.getByText(new RegExp('policy '+approval.policy.id)).waitFor();
        await source.getByText(new RegExp('owner version '+approval.ownerEventId)).waitFor();
        await source.getByLabel('Commercial bulk decision').selectOption(decision);
        await source.getByLabel('Commercial bulk reason').fill(reason);
        assert.equal(await source.getByRole('button',{name:'Add reviewed commercial decision'}).isDisabled(),true);
        await source.getByLabel('I inspected this candidate and stage').check();
        await source.getByRole('button',{name:'Add reviewed commercial decision'}).click();
        await row(approval.id).getByText(/Waiting/).waitFor();
      }

      await queue(before,'billing','31.1234','Rejected','Synthetic stale selection');
      await queue(lost,'billing','32.1003','Approved','Synthetic response recovery');
      await queue(cost,'cost','73.0831','Rejected','Synthetic confidential review');
      const prior=expectStatus(await request(api+'/instances/'+before.id,{identity:reviewer}),200);
      const concurrentId=randomUUID();
      expectStatus(await request(decisionPath(before.id),{method:'POST',identity:reviewer,body:{
        expectedOwnerKey:prior.ownerKey,requestId:concurrentId,expectedCandidateId:before.candidateId,
        expectedOwnerEventId:before.ownerEventId,expectedPolicyId:before.policy.id,
        expectedSequence:0,decision:'Approved',reason:'Concurrent synthetic decision',
      }}));
      await page.route('**'+decisionPath(lost.id),async intercepted=>{
        const reply=await intercepted.fetch();
        assert.equal(reply.status(),201,await reply.text());
        await intercepted.abort('failed');
      },{times:1});
      await execute.click();
      await row(before.id).getByText(/Denied · HTTP 409/).waitFor();
      await row(lost.id).getByText(/Uncertain/).waitFor();
      await row(cost.id).getByText(/NotAttempted/).waitFor();
      assert.deepEqual(sent.map(item=>item.path),[decisionPath(before.id),decisionPath(lost.id)]);
      assert.equal(await execute.isDisabled(),true);
      assert.equal(await desk.getByText(/73\.0831/).count(),0);
      const changeScope=next=>page.evaluate(value=>{
        sessionStorage.setItem('workos_organization_scope',JSON.stringify(value));
        window.dispatchEvent(new Event('workos:organization-scope-changed'));
      },next);
      const show=desk.getByRole('button',{name:'Show commercial queue for current account and scope'});
      await changeScope(otherScope);
      await show.click();
      assert.equal(await desk.getByRole('article').count(),0);
      assert.equal(await execute.isDisabled(),true);
      await changeScope(scope);
      await show.click();
      await row(lost.id).getByText(/Uncertain/).waitFor();
      const originalId=sent[1].body.requestId;
      const read=page.waitForResponse(response=>{
        const url=new URL(response.url());
        return url.pathname===api+'/receipts/decision/'+originalId && url.searchParams.get('instanceId')===lost.id;
      });
      await row(lost.id).getByRole('button',{name:'Read original commercial decision receipt'}).click();
      assert.equal((await read).status(),200);
      await row(lost.id).getByText(/Confirmed/).waitFor();
      assert.equal(sent.length,2);
      const mismatched=await request(api+'/receipts/decision/'+originalId+'?instanceId='+cost.id,{identity:reviewer});
      assert.equal(mismatched.status,404);
      assert.equal(mismatched.body.approval,undefined);
      const costAuthority=enabled=>pool.query(`update role_permissions set enabled=$1
        where role_name='Admin' and permission_key='commercial.cost_approvals.decide'`,[enabled]);
      await costAuthority(false);
      try {
        await execute.click();
        await row(cost.id).getByText(/Denied · HTTP 403/).waitFor();
        const attempts=await pool.query('select 1 from commercial_candidate_approval_transitions where instance_id=$1',[cost.id]);
        assert.equal(attempts.rowCount,0);
      } finally { await costAuthority(true); }
      await row(cost.id).getByRole('button',{name:'Remove reviewed commercial decision '+cost.id}).click();
      await queue(cost,'cost','73.0831','Rejected','Synthetic reviewed cost after permission restoration');
      await execute.click();
      await row(cost.id).getByText(/Confirmed/).waitFor();
      assert.deepEqual(sent.map(item=>item.path),[decisionPath(before.id),decisionPath(lost.id),decisionPath(cost.id),decisionPath(cost.id)]);
      assert.notEqual(sent[2].body.requestId,sent[3].body.requestId);

      const recorded=await pool.query('select instance_id,actor_id,request_id,decision from commercial_candidate_approval_transitions where instance_id=any($1::uuid[])',
        [[before.id,lost.id,cost.id]]);
      assert.equal(recorded.rowCount,3);
      for(const [approval,requestId,decision] of [[before,concurrentId,'Approved'],[lost,originalId,'Approved'],[cost,sent[3].body.requestId,'Rejected']]){
        assert.deepEqual(recorded.rows.find(result=>result.instance_id===approval.id),
          {instance_id:approval.id,actor_id:reviewer.id,request_id:requestId,decision});
      }
      assert.deepEqual(errors,[]);
      assert.deepEqual(outsideTraffic,[]);
      await ctx.close();
      console.log('Reviewed commercial bulk React/API/PostgreSQL journey passed: stale denial, scoped cost, pause, exact receipt and separate final decisions.');
    } finally {
      await browser?.close();
      await fixture.close();
    }
  });
});
