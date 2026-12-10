import {CommercialReviewWithdrawal} from './CommercialReviewWithdrawal';
import {CommercialReviewPageButtons} from './CommercialReviewPageButtons';
import {useState,type FormEvent} from 'react';
import {tmPolicyReviews,type TmPolicyReview,type TmPolicyReviewWorkspace} from '../services/governedTmValuations';
import {hasRatePermission,type RateContext} from '../services/rateCandidates';
import type {CommercialReviewPage} from '../services/commercialReviewTiming';
import {CommercialReviewDelegationEvidence} from './CanonicalDelegationEvidence';
import {CommercialReviewNoticeFields,CommercialReviewNoticeHistory,commercialStageNoticesFromForm} from './CommercialReviewNoticeFields';
import {StageDeadline,StageDurationInput} from './StageDeadline';

const emptyPerson=()=>({userId:'',role:''});

function ReviewTerms({label,terms}:{label:string;terms:TmPolicyReview['terms']}) {
  const d=terms.definition;
  return <section aria-label={label}>
    <h4>{label}</h4>
    <p>Effective {terms.effectiveFrom}. {d.currency}, {d.precision} decimal places, {d.rounding} per entry.</p>
    <p>{d.capTreatment==='PER_ENTRY_VALUE'?`Billable ceiling ${d.currency} ${d.capAmount} per entry`:'Uncapped per entry'}.
      {d.exclusions==='ALL_BILLING'?' Non-chargeable phase.':' Billable entries included.'}</p>
  </section>;
}

export function TmPolicyReviewPanel({engagementId,workspace,page,selection,setSelection,disabled,canPublish,run,refresh,onWithdrawal,onPublished}:{
  engagementId:string;workspace:TmPolicyReviewWorkspace;page:CommercialReviewPage;selection:string;setSelection:(value:string)=>void;
  disabled:boolean;canPublish:boolean;run:(action:(c:RateContext)=>Promise<void>)=>Promise<void>;
  refresh:(c:RateContext,page?:CommercialReviewPage)=>Promise<void>;onWithdrawal:(review:TmPolicyReview)=>void;onPublished:(id:string)=>void;
}) {
  const [owner,setOwner]=useState(emptyPerson),[stages,setStages]=useState([emptyPerson()]);
  const [enabled,setEnabled]=useState(true),[effectiveFrom,setEffectiveFrom]=useState(''),[policyReason,setPolicyReason]=useState('');
  const [comment,setComment]=useState('');
  const [durationEdit,setDurationEdit]=useState<string|null>(null);
  const duration=durationEdit??String(workspace.latestStageDueMinutes??'');
  const row=workspace.drafts.find(d=>d.id===selection);
  const current=row?.policyId===workspace.currentPolicyId;
  const canConfigure=hasRatePermission('commercial.tm_policy_reviews.configure');

  function configure(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const stageNotices=enabled&&duration!==''?commercialStageNoticesFromForm(event.currentTarget):undefined;
    void run(async(c)=>{
      await tmPolicyReviews.configure(engagementId,{expectedPolicyId:workspace.latestPolicyId,enabled,owner,stages,
        effectiveFrom:effectiveFrom||workspace.today,reason:policyReason.trim(),
        ...(enabled&&duration!==''?{stageDueMinutes:Number(duration)}:{}),
          ...(stageNotices?{stageNotices}:{})},c);
      await refresh(c);
      setDurationEdit(null);
    });
  }

  function decide(outcome:'Approved'|'Rejected') {
    if (!row?.canDecide||row.stage===null) return;
    const expectedStage=row.stage;
    void run(async(c)=>{
      await tmPolicyReviews.decide(engagementId,row.id,{requestId:crypto.randomUUID(),expectedStage,outcome,reason:comment.trim()},c);
      setComment('');
      await refresh(c,page);
    });
  }

  return <fieldset disabled={disabled} className="space-y-2">
    <legend>Valuation policy review</legend>
    <button type="button" onClick={()=>void run(c=>refresh(c,{overdueOnly:true}))}>Load overdue valuation policy reviews</button>
    <CommercialReviewPageButtons page={page} nextBefore={workspace.nextBefore} label="valuation policy"
      onLoad={request=>void run(c=>refresh(c,request))}/>
    {workspace.currentPolicyId&&<p>Review policy ID {workspace.currentPolicyId}</p>}
    {workspace.currentPolicyId&&<p>Staged review is required before publishing valuation policies.</p>}
    {canConfigure&&<form aria-label="Valuation policy review configuration" onSubmit={configure} className="space-y-2">
      <label><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/>Require staged review for this engagement</label>
      {enabled&&<StageDurationInput value={duration} onChange={setDurationEdit}/>}
      {enabled&&duration!==''&&<CommercialReviewNoticeFields duration={duration} key={workspace.latestPolicyId}
        settings={workspace.latestStageNotices}/>}
      <label>Valuation policy review effective date <input type="date" required value={effectiveFrom||workspace.today} onChange={e=>setEffectiveFrom(e.target.value)}/></label>
      <label>Valuation change owner account ID <input required value={owner.userId} onChange={e=>setOwner({...owner,userId:e.target.value.trim()})}/></label>
      <label>Valuation change owner role <input required value={owner.role} onChange={e=>setOwner({...owner,role:e.target.value})}/></label>
      {stages.map((stage,index)=><div key={index}>
        <label>Valuation stage {index+1} reviewer account ID <input required value={stage.userId}
          onChange={e=>setStages(stages.map((person,i)=>i===index?{...person,userId:e.target.value.trim()}:person))}/></label>
        <label>Valuation stage {index+1} reviewer role <input required value={stage.role}
          onChange={e=>setStages(stages.map((person,i)=>i===index?{...person,role:e.target.value}:person))}/></label>
      </div>)}
      {stages.length<10&&<button type="button" onClick={()=>setStages([...stages,emptyPerson()])}>Add valuation review stage</button>}
      {stages.length>1&&<button type="button" onClick={()=>setStages(stages.slice(0,-1))}>Remove last valuation review stage</button>}
      <label>Valuation review configuration reason <input required minLength={3} maxLength={1000} value={policyReason} onChange={e=>setPolicyReason(e.target.value)}/></label>
      <button type="submit">Save valuation review configuration</button>
    </form>}
    {workspace.drafts.length>0&&<label>Valuation policy proposal <select aria-label="Valuation policy proposal" value={selection} onChange={e=>{setSelection(e.target.value);setComment('');}}>
      <option value="">Choose a proposal</option>
      {workspace.drafts.map(item=><option key={item.id} value={item.id}>{item.status==='Applied'?'Published':item.status} · {item.reason}</option>)}
    </select></label>}
    {row&&<section aria-label="Selected valuation policy proposal">
      <p>{row.status==='Applied'?'Published':row.status}{row.stage!==null&&` · Stage ${row.stage+1}`}</p>
      <StageDeadline deadline={row.stageDeadline}/>
      <CommercialReviewNoticeHistory rows={row.stageNoticeHistory}/>
      <CommercialReviewDelegationEvidence review={row}/>
      <CommercialReviewWithdrawal key={row.id+':'+row.stage} review={row} disabled={disabled||!canPublish}
        onWithdraw={command=>void run(async(c)=>{
          onWithdrawal(await tmPolicyReviews.withdraw(engagementId,row.id,command,c));
        })}/>
      {row.previousPolicy&&<ReviewTerms label="Published valuation policy" terms={row.previousPolicy}/>}
      <ReviewTerms label="Proposed valuation policy" terms={row.terms}/>
      <ol>{row.history.map(item=><li key={item.sequence}>{item.outcome} · {item.role} · {item.reason}</li>)}</ol>
      {current&&row.owns&&row.status==='Draft'&&canPublish&&<button type="button" onClick={()=>void run(async(c)=>{
        await tmPolicyReviews.submit(engagementId,row.id,crypto.randomUUID(),c);
        await refresh(c,page);
      })}>Submit valuation policy proposal</button>}
      {current&&row.canDecide&&<>
        <label>Valuation review decision reason <input value={comment} maxLength={1000} onChange={e=>setComment(e.target.value)}/></label>
        <button type="button" disabled={comment.trim().length<3} onClick={()=>decide('Approved')}>Approve valuation policy stage</button>
        <button type="button" disabled={comment.trim().length<3} onClick={()=>decide('Rejected')}>Reject valuation policy proposal</button>
      </>}
      {current&&row.owns&&row.status==='Approved'&&canPublish&&<button type="button" onClick={()=>void run(async(c)=>{
        const published=await tmPolicyReviews.publish(engagementId,row.id,c);
        onPublished(published);
        await refresh(c,page);
      })}>Publish reviewed valuation policy</button>}
    </section>}
  </fieldset>;
}
