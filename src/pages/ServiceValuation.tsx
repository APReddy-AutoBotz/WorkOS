import {CircleCheck,RefreshCw} from 'lucide-react';
import {useRef,useState,type FormEvent} from 'react';
import {matchesScheduledPolicy,policyCommand} from '../../shared/service-valuation-policy.mjs';
import {canRecordValue,type ValuationPolicy,type ValuationSource} from '../services/serviceValuationReceipt';
import {ApiClientError} from '../services/apiClient';
import {commercialDraftingService as api,isCommercialDraftingContextCurrent,type CommercialDraftingContext} from '../services/commercialDrafting';

const policyField = 'mt-1 block w-full min-w-0 min-h-11 rounded-lg border border-slate-300 bg-white px-3 font-normal';
const profileLabel=(profile?:string)=>profile==='approved_period'?'Approved fixed periods':profile==='accepted_unit'?'Accepted units':'Disabled';

type Props={context:CommercialDraftingContext;engagement:string};

type Schedule=Awaited<ReturnType<typeof api.servicePolicy>>;
type Change=Parameters<typeof api.setServicePolicy>[1];
type Pending={command:Change; refused?:boolean; receipt?:Awaited<ReturnType<typeof api.setServicePolicy>>};

export function ServicePolicyEditor({context,engagement}:Props) {
  const [schedule,setSchedule]=useState<Schedule|null>(null);
  const [checking,setChecking]=useState<Pending|null>(null);
  const [differs,setDiffers]=useState(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [profile,setProfile]=useState<Change['profile']|''>('');
  const [revision,setRevision]=useState(0);
  const running=useRef(false);
  const current=()=>isCommercialDraftingContextCurrent(context);

  function replace(view:Schedule|null) {
    setSchedule(view);
    setRevision(n=>n+1);
    setProfile('');
    setChecking(null);
    setDiffers(false);
  }

  async function run(work:()=>Promise<void>,failed:(error:unknown)=>void) {
    if (running.current || !current()) return;
    running.current=true;
    setBusy(true);
    setMessage('');
    try {
      await work();
    } catch (error) {
      if (!current()) return;
      if (error instanceof ApiClientError && [401,403].includes(error.status)) {
        replace(null);
        setMessage('Valuation policy access could not be verified. Check your role and scope.');
      } else failed(error);
    } finally {
      running.current=false;
      setBusy(false);
    }
  }

  async function inspect(pending:Pending|null) {
    setDiffers(false);
    const view=await api.servicePolicy(engagement,context);
    if (!current()) return;
    if (pending && (!matchesScheduledPolicy(view.latest,pending.command) ||
        (pending.receipt && (pending.receipt.id!==view.latest?.id || pending.receipt.ownerId!==view.latest?.ownerId)))) {
      setChecking(pending);
      setDiffers(true);
      setMessage('Latest policy differs from the submitted settings. Check the audit before discarding your draft.');
      return;
    }
    replace(view);
    if (pending) setMessage(pending.refused
      ? 'The server refused the change. The settings now match. Verify the author in the audit history.'
      : pending.receipt ? 'Policy saved and schedule verified.'
      : 'Latest policy matches the submitted settings. Verify the author in the audit history.');
  }

  function read(discard=false) {
    const pending=discard?null:checking;
    void run(async()=>{
      if (!pending) replace(null);
      await inspect(pending);
    },()=>setMessage(pending?'Could not check the schedule. Try checking again.':'Policy could not be loaded. Try again.'));
  }

  function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!schedule || checking || busy) return;
    const fields=new FormData(event.currentTarget);
    const parsed=policyCommand.safeParse({
      previousId:schedule.latest?.id??null,profile,effectiveFrom:fields.get('date'),
      precision:profile==='disabled'?null:Number(fields.get('precision')??NaN),reason:fields.get('reason'),
    });
    if (!parsed.success) {
      setMessage('Choose a profile, effective date and rounding precision where applicable. Include a reason.');
      return;
    }
    const command=parsed.data;
    if (schedule.latest && command.effectiveFrom<=schedule.latest.effectiveFrom) {
      setMessage('Choose an effective date after '+schedule.latest.effectiveFrom+'.');
      return;
    }
    const pending:Pending={command};
    void run(async()=>{
      const receipt=await api.setServicePolicy(engagement,command,context);
      if (!current()) return;
      pending.receipt=receipt;
      await inspect(pending);
    },error=>{
      if (!pending.receipt && error instanceof ApiClientError && [400,422].includes(error.status)) {
        setMessage('Review the profile, effective date, precision and reason.');
        return;
      }
      pending.refused=!pending.receipt && error instanceof ApiClientError && error.status===409;
      setChecking(pending);
      setMessage(pending.refused ? 'Schedule change was refused. Check the latest policy before continuing.'
        : 'Schedule change could not be verified. Check the saved schedule without submitting again.');
    });
  }

  const button='min-h-11 rounded-lg border border-slate-300 bg-white px-3 py-2 font-semibold disabled:opacity-60';
  return <section aria-label="Operational valuation policy" className="space-y-3 border-t border-border-light pt-3">
    <h4 className="text-base font-semibold">Operational valuation</h4>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={button} disabled={busy} onClick={()=>read()}>
        {checking?'Check saved schedule':'Inspect valuation policy'}
      </button>
      {checking && differs && <button type="button" className={button} disabled={busy} onClick={()=>read(true)}>Discard draft and load schedule</button>}
    </div>
    {busy && <p role="status">Checking the valuation policy…</p>}
    {message && <p role="status" className={checking?'rounded-lg bg-amber-50 p-3 text-amber-950':''}>{message}</p>}
    {schedule && <form key={revision} className="min-w-0 space-y-3" aria-label="Schedule valuation policy" onSubmit={save}>
      <div className="space-y-1 rounded-lg border border-border-light bg-white p-3">
        <p className="text-xs text-slate-600">{checking?'Last inspection':'As of'} {schedule.asOf} UTC</p>
        <p className="font-semibold">{checking?'Previously inspected policy':'Current policy'}: {schedule.effective?profileLabel(schedule.effective.profile):'None'}</p>
        {schedule.effective && <p>Effective from {schedule.effective.effectiveFrom}</p>}
        {schedule.effective?.precision!=null && <p>Round half up to {schedule.effective.precision} decimal places</p>}
        {schedule.latest && schedule.latest.id!==schedule.effective?.id && <div className="border-t border-border-light pt-2">
          <p className="font-semibold">{checking?'Previously scheduled policy':'Latest scheduled policy'}: {schedule.latest.effectiveFrom} · {profileLabel(schedule.latest.profile)}</p>
          {schedule.latest.precision!=null && <p>Round half up to {schedule.latest.precision} decimal places</p>}
        </div>}
      </div>
      <fieldset disabled={busy || !!checking} className="grid min-w-0 gap-3 [&_label]:min-w-0 [&_label]:font-medium">
        <label>Operational valuation profile<select required className={policyField} value={profile} onChange={e=>setProfile(e.target.value as typeof profile)}>
          <option value="">Choose a profile</option><option value="disabled">Disabled</option>
          <option value="accepted_unit">Accepted units at contract price</option>
          <option value="approved_period">Approved fixed periods at contract price</option>
        </select></label>
        <label>Policy effective date<input className={policyField} type="date" name="date" min={schedule.asOf} required/></label>
        {schedule.latest && <p className="text-xs text-slate-600">Choose a date after {schedule.latest.effectiveFrom}.</p>}
        {profile && profile!=='disabled' && <label>Round half up to decimal places<select className={policyField} name="precision" defaultValue="2">
          {[0,1,2,3,4].map(n=><option key={n}>{n}</option>)}
        </select></label>}
        <label>Policy decision reason<input className={policyField} name="reason" minLength={3} maxLength={1000} required/></label>
        <button className="btn-primary min-h-11 justify-self-start">Schedule policy</button>
      </fieldset>
    </form>}
  </section>;
}

type ValueCheck={policy:ValuationPolicy; receiptId?:string; refused?:boolean};

export function ServiceValueReceipt({context,source}:{context:CommercialDraftingContext;source:ValuationSource}) {
  const [state,setState]=useState<Awaited<ReturnType<typeof api.inspectServiceValue>>|null>(null);
  const [checking,setChecking]=useState<ValueCheck|null>(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const running=useRef(false);
  const unit='evidenceId' in source;
  const current=()=>isCommercialDraftingContextCurrent(context);

  async function run(save:boolean) {
    if (running.current || !current() || (save && (!state?.policy || state.valuation || checking))) return;
    const pending:ValueCheck|null=save && state?.policy?{policy:state.policy}:checking;
    running.current=true;
    setState(null);
    setBusy(true);
    setMessage('');
    try {
      if (save && pending) {
        const result=await api.recordServiceValue(source,pending.policy,context);
        if (!current()) return;
        pending.receiptId=result.id;
      }
      const view=await api.inspectServiceValue(source,context);
      if (!current()) return;
      if (pending) {
        if (view.valuation) {
          if (view.policy?.id!==pending.policy.id || view.policy.precision!==pending.policy.precision ||
              view.policy.effectiveFrom!==pending.policy.effectiveFrom || view.policy.ownerId!==pending.policy.ownerId ||
              (pending.receiptId && view.valuation.id!==pending.receiptId)) {
            setChecking(pending);
            setMessage('The retained value differs from the submitted record. Check the audit history.');
            return;
          }
          setMessage(pending.refused?'The request was refused. Showing the existing record.':
            pending.receiptId?'Retained value verified.':'A matching value is on file. Verify the author in the audit history.');
        } else if (pending.receiptId) {
          setChecking(pending);
          setMessage('The recorded receipt could not be found. Check again or review the audit history.');
          return;
        } else setMessage('No value was found. Review the policy and financial period before recording.');
      }
      setChecking(null);
      setState(view);
    } catch (error) {
      if (!current()) return;
      if (error instanceof ApiClientError && [401,403].includes(error.status)) {
        setChecking(null);
        setMessage('Valuation access could not be verified. Check your role and scope.');
      } else if (pending) {
        if (save && !pending.receiptId && error instanceof ApiClientError && error.status===409) pending.refused=true;
        setChecking(pending);
        setMessage(pending.refused?'The request was refused. Check the current record before continuing.':
          'Value could not be verified. Check the record without submitting again.');
      } else setMessage('Could not verify this valuation. Check the review, terms and policy.');
    } finally {
      running.current=false;
      setBusy(false);
    }
  }

  const value=state?.valuation;
  const policy=state?.policy;
  return <div className="my-2 min-w-0 space-y-3 rounded-xl border border-border-light bg-white p-3 text-left">
    <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-heading hover:bg-slate-50 disabled:opacity-60"
      disabled={busy} onClick={()=>void run(false)}>
      <RefreshCw aria-hidden="true" size={15} className={busy?'motion-safe:animate-spin':''}/>
      {checking?'Check retained value':unit?'Inspect operational valuation':'Inspect period valuation'}
    </button>
    {busy && <p role="status" className="text-sm text-slate-600">Verifying operational value…</p>}
    {value && <dl className="rounded-lg bg-slate-50 px-3 py-2 tabular-nums [overflow-wrap:anywhere]">
      <dt className="text-xs font-semibold text-primary-strong">Operational management value</dt>
      <dd className="mt-1 text-xl font-semibold tracking-tight text-heading">{value.currency} {value.amount}</dd>
      <dt className="sr-only">Source</dt>
      <dd className="mt-1 text-sm text-slate-700">{'quantity' in value
        ? value.quantity+' units at '+value.unitPrice
        : 'Approved charge · '+value.currency+' '+value.sourceAmount}</dd>
    </dl>}
    {policy && canRecordValue(source,policy) ? <>
      <p className="text-sm text-slate-600">Policy effective {policy.effectiveFrom}<br/>
        Round half up to {policy.precision} {policy.precision===1?'decimal place':'decimal places'}</p>
      {!value && <button type="button" className="btn-primary min-h-11" disabled={busy} onClick={()=>void run(true)}>
        {unit?'Record operational value':'Record period value'}
      </button>}
    </> : state && <p>{unit?'No accepted-unit policy was effective on the service date.':'No approved-period policy was effective on the period end date.'}</p>}
    {message && <p role="status" className={'flex items-start gap-2 rounded-lg p-2 text-sm '+(value?'bg-emerald-50 text-emerald-900':'bg-amber-50 text-amber-950')}>
      {value && <CircleCheck size={16} aria-hidden="true" className="mt-0.5 shrink-0"/>}{message}
    </p>}
  </div>;
}
