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
import {expectedMigrationsFrom} from './support/expected-migrations.mjs';
import {addUtcDays} from './support/commercial-amendments-test.mjs';
import {withCommercialApi,withCommercialDatabase,withCommercialMigrationsThrough,migrateCommercialDatabase,seedElapsedCommercialReviewStage,commercialFixture as f,closureReviewBlockers,closureReviewCounts} from './support/commercial-drafting-test.mjs';
import {createTmReviewEngagement,seedTmPolicyReview,grantTmPolicyReviewPermissions,tmPolicyReviewPermissions,decideTmReview,tmReviewTestAccount as account,valuationBase as base} from './support/tm-valuation-policy-review-test.mjs';
import {assertCommercialPolicyAudit} from './support/commercial-review-state-audit-test.mjs';
import {assertStagedSourceReviewAudit,withMissingStagedReviewWitness} from './support/staged-source-review-audit-test.mjs';
import {assertTmPublicationAudit,tmPolicyAuditSnapshot,withMissingTmPublicationPredecessor} from './support/tm-publication-audit-test.mjs';

const inbox='/api/v1/work-approvals/inbox';
const migration='154_wos06_tm_valuation_policy_reviews';
const checked=(response,status)=>{
  assert.equal(response.status,status,JSON.stringify(response.body));
  return response.body;
};

await withCommercialDatabase(async({pool,databaseUrl})=>{
  await withCommercialMigrationsThrough(153,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
  const {identities,today}=await seedTmPolicyReview(pool);
  const {manager:author,reader:owner,denied:reviewer}=identities;
  await linkCorrectionRecipients(pool,author,owner);
  const second={id:randomUUID(),username:'synthetic-valuation-second-reviewer',role:reviewer.role};
  await pool.query("insert into users(id,username,email,status) values($1,$2,$2||'@example.test','Active')",[second.id,second.username]);
  await pool.query('insert into user_roles(user_id,role_id) select $1,id from roles where name=$2',[second.id,second.role]);
  await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active) values($1,$2,$3,true)',[second.id,f.organizationId,f.legalEntityId]);
  await withCommercialApi({databaseUrl,identities,onServerError:s=>process.stderr.write(s)},async({request})=>{
    const {engagement,first,initial}=await createTmReviewEngagement(request,today,'SYN-TM-POLICY');
    const closure=closureReviewCounts(request,'Engagement',engagement.id,'TmValuationPolicy');
    const blockers=closureReviewBlockers(pool,'TmValuationPolicy',{engagementIds:[engagement.id]});
    const get=(path,identity=author)=>request(path,{identity});
    const post=(path,body,identity=author)=>request(path,{method:'POST',body,identity});
    const policies=base+'/policies';
    const current=checked(await get(policies+'?engagementId='+engagement.id),200);
    const reviewerContext=checked(await get(policies+'?engagementId='+engagement.id,reviewer),200);
    const ownerKeys=new Map([[author.id,current.ownerKey],[reviewer.id,reviewerContext.ownerKey]]);
    const postReview=(path,body,identity=author)=>post(path,{...body,expectedOwnerKey:ownerKeys.get(identity.id)},identity);
    assert.deepEqual((await withCommercialMigrationsThrough(154,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}))).applied,[migration]);
    assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom(migration).slice(1));
    assert.deepEqual((await migrateCommercialDatabase(pool)).applied,[]);
    await seedRequiredApprovalStageChannels(pool,author.id);
    await seedRequiredCommercialCorrectionEmail(pool,author);
    await seedApprovalCompletionPolicy(pool,author.id);
    await seedCommercialPromptEmailPolicy(pool,author.id);
    assert.equal((await pool.query('select policy_review_id from commercial_tm_policy_versions where id=$1',[initial.id])).rows[0].policy_review_id,null);
    await grantTmPolicyReviewPermissions(pool,identities);
    await pool.query('insert into user_permission_grants(user_id,permission_key) select $1,unnest($2::text[])',[second.id,tmPolicyReviewPermissions.denied]);
    ownerKeys.set(second.id,checked(await get(policies+'?engagementId='+engagement.id,second),200).ownerKey);
    const path=base+'/engagements/'+engagement.id+'/valuation-policy-reviews';
    const config={expectedPolicyId:null,effectiveFrom:today,enabled:true,owner:account(owner),stages:[account(reviewer),account(second)],stageDueMinutes:30,stageNotices:{locale:'en',reminderLeadMinutes:10},reason:'Synthetic prospective review'};
    checked(await postReview(path+'/policy',config,reviewer),403);
    checked(await postReview(path+'/policy',{...config,owner:account(reviewer)}),409);
    checked(await request(path,{scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}}),403);
    checked(await post(path+'/policy',config),409);
    checked(await postReview(path+'/policy',{...config,stageNotices:{...config.stageNotices,escalation:account(owner)}}),403);
    const configured=await postReview(path+'/policy',config);
    const policyId=checked(configured,201).id;
    await assertCommercialPolicyAudit(pool,'Configure T&M Valuation Policy Review',author,configured.response,
      {before:null,after:{policyId,version:1,effectiveFrom:today,enabled:true,stageCount:2}});
    assert.equal(checked(await get(policies+'?engagementId='+engagement.id),200).publicationReviewPolicyId,policyId);
    const {expectedOwnerKey,engagementId,...firstTerms}=first;
    const next={...firstTerms,requestId:randomUUID(),expectedLatestId:initial.id,effectiveFrom:addUtcDays(today,3),
      definition:{...first.definition,rounding:'HALF_EVEN'},reason:'Synthetic proposed rounding policy'};
    assert.equal(checked(await post(policies,{...next,expectedOwnerKey,engagementId}),409).error.code,'TM_POLICY_REVIEW_REQUIRED');
    await assert.rejects(pool.query(`insert into commercial_tm_policy_versions
      (id,organization_id,legal_entity_id,engagement_id,sequence,previous_id,effective_from,definition,actor_id,active_role,request_id,reason,operation_id)
      values($1,$2,$3,$4,2,$5,$6,$7,$8,$9,$10,'Synthetic SQL guard check','synthetic-guard-check')`,
    [randomUUID(),f.organizationId,f.legalEntityId,engagement.id,initial.id,next.effectiveFrom,next.definition,author.id,author.role,randomUUID()]),{code:'TMP04'});
    const effective=async workDate=>checked(await get(base+'/effective-policy?engagementId='+engagement.id+'&workDate='+workDate),200).policy;
    assert.equal((await effective(next.effectiveFrom)).id,initial.id);
    const delegate=await seedCommercialReviewDelegate(pool,reviewer.role,tmPolicyReviewPermissions.denied);
    ownerKeys.set(delegate.id,checked(await get(policies+'?engagementId='+engagement.id,delegate),200).ownerKey);
    const {delegation}=await grantCommercialReviewDelegation(request,reviewer,delegate,[policyId]);
    const proposal={draftId:randomUUID(),expectedPolicyId:policyId,policy:next};
    const saved=checked(await postReview(path,proposal),201);
    assert.equal(saved.previousPolicy.id,initial.id);
    assert.deepEqual(saved.terms.definition,next.definition);
    assert.deepEqual(checked(await postReview(path,proposal),201),saved);
    const ownerInbox=checked(await get(inbox,owner),200);
    const card=ownerInbox.notifications.find(n=>n.kind==='tm-valuation-policy-review'&&n.draftId===saved.id);
    assert(card);
    assert.deepEqual(card.reasons,['commercial_change_owner']);
    await assertCommercialPromptIntent(pool,card,owner.id,'TmValuationPolicy');
    assert(checked(await post(inbox+'/'+card.id+'/read',{expectedOwnerKey:ownerInbox.ownerKey},owner),200).notification.readAt);
    const other=checked(await postReview(path,{...proposal,draftId:randomUUID(),policy:{...next,requestId:randomUUID(),
      definition:{...next.definition,rounding:'DOWN'},reason:'Synthetic correction case'}}),201);
    const correctionRoute=path+'/'+other.id;
    assert.equal(checked(await postReview(correctionRoute+'/submit',{requestId:randomUUID()}),201).stageDeadline?.stage,0);
    assert.deepEqual(checked(await get(path+'?overdueOnly=true',reviewer),200).drafts,[]);
    const reminderDraft=await seedElapsedCommercialReviewStage(pool,other.id,author,25);
    await processCommercialReviewStageNotices(pool);
    const reminder=checked(await get(inbox,reviewer),200).notifications.find(n=>n.draftId===reminderDraft&&n.reminder);
    assert.equal(reminder.kind,'tm-valuation-policy-review');
    assert.deepEqual(reminder.reasons,['current_stage_approver']);
    assert.equal(reminder.channelDecision,'Required');
    const opening=checked(await get(inbox,reviewer),200).notifications.find(n=>
      n.draftId===other.id && n.eventKey==='approval.action_required' && !n.reminder);
    await assertApprovalStageIntent(pool,opening,reviewer.id,'TmValuationPolicy');
    assert.equal((await pool.query('select 1 from approval_stage_channel_deliveries where in_app_recipient_id=$1',
      [reminder.id])).rowCount,0);
    assert(!checked(await get(inbox,owner),200).notifications.some(n=>n.draftId===reminderDraft));
    const correction={requestId:randomUUID(),expectedStage:0,outcome:'Rejected',reason:'Synthetic correction required'};
    await pool.query(`create function fail_synthetic_tm_policy_notice() returns trigger language plpgsql as $$ begin
      if new.event_key='approval.rejected_or_correction_required' then raise exception 'Synthetic send failure'; end if;
      return new; end $$;
      create trigger fail_synthetic_tm_policy_notice before insert on tm_valuation_policy_review_notices
        for each row execute function fail_synthetic_tm_policy_notice()`);
    checked(await postReview(correctionRoute+'/decide',correction,delegate),503);
    assert.equal(checked(await get(path,reviewer),200).drafts.find(d=>d.id===other.id).status,'Pending');
    await pool.query('drop trigger fail_synthetic_tm_policy_notice on tm_valuation_policy_review_notices');
    const returned=checked(await postReview(correctionRoute+'/decide',correction,delegate),201);
    assert.deepEqual(checked(await postReview(correctionRoute+'/decide',correction,delegate),201).history,returned.history);
    const deliveryIds=await inspectDelegatedCommercialCorrection(pool,{request,review:returned,source:'TmValuationPolicy',author,owner,delegate,grant:delegation});
    await verifyCommercialCorrectionEmails(pool,{databaseUrl,identities,deliveryIds});
    for (const person of [owner,author]) assert(checked(await get(inbox,person),200).notifications
      .some(n=>n.draftId===other.id&&n.eventKey==='approval.rejected_or_correction_required'));
    checked(await postReview(correctionRoute+'/publish',{}),409);
    const competing=checked(await postReview(path,{...proposal,draftId:randomUUID(),policy:{...next,requestId:randomUUID(),
      effectiveFrom:addUtcDays(today,4),reason:'Synthetic competing policy'}}),201);
    const competingRoute=path+'/'+competing.id;
    checked(await postReview(competingRoute+'/submit',{requestId:randomUUID()}),201);
    const route=path+'/'+saved.id;
    checked(await postReview(route+'/submit',{requestId:randomUUID()}),201);
    assert.ok((await closure(author)).pending>0);
    assert.deepEqual(await blockers(author),['awaitingDecision']);
    checked(await get(path,owner),403);
    assert.deepEqual(await closure(owner),{pending:0,awaitingApplication:0});
    assert.deepEqual(await blockers(owner),null);
    await verifyDelegatedCommercialReviewTiming(pool,{request,draftId:saved.id,reviewer,delegate,sourceKind:'TmValuationPolicy'});
    const decision={requestId:randomUUID(),expectedStage:0,outcome:'Approved',reason:'Synthetic independent review'};
    const finalDecision={...decision,requestId:randomUUID(),expectedStage:1};
    checked(await postReview(route+'/decide',decision,author),403);
    checked(await postReview(route+'/decide',finalDecision,second),409);
    assert.equal(checked(await get(path,delegate),200).drafts.find(row=>row.id===saved.id)?.canDecide,true);
    const nextStage=checked(await postReview(route+'/decide',decision,delegate),201);
    assert.equal(nextStage.delegations[0].delegationId,delegation.id);
    assert.equal(nextStage.history.at(-1).actorId,delegate.id);
    assert.equal(nextStage.history.at(-1).delegationBindingId,nextStage.delegations[0].id);
    assert.equal(nextStage.status,'Pending');
    assert.equal(nextStage.stage,1);
    checked(await postReview(route+'/publish',{}),409);
    await pool.query('delete from user_permission_grants where user_id=$1 and permission_key=$2',[second.id,decideTmReview]);
    assert.deepEqual(await closure(second),{pending:0,awaitingApplication:0});
    checked(await postReview(route+'/decide',finalDecision,second),403);
    await pool.query('insert into user_permission_grants(user_id,permission_key) values($1,$2)',[second.id,decideTmReview]);
    assert.equal(checked(await postReview(route+'/decide',finalDecision,second),201).status,'Approved');
    assert.equal((await closure(author)).awaitingApplication,1);
    assert.deepEqual(await blockers(author),['approvedAwaitingApplication','awaitingDecision']);
    await assertApprovalCompletionProjection(pool,'TmValuationPolicy');
    assert.equal((await effective(next.effectiveFrom)).id,initial.id);
    checked(await postReview(route+'/publish',{},reviewer),403);
    const publish=()=>postReview(route+'/publish',{});
    checked(await withMissingStagedReviewWitness(pool,publish),409);
    assert.equal(checked(await withMissingTmPublicationPredecessor(pool,publish),409).error.code,'TM_CONFLICT');
    assert.equal((await effective(next.effectiveFrom)).id,initial.id);
    const publication=await publish();
    const published=checked(publication,201);
    assert.equal((await closure(author)).awaitingApplication,0);
    assert.deepEqual(await blockers(author),['needsRevalidation']);
    assert.deepEqual(checked(await publish(),201),published);
    await assertStagedSourceReviewAudit(pool,{scope:f,label:'T&M Valuation Policy Review',draftId:saved.id,
      sourceId:engagement.id,policyId,proposer:author,
      applied:{id:published.publishedPolicyId,actor:author,headers:publication.response.headers}});
    assert.equal((await effective(today)).id,initial.id);
    const exact=await effective(next.effectiveFrom);
    assert.equal(exact.id,published.publishedPolicyId);
    assert.deepEqual(exact.definition,next.definition);
    await assertTmPublicationAudit(pool,{scope:f,actor:author,id:exact.id,kind:'policy',
      headers:publication.response.headers,before:tmPolicyAuditSnapshot(initial),
      after:{...tmPolicyAuditSnapshot(exact),capChanged:false}});
    assert.equal((await pool.query('select policy_review_id from commercial_tm_policy_versions where id=$1',[exact.id])).rows[0].policy_review_id,saved.id);
    assert.equal(checked(await get(path,reviewer),200).drafts.find(row=>row.id===saved.id).status,'Applied');
    checked(await postReview(competingRoute+'/decide',{...decision,requestId:randomUUID()},reviewer),409);
    const pending=checked(await get(path,author),200).drafts.find(row=>row.id===competing.id);
    assert.equal(pending.canWithdraw,true);
    const withdraw={requestId:randomUUID(),expectedPolicyId:policyId,expectedStage:0,reason:'Synthetic superseded valuation proposal'};
    const withdrawn=checked(await postReview(competingRoute+'/withdrawals',withdraw),201);
    assert.equal(withdrawn.status,'Withdrawn');
    assert.equal(withdrawn.withdrawal.actorId,author.id);
    assert.deepEqual(withdrawn.history,pending.history);
    assert.deepEqual(await blockers(author),['needsRevalidation'],'the separate pending review continues to block closure');
    const reminded=checked(await get(path,author),200).drafts.find(row=>row.id===reminderDraft);
    assert(reminded.stageNoticeHistory.some(notice=>notice.kind==='Reminder'));
    const retiredReminder=checked(await postReview(path+'/'+reminderDraft+'/withdrawals',{...withdraw,
      requestId:randomUUID(),reason:'Synthetic obsolete reminder review'}),201);
    assert.deepEqual(retiredReminder.stageNoticeHistory,reminded.stageNoticeHistory);
    await assertCommercialApprovalRecords(pool,request,{path,identity:author,kind:'TmValuationPolicy',sourceId:engagement.id,
      states:[[saved.id,'Applied'],[other.id,'Rejected'],[competing.id,'Withdrawn']]});
    await processCommercialReviewStageNotices(pool);
    assert(!checked(await get(inbox,reviewer),200).notifications.some(n=>n.id===reminder.id));
    assert.deepEqual(await blockers(author),[]);
    assert.equal((await effective(next.effectiveFrom)).id,exact.id);
  });
});
console.log('T&M valuation policy review populated upgrade, exact scoped notices, separate publication and effective-date selection passed.');
