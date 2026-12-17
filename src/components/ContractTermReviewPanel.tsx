import {CommercialReviewWithdrawal} from './CommercialReviewWithdrawal';
import {CommercialReviewPageButtons} from './CommercialReviewPageButtons';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {authService} from '../services/authService';
import type {CommercialReviewPage} from '../services/commercialReviewTiming';
import {getEffectivePermissions} from '../services/permissions';
import {CommercialReviewDelegationEvidence} from './CanonicalDelegationEvidence';
import {CommercialReviewNoticeFields,CommercialReviewNoticeHistory,commercialStageNoticesFromForm} from './CommercialReviewNoticeFields';
import {StageDeadline,StageDurationInput} from './StageDeadline';
import {commercialDraftingService as service,isCommercialDraftingContextCurrent,
  type CommercialDraftingContext,type ContractTermReviewWorkspace,type ContractTerms} from '../services/commercialDrafting';

const emptyPerson=()=>({userId:'',role:''});

function Terms({label,terms}:{label:string;terms:ContractTerms}) {
  return <section aria-label={label}>
    <h4>{label}</h4>
    <p>{terms.name} · {terms.model} · {terms.currency} {terms.value}</p>
    <p>{terms.startsOn} to {terms.endsOn} · Effective {terms.effectiveFrom}</p>
    <p className="whitespace-pre-wrap break-words">{terms.billingTerms}</p>
    {terms.documents.length>0&&<ul aria-label="Contract documents">{terms.documents.map((d,i)=><li key={i}>
      <a href={d.url} target="_blank" rel="noopener noreferrer">{d.name}</a></li>)}</ul>}
    {Boolean(terms.installments?.length)&&<ul aria-label="Fixed-fee billing schedule">{terms.installments?.map((item,i)=><li key={i}>{item.dueOn} · {item.amount}</li>)}</ul>}
    {Boolean(terms.retainerPeriods?.length)&&<ul aria-label="Retainer periods">{terms.retainerPeriods?.map(item=><li key={item.startsOn}>
      {item.startsOn} to {item.endsOn} · {item.includedHours} hours · {item.baseFee}</li>)}</ul>}
    {terms.retainerCapacityPolicy&&<p>Retainer capacity · {terms.retainerCapacityPolicy}</p>}
    {terms.retainerOveragePolicy&&<p>Retainer overage · {terms.retainerOveragePolicy}</p>}
    {terms.retainerRounding&&<p>Rounding · {terms.retainerRounding.mode} · {terms.retainerRounding.precision} decimal places</p>}
    {Boolean(terms.servicePeriodCharges?.length)&&<ul aria-label="Service period charges">{terms.servicePeriodCharges?.map(item=><li key={item.startsOn}>
      {item.startsOn} to {item.endsOn} · {item.amount}</li>)}</ul>}
    {Boolean(terms.serviceDimensions?.length)&&<ul aria-label="Service units">{terms.serviceDimensions?.map(item=><li key={item.code}>
      {item.code} · {item.label} · {item.precision} decimal places{item.unitPrice!==undefined&&` · Rate ${item.unitPrice}`}
      {item.billingPrecision!==undefined&&` · Billing precision ${item.billingPrecision}`}</li>)}</ul>}
  </section>;
}

export function ContractTermReviewPanel({contractId,context,savedId,onPolicy,onPublish}:{
  key?:string;contractId:string;context:CommercialDraftingContext;savedId?:string;onPolicy:(id:string|null)=>void;onPublish:()=>void;
}) {
  const [workspace,setWorkspace]=useState<ContractTermReviewWorkspace|null>(null);
  const [page,setPage]=useState<CommercialReviewPage>({});
  const [owner,setOwner]=useState(emptyPerson),[stages,setStages]=useState([emptyPerson()]);
  const [enabled,setEnabled]=useState(true),[effectiveFrom,setEffectiveFrom]=useState(''),[policyReason,setPolicyReason]=useState('');
  const [duration,setDuration]=useState('');
  const [selected,setSelected]=useState(''),[comment,setComment]=useState('');
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const mounted=useRef(false),pending=useRef(false);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const isCurrent=()=>mounted.current&&isCommercialDraftingContextCurrent(context);
  const user=authService.getCurrentUser();
  const canConfigure=Boolean(user&&getEffectivePermissions(user).includes('commercial.contract_term_reviews.configure'));
  const active=workspace?.drafts.find(item=>item.id===selected);
  const currentPolicy=Boolean(active&&active.policyId===workspace?.currentPolicyId);

  async function refresh(request:CommercialReviewPage={}) {
    const next=await service.contractTermReviews(contractId,context,request);
    if (!isCurrent()) return;
    setWorkspace(next);
    setPage(request);
    setSelected(previous=>next.drafts.some(row=>row.id===previous)?previous:'');
    setDuration(String(next.latestStageDueMinutes??''));
    setEffectiveFrom(previous=>previous||next.today);
    onPolicy(next.currentPolicyId);
  }

  async function run(command:()=>Promise<void>) {
    if (pending.current||!isCurrent()) return;
    pending.current=true;
    setBusy(true);
    setMessage('');
    try {await command();}
    catch (error) {if (isCurrent()) setMessage(error instanceof Error?error.message:'Review outcome could not be confirmed.');}
    finally {pending.current=false;if (isCurrent()) setBusy(false);}
  }

  function savePolicy(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const stageNotices=enabled&&duration!==''?commercialStageNoticesFromForm(event.currentTarget):undefined;
    if (!workspace||!canConfigure) return;
    void run(async()=>{
      await service.saveContractTermReviewPolicy(contractId,context,{expectedPolicyId:workspace.latestPolicyId,
        effectiveFrom,enabled,owner,stages,reason:policyReason.trim(),...(enabled&&duration!==''?{stageDueMinutes:Number(duration)}:{}),
          ...(stageNotices?{stageNotices}:{})});
      if (isCurrent()) await refresh();
    });
  }

  function decide(outcome:'Approved'|'Rejected') {
    if (!active?.canDecide||active.stage===null) return;
    const expectedStage=active.stage;
    void run(async()=>{
      await service.decideContractTermReview(contractId,active.id,{expectedStage,outcome,reason:comment.trim(),requestId:crypto.randomUUID()},context);
      if (isCurrent()) {setComment('');await refresh(page);}
    });
  }

  return <fieldset disabled={busy} className="space-y-2">
    <legend>Contract term review</legend>
    <button type="button" onClick={()=>void run(async()=>{await refresh();if (isCurrent()&&savedId) setSelected(savedId);})}>Load contract term reviews</button>
    <button type="button" onClick={()=>void run(()=>refresh({overdueOnly:true}))}>Load overdue contract term reviews</button>
    {workspace&&<CommercialReviewPageButtons page={page} nextBefore={workspace.nextBefore} label="contract term"
      onLoad={request=>void run(()=>refresh(request))}/>}
    {message&&<p role="alert">{message}</p>}
    {workspace&&canConfigure&&<form onSubmit={savePolicy} aria-label="Contract term review policy" className="space-y-2">
      <label><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/>Require staged review before publication</label>
      <label>Contract review effective date <input type="date" required value={effectiveFrom} onChange={e=>setEffectiveFrom(e.target.value)}/></label>
      <label>Contract change owner account ID <input required value={owner.userId} onChange={e=>setOwner({...owner,userId:e.target.value.trim()})}/></label>
      <label>Contract change owner role <input required value={owner.role} onChange={e=>setOwner({...owner,role:e.target.value})}/></label>
      {enabled&&<StageDurationInput value={duration} onChange={setDuration}/>}
      {enabled&&duration!==''&&<CommercialReviewNoticeFields duration={duration} key={workspace.latestPolicyId}
        settings={workspace.latestStageNotices}/>}
      {stages.map((stage,index)=><div key={index}>
        <label>Contract stage {index+1} reviewer account ID <input required value={stage.userId} onChange={e=>setStages(stages.map((row,i)=>i===index?{...row,userId:e.target.value.trim()}:row))}/></label>
        <label>Contract stage {index+1} reviewer role <input required value={stage.role} onChange={e=>setStages(stages.map((row,i)=>i===index?{...row,role:e.target.value}:row))}/></label>
      </div>)}
      {stages.length<10&&<button type="button" onClick={()=>setStages([...stages,emptyPerson()])}>Add contract review stage</button>}
      {stages.length>1&&<button type="button" onClick={()=>setStages(stages.slice(0,-1))}>Remove last contract review stage</button>}
      <label>Contract review policy reason <input required minLength={3} maxLength={1000} value={policyReason} onChange={e=>setPolicyReason(e.target.value)}/></label>
      <button type="submit">Save contract review policy</button>
    </form>}
    {workspace?.currentPolicyId&&<p>Review policy ID {workspace.currentPolicyId}</p>}
    {workspace?.currentPolicyId&&<p>Staged review is required before publishing revisions.</p>}
    {Boolean(workspace?.drafts.length)&&<div><label htmlFor={`term-review-${contractId}`}>Contract term proposal</label>
      <select id={`term-review-${contractId}`} value={selected} onChange={e=>{setSelected(e.target.value);setComment('');}}>
        <option value="">Select a proposal</option>
        {workspace?.drafts.map(row=><option key={row.id} value={row.id}>{row.status==='Applied'?'Published':row.status} · {row.reason}</option>)}
      </select>
    </div>}
    {active&&<section aria-label="Selected contract term proposal">
      <p>{active.status==='Applied'?'Published':active.status}{active.stage!==null&&` · Stage ${active.stage+1}`}</p>
      <StageDeadline deadline={active.stageDeadline}/>
      <CommercialReviewNoticeHistory rows={active.stageNoticeHistory}/>
      <CommercialReviewDelegationEvidence review={active}/>
      <CommercialReviewWithdrawal key={active.id+':'+active.stage} review={active} disabled={busy||!context.canManage}
        onWithdraw={command=>void run(async()=>{
          const saved=await service.withdrawContractTermReview(contractId,active.id,context,command);
          if (isCurrent()) setWorkspace(previous=>previous&&{...previous,drafts:previous.drafts.map(row=>row.id===saved.id?saved:row)});
        })}/>
      <Terms label="Published source terms" terms={active.previousTerms}/>
      <Terms label="Proposed contract terms" terms={active.terms}/>
      <ol>{active.history.map(row=><li key={row.sequence}>{row.outcome} · {row.role} · {row.reason}</li>)}</ol>
      {currentPolicy&&active.status==='Draft'&&active.owns&&context.canManage&&<button type="button" onClick={()=>void run(async()=>{
        await service.submitContractTermReview(contractId,active.id,crypto.randomUUID(),context);
        if (isCurrent()) await refresh(page);
      })}>Submit contract term proposal</button>}
      {currentPolicy&&active.canDecide&&<>
        <label>Contract decision reason <input value={comment} maxLength={1000} onChange={e=>setComment(e.target.value)}/></label>
        <button type="button" disabled={comment.trim().length<3} onClick={()=>decide('Approved')}>Approve contract stage</button>
        <button type="button" disabled={comment.trim().length<3} onClick={()=>decide('Rejected')}>Reject contract term proposal</button>
      </>}
      {currentPolicy&&active.status==='Approved'&&active.owns&&context.canManage&&<button type="button" onClick={()=>void run(async()=>{
        await service.publishContractTermReview(contractId,active.id,context);
        if (isCurrent()) onPublish();
      })}>Publish reviewed contract revision</button>}
    </section>}
  </fieldset>;
}
