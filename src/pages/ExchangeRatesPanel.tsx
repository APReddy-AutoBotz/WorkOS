import {useRef, useState, type FormEvent} from 'react';
import {api, ApiClientError} from '../services/apiClient';
import {assertOrganizationProfileContext, type OrganizationProfileContext} from '../services/organizationProfileScope';

type RateVersion = {id:string; fromCurrency:string; toCurrency:string; rateOn:string; revision:number;
  rate:string; sourceReference:string; reason:string};
type Selection = {baseCurrency:string; versions:RateVersion[]};
type Preview = {convertedAmount:string; rate:RateVersion};
type Feedback = {message:string; error?:boolean};

const path = '/api/organization-setup/exchange-rates';
const input = 'mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2';
const control = 'w-fit rounded-lg border border-slate-300 px-4 py-2 font-semibold disabled:opacity-50';
const feedbackMessage = (error:unknown) => error instanceof ApiClientError && [400,403,409].includes(error.status)
  ? error.message : 'The request could not be confirmed. Try again with the same inputs.';

export function ExchangeRatesPanel({context,current}: {context:OrganizationProfileContext; current:() => boolean}) {
  const [fromCurrency,setFrom] = useState('');
  const [rateOn,setRateOn] = useState(() => new Date().toISOString().slice(0,10));
  const [selection,setSelection] = useState<Selection>();
  const [preview,setPreview] = useState<Preview>();
  const [feedback,setFeedback] = useState<Feedback>();
  const [busy,setBusy] = useState(false);
  const inFlight = useRef(false);
  const retry = useRef<{key:string; requestId:string}>();
  const selected = selection?.versions[0];

  const clear = () => {setSelection(undefined); setFeedback(undefined); setPreview(undefined);};
  const run = async (action:() => Promise<void>) => {
    if (!current() || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFeedback(undefined);
    setPreview(undefined);
    try { await action(); }
    catch (error) {
      if (current()) {
        if (error instanceof ApiClientError && [403,409].includes(error.status)) setSelection(undefined);
        setFeedback({message:feedbackMessage(error),error:true});
      }
    } finally {
      inFlight.current = false;
      if (current()) setBusy(false);
    }
  };

  const inspect = (event:FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(async () => {
      const query = new URLSearchParams({fromCurrency,rateOn});
      const data = await api.requestWithContext<Selection>('GET',path+'?'+query,undefined,assertOrganizationProfileContext(context));
      if (current()) setSelection(data);
    });
  };

  const publish = (event:FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = {fromCurrency,rateOn,expectedId:selected?.id ?? null,rate:form.get('rate'),
      sourceReference:form.get('sourceReference'),reason:form.get('reason')};
    void run(async () => {
      const key = JSON.stringify(body);
      if (retry.current?.key!==key) retry.current = {key,requestId:crypto.randomUUID()};
      const {rate} = await api.requestWithContext<{rate:RateVersion}>('PUT',path,
        {...body,requestId:retry.current.requestId},assertOrganizationProfileContext(context));
      if (current()) {
        retry.current = undefined;
        setSelection(previous => ({baseCurrency:rate.toCurrency,
          versions:[rate,...(previous?.versions.filter(row => row.id!==rate.id) ?? [])].slice(0,50)}));
        setFeedback({message:'Exchange-rate revision '+rate.revision+' saved.'});
      }
    });
  };

  const calculate = (event:FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selected) return;
    const form = new FormData(event.currentTarget);
    void run(async () => {
      const data = await api.requestWithContext<Preview>('POST',path+'/preview',{
        fromCurrency,rateOn,expectedId:selected.id,amount:form.get('amount'),precision:Number(form.get('precision')),rounding:form.get('rounding'),
      },assertOrganizationProfileContext(context));
      if (current()) setPreview(data);
    });
  };

  return <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6" aria-labelledby="exchange-rates-title">
    <h2 id="exchange-rates-title" className="text-lg font-bold">Exchange rates</h2>
    <p className="mt-1 text-sm text-slate-600">Rates apply to the selected legal entity and exact date. Enter units of organization base currency per one unit of source currency.</p>
    <form onSubmit={inspect} aria-label="Inspect exchange rate" className="mt-4">
      <fieldset disabled={busy} className="grid items-end gap-3 sm:grid-cols-3">
        <label className="text-sm font-semibold">Source currency<input className={input} value={fromCurrency}
          onChange={event => {clear(); setFrom(event.target.value.toUpperCase());}} required maxLength={3} pattern="[A-Z]{3}"/></label>
        <label className="text-sm font-semibold">Rate date<input className={input} type="date" value={rateOn}
          onChange={event => {clear(); setRateOn(event.target.value);}} required/></label>
        <button className={control}>Inspect rate</button>
      </fieldset>
    </form>
    {feedback && <p className="mt-4" role={feedback.error?'alert':'status'}>{feedback.message}</p>}
    {selection && <div className="mt-4 space-y-4">
      <p>Organization base currency on {rateOn} is <strong>{selection.baseCurrency}</strong>.</p>
      {selection.versions.length > 0 && <details>
        <summary className="cursor-pointer font-semibold">Rate history</summary>
        <ol className="mt-2 space-y-2">{selection.versions.map(row => <li key={row.id} className="break-words rounded border p-2 text-sm">
          <strong>Revision {row.revision}</strong> · 1 {row.fromCurrency} = {row.rate} {row.toCurrency}
          <div>{row.sourceReference} · {row.reason}</div>
        </li>)}</ol>
      </details>}
      {fromCurrency!==selection.baseCurrency && <form key={selected?.id ?? rateOn} onSubmit={publish} aria-label="Save exchange rate">
        <fieldset disabled={busy} className="grid items-end gap-3 sm:grid-cols-2">
          <label className="text-sm font-semibold">Rate<input className={input} name="rate" required inputMode="decimal"
            pattern="(?:0|[1-9][0-9]{0,9})(?:[.][0-9]{1,12})?" defaultValue={selected?.rate}/></label>
          <label className="text-sm font-semibold">Source reference<input className={input} name="sourceReference" required maxLength={200}/></label>
          <label className="text-sm font-semibold">Reason<input className={input} name="reason" required minLength={3} maxLength={1000}/></label>
          <button className={control}>{selected ? 'Save rate revision' : 'Save rate'}</button>
        </fieldset>
      </form>}
      {selected?.toCurrency===selection.baseCurrency && <form onSubmit={calculate} aria-label="Preview base-currency amount">
        <fieldset disabled={busy} className="grid items-end gap-3 sm:grid-cols-2">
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
        {preview && <p className="mt-3" role="status">
          <strong>{preview.convertedAmount} {preview.rate.toCurrency}</strong> using rate {preview.rate.rate}, revision {preview.rate.revision}.
        </p>}
      </form>}
    </div>}
  </section>;
}
