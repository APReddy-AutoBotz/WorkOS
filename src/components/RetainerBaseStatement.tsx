import {useRef,useState,type FormEvent} from 'react';
import {ApiClientError} from '../services/apiClient';
import {commercialDraftingService,isCommercialDraftingContextCurrent,type CommercialDraftingContext,
  type BaseCurrencyRevisionCommand,type RetainerBaseStatementSource} from '../services/commercialDrafting';

type Inspection=Awaited<ReturnType<typeof commercialDraftingService.retainerBaseStatement>>;
const button='rounded border px-3 py-1.5 disabled:opacity-50';
const field='block w-full rounded border p-2';

export function RetainerBaseStatement({source,context}:{key?:string;source:RetainerBaseStatementSource;context:CommercialDraftingContext}) {
  const [data,setData]=useState<Inspection>();
  const [pending,setPending]=useState<BaseCurrencyRevisionCommand>();
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState<{text:string;error?:boolean}>();
  const locked=useRef(false);
  const rate=data?.offer?.rate;
  const current=()=>isCommercialDraftingContextCurrent(context);
  const run=async (action:()=>Promise<void>,saving=false)=>{
    if(locked.current || !current()) return;
    locked.current=true;
    setBusy(true);
    setMessage(undefined);
    try {await action();}
    catch(error){
      if(current()){
        if(!saving || (error instanceof ApiClientError && error.code==='RETAINER_BASE_CHANGED')){
          setData(undefined);
          setPending(undefined);
          setMessage({text:'Inspect the approved statement and dated exchange rate again.',error:true});
        }else setMessage({text:'The save could not be confirmed. Retry the original conversion or inspect the retained statement.',error:true});
      }
    }finally{locked.current=false;if(current()) setBusy(false);}
  };
  const inspect=(revision?:number)=>void run(async ()=>{
    const report=await commercialDraftingService.retainerBaseStatement(source,context,revision);
    if(current()){setData(report);setPending(undefined);}
  });
  const retain=(command:BaseCurrencyRevisionCommand)=>void run(async ()=>{
    setPending(command);
    const r=await commercialDraftingService.retainRetainerBaseStatement(source,context,command);
    if(!current()) return;
    setPending(undefined);
    setData(previous=>previous && {...previous,saved:r.saved});
    setMessage({text:'Retained base-currency statement revision '+r.saved.revision+'.'});
  },true);
  const submit=(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    if(!rate || pending) return;
    const form=new FormData(event.currentTarget);
    retain({rateId:rate.id,previousId:data?.saved?.id ?? null,requestId:crypto.randomUUID(),
      precision:Number(form.get('precision')),rounding:form.get('rounding') as BaseCurrencyRevisionCommand['rounding'],
      reason:String(form.get('reason')).trim()});
  };
  const saved=data?.saved;
  return <section aria-label="Retainer base-currency statement" className="my-3 space-y-3 rounded border p-3">
    <h5>Organization base currency</h5>
    <button type="button" className={button} disabled={busy} onClick={()=>inspect()}>Inspect base-currency statement</button>
    {message && <p role={message.error?'alert':'status'}>{message.text}</p>}
    {data && !data.offer && <p>Organization base currency is unavailable for {source.endsOn}.</p>}
    {data?.offer && !rate && <p>{data.offer.baseCurrency===source.currency ? 'The approved statement is already in the organization base currency.'
      : 'No configured rate matches the service-period end date and organization base currency.'}</p>}
    {rate && <p>{rate.rateOn} · 1 {rate.fromCurrency} = {rate.rate} {rate.toCurrency} · Rate revision {rate.revision} · {rate.sourceReference}</p>}
    {pending && <button type="button" className={button} disabled={busy} onClick={()=>retain(pending)}>Retry original statement conversion</button>}
    {rate && <form aria-label="Retain retainer statement conversion" onSubmit={submit}>
      <fieldset disabled={busy||!!pending} className="grid gap-2 sm:grid-cols-2">
        <label>Statement conversion decimal places<select aria-label="Statement conversion decimal places" name="precision" className={field} defaultValue="" required>
          <option value="">Select precision</option>{[0,1,2,3,4].map(n=><option key={n}>{n}</option>)}
        </select></label>
        <label>Statement conversion rounding<select aria-label="Statement conversion rounding" name="rounding" className={field} defaultValue="" required>
          <option value="">Select rounding</option><option value="HALF_UP">Half up</option>
          <option value="HALF_EVEN">Half even</option><option value="DOWN">Toward zero</option>
        </select></label>
        <label className="sm:col-span-2">Statement conversion reason<input name="reason" className={field} minLength={3} maxLength={1000} required/></label>
        <button className={button}>Retain base-currency statement</button>
      </fieldset>
    </form>}
    {saved && <div className="break-words rounded border p-2">
      <h6>Retained base-currency statement revision {saved.revision}</h6>
      <p>{saved.result.currency} {saved.result.total} total · Base fee {saved.result.baseFee} · Overage {saved.result.overage}</p>
      <p>Approval {saved.reviewId} · Rate revision {saved.rateEvidence.revision} · {saved.rateEvidence.sourceReference}</p>
      <p>{saved.precision} decimal places · {{HALF_UP:'half up',HALF_EVEN:'half even',DOWN:'toward zero'}[saved.rounding]} · {saved.reason}</p>
      {saved.revision>1 && <button type="button" className={button} disabled={busy} onClick={()=>inspect(saved.revision-1)}>Previous base-currency statement revision</button>}
    </div>}
  </section>;
}
