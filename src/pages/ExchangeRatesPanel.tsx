import {useRef, useState, type FormEvent} from 'react';
import {api, ApiClientError} from '../services/apiClient';
import {assertOrganizationProfileContext, type OrganizationProfileContext} from '../services/organizationProfileScope';
import {
  checkPreview, conversion, inspectRates, matchesRateChange, rateChange, rateReceipt,
  type RateChange, type RatePreview, type RateSelection,
} from '../services/exchangeRateReceipts';

type Feedback = {message:string; error?:boolean};
type Check = {command:RateChange; next:number; receiptId?:string; refused?:boolean; differs?:boolean; retryable?:boolean};
const path = '/api/organization-setup/exchange-rates';
const input = 'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 font-normal';
const control = 'min-h-11 w-fit rounded-lg border border-slate-300 bg-white px-4 py-2 font-semibold disabled:opacity-50';
const grid = 'grid min-w-0 items-end gap-3 [&_label]:min-w-0';

export function ExchangeRatesPanel({context,current}: {context:OrganizationProfileContext; current:() => boolean}) {
  const [fromCurrency,setFrom] = useState('');
  const [rateOn,setRateOn] = useState(() => new Date().toISOString().slice(0,10));
  const [selection,setSelection] = useState<RateSelection>();
  const [preview,setPreview] = useState<RatePreview>();
  const [feedback,setFeedback] = useState<Feedback>();
  const [checking,setChecking] = useState<Check>();
  const [busy,setBusy] = useState(false);
  const [formEpoch,setFormEpoch] = useState(0);
  const inFlight = useRef(false);
  const selected = selection?.versions[0];
  const changedBase = !!selected && selected.toCurrency!==selection?.baseCurrency;
  const clear = () => {setSelection(undefined); setFeedback(undefined); setPreview(undefined);setChecking(undefined);};

  async function run(action:()=>Promise<void>,pending?:Check) {
    if (!current() || inFlight.current) return;
    inFlight.current=true;
    setBusy(true);
    setFeedback(undefined);
    setPreview(undefined);
    try {await action();}
    catch (error) {
      if (!current()) return;
      const status=error instanceof ApiClientError?error.status:0;
      if (status===401 || status===403) {
        clear();
        setFeedback({message:'Rate access could not be verified. Check your role and legal entity.',error:true});
      } else if (pending) {
        pending.refused ||= status===409 && !pending.receiptId;
        setChecking({...pending,retryable:false});
        setFeedback({message:pending.refused?'The rate change was refused. Check the latest revision.':
          'Rate change could not be verified. Check the saved revision without submitting again.',error:true});
      } else {
        if (status===409) setSelection(undefined);
        setFeedback({message:status===409?'The rate or base currency is unavailable or has changed. Inspect the date again.':
          'Could not verify the rate or conversion. Check your inputs and inspect the rate again.',error:true});
      }
    } finally {
      inFlight.current=false;
      if (current()) setBusy(false);
    }
  }

  async function inspect(pending?:Check) {
    const query=new URLSearchParams({fromCurrency,rateOn,view:'inspection'});
    const value=await api.requestWithContext<unknown>('GET',path+'?'+query,undefined,assertOrganizationProfileContext(context));
    if (!current()) return;
    const latest=inspectRates(value,context.scope,fromCurrency,rateOn);
    if (pending) {
      const {command,next,receiptId,refused}=pending;
      const rate=latest.versions[0];
      if (latest.baseCurrency!==command.expectedBaseCurrency || !matchesRateChange(rate,command,next) ||
          (receiptId && rate?.id!==receiptId)) {
        const retryable=!receiptId && !refused && latest.baseCurrency===command.expectedBaseCurrency &&
          (rate?.id??null)===command.expectedId;
        setChecking({...pending,differs:true,retryable});
        setFeedback({message:retryable?'No new revision was found. You can retry the original request.':
          'The latest rate or base currency differs. Check the audit history before discarding your submission.',error:true});
        return;
      }
      setFeedback({message:refused?'The change was refused. A matching rate is on file. Verify the author in the audit history.':
        receiptId?'Exchange-rate revision '+next+' saved.':'A matching rate is on file. Verify the author in the audit history.'});
    }
    setChecking(undefined);
    setFormEpoch(epoch=>epoch+1);
    setSelection(latest);
  }

  function read(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (checking) return;
    void run(async()=>{setSelection(undefined);await inspect();});
  }

  function submit(pending:Check) {
    void run(async()=>{
      const response=await api.requestWithContext<unknown>('PUT',path,pending.command,assertOrganizationProfileContext(context));
      if (!current()) return;
      pending.receiptId=rateReceipt(response,pending.command,pending.next).id;
      await inspect(pending);
    },pending);
  }

  function publish(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selection || checking || busy) return;
    const form=new FormData(event.currentTarget);
    const parsed=rateChange.safeParse({
      fromCurrency,rateOn,expectedBaseCurrency:selection.baseCurrency,expectedId:selected?.id??null,
      requestId:crypto.randomUUID(),rate:form.get('rate'),sourceReference:form.get('sourceReference'),reason:form.get('reason'),
    });
    if (!parsed.success) {
      setFeedback({message:'Enter a positive rate, a source reference and a reason of at least three characters.',error:true});
      return;
    }
    submit({command:parsed.data,next:(selected?.revision??0)+1});
  }

  function calculate(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || changedBase || checking || busy) return;
    const form=new FormData(event.currentTarget);
    const parsed=conversion.safeParse({fromCurrency,rateOn,expectedId:selected.id,
      amount:form.get('amount'),precision:Number(form.get('precision')||NaN),rounding:form.get('rounding')});
    setPreview(undefined);
    if (!parsed.success) {
      setFeedback({message:'Enter an amount, decimal precision and rounding rule.',error:true});
      return;
    }
    void run(async()=>{
      const data=await api.requestWithContext<unknown>('POST',path+'/preview',parsed.data,assertOrganizationProfileContext(context));
      if (current()) setPreview(checkPreview(data,parsed.data,selected));
    });
  }

  return <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6" aria-labelledby="exchange-rates-title">
    <h2 id="exchange-rates-title" className="text-lg font-bold">Exchange rates</h2>
    <p className="mt-1 text-sm text-slate-600">Rates apply to the selected legal entity and exact date. Enter units of organization base currency per one unit of source currency.</p>
    <form onSubmit={read} aria-label="Inspect exchange rate" className="mt-4">
      <fieldset disabled={busy || !!checking} className={grid+' sm:grid-cols-3'}>
        <label className="text-sm font-semibold">Source currency<input className={input} value={fromCurrency}
          onChange={event => {clear(); setFrom(event.target.value.toUpperCase());}} required maxLength={3} pattern="[A-Z]{3}"/></label>
        <label className="text-sm font-semibold">Rate date<input className={input} type="date" value={rateOn}
          onChange={event => {clear(); setRateOn(event.target.value);}} required/></label>
        <button className={control}>Inspect rate</button>
      </fieldset>
    </form>
    {busy && <p role="status" className="mt-4 text-sm text-slate-600">Checking the dated rate…</p>}
    {feedback && <p className={'mt-4 rounded-lg p-3 text-sm '+(feedback.error?'bg-amber-50 text-amber-950':'bg-emerald-50 text-emerald-950')}
      role={feedback.error?'alert':'status'}>{feedback.message}</p>}
    {checking && <div className="mt-3 flex flex-wrap gap-2">
      <button type="button" className={control} disabled={busy}
        onClick={()=>void run(()=>inspect(checking),{...checking})}>Check saved rate</button>
      {checking.retryable && <button type="button" className={control} disabled={busy}
        onClick={()=>submit({command:checking.command,next:checking.next})}>Retry original request</button>}
      {checking.differs && <button type="button" className={control} disabled={busy}
        onClick={()=>void run(()=>inspect(),{...checking})}>Discard and inspect latest rate</button>}
    </div>}
    {selection && <div className="mt-4 space-y-4">
      <div className="rounded-xl border border-border-light bg-slate-50 p-4 [overflow-wrap:anywhere]">
        <p className="text-sm text-slate-600">{checking?'Last inspection':'Rate date'} · {rateOn} · {fromCurrency} to {selection.baseCurrency}</p>
        {selected && !changedBase ? <>
          <p className="mt-1 text-lg font-semibold tabular-nums text-heading">1 {fromCurrency} = {selected.rate} {selection.baseCurrency}</p>
          <p className="mt-1 text-sm">Revision {selected.revision} · {selected.sourceReference}</p>
        </> : <p className="mt-1 font-medium">{fromCurrency===selection.baseCurrency?'The source is the base currency. No rate is required.':
          changedBase?'The previous rate uses a different base currency. Enter a new rate for this pair.':'No rate has been recorded for this date.'}</p>}
      </div>
      {selection.versions.length > 0 && <details>
        <summary className="cursor-pointer font-semibold">Rate history</summary>
        <ol className="mt-2 space-y-2">{selection.versions.map(row => <li key={row.id} className="rounded-lg border border-border-light p-3 text-sm [overflow-wrap:anywhere]">
          <strong>Revision {row.revision}</strong> · 1 {row.fromCurrency} = {row.rate} {row.toCurrency}
          <div className="mt-1 text-slate-600">{row.sourceReference} · {row.reason}</div>
        </li>)}</ol>
      </details>}
      {fromCurrency!==selection.baseCurrency && <form key={'change-'+formEpoch} onSubmit={publish} aria-label="Save exchange rate">
        <fieldset disabled={busy || !!checking} className={grid+' sm:grid-cols-2'}>
          <legend className="mb-2 font-semibold">{selected?'Revise rate':'Record rate'}</legend>
          <label className="text-sm font-semibold">Rate<input className={input} name="rate" required inputMode="decimal"
            pattern="(?:0|[1-9][0-9]{0,9})(?:[.][0-9]{1,12})?" defaultValue={changedBase?'':selected?.rate}/></label>
          <label className="text-sm font-semibold">Source reference<input className={input} name="sourceReference" required maxLength={200}/></label>
          <label className="text-sm font-semibold">Reason<input className={input} name="reason" required minLength={3} maxLength={1000}/></label>
          <button className="btn-primary min-h-11">{selected ? 'Save rate revision' : 'Save rate'}</button>
        </fieldset>
      </form>}
      {selected && !changedBase && !checking && <form key={'preview-'+formEpoch} onSubmit={calculate}
        onChange={()=>{setPreview(undefined);setFeedback(undefined);}} className="border-t border-border-light pt-4" aria-label="Preview base-currency amount">
        <fieldset disabled={busy} className={grid+' sm:grid-cols-2'}>
          <legend className="mb-2 font-semibold">Preview conversion</legend>
          <label className="text-sm font-semibold">Amount in {fromCurrency}<input className={input} name="amount"
            required inputMode="decimal" pattern="-?(?:0|[1-9][0-9]{0,15})(?:[.][0-9]{1,4})?"/></label>
          <label className="text-sm font-semibold">Decimal places<select className={input} name="precision" defaultValue="" required>
            <option value="">Select precision</option>{[0,1,2,3,4].map(value => <option key={value}>{value}</option>)}
          </select></label>
          <label className="text-sm font-semibold">Rounding<select className={input} name="rounding" defaultValue="" required>
            <option value="">Select rounding</option><option value="HALF_UP">Half up</option>
            <option value="HALF_EVEN">Half even</option><option value="DOWN">Toward zero</option>
          </select></label>
          <button className={control}>Preview conversion</button>
        </fieldset>
        {preview && <p className="mt-3 rounded-lg bg-slate-50 p-3 tabular-nums [overflow-wrap:anywhere]" role="status">
          <strong>{preview.convertedAmount} {preview.rate.toCurrency}</strong> using rate {preview.rate.rate}, revision {preview.rate.revision}.
        </p>}
      </form>}
    </div>}
  </section>;
}
