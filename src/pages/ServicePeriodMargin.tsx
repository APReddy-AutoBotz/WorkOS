import {useState} from 'react';
import {ServiceMarginBase} from '../components/ServiceMarginBase';
import {commercialDraftingService,isCommercialDraftingContextCurrent,type CommercialDraftingContext} from '../services/commercialDrafting';

export function ServicePeriodMargin({context,engagement,today}:{context:CommercialDraftingContext;engagement:string;today:string}) {
  const [threshold,setThreshold]=useState('');
  const [month,setMonth]=useState(today.slice(0,7));
  const [state,setState]=useState<Awaited<ReturnType<typeof commercialDraftingService.serviceMargin>>|null>(null);
  const [message,setMessage]=useState('');
  const [pending,setPending]=useState(false);
  const inspect=async(options:{version?:number;expectedToken?:string;thresholdPercent?:string;monthEnd?:boolean}={})=>{
    setPending(true);setMessage('');setState(null);
    try {
      const result=await commercialDraftingService.serviceMargin(engagement,month+'-01',context,options);
      if (isCommercialDraftingContextCurrent(context)) setState(result);
    } catch {
      if (isCommercialDraftingContextCurrent(context)) setMessage('This financial period could not be confirmed. Inspect the month again.');
    } finally {setPending(false);}
  };
  return <section aria-label="Managed-service period margin" className="space-y-3">
    <h4 className="text-base font-semibold">Managed-service period margin</h4>
    <fieldset disabled={pending} className="min-w-0 space-y-3 [&_button]:min-h-11 [&_button]:rounded-lg [&_button]:border [&_button]:border-slate-300 [&_button]:bg-white [&_button]:px-3 [&_button]:py-2 [&_button]:font-semibold [&_button:disabled]:opacity-60">
      <div className="flex flex-wrap items-end gap-2">
      <label className="min-w-0 flex-1 basis-44 font-medium">Reporting month<input className="mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 font-normal" type="month" value={month} max={today.slice(0,7)} onChange={e=>{setMonth(e.target.value);setState(null);setMessage('');}}/></label>
      <button type="button" disabled={!month} onClick={()=>void inspect()}>Inspect month</button>
      </div>
      {pending && <p role="status">Checking monthly evidence…</p>}
      {state && <>
        <div className="space-y-2 rounded-lg border border-border-light bg-white p-3 tabular-nums">
        <p className="font-semibold">{state.version?'Retained version '+state.version:'Current evidence'} · {state.currency}</p>
        <div className="grid gap-2 @sm:grid-cols-2">
          <p><span className="block text-xs text-slate-600">Registered billable value</span> <strong className="text-lg">{state.billable}</strong></p>
          <p><span className="block text-xs text-slate-600">Retained worker cost</span> <strong className="text-lg">{state.cost}</strong></p>
        </div>
        {state.margin===null ? <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-950">Margin unavailable. Check accepted effort, worker costs and approved time coverage.</p> :
          <p>Gross margin {state.margin} · {state.percent===null?'Percentage unavailable':state.percent+'%'}</p>}
        <p className="border-t border-border-light pt-2 text-xs leading-5 text-slate-600">Approved hours {state.hours} · Verified entries {state.verified} of {state.entries} · Pending receipts {state.pending} · Missing costs {state.missing} · Unreconciled receipts {state.unresolved}</p>
        </div>
        {state.version===null && context.canRetainServiceMargin && (state.entries+state.receipts+state.billingEvents)>0 &&
          <button type="button" onClick={()=>void inspect({expectedToken:state.token})}>Retain month</button>}
        {state.version!==null && <div className="space-y-2">
          {state.monthEndAssessment ? <p role="status">Month ending {state.monthEndAssessment.monthEnd} · {{
            Open:'Awaiting month-end', Inactive:'No active threshold', Unavailable:'Margin percentage unavailable',
            Below:'Below approved threshold', AtOrAbove:'At or above approved threshold'
          }[state.monthEndAssessment.status]}{state.monthEndAssessment.thresholdPercent!==null && ' · '+state.monthEndAssessment.thresholdPercent+'%'}</p> :
            <button type="button" onClick={()=>void inspect({version:state.version!,monthEnd:true})}>Check month-end threshold</button>}
          <label className="block font-medium">Comparison threshold (%)<input className="mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 font-normal" value={threshold} onChange={event=>setThreshold(event.target.value)} /></label>
          <button type="button" disabled={!/^-?(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(threshold)}
            onClick={()=>void inspect({version:state.version!,thresholdPercent:threshold})}>Compare retained margin</button>
          {state.comparison && state.comparison.thresholdPercent===threshold && <p role="status">
            {state.comparison.status==='Unavailable'?'Margin percentage unavailable':state.comparison.status==='Below'?'Below threshold':'At or above threshold'} · {threshold}%
          </p>}
        </div>}
        {(state.version??state.latestVersion+1)>1 && <button type="button" onClick={()=>void inspect({version:(state.version??state.latestVersion+1)-1})}>Previous retained version</button>}
      </>}
    </fieldset>
    {state?.version && <div key={engagement+month+state.version}><ServiceMarginBase context={context}
      source={{engagementId:engagement,monthStart:month+'-01',version:state.version,currency:state.currency}}/></div>}
    {message && <p role="status">{message}</p>}
  </section>;
}
