import {useEffect, useRef, useState, type FormEvent, type ReactNode} from 'react';
import {isCommercialDraftingContextCurrent, type CommercialDraftingContext, type Milestone} from '../services/commercialDrafting';
import {readMilestoneEarned, saveMilestoneEarned, type MilestoneEarnedCommand, type MilestoneEarnedSnapshot} from '../services/milestoneEarned';
import {ApiClientError} from '../services/apiClient';

const input = 'mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2 text-sm';
const button = 'rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-50';
const modes = {disabled: 'Disabled', native: 'Contract currency', base: 'Base currency'} as const;
const evidenceNames = {internal: 'Internal acceptance evidence', client_attested: 'Client-attested evidence'} as const;
const roundingNames = {HALF_UP: 'Half up', HALF_EVEN: 'Half even', DOWN: 'Down'} as const;

function Field({label, children}: {label: string; children: ReactNode}) {
  return <label className="block text-sm font-medium">{label}{children}</label>;
}

function PolicyForm({data, save}: {data: MilestoneEarnedSnapshot; save: (command: MilestoneEarnedCommand) => void}) {
  const latest = data.policies[0];
  const minimumDate = latest && latest.effectiveOn > data.serverDate ? latest.effectiveOn : data.serverDate;
  const [mode, setMode] = useState<keyof typeof modes>(latest?.mode ?? 'native');
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const selection = form.get('reviewer');
    const reviewer = selection ? data.reviewers[Number(selection)] : undefined;
    if (mode !== 'disabled' && !reviewer) return;
    const config = mode === 'disabled' ? {mode} as const : {
      mode, reviewerId: reviewer!.id, reviewerRole: reviewer!.role,
      evidenceKind: form.get('evidence') as keyof typeof evidenceNames,
      precision: Number(form.get('precision')), rounding: form.get('rounding') as keyof typeof roundingNames,
    };
    save({kind: 'policies', input: {previousId: latest?.id ?? null, effectiveOn: String(form.get('date')),
      reason: String(form.get('reason')), config}});
  };
  return <details className="rounded-lg border border-slate-200 p-3">
    <summary className="cursor-pointer font-semibold">Configure valuation policy</summary>
    <form onSubmit={submit} className="mt-3 grid gap-3 sm:grid-cols-2">
      <Field label="Valuation currency"><select className={input} value={mode} onChange={e => setMode(e.target.value as typeof mode)}>
        {Object.entries(modes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></Field>
      <Field label="Effective date (UTC)"><input className={input} name="date" type="date" min={minimumDate} defaultValue={minimumDate} required /></Field>
      {mode !== 'disabled' && <>
        <Field label="Required evidence"><select className={input} name="evidence" defaultValue={latest?.evidenceKind ?? 'client_attested'}>
          {Object.entries(evidenceNames).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></Field>
        <Field label="Assigned reviewer"><select className={input} name="reviewer" required defaultValue="">
          <option value="">Select reviewer</option>{data.reviewers.map((reviewer, index) =>
            <option key={reviewer.id + reviewer.role} value={index}>{reviewer.name} ({reviewer.role})</option>)}
        </select></Field>
        <Field label="Decimal places"><input className={input} name="precision" type="number" min={0} max={4} defaultValue={latest?.precision ?? 2} required /></Field>
        <Field label="Rounding"><select className={input} name="rounding" defaultValue={latest?.rounding ?? 'HALF_EVEN'}>
          {Object.entries(roundingNames).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></Field>
      </>}
      <Field label="Policy reason"><input className={input} name="reason" minLength={3} maxLength={1000} required /></Field>
      <div className="self-end"><button className={button}>Publish valuation policy</button></div>
    </form>
  </details>;
}

export function MilestoneEarnedWorkspace({context, choices, milestones}: {context: CommercialDraftingContext;
  choices: {id: string; label: string}[]; milestones: Milestone[]}) {
  const [engagement, setEngagement] = useState(choices[0]?.id ?? '');
  const engagementId = choices.some(item => item.id === engagement) ? engagement : choices[0]?.id ?? '';
  const [milestone, setMilestone] = useState('');
  const available = milestones.filter(item => item.engagementId === engagementId);
  const milestoneId = available.some(item => item.id === milestone) ? milestone : available[0]?.id ?? '';
  const [reload, setReload] = useState(0);
  const [snapshot, setSnapshot] = useState<{engagement: string; milestone: string; generation: number; data?: MilestoneEarnedSnapshot; error?: string}>();
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{error?: string; message?: string}>({});
  const retry = useRef<{key: string; id: string} | null>(null);
  const current = snapshot?.engagement === engagementId && snapshot.milestone === milestoneId && snapshot.generation === reload ? snapshot : undefined;
  const data = current?.data;
  const effective = data?.policies.find(policy => policy.id === data.effectivePolicyId);
  const head = data?.head;
  const pending = data?.history.some(item => !item.decision && item.record.policyId === effective?.id);

  useEffect(() => {
    if (!engagementId) return;
    let ignore = false;
    const selection = {engagement: engagementId, milestone: milestoneId, generation: reload};
    void readMilestoneEarned(context, engagementId, milestoneId).then(result => {
      if (!ignore) setSnapshot({...selection, data: result});
    }).catch(() => {
      if (!ignore) setSnapshot({...selection, error: 'Could not load milestone valuation for this selection.'});
    });
    return () => {ignore = true;};
  }, [context, engagementId, milestoneId, reload]);

  const save = async (command: MilestoneEarnedCommand) => {
    if (saving) return;
    const key = JSON.stringify([engagementId, command]);
    const request = retry.current?.key === key ? retry.current : {key, id: crypto.randomUUID()};
    retry.current = request;
    setSaving(true);
    setFeedback({});
    try {
      await saveMilestoneEarned(context, engagementId, command, request.id);
      if (!isCommercialDraftingContextCurrent(context)) return;
      retry.current = null;
      setFeedback({message: 'Milestone valuation changes saved.'});
      setReload(value => value + 1);
    } catch (error) {
      if (isCommercialDraftingContextCurrent(context)) setFeedback({error: error instanceof ApiClientError ? error.message
        : 'Could not confirm the save. Reload the workspace to check for a retained record.'});
    } finally {
      setSaving(false);
    }
  };

  if (!engagementId) return null;
  return <section className="my-5 space-y-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6" aria-label="Milestone earned value">
    <h2 className="text-lg font-bold">Milestone earned value</h2>
    <p className="text-sm text-slate-600">Management valuation for accepted delivery. Billing approval is handled in Milestone billing.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Valuation engagement"><select className={input} disabled={saving} value={engagementId} onChange={e => {setEngagement(e.target.value); setMilestone(''); setFeedback({});}}>
        {choices.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
      </select></Field>
      <Field label="Delivery milestone"><select className={input} value={milestoneId} disabled={!available.length || saving} onChange={e => {setMilestone(e.target.value); setFeedback({});}}>
        {!available.length && <option value="">No milestones available</option>}
        {available.map(item => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}
      </select></Field>
    </div>
    {!current && <p role="status">Loading milestone valuation…</p>}
    {current?.error && <p role="alert">{current.error}</p>}
    {feedback.error && <p role="alert">{feedback.error}</p>}
    {feedback.message && <p role="status">{feedback.message}</p>}
    <button type="button" className={button} disabled={saving || !current} onClick={() => {setFeedback({}); setReload(value => value + 1);}}>Reload valuation</button>
    {data && <fieldset className="space-y-3" disabled={saving}>
      <p className="text-sm">{effective ? 'Policy ' + effective.sequence + ' · ' + modes[effective.mode] + ' · effective ' + effective.effectiveOn : 'No active valuation policy.'}
        {effective?.evidenceKind && ' · ' + evidenceNames[effective.evidenceKind]}
        {effective?.rounding && ' · ' + effective.precision + ' decimal places · ' + roundingNames[effective.rounding]}</p>
      {data.policies[0] && data.policies[0].id !== data.effectivePolicyId && <p className="text-sm">Latest scheduled policy takes effect {data.policies[0].effectiveOn} (UTC).</p>}
      {data.totals.length > 0 && <ul aria-label="Engagement earned totals">{data.totals.map(total =>
        <li key={total.currency} className="text-sm"><strong>{total.currency} {total.amount}</strong> across {total.milestones} accepted {total.milestones === 1 ? 'milestone' : 'milestones'}</li>)}</ul>}
      {data.canPrepare && <div key={data.policies[0]?.id ?? 'new'}><PolicyForm data={data} save={save}/></div>}
      {head?.result && <p className="text-sm font-semibold">{head.correctionKind === 'reverse' ? 'Current valuation reversed'
        : 'Current earned value ' + head.result.currency + ' ' + head.result.amount}</p>}
      {data.canPrepare && milestoneId && !pending && effective?.evidenceKind && <form key={head?.id ?? milestoneId}
        className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-2" onSubmit={event => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const kind = form.get('correction');
          if (!effective.evidenceKind || (head && kind !== 'reverse' && kind !== 'replace')) return;
          void save({kind: 'acceptances', input: {milestoneId, policyId: effective.id, evidenceKind: effective.evidenceKind,
            evidenceReference: String(form.get('reference')), reason: String(form.get('reason')),
            ...(head && (kind === 'reverse' || kind === 'replace') ? {correction: {kind, decisionId: head.id}} : {})}});
        }}>
        {head && <Field label="Valuation correction"><select className={input} name="correction" required defaultValue="">
          <option value="">Select a correction</option>
          <option value="replace">Replace valuation</option>
          {head.correctionKind !== 'reverse' && <option value="reverse">Reverse valuation</option>}
        </select></Field>}
        <Field label={head ? 'Correction evidence reference' : 'Acceptance evidence reference'}><input className={input} name="reference" minLength={3} maxLength={250} required /></Field>
        <Field label={head ? 'Correction reason' : 'Submission reason'}><input className={input} name="reason" minLength={3} maxLength={1000} required /></Field>
        <div><button className={button}>{head ? 'Submit valuation correction' : 'Submit milestone acceptance'}</button></div>
      </form>}
      {data.history.length > 0 && <ul className="space-y-2" aria-label="Milestone acceptance history">{data.history.map(({record, decision, prior, reviewerId, reviewerRole}) => <li key={record.id} className="break-words rounded-lg border border-slate-200 p-3 text-sm">
        <p><strong>{decision?.decision ?? 'Pending review'}</strong>
          {record.correctionKind && (record.correctionKind === 'reverse' ? ' · Reversal' : ' · Replacement')}
          {decision?.decision === 'Approved' && decision.id !== head?.id && ' · Superseded'}
          {' · ' + evidenceNames[record.evidenceKind] + ' · ' + record.evidenceReference}</p>
        <p>Contract value {record.source.currency} {record.source.amount} · submitted {record.createdAt.slice(0, 10)} (UTC)</p>
        <p>{record.reason}{decision && ' · ' + decision.reason}</p>
        {decision?.result && <p>{record.correctionKind === 'reverse' ? 'Value after reversal' : 'Earned value'} <strong>{decision.result.currency} {decision.result.amount}</strong>
          {' · accepted ' + decision.acceptedOn + ' (UTC)'}
          {decision.result.fx && ' · rate ' + decision.result.fx.rate + ' on ' + decision.result.fx.rateOn + ' · ' + decision.result.fx.sourceReference}</p>}
        {record.correctsId && <details><summary className="cursor-pointer">Correction reference</summary>
          <p>Prior decision {record.correctsId}</p>
          {prior?.result && <p>Previous earned value {prior.result.currency} {prior.result.amount} · {prior.acceptedOn} (UTC)</p>}
        </details>}
        {!decision && data.canDecide && reviewerId === data.actorId && reviewerRole === data.activeRole &&
          <form className="mt-2 space-y-2" onSubmit={event => {
            event.preventDefault();
            const value = ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value;
            if (value !== 'Approved' && value !== 'Rejected') return;
            const form = new FormData(event.currentTarget);
            void save({kind: 'decisions', input: {acceptanceId: record.id, decision: value, reason: String(form.get('reason'))}});
          }}>
            <Field label="Decision reason"><input className={input} name="reason" minLength={3} maxLength={1000} required /></Field>
            <div className="flex flex-wrap gap-2">
              {record.policyId === data.effectivePolicyId && record.correctsId === (head?.id ?? null) &&
                <button className={button} value="Approved">{record.correctionKind ? 'Approve correction' : 'Approve valuation'}</button>}
              <button className={button} value="Rejected">{record.correctionKind ? 'Reject correction' : 'Reject acceptance'}</button>
            </div>
          </form>}
      </li>)}</ul>}
    </fieldset>}
  </section>;
}
