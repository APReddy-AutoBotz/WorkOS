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
  type PurchaseOrder,type CommercialDraftingContext,type PurchaseOrderReviewWorkspace} from '../services/commercialDrafting';

type Person={userId:string;role:string};
const emptyPerson=():Person=>({userId:'',role:''});

export function PurchaseOrderReviewPanel({order,context,released,onPolicy,onRelease}: {
  key?:string;order:PurchaseOrder;context:CommercialDraftingContext;released:boolean;onPolicy:(required:boolean)=>void;onRelease:()=>void;
}) {
  const [workspace,setWorkspace]=useState<PurchaseOrderReviewWorkspace|null>(null);
  const [page,setPage]=useState<CommercialReviewPage>({});
  const [enabled,setEnabled]=useState(true),[owner,setOwner]=useState(emptyPerson),[stages,setStages]=useState([emptyPerson()]);
  const [effectiveFrom,setEffectiveFrom]=useState(''),[policyReason,setPolicyReason]=useState('');
  const [duration,setDuration]=useState('');
  const [selected,setSelected]=useState(''),[reason,setReason]=useState(''),[comment,setComment]=useState('');
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const active=workspace?.drafts.find(item=>item.id===selected);
  const currentPolicy=Boolean(active&&active.policyId===workspace?.currentPolicyId&&active.terms.contractVersionId===order.contractVersionId);
  const mounted=useRef(false),pending=useRef(false);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const isCurrent=()=>mounted.current&&isCommercialDraftingContextCurrent(context);
  const user=authService.getCurrentUser();
  const canConfigure=Boolean(user && getEffectivePermissions(user).includes('commercial.purchase_order_reviews.configure'));

  async function refresh(request:CommercialReviewPage={}) {
    const next=await service.purchaseOrderReviews(order,context,request);
    if (!isCurrent()) return;
    setWorkspace(next);
    setPage(request);
    setSelected(previous=>next.drafts.some(row=>row.id===previous)?previous:'');
    setDuration(String(next.latestStageDueMinutes??''));
    setEffectiveFrom(previous=>previous||next.today);
    onPolicy(Boolean(next.currentPolicyId));
  }

  async function run(command:()=>Promise<void>) {
    if (pending.current || !isCurrent()) return;
    pending.current=true;
    setBusy(true);
    setMessage('');
    try { await command(); }
    catch (error) { if (isCurrent()) setMessage(error instanceof Error?error.message:'Review outcome could not be confirmed.'); }
    finally { pending.current=false; if (isCurrent()) setBusy(false); }
  }

  function savePolicy(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const stageNotices=enabled&&duration!==''?commercialStageNoticesFromForm(event.currentTarget):undefined;
    if (!workspace||!canConfigure) return;
    void run(async()=>{
      await service.savePurchaseOrderReviewPolicy(order,context,{expectedPolicyId:workspace.latestPolicyId,effectiveFrom,enabled,owner,stages,
        reason:policyReason.trim(),...(enabled&&duration!==''?{stageDueMinutes:Number(duration)}:{}),
          ...(stageNotices?{stageNotices}:{})});
      if (isCurrent()) await refresh();
    });
  }

  function saveProposal(event:FormEvent) {
    event.preventDefault();
    if (!context.canManage||!workspace?.currentPolicyId||!workspace.canPropose) return;
    const expectedPolicyId=workspace.currentPolicyId;
    void run(async()=>{
      const result=await service.savePurchaseOrderReview(order,context,{draftId:crypto.randomUUID(),expectedPolicyId,reason:reason.trim()});
      if (!isCurrent()) return;
      setSelected(result.id);
      await refresh();
    });
  }

  function decide(outcome:'Approved'|'Rejected') {
    if (!active || active.stage===null || !active.canDecide) return;
    const expectedStage=active.stage;
    void run(async()=>{
      await service.decidePurchaseOrderReview(order,context,active.id,{requestId:crypto.randomUUID(),expectedStage,outcome,reason:comment.trim()});
      if (isCurrent()) {setComment('');await refresh(page);}
    });
  }

  const canRelease=!released&&context.canManage&&context.canReleasePurchaseOrder;
  return <fieldset disabled={busy}>
    <legend>Purchase order release review</legend>
    <button type="button" onClick={()=>void run(refresh)}>Load release reviews</button>
    <button type="button" onClick={()=>void run(()=>refresh({overdueOnly:true}))}>Load overdue release reviews</button>
    {workspace&&<CommercialReviewPageButtons page={page} nextBefore={workspace.nextBefore} label="release"
      onLoad={request=>void run(()=>refresh(request))}/>}
    {message&&<p role="alert">{message}</p>}
    {workspace&&!released&&<p>{workspace.currentPolicyId?'Staged release review is required.':'External release evidence can be recorded.'}</p>}
    {workspace?.currentPolicyId&&<p>Review policy ID {workspace.currentPolicyId}</p>}
    {workspace&&!released&&canConfigure&&<form onSubmit={savePolicy} aria-label="Purchase order review policy">
      <label><input type="checkbox" checked={enabled} onChange={event=>setEnabled(event.target.checked)}/>Require staged release review</label>
      {enabled&&<StageDurationInput value={duration} onChange={setDuration}/>}
      {enabled&&duration!==''&&<CommercialReviewNoticeFields duration={duration} key={workspace.latestPolicyId}
        settings={workspace.latestStageNotices}/>}
      <label>Review policy effective date <input type="date" required value={effectiveFrom} onChange={event=>setEffectiveFrom(event.target.value)}/></label>
      <label>Change owner account ID <input required value={owner.userId} onChange={event=>setOwner({...owner,userId:event.target.value.trim()})}/></label>
      <label>Change owner role <input required value={owner.role} onChange={event=>setOwner({...owner,role:event.target.value})}/></label>
      {stages.map((stage,index)=><div key={index}>
        <label>Stage {index+1} reviewer account ID <input required value={stage.userId} onChange={event=>setStages(stages.map((row,i)=>i===index?{...row,userId:event.target.value.trim()}:row))}/></label>
        <label>Stage {index+1} reviewer role <input required value={stage.role} onChange={event=>setStages(stages.map((row,i)=>i===index?{...row,role:event.target.value}:row))}/></label>
      </div>)}
      {stages.length<10&&<button type="button" onClick={()=>setStages([...stages,emptyPerson()])}>Add review stage</button>}
      {stages.length>1&&<button type="button" onClick={()=>setStages(stages.slice(0,-1))}>Remove last review stage</button>}
      <label>Review policy reason <input required minLength={3} maxLength={1000} value={policyReason} onChange={event=>setPolicyReason(event.target.value)}/></label>
      <button type="submit">Save review policy</button>
    </form>}
    {!released&&workspace?.currentPolicyId&&workspace.canPropose&&context.canManage&&<form onSubmit={saveProposal} aria-label="Purchase order release proposal">
      <label>Release proposal reason <input required minLength={3} maxLength={1000} value={reason} onChange={event=>setReason(event.target.value)}/></label>
      <button type="submit">Save release proposal</button>
    </form>}
    {Boolean(workspace?.drafts.length)&&<div><label htmlFor={`po-release-review-${order.id}`}>Release proposal</label>
      <select id={`po-release-review-${order.id}`} value={selected} onChange={event=>{setSelected(event.target.value);setComment('');}}>
      <option value="">Select a proposal</option>
      {workspace?.drafts.map(item=><option key={item.id} value={item.id}>{item.status} · {item.reason}</option>)}
    </select></div>}
    {active&&<section aria-label="Selected purchase order release proposal">
      <p>{active.status}{active.stage!==null&&` · Stage ${active.stage+1}`}</p>
      <StageDeadline deadline={active.stageDeadline}/>
      <CommercialReviewNoticeHistory rows={active.stageNoticeHistory}/>
      <CommercialReviewDelegationEvidence review={active}/>
      <CommercialReviewWithdrawal key={active.id+':'+active.stage} review={active} disabled={busy||!context.canManage}
        onWithdraw={command=>void run(async()=>{
          const saved=await service.withdrawPurchaseOrderReview(order,context,active.id,command);
          if (isCurrent()) setWorkspace(previous=>previous&&{...previous,drafts:previous.drafts.map(row=>row.id===saved.id?saved:row)});
        })}/>
      <p>{active.terms.currency} {active.terms.value} · {active.terms.startsOn} to {active.terms.endsOn} · Warning threshold {active.terms.warningThresholdPercent}%</p>
      <p>Contract version {active.terms.contractVersionId}</p>
      <ol>{active.history.map(item=><li key={item.sequence}>{item.outcome} · {item.role} · {item.reason}</li>)}</ol>
      {!released&&currentPolicy&&active.status==='Draft'&&active.owns&&context.canManage&&<button type="button" onClick={()=>void run(async()=>{
        await service.submitPurchaseOrderReview(order,context,active.id,crypto.randomUUID());if (isCurrent()) await refresh(page);
      })}>Submit release proposal</button>}
      {!released&&currentPolicy&&(active.canDecide||(active.status==='Approved'&&canRelease))&&<label>Review action reason <input value={comment} maxLength={1000} onChange={event=>setComment(event.target.value)}/></label>}
      {!released&&currentPolicy&&active.canDecide&&<>
        <button type="button" disabled={comment.trim().length<3} onClick={()=>decide('Approved')}>Approve release stage</button>
        <button type="button" disabled={comment.trim().length<3} onClick={()=>decide('Rejected')}>Reject release proposal</button>
      </>}
      {currentPolicy&&active.status==='Approved'&&canRelease&&<button type="button" disabled={comment.trim().length<3} onClick={()=>void run(async()=>{
        await service.releaseReviewedPurchaseOrder(order,context,active.id,comment.trim());
        if (isCurrent()) {onRelease();await refresh(page);}
      })}>Release reviewed purchase order</button>}
    </section>}
  </fieldset>;
}
