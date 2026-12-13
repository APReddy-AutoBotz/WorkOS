import {ApiClientError} from '../services/apiClient';
import {DelegationReview} from './DelegationReview';
import {useState} from 'react';
import {COMMERCIAL_DELEGATION_KINDS,COMMERCIAL_REVIEW_DELEGATION_KIND,DELEGATION_KINDS,validDelegationDefinition} from '../../shared/canonical-delegation.mjs';
import {compareCapabilityIds} from '../../shared/workforce-capabilities.mjs';
import {workApprovals,captureWorkApprovalContext} from '../services/workApprovals';
import type {CanonicalDelegation,DelegationDefinition,DelegationKind} from '../services/canonicalDelegations';
import {hasRatePermission} from '../services/rateCandidates';
import {useApprovalLease} from './GovernedWorkApprovals';
const service=workApprovals.delegations;
type Pending=({kind:'Adopt';requestId:string;definition:DelegationDefinition;reason:string}|{kind:'Revoke';requestId:string;original:CanonicalDelegation;reason:string})&{uncertain?:boolean};
const equal=(a:unknown,b:unknown)=>{const canonical=(v:unknown)=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a<b?-1:a>b?1:0)):x);return canonical(a)===canonical(b);};
type Choices=Awaited<ReturnType<typeof service.choices>>;
const reviewPermissions=['commercial.budget_approvals.decide','commercial.purchase_orders.release',
  'commercial.contract_term_reviews.decide','commercial.tm_policy_reviews.decide'];
export const CanonicalDelegations=()=>{
 const [review,setReview]=useState<Pending|null>(null);
 const [pending,setPending]=useState<Pending|null>(null),[readState,setReadState]=useState<'Unresolved'|'Changed'|null>(null);
 const [choices,setChoices]=useState<Choices|null>(null),[rows,setRows]=useState<CanonicalDelegation[]>([]),[actor,setActor]=useState(''),[after,setAfter]=useState<string|null>(null),[delegate,setDelegate]=useState(''),[role,setRole]=useState(''),[workers,setWorkers]=useState<string[]>([]),[invoiceBatches,setInvoiceBatches]=useState(''),[candidateIds,setCandidateIds]=useState(''),[reviewPolicyIds,setReviewPolicyIds]=useState(''),[kinds,setKinds]=useState<DelegationKind[]>([]),[clock,setClock]=useState(''),[cohort,setCohort]=useState(''),[starts,setStarts]=useState(''),[ends,setEnds]=useState(''),[reason,setReason]=useState(''),[reasons,setReasons]=useState<Record<string,string>>({});
 const lease=useApprovalLease(()=>{setReview(null);setPending(null);setReadState(null);setChoices(null);setRows([]);setActor('');setAfter(null);setDelegate('');setRole('');setWorkers([]);setInvoiceBatches('');setCandidateIds('');setReviewPolicyIds('');setKinds([]);setClock('');setCohort('');setStarts('');setEnds('');setReason('');setReasons({});});
 const browseEmployees=hasRatePermission('employees.view');
 const canReviewCommercial=reviewPermissions.some(hasRatePermission);
 const load=()=>lease.run('delegation',false,async(c,live)=>{
   const [directory,history]=await Promise.all([browseEmployees?service.choices(c):null,service.list(c)]);
   if (!live()) return;
   const exactAccount=canReviewCommercial&&history.commercialReviewDelegation&&c;
   setChoices(directory||(exactAccount?{workers:[],users:[],activeRole:c.activeRole,now:history.now,
     nextWorker:null,nextUser:null,commercialReviewDelegation:true}:null));
   setRows(history.delegations);setActor(history.actorUserId);setAfter(history.nextAfter);
 });
 const more=()=>lease.run('delegation',false,async(c,live)=>{const r=await service.list(c,after);if(live()){setRows(v=>[...v,...r.delegations]);setAfter(r.nextAfter);}});
 const choicesMore=(which:'worker'|'user')=>lease.run('delegation',false,async(c,live)=>{if(!choices)return;const r=await service.choices(c,which==='worker'?choices.nextWorker:null,which==='user'?choices.nextUser:null);if(live())setChoices({...r,workers:which==='worker'?[...choices.workers,...r.workers]:choices.workers,users:which==='user'?[...choices.users,...r.users]:choices.users,nextWorker:which==='worker'?r.nextWorker:choices.nextWorker,nextUser:which==='user'?r.nextUser:choices.nextUser});});
 const invoice=kinds.length===1&&kinds[0]==='Invoice';
 const commercial=kinds.length===1&&COMMERCIAL_DELEGATION_KINDS.includes(kinds[0]);
 const commercialReview=kinds.length===1&&kinds[0]===COMMERCIAL_REVIEW_DELEGATION_KIND;
 const source=invoice ? {invoiceBatchIds:invoiceBatches.trim().split(/\s+/).filter(Boolean).sort()}
   : commercial ? {commercialCandidateIds:candidateIds.trim().split(/\s+/).filter(Boolean).sort()}
   : commercialReview ? {commercialReviewPolicyIds:reviewPolicyIds.trim().split(/\s+/).filter(Boolean).sort()}
   : {workerIds:[...workers].sort(compareCapabilityIds)};
 const definition={delegateUserId:delegate,role,...source,sourceKinds:[...kinds].sort(),clockBasis:clock,cohort,startsAt:starts,endsAt:ends},valid=choices&&validDelegationDefinition(definition)&&role===choices.activeRole&&reason.trim();
 const retain=(d:CanonicalDelegation)=>setRows(v=>[...v.filter(x=>x.id!==d.id),d].sort((a,b)=>a.id<b.id?-1:1));
 const attempt=(op:Pending)=>lease.run('delegation',true,async(c,live)=>{let r;try{r=op.kind==='Adopt'?await service.adopt(op.definition,op.reason,op.requestId,c):await service.revoke(op.original,op.reason,op.requestId,c);}catch(e){if(live()&&!op.uncertain&&e instanceof ApiClientError&&[400,403,404,409,422].includes(e.status)){setPending(null);setReadState(null);lease.setNotice(`Delegation operation refused (HTTP ${e.status}). Inspect the current scope, window and configuration before changing it.`);return;}if(live()){setPending({...op,uncertain:true});setReadState(null);}throw e;}if(live()){retain(r.delegation);setPending(null);setReadState(null);if(op.kind==='Adopt')setReason('');else setReasons(v=>({...v,[op.original.id]:''}));lease.setNotice('Exact canonical delegation operation receipt confirmed. Earlier instances, roles and clocks remain retained.');}});
 const prepare = (op: Pending) => {
   if (pending || review || lease.waiting || lease.phase === 'uncertain') return;
   if (!lease.isOwned()) {
     lease.setNotice('Your account or scope changed. Reload the configuration.');
     return;
   }
   setReview(op);
 };
 const adopt = () => prepare({
   kind: 'Adopt', definition: structuredClone(definition) as DelegationDefinition,
   reason: reason.trim(), requestId: crypto.randomUUID(),
 });
 const revoke = (d: CanonicalDelegation) => prepare({
   kind: 'Revoke', original: structuredClone(d), reason: reasons[d.id]?.trim() ?? '', requestId: crypto.randomUUID(),
 });
 const reviewed = review?.kind === 'Adopt' ? review.definition : review?.original.definition;
 const confirm = () => {
   setReview(null);
   if (!review || pending || lease.waiting || lease.phase === 'uncertain') return;
   if (!lease.isOwned()) {
     lease.setNotice('Your account or scope changed. Reload the configuration.');
     return;
   }
   setPending(review);
   setReadState(null);
   void attempt(review);
 };
 const inspect=()=>lease.run('delegation',false,async(c,live)=>{if(!pending)return;const r=await service.inspectRequest(pending.kind==='Adopt'?pending.requestId:pending.original.requestId,c);if(!live())return;const matched=r&&(pending.kind==='Adopt'?r.requestId===pending.requestId&&r.reason===pending.reason&&equal(r.definition,pending.definition):r.id===pending.original.id&&r.revocation?.requestId===pending.requestId&&r.revocation.reason===pending.reason);if(matched){retain(r);setPending(null);setReadState(null);lease.setNotice('Exact retained delegation operation found by read-only reconciliation. No write retry was sent.');}else setReadState(r&&pending.kind==='Revoke'&&r.revocation?'Changed':'Unresolved');});
 if(!captureWorkApprovalContext('delegation'))return null;
 return <section aria-label="Prospective canonical delegation" className="delegation-controls my-4 space-y-4 rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-sm sm:p-6">
 <h2 className="text-lg">Delegate approval decisions</h2>
 <p>Choose a colleague who already holds the same role and access to the selected records. Delegation applies to new reviews only. You can still approve them yourself.</p>
 {review && reviewed && <DelegationReview
   definition={reviewed} actor={actor} reason={review.reason}
   delegateName={choices?.users.find(user => user.id === reviewed.delegateUserId)?.username}
   workers={choices?.workers ?? []}
   revokeId={review.kind === 'Revoke' ? review.original.id : undefined}
   onCancel={() => setReview(null)} onConfirm={confirm}
 />}
 <button disabled={lease.waiting} onClick={()=>void load()}>Load canonical delegation configuration</button>{choices?.nextWorker&&<button disabled={lease.waiting} onClick={()=>void choicesMore('worker')}>More delegation workers</button>}{choices?.nextUser&&<button disabled={lease.waiting} onClick={()=>void choicesMore('user')}>More delegation accounts</button>}{lease.notice&&<p role="status">{lease.notice}</p>}{lease.waiting&&<p role="status">Reading or retaining canonical delegation evidence…</p>}
 <form onSubmit={e=>{e.preventDefault();if(valid)adopt();}}><fieldset className="grid min-w-0 gap-4 sm:grid-cols-2" disabled={lease.waiting||!choices||Boolean(pending)}>{browseEmployees?<label>Existing delegate account<select aria-label="Existing delegate account" value={delegate} onChange={e=>setDelegate(e.target.value)}><option value="">Choose an existing account</option>{choices?.users.map(u=><option key={u.id} value={u.id}>{u.username}</option>)}</select></label>:<label>Existing delegate account ID<input value={delegate} onChange={e=>setDelegate(e.target.value.trim())}/></label>}<label>Delegated held role<select aria-label="Delegated held role" value={role} onChange={e=>setRole(e.target.value)}><option value="">Choose your active held role</option>{choices&&<option>{choices.activeRole}</option>}</select></label>{invoice?<label>Invoice batch IDs<textarea aria-label="Invoice batch IDs" value={invoiceBatches} onChange={e=>setInvoiceBatches(e.target.value)}/></label>:commercial?<label>Commercial candidate IDs<textarea aria-label="Commercial candidate IDs" value={candidateIds} onChange={e=>setCandidateIds(e.target.value)}/></label>:commercialReview?<label>Commercial review policy IDs<textarea aria-label="Commercial review policy IDs" value={reviewPolicyIds} onChange={e=>setReviewPolicyIds(e.target.value)}/></label>:<label>Delegation workers<select aria-label="Delegation workers" multiple value={workers} onChange={e=>setWorkers(Array.from(e.currentTarget.selectedOptions,(o:HTMLOptionElement)=>o.value))}>{choices?.workers.map(w=><option key={w.id} value={w.id}>{w.name} · {w.code}</option>)}</select></label>}<label>Delegation source kinds<select aria-label="Delegation source kinds" multiple value={kinds} onChange={e=>setKinds(Array.from(e.currentTarget.selectedOptions,(o:HTMLOptionElement)=>o.value)as DelegationKind[])}>{browseEmployees&&DELEGATION_KINDS.map(k=><option key={k}>{k}</option>)}{choices?.invoiceDelegation&&<option value="Invoice">Invoice batches</option>}{choices?.commercialDelegation&&['commercial.rate_candidates.view','commercial.rate_approvals.decide'].every(hasRatePermission)&&<option value="CommercialBilling">Billing rate candidates</option>}{choices?.commercialDelegation&&['commercial.cost_candidates.view','commercial.cost_approvals.decide'].every(hasRatePermission)&&<option value="CommercialCost">Confidential cost candidates</option>}{choices?.commercialReviewDelegation&&canReviewCommercial&&<option value={COMMERCIAL_REVIEW_DELEGATION_KIND}>Commercial review policies</option>}</select></label><label>Delegation clock<select aria-label="Delegation clock" value={clock} onChange={e=>setClock(e.target.value)}><option value="">Choose explicitly</option><option>UTC</option></select></label><label>Delegation cohort<select aria-label="Delegation cohort" value={cohort} onChange={e=>setCohort(e.target.value)}><option value="">Choose explicitly</option><option value="NewInstances">New canonical instances only</option></select></label><label>Delegation starts UTC<input aria-label="Delegation starts UTC" placeholder="YYYY-MM-DDTHH:mm:ss.sssZ" value={starts} onChange={e=>setStarts(e.target.value)}/></label><label>Delegation ends UTC<input aria-label="Delegation ends UTC" placeholder="YYYY-MM-DDTHH:mm:ss.sssZ" value={ends} onChange={e=>setEnds(e.target.value)}/></label><p>Enter UTC timestamps with milliseconds. The start must be in the future when you confirm. The end is exclusive.</p><label>Delegation adoption reason<input aria-label="Delegation adoption reason" maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></label><button type="submit" disabled={!valid||lease.phase==='uncertain'}>Review delegation</button></fieldset></form>
 {pending&&<section aria-label="Unconfirmed canonical delegation operation"><p>{pending.kind} request {pending.requestId}. The sent operation may still complete; no automatic retry.</p><button disabled={lease.waiting} onClick={()=>void inspect()}>Read exact canonical delegation operation</button>{readState==='Unresolved'&&<><p>No matching receipt observed. This does not prove nonexecution.</p><button disabled={lease.waiting} onClick={()=>void attempt(pending)}>Retry exact canonical delegation operation</button></>}{readState==='Changed'&&<p>Different retained revocation; no retry is available. Inspect current history.</p>}{readState&&<button disabled={lease.waiting} onClick={()=>{lease.setNotice(`Local view cleared for request ${pending.requestId}. A sent operation is not cancelled and its server history remains.`);setPending(null);setReadState(null);}}>Clear local operation after history inspection</button>}</section>}<section aria-label="Owned canonical delegation history">{rows.map(d=><article key={d.id} aria-label={'Canonical delegation '+d.id}><p>Original {d.delegatorUserId} · Delegate {d.definition.delegateUserId} · {d.definition.role}</p><p>{d.definition.sourceKinds.join(', ')} · {'invoiceBatchIds' in d.definition?`Batches ${d.definition.invoiceBatchIds.join(', ')}`:'commercialCandidateIds' in d.definition?`Candidates ${d.definition.commercialCandidateIds.join(', ')}`:'commercialReviewPolicyIds' in d.definition?`Policies ${d.definition.commercialReviewPolicyIds.join(', ')}`:`Workers ${d.definition.workerIds.join(', ')}`} · UTC {d.definition.startsAt} to {d.definition.endsAt}</p><p>{d.reason} · Adoption request {d.requestId} · Recorded {d.createdAt}{d.revokedAt&&` · Revoked ${d.revokedAt}`}</p>{d.revocation&&<p>Revocation request {d.revocation.requestId} · Actual actor {d.revocation.actorId} · {d.revocation.reason}</p>}{d.delegatorUserId===actor&&!d.revokedAt&&<fieldset disabled={lease.waiting||lease.phase==='uncertain'||Boolean(pending)}><label>Canonical delegation revocation reason<input aria-label={'Revocation reason '+d.id} maxLength={1000} value={reasons[d.id]??''} onChange={e=>setReasons(v=>({...v,[d.id]:e.target.value}))}/></label><button disabled={!reasons[d.id]?.trim()} onClick={()=>revoke(d)}>Review revocation<span className="sr-only"> {d.id}</span></button></fieldset>}</article>)}{after&&<button disabled={lease.waiting} onClick={()=>void more()}>More canonical delegation history</button>}</section></section>;
};
