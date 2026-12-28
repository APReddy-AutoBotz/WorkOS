import {expectedMigrationsFrom} from './expected-migrations.mjs';
import assert from 'node:assert/strict';
import {attestFixedFeeInBrowser,configureFixedFeeNotices,verifyFixedFeeExport} from './fixed-fee-export-journey.mjs';
import {runMigrations} from '../../server/migrate.mjs';
import {commercialFixture as scope,withCommercialMigrationsThrough,migrateCommercialDatabase} from './commercial-drafting-test.mjs';
import {randomUUID} from 'node:crypto';
import {executeReviewedInvoiceSource,queueInvoiceSource} from './reviewed-invoice-source-journey.mjs';
import {withMissingInvoiceReservation} from './invoice-action-remediation.mjs';
import {assertPoCommitmentAudit} from './invoice-po-commitment-audit-test.mjs';
import {readClosureFinanceApprovalDependencies} from '../../server/modules/commercial-drafting/closure-finance-reviews.mjs';

export async function verifyFixedFeeBatchApproval({pool,apiRequest,createContext,baseUrl,identities,engagementId,today,draftGrants,grant,createCommand,lineCommand,registered,reversalScenario,order,releaseCommand}) {
  const preparer=identities.reader,reviewer=identities.manager;
  const access=[...draftGrants,grant,'commercial.contracts.manage','commercial.invoice_approval.manage','commercial.invoice_approval.decide','approvals.view'];
  access.push('commercial.purchase_orders.release','commercial.invoice_batch.confirm','reports.export','commercial.invoice_export.view','commercial.invoice_export.create',
    'commercial.invoice_export.configure','commercial.invoice_export.recover_notices','integrations.invoice_alert_routes.manage');
  if (reversalScenario==='stale reviewer') access.push('commercial.invoice_export.deliver');
  const roles=[preparer.role,reviewer.role];
  const saved=(await pool.query('select role_name,permission_key,enabled from role_permissions where role_name=any($1) and permission_key=any($2)',[roles,access])).rows;
  const change=async(role,keys,enabled)=>pool.query(`insert into role_permissions(role_name,permission_key,enabled) select $1,k,$3 from unnest($2::text[]) k
    on conflict(role_name,permission_key) do update set enabled=excluded.enabled`,[role,keys,enabled]);
  const act=(path,who,body)=>apiRequest('/api/v1/invoice-batch-approvals'+path,body?{identity:who,method:'POST',body}:{identity:who});
  const post=(path,body)=>apiRequest('/api/v1/invoice-drafts/'+path,{identity:preparer,method:'POST',body});
  const ok=(r,status=201)=>{assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};
  try {
    for (const role of roles) await change(role,access,true);
    const batch=ok(await post('batches',{...createCommand,requestId:randomUUID()})).batch;
    const line=ok(await post('batches/'+batch.id+'/lines',{...lineCommand,requestId:randomUUID()}));
    if (reversalScenario==='approved credit') {
      const retained=async()=>(await pool.query(`select to_jsonb(b) batch,to_jsonb(l) line,to_jsonb(o) occupancy
        from invoice_draft_batches b join invoice_draft_lines l on l.batch_id=b.id join invoice_draft_occupancies o on o.line_id=l.id
        where b.id=$1`,[batch.id])).rows;
      const prior=await retained();assert.equal(prior.length,1);
      await withCommercialMigrationsThrough(96,async rootDir=>assert.deepEqual((await runMigrations({pool,rootDir,logger:{log(){}}})).applied,['096_wos06_fixed_fee_invoice_approval']));
      assert.deepEqual(await retained(),prior);

    }
    const source=ok(await act('/sources/'+batch.id,preparer),200);
    assert.equal(source.batch.total,'12000');
    assert.equal(source.batch.lines[0].eventId,registered.eventId);
    if (reversalScenario === 'stale reviewer') {
      const action = (path, body) => apiRequest('/api/v1/invoice-action-notices' + path, body
        ? {identity:preparer, method:'POST', body} : {identity:preparer});
      const inspect = async () => ok(await action('/sources/' + batch.id),200).source;
      const healthy = await inspect();
      assert.equal(healthy.triggerKind,null);
      const {template} = ok(await action('/templates',{
        expectedOwnerKey:source.ownerKey, requestId:randomUUID(), expectedLatestId:null, effectiveFrom:today,
        definition:{entityType:'InvoiceBatch',engagementId,key:'invoice_batch.action_required',locale:'en-US',
          subject:'Review invoice draft',body:'Check {{sourceRef}}.'},
        reason:'Synthetic fixed-fee remediation template',
      }));
      const assessment = {
        expectedOwnerKey:source.ownerKey, requestId:randomUUID(), batchId:batch.id,
        templateId:template.id, lineageHash:healthy.lineageHash, expectedTrigger:'VALIDATION_REQUIRED',
        reason:'Synthetic fixed-fee invoice assessment',
      };
      assert.equal((await action('/assessments',assessment)).status,409);
      await withMissingInvoiceReservation(pool,batch.id,async () => {
        assert.equal((await inspect()).triggerKind,'VALIDATION_REQUIRED');
        assert.equal(ok(await action('/assessments',assessment)).event.triggerKind,'VALIDATION_REQUIRED');
      });
      assert.equal((await inspect()).triggerKind,null);
    }
    const configure=(who,prior)=>act('/policies',preparer,{expectedOwnerKey:source.ownerKey,engagementId,requestId:randomUUID(),
      expectedLatestId:prior,effectiveFrom:today,definition:{entityType:'InvoiceBatch',engagementId,locale:'en-US',completionInApp:true,
        stages:[{userId:who.id,role:who.role}],templates:['approval.action_required','approval.rejected_or_correction_required','approval.completed']
          .map(key=>({key,subject:'Review {{sourceRef}}',body:'Stage {{stageNumber}}'}))},reason:'Review the due installment'});
    const submit=(policy,hash=source.batch.lineageHash)=>act('/requests',preparer,{requestId:randomUUID(),expectedOwnerKey:source.ownerKey,batchId:batch.id,
      expectedPolicyId:policy,expectedLineCount:1,expectedLineageHash:hash,reason:'Submit verified installment for independent review'});
    const self=ok(await configure(preparer,null));
    assert([403,409].includes((await submit(self.policy.id)).status));
    await change(reviewer.role,[grant],false);
    assert.equal((await act('/sources/'+batch.id,reviewer)).status,403);
    assert.equal((await configure(reviewer,self.policy.id)).status,403);
    await change(reviewer.role,[grant],true);
    const policy=ok(await configure(reviewer,self.policy.id)).policy;
    assert.equal((await submit(policy.id,'0'.repeat(64))).status,409);
    const instance=ok(await submit(policy.id)).approval.id;
    if (reversalScenario==='stale reviewer') {
      const check=()=>readClosureFinanceApprovalDependencies(pool,
        {organizationScope:scope,user:{sub:reviewer.id,activeRole:reviewer.role}},[engagementId],null);
      assert.deepEqual(await check(),['invoiceApprovalsAwaitingDecision']);
      await change(reviewer.role,[grant],false);
      try { assert.equal(await check(),null); }
      finally { await change(reviewer.role,[grant],true); }
      assert.deepEqual(await check(),['invoiceApprovalsAwaitingDecision']);
    }
    const decisionPath='/instances/'+instance+'/decisions';
    const attempt=(who,key)=>act(decisionPath,who,{expectedOwnerKey:key,requestId:randomUUID(),expectedSequence:0,
      decision:'Approved',reason:'Verify the named stage and original installment identities'});
    assert([403,409].includes((await attempt(preparer,source.ownerKey)).status));
    const reviewerKey=ok(await act('/sources/'+batch.id,reviewer),200).ownerKey;
    const author=(await pool.query('select author_worker_id from fixed_fee_installment_identities where event_id=$1',[registered.eventId])).rows[0].author_worker_id;
    await pool.query("update employees set status='On Leave' where id=$1",[author]);
    try {
      assert([403,409].includes((await attempt(reviewer,reviewerKey)).status));
      assert.equal((await pool.query('select count(*)::int n from invoice_batch_approval_transitions where instance_id=$1',[instance])).rows[0].n,0);
    } finally {await pool.query("update employees set status='Active' where id=$1",[author]);}
    const browser=await createContext(reviewer,access);
    try {
      const page=browser.page;
      await page.goto(baseUrl+'/tests/fixtures/commercial-drafting.html?live=1');
      const desk=page.getByRole('region',{name:'Invoice batch approvals'});
      await desk.getByLabel('Invoice approval engagement').selectOption(engagementId);
      await desk.getByRole('button',{name:'Load invoice batches and reviews'}).click();
      await desk.getByLabel('Invoice batch review',{exact:true}).selectOption(instance);
      await desk.getByRole('button',{name:'Inspect invoice review'}).click();
      await desk.getByText(/installment 1 due/).first().waitFor();
      const decision=reversalScenario==='approved credit'?'Approved':'Rejected';
      const select=()=>queueInvoiceSource(page,{engagementId,instance,evidence:/installment 1 due/,decision});
      let reviewed=await select();
      await change(reviewer.role,[grant],false);
      try {
        await executeReviewedInvoiceSource(page,reviewed,{status:403,outcome:'Denied'});
        assert.equal((await pool.query('select 1 from invoice_batch_approval_transitions where instance_id=$1',[instance])).rowCount,0);
      } finally {await change(reviewer.role,[grant],true);}
      await reviewed.row.getByRole('button',{name:'Remove reviewed invoice '+instance,exact:true}).click();
      reviewed=await select();
      await executeReviewedInvoiceSource(page,reviewed);
      assert.equal(ok(await act('/sources/'+batch.id,preparer),200).batch.state,decision==='Approved'?'Approved':'Draft');
      if (decision==='Approved') {
        const prior=ok(await act('/sources/'+batch.id,preparer),200).batch;
        await withCommercialMigrationsThrough(97,async rootDir=>assert.deepEqual((await runMigrations({pool,rootDir,logger:{log(){}}})).applied,['097_wos06_fixed_fee_invoice_export']));
        assert.deepEqual(ok(await act('/sources/'+batch.id,preparer),200).batch,prior);
        const delivery=await verifyFixedFeeExport({apiRequest,pool,page,engagementId,batchId:batch.id,reviewer,preparer,today,reviewerKey,registered,instance,change,grant});
        const evidence=async()=>(await pool.query(`select to_jsonb(a) artifact,to_jsonb(o) occupancy,to_jsonb(l) line
          from invoice_csv_artifacts a join invoice_draft_lines l on l.batch_id=a.batch_id
          join invoice_draft_occupancies o on o.line_id=l.id where a.id=$1`,[delivery.a.id])).rows;
        const before=await evidence();
        assert.equal(before.length,1);
        assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom('098_wos06_fixed_fee_credit_corrections'));
        assert.deepEqual(await evidence(),before.map(row => ({...row,line:{...row.line,eligibility_source_type:'FIXED_FEE_INSTALLMENT'}})));
        assert.deepEqual((await migrateCommercialDatabase(pool)).applied,[]);
        return {...delivery,batchId:batch.id,lineId:line.line.id,policyId:policy.id};
      }
      const retry=ok(await submit(policy.id)).approval;
      ok(await act('/instances/'+retry.id+'/decisions',reviewer,{expectedOwnerKey:reviewerKey,requestId:randomUUID(),
        expectedSequence:0,decision:'Approved',reason:'Reviewed the installment again before assigning an order'}));
      const poPath='/api/v1/invoice-csv/batches/'+batch.id+'/lines/'+line.line.id+'/purchase-order';
      const commitment={expectedOwnerKey:reviewerKey,number:order.number,reason:'Reserve the approved installment'};
      const postOrder=body=>apiRequest(poPath,{identity:reviewer,method:'POST',body});
      const orderEvidence = async () => {
        const readiness = ok(await apiRequest('/lifecycle/Engagement/'+engagementId+'/readiness',{identity:reviewer}),200);
        return readiness.evidence;
      };
      const initialCommitted = (await orderEvidence()).ordersWithCommittedBalance;
      assert.ok(Number.isInteger(initialCommitted));
      const exceeded=await postOrder(commitment);
      assert.equal(exceeded.status,409,JSON.stringify(exceeded.body));
      assert.equal(exceeded.body.error.code,'PO_LIMIT_EXCEEDED');
      const number='SYN-FIXED-FEE-COVERAGE';
      const covering=ok(await apiRequest('/purchase-orders',{method:'POST',identity:reviewer,
        body:{...order,number,contractVersionId:registered.contractVersionId,startsOn:today,value:'12300.6789'}}));
      ok(await apiRequest('/purchase-orders/'+covering.id+'/release',{method:'POST',identity:preparer,body:releaseCommand}));
      const balances=async()=>{
        const balance=(await orderEvidence()).purchaseOrderBalances.find(row=>row.currency===order.currency);
        assert.ok(balance);
        const units=value=>{ const [whole,part='']=value.split('.');return BigInt(whole+part.padEnd(4,'0')); };
        return [units(balance.committed),units(balance.consumed),units(balance.remaining)];
      };
      const [priorHeld,priorUsed,priorRemaining]=await balances();
      const installmentUnits=120000000n;
      const csv=page.getByRole('region',{name:'Invoice CSV export'});
      await csv.getByLabel('Invoice export engagement').selectOption(engagementId);
      await csv.getByRole('button',{name:'Load invoice export batches'}).click();
      await csv.getByLabel('Invoice export batch').selectOption(batch.id);
      await csv.getByRole('button',{name:'Inspect invoice export source'}).click();
      await csv.getByRole('button',{name:'Inspect order allocation'}).click();
      await csv.getByLabel('Released order number').fill(number);
      await csv.getByLabel('Allocation reason').fill(commitment.reason);
      const committedResponse=page.waitForResponse(r=>r.url().endsWith(poPath) && r.request().method()==='POST');
      await csv.getByRole('button',{name:'Commit invoice line'}).click();
      const committed=await committedResponse;
      assert.equal(committed.status(),201,await committed.text());
      await csv.getByText(/Order committed 12000\.00 · Gross consumed 0\.00 · Available 300\.6789 · Warning threshold reached/).waitFor();
      assert.equal(ok(await postOrder({...commitment,number}),200).replayed,true);
      await assertPoCommitmentAudit(pool,{scope,actor:reviewer,lineId:line.line.id,batchId:batch.id,orderId:covering.id,
        sourceType:'FIXED_FEE_INSTALLMENT',reason:commitment.reason,headers:new Headers(await committed.allHeaders()),
        balances:['12300.6789','300.6789']});
      assert.equal((await orderEvidence()).ordersWithCommittedBalance, initialCommitted + 1);
      assert.deepEqual(await balances(),[priorHeld+installmentUnits,priorUsed,priorRemaining-installmentUnits]);
      const finance=await createContext(preparer,access);
      try {
        const financePage=finance.page;
        const desk=financePage.getByRole('region',{name:'Invoice CSV export'});
        const inspect=async()=>{
          await desk.getByLabel('Invoice export engagement').selectOption(engagementId);
          await desk.getByRole('button',{name:'Load invoice export batches'}).click();
          await desk.getByLabel('Invoice export batch').selectOption(batch.id);
          await desk.getByRole('button',{name:'Inspect invoice export source'}).click();
        };
        await financePage.goto(baseUrl+'/tests/fixtures/commercial-drafting.html?live=1');
        const prepareReservation=async()=>{
          await inspect();
          await desk.getByLabel('Invoice CSV schema').selectOption('workos.invoice-fixed-fee-csv/2');
          await desk.getByLabel('I inspected the final approval, retained lineage and control total').check();
          await desk.getByLabel('Invoice CSV reason').fill('Deliver approved installment');
        };
        await prepareReservation();
        await desk.getByRole('button',{name:'Reserve finance provider export'}).click();
        await desk.getByText('Configure the invoice notification policy before reserving provider delivery.').waitFor();
        assert.equal((await pool.query('select 1 from invoice_provider_exports where batch_id=$1',[batch.id])).rowCount,0);
        await configureFixedFeeNotices({call:(path,body)=>apiRequest(path,{identity:reviewer,method:'POST',body}),
        ok,reviewerKey,today,engagementId,reviewer,preparer});
        const reserve=desk.getByRole('button',{name:'Reserve finance provider export'});
        const receipt=desk.getByRole('region',{name:'Finance provider delivery'});
        const trigger=receipt.getByRole('button',{name:'Deliver to finance provider',exact:true});
        const recheck=desk.getByRole('button',{name:'Check provider reservation',exact:true});
        const batchPath='/api/v1/invoice-csv/batches/'+batch.id;
        const providerPath='/api/v1/invoice-csv/provider-exports';
        // An interrupted write can have no visible reservation yet. An empty read
        // must not re-enable either export path or silently repeat the write.
        await financePage.route('**'+providerPath,route=>route.abort(),{times:1});
        await reserve.click();
        await recheck.click();
        await desk.getByText('The provider reservation is still unverified. Check again before delivery.').waitFor();
        assert.equal(await reserve.count(),0);
        assert.equal(await trigger.count(),0);
        assert.equal(await desk.getByRole('button',{name:'Accept invoice CSV artifact'}).count(),0);
        await desk.getByRole('button',{name:'Close inspection',exact:true}).click();
        assert.equal(await recheck.count(),0);
        assert.equal((await pool.query('select 1 from invoice_provider_exports where batch_id=$1',[batch.id])).rowCount,0);
        await prepareReservation();
        const writes=[], reads=[];
        financePage.on('request',req=>{
          const path=new URL(req.url()).pathname;
          if(req.method()==='POST' && path.startsWith(providerPath)) writes.push(path);
          if(req.method()==='GET' && path===batchPath) reads.push(path);
        });
        const substituted=randomUUID();
        await financePage.route('**'+providerPath,async route=>{
          const response=await route.fetch();
          assert.equal(response.ok(),true);
          await route.fulfill({response,json:{...await response.json(),exportId:substituted}});
        },{times:1});
        await reserve.evaluate(el=>{el.click();el.click();});
        await trigger.or(recheck).first().waitFor();
        assert.equal(await trigger.count(),0,'A substituted provider receipt must never enable delivery');
        assert.equal(await reserve.count(),0);
        assert.equal(await desk.getByRole('button',{name:'Accept invoice CSV artifact'}).count(),0);
        assert.equal(await desk.getByLabel('Invoice export batch').isDisabled(),true);
        assert.equal(await desk.getByLabel('Invoice export engagement').isDisabled(),true);
        assert.equal((await desk.innerText()).includes(substituted),false);
        assert.deepEqual(reads,[batchPath]);
        await financePage.route('**'+batchPath,route=>route.abort(),{times:1});
        await recheck.click();
        await desk.getByText('The provider reservation is still unverified. Check again before delivery.').waitFor();
        assert.equal(await trigger.count(),0);
        await financePage.route('**'+batchPath,async route=>{
          const response=await route.fetch();
          const json=await response.json();
          json.batch.finalTransitionId=randomUUID();
          await route.fulfill({response,json});
        },{times:1});
        await recheck.click();
        await desk.getByText('The provider reservation is still unverified. Check again before delivery.').waitFor();
        assert.equal(await trigger.count(),0);
        await recheck.evaluate(el=>{el.click();el.click();});
        await trigger.waitFor();
        const reservation=(await pool.query('select id from invoice_provider_exports where batch_id=$1',[batch.id])).rows[0].id;
        await receipt.getByText('Provider reservation '+reservation+' · reserved').waitFor();
        assert.deepEqual(writes,[providerPath]);
        assert.deepEqual(reads,Array(4).fill(batchPath));
        assert.equal(await recheck.count(),0);
        console.log('Finance verified the actual approved batch after a substituted reservation, unavailable lookup and changed decision with one reservation and no delivery.');
        const sends=[];
        financePage.on('request',req=>{
          if(req.method()==='POST' && req.url().includes('/provider-exports')) sends.push(new URL(req.url()).pathname);
        });
        const review=financePage.getByRole('dialog',{name:/Review (provider delivery|delivery retry)/});
        const checkReview=async retry=>{
          await review.getByRole('heading',{name:retry?'Review delivery retry':'Review provider delivery'}).waitFor();
          const text=await review.innerText();
          for(const value of [reservation,batch.id,engagementId,scope.organizationId,scope.legalEntityId,
            preparer.username,preparer.role,order.currency,'12000']) assert.ok(text.includes(value),'Missing reviewed value '+value);
          if(retry) assert.match(text,/same reservation/);
          assert.ok(await review.evaluate(el=>el.scrollWidth<=el.clientWidth && el.offsetWidth<=innerWidth));
        };
        const confirm=review.getByRole('button',{name:'Confirm delivery',exact:true});
        await trigger.click();
        await checkReview(false);
        await financePage.keyboard.press('Escape');
        await review.waitFor({state:'hidden'});
        assert.equal(await trigger.evaluate(el=>el===document.activeElement),true);
        await financePage.setViewportSize({width:375,height:812});
        await trigger.click();
        await checkReview(false);
        await review.getByRole('button',{name:'Go back'}).click();
        await review.waitFor({state:'hidden'});
        await trigger.click();
        await checkReview(false);
        await financePage.evaluate(()=>window.dispatchEvent(new Event('workos:organization-scope-switch-requested')));
        await review.waitFor({state:'hidden'});
        assert.equal(sends.length,0);
        await financePage.reload();
        await inspect();
        await trigger.click();
        await checkReview(false);
        await financePage.evaluate(token=>sessionStorage.setItem('workos_api_token',token),randomUUID());
        await confirm.click();
        await review.waitFor({state:'hidden'});
        assert.equal(sends.length,0);
        await financePage.reload();
        await inspect();
        await trigger.click();
        await checkReview(false);
        await confirm.evaluate(el=>{el.click();el.click();});
        await desk.getByText('Provider delivery is unconfirmed. Retry the same reservation.').waitFor();
        const deliveryPath='/api/v1/invoice-csv/provider-exports/'+reservation+'/deliver';
        assert.deepEqual(sends,[deliveryPath]);
        await financePage.setViewportSize({width:1100,height:900});
        await pool.query("update employees set status='On Leave' where id=$1",[author]);
        try {
          await financePage.reload();
          await inspect();
          await receipt.getByText('Provider reservation '+reservation+' · unconfirmed').waitFor();
          const recover=receipt.getByRole('button',{name:'Retry provider delivery'});
          const confirmRetry=review.getByRole('button',{name:'Confirm retry',exact:true});
          await recover.click();
          await checkReview(true);
          assert.equal(sends.length,1);
          await confirmRetry.click();
          await desk.getByText('Provider receipt is still pending. Retry the same reservation.').waitFor();
          await recover.click();
          await checkReview(true);
          assert.equal(sends.length,2);
          await confirmRetry.click();
          await desk.getByRole('region',{name:'Verified invoice CSV'}).waitFor();
          assert.deepEqual(sends,[deliveryPath,deliveryPath,deliveryPath]);
          assert.equal(await recover.count(),0);
          assert.equal((await pool.query('select id from invoice_provider_exports where batch_id=$1',[batch.id])).rowCount,1);
          console.log('Finance provider review passed keyboard and narrow cancellation, scope and owner invalidation, double confirmation and original reservation recovery.');
          await receipt.getByText('Provider reservation '+reservation+' · accepted').waitFor();
          const confirmation=await attestFixedFeeInBrowser(financePage,engagementId,batch.id,'Synthetic provider settlement','Matched recovered installment receipt');
          const retained=(await confirmation.json()).confirmation;
          assert.equal((await orderEvidence()).ordersWithCommittedBalance, initialCommitted);
          assert.deepEqual(await balances(),[priorHeld,priorUsed+installmentUnits,priorRemaining-installmentUnits]);
          const artifacts=(await pool.query('select id,sha256 from invoice_csv_artifacts where batch_id=$1',[batch.id])).rows;
          assert.deepEqual(artifacts,[{id:retained.artifactId,sha256:retained.artifactSha256}]);
          assert.equal(retained.total,'12000');
          assert.deepEqual((await pool.query('select result from invoice_provider_attempts where export_id=$1 order by attempted_at',[reservation])).rows,
            [{result:'unconfirmed'},{result:'accepted'}]);
        } finally {
          await pool.query("update employees set status='Active' where id=$1",[author]);
        }
      } finally { await finance.context.close(); }
      await change(reviewer.role,[grant],false);
      assert.equal((await apiRequest(poPath,{identity:reviewer})).status,403);
      assert.equal((await pool.query('select 1 from invoice_draft_occupancies where item_id=$1 and batch_id=$2',[registered.itemId,batch.id])).rowCount,1);
    } finally {await browser.context.close();}
  } finally {
    for (const role of roles) for (const k of access) {
      const prior=saved.find(p=>p.role_name===role && p.permission_key===k);
      if(prior) await change(role,[k],prior.enabled);
      else await pool.query('delete from role_permissions where role_name=$1 and permission_key=$2',[role,k]);
    }
  }
}
