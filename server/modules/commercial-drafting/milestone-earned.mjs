import {createHash} from 'node:crypto';
import {z} from 'zod';
import {assertCommercialAuthority} from './service.mjs';
import {fail} from './contracts.mjs';

const id=z.string().uuid();
const textId=z.string().min(1).max(200);
const date=z.string().date();
const reason=z.string().trim().min(3).max(1000);
const evidenceKind=z.enum(['internal','client_attested']);
const metadata={requestId:id,reason};
const policyCommand=z.object({...metadata,previousId:id.nullable(),effectiveOn:date,
  config:z.discriminatedUnion('mode',[
    z.object({mode:z.literal('disabled')}).strict(),
    z.object({mode:z.enum(['native','base']),evidenceKind,precision:z.number().int().min(0).max(4),
      rounding:z.enum(['HALF_UP','HALF_EVEN','DOWN']),reviewerId:id,reviewerRole:z.string().min(1).max(100)}).strict(),
  ])}).strict();
const acceptanceCommand=z.object({...metadata,milestoneId:textId,policyId:id,evidenceKind,
  evidenceReference:z.string().trim().min(3).max(250),
  correction:z.object({kind:z.enum(['reverse','replace']),decisionId:id}).strict().optional()}).strict();
const decisionCommand=z.object({...metadata,acceptanceId:id,decision:z.enum(['Approved','Rejected'])}).strict();
const readQuery=z.object({milestoneId:textId.optional()}).strict();
const common='id,actor_id as "actorId",active_role as "activeRole",reason,'
  +'to_char(created_at at time zone \'UTC\',\'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"\') as "createdAt"';
const policyFields=common+',sequence,previous_id as "previousId",effective_on::text as "effectiveOn",mode,'
  +'evidence_kind as "evidenceKind",precision,rounding,reviewer_id as "reviewerId",reviewer_role as "reviewerRole"';
const correctionFields=',correction_kind as "correctionKind",corrects_id as "correctsId"';
const requestFields=common+',milestone_id as "milestoneId",policy_id as "policyId",evidence_kind as "evidenceKind",'
  +'evidence_reference as "evidenceReference",source'+correctionFields;
const decisionFields=common+',source_id as "acceptanceId",milestone_id as "milestoneId",decision,accepted_on::text as "acceptedOn",rate_id as "rateId",result'+correctionFields;
const tables={
  policy:{name:'commercial_milestone_earned_policies',fields:policyFields,action:'Publish Milestone Earned Policy'},
  acceptance:{name:'commercial_milestone_earned_requests',fields:requestFields,action:'Submit Milestone Acceptance'},
  decision:{name:'commercial_milestone_earned_decisions',fields:decisionFields,action:'Decide Milestone Acceptance'},
};
const scoped='organization_id=$1 and legal_entity_id=$2 and engagement_id=$3';
const viewGrant='commercial.milestone_earned.view';
const decisionGrant='commercial.milestone_earned.decide';

async function milestoneScope(client,req){
  const {organizationId,legalEntityId}=req.organizationScope;
  const keys=[organizationId,legalEntityId,req.params.id];
  await assertCommercialAuthority(client,req,viewGrant);
  const {rowCount}=await client.query('select 1 from commercial_engagements where organization_id=$1 and legal_entity_id=$2 '
    +"and id=$3 and origin='manual' and model='milestone'",keys);
  if(!rowCount) fail(404,'MILESTONE_EARNED_UNAVAILABLE','The scoped milestone engagement is unavailable.');
  return keys;
}

async function workspace(client,req,input){
  const keys=await milestoneScope(client,req);
  const {rows:[context]}=await client.query(
    'select (statement_timestamp() at time zone \'UTC\')::date::text as "serverDate",'
    +'milestone_earned_effective($1,$2,$3,(statement_timestamp() at time zone \'UTC\')::date) as "effectivePolicyId",'
    +'milestone_earned_actor($1,$2,$4,$5,\'prepare\') as "canPrepare",'
    +'milestone_earned_actor($1,$2,$4,$5,\'decide\') as "canDecide"',[...keys,req.user.sub,req.user.activeRole]);
  const {rows:policies}=await client.query('select '+policyFields+' from '+tables.policy.name+' where '+scoped
    +' and (sequence=(select max(sequence) from '+tables.policy.name+' where '+scoped+') or id=$4) order by sequence desc',
  [...keys,context.effectivePolicyId]);
  const {rows:reviewers}=context.canPrepare ? await client.query(
    'select u.id,r.name as role,u.username as name from user_organization_scopes scope join users u on u.id=scope.user_id '
    +'join user_roles ur on ur.user_id=u.id join roles r on r.id=ur.role_id '
    +'where (scope.organization_id,scope.legal_entity_id)=($1,$2) and scope.active '
    +"and milestone_earned_worker($1,$2,u.id) is not null and milestone_earned_actor($1,$2,u.id,r.name,'decide') "
    +'order by u.username,r.name,u.id',keys.slice(0,2)) : {rows:[]};
  const {rows:history}=input.milestoneId ? await client.query('select q.record,d.record as decision,prior.record as prior,p.reviewer_id as "reviewerId",p.reviewer_role as "reviewerRole" from (select '
    +'row_to_json(r) record,r.id,r."correctsId",r."policyId",r."createdAt" from (select '+requestFields+' from '+tables.acceptance.name
    +' where '+scoped+' and milestone_id=$4 order by created_at desc,id desc limit 50) r) q '
    +'join '+tables.policy.name+' p on p.id=q."policyId" '
  +'left join lateral (select row_to_json(x) record from (select '+decisionFields+' from '+tables.decision.name
    +' where '+scoped+' and source_id=q.id) x) d on true '
    +'left join lateral (select row_to_json(x) record from (select '+decisionFields+' from '+tables.decision.name
    +' where '+scoped+' and id=q."correctsId") x) prior on true order by q."createdAt" desc,q.id desc',[...keys,input.milestoneId]) : {rows:[]};
  const {rows:[head]}=input.milestoneId ? await client.query(
    'select '+decisionFields+' from commercial_milestone_earned_heads where '+scoped+' and milestone_id=$4',
    [...keys,input.milestoneId]) : {rows:[]};
  const {rows:totals}=await client.query("select result->>'currency' currency,count(*)::int milestones,"
    +"trim_scale(sum((result->>'amount')::numeric))::text amount from commercial_milestone_earned_heads where "
    +scoped+" and correction_kind is distinct from 'reverse' group by result->>'currency' order by currency",keys);
  return {...context,engagementId:keys[2],actorId:req.user.sub,activeRole:req.user.activeRole,policies,reviewers,history,totals,head:head ?? null};
}

async function mutate(client,req,input,kind,audit){
  const keys=await milestoneScope(client,req);
  const table=tables[kind];
  const fingerprint=createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const user=req.user;
  const {rows:[existing]}=await client.query('select '+table.fields+',fingerprint,engagement_id from '+table.name
    +' where organization_id=$1 and legal_entity_id=$2 and actor_id=$3 and request_id=$4',[...keys.slice(0,2),user.sub,input.requestId]);
  if(existing){
    const {fingerprint:priorHash,engagement_id:engagementId,...record}=existing;
    if(priorHash!==fingerprint || engagementId!==keys[2] || record.activeRole!==user.activeRole)
      fail(409,'MILESTONE_EARNED_CHANGED','The original request differs.');
    return {record,replayed:true};
  }
  const metadata=[...keys,user.sub,user.activeRole,input.reason,input.requestId,fingerprint,req.operationId];
  const columns='organization_id,legal_entity_id,engagement_id,actor_id,active_role,reason,request_id,fingerprint,operation_id';
  let values, extra;
  if(kind==='policy'){
    const {config}=input;
    extra='previous_id,effective_on,mode,evidence_kind,precision,rounding,reviewer_id,reviewer_role';
    values=[input.previousId,input.effectiveOn,config.mode,config.evidenceKind ?? null,config.precision ?? null,
      config.rounding ?? null,config.reviewerId ?? null,config.reviewerRole ?? null];
  }else if(kind==='acceptance'){
    extra='milestone_id,policy_id,evidence_kind,evidence_reference,correction_kind,corrects_id';
    values=[input.milestoneId,input.policyId,input.evidenceKind,input.evidenceReference,input.correction?.kind ?? null,input.correction?.decisionId ?? null];
  }else{
    extra='source_id,decision';
    values=[input.acceptanceId,input.decision];
  }
  const parameters=[...metadata,...values];
  const {rows:[record]}=await client.query('insert into '+table.name+' ('+columns+','+extra+') values ('
    +parameters.map((_,i)=>'$'+(i+1)).join(',')+') returning '+table.fields,parameters);
  const previous=kind==='policy' ? record.previousId : kind==='decision' ? record.acceptanceId : record.correctsId;
  const evidence={id:record.id,engagementId:keys[2],
    ...(kind==='policy'?{sequence:record.sequence,effectiveOn:record.effectiveOn,mode:record.mode}:{}),
    ...(kind==='acceptance'?{policyId:record.policyId,milestoneId:record.milestoneId}:{}),
    ...(kind==='decision'?{milestoneId:record.milestoneId,decision:record.decision,acceptedOn:record.acceptedOn,rateId:record.rateId}:{}),
    ...(record.correctsId?{correctionKind:record.correctionKind,correctsId:record.correctsId}:{})};
  await audit(client,req,{
    module:'Commercial Drafting',entityType:'Milestone Earned Management',entityId:record.id,action:table.action,
    oldValue:previous?{id:previous}:null,newValue:evidence,reason:'Milestone earned-management evidence retained.',
    details:'Protected policy, acceptance and decision details are available in the scoped workspace.',
  });
  return {record,replayed:false};
}

export function registerMilestoneEarnedRoutes(router,handle,audit){
  const path='/engagements/:id/milestone-earned';
  router.use(path,(_req,res,next)=>{res.set('Cache-Control','no-store');next();});
  router.get(path,handle(readQuery,false,workspace));
  router.post(path+'/policies',handle(policyCommand,true,(c,r,i)=>mutate(c,r,i,'policy',audit),'commercial.contracts.manage'));
  router.post(path+'/acceptances',handle(acceptanceCommand,true,(c,r,i)=>mutate(c,r,i,'acceptance',audit),'commercial.contracts.manage'));
  router.post(path+'/decisions',handle(decisionCommand,true,(c,r,i)=>mutate(c,r,i,'decision',audit),decisionGrant));
}
