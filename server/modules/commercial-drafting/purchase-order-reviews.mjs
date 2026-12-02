import {createHash, randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {purchaseOrderReviewEventIdentity} from '../../../shared/work-approval.mjs';
import {fail} from './contracts.mjs';
import {purchaseOrderRelease} from './purchase-order-release.mjs';
import {stagedCommercialReview} from './budget-approvals.mjs';

const configure='commercial.purchase_order_reviews.configure';
const manage='commercial.contracts.manage';
const release='commercial.purchase_orders.release';
const inbox=['commercial.contracts.view','notifications.view'];
const proposerPermissions=[...inbox,manage];
const reviewerPermissions=[...inbox,release,'approvals.view'];
const uuid=z.string().uuid();
const reason=z.string().trim().min(3).max(1000);
const person=z.object({userId:uuid,role:z.string().trim().min(1).max(80)}).strict();
const policySchema=z.object({expectedPolicyId:uuid.nullable(),effectiveFrom:z.string().date(),enabled:z.boolean(),
  owner:person,stages:z.array(person).min(1).max(10),reason}).strict()
  .refine(x=>new Set(x.stages.map(stage=>stage.userId)).size===x.stages.length);
const draftSchema=z.object({draftId:uuid,expectedPolicyId:uuid,contractVersionId:z.string().min(1).max(200),reason}).strict();
const releaseSchema=z.object({reason}).strict();
const empty=z.object({}).strict();
const {history,transition,emit,submitInput,decisionInput}=stagedCommercialReview;
const eventOptions={reviewPermissions:reviewerPermissions,eventIdentity:purchaseOrderReviewEventIdentity,authorize:identity,purchaseOrder:true};
const keys=r=>[r.organizationScope.organizationId,r.organizationScope.legalEntityId,r.params.id];
const actor=r=>({userId:r.user.sub,role:r.user.activeRole});
const one=async(c,sql,args)=>(await c.query(sql,args)).rows[0];
const stale=()=>fail(409,'PURCHASE_ORDER_REVIEW_STALE','Reload the current order terms, policy and stage before continuing.');
const denied=()=>fail(403,'PURCHASE_ORDER_REVIEW_DENIED','Current scoped purchase order review authority is required.');

async function order(c,r) {
  const record=await one(c,`select po.created_by,po.contract_version_id, rel.purchase_order_id as released,
    (clock_timestamp() at time zone 'UTC')::date::text today from commercial_purchase_orders po
    left join commercial_purchase_order_releases rel on rel.purchase_order_id=po.id
    where (po.organization_id,po.legal_entity_id,po.id)=($1,$2,$3)`,keys(r));
  if (!record) fail(404,'COMMERCIAL_NOT_FOUND','The scoped purchase order was not found.');
  return record;
}

async function policy(c,r) {
  const active=await one(c,"select budget_approval_current_policy($1,$2,'PurchaseOrder',$3) id",keys(r));
  const latest=await one(c,`select id,version,effective_from::text effective_date,enabled from budget_approval_policies
    where (organization_id,legal_entity_id,entity_type,entity_id)=($1,$2,'PurchaseOrder',$3) order by version desc limit 1`,keys(r));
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
  if (!valid.valid) fail(409,'PURCHASE_ORDER_OWNER_UNAVAILABLE','The change owner needs a current worker link in this legal entity.');
  return account;
}

async function independent(c,r,reviewer,author,changeOwner) {
  const account=await identity(c,r,reviewer,reviewerPermissions);
  for (const participant of [author,changeOwner]) {
    if (account.id===participant.id || (account.employee_record_id && account.employee_record_id===participant.employee_record_id)) denied();
  }
}

const selectReview=`select d.*,p.owner_role,p.owner_user_id,p.stages,rel.purchase_order_id released_order_id
  from budget_approval_drafts d join budget_approval_policies p on p.id=d.policy_id
  left join commercial_purchase_order_releases rel on rel.release_review_id=d.id
  where (p.organization_id,p.legal_entity_id,p.entity_type,p.entity_id)=($1,$2,'PurchaseOrder',$3)`;

async function review(c,r) {
  if (!uuid.safeParse(r.params.draftId).success) stale();
  const row=await one(c,`${selectReview} and d.id=$4`,[...keys(r),r.params.draftId]);
  if (!row) fail(404,'PURCHASE_ORDER_REVIEW_UNAVAILABLE','The scoped purchase order review was not found.');
  return row;
}

async function view(c,r,row) {
  const state=await history(c,row), current=row.stages[state.stage];
  return {id:row.id,policyId:row.policy_id,status:state.status,stage:state.stage,terms:row.after_terms,reason:row.command.reason,
    owns:row.proposer_id===r.user.sub&&row.proposer_role===r.user.activeRole,
    canDecide:current?.userId===r.user.sub&&current.role===r.user.activeRole,
    history:state.rows.map(({sequence,outcome,actor_id,active_role,reason})=>({sequence,outcome,actorId:actor_id,role:active_role,reason}))};
}

async function currentTerms(c,r) {
  const record=await one(c,'select po_release_review_terms($1,$2,$3) terms',keys(r));
  if (!record.terms) fail(409,'COMMERCIAL_RELEASE_UNAVAILABLE','The order must have positive value and cover today under the active contract terms.');
  return record.terms;
}

async function checkCurrent(c,r,row) {
  const record=await order(c,r);
  if (record.released || record.created_by!==row.proposer_id || (await policy(c,r)).active!==row.policy_id) stale();
  const changeOwner=await owner(c,r,row.owner_user_id,row.owner_role);
  if (changeOwner.id!==row.owner_id || changeOwner.employee_record_id!==row.owner_employee_id ||
    !isDeepStrictEqual(await currentTerms(c,r),row.after_terms)) stale();
  const author=await identity(c,r,{userId:row.proposer_id,role:row.proposer_role},proposerPermissions);
  return {author,changeOwner};
}

function assertReplay(row,r,sequence,outcome,comment) {
  if (row.actor_id!==r.user.sub || row.active_role!==r.user.activeRole || row.sequence!==sequence ||
    row.outcome!==outcome || row.reason!==comment) stale();
}

const recordAudit=(c,r,audit,action,id,oldValue,newValue)=>audit(c,r,{module:'Commercial Approvals',action,
  entityType:'Purchase Order Review',entityId:id,oldValue,newValue,source:'Web',
  details:'Scoped purchase order review evidence retained.',reason:'See the protected review record.'});

export function registerPurchaseOrderReviewRoutes(router,handle,audit) {
  const path='/purchase-orders/:id/release-reviews';
  router.get(path,handle(empty,false,async(c,r)=>{
    const record=await order(c,r), configured=await policy(c,r), person=actor(r);
    const {rows}=await c.query(`${selectReview} and ((d.proposer_id=$4 and d.proposer_role=$5) or
      (d.owner_id=$4 and p.owner_role=$5 and po_release_review_owner_valid($1,$2,$4,$5,d.owner_employee_id)) or
      (p.stages @> $6::jsonb and budget_approval_actor_valid($1,$2,$4,$5,$7)
        and exists(select from budget_approval_transitions where draft_id=d.id and sequence=0)) or
      (budget_approval_actor_valid($1,$2,$4,$5,$8) and exists(select from budget_approval_transitions
        where draft_id=d.id and sequence=jsonb_array_length(p.stages) and outcome='Approved')))
      order by d.created_at desc,d.id limit 20`,[...keys(r),person.userId,person.role,JSON.stringify([person]),
        reviewerPermissions,['commercial.contracts.view',manage,release]]);
    return {currentPolicyId:configured.active,latestPolicyId:configured.latest?.id??null,today:record.today,
      canPropose:!record.released&&record.created_by===r.user.sub,drafts:await Promise.all(rows.map(row=>view(c,r,row)))};
  }));

  router.post(`${path}/policy`,handle(policySchema,true,async(c,r,input)=>{
    await identity(c,r,actor(r),['commercial.contracts.view',configure]);
    const record=await order(c,r), configured=await policy(c,r);
    if (record.released || (configured.latest?.id??null)!==input.expectedPolicyId || input.effectiveFrom<record.today ||
      (configured.latest && input.effectiveFrom<configured.latest.effective_date)) stale();
    if (input.enabled) {
      const changeOwner=await owner(c,r,input.owner.userId,input.owner.role);
      const author=await one(c,'select id,employee_record_id from users where id=$1 for share',[record.created_by]);
      for (const reviewer of input.stages) await independent(c,r,reviewer,author,changeOwner);
    }
    const id=randomUUID();
    await c.query(`insert into budget_approval_policies(id,organization_id,legal_entity_id,entity_type,entity_id,version,
      effective_from,enabled,owner_user_id,owner_role,stages,actor_id,active_role,reason)
      values($1,$2,$3,'PurchaseOrder',$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13)`,
    [id,...keys(r),(configured.latest?.version??0)+1,input.effectiveFrom,input.enabled,input.owner.userId,input.owner.role,
      JSON.stringify(input.stages),r.user.sub,r.user.activeRole,input.reason]);
    await recordAudit(c,r,audit,'Configure Purchase Order Review',id,configured.latest?{policyId:configured.latest.id}:null,{policyId:id,enabled:input.enabled});
    return {id};
  },configure));

  router.post(path,handle(draftSchema,true,async(c,r,input)=>{
    const record=await order(c,r);
    if (record.created_by!==r.user.sub) denied();
    const command={contractVersionId:input.contractVersionId,reason:input.reason};
    const previous=await one(c,`${selectReview} and d.id=$4`,[...keys(r),input.draftId]);
    if (previous) {
      if (previous.proposer_role!==r.user.activeRole || previous.policy_id!==input.expectedPolicyId || !isDeepStrictEqual(previous.command,command)) stale();
      return view(c,r,previous);
    }
    if (record.released || record.contract_version_id!==input.contractVersionId || (await policy(c,r)).active!==input.expectedPolicyId) stale();
    const active=await one(c,'select * from budget_approval_policies where id=$1',[input.expectedPolicyId]);
    const terms=await currentTerms(c,r);
    const existing=await one(c,`${selectReview} and d.policy_id=$4 and d.after_terms=$5::jsonb
      and not exists(select from budget_approval_transitions where draft_id=d.id and outcome='Rejected') limit 1`,
    [...keys(r),active.id,JSON.stringify(terms)]);
    if (existing) stale();
    const changeOwner=await owner(c,r,active.owner_user_id,active.owner_role);
    const author=await identity(c,r,actor(r),proposerPermissions);
    for (const reviewer of active.stages) await independent(c,r,reviewer,author,changeOwner);
    const witness=createHash('sha256').update(JSON.stringify(terms)).digest('hex');
    const row=await one(c,`insert into budget_approval_drafts(id,policy_id,proposer_id,proposer_role,owner_id,owner_employee_id,
      command,before_terms,after_terms,witness) values($1,$2,$3,$4,$5,$6,$7,'{}'::jsonb,$8,$9) returning *`,
    [input.draftId,active.id,r.user.sub,r.user.activeRole,changeOwner.id,changeOwner.employee_record_id,command,terms,witness]);
    const saved={...row,owner_role:active.owner_role,stages:active.stages};
    await emit(c,r,saved,'commercial.approval_required',null,null,eventOptions);
    await recordAudit(c,r,audit,'Save Purchase Order Review',row.id,null,{status:'Draft'});
    return view(c,r,saved);
  },manage));

  router.post(`${path}/:draftId/submit`,handle(submitInput,true,async(c,r,input)=>{
    const row=await review(c,r), state=await history(c,row);
    if (row.proposer_id!==r.user.sub || row.proposer_role!==r.user.activeRole) denied();
    const comment='Submit purchase order review';
    const previous=state.rows.find(item=>item.request_id===input.requestId);
    if (previous) {assertReplay(previous,r,0,'Submitted',comment);return view(c,r,row);}
    if (state.status!=='Draft') stale();
    const {author,changeOwner}=await checkCurrent(c,r,row);
    for (const reviewer of row.stages) await independent(c,r,reviewer,author,changeOwner);
    await transition(c,r,row,0,'Submitted',input.requestId,comment);
    await emit(c,r,row,'approval.action_required',0,row.stages[0],eventOptions);
    await recordAudit(c,r,audit,'Submit Purchase Order Review',row.id,{status:'Draft'},{status:'Pending',stage:0});
    return view(c,r,row);
  },manage));

  router.post(`${path}/:draftId/decide`,handle(decisionInput,true,async(c,r,input)=>{
    const row=await review(c,r), state=await history(c,row), reviewer=row.stages[input.expectedStage];
    if (reviewer?.userId!==r.user.sub || reviewer.role!==r.user.activeRole) denied();
    await identity(c,r,reviewer,reviewerPermissions);
    const sequence=input.expectedStage+1, previous=state.rows.find(item=>item.request_id===input.requestId);
    if (previous) {assertReplay(previous,r,sequence,input.outcome,input.reason);return view(c,r,row);}
    if (state.status!=='Pending'||state.stage!==input.expectedStage) stale();
    const {author,changeOwner}=await checkCurrent(c,r,row);
    await independent(c,r,reviewer,author,changeOwner);
    const next=input.outcome==='Approved'?row.stages[sequence]:null;
    if (next) await independent(c,r,next,author,changeOwner);
    await transition(c,r,row,sequence,input.outcome,input.requestId,input.reason);
    const key=input.outcome==='Rejected'?'approval.rejected_or_correction_required':next?'approval.action_required':'approval.completed';
    await emit(c,r,row,key,sequence,next,eventOptions);
    const saved=await view(c,r,row);
    await recordAudit(c,r,audit,'Decide Purchase Order Review',row.id,{status:state.status,stage:state.stage},{status:saved.status,stage:saved.stage});
    return saved;
  },release));

  router.post(`${path}/:draftId/release`,handle(releaseSchema,true,async(c,r,input)=>{
    const row=await review(c,r), state=await history(c,row);
    if (state.status==='Approved') await checkCurrent(c,r,row);
    else if (state.status!=='Applied') stale();
    return purchaseOrderRelease(c,r,{contractVersionId:row.after_terms.contractVersionId,approvalReference:row.id,reason:input.reason},audit,row.id);
  },release));
}
