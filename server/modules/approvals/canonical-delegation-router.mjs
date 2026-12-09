import {z} from 'zod';
import {commercialDelegationAvailable} from '../commercial-rates/delegation.mjs';
import {invoiceDelegationAvailable} from '../invoice-approval/delegation.mjs';
import {commercialReviewDelegationAvailable} from '../commercial-drafting/review-delegation.mjs';
import {validDelegationDefinition} from '../../../shared/canonical-delegation.mjs';
import {delegationView,delegationAvailable,adoptCanonicalDelegation,revokeCanonicalDelegation} from './canonical-delegation-service.mjs';
export const registerCanonicalDelegationRoutes=(router,o,{handle,parse,uuid,hash,reason})=>{
 const allowed=['approvals.view','notifications.view'].map(o.requirePermission),scope=req=>[req.organizationScope.organizationId,req.organizationScope.legalEntityId];
 const ready=async c=>{if(!await delegationAvailable(c))throw Object.assign(new Error('Canonical delegation schema is unavailable.'),{statusCode:409,code:'CANONICAL_DELEGATION_UNAVAILABLE'});};
 router.get('/delegations/choices',...allowed,o.requirePermission('employees.view'),handle(false,async(c,req)=>{await ready(c);const q=parse(z.object({afterWorker:z.string().min(1).max(200).optional(),afterUser:uuid.optional()}).strict(),req.query),p=[],ew=o.buildEmployeeScopeWhere(req,p,'e');p.push(q.afterWorker??null);const workers=(await c.query(`select e.id,e.employee_id code,e.name from employees e where ${ew} and e.status='Active'and($${p.length}::text is null or e.id collate "C">$${p.length} collate "C")order by e.id collate "C" limit 201`,p)).rows;const users=(await c.query("select u.id,u.username from users u join user_roles ur on ur.user_id=u.id join roles r on r.id=ur.role_id join user_organization_scopes sc on sc.user_id=u.id where u.status='Active'and u.id<>$3 and r.name=$4 and sc.organization_id=$1 and sc.legal_entity_id=$2 and sc.active and($5::uuid is null or u.id>$5)order by u.id limit 201",[...scope(req),req.user.sub,req.user.activeRole,q.afterUser??null])).rows;return{workers:workers.slice(0,200),users:users.slice(0,200),activeRole:req.user.activeRole,invoiceDelegation:await invoiceDelegationAvailable(c),commercialDelegation:await commercialDelegationAvailable(c),...(await commercialReviewDelegationAvailable(c)?{commercialReviewDelegation:true}:{}),now:(await c.query('select clock_timestamp()now')).rows[0].now,nextWorker:workers.length>200?workers[199].id:null,nextUser:users.length>200?users[199].id:null};}));
 router.get('/delegations/request/:id',...allowed,handle(false,async(c,req)=>{await ready(c);parse(z.object({}).strict(),req.query);const id=parse(uuid,req.params.id),row=(await c.query('select d.*,r.created_at revoked_at,to_jsonb(r)revocation from canonical_delegations d left join canonical_delegation_revocations r on r.delegation_id=d.id where d.organization_id=$1 and d.legal_entity_id=$2 and d.delegator_user_id=$3 and d.request_id=$4',[...scope(req),req.user.sub,id])).rows[0];return{delegation:row?delegationView(row):null};}));
 router.get('/delegations',...allowed,handle(false,async(c,req)=>{
   await ready(c);
   const q=parse(z.object({after:uuid.optional()}).strict(),req.query);
   const reviewDelegation=await commercialReviewDelegationAvailable(c);
   const delegatedRead=[
     await commercialDelegationAvailable(c)?
       'and (commercial_delegation_kind(d.definition) is null or commercial_delegation_reader(d,$3,$5))':'',
     reviewDelegation?
       "and (not is_commercial_review_delegation(d.definition) or (d.definition->>'role'=$5 and canonical_delegation_valid(d)))":'',
   ].join(' ');
   const args=[...scope(req),req.user.sub,q.after??null];
   if(delegatedRead) args.push(req.user.activeRole);
   const {rows}=await c.query(`select d.*,r.created_at revoked_at,to_jsonb(r)revocation
     from canonical_delegations d left join canonical_delegation_revocations r on r.delegation_id=d.id
     where d.organization_id=$1 and d.legal_entity_id=$2
       and (d.delegator_user_id=$3 or (d.definition->>'delegateUserId'=$3::text ${delegatedRead}))
       and ($4::uuid is null or d.id>$4) order by d.id limit 21`,args);
   return{delegations:rows.slice(0,20).map(delegationView),nextAfter:rows.length>20?rows[19].id:null,
     ...(reviewDelegation?{commercialReviewDelegation:true}:{}),
     now:(await c.query('select clock_timestamp()now')).rows[0].now};
 }));
 router.post('/delegations',...allowed,handle(true,async(c,req)=>{await ready(c);const d=parse(z.object({expectedOwnerKey:hash,requestId:uuid,definition:z.unknown().refine(validDelegationDefinition),reason}).strict(),req.body),{expectedOwnerKey,...input}=d,out=await adoptCanonicalDelegation(c,req,input,o);return{status:out.replayed?200:201,body:out};},{sourceLock:true}));
 router.post('/delegations/:id/revoke',...allowed,handle(true,async(c,req)=>{await ready(c);const id=parse(uuid,req.params.id),d=parse(z.object({expectedOwnerKey:hash,requestId:uuid,reason}).strict(),req.body),{expectedOwnerKey,...input}=d,out=await revokeCanonicalDelegation(c,req,id,input,o);return{status:out.replayed?200:201,body:out};},{sourceLock:true}));
};
