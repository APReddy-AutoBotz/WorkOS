import {CommercialReviewWithdrawal} from './CommercialReviewWithdrawal';
import {CommercialReviewPageButtons} from './CommercialReviewPageButtons';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {budgetApprovalRequest,budgetApprovals,resolveBudgetApproval,withdrawBudgetReview,type BudgetSource,type BudgetApprovalWorkspace,type BudgetProposal} from '../services/budgetApprovals';
import {isCommercialAmendmentContextCurrent,type AmendmentTerms,type CommercialAmendmentContext} from '../services/commercialAmendments';
import {authService} from '../services/authService';
import {commercialReviewPageQuery,type CommercialReviewPage} from '../services/commercialReviewTiming';
import {getEffectivePermissions} from '../services/permissions';
import {CommercialReviewDelegationEvidence} from './CanonicalDelegationEvidence';
import {CommercialReviewNoticeFields,CommercialReviewNoticeHistory,commercialStageNoticesFromForm} from './CommercialReviewNoticeFields';
import {StageDeadline,StageDurationInput} from './StageDeadline';

const fields: [keyof AmendmentTerms,string][] = [
  ['contractVersionId','Contract version'],['startsOn','Start date'],['endsOn','End date'],['budget','Budget'],
  ['budgetHours','Budget hours'],['expenseBudget','Expense budget'],['laborCostBudget','Labor cost budget'],
  ['marginThresholdPercent','Margin threshold'],['budgetWarningPercent','Budget warning'],
  ['elapsedTimePolicy','Elapsed-time policy'],['effortPolicy','Delivery-effort policy'],
];
const sameBudgetField = (left?:string,right?:string) => {
  const normalize = (input:string) => {
    const [whole,fraction='']=input.split('.');
    return `${whole}.${fraction.padEnd(4,'0')}`;
  };
  return left===undefined || right===undefined ? left===right : normalize(left)===normalize(right);
};
export const budgetTermsChanged = (before:AmendmentTerms,after:AmendmentTerms) =>
  (['budget','budgetHours','expenseBudget','laborCostBudget'] as const).some(key=>!sameBudgetField(before[key],after[key]));

export function BudgetApprovalPanel({type,id,context,today,currency,canManage,onPolicy,proposal,onAdopt}: {
  key?:string; type:BudgetSource; id:string; context:CommercialAmendmentContext|null; today:string; currency:string; canManage:boolean;
  onPolicy:(policyId:string|null,minimumBudgetValue?:string)=>void; proposal:BudgetProposal|null; onAdopt:()=>void;
}) {
  const [record,setRecord]=useState<BudgetApprovalWorkspace|null>(null);
  const [page,setPage]=useState<CommercialReviewPage>({});
  const [busy,setBusy]=useState(false), operation=useRef(false), mounted=useRef(false), [message,setMessage]=useState('');
  const [ownerRole,setOwnerRole]=useState(''), [effectiveFrom,setEffectiveFrom]=useState(today);
  const [enabled,setEnabled]=useState(true), [policyReason,setPolicyReason]=useState('');
  const [minimumBudgetValue,setMinimumBudgetValue]=useState('');
  const [duration,setDuration]=useState('');
  const [stages,setStages]=useState([{userId:'',role:''}]);
  const [selected,setSelected]=useState(''), [comment,setComment]=useState('');
  const [resolutionReason,setResolutionReason]=useState('');
  const active=record?.drafts.find(row=>row.id===selected);
  const user=authService.getCurrentUser();
  const canConfigure=Boolean(user && getEffectivePermissions(user).includes('commercial.budget_approvals.configure'));
  const current=()=>mounted.current && Boolean(context && isCommercialAmendmentContextCurrent(context));
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);

  const load=async(request:CommercialReviewPage={})=>{
    const next=await budgetApprovalRequest(context,type,id,'budget-approvals'+commercialReviewPageQuery(request),budgetApprovals.workspace);
    if (!current()) return;
    setRecord(next);
    setPage(request);
    setSelected(previous=>next.drafts.some(row=>row.id===previous)?previous:'');
    setMinimumBudgetValue(next.latestMinimumBudgetValue??'');
    setDuration(String(next.latestStageDueMinutes??''));
    onPolicy(next.currentPolicyId,next.minimumBudgetValue);
  };
  const execute=async(command:()=>Promise<void>)=>{
    if (operation.current || !current()) return;
    operation.current=true;
    setBusy(true);
    setMessage('');
    try {await command();}
    catch (error) {
      if (current()) {
        setMessage(error instanceof Error ? error.message : 'Budget approval outcome could not be confirmed.');
      }
    } finally {
      operation.current=false;
      if (current()) setBusy(false);
    }
  };
  const savePolicy=(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    const stageNotices=enabled&&duration!==''?commercialStageNoticesFromForm(event.currentTarget):undefined;
    if (!record || !canConfigure) return;
    void execute(async()=>{
      await budgetApprovalRequest(context,type,id,'budget-policy',budgetApprovals.policyReceipt,
        {expectedPolicyId:record.latestPolicyId,effectiveFrom,enabled,ownerRole,stages,reason:policyReason,
          ...(enabled&&minimumBudgetValue!==''?{minimumBudgetValue}:{}),
          ...(enabled&&duration!==''?{stageDueMinutes:Number(duration)}:{}),
          ...(stageNotices?{stageNotices}:{})});
      if (!current()) return;
      await load();
      if (current()) setMessage('Budget approval policy recorded.');
    });
  };
  const saveDraft=()=>{
    if (!record?.currentPolicyId || !proposal || !canManage) return;
    const expectedPolicyId=record.currentPolicyId;
    void execute(async()=>{
      const result=await budgetApprovalRequest(context,type,id,'budget-drafts',budgetApprovals.draft,
        {expectedPolicyId,draftId:crypto.randomUUID(),amendment:proposal},true);
      if (!current()) return;
      setSelected(result.id);
      await load();
      if (current()) setMessage('Budget proposal saved. Submit it when ready.');
    });
  };
  const changeStage=(outcome?:'Approved'|'Rejected')=>{
    if (!active || (outcome && active.stage===null)) return;
    const body=outcome ? {requestId:crypto.randomUUID(),expectedStage:active.stage,outcome,reason:comment.trim()}
      : {requestId:crypto.randomUUID()};
    void execute(async()=>{
      await budgetApprovalRequest(context,type,id,`budget-drafts/${active.id}/${outcome?'decide':'submit'}`,
        budgetApprovals.draft,body,!outcome);
      if (!current()) return;
      setComment('');
      await load(page);
      if (current()) setMessage(outcome ? 'Decision recorded.' : 'Budget proposal submitted.');
    });
  };
  const adopt=()=>{
    if (!active?.owns || active.status!=='Approved') return;
    void execute(async()=>{
      await budgetApprovalRequest(context,type,id,`budget-drafts/${active.id}/adopt`,budgetApprovals.adoptionReceipt,{},true);
      if (current()) onAdopt();
    });
  };
  const resolve=()=>{
    const pins=active?.resolutionPins, approval=active?.history.at(-1);
    if (!active || !pins || approval?.outcome!=='Approved' || resolutionReason.trim().length<3) return;
    void execute(async()=>{
      const saved=await resolveBudgetApproval(context,type,id,active.id,{
        requestId:crypto.randomUUID(),expectedPolicyId:active.policyId,expectedApprovalSequence:approval.sequence,
        expectedSourcePins:pins,reason:resolutionReason.trim(),
      });
      if (current()) {
        setRecord(previous=>previous&&{...previous,drafts:previous.drafts.map(row=>row.id===saved.id?saved:row)});
        setResolutionReason('');
      }
    });
  };
  return <section aria-label="Budget amendment approvals" className="mt-5 space-y-3 rounded border p-4">
    <h3 className="font-semibold">Budget amendment approvals</h3>
    <button type="button" disabled={busy} onClick={()=>void execute(load)}>{record?'Reload budget approvals':'Load budget approvals'}</button>
    <button type="button" disabled={busy} onClick={()=>void execute(()=>load({overdueOnly:true}))}>Load overdue budget approvals</button>
    {record&&<CommercialReviewPageButtons page={page} nextBefore={record.nextBefore} label="budget" disabled={busy}
      onLoad={request=>void execute(()=>load(request))}/>}
    {message && <p role="status">{message}</p>}
    {record && <>
      {record.currentPolicyId&&<p>Review policy ID {record.currentPolicyId}</p>}
      <p>{record.currentPolicyId ? 'A staged policy is effective for budget changes.' : 'There is no effective staged budget policy on this source.'}</p>
      {record.minimumBudgetValue!==undefined&&<p>Review starts at {currency} {record.minimumBudgetValue} for changes to the total budget alone. Changes to hours, expenses or labor-cost budgets require review.</p>}
      {canConfigure && <details>
        <summary>Configure budget approval policy</summary>
        <form onSubmit={savePolicy} className="space-y-2">
          <fieldset disabled={busy} className="grid gap-2">
            <label>Policy effective date <input required type="date" min={today} value={effectiveFrom} onChange={e=>setEffectiveFrom(e.target.value)} /></label>
            <label><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)} /> Require review for budget changes</label>
            {enabled&&<StageDurationInput value={duration} onChange={setDuration}/>}
            {enabled&&duration!==''&&<CommercialReviewNoticeFields duration={duration} key={record.latestPolicyId}
              settings={record.latestStageNotices}/>}
            {enabled&&<label>Minimum resulting total budget for review ({currency}) <input inputMode="decimal"
              pattern="(0|[1-9]\d{0,13})(\.\d{1,4})?" maxLength={19} value={minimumBudgetValue} onChange={e=>setMinimumBudgetValue(e.target.value)} /></label>}
            <label>Source owner active role <input required value={ownerRole} onChange={e=>setOwnerRole(e.target.value)} /></label>
            {stages.map((stage,index)=><div key={index} className="flex flex-wrap gap-2">
              <label>Reviewer account {index+1} <input required value={stage.userId} onChange={e=>setStages(stages.map((value,i)=>i===index?{...value,userId:e.target.value}:value))} /></label>
              <label>Reviewer active role {index+1} <input required value={stage.role} onChange={e=>setStages(stages.map((value,i)=>i===index?{...value,role:e.target.value}:value))} /></label>
            </div>)}
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={stages.length>=10} onClick={()=>setStages([...stages,{userId:'',role:''}])}>Add budget review stage</button>
              <button type="button" disabled={stages.length===1} onClick={()=>setStages(stages.slice(0,-1))}>Remove final stage</button>
            </div>
            <label>Policy reason <input required minLength={3} maxLength={1000} value={policyReason} onChange={e=>setPolicyReason(e.target.value)} /></label>
            <button type="submit">Save budget policy</button>
          </fieldset>
        </form>
      </details>}
      {canManage && record.currentPolicyId && <button type="button" disabled={busy||!proposal} onClick={saveDraft}>Save preview as budget proposal</button>}
      <label className="block">Review a saved budget proposal <select value={selected} disabled={busy} onChange={e=>{setSelected(e.target.value);setComment('');setResolutionReason('');}}>
        <option value="">Select a proposal</option>
        {record.drafts.map(item=><option key={item.id} value={item.id}>{item.effectiveOn} · {item.status} · {item.id}</option>)}
      </select></label>
      {active && <div className="space-y-2">
        <p>{active.status} · Effective {active.effectiveOn} · {currency}</p>
        <StageDeadline deadline={active.stageDeadline}/>
        <CommercialReviewNoticeHistory rows={active.stageNoticeHistory}/>
        <CommercialReviewDelegationEvidence review={active}/>
        <CommercialReviewWithdrawal key={active.id+':'+active.stage} review={active} disabled={busy||!canManage}
          onWithdraw={command=>void execute(async()=>{
            const saved=await withdrawBudgetReview(context,type,id,active.id,command);
            if (current()) setRecord(previous=>previous&&{...previous,drafts:previous.drafts.map(row=>row.id===saved.id?saved:row)});
          })}/>
        {active.sourceChanged && <p>A newer source revision prevents this approved amendment from being applied.</p>}
        {active.resolutionPins && <fieldset disabled={busy} className="space-y-2">
          <legend>Resolve stale approved budget proposal</legend>
          <p>Current source revisions · Amendment {active.resolutionPins.amendmentSequence} · Lifecycle {active.resolutionPins.lifecycleSequence} · Contract {active.resolutionPins.contractVersion}</p>
          <label>Budget resolution reason
            <input maxLength={1000} value={resolutionReason} onChange={event=>setResolutionReason(event.target.value)}/>
          </label>
          <button type="button" disabled={resolutionReason.trim().length<3} onClick={resolve}>Resolve stale budget approval</button>
        </fieldset>}
        {active.resolution && <section aria-label="Budget resolution receipt">
          <p>Resolved by {active.resolution.activeRole} · {active.resolution.createdAt}</p>
          <p>{active.resolution.reason}</p>
        </section>}
        <p>{active.reason}</p>
        <table className="w-full text-left text-sm"><thead><tr><th>Terms</th><th>Before</th><th>Proposed</th></tr></thead>
          <tbody>{fields.filter(([key])=>active.before[key]!==undefined||active.after[key]!==undefined).map(([key,label])=><tr key={key}>
            <th scope="row">{label}</th><td>{active.before[key]??'Unset'}</td><td>{active.after[key]??'Unset'}</td>
          </tr>)}</tbody></table>
        {active.history.length>0 && <ul>{active.history.map(item=><li key={item.sequence}>{item.outcome} · {item.role} · {item.reason}</li>)}</ul>}
        {active.owns && active.status==='Draft' && active.policyId===record.currentPolicyId && <button type="button" disabled={busy} onClick={()=>changeStage()}>Submit budget proposal</button>}
        {active.canDecide && active.status==='Pending' && active.policyId===record.currentPolicyId && <div className="flex flex-wrap gap-2">
          <label>Budget decision reason <input value={comment} maxLength={1000} disabled={busy} onChange={e=>setComment(e.target.value)} /></label>
          <button type="button" disabled={busy||comment.trim().length<3} onClick={()=>changeStage('Approved')}>Approve budget stage</button>
          <button type="button" disabled={busy||comment.trim().length<3} onClick={()=>changeStage('Rejected')}>Reject budget proposal</button>
        </div>}
        {active.owns && active.status==='Approved' && !active.sourceChanged && active.policyId===record.currentPolicyId && <button type="button" disabled={busy} onClick={adopt}>Adopt approved budget amendment</button>}
      </div>}
    </>}
  </section>;
}
