import {useRef,useState,type FormEvent} from 'react';
import {ApiClientError} from '../services/apiClient';
import {commercialDraftingService,isCommercialDraftingContextCurrent,type CommercialDraftingContext,
  type BaseCurrencyRevisionCommand,type FixedFeeBaseForecastSource} from '../services/commercialDrafting';

type Inspection=Awaited<ReturnType<typeof commercialDraftingService.fixedFeeBaseForecast>>;
type Props={key?:string;context:CommercialDraftingContext;engagement:string;source:FixedFeeBaseForecastSource};
const button='rounded border px-3 py-1.5 disabled:opacity-50';
const field='block w-full rounded border p-2';

export function FixedFeeBaseForecast({context,engagement,source}:Props) {
  const [data,setData]=useState<Inspection>();
  const [pending,setPending]=useState<BaseCurrencyRevisionCommand>();
  const [busy,setBusy]=useState(false);
  const [feedback,setFeedback]=useState<{message:string;error?:boolean}>();
  const locked=useRef(false);
  const rate=data?.offer?.rate;
  const ready=data?.availability.expectedRevenue && data.availability.estimatedLaborCost;
  const run=async (operation:()=>Promise<void>,saving=false)=>{
    if(locked.current || !isCommercialDraftingContextCurrent(context)) return;
    locked.current=true;
    setBusy(true);
    setFeedback(undefined);
    try {await operation();}
    catch(error){
      if(isCommercialDraftingContextCurrent(context)){
        if(!saving || (error instanceof ApiClientError && error.code==='BASE_FORECAST_CHANGED')){
          setData(undefined);
          setPending(undefined);
          setFeedback({message:'Inspect the current fixed-fee forecast and dated conversion again.',error:true});
        }else setFeedback({message:'The conversion save could not be confirmed. Retry the original save or inspect its history.',error:true});
      }
    }finally{
      locked.current=false;
      if(isCommercialDraftingContextCurrent(context)) setBusy(false);
    }
  };
  const inspect=(revision?:number)=>void run(async ()=>{
    const next=await commercialDraftingService.fixedFeeBaseForecast(engagement,source,context,revision);
    if(isCommercialDraftingContextCurrent(context)){setData(next);setPending(undefined);}
  });
  const retain=(command:BaseCurrencyRevisionCommand)=>void run(async ()=>{
    setPending(command);
    const value=await commercialDraftingService.retainFixedFeeBaseForecast(engagement,source,context,command);
    if(!isCommercialDraftingContextCurrent(context)) return;
    setData(prior=>prior && {...prior,saved:value.saved});
    setPending(undefined);
    setFeedback({message:'Retained base-currency forecast revision '+value.saved.revision+'.'});
  },true);
  const submit=(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    if(!rate || !ready || pending || !context.canRecordFixedFeeForecast) return;
    const form=new FormData(event.currentTarget);
    retain({rateId:rate.id,previousId:data?.saved?.id ?? null,requestId:crypto.randomUUID(),
      precision:Number(form.get('precision')),rounding:form.get('rounding') as BaseCurrencyRevisionCommand['rounding'],
      reason:String(form.get('reason')).trim()});
  };
  const saved=data?.saved;

  return <section aria-label="Fixed-fee base-currency forecast" className="my-3 space-y-3 rounded border p-3">
    <h4>Organization base currency</h4>
    <button type="button" className={button} disabled={busy} onClick={()=>inspect()}>Inspect base-currency forecast</button>
    {feedback && <p role={feedback.error?'alert':'status'}>{feedback.message}</p>}
    {data && <>
      {!data.availability.expectedRevenue && <p>Retaining a conversion requires expected forecast revenue.</p>}
      {!data.availability.estimatedLaborCost && <p>Retaining a conversion requires a complete labor cost estimate.</p>}
      {!data.offer && <p>Organization base currency is unavailable for {source.through}.</p>}
      {data.offer && !rate && <p>{data.offer.baseCurrency===source.currency ? 'The original forecast is already in the organization base currency.'
        : 'No configured rate matches the forecast date and organization base currency.'}</p>}
      {rate && <p>{rate.rateOn} · 1 {rate.fromCurrency} = {rate.rate} {rate.toCurrency}
        {' · '}Rate revision {rate.revision} · {rate.sourceReference}</p>}
    </>}
    {pending && context.canRecordFixedFeeForecast && <button type="button" className={button} disabled={busy} onClick={()=>retain(pending)}>Retry original forecast conversion</button>}
    {rate && ready && context.canRecordFixedFeeForecast && <form aria-label="Retain fixed-fee forecast conversion" onSubmit={submit}>
      <fieldset disabled={busy||!!pending} className="grid gap-2 sm:grid-cols-2">
        <label>Forecast conversion decimal places<select aria-label="Forecast conversion decimal places" name="precision" className={field} defaultValue="" required>
          <option value="">Select precision</option>{[0,1,2,3,4].map(n=><option key={n}>{n}</option>)}
        </select></label>
        <label>Forecast conversion rounding<select aria-label="Forecast conversion rounding" name="rounding" className={field} defaultValue="" required>
          <option value="">Select rounding</option><option value="HALF_UP">Half up</option>
          <option value="HALF_EVEN">Half even</option><option value="DOWN">Toward zero</option>
        </select></label>
        <label className="sm:col-span-2">Forecast conversion reason<input name="reason" className={field} minLength={3} maxLength={1000} required/></label>
        <button className={button}>Retain base-currency forecast</button>
      </fieldset>
    </form>}
    {saved && <div className="break-words rounded border p-2">
      <h5>Retained base-currency forecast revision {saved.revision}</h5>
      <p>{saved.result.currency} expected revenue {saved.result.expectedRevenue} · Estimated labor cost {saved.result.estimatedLaborCost}</p>
      <p>Forecast labor margin {saved.result.laborMargin}{saved.result.marginPercent===null ? ' · Percentage unavailable' : ' · '+saved.result.marginPercent+'%'}</p>
      {saved.result.version==='fixed-fee-base-forecast/2' && <>
        <p>Approved non-labor cost through {source.through} {saved.result.currency} {saved.result.projectCosts.amount}
          {' · '}{saved.result.projectCosts.entries} approved</p>
        <p>Labor estimate plus approved non-labor cost {saved.result.currency} {saved.result.projectCosts.totalCost}</p>
        <p>Forecast margin after approved project costs {saved.result.currency} {saved.result.projectCosts.grossMargin}
          {saved.result.projectCosts.marginPercent===null ? ' · Percentage unavailable' : ' · '+saved.result.projectCosts.marginPercent+'%'}</p>
      </>}
      <p>Forecast version {source.version} · Rate {saved.rateEvidence.rate} · Rate revision {saved.rateEvidence.revision} · {saved.rateEvidence.sourceReference}</p>
      <p>{saved.precision} decimal places · {{HALF_UP:'half up',HALF_EVEN:'half even',DOWN:'toward zero'}[saved.rounding]} · {saved.reason}</p>
      {saved.revision>1 && <button type="button" className={button} disabled={busy} onClick={()=>inspect(saved.revision-1)}>Previous base-currency forecast revision</button>}
    </div>}
  </section>;
}
