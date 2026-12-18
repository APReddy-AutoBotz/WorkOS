import {useLayoutEffect, useRef, useState, type FormEvent} from 'react';
import {api, ApiClientError} from '../services/apiClient';
import {assertOrganizationProfileContext, type OrganizationProfileContext} from '../services/organizationProfileScope';
import {
  checkPreview, conversion, inspectRates, matchesRateChange, rateChange, rateReceipt,
  type RateChange, type RatePreview, type RateSelection,
} from '../services/exchangeRateReceipts';

export type RateDeparture = {generation:number; changes:string[]; saving:boolean; unverified:boolean};
type Props = {
  context:OrganizationProfileContext;
  current:()=>boolean;
  generation:number;
  onReview:(state:RateDeparture)=>void;
};
type Feedback = {message:string; error?:boolean};
type Check = {command:RateChange; next:number; receiptId?:string; refused?:boolean; differs?:boolean; retryable?:boolean};
const path = '/api/organization-setup/exchange-rates';
const input = 'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 font-normal';
const control = 'min-h-11 w-fit rounded-lg border border-slate-300 bg-white px-4 py-2 font-semibold disabled:opacity-50';
const grid = 'grid min-w-0 items-end gap-3 [&_label]:min-w-0';

export function ExchangeRatesPanel({context,current,generation,onReview}: Props) {
  const [fromCurrency,setFrom] = useState('');
  const [rateOn,setRateOn] = useState(() => new Date().toISOString().slice(0,10));
  const [selection,setSelection] = useState<RateSelection>();
  const [preview,setPreview] = useState<RatePreview>();
  const [feedback,setFeedback] = useState<Feedback>();
  const [checking,setChecking] = useState<Check>();
  const [busy,setBusy] = useState(false);
  const [formEpoch,setFormEpoch] = useState(0);
  const inFlight = useRef(false);
  // Old handlers cannot discard or submit a newer draft. Dispatched requests still belong
  // to the captured generation through completion, even when a parent rerenders.
  const render=Symbol();
  const latest=useRef(render);
  useLayoutEffect(()=>{latest.current=render;});
  const active=()=>latest.current===render && current();
  const selected = selection?.versions[0];
  const changedBase = !!selected && selected.toCurrency!==selection?.baseCurrency;
  const [changes,setChanges]=useState<string[]>([]);
  const [discarding,setDiscarding]=useState(false);
  const [outdated,setOutdated]=useState(false);
  const sourceInput=useRef<HTMLInputElement>(null);
  const cancelDiscard=useRef<HTMLButtonElement>(null);
  const discardButton=useRef<HTMLButtonElement>(null);
  const returnFocus=useRef<'currency'|'discard'|null>(null);
  const dirty=changes.length>0;
  const saving=!!checking && busy;
  const unverified=!!checking && !busy;
  // Only field labels and submission state leave this panel. Never store draft values for recovery.
  useLayoutEffect(()=>{
    onReview({generation,changes,saving,unverified});
  },[generation,changes,saving,unverified,onReview]);
  useLayoutEffect(()=>{
    if (discarding) {
      cancelDiscard.current?.focus();
      return;
    }
    // The controls are enabled again. Restore focus before a later input
    // can move it elsewhere, and consume the request only once.
    const target=returnFocus.current;
    returnFocus.current=null;
    if (target==='currency') sourceInput.current?.focus();
    if (target==='discard') discardButton.current?.focus();
  },[discarding]);

  function changed(event:FormEvent<HTMLFormElement>) {
    if (busy || checking || !active()) return;
    const form=new FormData(event.currentTarget);
    const fields=[];
    if (form.get('rate')!==(changedBase?'':selected?.rate??'')) fields.push('Exchange rate');
    if (form.get('sourceReference')!=='') fields.push('Rate source reference');
    if (form.get('reason')!=='') fields.push('Rate change reason');
    setChanges(fields);
    setDiscarding(false);
    if (!outdated) setFeedback(undefined);
  }

  function resetDraft() {
    setChanges([]);
    setDiscarding(false);
    setOutdated(false);
    setFormEpoch(epoch=>epoch+1);
  }
  function clear() {
    resetDraft();
    setSelection(undefined);
    setFeedback(undefined);
    setPreview(undefined);
    setChecking(undefined);
  }
  function resolveDiscard(discard:boolean) {
    if (!discarding || !active() || inFlight.current || checking) return;
    returnFocus.current=discard?'currency':'discard';
    if (discard) {
      if (outdated) clear();
      else {resetDraft();setFeedback(undefined);setPreview(undefined);}
    } else {
      setDiscarding(false);
    }
  }

  async function run(action:()=>Promise<void>,pending?:Check) {
    if (!active() || inFlight.current) return;
    inFlight.current=true;
    setBusy(true);
    if (pending) setChecking({...pending,retryable:false});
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
        if (status===409) {
          if (dirty) setOutdated(true);
          else setSelection(undefined);
        }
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
    resetDraft();
    setSelection(latest);
  }

  function read(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!active() || checking || dirty) return;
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
    if (!active() || !selection || checking || busy || outdated || discarding) return;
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
    if (!active() || !selected || changedBase || checking || busy || outdated || discarding) return;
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
      <fieldset disabled={busy || !!checking || dirty} className={grid+' sm:grid-cols-3'}>
        <label className="text-sm font-semibold">Source currency<input ref={sourceInput} className={input} value={fromCurrency}
          onChange={event => {if (active() && !dirty && !checking && !inFlight.current) {clear(); setFrom(event.target.value.toUpperCase());}}} required maxLength={3} pattern="[A-Z]{3}"/></label>
        <label className="text-sm font-semibold">Rate date<input className={input} type="date" value={rateOn}
          onChange={event => {if (active() && !dirty && !checking && !inFlight.current) {clear(); setRateOn(event.target.value);}}} required/></label>
        <button className={control}>Inspect rate</button>
      </fieldset>
    </form>
    {busy && <p role="status" className="mt-4 text-sm text-slate-600">{checking?'Verifying the submitted rate…':'Checking the dated rate…'}</p>}
    {feedback && <p className={'mt-4 rounded-lg p-3 text-sm '+(feedback.error?'bg-amber-50 text-amber-950':'bg-emerald-50 text-emerald-950')}
      role={feedback.error?'alert':'status'}>{feedback.message}</p>}
    {checking && !busy && <div className="mt-3 flex flex-wrap gap-2">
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
      {fromCurrency!==selection.baseCurrency && <form key={'change-'+formEpoch} onChange={changed} onSubmit={publish} aria-label="Save exchange rate">
        <fieldset disabled={busy || !!checking || discarding || outdated} className={grid+' sm:grid-cols-2'}>
          <legend className="mb-2 font-semibold">{selected?'Revise rate':'Record rate'}</legend>
          <label className="text-sm font-semibold">Rate<input className={input} name="rate" required inputMode="decimal"
            pattern="(?:0|[1-9][0-9]{0,9})(?:[.][0-9]{1,12})?" defaultValue={changedBase?'':selected?.rate}/></label>
          <label className="text-sm font-semibold">Source reference<input className={input} name="sourceReference" required maxLength={200}/></label>
          <label className="text-sm font-semibold">Reason<input className={input} name="reason" required minLength={3} maxLength={1000}/></label>
          <button className="btn-primary min-h-11">{selected ? 'Save rate revision' : 'Save rate'}</button>
        </fieldset>
      </form>}
      {dirty && !checking && <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
        {discarding ? <div role="group" aria-label="Discard exchange-rate edits?" onKeyDown={event=>{
          if (event.key==='Escape') {event.preventDefault();resolveDiscard(false);}
        }}>
          <p className="font-semibold">Discard the unsaved rate for {fromCurrency} to {selection.baseCurrency} on {rateOn}?</p>
          <p className="mt-1">Your organization profile edits will stay in place.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" ref={cancelDiscard} className={control} onClick={()=>resolveDiscard(false)}>Keep editing</button>
            <button type="button" className="min-h-11 rounded-lg bg-red-700 px-4 font-semibold text-white"
              onClick={()=>resolveDiscard(true)}>Discard rate edits</button>
          </div>
        </div> : <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="status" className="min-w-0 flex-1 basis-52">
            <strong>{outdated?'Rate needs another inspection':'Unsaved rate edits'}</strong>
            <p className="mt-1">{outdated?'Review your edits before discarding and inspecting again.':
              'Save or discard before changing the currency or date.'}</p>
          </div>
          <button type="button" ref={discardButton} className={control} disabled={busy}
            onClick={()=>{if (active() && !inFlight.current) setDiscarding(true);}}>Discard edits…</button>
        </div>}
      </div>}
      {selected && !changedBase && !checking && !outdated && <form key={'preview-'+formEpoch} onSubmit={calculate}
        onChange={()=>{setPreview(undefined);setFeedback(undefined);}} className="border-t border-border-light pt-4" aria-label="Preview base-currency amount">
        <fieldset disabled={busy || discarding} className={grid+' sm:grid-cols-2'}>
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
