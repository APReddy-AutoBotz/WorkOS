import {isDeepStrictEqual} from 'node:util';
import {Router} from 'express';
import {z} from 'zod';
import {asyncHandler} from '../api/async-handler.mjs';
import {maxRetentionDays,retentionCategories,retentionReview} from '../../shared/retention-policy.mjs';

const rule=z.object({
  days:z.number().int().min(1).max(maxRetentionDays).nullable(),
  holdReference:z.string().trim().min(1).max(160).nullable(),
}).strict();
const rules=z.object(Object.fromEntries(retentionCategories.map(key=>[key,rule]))).strict();
const command=z.object({
  expectedRevision:z.number().int().min(0).max(2147483646),
  requestId:z.string().uuid(),
  reason:z.string().trim().min(3).max(1000),
  rules,
}).strict();

const ledgerFields='id, revision, rules, reason, request_id as "requestId", actor_id as "actorId", active_role as "activeRole", created_at as "createdAt"';
const scopeWhere='organization_id is not distinct from $1 and legal_entity_id is not distinct from $2';
const latest=(client,scope,limit)=>client.query('select '+ledgerFields+
  ' from retention_policy_versions where '+scopeWhere+' order by revision desc limit $3',[...scope,limit]);
const authorized=async(client,scope,user)=> (await client.query(
  'select retention_policy_actor_valid($1,$2,$3,$4) as allowed',[...scope,user.sub,user.activeRole])).rows[0]?.allowed===true;
const auditState=policy=>policy?{revision:policy.revision,rules:policy.rules}:null;
const stale={error:'Reload the current retention policy before publishing another version.',code:'RETENTION_POLICY_CHANGED'};

export function createRetentionPolicyRouter({pool,requireDatabase,requireIdentity,resolveOrganizationScope,lockOrganizationScopeAuthority,audit}) {
  const router=Router();
  router.use(requireDatabase,requireIdentity);
  const route=(write,work)=>asyncHandler(async(req,res,next)=>{
    if (!['deployment','entity'].includes(req.params.level)) return res.status(404).json({error:'Unknown retention policy scope'});
    const input=write?command.safeParse(req.body):null;
    if (input && !input.success)
      return res.status(400).json({error:'Supply a reason and all five retention rules with the inspected revision.'});
    const client=await pool.connect();
    try {
      await client.query(write?'begin':'begin isolation level repeatable read read only');
      const selected=req.params.level==='entity'?await resolveOrganizationScope(client,req):null;
      const scope=[selected?.organizationId??null,selected?.legalEntityId??null];
      if (write) {
        if (selected) await lockOrganizationScopeAuthority(client,scope);
        await client.query('select lock_retention_policy($1,$2)',scope);
        await client.query('select lock_commercial_candidate_identity($1,$2,$3,$4)',[...scope,req.user.sub,req.user.activeRole]);
        if (selected && !isDeepStrictEqual(await resolveOrganizationScope(client,req),selected)) {
          await client.query('rollback');
          return res.status(403).json({error:'Organization scope is not authorized',code:'ORG_SCOPE_DENIED'});
        }
      }
      if (!await authorized(client,scope,req.user)) {
        await client.query('rollback');
        return res.status(403).json({error:'Current retention policy permission is required.'});
      }
      const {status=200,body}=await work(client,req,scope,selected,input?.data);
      await client.query('commit');
      return res.status(status).set('Cache-Control','no-store').json(body);
    } catch (error) {
      await client.query('rollback').catch(()=>{});
      if (error.code==='ORG_SCOPE_DENIED' || error.code==='RTP01')
        return res.status(403).json({error:'Retention policy scope is not authorized',code:'RETENTION_SCOPE_DENIED'});
      if (error.code==='RTP02') return res.status(409).json(stale);
      if (error.code==='RTP03')
        return res.status(409).json({error:'Retention policy audit evidence could not be recorded.',code:'RETENTION_AUDIT_UNAVAILABLE'});
      next(error);
    } finally {
      client.release();
    }
  });

  router.get('/:level',route(false,async(client,_req,scope,selected)=>{
    const {rows:history}=await latest(client,scope,10);
    const [policy=null]=history;
    const inherited=selected?(await latest(client,[null,null],1)).rows[0]:null;
    const {rows:[{asOf}]}=await client.query("select (transaction_timestamp() at time zone 'UTC')::date::text as \"asOf\"");
    const review=retentionReview(asOf,inherited?.rules,policy?.rules);
    return {body:{policy,history,asOf,review,inheritedRevision:inherited?.revision??null}};
  }));

  router.put('/:level',route(true,async(client,req,scope,selected,input)=>{
    const {rows:[prior]}=await client.query('select '+ledgerFields+
      ' from retention_policy_versions where '+scopeWhere+' and actor_id=$3 and request_id=$4',
      [...scope,req.user.sub,input.requestId]);
    if (prior) {
      if (prior.activeRole===req.user.activeRole && prior.revision===input.expectedRevision+1
        && prior.reason===input.reason && isDeepStrictEqual(prior.rules,input.rules)) return {body:prior};
      return {status:409,body:stale};
    }
    const {rows:[previous]}=await latest(client,scope,1);
    if ((previous?.revision??0)!==input.expectedRevision) return {status:409,body:stale};

    await client.query("select set_config('workos.retention_policy_context',$1,true)",[JSON.stringify({
      organizationId:scope[0],legalEntityId:scope[1],actorId:req.user.sub,role:req.user.activeRole,operationId:req.operationId,
    })]);
    const {rows:[saved]}=await client.query(
      'insert into retention_policy_versions(organization_id,legal_entity_id,revision,actor_id,active_role,request_id,operation_id,reason,rules) '+
      'values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning '+ledgerFields,
      [...scope,input.expectedRevision+1,req.user.sub,req.user.activeRole,input.requestId,req.operationId,input.reason,input.rules]);
    await audit(client,req,{module:'Retention Policy',action:'Publish Retention Policy',entityType:'Retention Policy',entityId:saved.id,
      oldValue:auditState(previous),newValue:auditState(saved),details:'Published retention and legal-hold rules.',
      reason:saved.reason,organizationScope:selected});
    return {status:201,body:saved};
  }));
  return router;
}
