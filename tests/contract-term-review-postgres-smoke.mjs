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
import {addUtcDays,amendmentWorkspace,seedApplicableAmendmentVersion} from './support/commercial-amendments-test.mjs';
import {termReviewPermissions,seedContractTermReview,grantContractTermReviewPermissions,setupTermReviewContract} from './support/contract-term-review-test.mjs';
import {assertCommercialPolicyAudit} from './support/commercial-review-state-audit-test.mjs';
import {assertStagedSourceReviewAudit,withMissingStagedReviewWitness} from './support/staged-source-review-audit-test.mjs';

import {expectedMigrationsFrom} from './support/expected-migrations.mjs';

const migration='153_wos06_contract_term_reviews';
const inbox='/api/v1/work-approvals/inbox';
const check=(response,status)=>{
  assert.equal(response.status,status,JSON.stringify(response.body));
  return response.body;
};
const account=identity=>({userId:identity.id,role:identity.role});

await withCommercialDatabase(async({pool,databaseUrl})=>{
  await withCommercialMigrationsThrough(152,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
  const {identities,today}=await seedContractTermReview(pool);
  const {manager:author,reader:owner,denied:first}=identities;
  await linkCorrectionRecipients(pool,author,owner);
  const second={id:randomUUID(),username:'synthetic-contract-second-reviewer',role:first.role};
  await pool.query("insert into users(id,username,email,status) values($1,$2,$2||'@example.test','Active')",[second.id,second.username]);
  await pool.query('insert into user_roles(user_id,role_id) select $1,id from roles where name=$2',[second.id,second.role]);
  await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,true)',[second.id,f.organizationId,f.legalEntityId]);
  await withCommercialApi({databaseUrl,identities,onServerError:s=>process.stderr.write(s)},async({request})=>{
    const {contract,revision}=await setupTermReviewContract(request,'SYN-TERM-REVIEW',today);
    const legacy=await setupTermReviewContract(request,'SYN-TERM-LEGACY',today);
    const get=(path,identity=author)=>request(path,{identity});
    const post=(path,body,identity=author)=>request(path,{method:'POST',body,identity});
    const base=`/contracts/${contract.id}`, path=`${base}/term-reviews`;
    const closure=closureReviewCounts(request,'Contract',contract.id,'ContractTerms');
    const blockers=closureReviewBlockers(pool,'ContractTerms',{contractId:contract.id});
    const at=async date=>check(await get(`/workspace?asOf=${date}`),200).contracts.find(row=>row.id===contract.id);
    const prior=contract.versions[0];
    assert.deepEqual((await withCommercialMigrationsThrough(153,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}))).applied,[migration]);
    const withdrawalMigration='223_wos06_commercial_review_withdrawal';
    assert.deepEqual((await withCommercialMigrationsThrough(222,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}))).applied,
      expectedMigrationsFrom(migration).slice(1,-expectedMigrationsFrom(withdrawalMigration).length));
    await seedRequiredApprovalStageChannels(pool,author.id);
    await seedRequiredCommercialCorrectionEmail(pool,author);
    await seedApprovalCompletionPolicy(pool,author.id);
    await seedCommercialPromptEmailPolicy(pool,author.id);
    assert.equal((await pool.query("select count(*)::int n from role_permissions where permission_key like 'commercial.contract_term_reviews.%'")).rows[0].n,0);
    await grantContractTermReviewPermissions(pool,identities);
    await pool.query('insert into user_permission_grants(user_id,permission_key) select $1,unnest($2::text[])',[second.id,termReviewPermissions.denied]);
    assert.equal(check(await post(`/contracts/${legacy.contract.id}/versions`,legacy.revision),201).latestVersion,2);
    assert.deepEqual(check(await get(base),200).versions,[prior]);
    const policy={expectedPolicyId:null,effectiveFrom:today,enabled:true,owner:account(owner),stages:[account(first),account(second)],stageDueMinutes:30,stageNotices:{locale:'en',reminderLeadMinutes:10,escalation:account(owner)},reason:'Synthetic effective contract control'};
    check(await post(`${path}/policy`,policy,first),403);
    check(await post(`${path}/policy`,{...policy,stages:[account(owner)]}),403);
    const configured=await post(`${path}/policy`,policy);
    const policyId=check(configured,201).id;
    const initialAuditState={policyId,version:1,effectiveFrom:today,enabled:true,stageCount:2};
    const policyAudit=(response,expected)=>assertCommercialPolicyAudit(pool,'Configure Contract Term Review',author,response.response,expected);
    const initialAudit=await policyAudit(configured,{before:null,after:initialAuditState});
    assert.equal(initialAudit.reason,'See the protected review record.');
    assert.equal(initialAudit.new_value.stageDueMinutes,30);
    assert.equal(check(await get(base),200).termReviewPolicyId,policyId);
    assert.equal(check(await post(`${base}/versions`,revision),409).error.code,'CONTRACT_TERM_REVIEW_REQUIRED');
    await assert.rejects(seedApplicableAmendmentVersion(pool,author,contract,revision.effectiveFrom),{code:'CTR04'});
    check(await request(path,{scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}}),403);
    const delegate=await seedCommercialReviewDelegate(pool,first.role,termReviewPermissions.denied);
    const {delegation}=await grantCommercialReviewDelegation(request,first,delegate,[policyId]);
    const proposal={draftId:randomUUID(),expectedPolicyId:policyId,revision};
    check(await post(path,{...proposal,revision:{...revision,installments:[{dueOn:revision.effectiveFrom,amount:'21.0000'}]}}),422);
    check(await withMissingStagedReviewWitness(pool,()=>post(path,proposal)),409);
    assert.equal((await pool.query('select id from budget_approval_drafts where id=$1',[proposal.draftId])).rowCount,0);
    const draft=check(await post(path,proposal),201);
    assert.deepEqual(await closure(author),{pending:0,awaitingApplication:0},'unsubmitted proposals do not enter closure counts');
    assert.deepEqual(await blockers(author),[]);
    assert.deepEqual(check(await post(path,proposal),201),draft);
    assert.equal(draft.terms.value,revision.value);
    assert.equal(draft.previousTerms.id,prior.id);
    assert.deepEqual(check(await get(path,first),200).drafts,[]);
    const notices=async identity=>check(await get(inbox,identity),200).notifications.filter(n=>n.kind==='contract-term-review');
    const notice=(await notices(owner)).find(n=>n.draftId===draft.id);
    assert.equal(notice.eventId,`contract-term-review/${draft.id}/draft/commercial.approval_required/${encodeURIComponent(notice.operationId)}`);
    assert.deepEqual(notice.reasons,['commercial_change_owner']);
    await assertCommercialPromptIntent(pool,notice,owner.id,'ContractTerms');
    assert(!JSON.stringify(notice).includes(revision.value));
    const ownerInbox=check(await get(inbox,owner),200);
    assert(check(await post(`${inbox}/${notice.id}/read`,{expectedOwnerKey:ownerInbox.ownerKey},owner),200).notification.readAt);
    const route=`${path}/${draft.id}`;
    const submit=async route=>{
      const command={requestId:randomUUID()};
      check(await post(`${route}/submit`,command,owner),403);
      const started=check(await post(`${route}/submit`,command),201);
      assert.equal(started.stageDeadline?.stage,0);
      assert.equal(started.stageDeadline?.overdue,false);
      assert.equal(check(await post(`${route}/submit`,command),201).stageDeadline?.dueAt,started.stageDeadline.dueAt);
      return started;
    };
    const decision=async(route,stage,outcome,who,status=201,requestId=randomUUID())=>
      check(await post(`${route}/decide`,{requestId,expectedStage:stage,outcome,reason:'Synthetic independent decision'},who),status);
    check(await withMissingStagedReviewWitness(pool,()=>post(route+'/submit',{requestId:randomUUID()})),409);
    assert.equal((await pool.query('select sequence from budget_approval_transitions where draft_id=$1',[draft.id])).rowCount,0);
    await submit(route);
    check(await withMissingStagedReviewWitness(pool,()=>post(route+'/decide',{
      requestId:randomUUID(),expectedStage:0,outcome:'Approved',reason:'Synthetic audit refusal',
    },first)),409);
    assert.deepEqual((await pool.query('select sequence from budget_approval_transitions where draft_id=$1',[draft.id])).rows,[{sequence:0}]);
    assert.deepEqual(await blockers(author),['awaitingDecision']);
    assert.deepEqual(await blockers(owner),null,'contract viewing alone cannot inspect this preflight category');
    assert.deepEqual(await closureReviewBlockers(pool,'ContractTerms',{contractId:legacy.contract.id})(author),[]);
    for (const participant of [author,owner,first,delegate])
      assert.deepEqual(await closure(participant),{pending:1,awaitingApplication:0});
    assert.deepEqual(await closureReviewCounts(request,'Contract',legacy.contract.id,'ContractTerms')(author),
      {pending:0,awaitingApplication:0},'a different contract cannot inherit the proposal');
    const overdueDraft=await seedElapsedCommercialReviewStage(pool,draft.id,author,31);
    await processCommercialReviewStageNotices(pool);
    const overdue=(await notices(first)).find(n=>n.draftId===overdueDraft&&n.eventKey==='approval.overdue_or_escalated');
    const escalated=(await notices(owner)).find(n=>n.draftId===overdueDraft&&n.eventKey==='approval.overdue_or_escalated');
    assert.deepEqual(overdue.reasons,['current_stage_approver']);
    assert.deepEqual(escalated.reasons,['escalation_target']);
    assert.equal(escalated.eventId,overdue.eventId);
    assert.notEqual(escalated.id,overdue.id);
    await assertApprovalStageIntent(pool,overdue,first.id,'ContractTerms');
    await assertApprovalStageIntent(pool,escalated,owner.id,'ContractTerms');
    assert.equal((await notices(first)).filter(n=>n.draftId===draft.id&&n.eventKey==='approval.action_required').length,1);
    await verifyDelegatedCommercialReviewTiming(pool,{request,draftId:draft.id,reviewer:first,delegate,sourceKind:'ContractTerms',escalation:owner});
    await decision(route,1,'Approved',second,409);
    assert.equal(check(await get(path,delegate),200).drafts.find(row=>row.id===draft.id)?.canDecide,true);
    const delegated=await decision(route,0,'Approved',delegate);
    assert.equal(delegated.stage,1);
    assert.equal(delegated.delegations[0].delegationId,delegation.id);
    assert.equal(delegated.history.at(-1).actorId,delegate.id);
    assert.equal(delegated.history.at(-1).delegationBindingId,delegated.delegations[0].id);
    check(await post(`${route}/publish`,{}),409);
    await pool.query(`create function synthetic_fail_contract_notice() returns trigger language plpgsql as $$ begin
      if new.event_key='approval.rejected_or_correction_required' then raise exception 'Synthetic notice delivery failure'; end if;
      return new; end $$;
      create trigger synthetic_fail_contract_notice before insert on contract_term_review_notices
      for each row execute function synthetic_fail_contract_notice()`);
    const retry= randomUUID();
    await decision(route,1,'Rejected',second,503,retry);
    assert.equal(check(await get(path,second),200).drafts[0].stage,1);
    await pool.query('drop trigger synthetic_fail_contract_notice on contract_term_review_notices');
    assert.equal((await decision(route,1,'Rejected',second,201,retry)).status,'Rejected');
    assert.equal((await decision(route,1,'Rejected',second,201,retry)).status,'Rejected');
    const correction=(await notices(owner)).find(n=>n.draftId===draft.id&&n.eventKey==='approval.rejected_or_correction_required');
    assert.equal(correction.transitionSequence,2);
    assert((await notices(author)).some(n=>n.eventId===correction.eventId));
    const delegatedDraft=check(await post(path,{...proposal,draftId:randomUUID(),
      revision:{...revision,billingTerms:'Synthetic terms for delegated correction'}}),201);
    const delegatedRoute=`${path}/${delegatedDraft.id}`;
    await submit(delegatedRoute);
    const correctionRequest=randomUUID();
    const returned=await decision(delegatedRoute,0,'Rejected',delegate,201,correctionRequest);
    assert.deepEqual((await decision(delegatedRoute,0,'Rejected',delegate,201,correctionRequest)).history,returned.history);
    await assertStagedSourceReviewAudit(pool,{scope:f,label:'Contract Term Review',draftId:delegatedDraft.id,
      sourceId:contract.id,policyId,proposer:author});
    const deliveryIds=await inspectDelegatedCommercialCorrection(pool,{request,review:returned,source:'ContractTerms',author,owner,delegate,grant:delegation});
    await verifyCommercialCorrectionEmails(pool,{databaseUrl,identities,deliveryIds});
    check(await post(`${route}/publish`,{}),409);
    const exact={...revision,installments:[{dueOn:revision.effectiveFrom,amount:revision.value}]};
    const replacement=check(await post(path,{...proposal,draftId:randomUUID(),revision:exact}),201);
    const approvedRoute=`${path}/${replacement.id}`;
    const competing=check(await post(path,{...proposal,draftId:randomUUID(),revision:{...revision,billingTerms:'Synthetic competing terms'}}),201);
    const competingRoute=`${path}/${competing.id}`;
    const submittedCompeting=await submit(competingRoute);
    assert.equal(submittedCompeting.canWithdraw,undefined);
    assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom(withdrawalMigration));
    assert.deepEqual((await migrateCommercialDatabase(pool)).applied,[]);
    const upgraded=check(await get(path),200).drafts.find(row=>row.id===competing.id);
    assert.deepEqual(upgraded.history,submittedCompeting.history);
    assert.equal(upgraded.canWithdraw,true);
    await assertCommercialApprovalRecords(pool,request,{path,identity:author,kind:'ContractTerms',sourceId:contract.id,
      states:[[competing.id,'Pending'],[delegatedDraft.id,'Rejected']]});
    const withdraw={requestId:randomUUID(),expectedPolicyId:policyId,expectedStage:0,reason:'Synthetic superseded contract proposal'};
    await submit(approvedRoute);
    await decision(approvedRoute,0,'Approved',first);
    assert.equal((await decision(approvedRoute,1,'Approved',second)).status,'Approved');
    assert.equal((await closure(author)).awaitingApplication,1);
    assert.deepEqual(await blockers(author),['approvedAwaitingApplication','awaitingDecision']);
    check(await post(approvedRoute+'/withdrawals',withdraw),409);
    assert.deepEqual(await blockers(author),['approvedAwaitingApplication','awaitingDecision']);
    await assertApprovalCompletionProjection(pool,'ContractTerms');
    assert.equal(check(await get(base),200).latestVersion,1);
    assert.equal((await at(revision.effectiveFrom)).currentTerms.id,prior.id);
    check(await post(`${approvedRoute}/publish`,{},owner),403);
    const publish=()=>post(approvedRoute+'/publish',{});
    check(await withMissingStagedReviewWitness(pool,publish),409);
    assert.equal(check(await get(base),200).latestVersion,1);
    assert.equal((await pool.query('select id from commercial_contract_versions where term_review_id=$1',[replacement.id])).rowCount,0);
    const publication=await publish();
    const receipt=check(publication,201);
    assert.equal((await closure(author)).awaitingApplication,0);
    assert.deepEqual(await blockers(author),['needsRevalidation']);
    assert.deepEqual(check(await publish(),201),receipt);
    await assertStagedSourceReviewAudit(pool,{scope:f,label:'Contract Term Review',draftId:replacement.id,
      sourceId:contract.id,policyId,proposer:author,
      applied:{id:receipt.publishedVersionId,actor:author,headers:publication.response.headers}});
    const published=check(await get(base),200);
    assert.equal(published.latestVersion,2);
    assert.equal(published.versions[0].id,receipt.publishedVersionId);
    assert.equal(published.versions[0].value,revision.value);
    assert.deepEqual(published.versions[0].installments,exact.installments);
    assert.deepEqual(published.versions[1],prior);
    assert.equal((await at(today)).currentTerms.id,prior.id);
    assert.equal((await at(revision.effectiveFrom)).currentTerms.id,receipt.publishedVersionId);
    await decision(competingRoute,0,'Approved',first,409);
    check(await post(competingRoute+'/withdrawals',{...withdraw,expectedPolicyId:randomUUID()}),409);
    check(await post(competingRoute+'/withdrawals',{...withdraw,expectedStage:1}),409);
    check(await post(competingRoute+'/withdrawals',withdraw,first),403);
    check(await post(`/contracts/${legacy.contract.id}/term-reviews/${competing.id}/withdrawals`,withdraw),404);
    await pool.query(`create function refuse_commercial_withdrawal_witness() returns trigger language plpgsql as $$
      begin new.new_value:=new.new_value-'withdrawalId'; return new; end $$;
      create trigger refuse_commercial_withdrawal_witness before insert on audit_logs for each row
      when (new.action='Withdraw Commercial Review') execute function refuse_commercial_withdrawal_witness()`);
    try {
      check(await post(competingRoute+'/withdrawals',withdraw),409);
      assert.equal((await pool.query('select id from commercial_review_withdrawals where draft_id=$1',[competing.id])).rowCount,0);
      assert.deepEqual(await blockers(author),['needsRevalidation']);
    } finally {
      await pool.query('drop trigger refuse_commercial_withdrawal_witness on audit_logs; drop function refuse_commercial_withdrawal_witness()');
    }
    const withdrawReview=()=>post(competingRoute+'/withdrawals',withdraw);
    const [firstWithdrawal,replayed]=await Promise.all([withdrawReview(),withdrawReview()]);
    const withdrawn=check(firstWithdrawal,201);
    assert.deepEqual(check(replayed,201),withdrawn);
    assert.equal(withdrawn.status,'Withdrawn');
    assert.equal(withdrawn.stage,null);
    assert.equal(withdrawn.stageDeadline,undefined);
    assert.equal(withdrawn.canDecide,false);
    assert.deepEqual(withdrawn.history,submittedCompeting.history);
    assert.equal(withdrawn.withdrawal.reason,withdraw.reason);
    assert.equal(withdrawn.withdrawal.actorId,author.id);
    assert.equal(withdrawn.withdrawal.activeRole,author.role);
    assert.equal(withdrawn.withdrawal.requestId,withdraw.requestId);
    check(await post(competingRoute+'/withdrawals',{...withdraw,reason:'Synthetic mismatched replay'}),409);
    await decision(competingRoute,0,'Approved',first,409);
    const {rows:audits}=await pool.query(`select user_id,active_role,reason,old_value,new_value,operation_id from audit_logs
      where action='Withdraw Commercial Review' and entity_id=$1`,[competing.id]);
    assert.equal(audits.length,1);
    const [audit]=audits;
    assert.equal(audit.user_id,author.id);
    assert.equal(audit.active_role,author.role);
    assert.equal(audit.reason,'See the protected review record.');
    assert.equal(audit.operation_id,withdrawn.withdrawal.operationId);
    assert.equal(audit.old_value.stage,0);
    assert.equal(audit.new_value.withdrawalId,withdrawn.withdrawal.id);
    assert.equal(audit.new_value.sourceId,contract.id);
    assert.deepEqual(await blockers(author),['needsRevalidation'],'the separate pending review continues to block closure');
    const unrelated=check(await get(path),200).drafts.find(row=>row.id===overdueDraft);
    assert.equal(unrelated.status,'Pending');
    const retired=check(await post(`${path}/${overdueDraft}/withdrawals`,{...withdraw,
      requestId:randomUUID(),reason:'Synthetic overdue contract proposal retired'}),201);
    assert.deepEqual(retired.history,unrelated.history);
    assert.deepEqual(retired.stageNoticeHistory,unrelated.stageNoticeHistory);
    assert.deepEqual(await blockers(author),[]);
    assert.deepEqual(await closure(author),{pending:0,awaitingApplication:0});
    assert.equal((await pool.query('select term_review_id from commercial_contract_versions where id=$1',[receipt.publishedVersionId])).rows[0].term_review_id,replacement.id);
    assert.equal(check(await get(path,first),200).drafts.find(d=>d.id===replacement.id).status,'Applied');
    await assertCommercialApprovalRecords(pool,request,{path,identity:author,kind:'ContractTerms',sourceId:contract.id,
      states:[[competing.id,'Withdrawn'],[replacement.id,'Applied']]});
    check(await request(path+'/approval-records',{identity:author,scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}}),403);
    assert.equal((await amendmentWorkspace(request,'Contract',contract.id)).lifecycle.contractVersionId,prior.id);
    const next={...revision,expectedVersion:2,effectiveFrom:addUtcDays(revision.effectiveFrom,1)};
    check(await post(`${base}/versions`,next),409);
    const disable={...policy,expectedPolicyId:policyId,enabled:false,stages:[account(first)],stageDueMinutes:undefined,
      stageNotices:undefined,reason:'Synthetic authorized rollback'};
    await pool.query(`create function refuse_term_policy_audit() returns trigger language plpgsql as $$
      begin raise exception 'Synthetic audit unavailable'; end $$;
      create trigger refuse_term_policy_audit before insert on audit_logs for each row
      when (new.action='Configure Contract Term Review') execute function refuse_term_policy_audit()`);
    try {
      check(await post(`${path}/policy`,disable),503);
      assert.equal(check(await get(path),200).latestPolicyId,policyId);
      const retained=(await pool.query(`select id from budget_approval_policies where entity_type='ContractTerms' and entity_id=$1`,[contract.id])).rows;
      assert.deepEqual(retained,[{id:policyId}]);
    } finally {
      await pool.query('drop trigger refuse_term_policy_audit on audit_logs; drop function refuse_term_policy_audit()');
    }
    const disabled=await post(`${path}/policy`,disable);
    const disabledId=check(disabled,201).id;
    const disabledAuditState={policyId:disabledId,version:2,effectiveFrom:today,enabled:false,stageCount:1};
    const disabledAudit=await policyAudit(disabled,{before:initialAuditState,after:disabledAuditState});
    assert.equal(disabledAudit.old_value.stageDueMinutes,30);
    assert.equal(disabledAudit.new_value.stageDueMinutes,null);
    assert.equal(disabledAudit.new_value.stageNotices,null);
    assert.equal(check(await post(`${base}/versions`,next),201).latestVersion,3);
    assert.deepEqual(check(await post(`${approvedRoute}/publish`,{}),201),receipt);
    assert((await notices(owner)).some(n=>n.id===notice.id&&n.readAt));
    const scheduledDate=addUtcDays(today,1);
    const scheduled=await post(`${path}/policy`,{...disable,expectedPolicyId:disabledId,effectiveFrom:scheduledDate});
    const scheduledId=check(scheduled,201).id;
    await policyAudit(scheduled,{before:disabledAuditState,after:{...disabledAuditState,policyId:scheduledId,version:3,effectiveFrom:scheduledDate}});
  });
});
console.log('Contract term review upgrade, isolation, immutable proposal, mandatory notices and exact publication passed.');
