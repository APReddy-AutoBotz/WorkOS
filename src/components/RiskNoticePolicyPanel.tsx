import {useRef, useState, type FormEvent, type ReactNode} from 'react';
import {matchesRiskPolicy, riskPolicyCommand} from '../../shared/risk-notice-policy.mjs';
import {ApiClientError} from '../services/apiClient';
import {
  isCommercialDraftingContextCurrent, type CommercialDraftingContext,
  type RiskNoticeCommand, type RiskNoticePolicy,
} from '../services/commercialDrafting';
import {RiskNoticePolicyFields} from './RiskNoticePolicyFields';

type Props<T> = {
  key?: string;
  context: CommercialDraftingContext;
  today: string;
  label: string;
  deliveriesLabel: string;
  policyRequest: (command?: RiskNoticeCommand) => Promise<{latest: RiskNoticePolicy | null}>;
  deliveryRequest: () => Promise<T>;
  children: (delivery: T) => ReactNode;
};

export function RiskNoticePolicyPanel<T>({context, today, label, deliveriesLabel, policyRequest, deliveryRequest, children}: Props<T>) {
  const [policy, setPolicy] = useState<RiskNoticePolicy | null>();
  const [delivery, setDelivery] = useState<T | null>(null);
  const [pending, setPending] = useState<RiskNoticeCommand | null>(null);
  const [differs, setDiffers] = useState(false);
  const [refused, setRefused] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  async function run(work: () => Promise<void>, failed: (error: unknown) => void) {
    if (inFlight.current || !isCommercialDraftingContextCurrent(context)) return;
    inFlight.current = true;
    setBusy(true);
    setMessage('');
    try {
      await work();
    } catch (error) {
      if (!isCommercialDraftingContextCurrent(context)) return;
      if (error instanceof ApiClientError && [401,403].includes(error.status)) {
        setPolicy(undefined);
        setPending(null);
        setDelivery(null);
        setDiffers(false);
        setMessage('Notice access could not be verified. Check your account and scope before reviewing again.');
      } else failed(error);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function read(discard = false) {
    const checking = pending && !discard;
    void run(async () => {
      if (!checking) {
        setPolicy(undefined);
        setPending(null);
      }
      setDiffers(false);
      const {latest} = await policyRequest();
      if (!isCommercialDraftingContextCurrent(context)) return;
      if (checking && !matchesRiskPolicy(latest, pending)) {
        setDiffers(true);
        setMessage('The current policy differs from the submission. Check the audit history before starting another change.');
        return;
      }
      setPolicy(latest);
      setPending(null);
      if (checking) setMessage(refused
        ? 'The server refused this request. The current settings match the submitted version. Check the audit history for the author.'
        : 'The latest settings match the submitted version. Check the audit history for the author.');
    }, () => setMessage(checking ? 'Could not check the latest policy. Try the check again.' : 'Could not load the notice policy. Try again.'));
  }

  function inspectDelivery() {
    void run(async () => {
      setDelivery(null);
      setMessage('Checking in-app delivery…');
      const result = await deliveryRequest();
      if (isCommercialDraftingContextCurrent(context)) {
        setDelivery(result);
        setMessage('');
      }
    }, () => setMessage('Could not load notice delivery status. Try again.'));
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (policy === undefined || pending || busy) return;
    const fields = new FormData(event.currentTarget);
    const text = (name: string) => String(fields.get(name) ?? '').trim();
    const parsed = riskPolicyCommand.safeParse({
      expectedVersion: policy?.version ?? 0, effectiveFrom: text('date'), locale: text('locale'),
      title: text('title'), body: text('body'), reason: text('reason'),
      manager: {userId: text('manager'), role: text('managerRole')},
      finance: {userId: text('finance'), role: text('financeRole')},
    });
    if (!parsed.success) {
      setMessage('Check both recipient IDs and roles, the date, locale, template and reason.');
      return;
    }
    const command = parsed.data;
    void run(async () => {
      const {latest} = await policyRequest(command);
      if (!isCommercialDraftingContextCurrent(context)) return;
      setPolicy(latest);
      setMessage('Notice policy saved.');
    }, error => {
      if (error instanceof ApiClientError && [400,422].includes(error.status)) {
        setMessage('The policy was refused. Check recipient access, the effective date and template.');
        return;
      }
      setPending(command);
      const conflict = error instanceof ApiClientError && error.status === 409;
      setRefused(conflict);
      setMessage(conflict
        ? 'The policy change was refused. Check the latest version before making another change.'
        : 'The save could not be verified. Check the latest policy without submitting again.');
    });
  }

  return (
    <section aria-label={label} className="@container my-4 min-w-0 space-y-3 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap gap-2 [&>button]:min-h-11 [&>button]:rounded-lg [&>button]:border [&>button]:border-slate-300 [&>button]:bg-white [&>button]:px-3 [&>button]:py-2 [&>button]:text-sm [&>button]:font-semibold [&>button]:text-heading [&>button:disabled]:opacity-60">
        {pending ? <>
          <button type="button" disabled={busy} onClick={() => read()}>Check latest notice policy</button>
          {differs && <button type="button" disabled={busy} onClick={() => read(true)}>Discard draft and reload</button>}
        </> : <button type="button" disabled={busy} onClick={() => read()}>Review {label.toLowerCase()}</button>}
        <button type="button" disabled={busy || !!pending} onClick={inspectDelivery}>{deliveriesLabel}</button>
      </div>
      {message && <p role="status" className={pending
        ? 'rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950'
        : 'rounded-lg bg-bg-secondary p-3 text-sm text-heading'}>{message}</p>}
      {delivery && children(delivery)}
      {policy !== undefined && <form key={policy?.id ?? 'new'} onSubmit={save} className="rounded-xl border border-border-light bg-white p-4">
        <fieldset disabled={busy || !!pending} className="min-w-0 space-y-3">
          <legend className="pb-2 text-base font-semibold text-heading">{policy ? 'Notice policy version '+policy.version+' · Effective '+policy.effectiveFrom : 'Configure '+label.toLowerCase()}</legend>
          <RiskNoticePolicyFields policy={policy} today={today}/>
          <button type="submit" className="btn-primary min-h-11">Save notice policy</button>
        </fieldset>
      </form>}
    </section>
  );
}
