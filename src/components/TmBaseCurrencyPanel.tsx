import {useState,type FormEvent} from 'react';
import {ApiClientError} from '../services/apiClient';
import {governedTmValuations,type TmValuation,type TmBaseValuationCommand} from '../services/governedTmValuations';
import type {RateContext} from '../services/rateCandidates';

type Inspection=Awaited<ReturnType<typeof governedTmValuations.baseCurrency>>;
type Props={
  key?:string;
  valuation:TmValuation;
  disabled:boolean;
  canCreate:boolean;
  run:(work:(c:RateContext)=>Promise<void>)=>Promise<void>;
};
const messages:Record<string,string>={
  TM_BASE_CHANGED:'The rate or valuation changed. Inspect base currency again.',
  TM_FINANCIAL_PERIOD_CLOSED:'The financial period blocks new base-currency valuations.',
  TM_KEY:'The original request differs. Inspect base currency again.',
};
const button='rounded border px-3 py-1.5 disabled:opacity-50';

export function TmBaseCurrencyPanel({valuation,disabled,canCreate,run}:Props) {
  const [data,setData]=useState<Inspection>();
  const [pending,setPending]=useState<TmBaseValuationCommand>();
  const [feedback,setFeedback]=useState<{message:string;error?:boolean}>();
  const rate=data?.offer?.rate;
  const inspect=()=>void run(async c=>{
    setFeedback(undefined);
    setData(await governedTmValuations.baseCurrency(valuation,c));
    setPending(undefined);
  });
  const more=()=>void run(async c=>{
    if(!data?.nextBefore) return;
    const next=await governedTmValuations.baseCurrency(valuation,c,data.nextBefore);
    setData({...data,versions:[...data.versions,...next.versions],nextBefore:next.nextBefore});
  });
  const retain=(command:TmBaseValuationCommand)=>void run(async c=>{
    setPending(command);
    setFeedback(undefined);
    try {
      const {row,replayed}=await governedTmValuations.retainBaseCurrency(valuation,command,c);
      setPending(undefined);
      setData(prior=> prior && {...prior,
        versions:[row,...prior.versions.filter(item=>item.id!==row.id)].sort((a,b)=>b.revision-a.revision)});
      setFeedback({message:replayed ? 'Confirmed original base-currency revision '+row.revision+'.' : 'Retained base-currency revision '+row.revision+'.'});
    } catch(error) {
      const message=error instanceof ApiClientError && error.code && messages[error.code];
      if(message){
        setPending(undefined);
        setData(undefined);
        setFeedback({message,error:true});
      } else {
        setFeedback({message:'The save could not be confirmed. Retry the original request or inspect its retained history.',error:true});
      }
    }
  });
  const submit=(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    if(!rate || pending || !canCreate) return;
    const fields=new FormData(event.currentTarget);
    retain({requestId:crypto.randomUUID(),rateId:rate.id,previousId:data?.versions[0]?.id ?? null,
      precision:Number(fields.get('precision')),rounding:fields.get('rounding') as TmBaseValuationCommand['rounding'],
      reason:String(fields.get('reason')).trim()});
  };

  return <section aria-label="Organization base currency" className="my-3 space-y-3 rounded border p-3">
    <h4>Organization base currency</h4>
    <button type="button" className={button} onClick={inspect} disabled={disabled}>Inspect base currency</button>
    {feedback && <p role={feedback.error?'alert':'status'}>{feedback.message}</p>}
    {pending && canCreate && <button type="button" onClick={()=>retain(pending)} disabled={disabled} className={button}>Retry original save</button>}
    {data && !data.offer && <p>The organization has no base currency configured for this work date.</p>}
    {data?.offer && !rate && <p>{data.offer.baseCurrency===valuation.result.currency
      ? 'The original valuation is already in the organization base currency.'
      : 'No configured rate matches the work date and organization base currency.'}</p>}
    {rate && <p>Rate for {rate.rateOn} · 1 {rate.fromCurrency} = {rate.rate} {rate.toCurrency}
      {' · '}revision {rate.revision} · {rate.sourceReference}</p>}
    {rate && canCreate && <form aria-label="Retain base-currency valuation" onSubmit={submit}>
      <fieldset disabled={disabled||!!pending} className="grid gap-2 sm:grid-cols-2">
        <label>Base-currency decimal places
          <select aria-label="Base-currency decimal places" name="precision" className="block w-full rounded border p-2" defaultValue="" required>
            <option value="">Select precision</option>{[0,1,2,3,4].map(value=><option key={value}>{value}</option>)}
          </select>
        </label>
        <label>Base-currency rounding
          <select aria-label="Base-currency rounding" name="rounding" className="block w-full rounded border p-2" defaultValue="" required>
            <option value="">Select rounding</option><option value="HALF_UP">Half up</option>
            <option value="HALF_EVEN">Half even</option><option value="DOWN">Toward zero</option>
          </select>
        </label>
        <label className="sm:col-span-2">Reason for retaining this conversion
          <input name="reason" className="block w-full rounded border p-2" minLength={3} maxLength={1000} required/>
        </label>
        <button className={button}>Retain base-currency valuation</button>
      </fieldset>
    </form>}
    {!!data?.versions.length && <ol aria-label="Retained base-currency revisions" className="space-y-2">
      {data.versions.map(row=><li key={row.id} className="break-words rounded border p-2">
        <strong>Revision {row.revision} in {row.result.currency}</strong>
        <p>Billable {row.result.billable} · Cost {row.result.cost} · Margin {row.result.margin}</p>
        <p>{row.rateEvidence.rateOn} · Rate {row.rateEvidence.rate} · Rate revision {row.rateEvidence.revision}
          {' · '}{row.rateEvidence.sourceReference} · {row.precision} decimal places
          {' · '}{{HALF_UP:'half up',HALF_EVEN:'half even',DOWN:'toward zero'}[row.rounding]}</p>
        <p>{row.reason} · {row.activeRole} · <time dateTime={row.createdAt}>{row.createdAt}</time></p>
      </li>)}
    </ol>}
    {data?.nextBefore && <button type="button" onClick={more} disabled={disabled} className={button}>Load older base-currency revisions</button>}
  </section>;
}
