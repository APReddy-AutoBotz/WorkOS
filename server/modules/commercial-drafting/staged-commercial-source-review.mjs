import {commercialApprovalRecordPage, noStoreCommercialApprovalRecords} from './commercial-approval-records.mjs';
import {createHash, randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {fail} from './contracts.mjs';
import {commercialActiveDraftSql,commercialWithdrawalAvailable,commercialWithdrawalFields,commercialWithdrawalInput,
  withdrawCommercialReview} from './commercial-review-withdrawal.mjs';
import {stagedCommercialReview} from './budget-approvals.mjs';
import {commercialReviewBefore,commercialReviewPage,commercialReviewPageOrder,commercialReviewPageStamp,commercialReviewQuery} from './commercial-review-pages.mjs';
import {beginStagedReviewAudit,stagedReviewAuditValues} from './staged-review-audit.mjs';
import {commercialReviewNoticeSettings,validateCommercialReviewNotices} from './review-stage-notices.mjs';
import {commercialReviewPolicyAudit,commercialReviewPolicyAuditColumns} from './review-policy-audit.mjs';
import {commercialReviewCanDecide,commercialReviewStageDelegate} from './review-delegation.mjs';
import {commercialReviewApplicationPermissions,commercialReviewDecisionPermissions,commercialReviewFinalizerSql,commercialReviewOwnerSql,
  commercialReviewVisibleSql} from './commercial-review-visibility.mjs';

const manage='commercial.contracts.manage';
const inbox=['commercial.contracts.view','notifications.view'];
const uuid=z.string().uuid();
const reason=z.string().trim().min(3).max(1000);
const person=z.object({userId:uuid,role:z.string().trim().min(1).max(80)}).strict();
const {history,transition,emit,submitInput,decisionInput,stageDueMinutes}=stagedCommercialReview;
const policySchema=z.object({expectedPolicyId:uuid.nullable(),effectiveFrom:z.string().date(),enabled:z.boolean(),
  owner:person,stages:z.array(person).min(1).max(10),reason,stageDueMinutes,stageNotices:commercialReviewNoticeSettings}).strict()
  .refine(x=>new Set(x.stages.map(stage=>stage.userId)).size===x.stages.length
    && (x.enabled || (x.stageDueMinutes===undefined && x.stageNotices===undefined)));
const empty=z.object({}).strict();
const keys=r=>[r.organizationScope.organizationId,r.organizationScope.legalEntityId,r.params.id];
const actor=r=>({userId:r.user.sub,role:r.user.activeRole});
const one=async(c,sql,args)=>(await c.query(sql,args)).rows[0];
export function registerStagedCommercialSourceReview(router,handle,audit,source) {
  const {kind,path,configure,decidePermission,finalPermission,finalAction,finalSchema,
    label,errorPrefix,readSource,canPropose,proposalSchema,proposalCommand,evidence,join,linkedColumns,finalize,appliedIdField}=source;
  const proposerPermissions=[...new Set([...inbox,manage,...(source.proposerPermissions??[])])];
  const reviewerPermissions=commercialReviewDecisionPermissions(decidePermission,source.reviewerPermissions);
  const eventOptions={reviewPermissions:reviewerPermissions,eventIdentity:source.eventIdentity,authorize:identity,noticeSource:kind};
  const stale=()=>fail(409,errorPrefix+'_STALE','Reload the current commercial terms, policy and stage before continuing.');
  const denied=()=>fail(403,errorPrefix+'_DENIED','Current scoped '+label.toLowerCase()+' authority is required.');

  async function policy(c,r) {
    const active=await one(c,'select budget_approval_current_policy($1,$2,$4,$3) id',[...keys(r),kind]);
    const latest=await one(c,`select ${commercialReviewPolicyAuditColumns} from budget_approval_policies
      where (organization_id,legal_entity_id,entity_type,entity_id)=($1,$2,$4,$3) order by version desc limit 1`,[...keys(r),kind]);
    return {active:active.id,latest};
  }

  async function identity(c,r,account,permissions,lock=true) {
    const [org,legal]=keys(r);
    if (lock) await c.query('select lock_commercial_candidate_identity($1,$2,$3,$4)',[org,legal,account.userId,account.role]);
    const found=await one(c,'select id,employee_record_id from users where id=$3 and budget_approval_actor_valid($1,$2,$3,$4,$5)',
      [org,legal,account.userId,account.role,permissions]);
    if (!found) denied();
    return found;
  }

  async function owner(c,r,userId,role) {
    const [org,legal]=keys(r);
    const account=await identity(c,r,{userId,role},inbox);
    const valid=await one(c,'select po_release_review_owner_valid($1,$2,$3,$4,$5) valid',[org,legal,userId,role,account.employee_record_id]);
    const worker=source.ownerWorker?await source.ownerWorker(c,r):account.employee_record_id;
    if (!valid.valid || worker!==account.employee_record_id)
      fail(409,source.ownerError??errorPrefix+'_OWNER_UNAVAILABLE','The change owner needs a current worker link in this legal entity.');
    return account;
  }

  async function independent(c,r,reviewer,author,changeOwner) {
    const account=await identity(c,r,reviewer,reviewerPermissions);
    for (const participant of [author,changeOwner]) {
      if (participant && (account.id===participant.id || (account.employee_record_id && account.employee_record_id===participant.employee_record_id))) denied();
    }
  }

  const selectReview=`select d.*,${commercialReviewPageStamp},p.organization_id,p.legal_entity_id,p.owner_role,p.owner_user_id,p.stages,p.stage_notices,${linkedColumns}
    from budget_approval_drafts d join budget_approval_policies p on p.id=d.policy_id
    ${join}
    where (p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id)=($1,$2,'${kind}',$3)`;

  async function review(c,r) {
    if (!uuid.safeParse(r.params.draftId).success) stale();
    const row=await one(c,`${selectReview} and d.id=$4`,[...keys(r),r.params.draftId]);
    if (!row) fail(404,errorPrefix+'_UNAVAILABLE','The scoped commercial review was not found.');
    return row;
  }

  async function view(c,r,row) {
    const state=await history(c,row), owns=row.proposer_id===r.user.sub&&row.proposer_role===r.user.activeRole;
    return {id:row.id,policyId:row.policy_id,status:state.status,stage:state.stage,terms:row.after_terms,reason:source.reason(row.command),
      ...source.reviewFields?.(r,row),
      owns,...commercialWithdrawalFields(state,owns),
      canDecide:commercialReviewCanDecide(state,row.stages,actor(r)),
      ...(state.stageDeadline?{stageDeadline:state.stageDeadline}:{}),
      ...(state.noticeHistory?.length?{stageNoticeHistory:state.noticeHistory}:{}),
      ...(state.delegations?.length?{delegations:state.delegations}:{}),
      history:state.rows.map(({sequence,outcome,actor_id,active_role,reason,delegation_binding_id,created_at})=>(
        {sequence,outcome,actorId:actor_id,role:active_role,reason,
          ...(delegation_binding_id?{delegationBindingId:delegation_binding_id,createdAt:created_at}:{})}))};
  }

  async function checkCurrent(c,r,row) {
    const record=await readSource(c,r);
    if (record.released || !canPropose(record,row.proposer_id) || (await policy(c,r)).active!==row.policy_id) stale();
    const changeOwner=await owner(c,r,row.owner_user_id,row.owner_role);
    if (changeOwner.id!==row.owner_id || changeOwner.employee_record_id!==row.owner_employee_id) stale();
    const terms=await evidence(c,r,row.command,record);
    if (!isDeepStrictEqual(terms.before,row.before_terms)||!isDeepStrictEqual(terms.after,row.after_terms)) stale();
    const author=await identity(c,r,{userId:row.proposer_id,role:row.proposer_role},proposerPermissions);
    return {author,changeOwner};
  }

  function assertReplay(row,r,sequence,outcome,comment) {
    if (row.actor_id!==r.user.sub || row.active_role!==r.user.activeRole || row.sequence!==sequence ||
      row.outcome!==outcome || row.reason!==comment) stale();
  }

  const recordAudit=(c,r,audit,action,id,oldValue,newValue)=>audit(c,r,{module:'Commercial Approvals',action,
    entityType:label,entityId:id,oldValue,newValue,source:'Web',
    details:'Scoped commercial review evidence retained.',reason:'See the protected review record.'});

  const beginSourceAudit=(c,r)=>beginStagedReviewAudit(c,r,'202_wos06_staged_source_review_audit');

  function recordSourceAudit(c,r,row,operation,enabled,before,after,transition) {
    const values=stagedReviewAuditValues(r,row,enabled,before,after,transition);
    return recordAudit(c,r,audit,operation+' '+label,row.id,values.before,values.after);
  }


  async function scopedPage(c,r,query) {
    const record=await readSource(c,r), person=actor(r);
    const ownerWorker=source.ownerWorker?await source.ownerWorker(c,r):null;
    const actorScope={organization:'$1',legalEntity:'$2',user:'$4',role:'$5'};
    const participantScope=commercialReviewVisibleSql({...actorScope,stageIdentity:'$6::jsonb',reviewerPermissions:'$7',
      owner:commercialReviewOwnerSql({...actorScope,sourceWorker:'not $11::boolean or d.owner_employee_id=$10::text'}),
      finalizer:commercialReviewFinalizerSql({...actorScope,enabled:'$9',permissions:'$8'}),
    });
    const {rows}=await c.query(`${selectReview} and ${participantScope}
      and (not $12::boolean or commercial_review_stage_due_at(d.id,$1,$2)<=transaction_timestamp())
      and ${commercialReviewBefore(13,14)} ${commercialReviewPageOrder}`,[...keys(r),person.userId,person.role,JSON.stringify([person]),
        reviewerPermissions,commercialReviewApplicationPermissions(finalPermission),source.canFinalizeOtherProposals===true,
        ownerWorker,Boolean(source.ownerWorker),query.overdueOnly==='true',...(query.before??[null,null])]);
    return {record,person,rows};
  }

  router.get(path,handle(commercialReviewQuery,false,async(c,r,query)=>{
    const {record,person,rows}=await scopedPage(c,r,query), configured=await policy(c,r);
    const page=await commercialReviewPage(rows,row=>view(c,r,row));
    const [org,legal]=keys(r);
    const notices=configured.latest?.stage_notices && (await one(c,'select budget_approval_actor_valid($1,$2,$3,$4,$5) allowed',
      [org,legal,person.userId,person.role,['commercial.contracts.view',configure]])).allowed;
    return {currentPolicyId:configured.active,latestPolicyId:configured.latest?.id??null,today:record.today,
      ...(configured.latest?.stage_due_minutes!=null?{latestStageDueMinutes:configured.latest.stage_due_minutes}:{}),
      ...(notices?{latestStageNotices:configured.latest.stage_notices}:{}),
      canPropose:!record.released&&canPropose(record,r.user.sub),...page};
  }));

  router.get(`${path}/approval-records`,noStoreCommercialApprovalRecords,
    handle(commercialReviewQuery,false,async(c,r,query)=>{
      const {rows}=await scopedPage(c,r,query);
      return commercialApprovalRecordPage(r,kind,rows,row=>history(c,row));
    }));

  router.post(`${path}/policy`,handle(policySchema,true,async(c,r,input)=>{
    await identity(c,r,actor(r),['commercial.contracts.view',configure]);
    const record=await readSource(c,r), configured=await policy(c,r);
    if (record.released || (configured.latest?.id??null)!==input.expectedPolicyId || input.effectiveFrom<record.today ||
      (configured.latest && input.effectiveFrom<configured.latest.effective_date)) stale();
    if (input.enabled) {
      const changeOwner=await owner(c,r,input.owner.userId,input.owner.role);
      const author=record.created_by?await one(c,'select id,employee_record_id from users where id=$1 for share',[record.created_by]):null;
      for (const reviewer of input.stages) await independent(c,r,reviewer,author,changeOwner);
    }
    const id=randomUUID();
    const [org,legal,sourceId]=keys(r);
    await validateCommercialReviewNotices(c,[org,legal,kind,sourceId],input.stageNotices,input.stageDueMinutes);
    const saved=await one(c,`insert into budget_approval_policies(id,organization_id,legal_entity_id,entity_type,entity_id,version,
      effective_from,enabled,owner_user_id,owner_role,stages,actor_id,active_role,reason,stage_due_minutes,stage_notices)
      values($1,$2,$3,$14,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$15,$16) returning ${commercialReviewPolicyAuditColumns}`,
    [id,...keys(r),(configured.latest?.version??0)+1,input.effectiveFrom,input.enabled,input.owner.userId,input.owner.role,
      JSON.stringify(input.stages),r.user.sub,r.user.activeRole,input.reason,kind,input.stageDueMinutes??null,input.stageNotices??null]);
    const {before,after}=commercialReviewPolicyAudit(configured.latest,saved);
    await recordAudit(c,r,audit,`Configure ${label}`,id,before,after);
    return {id};
  },configure));

  router.post(path,handle(proposalSchema,true,async(c,r,input)=>{
    const record=await readSource(c,r);
    if (!canPropose(record,r.user.sub)) denied();
    const command=proposalCommand(input);
    const previous=await one(c,`${selectReview} and d.id=$4`,[...keys(r),input.draftId]);
    if (previous) {
      if (previous.proposer_id!==r.user.sub || previous.proposer_role!==r.user.activeRole || previous.policy_id!==input.expectedPolicyId || !isDeepStrictEqual(previous.command,command)) stale();
      return view(c,r,previous);
    }
    if (record.released || (await policy(c,r)).active!==input.expectedPolicyId) stale();
    const active=await one(c,'select * from budget_approval_policies where id=$1',[input.expectedPolicyId]);
    const terms=await evidence(c,r,command,record);
    const live=commercialActiveDraftSql(await commercialWithdrawalAvailable(c),'d');
    const existing=await one(c,`${selectReview} and d.policy_id=$4 and d.after_terms=$5::jsonb
      and ${live} and not exists(select from budget_approval_transitions where draft_id=d.id and outcome='Rejected') limit 1`,
    [...keys(r),active.id,JSON.stringify(terms.after)]);
    if (existing) stale();
    const changeOwner=await owner(c,r,active.owner_user_id,active.owner_role);
    const author=await identity(c,r,actor(r),proposerPermissions);
    for (const reviewer of active.stages) await independent(c,r,reviewer,author,changeOwner);
    const witness=createHash('sha256').update(JSON.stringify(terms)).digest('hex');
    const sourceAudit=await beginSourceAudit(c,r);
    const row=await one(c,`insert into budget_approval_drafts(id,policy_id,proposer_id,proposer_role,owner_id,owner_employee_id,
      command,before_terms,after_terms,witness) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,
    [input.draftId,active.id,r.user.sub,r.user.activeRole,changeOwner.id,changeOwner.employee_record_id,command,terms.before,terms.after,witness]);
    const saved={...row,organization_id:active.organization_id,legal_entity_id:active.legal_entity_id,owner_role:active.owner_role,stages:active.stages};
    await emit(c,r,saved,'commercial.approval_required',null,null,eventOptions);
    await recordSourceAudit(c,r,row,'Save',sourceAudit,null,sourceAudit?{status:'Draft',stage:null}:{status:'Draft'});
    return view(c,r,saved);
  },manage));

  router.post(`${path}/:draftId/submit`,handle(submitInput,true,async(c,r,input)=>{
    const row=await review(c,r), state=await history(c,row);
    if (row.proposer_id!==r.user.sub || row.proposer_role!==r.user.activeRole) denied();
    const comment='Submit '+label.toLowerCase();
    const previous=state.rows.find(item=>item.request_id===input.requestId);
    if (previous) {assertReplay(previous,r,0,'Submitted',comment);return view(c,r,row);}
    if (state.status!=='Draft') stale();
    const {author,changeOwner}=await checkCurrent(c,r,row);
    for (const reviewer of row.stages) await independent(c,r,reviewer,author,changeOwner);
    const sourceAudit=await beginSourceAudit(c,r);
    await transition(c,r,row,0,'Submitted',input.requestId,comment);
    await emit(c,r,row,'approval.action_required',0,row.stages[0],eventOptions);
    await recordSourceAudit(c,r,row,'Submit',sourceAudit,sourceAudit?{status:'Draft',stage:null}:{status:'Draft'},
      {status:'Pending',stage:0},{sequence:0,outcome:'Submitted'});
    return view(c,r,row);
  },manage));

  router.post(`${path}/:draftId/decide`,handle(decisionInput,true,async(c,r,input)=>{
    const row=await review(c,r), state=await history(c,row), reviewer=row.stages[input.expectedStage];
    if (reviewer?.role!==r.user.activeRole ||
      (reviewer.userId!==r.user.sub && await commercialReviewStageDelegate(c,row.id,input.expectedStage)!==r.user.sub)) denied();
    await identity(c,r,reviewer,reviewerPermissions);
    const sequence=input.expectedStage+1, previous=state.rows.find(item=>item.request_id===input.requestId);
    if (previous) {assertReplay(previous,r,sequence,input.outcome,input.reason);return view(c,r,row);}
    if (state.status!=='Pending'||state.stage!==input.expectedStage) stale();
    const {author,changeOwner}=await checkCurrent(c,r,row);
    await independent(c,r,reviewer,author,changeOwner);
    const next=input.outcome==='Approved'?row.stages[sequence]:null;
    if (next) await independent(c,r,next,author,changeOwner);
    const sourceAudit=await beginSourceAudit(c,r);
    await transition(c,r,row,sequence,input.outcome,input.requestId,input.reason);
    const key=input.outcome==='Rejected'?'approval.rejected_or_correction_required':next?'approval.action_required':'approval.completed';
    await emit(c,r,row,key,sequence,next,eventOptions);
    const saved=await view(c,r,row);
    const {delegationBindingId}=saved.history.at(-1);
    await recordSourceAudit(c,r,row,'Decide',sourceAudit,{status:state.status,stage:state.stage},
      {status:saved.status,stage:saved.stage,...(delegationBindingId?{delegationBindingId}:{})},{sequence,outcome:input.outcome});
    return saved;
  },decidePermission));

  router.post(`${path}/:draftId/withdrawals`,handle(commercialWithdrawalInput,true,async(c,r,input)=>{
    const row=await review(c,r), state=await history(c,row);
    await withdrawCommercialReview(c,r,row,state,input,audit);
    return view(c,r,row);
  },manage));

  router.post(`${path}/:draftId/${finalAction}`,handle(finalSchema,true,async(c,r,input)=>{
    const row=await review(c,r);
    if (source.canFinalizeOtherProposals!==true && (row.proposer_id!==r.user.sub || row.proposer_role!==r.user.activeRole)) denied();
    const state=await history(c,row);
    if (state.status==='Applied') return finalize(c,r,row,input,audit,state.status);
    if (state.status!=='Approved') stale();
    await checkCurrent(c,r,row);
    const sourceAudit=await beginSourceAudit(c,r);
    const result=await finalize(c,r,row,input,audit,state.status);
    if (sourceAudit) await recordSourceAudit(c,r,row,'Apply',true,{status:'Approved',stage:null},
      {status:'Applied',stage:null,appliedId:result[appliedIdField]});
    return result;
  },finalPermission));
}
