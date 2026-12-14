import {assertApprovalCompletionProjection,seedApprovalCompletionPolicy} from './support/approval-completion-channel-test.mjs';
import {assertCommercialApprovalRecords} from './support/commercial-approval-records-test.mjs';
import assert from 'node:assert/strict';
import {startCommercialDay} from './support/commercial-utc-window.mjs';
import {assertCanonicalRevocationAudit} from './support/canonical-delegation-audit.mjs';
import {assertCommercialPolicyAudit} from './support/commercial-review-state-audit-test.mjs';
import {assertStagedSourceReviewAudit,withMissingStagedReviewWitness} from './support/staged-source-review-audit-test.mjs';
import {expectedMigrationsFrom} from './support/expected-migrations.mjs';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {runMigrations} from '../server/migration-runner.mjs';
import {processOverdueWork} from '../server/modules/approvals/overdue-work.mjs';
import {assertTimedApprovalAudits} from './support/timed-approval-audit-test.mjs';
import {assertApprovalStageIntent,seedRequiredApprovalStageChannels} from './support/approval-stage-channels-test.mjs';
import {assertCommercialPromptCurrent,assertCommercialPromptIntent,seedCommercialPromptEmailPolicy} from './support/commercial-prompt-channels-test.mjs';
import {withCommercialDatabase,withCommercialMigrationsThrough,migrateCommercialDatabase,withCommercialApi,
  seedElapsedCommercialReviewStage,commercialFixture as f,closureReviewBlockers,closureReviewCounts} from './support/commercial-drafting-test.mjs';
import {seedCapacity} from './support/worker-capacity-test.mjs';
import {grantCommercialReviewDelegation,seedCommercialReviewDelegate,verifyDelegatedCommercialReviewTiming} from './support/commercial-review-delegation-test.mjs';
import {inspectDelegatedCommercialCorrection,linkCorrectionRecipients,seedRequiredCommercialCorrectionEmail,verifyCommercialCorrectionEmails} from './support/commercial-review-corrections-test.mjs';
import {grantAmendmentPermissions,createAmendmentHierarchy,seedApplicableAmendmentVersion,amendmentWorkspace,
  amendmentApply,amendmentInput,amendmentPreview,addUtcDays} from './support/commercial-amendments-test.mjs';

const id151='151_wos06_budget_amendment_approvals';
const route=(type,id)=>`/amendments/${type}/${id}`;
const staged='Staged budget review';
const inboxPath='/api/v1/work-approvals/inbox';
const expect=({status,body},n)=>{assert.equal(status,n,JSON.stringify(body));return body;};
const delegatedTiming=process.argv.includes('--delegated-timing');

await withCommercialDatabase(async({pool,databaseUrl})=>{
  await withCommercialMigrationsThrough(150,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
  await startCommercialDay(pool, { timedStage: delegatedTiming });
  const {identities,today}=await seedCapacity(pool);
  await linkCorrectionRecipients(pool,identities.manager,identities.reader);
  await grantAmendmentPermissions(pool);
  await withCommercialApi({databaseUrl,identities,onServerError:s=>process.stderr.write(s)},async({request})=>{
    const roots=await createAmendmentHierarchy(request,'SYN-BUDGET-APPROVAL');
    const before=await pool.query('select to_jsonb(e) as evidence from commercial_engagements e where id=$1',[roots.engagement.id]);
    assert.deepEqual((await withCommercialMigrationsThrough(id151,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}))).applied,[id151]);
    const resolutionMigration='224_wos06_stale_budget_review_resolution';
    const prior='223_wos06_commercial_review_withdrawal';
    const upgrade=await withCommercialMigrationsThrough(prior,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
    assert.deepEqual(upgrade.applied,expectedMigrationsFrom(id151,prior).slice(1));
    assert.deepEqual((await pool.query('select to_jsonb(e) as evidence from commercial_engagements e where id=$1',[roots.engagement.id])).rows,before.rows);
    const applicant=identities.manager, owner=identities.reader, first=identities.denied;
    await seedRequiredApprovalStageChannels(pool,applicant.id);
    await seedRequiredCommercialCorrectionEmail(pool,applicant);
    await seedCommercialPromptEmailPolicy(pool,applicant.id);
    await seedApprovalCompletionPolicy(pool,applicant.id);
    const second={id:randomUUID(),username:'synthetic-budget-stage-two',role:first.role};
    await pool.query("insert into users(id,username,email,status) values($1,$2,'synthetic-budget-stage-two@example.test','Active')",[second.id,second.username]);
    await pool.query('insert into user_roles(user_id,role_id) select $1,id from roles where name=$2',[second.id,second.role]);
    await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active)values($1,$2,$3,true)',[second.id,f.organizationId,f.legalEntityId]);
    const grant=async(actor,keys)=>pool.query(
      'insert into user_permission_grants(user_id,permission_key) select $1,unnest($2::text[]) on conflict do nothing',[actor.id,keys]);
    await grant(applicant,['commercial.budget_approvals.configure','notifications.view']);
    await grant(owner,['notifications.view']);
    for (const stage of [first,second]) await grant(stage,['commercial.contracts.view','notifications.view','approvals.view','commercial.budget_approvals.decide']);
    const post=(path,body,identity=applicant)=>request(path,{method:'POST',body,identity});
    async function assertAuditRollback(draftId,write) {
      const snapshot=async()=> (await pool.query(`select
        (select count(*) from budget_approval_drafts where id=$1) drafts,
        (select count(*) from budget_approval_transitions where draft_id=$1) transitions,
        (select count(*) from budget_approval_notices where draft_id=$1) notices,
        (select count(*) from commercial_amendments where budget_approval_id=$1) amendments,
        (select count(*) from audit_logs where module='Budget Approvals' and entity_id=$1::uuid::text) audits`,[draftId])).rows[0];
      const before=await snapshot();
      const response=await withMissingStagedReviewWitness(pool,write,'Budget Approvals');
      assert.equal(expect(response,409).error.code,'BUDGET_APPROVAL_AUDIT_UNAVAILABLE');
      assert.deepEqual(await snapshot(),before);
    }

    const budgetAudit=(type,id,draftId,policyId,applied)=>assertStagedSourceReviewAudit(pool,{
      scope:f,label:'BudgetApproval',sourceType:type,sourceId:id,draftId,policyId,proposer:applicant,applied,
    });
    const notify=async identity=>expect(await request(inboxPath,{identity}),200).notifications.filter(row=>row.kind==='budget-approval');
    const scoped=async(path,identity=applicant)=>expect(await request(`${path}/budget-approvals`,{identity}),200);
    const config=(stages)=>({expectedPolicyId:null,effectiveFrom:today,enabled:true,ownerRole:owner.role,
      stages:stages.map(item=>({userId:item.id,role:item.role})),reason:'Synthetic staged budget policy'});
    const effectiveOn=addUtcDays(today,4);
    const version=await seedApplicableAmendmentVersion(pool,applicant,roots.contract,today);
    const contract=await amendmentWorkspace(request,'Contract',roots.contract.id);
    await amendmentApply(request,'Contract',roots.contract.id,amendmentInput(contract,version,{effectiveOn}));
    const engagementId=roots.engagement.id, engagementPath=route('Engagement',engagementId);
    const engagement=await amendmentWorkspace(request,'Engagement',engagementId);
    assert.equal((await scoped(engagementPath)).currentPolicyId,null);
    expect(await post(`${engagementPath}/budget-policy`,config([first]),owner),403);
    expect(await post(`${engagementPath}/budget-policy`,config([owner])),403);
    const stageNotices={locale:'fr-CA',reminderLeadMinutes:10,escalation:{userId:first.id,role:first.role},
      overdueTemplate:{key:'approval.overdue_or_escalated',subject:'Délai dépassé',body:'Étape {{stageNumber}} pour {{sourceRef}}.'}};
    const timedPolicy={...config([first,second]),stageDueMinutes:30,stageNotices};
    for (const stageDueMinutes of [0,0.5,2147483648,'30'])
      expect(await post(`${engagementPath}/budget-policy`,{...timedPolicy,stageDueMinutes}),400);
    expect(await post(`${engagementPath}/budget-policy`,{...timedPolicy,enabled:false}),400);
    expect(await post(`${engagementPath}/budget-policy`,{...timedPolicy,stageDueMinutes:undefined}),400);
    expect(await post(`${engagementPath}/budget-policy`,{...timedPolicy,stageNotices:{...stageNotices,reminderLeadMinutes:30}}),400);
    expect(await post(`${engagementPath}/budget-policy`,{...timedPolicy,stageNotices:{...stageNotices,
      overdueTemplate:{...stageNotices.overdueTemplate,body:'{{decisionReason}}'}}}),400);
    expect(await post(`${engagementPath}/budget-policy`,{...timedPolicy,stageNotices:{...stageNotices,
      escalation:{userId:randomUUID(),role:first.role}}}),403);
    const engagementPolicy=expect(await post(`${engagementPath}/budget-policy`,timedPolicy),201).id;
    assert.equal((await scoped(engagementPath)).latestStageDueMinutes,30);
    assert.deepEqual((await scoped(engagementPath)).latestStageNotices,stageNotices);
    assert.equal((await scoped(engagementPath,first)).latestStageNotices,undefined);
    expect(await request(`${engagementPath}/budget-approvals`,{identity:applicant,
      scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}}),403);
    const terms=amendmentInput(engagement,version,{effectiveOn,budget:'9000.0123',expenseBudget:'125.0001',approvalReference:staged});
    const preview=await amendmentPreview(request,'Engagement',engagementId,terms);
    const command={draftId:randomUUID(),expectedPolicyId:engagementPolicy,amendment:{...terms,previewToken:preview.previewToken}};
    const bypass=expect(await post(engagementPath,command.amendment),409);
    assert.equal(bypass.error.code,'BUDGET_APPROVAL_REQUIRED');
    await assertAuditRollback(command.draftId,()=>post(`${engagementPath}/budget-drafts`,command));
    assert(!(await notify(owner)).some(n=>n.draftId===command.draftId));
    const draft=expect(await post(`${engagementPath}/budget-drafts`,command),201);
    const delegate=await seedCommercialReviewDelegate(pool,first.role,
      ['commercial.contracts.view','notifications.view','approvals.view','commercial.budget_approvals.decide']);
    const grantReceipt=await grantCommercialReviewDelegation(request,first,delegate,[engagementPolicy]);
    assert.equal(draft.status,'Draft');
    assert.equal(draft.stageDeadline,undefined);
    assert.deepEqual(expect(await post(`${engagementPath}/budget-drafts`,command),201),draft);
    assert.deepEqual((await scoped(engagementPath,first)).drafts,[]);
    const proposerNotice=(await notify(applicant)).find(n=>n.draftId===draft.id);
    const ownerNotice=(await notify(owner)).find(n=>n.draftId===draft.id);
    assert.equal(proposerNotice.eventKey,'commercial.approval_required');
    assert.equal(proposerNotice.eventId,`budget-approval/${draft.id}/draft/commercial.approval_required/${encodeURIComponent(proposerNotice.operationId)}`);
    assert.equal(proposerNotice.transitionSequence,null);
    assert.equal(proposerNotice.templateVersion,1);
    assert.equal(ownerNotice.eventId,proposerNotice.eventId);
    assert.deepEqual(ownerNotice.reasons,['commercial_change_owner']);
    await assertCommercialPromptIntent(pool,proposerNotice,applicant.id,'Budget');
    const ownerPrompt=await assertCommercialPromptIntent(pool,ownerNotice,owner.id,'Budget');
    assert(!JSON.stringify(ownerNotice).includes('9000.0123'));
    assert(!(await notify(first)).some(n=>n.draftId===draft.id));
    const workInbox=expect(await request(inboxPath,{identity:owner}),200);
    const ack=expect(await post(`${inboxPath}/${ownerNotice.id}/read`,{expectedOwnerKey:workInbox.ownerKey},owner),200);
    assert(ack.notification.readAt);

    const action=`${engagementPath}/budget-drafts/${draft.id}`;
    await assert.rejects(pool.query(`insert into budget_approval_transitions(draft_id,sequence,outcome,request_id,operation_id,actor_id,active_role,reason)
      values($1,0,'Submitted',$2,'synthetic-direct',$3,$4,'Synthetic bypass')`,[draft.id,randomUUID(),applicant.id,applicant.role]),{code:'BAP01'});
    expect(await post(`${action}/adopt`,{}),409);
    const submit={requestId:randomUUID()};
    expect(await post(`${action}/submit`,submit,owner),403);
    await assertAuditRollback(draft.id,()=>post(`${action}/submit`,submit));
    assert.equal((await scoped(engagementPath)).drafts.find(row=>row.id===draft.id).status,'Draft');
    const submitted=expect(await post(`${action}/submit`,submit),201);
    for (const [type,id] of [['Contract',roots.contract.id],['Engagement',roots.engagement.id],['Project',roots.project.id]]) {
      assert.deepEqual(await closureReviewCounts(request,type,id,'Engagement')(applicant),{pending:1,awaitingApplication:0});
    }
    await assertCommercialPromptCurrent(pool,ownerPrompt,false);
    assert.equal(submitted.stageDeadline.stage,0);
    assert.equal(submitted.stageDeadline.overdue,false);
    assert.equal(Date.parse(submitted.stageDeadline.dueAt)-Date.parse(submitted.history[0].createdAt),30*60*1000);
    const retry=expect(await post(`${action}/submit`,submit),201);
    assert.equal(retry.stageDeadline.dueAt,submitted.stageDeadline.dueAt);
    assert.deepEqual(expect(await request(`${engagementPath}/budget-approvals?overdueOnly=true`,{identity:first}),200).drafts,[]);
    expect(await request(`${engagementPath}/budget-approvals?overdueOnly=false`,{identity:first}),400);
    assert.equal((await pool.query('select commercial_review_stage_due_at($1,$2,$3) due',[draft.id,f.organizationId,f.otherLegalEntityId])).rows[0].due,null);
    expect(await post(`${engagementPath}/budget-drafts`,{...command,draftId:randomUUID()}),409);
    const firstStageNotices=(await notify(first)).filter(n=>n.draftId===draft.id&&n.eventKey==='approval.action_required');
    assert.equal(firstStageNotices.length,1);
    const [stageNotice]=firstStageNotices;
    assert.equal(stageNotice.eventId,`budget-approval/${draft.id}/0/approval.action_required/${encodeURIComponent(stageNotice.operationId)}`);
    assert.equal(stageNotice.transitionSequence,0);
    assert(!(await notify(second)).some(n=>n.draftId===draft.id));
    const approve={requestId:randomUUID(),expectedStage:0,outcome:'Approved',reason:'Synthetic first stage decision'};
    expect(await post(`${action}/decide`,approve,applicant),403);
    expect(await post(`${action}/decide`,approve,delegate),403);
    assert.equal((await scoped(engagementPath,delegate)).drafts.length,0);
    expect(await post(`${action}/decide`,{...approve,expectedStage:1},second),409);
    await assertAuditRollback(draft.id,()=>post(`${action}/decide`,approve,first));
    assert.equal((await scoped(engagementPath)).drafts.find(row=>row.id===draft.id).stage,0);
    const advanced=expect(await post(`${action}/decide`,approve,first),201);
    assert.equal(advanced.stage,1);
    assert.equal(advanced.stageDeadline.stage,1);
    assert.equal(Date.parse(advanced.stageDeadline.dueAt)-Date.parse(advanced.history[1].createdAt),30*60*1000);
    assert.equal(expect(await post(`${action}/decide`,approve,first),201).stage,1);
    expect(await post(`${action}/adopt`,{}),409);
    const reject={requestId:randomUUID(),expectedStage:1,outcome:'Rejected',reason:'Synthetic required budget correction'};
    await pool.query('update user_organization_scopes set active=false where user_id=$1',[owner.id]);
    expect(await post(`${action}/decide`,reject,second),409);
    await pool.query('update user_organization_scopes set active=true where user_id=$1',[owner.id]);
    await pool.query(`create function reject_synthetic_budget_notice() returns trigger language plpgsql as $$ begin
      if new.event_key='approval.rejected_or_correction_required' then raise exception 'Synthetic delivery failure'; end if;
      return new; end $$;
      create trigger reject_synthetic_budget_notice before insert on budget_approval_notices
        for each row execute function reject_synthetic_budget_notice()`);
    expect(await post(`${action}/decide`,reject,second),503);
    assert.equal((await scoped(engagementPath,second)).drafts.find(row=>row.id===draft.id).stage,1);
    assert(!(await notify(owner)).some(n=>n.draftId===draft.id&&n.eventKey==='approval.rejected_or_correction_required'));
    await pool.query('drop trigger reject_synthetic_budget_notice on budget_approval_notices');
    await assertAuditRollback(draft.id,()=>post(`${action}/decide`,reject,second));
    const rejected=expect(await post(`${action}/decide`,reject,second),201);
    assert.equal(rejected.status,'Rejected');
    await budgetAudit('Engagement',engagementId,draft.id,engagementPolicy);
    assert.equal(rejected.stageDeadline,undefined);
    const correction=(await notify(owner)).find(n=>n.draftId===draft.id&&n.eventKey==='approval.rejected_or_correction_required');
    assert(correction);
    assert.equal(correction.eventId,`budget-approval/${draft.id}/2/approval.rejected_or_correction_required/${encodeURIComponent(correction.operationId)}`);
    assert.equal(correction.transitionSequence,2);
    assert.equal(correction.templateVersion,1);
    assert((await notify(owner)).filter(n=>n.draftId===draft.id&&n.operationId===correction.operationId).every(n=>n.eventKey===correction.eventKey));
    expect(await post(`${action}/adopt`,{}),409);

    async function submitAndAdopt(path,proposal,stages,{grant=grantReceipt,timing=false,engagementTiming=false}={}) {
      const [, , type, id]=path.split('/');
      const closure=closureReviewCounts(request,type,id,type);
      const blockers=closureReviewBlockers(pool,type,type==='Engagement'?{engagementIds:[id]}:{projectIds:[id]});
      const saved=expect(await post(`${path}/budget-drafts`,proposal),201);
      const base=`${path}/budget-drafts/${saved.id}`;
      const submittedReview=expect(await post(`${base}/submit`,{requestId:randomUUID()}),201);
      assert.ok((await closure(applicant)).pending>0);
      assert.ok((await blockers(applicant)).includes('awaitingDecision'));
      if (stages[0]===delegate) {
        const visible=(await scoped(path,delegate)).drafts.find(row=>row.id===saved.id);
        assert.equal(visible.canDecide,true);
        assert.equal(visible.delegations[0].delegationId,grant.delegation.id);
        assert.equal(visible.delegations[0].delegatorUserId,first.id);
        const delegateInbox=expect(await request(inboxPath,{identity:delegate}),200);
        const notice=delegateInbox.notifications.find(row=>row.draftId===saved.id&&row.eventKey==='approval.action_required');
        assert.deepEqual(notice.reasons,['current_stage_approver']);
        expect(await post(`${inboxPath}/${notice.id}/read`,{expectedOwnerKey:delegateInbox.ownerKey},delegate),200);
      }
      if (engagementTiming) {
        await verifyDelegatedCommercialReviewTiming(pool,{request,draftId:saved.id,reviewer:first,delegate,
          sourceKind:'Budget',escalation:first});
      }
      if (timing) {
        const due=Date.parse(submittedReview.stageDeadline.dueAt);
        for (const [at,select] of [
          [due-60000,notice=>notice.reminder===true],
          [due,notice=>notice.eventKey==='approval.overdue_or_escalated'],
        ]) {
          await delay(Math.max(0,at+50-Date.now()));
          await processOverdueWork(pool,{});
          const [original,substitute]=await Promise.all([first,delegate].map(async actor=>
            (await notify(actor)).find(notice=>notice.draftId===saved.id&&select(notice))));
          assert(original&&substitute,'Both eligible stage reviewers must receive the timed notice.');
          assert.equal(original.eventId,substitute.eventId);
          assert.notEqual(original.deliveryId,substitute.deliveryId);
          assert.deepEqual(substitute.reasons,['current_stage_approver']);
        }
        console.log('The original reviewer and delegate received independent reminder and overdue receipts.');
      }
      for (const [expectedStage,identity] of stages.entries()) {
        const result=expect(await post(`${base}/decide`,{requestId:randomUUID(),expectedStage,outcome:'Approved',reason:'Synthetic authorized budget approval'},identity),201);
        assert.equal(result.status,expectedStage+1===stages.length?'Approved':'Pending');
        if (identity===delegate) {
          assert.equal(result.history.at(-1).actorId,delegate.id);
          assert.equal(result.history.at(-1).delegationBindingId,result.delegations[0].id);
        }
      }
      expect(await post(path,proposal.amendment),409);
      assert.equal((await pool.query('select id from commercial_amendments where budget_approval_id=$1',[saved.id])).rowCount,0);
      assert.equal((await closure(applicant)).awaitingApplication,1);
      assert.ok((await blockers(applicant)).includes('approvedAwaitingApplication'));
      await assertAuditRollback(saved.id,()=>post(`${base}/adopt`,{}));
      assert.equal((await closure(applicant)).awaitingApplication,1);
      const response=await post(`${base}/adopt`,{});
      const applied=expect(response,201);
      assert.equal((await closure(applicant)).awaitingApplication,0);
      assert.ok(!(await blockers(applicant)).includes('approvedAwaitingApplication'));
      assert.deepEqual(expect(await post(`${base}/adopt`,{}),201),applied);
      const row=(await pool.query('select budget::text,approval_reference from commercial_amendments where id=$1',[applied.id])).rows[0];
      assert.equal(row.approval_reference,saved.id);
      assert.equal(row.budget,proposal.amendment.budget);
      await budgetAudit(type,id,saved.id,proposal.expectedPolicyId,{id:applied.id,actor:applicant,headers:response.response.headers});
      return saved.id;
    }
    async function rejectDelegatedBudget(path,proposal,grant) {
      const saved=expect(await post(`${path}/budget-drafts`,{...proposal,draftId:randomUUID()}),201);
      const base=`${path}/budget-drafts/${saved.id}`;
      expect(await post(`${base}/submit`,{requestId:randomUUID()}),201);
      const reject={requestId:randomUUID(),expectedStage:0,outcome:'Rejected',reason:'Synthetic delegated budget correction'};
      const returned=expect(await post(`${base}/decide`,reject,delegate),201);
      assert.deepEqual(expect(await post(`${base}/decide`,reject,delegate),201).history,returned.history);
      const [, , type, id]=path.split('/');
      await budgetAudit(type,id,saved.id,proposal.expectedPolicyId);
      return inspectDelegatedCommercialCorrection(pool,{request,review:returned,source:'Budget',author:applicant,owner,delegate,grant});
    }
    async function withdrawAndRetainBudget(path,proposal) {
      const [, , type,id]=path.split('/');
      const scan=closureReviewBlockers(pool,type,type==='Engagement'?{engagementIds:[id]}:{projectIds:[id]});
      const initial=await scan(applicant);
      const drafted=expect(await post(`${path}/budget-drafts`,{...proposal,draftId:randomUUID()}),201);
      const reviewPath=`${path}/budget-drafts/${drafted.id}`;
      const pending=expect(await post(reviewPath+'/submit',{requestId:randomUUID()}),201);
      assert.equal(pending.canWithdraw,true);
      assert((await scan(applicant)).includes('awaitingDecision'));
      const withdrawn=expect(await post(reviewPath+'/withdrawals',{requestId:randomUUID(),
        expectedPolicyId:proposal.expectedPolicyId,expectedStage:0,reason:'Synthetic obsolete budget request'}),201);
      assert.equal(withdrawn.status,'Withdrawn');
      assert.equal(withdrawn.withdrawal.actorId,applicant.id);
      assert.deepEqual(withdrawn.history,pending.history);
      assert.deepEqual(await scan(applicant),initial);
      await assertCommercialApprovalRecords(pool,request,{path:path+'/budget-approvals',identity:applicant,
        kind:type==='Engagement'?'EngagementBudget':'ProjectBudget',sourceId:id,states:[[drafted.id,'Withdrawn']]});
    }
    const engagementDeliveries=await rejectDelegatedBudget(engagementPath,command,grantReceipt.delegation);
    await withdrawAndRetainBudget(engagementPath,command);
    const delegated=await submitAndAdopt(engagementPath,{...command,draftId:randomUUID()},[delegate,second],{engagementTiming:true});
    const revokedGrant=await grantReceipt.revoke();
    expect(revokedGrant,201);
    await assertCanonicalRevocationAudit(pool,{grant:grantReceipt.delegation,result:revokedGrant,actor:first});
    assert(!(await notify(delegate)).some(notice=>notice.draftId===delegated));
    const retained=(await scoped(engagementPath,applicant)).drafts.find(row=>row.id===delegated);
    assert.equal(retained.delegations[0].eligible,false);
    assert(retained.delegations[0].revokedAt);
    assert.equal(retained.history[1].delegationBindingId,retained.delegations[0].id);
    assert.equal(retained.history[1].actorId,delegate.id);
    const sharedPath=engagementPath+'/budget-approvals';
    const [, , , sharedSource]=engagementPath.split('/');
    await assertCommercialApprovalRecords(pool,request,{path:sharedPath,identity:applicant,kind:'EngagementBudget',
      sourceId:sharedSource,states:[[delegated,'Applied']]});
    const reviewerShared=await request(sharedPath+'/approval-records',{identity:first});
    assert.equal(reviewerShared.status,200);
    assert(reviewerShared.body.records.some(row=>row.id===delegated));
    await pool.query("delete from user_permission_grants where user_id=$1 and permission_key='commercial.budget_approvals.decide'",[first.id]);
    try {
      const denied=await request(sharedPath+'/approval-records',{identity:first});
      assert.equal(denied.status,200);
      assert.deepEqual(denied.body.records,[]);
    } finally {await grant(first,['commercial.budget_approvals.decide']);}
    console.log('Engagement budget timing retained distinct eligible-delegate receipts, both named escalation reasons and the actual decision actor after revocation.');
    const projectId=roots.project.id, projectPath=route('Project',projectId);
    const project=await amendmentWorkspace(request,'Project',projectId);
    const projectPolicy=expect(await post(`${projectPath}/budget-policy`,{...config([first]),
      ...(delegatedTiming?{stageDueMinutes:2,stageNotices:{locale:'en',reminderLeadMinutes:1}}:{})}),201).id;
    const projectGrant=await grantCommercialReviewDelegation(request,first,delegate,[projectPolicy]);
    const projectTerms=amendmentInput(project,version,{effectiveOn,budget:'4200.0004',expenseBudget:'45.0002',approvalReference:staged});
    const projectPreview=await amendmentPreview(request,'Project',projectId,projectTerms);
    const projectCommand={draftId:randomUUID(),expectedPolicyId:projectPolicy,
      amendment:{...projectTerms,previewToken:projectPreview.previewToken}};
    const projectDeliveries=await rejectDelegatedBudget(projectPath,projectCommand,projectGrant.delegation);
    await verifyCommercialCorrectionEmails(pool,{databaseUrl,identities,deliveryIds:[...engagementDeliveries,...projectDeliveries]});
    await withdrawAndRetainBudget(projectPath,projectCommand);
    await submitAndAdopt(projectPath,projectCommand,delegatedTiming?[delegate]:[first],
      delegatedTiming?{grant:projectGrant,timing:true}:{});
    assert.equal((await pool.query('select count(*)::int n from commercial_amendments where budget_approval_id is not null')).rows[0].n,2);
    assert.equal((await amendmentWorkspace(request,'Project',projectId)).currentTerms.budget,project.currentTerms.budget);

    // Seed an already aging stage without waiting for the real-time deadline.
    // The ordinary transition guard still checks the source, actor and policy.
    const older=await seedElapsedCommercialReviewStage(pool,draft.id,applicant,31);
    const reminder=await seedElapsedCommercialReviewStage(pool,draft.id,applicant,23);
    const {rows:chronological}=await pool.query(`with generated as (
      insert into budget_approval_drafts(id,policy_id,proposer_id,proposer_role,owner_id,owner_employee_id,
        command,before_terms,after_terms,witness,created_at)
      select gen_random_uuid(),policy_id,proposer_id,proposer_role,owner_id,owner_employee_id,command,before_terms,after_terms,witness,
        date_trunc('millisecond',statement_timestamp())+make_interval(secs=>(100+position/7)*0.000001)
      from budget_approval_drafts cross join generate_series(1,25) position where id=$1
      returning id,created_at)
      select id,created_at::text from generated order by created_at desc,id`,[draft.id]);
    const pagePath=`${engagementPath}/budget-approvals`;
    const firstPage=await scoped(engagementPath);
    assert.equal(firstPage.drafts.length,20);
    assert(firstPage.nextBefore);
    assert.equal(chronological[19].created_at,chronological[20].created_at,'distinct proposals share the page timestamp');
    assert.notEqual(chronological[0].created_at,chronological[19].created_at,'the page includes sub-millisecond timestamps');
    assert.deepEqual(firstPage.drafts.map(row=>row.id),chronological.slice(0,20).map(row=>row.id));
    const olderPath=pagePath+'?before='+encodeURIComponent(firstPage.nextBefore);
    const historyPage=expect(await request(olderPath,{identity:applicant}),200);
    assert.deepEqual(historyPage.drafts.slice(0,5).map(row=>row.id),chronological.slice(20).map(row=>row.id));
    assert(historyPage.drafts.some(row=>row.id===older&&row.status==='Pending'));
    assert.equal(historyPage.nextBefore,undefined);
    const reviewerHistory=expect(await request(olderPath,{identity:first}),200);
    assert(!reviewerHistory.drafts.some(row=>chronological.some(draft=>draft.id===row.id)),'the cursor never admits private drafts');
    const projectHistory=expect(await request(olderPath.replace(engagementPath,projectPath),{identity:applicant}),200);
    const projectIds=new Set((await scoped(projectPath)).drafts.map(row=>row.id));
    assert(projectHistory.drafts.every(row=>projectIds.has(row.id)));
    expect(await request(olderPath,{identity:applicant,scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}}),403);
    expect(await request(pagePath+'?before=invalid',{identity:applicant}),400);
    const unsupportedYear='0000'+firstPage.nextBefore.slice(4);
    expect(await request(pagePath+'?before='+encodeURIComponent(unsupportedYear),{identity:applicant}),400);
    const overduePath=`${engagementPath}/budget-approvals?overdueOnly=true`;
    const overduePage=expect(await request(overduePath,{identity:applicant}),200);
    assert.equal(overduePage.nextBefore,undefined);
    const overdue=overduePage.drafts;
    assert.deepEqual(overdue.map(row=>row.id),[older]);
    assert.equal(overdue[0].stageDeadline.overdue,true);
    assert.deepEqual(expect(await request(overduePath,{identity:first}),200).drafts.map(row=>row.id),[older]);
    expect(await request(overduePath,{identity:first,scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}}),403);

    await pool.query(`create function refuse_synthetic_stage_delivery_audit() returns trigger
      language plpgsql as $$ begin raise exception 'Synthetic timed approval audit refusal'; end $$;
      create trigger refuse_synthetic_stage_delivery_audit before insert on audit_logs
      for each row when (new.action='Deliver Timed Approval Notice')
      execute function refuse_synthetic_stage_delivery_audit()`);
    try {
      await assert.rejects(processOverdueWork(pool,{}),/Synthetic timed approval audit refusal/);
      assert.equal((await pool.query('select 1 from commercial_review_stage_notice_events where draft_id=$1',[older])).rowCount,0);
      await assertTimedApprovalAudits(pool,f,older,'CommercialReview',[]);
    } finally {
      await pool.query(`drop trigger refuse_synthetic_stage_delivery_audit on audit_logs;
        drop function refuse_synthetic_stage_delivery_audit()`);
    }

    await Promise.all([processOverdueWork(pool,{}),processOverdueWork(pool,{})]);
    await processOverdueWork(pool,{});
    const [overdueAudit]=await assertTimedApprovalAudits(pool,f,older,'CommercialReview',[['Overdue',1,1,'STAGE_OVERDUE']]);
    const {rows:[clock]}=await pool.query('select due_at,opened_operation_id from commercial_review_stage_notice_clocks where draft_id=$1 and stage=0',[older]);
    assert.equal(Date.parse(overdueAudit.new_value.dueAt),clock.due_at.getTime());
    assert.equal(overdueAudit.new_value.sourceOperationId,clock.opened_operation_id);
    await assertTimedApprovalAudits(pool,f,reminder,'CommercialReview',[['Reminder',1,1,'REMINDER_WINDOW']]);
    const inbox=expect(await request(inboxPath,{identity:first}),200);
    const [lateNotice]=inbox.notifications.filter(n=>n.draftId===older&&n.eventKey==='approval.overdue_or_escalated');
    const reminders=inbox.notifications.filter(n=>n.draftId===reminder&&n.reminder);
    assert.equal(reminders.length,1);
    assert.deepEqual(reminders[0].reasons,['current_stage_approver']);
    assert.equal(reminders[0].eventKey,'approval.action_required');
    assert.equal(lateNotice.policyClass,'CONTROL_MANDATORY');
    await assertApprovalStageIntent(pool,lateNotice,first.id,'Budget');
    assert.equal(lateNotice.locale,'fr-CA');
    assert.equal(lateNotice.title,'Délai dépassé');
    assert.equal(lateNotice.body,`Étape 1 pour Engagement/${engagementId}.`);
    assert.deepEqual(lateNotice.reasons,['current_stage_approver','escalation_target']);
    assert(!(await notify(second)).some(n=>n.draftId===older||n.draftId===reminder));
    const read=`${inboxPath}/${lateNotice.id}/read`;
    const requesterInbox=expect(await request(inboxPath,{identity:applicant}),200);
    expect(await post(read,{expectedOwnerKey:requesterInbox.ownerKey}),404);
    const marked=expect(await post(read,{expectedOwnerKey:inbox.ownerKey},first),200).notification;
    assert(marked.readAt);
    assert.equal(expect(await post(read,{expectedOwnerKey:inbox.ownerKey},first),200).notification.readAt,marked.readAt);
    assert.equal((await pool.query(
      'select count(*)::int n from commercial_review_stage_notice_receipts where event_id=$1',[lateNotice.operationId])).rows[0].n,1);
    const history=expect(await request(overduePath,{identity:first}),200).drafts[0].stageNoticeHistory;
    assert.deepEqual(history,[{stage:0,dueAt:overdue[0].stageDeadline.dueAt,kind:'Overdue',attempts:1,status:'Delivered'}]);

    const deniedDelivery=await seedElapsedCommercialReviewStage(pool,draft.id,applicant,32);
    await pool.query('update user_organization_scopes set active=false where user_id=$1 and legal_entity_id=$2',[first.id,f.legalEntityId]);
    await processOverdueWork(pool,{});
    await processOverdueWork(pool,{});
    const failures=(await pool.query(`select a.attempt,a.failure,r.id receipt from commercial_review_stage_notice_events e
      join commercial_review_stage_notice_attempts a on a.event_id=e.id
      left join commercial_review_stage_notice_receipts r on r.event_id=e.id where e.draft_id=$1`,[deniedDelivery])).rows;
    assert.deepEqual(failures,[{attempt:1,failure:'RECIPIENT_UNAVAILABLE',receipt:null}]);
    await assertTimedApprovalAudits(pool,f,deniedDelivery,'CommercialReview',[['Overdue',1,0,'RECIPIENT_UNAVAILABLE']]);
    const deniedHistory=expect(await request(overduePath,{identity:applicant}),200).drafts.find(row=>row.id===deniedDelivery).stageNoticeHistory;
    assert.equal(deniedHistory[0].status,'Recipient unavailable');
    await pool.query('update user_organization_scopes set active=true where user_id=$1 and legal_entity_id=$2',[first.id,f.legalEntityId]);
    const replaced=await post(`${engagementPath}/budget-policy`,{...config([first]),expectedPolicyId:engagementPolicy});
    const replacement=expect(replaced,201).id;
    assert.deepEqual(expect(await request(overduePath,{identity:first}),200).drafts,[]);
    assert.equal((await pool.query('select stage_due_minutes from budget_approval_policies where id=$1',[engagementPolicy])).rows[0].stage_due_minutes,30);
    const audit=await assertCommercialPolicyAudit(pool,'Configure Budget Approval',applicant,replaced.response,{
      before:{policyId:engagementPolicy,version:1,effectiveFrom:today,enabled:true,stageCount:2},
      after:{policyId:replacement,version:2,effectiveFrom:today,enabled:true,stageCount:1},
    });
    assert.equal(audit.old_value.stageDueMinutes,30);
    assert.equal(audit.new_value.stageDueMinutes,null);
    assert.match(audit.old_value.stageNotices.overdueTemplateDigest,/^[a-f0-9]{64}$/);
    assert.equal(audit.new_value.stageNotices,null);
    for (const {type,approved} of [{type:'Engagement',approved:true},{type:'Project',approved:false},{type:'Project',approved:true}]) {
      const candidate=await createAmendmentHierarchy(request,`SYN-BUDGET-STALE-${type.toUpperCase()}-${approved?'APPROVED':'PENDING'}`);
      const reviewedVersion=await seedApplicableAmendmentVersion(pool,applicant,candidate.contract,today);
      const contractScope=await amendmentWorkspace(request,'Contract',candidate.contract.id);
      await amendmentApply(request,'Contract',candidate.contract.id,amendmentInput(contractScope,reviewedVersion,{effectiveOn}));
      if (type==='Project') {
        const parent=await amendmentWorkspace(request,'Engagement',candidate.engagement.id);
        await amendmentApply(request,'Engagement',candidate.engagement.id,amendmentInput(parent,reviewedVersion,{effectiveOn}));
      }
      const sourceId=(type==='Project'?candidate.project:candidate.engagement).id;
      const path=route(type,sourceId);
      const configured=expect(await post(path+'/budget-policy',config([first])),201);
      const workspace=await amendmentWorkspace(request,type,sourceId);
      const terms=amendmentInput(workspace,reviewedVersion,{effectiveOn,budget:type==='Project'?'4200.0004':'9000.0123',approvalReference:staged});
      const preview=await amendmentPreview(request,type,sourceId,terms);
      const proposed=expect(await post(path+'/budget-drafts',{draftId:randomUUID(),expectedPolicyId:configured.id,
        amendment:{...terms,previewToken:preview.previewToken}}),201);
      const reviewPath=path+'/budget-drafts/'+proposed.id;
      expect(await post(reviewPath+'/submit',{requestId:randomUUID()}),201);
      const decision={requestId:randomUUID(),expectedStage:0,outcome:'Approved',reason:'Synthetic pinned budget review'};
      const inspect=closureReviewBlockers(pool,type,type==='Project'?{projectIds:[sourceId]}:{engagementIds:[sourceId]});
      assert.deepEqual(await inspect(applicant),['awaitingDecision']);
      const resolutionPath=reviewPath+'/resolutions';
      const sourcePins={amendmentSequence:workspace.sequence,lifecycleSequence:workspace.lifecycle.sequence,contractVersion:reviewedVersion.version+1};
      const resolutionCommand={requestId:randomUUID(),expectedPolicyId:configured.id,expectedApprovalSequence:1,
        expectedSourcePins:sourcePins,reason:'Synthetic stale approval resolved after replacement terms'};
      if (approved) {
        assert.equal(expect(await post(reviewPath+'/decide',decision,first),201).status,'Approved');
        if (type==='Project') expect(await post(resolutionPath,resolutionCommand,first),409);
        assert.deepEqual(await inspect(applicant),['approvedAwaitingApplication']);
      }
      const latest=expect(await request('/contracts/'+candidate.contract.id),200);
      await seedApplicableAmendmentVersion(pool,applicant,latest,addUtcDays(today,1));
      assert.equal((await scoped(path)).currentPolicyId,configured.id);
      const stale=approved?await post(reviewPath+'/adopt',{}):await post(reviewPath+'/decide',decision,first);
      assert.equal(expect(stale,409).error.code,'COMMERCIAL_AMENDMENT_CONFLICT');
      assert.deepEqual(await inspect(applicant),['needsRevalidation'],type+' budget source version changed');
      const preflight=expect(await request(`/lifecycle/${type}/${sourceId}/preflight`,{identity:applicant}),200);
      assert.equal(preflight.available,false);
      assert(preflight.terminalBlockers.includes('needsRevalidation'));
      const withdrawn=await post(reviewPath+'/withdrawals',{requestId:randomUUID(),expectedPolicyId:configured.id,
        expectedStage:0,reason:'Synthetic retired stale budget proposal'});
      if (!approved) {
        expect(await post(resolutionPath,resolutionCommand,first),409);
        assert.equal(expect(withdrawn,201).status,'Withdrawn');
        assert.deepEqual(await inspect(applicant),[]);
      } else {

        expect(withdrawn,409);
        assert.deepEqual(await inspect(applicant),['needsRevalidation']);
        const review=async actor=>(await scoped(path,actor)).drafts.find(item=>item.id===proposed.id);
        if(type==='Engagement') {
          const previous=await review(first);
          assert.equal(previous.status,'Approved');
          assert.equal(previous.resolutionPins,undefined);
          expect(await post(resolutionPath,resolutionCommand,first),409);
          assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom(resolutionMigration));
          assert.deepEqual((await migrateCommercialDatabase(pool)).applied,[]);
          assert.deepEqual((await review(first)).history,previous.history);
        }
        assert.deepEqual((await review(first)).resolutionPins,sourcePins);
        assert.equal((await review(applicant)).sourceChanged,true);
        assert.equal((await review(applicant)).resolutionPins,undefined);
        assert.equal(await review(second),undefined);
        expect(await post(resolutionPath,resolutionCommand,applicant),403);
        expect(await post(resolutionPath,resolutionCommand,second),403);
        expect(await post(resolutionPath,{...resolutionCommand,expectedApprovalSequence:2},first),409);
        expect(await post(resolutionPath,{...resolutionCommand,expectedSourcePins:{...sourcePins,contractVersion:reviewedVersion.version}},first),409);
        expect(await request(resolutionPath,{method:'POST',identity:first,body:resolutionCommand,
          scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}}),403);
        let resolver=first;
        if (type==='Project') {
          const replacement=expect(await post(path+'/budget-policy',{...config([second]),expectedPolicyId:configured.id}),201);
          assert.equal((await scoped(path)).currentPolicyId,replacement.id);
          assert.deepEqual((await review(second)).resolutionPins,sourcePins);
          await pool.query('update user_organization_scopes set active=false where user_id=$1 and legal_entity_id=$2',[first.id,f.legalEntityId]);
          try {
            expect(await post(resolutionPath,resolutionCommand,first),403);
          } finally {
            await pool.query('update user_organization_scopes set active=true where user_id=$1 and legal_entity_id=$2',[first.id,f.legalEntityId]);
          }
          resolver=second;
        }
        const auditUnavailable=await withMissingStagedReviewWitness(pool,()=>post(resolutionPath,resolutionCommand,resolver));
        assert.equal(expect(auditUnavailable,409).error.code,'BUDGET_APPROVAL_AUDIT_UNAVAILABLE');
        assert.deepEqual(await inspect(applicant),['needsRevalidation']);
        assert.equal((await review(resolver)).status,'Approved');
        const history=(await review(resolver)).history;
        const [left,right]=await Promise.all([
          post(resolutionPath,resolutionCommand,resolver),post(resolutionPath,resolutionCommand,resolver),
        ]);
        const resolved=expect(left,201),replayed=expect(right,201);
        assert.equal(resolved.status,'Superseded');
        assert.deepEqual(resolved.resolution,replayed.resolution);
        assert.deepEqual(resolved.history,history);
        assert.equal(resolved.amendmentId,null);
        assert.deepEqual(await inspect(applicant),[]);
        const preflightAfter=expect(await request(`/lifecycle/${type}/${sourceId}/preflight`,{identity:applicant}),200);
        assert(!preflightAfter.terminalBlockers.includes('needsRevalidation'));
        assert.equal((await closureReviewCounts(request,type,sourceId,type)(applicant))?.awaitingApplication??0,0);
        assert.deepEqual((await review(applicant)).resolution,resolved.resolution);
        await assertCommercialApprovalRecords(pool,request,{path:path+'/budget-approvals',identity:applicant,
          kind:type==='Engagement'?'EngagementBudget':'ProjectBudget',sourceId,states:[[proposed.id,'Superseded']]});
        expect(await post(resolutionPath,{...resolutionCommand,reason:'Different resolution reason'},resolver),409);
        expect(await post(reviewPath+'/adopt',{}),409);
        const {rows:audits}=await pool.query(`select user_id,active_role,organization_id,legal_entity_id,old_value,new_value
          from audit_logs where action='Resolve Stale Budget Approval' and entity_id=$1`,[proposed.id]);
        assert.equal(audits.length,1);
        assert.deepEqual([audits[0].user_id,audits[0].active_role,audits[0].organization_id,audits[0].legal_entity_id],
          [resolver.id,resolver.role,f.organizationId,f.legalEntityId]);
        assert.equal(audits[0].old_value.status,'Approved');
        assert.equal(audits[0].new_value.resolutionId,resolved.resolution.id);
        assert.deepEqual(audits[0].new_value.observedPins,sourcePins);
      }
    }
    await assertApprovalCompletionProjection(pool,'Budget');
  });
});
console.log('Budget approvals passed populated migration, scoped recipients, two stages, replay, correction, fail-closed adoption and protected future effect.');
