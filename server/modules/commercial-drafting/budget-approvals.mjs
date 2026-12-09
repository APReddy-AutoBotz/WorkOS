import {commercialApprovalRecordPage, noStoreCommercialApprovalRecords} from './commercial-approval-records.mjs';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {approvalState,budgetApprovalEventIdentity} from '../../../shared/work-approval.mjs';
import {decimalAmount,fail} from './contracts.mjs';
import {amendmentCommandSchema,stagedBudgetReference as reference} from './amendment-contracts.mjs';
import {appendAmendment,getAmendmentWorkspace,validateAmendment} from './amendment-service.mjs';
import {commercialReviewNoticeSettings,commercialReviewStageNoticeHistory,
  validateCommercialReviewNotices} from './review-stage-notices.mjs';
import {commercialReviewPolicyAudit,commercialReviewPolicyAuditColumns} from './review-policy-audit.mjs';
import {beginStagedReviewAudit,stagedReviewAuditValues} from './staged-review-audit.mjs';
import {commercialReviewCanDecide,commercialReviewDelegations,commercialReviewStageDelegate} from './review-delegation.mjs';
import {commercialPromptKey, enqueueApprovalNoticeChannels} from '../notifications/protected-approval-channel-queue.mjs';
import {commercialActiveDraftSql,commercialWithdrawalAvailable,commercialWithdrawalFields,commercialWithdrawalInput,
  readCommercialWithdrawal,withdrawCommercialReview} from './commercial-review-withdrawal.mjs';
import {budgetResolutionAvailable,budgetResolutionInput,readBudgetResolution,resolveBudgetReview,unresolvedBudgetReviewSql} from './budget-review-resolution.mjs';
import {budgetReviewDecisionPermissions,commercialReviewVisibleSql} from './commercial-review-visibility.mjs';
import {commercialReviewBefore,commercialReviewPage,commercialReviewPageOrder,commercialReviewPageStamp,commercialReviewQuery} from './commercial-review-pages.mjs';

const manage = 'commercial.amendments.manage';
const configure = 'commercial.budget_approvals.configure';
const decide = 'commercial.budget_approvals.decide';
const inbox = ['commercial.contracts.view','notifications.view'];
const requester = [...inbox,manage,'commercial.lifecycle.manage'];
const reviewer = budgetReviewDecisionPermissions;
const uuid = z.string().uuid();
const role = z.string().trim().min(1).max(80);
const reason = z.string().trim().min(3).max(1000);
const empty = z.object({}).strict();
const stageDueMinutes = z.number().int().positive().max(2147483647).optional();
const policyInput = z.object({expectedPolicyId:uuid.nullable(),effectiveFrom:z.string().date(),enabled:z.boolean(),
  ownerRole:role,stages:z.array(z.object({userId:uuid,role}).strict()).min(1).max(10),reason,
  minimumBudgetValue:decimalAmount.optional(),stageDueMinutes,stageNotices:commercialReviewNoticeSettings}).strict()
  .refine(x=>new Set(x.stages.map(stage=>stage.userId)).size===x.stages.length
    && (x.enabled || (x.minimumBudgetValue===undefined && x.stageDueMinutes===undefined && x.stageNotices===undefined)));
const draftInput = z.object({draftId:uuid,expectedPolicyId:uuid,amendment:amendmentCommandSchema}).strict();
const submitInput = z.object({requestId:uuid}).strict();
const decisionInput = z.object({requestId:uuid,expectedStage:z.number().int().min(0).max(9),
  outcome:z.enum(['Approved','Rejected']),reason}).strict();
const scope = r => [r.organizationScope.organizationId,r.organizationScope.legalEntityId];
const one = async (c,sql,args) => (await c.query(sql,args)).rows[0];
const currentActor = r => ({userId:r.user.sub,role:r.user.activeRole});
const denied = () => fail(403,'BUDGET_APPROVAL_DENIED','A current scoped budget approval role is required.');
const stale = () => fail(409,'BUDGET_APPROVAL_STALE','The proposal, policy or current review stage changed. Reload the approval workspace.');

function source(r) {
  const {type,id} = r.params;
  if (!['Engagement','Project'].includes(type) || !id || id.length>200)
    fail(404,'BUDGET_APPROVAL_UNAVAILABLE','Select a governed engagement or project budget.');
  return [...scope(r),type,id];
}

async function policy(c,r) {
  const keys=source(r);
  const current=await one(c,'select budget_approval_current_policy($1,$2,$3,$4) id',keys);
  const latest=await one(c,`select *,effective_from::text as effective_date,jsonb_array_length(stages) as stage_count
    from budget_approval_policies where (organization_id,legal_entity_id,entity_type,entity_id)=($1,$2,$3,$4)
    order by version desc limit 1`,keys);
  return {current:current.id,latest};
}

async function identity(c,r,person,permissions,lock=false) {
  if (lock) await c.query('select lock_commercial_candidate_identity($1,$2,$3,$4)',[...scope(r),person.userId,person.role]);
  const current=await one(c,`select id, employee_record_id from users where id=$3
    and budget_approval_actor_valid($1,$2,$3,$4,$5)`,[...scope(r),person.userId,person.role,permissions]);
  if (!current) denied();
  return current;
}

async function resolveOwner(c,r,ownerRole) {
  const {id:employeeId}=await one(c,'select budget_approval_owner($1,$2,$3,$4) id',source(r));
  const {rows}=await c.query(`select u.id from users u join employees e on e.id=u.employee_record_id
    where e.id=$3 and e.status='Active' and (e.organization_id,e.legal_entity_id)=($1,$2)
    and budget_approval_actor_valid($1,$2,u.id,$4,$5) order by u.id limit 2 for share of u,e`,
    [...scope(r),employeeId,ownerRole,inbox]);
  if (rows.length!==1) fail(409,'BUDGET_APPROVAL_OWNER_UNAVAILABLE','A unique active account for the source owner with the configured role is required.');
  const owner={userId:rows[0].id,role:ownerRole};
  await identity(c,r,owner,inbox,true);
  return {owner,employeeId};
}

async function ensureReviewer(c,r,stage,owner,proposer) {
  const account=await identity(c,r,stage,reviewer,true);
  if (stage.userId===owner.userId || stage.userId===proposer?.id ||
    (account.employee_record_id && [owner.employeeId,proposer?.employee_record_id].includes(account.employee_record_id))) denied();
}

async function writeAudit(c,r,audit,action,id,before,after) {
  await audit(c,r,{module:'Budget Approvals',action,entityType:'BudgetApproval',entityId:id,
    oldValue:before,newValue:{budgetApprovalRecord:id,...after},reason:'Protected budget approval evidence retained.',source:'Web',
    details:'Review the scoped budget approval record for source and decision evidence.'});
}

const beginBudgetAudit=(c,r)=>beginStagedReviewAudit(c,r,'203_wos06_budget_amendment_review_audit');

function writeBudgetReviewAudit(c,r,audit,action,row,enabled,before,after,transition) {
  const values=stagedReviewAuditValues(r,row,enabled,before,after,{sourceType:r.params.type,...transition});
  return writeAudit(c,r,audit,action,row.id,values.before,values.after);
}

function participants(row) {
  return {author:{userId:row.proposer_id,role:row.proposer_role},owner:{userId:row.owner_id,role:row.owner_role}};
}

async function emit(c,r,row,key,sequence,stage,{reviewPermissions=reviewer,eventIdentity=budgetApprovalEventIdentity,authorize=identity,noticeSource}={}) {
  const {author,owner}=participants(row);
  const deliveries=key==='approval.action_required' ? [[stage,'current_stage_approver']] :
    [[author,'requester'],...(key==='approval.completed'?[]:[[owner,'commercial_change_owner']])];
  if (key==='approval.action_required') {
    const delegate=await commercialReviewStageDelegate(c,row.id,sequence);
    if (delegate) deliveries.push([{userId:delegate,role:stage.role},'current_stage_approver']);
  }
  const recipients=new Map();
  for (const [person,why] of deliveries) {
    await authorize(c,r,person,key==='approval.action_required'?reviewPermissions:inbox,true);
    const previous=recipients.get(person.userId)??{roles:new Set(),reasons:[]};
    previous.roles.add(person.role);
    previous.reasons.push(why);
    recipients.set(person.userId,previous);
  }
  const eventId=eventIdentity(row.id,sequence,key,r.operationId);
  const table=noticeSource==='PurchaseOrder'?'po_release_review_notices':noticeSource==='ContractTerms'?'contract_term_review_notices':
    noticeSource==='TmValuationPolicy'?'tm_valuation_policy_review_notices':'budget_approval_notices';
  for (const [recipient,details] of recipients) {
    const pref=key==='approval.completed' ? await one(c,`select p.in_app from notification_preferences p
      join users u on u.employee_record_id=p.employee_id where u.id=$1 and p.event_type=$2`,[recipient,key]) : null;
    const decision=key!=='approval.completed'?'Required':pref?.in_app===false?'SuppressedPreference':'Enabled';
    const reasons = details.reasons.sort();
    const {rows:[receipt]} = await c.query(`insert into ${table}(draft_id,event_id,operation_id,event_key,transition_sequence,
      recipient_id,roles,reasons,channel_decision,template_version)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9,1) returning id,created_at::text as policy_as_of`,[row.id,eventId,r.operationId,key,sequence,recipient,[...details.roles],reasons,decision]);
    const sourceKind = noticeSource ?? 'Budget';
    await enqueueApprovalNoticeChannels(c, r, {
      eventKey:key,
      sourceKind, eventId, recipientId:receipt.id, accountId:recipient, operationId:r.operationId,
      templateId:`${sourceKind}/${key}/1`, locale:'en', reasons,
      policyAsOf:key===commercialPromptKey ? receipt.policy_as_of : undefined,
    });
  }
}

export const stagedCommercialReview = {history,transition,emit,submitInput,decisionInput,stageDueMinutes};

const selectDraft=`select d.*,${commercialReviewPageStamp},p.organization_id,p.legal_entity_id,p.entity_type,p.owner_role,p.stages,p.stage_notices,a.id as amendment_id
  from budget_approval_drafts d join budget_approval_policies p on p.id=d.policy_id
  left join commercial_amendments a on a.budget_approval_id=d.id
  where (p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id)=($1,$2,$3,$4)`;

async function readDraft(c,r) {
  if (!uuid.safeParse(r.params.draftId).success) stale();
  const row=await one(c,`${selectDraft} and d.id=$5`,[...source(r),r.params.draftId]);
  if (!row) fail(404,'BUDGET_APPROVAL_UNAVAILABLE','The scoped budget approval was not found.');
  return row;
}

async function history(c,row,{actor,resolutionReady}={}) {
  const {rows}=await c.query(`with timing as materialized (select commercial_review_stage_due_at($1,$2,$3) due_at)
    select sequence,outcome,request_id,actor_id,active_role,reason,created_at,operation_id,delegation_binding_id,due_at,transaction_timestamp() observed_at,
      due_at<=transaction_timestamp() overdue,
      exists(select from commercial_review_delegation_bindings where draft_id=$1) has_delegations
    from budget_approval_transitions cross join timing where draft_id=$1 order by sequence`,
    [row.id,row.organization_id,row.legal_entity_id]);
  if (!rows.length) return {rows,status:'Draft',stage:null};
  const {status,currentStage}=approvalState(row.stages,rows.slice(1).map(t=>({sequence:t.sequence,stage:t.sequence-1,decision:t.outcome})));
  const applied=row.amendment_id||row.released_order_id||row.published_version_id;
  const disposition=status==='Pending' && !applied?await readCommercialWithdrawal(c,row.id):{};
  const budget=['Engagement','Project'].includes(row.entity_type);
  const resolution=budget && status==='Approved' && !applied && (resolutionReady??await budgetResolutionAvailable(c))
    ? await readBudgetResolution(c,row.id,actor) : {};
  const stage=disposition.withdrawal?null:currentStage;
  const stageDeadline=stage!==null&&rows[0].due_at?{stage,dueAt:rows[0].due_at,observedAt:rows[0].observed_at,overdue:rows[0].overdue}:null;
  const noticeHistory=row.stage_notices?await commercialReviewStageNoticeHistory(c,row.id):[];
  const delegations=rows[0].has_delegations?await commercialReviewDelegations(c,row.id,stage):[];
  return {...disposition,...resolution,rows,status:applied?'Applied':resolution.resolution?'Superseded':disposition.withdrawal?'Withdrawn':status,
    stage,stageDeadline,noticeHistory,delegations};
}

function view(row,state,actor) {
  const owns=row.proposer_id===actor.userId&&row.proposer_role===actor.role;
  return {id:row.id,policyId:row.policy_id,status:state.status,stage:state.stage,createdAt:row.created_at,
    before:row.before_terms,after:row.after_terms,effectiveOn:row.command.effectiveOn,reason:row.command.reason,
    amendmentId:row.amendment_id??null,owns,canDecide:commercialReviewCanDecide(state,row.stages,actor),
    ...commercialWithdrawalFields(state,owns),
    ...(state.resolution?{resolution:state.resolution}:{}),
    ...(state.sourceChanged?{sourceChanged:true}:{}),
    ...(state.resolutionPins?{resolutionPins:state.resolutionPins}:{}),
    ...(state.stageDeadline?{stageDeadline:state.stageDeadline}:{}),
    ...(state.noticeHistory?.length?{stageNoticeHistory:state.noticeHistory}:{}),
    ...(state.delegations?.length?{delegations:state.delegations}:{}),
    history:state.rows.map(t=>({sequence:t.sequence,outcome:t.outcome,actorId:t.actor_id,role:t.active_role,
      reason:t.reason,createdAt:t.created_at,...(t.delegation_binding_id?{delegationBindingId:t.delegation_binding_id}:{})}))};
}

async function checkCurrent(c,r,row) {
  const configured=await policy(c,r);
  if (configured.current!==row.policy_id) stale();
  const {owner,employeeId}=await resolveOwner(c,r,row.owner_role);
  if (owner.userId!==row.owner_id || employeeId!==row.owner_employee_id) stale();
  const preview=await validateAmendment(c,r,r.params.type,r.params.id,row.command);
  if (preview.witness!==row.witness || preview.preview.budgetReview?.required===false) stale();
  return preview;
}

function owns(row,r) {
  if (row.proposer_id!==r.user.sub || row.proposer_role!==r.user.activeRole) denied();
}

function sameRequest(previous,r,outcome,sequence,comment) {
  if (previous.actor_id!==r.user.sub || previous.active_role!==r.user.activeRole ||
    previous.outcome!==outcome || previous.sequence!==sequence || previous.reason!==comment) stale();
}

async function transition(c,r,row,sequence,outcome,requestId,comment) {
  await c.query("select set_config('workos.budget_approval_transition_context',$1,true)",
    [JSON.stringify({draftId:row.id,operationId:r.operationId,actorId:r.user.sub,role:r.user.activeRole})]);
  await c.query(`insert into budget_approval_transitions(draft_id,sequence,outcome,request_id,actor_id,active_role,reason,operation_id)
    values($1,$2,$3,$4,$5,$6,$7,$8)`,[row.id,sequence,outcome,requestId,r.user.sub,r.user.activeRole,comment,r.operationId]);
}

async function rejectConcurrentReview(c,r,policyId,command,draftId) {
  const active=commercialActiveDraftSql(await commercialWithdrawalAvailable(c),'d');
  const pending=await one(c,`${selectDraft} and d.policy_id=$5 and d.id<>$6 and a.id is null and d.command @> $7::jsonb
    and ${active}
    and exists(select 1 from budget_approval_transitions t where t.draft_id=d.id and t.sequence=0)
    and not exists(select 1 from budget_approval_transitions t where t.draft_id=d.id and
      (t.outcome='Rejected' or t.sequence=jsonb_array_length(p.stages))) limit 1`,[...source(r),policyId,draftId,
    JSON.stringify({expectedSequence:command.expectedSequence,expectedLifecycleSequence:command.expectedLifecycleSequence,
      expectedContractVersion:command.expectedContractVersion})]);
  if (pending) stale();
}

export function registerBudgetAmendmentRoutes(router,handle,audit) {
  const path='/amendments/:type/:id';
  async function scopedPage(c,r,query) {
    const keys=source(r);
    const record=await getAmendmentWorkspace(c,r,r.params.type,r.params.id);
    const actor=currentActor(r);
    const participantScope=commercialReviewVisibleSql({organization:'$1',legalEntity:'$2',user:'$5',role:'$6',
      stageIdentity:'$7::jsonb',reviewerPermissions:'$8'});
    const resolutionReady=await budgetResolutionAvailable(c);
    const resolutionScope=resolutionReady?`a.id is null and budget_review_resolution_actor_valid(p,d,$5,$6)
      and exists(select from budget_approval_transitions t where t.draft_id=d.id
        and t.sequence=jsonb_array_length(p.stages) and t.outcome='Approved')
      and (exists(select from budget_review_resolutions receipt where receipt.draft_id=d.id and receipt.actor_id=$5)
        or (${unresolvedBudgetReviewSql(true,'d')} and budget_review_resolution_pins(p,d) is not null))`:'false';
    const {rows}=await c.query(`${selectDraft} and (${participantScope} or (${resolutionScope}))
      and (not $9::boolean or commercial_review_stage_due_at(d.id,$1,$2)<=transaction_timestamp())
      and ${commercialReviewBefore(10,11)} ${commercialReviewPageOrder}`,
      [...keys,actor.userId,actor.role,JSON.stringify([actor]),reviewer,query.overdueOnly==='true',...(query.before??[null,null])]);
    return {rows,record,actor,resolutionReady};
  }

  router.get(`${path}/budget-approvals`,handle(commercialReviewQuery,false,async(c,r,query)=>{
    const {rows,record,actor,resolutionReady}=await scopedPage(c,r,query), configured=await policy(c,r);
    const page=await commercialReviewPage(rows,async row=>view(row,await history(c,row,{actor,resolutionReady}),actor));
    const notices=configured.latest?.stage_notices && (await one(c,'select budget_approval_actor_valid($1,$2,$3,$4,$5) allowed',
      [...scope(r),actor.userId,actor.role,['commercial.contracts.view',configure]])).allowed;
    return {currentPolicyId:configured.current,latestPolicyId:configured.latest?.id??null,
      ...(record.minimumBudgetValue!==undefined?{minimumBudgetValue:record.minimumBudgetValue}:{}),
      ...(configured.latest?.minimum_budget_value!=null?{latestMinimumBudgetValue:configured.latest.minimum_budget_value}:{}),
      ...(configured.latest?.stage_due_minutes!=null?{latestStageDueMinutes:configured.latest.stage_due_minutes}:{}),
      ...(notices?{latestStageNotices:configured.latest.stage_notices}:{}),
      ...page};
  }));

  router.get(`${path}/budget-approvals/approval-records`,noStoreCommercialApprovalRecords,
    handle(commercialReviewQuery,false,async(c,r,query)=>{
      const {rows,actor,resolutionReady}=await scopedPage(c,r,query);
      const kind=r.params.type==='Engagement'?'EngagementBudget':'ProjectBudget';
      return commercialApprovalRecordPage(r,kind,rows,row=>history(c,row,{actor,resolutionReady}));
    }));

  router.post(`${path}/budget-policy`,handle(policyInput,true,async(c,r,input)=>{
    const keys=source(r);
    await identity(c,r,currentActor(r),['commercial.contracts.view',configure],true);
    const record=await getAmendmentWorkspace(c,r,r.params.type,r.params.id);
    const configured=await policy(c,r);
    if ((configured.latest?.id??null)!==input.expectedPolicyId || input.effectiveFrom<record.asOf ||
      (configured.latest && input.effectiveFrom<configured.latest.effective_date)) stale();
    if (input.enabled) {
      const {owner,employeeId}=await resolveOwner(c,r,input.ownerRole);
      for (const stage of input.stages) await ensureReviewer(c,r,stage,{...owner,employeeId});
    }
    const id=randomUUID();
    await validateCommercialReviewNotices(c,keys,input.stageNotices,input.stageDueMinutes);
    const threshold=input.minimumBudgetValue===undefined?[]:[input.minimumBudgetValue,record.identity.currency];
    const saved=await one(c,`insert into budget_approval_policies(id,organization_id,legal_entity_id,entity_type,entity_id,version,effective_from,
      enabled,owner_role,stages,actor_id,active_role,reason,stage_due_minutes,stage_notices${threshold.length?',minimum_budget_value,minimum_budget_currency':''})
      values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15${threshold.length?',$16,$17':''})
      returning ${commercialReviewPolicyAuditColumns},minimum_budget_value,minimum_budget_currency`,
    [id,...keys,(configured.latest?.version??0)+1,input.effectiveFrom,input.enabled,input.ownerRole,JSON.stringify(input.stages),
      r.user.sub,r.user.activeRole,input.reason,input.stageDueMinutes??null,input.stageNotices??null,...threshold]);
    const {before,after}=commercialReviewPolicyAudit(configured.latest,saved,{includeBudgetThreshold:true});
    await writeAudit(c,r,audit,'Configure Budget Approval',id,before,after);
    return {id};
  },configure));

  router.post(`${path}/budget-drafts`,handle(draftInput,true,async(c,r,input)=>{
    const keys=source(r);
    const {previewToken,...command}=input.amendment;
    const existing=await one(c,`${selectDraft} and d.id=$5`,[...keys,input.draftId]);
    if (existing) {
      owns(existing,r);
      if (existing.policy_id!==input.expectedPolicyId || !isDeepStrictEqual(existing.command,command)) stale();
      return view(existing,await history(c,existing),currentActor(r));
    }
    const configured=await policy(c,r);
    if (configured.current!==input.expectedPolicyId) stale();
    const active=await one(c,'select * from budget_approval_policies where id=$1',[configured.current]);
    const {owner,employeeId}=await resolveOwner(c,r,active.owner_role);
    const {preview,witness}=await validateAmendment(c,r,r.params.type,r.params.id,command);
    if (preview.previewToken!==previewToken) stale();
    if (!preview.budgetReview && command.approvalReference!==reference) stale();
    const change=await one(c,'select budget_approval_changed($1::jsonb,$2::jsonb) changed',[preview.before,preview.after]);
    if (!change.changed || preview.budgetReview?.required===false)
      fail(422,'BUDGET_APPROVAL_CHANGE_REQUIRED','The proposed terms do not meet the effective budget review policy.');
    await rejectConcurrentReview(c,r,active.id,command,input.draftId);
    const conflicts=await c.query(`${selectDraft} and d.policy_id=$5 and d.witness=$6 and a.id is null`,[...keys,active.id,witness]);
    for (const prior of conflicts.rows) if (!['Rejected','Withdrawn'].includes((await history(c,prior)).status)) stale();
    const author=await identity(c,r,currentActor(r),requester,true);
    for (const stage of active.stages) await ensureReviewer(c,r,stage,{...owner,employeeId},author);
    const audited=await beginBudgetAudit(c,r);
    const saved=await one(c,`insert into budget_approval_drafts(id,policy_id,proposer_id,proposer_role,owner_id,owner_employee_id,command,before_terms,after_terms,witness)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,[input.draftId,active.id,r.user.sub,r.user.activeRole,
       owner.userId,employeeId,command,preview.before,preview.after,witness]);
    const row={...saved,organization_id:active.organization_id,legal_entity_id:active.legal_entity_id,owner_role:active.owner_role,stages:active.stages};
    await emit(c,r,row,'commercial.approval_required',null);
    await writeBudgetReviewAudit(c,r,audit,'Save Budget Approval Draft',row,audited,null,
      audited?{status:'Draft',stage:null}:{status:'Draft'});
    return view(row,await history(c,row),currentActor(r));
  },manage));

  router.post(`${path}/budget-drafts/:draftId/submit`,handle(submitInput,true,async(c,r,input)=>{
    const row=await readDraft(c,r);
    owns(row,r);
    const state=await history(c,row), original=state.rows.find(t=>t.request_id===input.requestId);
    if (original) {
      sameRequest(original,r,'Submitted',0,'Submit budget proposal');
      return view(row,state,currentActor(r));
    }
    if (state.status!=='Draft') stale();
    await checkCurrent(c,r,row);
    await rejectConcurrentReview(c,r,row.policy_id,row.command,row.id);
    const author=await identity(c,r,currentActor(r),requester,true);
    const {owner}=participants(row);
    for (const stage of row.stages) await ensureReviewer(c,r,stage,{...owner,employeeId:row.owner_employee_id},author);
    const audited=await beginBudgetAudit(c,r);
    await transition(c,r,row,0,'Submitted',input.requestId,'Submit budget proposal');
    await emit(c,r,row,'approval.action_required',0,row.stages[0]);
    await writeBudgetReviewAudit(c,r,audit,'Submit Budget Approval',row,audited,
      audited?{status:'Draft',stage:null}:{status:'Draft'},{status:'Pending',stage:0},{sequence:0,outcome:'Submitted'});
    return view(row,await history(c,row),currentActor(r));
  },manage));

  router.post(`${path}/budget-drafts/:draftId/decide`,handle(decisionInput,true,async(c,r,input)=>{
    const row=await readDraft(c,r), state=await history(c,row), current=row.stages[input.expectedStage];
    if (current?.role!==r.user.activeRole ||
      (current.userId!==r.user.sub && await commercialReviewStageDelegate(c,row.id,input.expectedStage)!==r.user.sub)) denied();
    const original=state.rows.find(t=>t.request_id===input.requestId);
    if (original) {
      sameRequest(original,r,input.outcome,input.expectedStage+1,input.reason);
      return view(row,state,currentActor(r));
    }
    if (state.status!=='Pending'||state.stage!==input.expectedStage) stale();
    await checkCurrent(c,r,row);
    const {author,owner}=participants(row);
    const proposer=await identity(c,r,author,requester,true);
    await ensureReviewer(c,r,current,{...owner,employeeId:row.owner_employee_id},proposer);
    const next=row.stages[input.expectedStage+1];
    if (input.outcome==='Approved'&&next) await ensureReviewer(c,r,next,{...owner,employeeId:row.owner_employee_id},proposer);
    const audited=await beginBudgetAudit(c,r);
    await transition(c,r,row,input.expectedStage+1,input.outcome,input.requestId,input.reason);
    await emit(c,r,row,input.outcome==='Rejected'?'approval.rejected_or_correction_required':next?'approval.action_required':'approval.completed',input.expectedStage+1,next);
    const result=await history(c,row);
    const decision=result.rows.at(-1);
    await writeBudgetReviewAudit(c,r,audit,input.outcome==='Approved'?'Approve Budget Stage':'Reject Budget Proposal',row,audited,
      {status:state.status,stage:state.stage},{status:result.status,stage:result.stage,
        ...(decision.delegation_binding_id?{delegationBindingId:decision.delegation_binding_id}:{})},
      {sequence:decision.sequence,outcome:decision.outcome});
    return view(row,result,currentActor(r));
  },decide));

  router.post(`${path}/budget-drafts/:draftId/withdrawals`,handle(commercialWithdrawalInput,true,async(c,r,input)=>{
    const row=await readDraft(c,r), state=await history(c,row);
    await withdrawCommercialReview(c,r,row,state,input,audit);
    return view(row,await history(c,row),currentActor(r));
  },manage));

  router.post(`${path}/budget-drafts/:draftId/resolutions`,handle(budgetResolutionInput,true,async(c,r,input)=>{
    const row=await readDraft(c,r), state=await history(c,row);
    await resolveBudgetReview(c,r,row,state,input,audit);
    return view(row,await history(c,row),currentActor(r));
  },decide));

  router.post(`${path}/budget-drafts/:draftId/adopt`,handle(empty,true,async(c,r)=>{
    const row=await readDraft(c,r);
    owns(row,r);
    const state=await history(c,row);
    if (state.status==='Applied') return {id:row.amendment_id};
    if (state.status!=='Approved') stale();
    await checkCurrent(c,r,row);
    const {preview}=await validateAmendment(c,r,r.params.type,r.params.id,{...row.command,approvalReference:row.id});
    await c.query("select set_config('workos.budget_approval_context',$1,true)",[JSON.stringify({draftId:row.id,operationId:r.operationId})]);
    const audited=await beginBudgetAudit(c,r);
    const result=await appendAmendment(c,r,r.params.type,r.params.id,{...row.command,approvalReference:row.id,previewToken:preview.previewToken},audit,row.id);
    if (audited) await writeBudgetReviewAudit(c,r,audit,'Adopt Budget Approval',row,audited,
      {status:'Approved',stage:null},{status:'Applied',stage:null,appliedId:result.id});
    return {id:result.id};
  },manage));
}
