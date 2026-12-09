import {assertApprovalCompletionProjection,seedApprovalCompletionPolicy} from './support/approval-completion-channel-test.mjs';
import {assertCommercialApprovalRecords} from './support/commercial-approval-records-test.mjs';
import assert from 'node:assert/strict';
import {grantCommercialReviewDelegation,seedCommercialReviewDelegate,verifyDelegatedCommercialReviewTiming} from './support/commercial-review-delegation-test.mjs';
import {inspectDelegatedCommercialCorrection,linkCorrectionRecipients,seedRequiredCommercialCorrectionEmail,verifyCommercialCorrectionEmails} from './support/commercial-review-corrections-test.mjs';
import {randomUUID} from 'node:crypto';
import {runMigrations} from '../server/migration-runner.mjs';
import {processCommercialReviewStageNotices} from '../server/modules/commercial-drafting/review-stage-notices.mjs';
import {assertCommercialPromptIntent,seedCommercialPromptEmailPolicy} from './support/commercial-prompt-channels-test.mjs';
import {assertApprovalStageIntent,seedRequiredApprovalStageChannels} from './support/approval-stage-channels-test.mjs';
import {withCommercialDatabase,withCommercialMigrationsThrough,migrateCommercialDatabase,withCommercialApi,seedElapsedCommercialReviewStage,commercialFixture as f,closureReviewBlockers,closureReviewCounts} from './support/commercial-drafting-test.mjs';
import {amendmentTransition} from './support/commercial-amendments-test.mjs';
import {poReviewPermissions,seedPurchaseOrderReview,setupReviewOrders} from './support/purchase-order-review-test.mjs';
import {assertCommercialPolicyAudit} from './support/commercial-review-state-audit-test.mjs';
import {assertStagedSourceReviewAudit,withMissingStagedReviewWitness} from './support/staged-source-review-audit-test.mjs';

import {expectedMigrationsFrom} from './support/expected-migrations.mjs';

const migration='152_wos06_purchase_order_release_reviews';
const inbox='/api/v1/work-approvals/inbox';
const ok=(response,status)=>{
  assert.equal(response.status,status,JSON.stringify(response.body));
  return response.body;
};
const account=identity=>({userId:identity.id,role:identity.role});

await withCommercialDatabase(async({pool,databaseUrl})=>{
  await withCommercialMigrationsThrough(151,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
  const {identities,today}=await seedPurchaseOrderReview(pool);
  const {manager:author,reader:owner,denied:first}=identities;
  await linkCorrectionRecipients(pool,author,owner);
  const second={id:randomUUID(),username:'synthetic-order-second-reviewer',role:first.role};
  await pool.query("insert into users(id,username,email,status) values($1,$2,$2||'@example.test','Active')",[second.id,second.username]);
  await pool.query('insert into user_roles(user_id,role_id) select $1,id from roles where name=$2',[second.id,second.role]);
  await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active)values($1,$2,$3,true)',[second.id,f.organizationId,f.legalEntityId]);
  await pool.query('insert into user_permission_grants(user_id,permission_key) select $1,unnest($2::text[])',[second.id,poReviewPermissions.denied]);

  await withCommercialApi({databaseUrl,identities,onServerError:s=>process.stderr.write(s)},async({request})=>{
    const {create,pin,contract}=await setupReviewOrders(request,'SYN-PO-REVIEW');
    const closure=closureReviewCounts(request,'Contract',contract.id,'PurchaseOrder');
    const blockers=closureReviewBlockers(pool,'PurchaseOrder',{contractId:contract.id});
    const legacy=await create('OLD'), po=await create('GOV'), other=await create('OTHER');
    const external={contractVersionId:pin,approvalReference:'SYN-EXTERNAL-PO',reason:'Synthetic external review'};
    const post=(route,body,identity=author)=>request(route,{method:'POST',body,identity});
    const legacyRelease=()=>post(`/purchase-orders/${legacy.id}/release`,external,first);
    const releaseAudit=async()=>(await pool.query(`select organization_id,legal_entity_id,user_id,active_role,
      source,action,entity_type,entity_id,correlation_id,operation_id,old_value,new_value
      from audit_logs where module='Commercial Drafting' and action='Release' and entity_id=$1`,[legacy.id])).rows;
    await pool.query(`create function refuse_legacy_po_release_audit() returns trigger language plpgsql as $$
      begin
        if new.module='Commercial Drafting' and new.action='Release' then new.new_value:=new.new_value-'status'; end if;
        return new;
      end $$;
      create trigger refuse_legacy_po_release_audit before insert on audit_logs
      for each row execute function refuse_legacy_po_release_audit()`);
    try {
      ok(await legacyRelease(),503);
      assert.equal(ok(await request(`/purchase-orders/${legacy.id}/release`),200).release,null);
      assert.deepEqual(await releaseAudit(),[]);
    } finally {
      await pool.query(`drop trigger refuse_legacy_po_release_audit on audit_logs;
        drop function refuse_legacy_po_release_audit()`);
    }
    const legacyWrite=await legacyRelease();
    const legacyReceipt=ok(legacyWrite,201);
    const expectedReleaseAudit=[{
      organization_id:f.organizationId,legal_entity_id:f.legalEntityId,user_id:first.id,active_role:first.role,
      source:'Web',action:'Release',entity_type:'Purchase Order',entity_id:legacy.id,
      correlation_id:legacyWrite.response.headers.get('x-correlation-id'),
      operation_id:legacyWrite.response.headers.get('x-operation-id'),
      old_value:{status:'Draft'},new_value:{status:'Released',purchaseOrderId:legacy.id},
    }];
    assert.deepEqual(await releaseAudit(),expectedReleaseAudit);
    const {rows:[retainedLegacyRelease]}=await pool.query(`select p.contract_version_id,r.approval_reference,r.reason
      from commercial_purchase_order_releases r join commercial_purchase_orders p on p.id=r.purchase_order_id
      where r.purchase_order_id=$1`,[legacy.id]);
    assert.deepEqual(retainedLegacyRelease,{
      contract_version_id:external.contractVersionId,approval_reference:external.approvalReference,reason:external.reason,
    });
    assert.deepEqual((await withCommercialMigrationsThrough(152,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}))).applied,[migration]);
    assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom(migration).slice(1));
    assert.deepEqual((await migrateCommercialDatabase(pool)).applied,[]);
    await seedRequiredApprovalStageChannels(pool,author.id);
    await seedRequiredCommercialCorrectionEmail(pool,author);
    await seedApprovalCompletionPolicy(pool,author.id);
    await seedCommercialPromptEmailPolicy(pool,author.id);
    assert.deepEqual(ok(await legacyRelease(),201),legacyReceipt);
    assert.deepEqual(await releaseAudit(),expectedReleaseAudit);
    assert.equal((await pool.query("select count(*)::int n from role_permissions where permission_key='commercial.purchase_order_reviews.configure'")).rows[0].n,0);
    await pool.query("insert into user_permission_grants(user_id,permission_key)values($1,'commercial.purchase_order_reviews.configure')",[author.id]);
    const base=`/purchase-orders/${po.id}`, path=`${base}/release-reviews`;
    const policy={expectedPolicyId:null,effectiveFrom:today,enabled:true,owner:account(owner),stages:[account(first),account(second)],stageDueMinutes:30,stageNotices:{locale:'en',reminderLeadMinutes:10,escalation:account(owner)},reason:'Synthetic prospective order control'};
    ok(await post(`${path}/policy`,policy,first),403);
    ok(await post(`${path}/policy`,{...policy,stages:[account(owner)]}),403);
    const configuredResponse=await post(`${path}/policy`,policy);
    const configured=ok(configuredResponse,201).id;
    await assertCommercialPolicyAudit(pool,'Configure Purchase Order Review',author,configuredResponse.response,
      {before:null,after:{policyId:configured,version:1,effectiveFrom:today,enabled:true,stageCount:2}});
    assert.equal(ok(await request(`${base}/release`),200).reviewRequired,true);
    assert.equal(ok(await post(`${base}/release`,external,first),409).error.code,'PURCHASE_ORDER_REVIEW_REQUIRED');
    const direct=await pool.connect();
    try {
      await direct.query('begin');
      await direct.query("select set_config('workos.po_release_operation','synthetic-release-guard',true)");
      await assert.rejects(direct.query(`insert into commercial_purchase_order_releases
        (purchase_order_id,organization_id,legal_entity_id,actor_id,active_role,approval_reference,reason,operation_id)
        values($1,$2,$3,$4,$5,'SYN-RELEASE','Synthetic guard check','synthetic-release-guard')`,[po.id,f.organizationId,f.legalEntityId,first.id,first.role]),{code:'POR04'});
    } finally {await direct.query('rollback');direct.release();}
    ok(await request(path,{scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}}),403);
    const delegate=await seedCommercialReviewDelegate(pool,first.role,poReviewPermissions.denied);
    const {delegation}=await grantCommercialReviewDelegation(request,first,delegate,[configured]);
    const proposal={draftId:randomUUID(),expectedPolicyId:configured,contractVersionId:pin,reason:'Synthetic exact order release proposal'};
    const draft=ok(await post(path,proposal),201), route=`${path}/${draft.id}`;
    assert.deepEqual(ok(await post(path,proposal),201),draft);
    assert.equal(draft.terms.value,'7500.4500');
    assert.deepEqual(ok(await request(path,{identity:first}),200).drafts,[]);
    const notices=async identity=>ok(await request(inbox,{identity}),200).notifications.filter(item=>item.kind==='purchase-order-review');
    const prompt=(await notices(owner)).find(item=>item.draftId===draft.id);
    assert.equal(prompt.eventId,`purchase-order-review/${draft.id}/draft/commercial.approval_required/${encodeURIComponent(prompt.operationId)}`);
    assert.deepEqual(prompt.reasons,['commercial_change_owner']);
    await assertCommercialPromptIntent(pool,prompt,owner.id,'PurchaseOrder');
    assert(!JSON.stringify(prompt).includes(draft.terms.value));
    const ownerInbox=ok(await request(inbox,{identity:owner}),200);
    const acknowledgement=ok(await post(`${inbox}/${prompt.id}/read`,{expectedOwnerKey:ownerInbox.ownerKey},owner),200);
    assert(acknowledgement.notification.readAt);
    assert(!(await notices(second)).some(item=>item.draftId===draft.id));
    await assert.rejects(pool.query(`insert into budget_approval_transitions(draft_id,sequence,outcome,request_id,operation_id,actor_id,active_role,reason)
      values($1,0,'Submitted',$2,'synthetic-direct',$3,$4,'Synthetic bypass')`,[draft.id,randomUUID(),author.id,author.role]),{code:'BAP01'});

    const propose=async(id)=>{
      const command={requestId:randomUUID()};
      ok(await post(`${id}/submit`,command,owner),403);
      const started=ok(await post(`${id}/submit`,command),201);
      assert.equal(started.stageDeadline?.stage,0);
      assert.equal(started.stageDeadline?.overdue,false);
      assert.equal(ok(await post(`${id}/submit`,command),201).stageDeadline?.dueAt,started.stageDeadline.dueAt);
    };
    const decide=(id,expectedStage,outcome,identity)=>post(`${id}/decide`,{requestId:randomUUID(),expectedStage,outcome,reason:'Synthetic independent decision'},identity);
    await propose(route);
    const finalizer={id:randomUUID(),username:'synthetic-order-finalizer',role:first.role};
    await pool.query("insert into users(id,username,email,status) values($1,$2,$2||'@example.test','Active')",
      [finalizer.id,finalizer.username]);
    await pool.query('insert into user_roles(user_id,role_id) select $1,id from roles where name=$2',[finalizer.id,finalizer.role]);
    await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,true)',
      [finalizer.id,f.organizationId,f.legalEntityId]);
    await pool.query('insert into user_permission_grants(user_id,permission_key) select $1,unnest($2::text[])',
      [finalizer.id,['commercial.contracts.view','commercial.contracts.manage','commercial.purchase_orders.release']]);
    assert.deepEqual(await closure(first),{pending:1,awaitingApplication:0});
    assert.deepEqual(await closure(finalizer),{pending:0,awaitingApplication:0});
    assert.deepEqual(await blockers(finalizer),['awaitingDecision'],'the preflight covers reviews outside the finalizer inbox');
    const overdueDraft=await seedElapsedCommercialReviewStage(pool,draft.id,author,31);
    assert.equal(ok(await decide(`${path}/${overdueDraft}`,0,'Rejected',first),201).status,'Rejected');
    await processCommercialReviewStageNotices(pool);
    const overdue=(await notices(first)).find(n=>n.draftId===overdueDraft&&n.eventKey==='approval.overdue_or_escalated');
    const escalated=(await notices(owner)).find(n=>n.draftId===overdueDraft&&n.eventKey==='approval.overdue_or_escalated');
    assert.deepEqual(overdue.reasons,['current_stage_approver']);
    assert.deepEqual(escalated.reasons,['escalation_target']);
    assert.equal(escalated.eventId,overdue.eventId);
    assert.notEqual(escalated.id,overdue.id);
    await assertApprovalStageIntent(pool,overdue,first.id,'PurchaseOrder');
    await assertApprovalStageIntent(pool,escalated,owner.id,'PurchaseOrder');
    assert.deepEqual(ok(await request(path+'?overdueOnly=true',{identity:first}),200).drafts,[]);
    assert.equal((await notices(first)).filter(n=>n.draftId===draft.id&&n.eventKey==='approval.action_required').length,1);
    await verifyDelegatedCommercialReviewTiming(pool,{request,draftId:draft.id,reviewer:first,delegate,sourceKind:'PurchaseOrder',escalation:owner});
    ok(await decide(route,1,'Approved',second),409);
    ok(await decide(route,0,'Approved',author),403);
    assert.equal(ok(await request(path,{identity:delegate}),200).drafts.find(row=>row.id===draft.id)?.canDecide,true);
    const delegated=ok(await decide(route,0,'Approved',delegate),201);
    assert.equal(delegated.stage,1);
    assert.equal(delegated.delegations[0].delegationId,delegation.id);
    assert.equal(delegated.history.at(-1).actorId,delegate.id);
    assert.equal(delegated.history.at(-1).delegationBindingId,delegated.delegations[0].id);
    ok(await post(`${route}/release`,{reason:'Synthetic premature release'},first),409);
    await pool.query('update user_organization_scopes set active=false where user_id=$1',[owner.id]);
    ok(await decide(route,1,'Rejected',second),403);
    await pool.query('update user_organization_scopes set active=true where user_id=$1',[owner.id]);
    const reject={requestId:randomUUID(),expectedStage:1,outcome:'Rejected',reason:'Synthetic correction required'};
    await pool.query(`create function fail_synthetic_po_correction_notice() returns trigger language plpgsql as $$ begin
      if new.event_key='approval.rejected_or_correction_required' then raise exception 'Synthetic delivery failure'; end if;
      return new; end $$;
      create trigger fail_synthetic_po_correction_notice before insert on po_release_review_notices
        for each row execute function fail_synthetic_po_correction_notice()`);
    ok(await post(`${route}/decide`,reject,second),503);
    assert.equal(ok(await request(path,{identity:second}),200).drafts[0].stage,1);
    assert(!(await notices(owner)).some(item=>item.draftId===draft.id&&item.eventKey==='approval.rejected_or_correction_required'));
    await pool.query('drop trigger fail_synthetic_po_correction_notice on po_release_review_notices');
    assert.equal(ok(await post(`${route}/decide`,reject,second),201).status,'Rejected');
    assert.equal(ok(await post(`${route}/decide`,reject,second),201).status,'Rejected');
    const correction=(await notices(owner)).find(item=>item.draftId===draft.id&&item.eventKey==='approval.rejected_or_correction_required');
    assert.equal(correction.transitionSequence,2);
    assert.equal((await notices(author)).find(item=>item.eventId===correction.eventId).eventKey,correction.eventKey);
    const delegatedDraft=ok(await post(path,{...proposal,draftId:randomUUID()}),201);
    const delegatedRoute=`${path}/${delegatedDraft.id}`;
    await propose(delegatedRoute);
    const rejectCommand={requestId:randomUUID(),expectedStage:0,outcome:'Rejected',reason:'Synthetic delegated release correction'};
    const rejectAsDelegate=()=>post(`${delegatedRoute}/decide`,rejectCommand,delegate);
    const returned=ok(await rejectAsDelegate(),201);
    assert.deepEqual(ok(await rejectAsDelegate(),201).history,returned.history);
    const deliveryIds=await inspectDelegatedCommercialCorrection(pool,{request,review:returned,source:'PurchaseOrder',author,owner,delegate,grant:delegation});
    await verifyCommercialCorrectionEmails(pool,{databaseUrl,identities,deliveryIds});
    ok(await post(`${route}/release`,{reason:'Synthetic rejected release'},first),409);

    const replacement=ok(await post(path,{...proposal,draftId:randomUUID()}),201);
    const replacementRoute=`${path}/${replacement.id}`;
    await propose(replacementRoute);
    ok(await decide(replacementRoute,0,'Approved',first),201);
    assert.equal(ok(await decide(replacementRoute,1,'Approved',second),201).status,'Approved');
    assert.deepEqual(await closure(finalizer),{pending:0,awaitingApplication:1});
    assert.deepEqual(await blockers(finalizer),['approvedAwaitingApplication']);
    await assertApprovalCompletionProjection(pool,'PurchaseOrder');
    assert.equal(ok(await request(`${base}/release`),200).release,null);
    ok(await post(`/purchase-orders/${other.id}/release-reviews/${replacement.id}/release`,{reason:'Synthetic wrong order'},first),404);
    const release=()=>post(replacementRoute+'/release',{reason:'Synthetic controlled release'},first);
    ok(await withMissingStagedReviewWitness(pool,release),409);
    assert.equal(ok(await request(base+'/release'),200).release,null);
    const releaseWrite=await release();
    const released=ok(releaseWrite,201);
    assert.deepEqual(await closure(finalizer),{pending:0,awaitingApplication:0});
    assert.deepEqual(await blockers(finalizer),[]);
    assert.equal(released.release.approvalReference,replacement.id);
    assert.deepEqual(ok(await release(),201),released);
    await assertCommercialApprovalRecords(pool,request,{path,identity:author,kind:'PurchaseOrder',sourceId:po.id,
      states:[[delegatedDraft.id,'Rejected'],[replacement.id,'Applied']]});
    await assertStagedSourceReviewAudit(pool,{scope:f,label:'Purchase Order Review',draftId:replacement.id,
      sourceId:po.id,policyId:configured,proposer:author,
      applied:{id:po.id,actor:first,headers:releaseWrite.response.headers}});
    assert.equal((await pool.query('select release_review_id from commercial_purchase_order_releases where purchase_order_id=$1',[po.id])).rows[0].release_review_id,replacement.id);
    assert.equal(ok(await request(`${base}/balance`,{identity:first}),200).remaining,'7500.4500');

    const otherPath=`/purchase-orders/${other.id}/release-reviews`;
    const otherPolicy=ok(await post(`${otherPath}/policy`,policy),201).id;
    const staleDraft=ok(await post(otherPath,{...proposal,expectedPolicyId:otherPolicy,draftId:randomUUID()}),201);
    await propose(`${otherPath}/${staleDraft.id}`);
    await amendmentTransition(request,'Contract',contract.id,1,pin,'On Hold');
    ok(await decide(`${otherPath}/${staleDraft.id}`,0,'Approved',first),409);
    await amendmentTransition(request,'Contract',contract.id,2,pin);
    const staleRoute=`${otherPath}/${staleDraft.id}`;
    ok(await decide(staleRoute,0,'Approved',first),409);
    assert.deepEqual(await blockers(finalizer),['needsRevalidation']);
    const pending=ok(await request(otherPath),200).drafts.find(row=>row.id===staleDraft.id);
    assert.equal(pending.canWithdraw,true);
    const withdrawn=ok(await post(staleRoute+'/withdrawals',{requestId:randomUUID(),expectedPolicyId:otherPolicy,
      expectedStage:0,reason:'Synthetic stale purchase order contract pin'}),201);
    assert.equal(withdrawn.status,'Withdrawn');
    assert.equal(withdrawn.withdrawal.actorId,author.id);
    assert.deepEqual(withdrawn.history,pending.history);
    assert.deepEqual(await blockers(finalizer),[]);
    assert.equal(ok(await request(`${base}/balance`,{identity:first}),200).remaining,'7500.4500');
  });
});
console.log('Purchase order release review passed populated upgrade, legacy replay, exact scope and terms, two stages, rejection, notices, independent release, and stale contract checks.');
