import type { ReversalInspection } from '../services/reversalReviewDecisions';
import {canActAtStage} from '../services/canonicalDelegations';
import {CanonicalDelegationEvidence} from './CanonicalDelegationEvidence';
import { WorkNoticeCard } from './WorkNoticeCard';
import {WorkPolicyWorkers} from './WorkPolicyWorkers';
import { useEffect, useId, useRef, useState } from 'react';
import { APPROVAL_EVENT_KEYS, validWorkApprovalPolicy, approvalUuid } from '../../shared/work-approval.mjs';
import { compareCapabilityIds, validCapabilityDate } from '../../shared/workforce-capabilities.mjs';
import { ApiClientError } from '../services/apiClient';
import { approvedWorkAggregateLabels, approvedWorkReferenceLabels, hasApprovedWorkCorrectionInspection, hasWorkReassignmentManagement, currentWorkReassignment, workReviewStages, workApprovals, captureWorkApprovalContext, isWorkApprovalContextCurrent, type WorkApprovalContext, type WorkApprovalDefinition, type WorkPolicy, type WorkApprovalInstance, type WorkApprovalPage, type ApprovedWorkCorrectionEvidence, type ApprovedWorkReopenBasis, type WorkReopenPolicy, type WorkReopenReceipt, type WorkReassignmentInspection, type WorkDecisionReceipt, type CanonicalWorkNotice } from '../services/workApprovals';
export const useApprovalLease = (reset: () => void) => {
    const generation = useRef(0), mounted = useRef(false), busy = useRef(false), owner = useRef<WorkApprovalContext | null>(null), resetRef = useRef(reset), [phase, setPhase] = useState<'idle' | 'loading' | 'saving' | 'ready' | 'blocked' | 'uncertain'>('idle'), [notice, setNotice] = useState('');
    resetRef.current = reset;
    const block = () => { ++generation.current; owner.current = null; busy.current = false; resetRef.current(); setPhase('blocked'); setNotice('Account, active role or scope changed. Reload explicitly.'); };
    useEffect(() => { mounted.current = true; const check = () => { if (owner.current && !isWorkApprovalContextCurrent(owner.current))
        block(); }; window.addEventListener('workos:organization-scope-switch-requested', block); window.addEventListener('workos:organization-scope-changed', block); window.addEventListener('focus', check); window.addEventListener('storage', check); return () => { mounted.current = false; ++generation.current; window.removeEventListener('workos:organization-scope-switch-requested', block); window.removeEventListener('workos:organization-scope-changed', block); window.removeEventListener('focus', check); window.removeEventListener('storage', check); }; }, []);
    const run = async (mode: WorkApprovalContext['mode'], write: boolean, action: (c: WorkApprovalContext | null, live: () => boolean) => Promise<void>) => { if (busy.current)
        return; const n = ++generation.current, c = captureWorkApprovalContext(mode, () => mounted.current && n === generation.current); owner.current = c; busy.current = true; setPhase(write ? 'saving' : 'loading'); setNotice(''); const live = () => Boolean(mounted.current && n === generation.current && c && isWorkApprovalContextCurrent(c)); try {
        await action(c, live);
        if (live())
            setPhase('ready');
    }
    catch (e) {
        if (mounted.current && n === generation.current) {
            if (!c || !isWorkApprovalContextCurrent(c)) {
                block();
                return;
            }
            setPhase(write ? 'uncertain' : 'blocked');
            setNotice(write ? 'Write not confirmed. Read current history before another attempt.' : e instanceof ApiClientError && [401, 403].includes(e.status) ? 'Current access could not be confirmed. Reload explicitly.' : 'Current source, policy or stage could not be confirmed. Reload explicitly.');
        }
    }
    finally {
        if (n === generation.current)
            busy.current = false;
    } };
    return { run, phase, notice, setNotice, waiting: phase === 'loading' || phase === 'saving', isOwned: () => Boolean(owner.current && isWorkApprovalContextCurrent(owner.current)) };
};
const labels: Record<string, string> = { 'approval.action_required': 'Action request', 'approval.rejected_or_correction_required': 'Correction', 'approval.completed': 'Completion' };
const blankTemplates = () => APPROVAL_EVENT_KEYS.map(key => ({ key, subject: '', body: '' }));
type Choices = Awaited<ReturnType<typeof workApprovals.choices>>;

function RoutingReview({ choices, latest, draft, effective }: {
    choices: Choices;
    latest?: WorkPolicy;
    draft: WorkApprovalDefinition;
    effective: string;
}) {
    const workers = new Map(choices.workers.map(w => [w.id, w]));
    const previous = new Set(latest?.definition.workerIds);
    const selected = new Set(draft.workerIds);
    const roles = new Set(draft.stages.filter(stage =>
        choices.users.some(u => u.id === stage.userId && u.roles.includes(stage.role))
    ).map(stage => stage.role));
    const groups = [
        { label: 'Added', ids: draft.workerIds.filter(id => !previous.has(id)) },
        { label: 'Retained', ids: draft.workerIds.filter(id => previous.has(id)) },
        { label: 'Removed', ids: [...previous].filter(id => !selected.has(id)) },
    ];
    return <section aria-label="Routing review" className="min-w-0 space-y-3 rounded-xl border p-4 [overflow-wrap:anywhere]">
        <header className="space-y-1">
            <h3 className="font-semibold text-primary-strong">Routing review</h3>
            <p role="status" className="font-semibold">
                {selected.size} {selected.size === 1 ? 'worker' : 'workers'} selected · {draft.stages.length} {draft.stages.length === 1 ? 'stage' : 'stages'}
                {effective && ` · From ${effective} UTC`}
            </p>
            <p>{latest ? `Compared with version ${latest.sequence} from ${latest.effectiveFrom}.` : 'First routing version.'}
                {' '}Existing submissions keep their original routing.</p>
        </header>
        {selected.size === 0 && <p className="rounded-lg bg-primary-soft p-3 font-semibold text-primary-strong">
            No new submissions will enter staged review under this version.
        </p>}
        {selected.size > 200 && <p role="alert">Select at most 200 workers for one routing version.</p>}
        <div className="grid gap-4 md:grid-cols-2">
            <div className="min-w-0 space-y-2">
                <h4 className="font-semibold">Worker coverage</h4>
                {groups.map(({label, ids}) => ids.length > 0 && <details key={label} open={ids.length <= 5}>
                    <summary className="cursor-pointer font-semibold text-primary-strong">{label} · {ids.length}</summary>
                    <ul className="mt-1 space-y-1">
                        {ids.map(id => {
                            const worker = workers.get(id);
                            return <li key={id}>{worker ? `${worker.name} · ${worker.code}` :
                                choices.nextWorker ? 'Load more workers to check this selection.' : 'Worker unavailable in this scope.'}</li>;
                        })}
                    </ul>
                </details>)}
                {selected.size === 0 && !previous.size && <p>No workers selected.</p>}
            </div>
            <div className="min-w-0 space-y-2">
                <h4 className="font-semibold">Review order</h4>
                <ol className="space-y-2">
                    {draft.stages.map((stage, index) => {
                        const account = choices.users.find(u => u.id === stage.userId);
                        return <li key={index} className="flex items-start gap-2">
                            <span className="rounded-md bg-primary-soft px-2 font-semibold text-primary-strong">{index + 1}</span>
                            <span>{account ? account.username : stage.userId ? 'Check account availability' : 'Choose an account'}
                                {' · '}{account?.roles.includes(stage.role) ? stage.role : 'Choose a held role'}</span>
                        </li>;
                    })}
                </ol>
                <p>{draft.stageDueMinutes ? `${draft.stageDueMinutes} minutes per stage.` : 'No stage deadline.'}</p>
            </div>
        </div>
        {selected.size > 0 && (roles.has('TeamLead') || roles.has('ProjectManager')) &&
            <aside aria-label="Reviewer requirements" className="space-y-1 rounded-lg bg-primary-soft p-3">
                <h4 className="font-semibold text-primary-strong">Check every selected worker</h4>
                {roles.has('ProjectManager') && <p>Each project manager must manage a project in the submitted week. A week of internal work without a project cannot go through this route.</p>}
                {roles.has('TeamLead') && <p>Each worker must report directly to the team lead on the review stage.</p>}
            </aside>}
        <p>Only the workers selected here will use these stages for new submissions. Reviewer access and reporting relationships are checked at submission and decision time.</p>
    </section>;
}

export const WorkApprovalPolicyEditor = () => {
    const [draftVersion, setDraftVersion] = useState(0);
    const [dueSubject,setDueSubject]=useState(''),[dueBody,setDueBody]=useState('');
    const [escalationUserId,setEscalationUserId]=useState('');
    const [reminderLeadMinutes, setReminderLeadMinutes] = useState('');
    const [stageDueMinutes, setStageDueMinutes] = useState('');
    const [choices, setChoices] = useState<Choices | null>(null), [policies, setPolicies] = useState<WorkPolicy[]>([]), [latestId, setLatestId] = useState<string | null>(null), [nextBefore, setNextBefore] = useState<number | null>(null), [workerIds, setWorkerIds] = useState<string[]>([]), [stages, setStages] = useState([{ userId: '', role: '' }]), [locale, setLocale] = useState(''), [templates, setTemplates] = useState(blankTemplates), [completion, setCompletion] = useState(''), [effective, setEffective] = useState(''), [reason, setReason] = useState(''), [emptyConfirmed, setEmptyConfirmed] = useState(false);
    const resetPolicy = () => { setChoices(null); setPolicies([]); setLatestId(null); setNextBefore(null); setWorkerIds([]); setStages([{ userId: '', role: '' }]); setStageDueMinutes(''); setReminderLeadMinutes(''); setEscalationUserId(''); setDueSubject(''); setDueBody(''); setLocale(''); setTemplates(blankTemplates()); setCompletion(''); setEffective(''); setReason(''); setEmptyConfirmed(false); };
    const lease = useApprovalLease(resetPolicy);
    const load = () => lease.run('configure', false, async (c, live) => {
        resetPolicy();
        const [a, b] = await Promise.all([workApprovals.choices(null, null, c), workApprovals.policies(null, c)]);
        if (!live()) return;
        setChoices(a);
        setPolicies(b.policies);
        setLatestId(b.policies[0]?.id ?? null);
        setNextBefore(b.nextBefore);
    });
    const moreChoices = (kind: 'worker' | 'user') => lease.run('configure', false, async (c, live) => { if (!choices)
        return; const out = await workApprovals.choices(kind === 'worker' ? choices.nextWorker : null, kind === 'user' ? choices.nextUser : null, c); if (live())
        setChoices({ ...out, workers: kind === 'worker' ? [...choices.workers, ...out.workers] : choices.workers, users: kind === 'user' ? [...choices.users, ...out.users] : choices.users, nextWorker: kind === 'worker' ? out.nextWorker : choices.nextWorker, nextUser: kind === 'user' ? out.nextUser : choices.nextUser }); });
    const older = () => lease.run('configure', false, async (c, live) => { const out = await workApprovals.policies(nextBefore, c); if (live()) {
        setPolicies(v => [...v, ...out.policies]);
        setNextBefore(out.nextBefore);
    } });
    const latest = policies[0];
    const dateError = choices && effective && (
        !validCapabilityDate(effective) || effective < choices.today
            ? `Choose ${choices.today} UTC or later.`
            : latest && effective <= latest.effectiveFrom
                ? `Choose a date after ${latest.effectiveFrom} UTC, when version ${latest.sequence} takes effect.`
                : '');
    const definition: WorkApprovalDefinition = { entityType: 'Timesheet', workerIds: [...workerIds].sort(compareCapabilityIds), stages, locale, templates, ...(stageDueMinutes === '' ? {} : {stageDueMinutes: Number(stageDueMinutes)}), ...(stageDueMinutes && reminderLeadMinutes ? {reminderLeadMinutes: Number(reminderLeadMinutes)} : {}), ...(stageDueMinutes && (dueSubject || dueBody) ? {overdueTemplate:{key:'approval.overdue_or_escalated',subject:dueSubject,body:dueBody}} : {}), ...(stageDueMinutes && escalationUserId ? {escalationUserId} : {}), completionInApp: completion === 'enabled' }, valid = Boolean(choices && validWorkApprovalPolicy(definition) && completion !== '' && effective && !dateError && (workerIds.length > 0 || emptyConfirmed) && reason.trim());
    const save = () => lease.run('configure', true, async (c, live) => { const out = await workApprovals.adopt(latestId, effective, definition, reason, c); if (live()) {
        setPolicies(v => [out, ...v]);
        setLatestId(out.id);
        setEffective('');
        setReason('');
        lease.setNotice('Prospective policy version recorded. Existing instances retain their policy and history.');
    } });
    const copy = (p: WorkPolicy) => { setDraftVersion(v => v + 1); setWorkerIds(p.definition.workerIds); setStages(p.definition.stages.map(s => ({ ...s }))); setReminderLeadMinutes(String(p.definition.reminderLeadMinutes ?? '')); setStageDueMinutes(String(p.definition.stageDueMinutes ?? '')); setEscalationUserId(p.definition.escalationUserId ?? ''); setDueSubject(p.definition.overdueTemplate?.subject ?? ''); setDueBody(p.definition.overdueTemplate?.body ?? ''); setLocale(p.definition.locale); setTemplates(p.definition.templates.map(t => ({ ...t }))); setCompletion(p.definition.completionInApp ? 'enabled' : 'disabled'); setEffective(''); setEmptyConfirmed(false); };
    if (!captureWorkApprovalContext('configure'))
        return null;
    const ready = lease.phase === 'ready' && Boolean(choices);
    const showConfiguration = choices && lease.phase !== 'blocked' && lease.phase !== 'uncertain';
    return <section aria-label="Staged work approval policy" className="my-4 rounded-xl border p-4 space-y-3">
        <h2>Explicit work approval routing</h2>
        <p>Each stage names an existing account and role. Routing grants no decision rights. A saved version applies to new submissions from the selected workers. Existing approvals keep their stages.</p>
        <button disabled={lease.waiting} onClick={() => void load()}>Load approval policy configuration</button>
        {showConfiguration && <p>Reloading the configuration clears unsaved edits.</p>}
        <div role="status" className="empty:hidden">
            {lease.waiting ? (lease.phase === 'saving' ? 'Recording explicit approval policy…' : 'Loading scoped approval configuration…')
                : lease.notice || (lease.phase === 'idle' && 'Load the configuration to review saved policies and available accounts.')}
        </div>
        {showConfiguration && <section aria-label="Retained work approval policies" className="space-y-2">
            <h3 className="text-primary-strong">Saved routing</h3>
            <div role="status" className="rounded-lg bg-primary-soft px-3 py-2 text-primary-strong">
                <p className="font-semibold">{policies.length
                    ? `${policies.length} policy ${policies.length === 1 ? 'version' : 'versions'} loaded`
                    : 'No saved work approval policies in this scope.'}</p>
                <p className="flex flex-wrap gap-x-5">
                    <span>Workers loaded · {choices.workers.length}</span>
                    <span>Stage accounts loaded · {choices.users.filter(u => u.roles.length > 0).length}</span>
                </p>
            </div>
            {policies.map(p => <article key={p.id} aria-label={`Work approval policy ${p.sequence}`} className="my-2 rounded border p-3"><p>Policy version {p.sequence} · From {p.effectiveFrom} · {p.definition.workerIds.length} selected workers · {p.definition.stages.length} stages · {p.definition.locale}{p.definition.stageDueMinutes != null && ' · ' + p.definition.stageDueMinutes + ' minutes per stage'}</p><p>{p.reason} · {p.activeRole} · {p.createdAt}</p><button disabled={!ready} onClick={() => copy(p)}>Use policy {p.sequence} as draft</button></article>)}{nextBefore !== null && <button disabled={!ready} onClick={() => void older()}>Older work approval policies</button>}
        </section>}
        {showConfiguration && <>
        <h3>New routing version</h3>
        <p>Selecting no workers excludes all future submissions from this version.</p>
        {choices.nextUser && <button disabled={!ready} onClick={() => void moreChoices('user')}>More stage accounts</button>}
 <form onSubmit={e => { e.preventDefault(); if (ready && valid)
        void save(); }}><fieldset disabled={!ready} className="space-y-3"><label className="block">Policy effective date<input aria-label="Policy effective date" type="date" min={choices.today} aria-invalid={Boolean(dateError)} aria-describedby={dateError ? "work-routing-date-error" : undefined} value={effective} onChange={e => setEffective(e.target.value)}/></label>
        {dateError && <p id="work-routing-date-error" role="alert">{dateError}</p>}
        <WorkPolicyWorkers key={draftVersion} workers={choices.workers} more={Boolean(choices.nextWorker)}
            selected={workerIds} change={ids => { setWorkerIds(ids); setEmptyConfirmed(false); }}
            loadMore={() => void moreChoices('worker')} />
        {workerIds.length === 0 && <label><input type="checkbox" checked={emptyConfirmed} onChange={e => setEmptyConfirmed(e.target.checked)}/>Confirm no future workers match this version</label>}
 {stages.map((stage, i) => <fieldset key={i} className="rounded border p-2"><legend>Stage {i + 1}</legend><label>Stage {i + 1} account<select aria-label={`Stage ${i + 1} account`} value={stage.userId} onChange={e => setStages(v => v.map((s, n) => n === i ? { userId: e.target.value, role: '' } : s))}><option value="">Select existing account</option>{choices?.users.filter(u => u.roles.length > 0).map(u => <option key={u.id} value={u.id}>{u.username}</option>)}</select></label><label>Stage {i + 1} role<select aria-label={`Stage ${i + 1} role`} value={stage.role} onChange={e => setStages(v => v.map((s, n) => n === i ? { ...s, role: e.target.value } : s))}><option value="">Select held decision role</option>{choices?.users.find(u => u.id === stage.userId)?.roles.map(role => <option key={role}>{role}</option>)}</select></label>{stages.length > 1 && <button type="button" onClick={() => setStages(v => v.filter((_, n) => n !== i))}>Remove stage {i + 1}</button>}</fieldset>)}<button type="button" disabled={stages.length >= 10} onClick={() => setStages(v => [...v, { userId: '', role: '' }])}>Add approval stage</button>
 <label className="block">Time allowed per approval stage (minutes, optional)<input type="number" min="1" step="1" value={stageDueMinutes} onChange={e => setStageDueMinutes(e.target.value)}/></label>
 {stageDueMinutes && <label className="block">Remind approver before deadline (minutes, optional)<input type="number" min="1" step="1" value={reminderLeadMinutes} onChange={e=>setReminderLeadMinutes(e.target.value)}/></label>}
 {stageDueMinutes && <label className="block">Escalation recipient (optional)<select value={escalationUserId} onChange={e=>setEscalationUserId(e.target.value)}><option value="">Choose a recipient</option>{choices?.users.map(u=><option key={u.id} value={u.id}>{u.username}</option>)}</select></label>}
 {stageDueMinutes && <fieldset><legend>Overdue notice</legend><p>Leave both fields blank to use the English system template.</p><label>Overdue title<input value={dueSubject} maxLength={200} onChange={e=>setDueSubject(e.target.value)}/></label><label>Overdue body<textarea value={dueBody} maxLength={8000} onChange={e=>setDueBody(e.target.value)}/></label></fieldset>}
 <label className="block">Template locale<input aria-label="Template locale" placeholder="e.g. en-GB" value={locale} onChange={e => setLocale(e.target.value)}/></label><p>Approved template variables: workerCode, sourceRef, stageNumber and decisionReason in double braces. Templates are plain in-app text and receive no financial fields or external address.</p>{templates.map((t, i) => <fieldset key={t.key} className="rounded border p-2"><legend>{labels[t.key]} template</legend><label>{labels[t.key]} title<input aria-label={`${labels[t.key]} title`} maxLength={200} value={t.subject} onChange={e => setTemplates(v => v.map((s, n) => n === i ? { ...s, subject: e.target.value } : s))}/></label><label>{labels[t.key]} body<textarea aria-label={`${labels[t.key]} body`} maxLength={8000} value={t.body} onChange={e => setTemplates(v => v.map((s, n) => n === i ? { ...s, body: e.target.value } : s))}/></label></fieldset>)}
 <label className="block">Informational completion in-app<select aria-label="Informational completion in-app" value={completion} onChange={e => setCompletion(e.target.value)}><option value="">Choose explicitly</option><option value="enabled">Enabled, subject to recipient preference</option><option value="disabled">Disabled by this policy</option></select></label><p>Action requests and correction notices are mandatory in-app and cannot be opted out. Email and collaboration delivery are not invoked.</p>
        <RoutingReview choices={choices} latest={latest} draft={definition} effective={dateError ? '' : effective} />
        <label>Policy adoption reason<input aria-label="Policy adoption reason" required maxLength={1000} value={reason} onChange={e => setReason(e.target.value)}/></label><button disabled={!valid || !ready} type="submit">Record prospective work approval policy</button></fieldset></form>
        </>}
    </section>;
};
export const WorkSource = ({ instance: v }: {
    instance: WorkApprovalInstance;
}) => v.source ? (
    <section aria-label="Retained work for this approval" className="work-source my-4 min-w-0 [overflow-wrap:anywhere]">
        <h3 className="font-semibold">Retained work · Period ending {v.source.weekEnding}</h3>
        <p>{v.source.totalHoursExact}h total · {v.source.billableHoursExact}h marked billable in the source. Billability is not financial treatment.</p>
        <p>Current header: {v.source.currentHeaderStatus} · {v.source.isCurrentSubmission ? 'This is the current submitted version.' : 'This is an earlier retained version.'}</p>
        <table role="table" className="w-full text-left">
            <caption className="py-3 text-left font-semibold">Exact retained entries for inspection before deciding</caption>
            <thead role="rowgroup">
                <tr role="row">
                    <th role="columnheader" scope="col">Date</th>
                    <th role="columnheader" scope="col">Work and context</th>
                    <th role="columnheader" scope="col">Hours</th>
                    <th role="columnheader" scope="col">Recorded notes and references</th>
                </tr>
            </thead>
            <tbody role="rowgroup">
                {v.source.entries.map(e => (
                    <tr role="row" key={e.id}>
                        <td role="cell" className="whitespace-nowrap font-semibold tabular-nums text-heading">{e.date}</td>
                        <td role="cell">{e.workType} · {e.category ?? 'Legacy category'}{e.projectId && ' · Project ' + e.projectId}{e.clientName && ' · ' + e.clientName}</td>
                        <td role="cell"><strong className="tabular-nums text-primary">{e.hoursExact}h</strong> · {e.billable ? 'Billable in source' : 'Non-billable'}</td>
                        <td role="cell">
                            <span aria-hidden="true" className="work-note-label">Notes and references</span>
                            <span>{e.remark ?? 'No note'}</span>{e.evidenceUrl && <> · <a className="text-primary underline" href={e.evidenceUrl} target="_blank" rel="noopener noreferrer">Evidence reference</a></>}{e.workReference && ' · ' + e.workReference}
                        </td>
                    </tr>
                ))}
            </tbody>
        </table>
    </section>
) : null;
function TimesheetWithdrawalControl({page,disabled,onWithdraw}:{
    key?:string;
    page:WorkApprovalPage;
    disabled:boolean;
    onWithdraw:(reason:string)=>void;
}) {
    const [reason,setReason] = useState('');
    const {instance} = page;
    if (instance.withdrawal) {
        const w = instance.withdrawal;
        return <section aria-label="Timesheet withdrawal receipt">
            <p>Timesheet approval withdrawn · {w.activeRole} · {w.createdAt}</p><p>{w.reason}</p>
        </section>;
    }
    if (!instance.canWithdraw || instance.requesterUserId!==page.actorUserId) return null;
    return <fieldset disabled={disabled} className="space-y-2">
        <legend>Withdraw pending timesheet approval</legend>
        <p>Return the timesheet to correction and preserve the submitted entries and stage history. Resubmitting starts a fresh review under the current policy.</p>
        <label>Reason for timesheet withdrawal<input maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></label>
        <button type="button" disabled={!reason.trim()} onClick={()=>onWithdraw(reason)}>Withdraw timesheet approval</button>
    </fieldset>;
}
export function MyTimesheetApprovalRecovery({timesheetId,reloadWork}:{key?:string;timesheetId:string;reloadWork:()=>void}) {
    const [page,setPage] = useState<WorkApprovalPage|null>(null);
    const lease = useApprovalLease(()=>setPage(null));
    if (!captureWorkApprovalContext('read')) return null;
    const inspect = () => lease.run('read',false,async(c,live)=>{
        setPage(null);
        const result = await workApprovals.current(timesheetId,c);
        if (!live()) return;
        setPage(result);
        if (!result) lease.setNotice('This timesheet has no governed approval to withdraw.');
        else if (!result.instance.canWithdraw && !result.instance.withdrawal)
            lease.setNotice('This approval cannot be withdrawn by the current account and role.');
    });
    const withdraw = (reason:string) => {
        if (!page || !lease.isOwned()) return;
        const captured = page;
        void lease.run('read',true,async(c,live)=>{
            setPage(null);
            try {
                const result = await workApprovals.withdraw(captured,reason,crypto.randomUUID(),c);
                if (live()) setPage(result);
            } catch (e) {
                if (!live() || !(e instanceof ApiClientError) || e.code!=='REPORTING_PERIOD_CLOSED') throw e;
                lease.setNotice('The work period must be open for withdrawal. Check the approval again after the period changes.');
            }
        });
    };
    return <section aria-label="Timesheet approval recovery" className="my-4 rounded-xl border p-4 space-y-2">
        <button type="button" disabled={lease.waiting} onClick={()=>void inspect()}>Check timesheet approval</button>
        {lease.waiting && <p role="status">Checking timesheet approval…</p>}
        {lease.notice && <p role="status">{lease.notice}</p>}
        {page && <TimesheetWithdrawalControl key={page.instance.id+':'+page.instance.state.sequence} page={page} disabled={lease.waiting} onWithdraw={withdraw}/>}
        {page?.instance.withdrawal && <button type="button" onClick={reloadWork}>Reload timesheet to edit</button>}
    </section>;
}
const WorkReopenPolicyEditor = () => {
    const [policy,setPolicy]=useState<WorkReopenPolicy|null|undefined>(undefined);
    const [enabled,setEnabled]=useState(''),[reason,setReason]=useState('');
    const reset=()=>{setPolicy(undefined);setEnabled('');setReason('');};
    const lease=useApprovalLease(reset);
    if (!captureWorkApprovalContext('reopen-policy')) return null;
    const load=()=>lease.run('reopen-policy',false,async(c,live)=>{
        reset();
        const observed=await workApprovals.reopenPolicy(c);
        if (live()) setPolicy(observed);
    });
    const save=()=>lease.run('reopen-policy',true,async(c,live)=>{
        if (policy===undefined || !enabled) return;
        const saved=await workApprovals.adoptReopenPolicy(policy?.id??null,enabled==='enabled',reason,c);
        if (live()) {
            setPolicy(saved);
            setEnabled('');
            setReason('');
            lease.setNotice('Timesheet reopen policy recorded.');
        }
    });
    return <section aria-label="Approved timesheet reopen policy" className="my-4 rounded-xl border p-4 space-y-3">
        <h2 className="font-semibold">Approved timesheet reopen policy</h2>
        <button type="button" disabled={lease.waiting} onClick={()=>void load()}>Load timesheet reopen policy</button>
        {lease.notice && <p role="status">{lease.notice}</p>}
        {policy!==undefined && <form onSubmit={e=>{e.preventDefault();void save();}}>
            <p>{policy ? `Version ${policy.sequence} · ${policy.enabled?'Enabled':'Disabled'}` : 'No policy adopted'}</p>
            <fieldset disabled={lease.waiting||lease.phase==='uncertain'} className="space-y-2">
                <label>Approved timesheet reopening
                    <select aria-label="Approved timesheet reopening" value={enabled} onChange={e=>setEnabled(e.target.value)}>
                        <option value="">Choose a setting</option><option value="enabled">Enable approved timesheet reopening</option>
                        <option value="disabled">Disable approved timesheet reopening</option>
                    </select>
                </label>
                <label>Reopen policy reason<input value={reason} maxLength={1000} onChange={e=>setReason(e.target.value)}/></label>
                <button disabled={!enabled||reason.trim().length<3}>Save timesheet reopen policy</button>
            </fieldset>
        </form>}
    </section>;
};
const reopenStatus:Record<ApprovedWorkReopenBasis['eligibility'],string> = {
    disabled:'The legal entity reopen policy is disabled.',
    period:'Every applicable reporting period must be open.',
    downstream:'Resolve the retained commercial references before correction.',
    unverified:'The retained work falls outside this policy or its source evidence is unresolved.',
    actor:'Choose an independent administrator to reopen this timesheet.',
    eligible:'This timesheet can be returned to an editable draft.',
};

function ReviewReason({label, value, onChange}: {
    label: string;
    value: string;
    onChange: (value: string) => void;
}) {
    const id = useId();
    return <div>
        <label htmlFor={id}>{label}</label>
        <textarea id={id} rows={3} maxLength={1000} value={value} onChange={event => onChange(event.target.value)}
            className="min-h-24 max-h-64 resize-y [field-sizing:content]"/>
    </div>;
}

function WorkStageReassignmentControl({page,reload}:{key?:string;page:WorkApprovalPage;reload:()=>void}) {
    const [inspection,setInspection]=useState<WorkReassignmentInspection|null>(null);
    const [reviewer,setReviewer]=useState(''),[reason,setReason]=useState('');
    const reset=()=>{setInspection(null);setReviewer('');setReason('');};
    const lease=useApprovalLease(reset);
    if (!hasWorkReassignmentManagement()) return null;
    const load=(after:string|null=null)=>lease.run('read',false,async(c,live)=>{
        if (!after) reset();
        const observed=await workApprovals.inspectReassignment(page,after,c);
        if (!live()) return;
        setInspection(prior=>after && prior && prior.priorId===observed.priorId ?
            {...observed,candidates:[...prior.candidates,...observed.candidates]} : observed);
    });
    const save=()=>lease.run('read',true,async(c,live)=>{
        if (!inspection?.canReassign || !reviewer || reason.trim().length<3) return;
        reset();
        await workApprovals.reassign(inspection,reviewer,reason,crypto.randomUUID(),c);
        if (live()) reload();
    });
    return <section aria-label="Pending stage reviewer reassignment" className="space-y-2">
        <button type="button" disabled={lease.waiting} onClick={()=>void load()}>Inspect pending stage reviewer</button>
        {lease.phase==='uncertain'
            ? <p role="status">Reassignment could not be confirmed. Inspect the pending reviewer again before retrying.</p>
            : lease.notice && <p role="status">{lease.notice}</p>}
        {inspection && <p>{inspection.reviewerAvailable ? 'The named reviewer has current authority.' :
            inspection.canReassign ? 'The current reviewer lost decision authority.' : 'A scoped administrator must reassign this stage.'}</p>}
        {inspection?.canReassign && <fieldset disabled={lease.waiting||lease.phase==='uncertain'} className="space-y-2">
            <legend>Replace the current reviewer</legend>
            <label>Replacement reviewer<select aria-label="Replacement reviewer" value={reviewer} onChange={e=>setReviewer(e.target.value)}>
                <option value="">Choose an eligible reviewer</option>
                {inspection.candidates.map(candidate=><option key={candidate.id} value={candidate.id}>{candidate.username}</option>)}
            </select></label>
            {inspection.nextAfter && <button type="button" onClick={()=>void load(inspection.nextAfter)}>More eligible reviewers</button>}
            <ReviewReason label="Reassignment reason" value={reason} onChange={setReason}/>
            <button type="button" disabled={!reviewer||reason.trim().length<3} onClick={()=>void save()}>Reassign pending stage</button>
        </fieldset>}
    </section>;
}

export const GovernedWorkApprovalInbox = () => {
    const [rows, setRows] = useState<WorkApprovalInstance[] | null>(null), [next, setNext] = useState<string | null>(null), [selected, setSelected] = useState(''), [page, setPage] = useState<WorkApprovalPage | null>(null), [reason, setReason] = useState(''), [receipt, setReceipt] = useState<WorkDecisionReceipt | null>(null);
    const [correctionEvidence, setCorrectionEvidence] = useState<ApprovedWorkCorrectionEvidence | null>(null);
    const [reopenReason,setReopenReason]=useState(''),[reopenReceipt,setReopenReceipt]=useState<WorkReopenReceipt|null>(null);
    const [pendingReopen,setPendingReopen]=useState<{id:string;basis:ApprovedWorkReopenBasis;requestId:string;reason:string}|null>(null);
    const [retryReopen,setRetryReopen]=useState(false);
    const clearCorrection=()=>{
        setCorrectionEvidence(null);setReopenReason('');setReopenReceipt(null);setPendingReopen(null);setRetryReopen(false);
    };
    const clearList = () => { setRows(null); setNext(null); };
    // A lost response is reconciled by an authorized read, never by an automatic second decision.
    const [attempt, setAttempt] = useState<{
        instanceId: string; ownerKey: string; sourceToken: string; requestId: string;
        actorId: string; activeRole: string; sequence: number; decision: WorkDecisionReceipt['decision']; reason: string;
    } | null>(null);
    const [decisionCheck, setDecisionCheck] = useState('');
    const checkButton = useRef<HTMLButtonElement>(null);
    const checkResult = useRef<HTMLParagraphElement>(null);
    const recorded = useRef<HTMLElement>(null);
    const clearInspection = (keepAttempt = false) => {
        setPage(null); setReason(''); setReceipt(null); clearCorrection(); setDecisionCheck('');
        if (!keepAttempt) setAttempt(null);
    };
    const lease = useApprovalLease(() => { clearList(); setSelected(''); clearInspection(); });
    const needsCheck = Boolean(attempt && (lease.phase === 'uncertain' || lease.phase === 'blocked'));
    useEffect(() => {
        const target = needsCheck ? checkButton.current : decisionCheck ? checkResult.current : receipt ? recorded.current : null;
        if (target) {
            target.focus({ preventScroll: true });
            target.scrollIntoView({ block: 'center' });
        }
    }, [needsCheck, decisionCheck, receipt]);
    const list = (after: string | null = null) => lease.run('read', false, async (c, live) => {
        clearInspection();
        clearList();
        const out = await workApprovals.list(after, c);
        if (live()) {
            setRows(after && rows ? [...rows, ...out.instances] : out.instances);
            setNext(out.nextAfter);
        }
    });
    const load = (id = selected) => lease.run('read', false, async (c, live) => {
        const pending = attempt?.instanceId === id ? attempt : null;
        clearInspection(Boolean(pending));
        clearList();
        const out = await workApprovals.instance(id, c);
        if (!live()) return;
        setSelected(id);
        setPage(out);
        setAttempt(null);
        if (pending && pending.ownerKey === out.ownerKey && pending.actorId === out.actorUserId &&
            pending.activeRole === c?.activeRole && pending.sourceToken === out.instance.sourceToken) {
            const found = out.instance.transitions.find(row =>
                row.instanceId === pending.instanceId && row.requestId === pending.requestId &&
                row.actorId === pending.actorId && row.activeRole === pending.activeRole &&
                row.sequence === pending.sequence && row.decision === pending.decision && row.reason === pending.reason);
            setDecisionCheck(found
                ? `Decision recorded · Stage ${found.stage + 1} · ${found.decision}. No further action is needed for this decision.`
                : 'No matching decision in the latest history. Review the current stage before acting.');
        }
    });
    const inspectCorrection = () => {
        if (!page || !lease.isOwned()) return;
        const captured = page;
        void lease.run('read',false,async (c,live) => {
            setCorrectionEvidence(null);
            const observed = await workApprovals.correctionEvidence(captured,c);
            if (live()) setCorrectionEvidence(observed);
        });
    };
    const readReopen = () => {
        if (!page || !lease.isOwned()) return;
        const id=page.instance.id;
        void lease.run('read',false,async(c,live)=>{
            const found=await workApprovals.reopenReceipt(id,c);
            if (!live()) return;
            setReopenReceipt(found);
            setRetryReopen(!found && pendingReopen?.id===id);
            if (!found) {
                lease.setNotice('No reopen receipt was found for this approval.');
                return;
            }
            setPendingReopen(null);
            setCorrectionEvidence(null);
            const source=await workApprovals.instance(id,c);
            if (live()) setPage(source);
        });
    };
    const saveReopen = (retry=false) => {
        if (!page || !lease.isOwned()) return;
        const id=page.instance.id,basis=correctionEvidence?.reopen;
        const command=retry ? pendingReopen : basis?.eligibility==='eligible' && reopenReason.trim().length>=3
          ? {id,basis,requestId:crypto.randomUUID(),reason:reopenReason.trim()} : null;
        if (!command || command.id!==id) return;
        setPendingReopen(command);
        setRetryReopen(false);
        void lease.run('read',true,async(c,live)=>{
            const saved=await workApprovals.reopen(id,command.basis,command.reason,command.requestId,c);
            if (!live()) return;
            setReopenReceipt(saved);
            setPendingReopen(null);
            setReopenReason('');
            setCorrectionEvidence(null);
            lease.setNotice('Timesheet returned to an editable draft.');
            const source=await workApprovals.instance(id,c);
            if (live()) setPage(source);
        });
    };
    const decide = (decision: 'Approved' | 'Rejected') => {
        if (!page || !lease.isOwned()) return;
        const captured = page, key = crypto.randomUUID();
        void lease.run('decide', true, async (c, live) => {
            setPage(null); setReceipt(null); setDecisionCheck(''); setReason('');
            if (c) setAttempt({
                instanceId: captured.instance.id, ownerKey: captured.ownerKey, sourceToken: captured.instance.sourceToken,
                requestId: key, actorId: captured.actorUserId, activeRole: c.activeRole,
                sequence: captured.instance.state.sequence + 1, decision, reason: reason.trim(),
            });
            const out = await workApprovals.decide(captured, decision, reason, key, c);
            if (live()) {
                setAttempt(null);
                setReceipt(out.receipt);
                lease.setNotice('Decision receipt recorded. Reload the instance for its current stage.');
            }
        });
    };
    const withdraw = (reason:string) => {
        if (!page || !lease.isOwned()) return;
        const captured = page;
        void lease.run('read',true,async(c,live)=>{
            setPage(null);
            const result = await workApprovals.withdraw(captured,reason,crypto.randomUUID(),c);
            if (live()) {
                setPage(result);
                setReason('');
            }
        });
    };
    if (!captureWorkApprovalContext('read'))
        return null;
    const v=page?.instance,stage=v?.state.currentStage==null ? null : workReviewStages(v)[v.state.currentStage];
    const change=v && currentWorkReassignment(v), heldRole=captureWorkApprovalContext('read')?.activeRole;
    const stageAuthority=v && (change ? change.reviewerId===page?.actorUserId && change.reviewerRole===heldRole :
        canActAtStage(v.policy.stages,v.delegations,v.state.currentStage,page?.actorUserId,heldRole));
    const canDecide=Boolean(v?.state.status==='Pending' && v.source?.isCurrentSubmission &&
        v.source.currentHeaderStatus==='Submitted' && stageAuthority && captureWorkApprovalContext('decide'));
    return <section aria-label="Governed work approval inbox" className="my-4 rounded-xl border p-4 space-y-3">
        <h2>Governed submitted-work approvals</h2>
        <p>Review work routed under a saved policy. Each stage checks permission, reporting relationship, source and period. Work stays submitted until the final decision.</p>
        <button disabled={lease.waiting} onClick={() => void list()}>Load governed work approvals</button>
        <div role="status" className="empty:hidden">
            {lease.waiting ? (lease.phase === 'saving' ? 'Recording approval change…' : 'Loading retained work approval…')
                : lease.notice || (rows
                    ? <p className="rounded-lg bg-primary-soft px-3 py-2 font-semibold text-primary-strong">
                        {rows.length ? `${rows.length} work ${rows.length === 1 ? 'approval' : 'approvals'} loaded`
                            : 'No governed work approvals in this scope.'}
                    </p>
                    : !page && 'Load approvals for this scope or enter an approval reference below.')}
        </div>
        {needsCheck && attempt && <div className="rounded-lg border border-border-light bg-bg-secondary p-3 space-y-2">
            <p>This check reads the latest stage without sending another decision.</p>
            <button ref={checkButton} type="button" onClick={() => void load(attempt.instanceId)}>
                Check decision history
            </button>
        </div>}
        {decisionCheck && <p ref={checkResult} tabIndex={-1}
            className="scroll-mt-24 rounded-lg bg-primary-soft p-3 font-semibold text-primary-strong focus:outline focus:outline-primary">
            {decisionCheck}
        </p>}
        {rows?.map(r => <article key={r.id} aria-label={`Approval source ${r.id}`} className="flex flex-wrap items-center justify-between gap-3 border-t border-border-light pt-3">
            <div className="min-w-0">
                <h3>{r.worker.name} · {r.worker.code}</h3>
                <p>Submission {r.submissionSequence} · {r.state.status}{r.state.currentStage !== null && ` · Stage ${r.state.currentStage + 1} of ${r.policy.stages.length}`}</p>
                <p className="text-xs">Reference · {r.id}</p>
            </div>
            <button disabled={lease.waiting} onClick={() => void load(r.id)}>Inspect work approval<span className="sr-only"> {r.id}</span></button>
        </article>)}
        {next && <button disabled={lease.waiting} onClick={() => void list(next)}>More governed work approvals</button>}
        <div className="flex flex-wrap items-end gap-2 border-t border-border-light pt-3">
            <label className="block flex-[1_1_20rem]">Approval instance reference
                <input aria-label="Approval instance reference" disabled={lease.waiting} value={selected}
                    onChange={e => { setSelected(e.target.value); clearInspection(); }}/>
            </label>
            <button disabled={lease.waiting || !approvalUuid(selected)} onClick={() => void load()}>Load current work approval</button>
        </div>
 {page && v && <article aria-label="Current governed work approval" className="rounded border p-3 space-y-3"><h3>{v.worker.name} · Submission {v.submissionSequence} · {v.state.status}</h3><p>Policy version {v.policy.sequence} from {v.policy.effectiveFrom}. {stage ? `Current stage ${v.state.currentStage! + 1} of ${v.policy.stages.length}, configured role ${stage.role}.` : 'The retained instance is terminal.'}</p><WorkSource instance={v}/>
 {v.state.status==='Pending' && v.source?.isCurrentSubmission && v.source.currentHeaderStatus==='Submitted' &&
    <WorkStageReassignmentControl key={v.id+':'+v.state.sequence+':'+(change?.id??'original')} page={page} reload={()=>void load(v.id)}/>}
 {v.reassignments?.length ? <section aria-label="Work stage reassignment history" className="space-y-2">{v.reassignments.map(change=><article key={change.id}
    className="rounded-lg border border-border-light bg-bg-secondary p-3 text-sm [overflow-wrap:anywhere]">
    <p className="font-semibold text-heading">Stage {change.stage+1} · Reviewer reassigned</p>
    <time dateTime={change.createdAt} className="text-xs">{new Date(change.createdAt).toLocaleString('en-GB', {
        dateStyle:'medium', timeStyle:'short', timeZone:'UTC',
    })} UTC</time>
    <p className="mt-2 whitespace-pre-wrap">{change.reason}</p>
    <details>
        <summary className="min-h-11 cursor-pointer py-3 font-semibold text-primary">Reviewer and audit details</summary>
        <dl className="space-y-2">
            <div><dt>Reviewer role</dt><dd>{change.reviewerRole}</dd></div>
            <div><dt>Previous reviewer</dt><dd>{change.previousReviewerId}</dd></div>
            <div><dt>Replacement reviewer</dt><dd>{change.reviewerId}</dd></div>
            <div><dt>Recorded by</dt><dd>{change.actorId}</dd></div>
            <div><dt>Operation</dt><dd>{change.operationId}</dd></div>
            <div><dt>Recorded at</dt><dd>{change.createdAt}</dd></div>
        </dl>
    </details>
 </article>)}</section> : null}
 {v.state.status==='Approved' && v.source?.isCurrentSubmission && v.source.currentHeaderStatus==='Approved' &&
    hasApprovedWorkCorrectionInspection() && <section aria-label="Approved-work correction evidence">
        <button type="button" disabled={lease.waiting} onClick={inspectCorrection}>Inspect correction evidence</button>
        {correctionEvidence?.instanceId===v.id && <>
            <p>Reporting periods {correctionEvidence.periods} · Reopen policy {correctionEvidence.policyAuthority}</p>
            <p>Exact retained references · {correctionEvidence.retainedReferences.map(key=>approvedWorkReferenceLabels[key]).join(', ') || 'None found in the inspected ledgers'}</p>
            {correctionEvidence.overlappingAggregates.length>0 && <p>Aggregate records that may include this work · {correctionEvidence.overlappingAggregates.map(key=>approvedWorkAggregateLabels[key]).join(', ')}</p>}
            {correctionEvidence.reopen && <p>{reopenStatus[correctionEvidence.reopen.eligibility]}</p>}
            {correctionEvidence.reopen?.eligibility==='eligible' && !pendingReopen && <fieldset disabled={lease.waiting} className="space-y-2">
                <label>Timesheet reopen reason<input value={reopenReason} maxLength={1000} onChange={e=>setReopenReason(e.target.value)}/></label>
                <button type="button" onClick={()=>saveReopen()} disabled={reopenReason.trim().length<3}>Reopen approved timesheet</button>
            </fieldset>}
        </>}
    </section>}
    {v.state.status==='Approved' && hasApprovedWorkCorrectionInspection() && <section aria-label="Timesheet reopen history">
        <button type="button" disabled={lease.waiting} onClick={readReopen}>Read timesheet reopen receipt</button>
        {retryReopen && <button type="button" disabled={lease.waiting} onClick={()=>saveReopen(true)}>Retry the same timesheet reopen request</button>}
        {reopenReceipt?.instanceId===v.id && <article aria-label="Recorded timesheet reopen receipt">
            <p>Reopened · {reopenReceipt.activeRole} · {reopenReceipt.createdAt}</p><p>{reopenReceipt.reason}</p>
            <p>Operation {reopenReceipt.operationId}</p>
        </article>}
    </section>}
 <TimesheetWithdrawalControl key={v.id+':'+v.state.sequence} page={page} disabled={lease.waiting} onWithdraw={withdraw}/>{v.stageReminders?.map(r=><p key={r.stage}>Stage {r.stage+1} reminder delivered {r.deliveredAt}{r.readAt ? ` · Read ${r.readAt}` : ''}</p>)}{v.overdueDeliveries?.map(d=><p key={d.stage}>Overdue stage {d.stage+1} · Due {d.dueAt} · {d.status} · Delivery attempts {d.attempts}</p>)}
 {canDecide && <fieldset disabled={lease.waiting || lease.phase === 'uncertain'}><legend>Decision for your named current stage</legend>
    <ReviewReason label="Work approval decision reason" value={reason} onChange={setReason}/>
    <div className="mt-3 flex flex-wrap gap-y-2">
        <button disabled={!reason.trim()} onClick={() => decide('Approved')}>Approve current work stage</button>
        <button disabled={!reason.trim()} onClick={() => decide('Rejected')}>Reject current work stage</button>
    </div>
 </fieldset>}
 <CanonicalDelegationEvidence bindings={v.delegations} transitions={v.transitions}/><section aria-label="Immutable work stage history">{v.transitions.map(t => <article key={t.id} aria-label={`Work stage decision ${t.sequence}`}><p>Stage {t.stage + 1} · {t.decision} · {t.activeRole} · {t.createdAt}</p><p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{t.reason} · Recorded outcome {t.outcome.status}</p></article>)}</section>{v.notificationFailures.map(f => <p key={f.sequence} role="status">Informational notification unavailable for decision {f.sequence}; the valid work outcome remains recorded. {f.code}</p>)}<details><summary>Audit references</summary><p>Instance {v.id} · Work {v.timesheetId} · Submission {v.submissionId} · Source {v.sourceToken} · Policy {v.policy.id}</p>{v.policy.stages.map((s, i) => <p key={i}>Stage {i + 1} · Named account {s.userId} · Role {s.role}</p>)}</details></article>}
 {receipt && <article ref={recorded} tabIndex={-1} aria-label="Recorded work stage receipt" className="rounded border p-3 focus:outline focus:outline-primary"><p>Decision {receipt.sequence} · Stage {receipt.stage + 1} · {receipt.decision} · Recorded outcome {receipt.outcome.status}</p><p>{receipt.reason} · {receipt.createdAt}</p><p>This is a retained receipt; reload for current state.</p></article>}</section>;
};
export const GovernedWorkApprovals = () => <><WorkApprovalPolicyEditor /><WorkReopenPolicyEditor /><GovernedWorkApprovalInbox /></>;
export const CanonicalApprovalInbox = () => {
    const [rows, setRows] = useState<CanonicalWorkNotice[]>([]), [next, setNext] = useState<string | null>(null), lease = useApprovalLease(() => { setRows([]); setNext(null); });
    const load = (after: string | null = null) => lease.run('inbox', false, async (c, live) => {
        if (!after) {
            setRows([]);
            setNext(null);
        }
        const out = await workApprovals.inbox(after, c);
        if (live()) {
            setRows(v => after ? [...v, ...out.notifications] : out.notifications);
            setNext(out.nextAfter);
        }
    });
    const read = (n: CanonicalWorkNotice) => lease.run('inbox', true, async (c, live) => { const out = await workApprovals.read(n, c); if (live()) {
        setRows(v => v.map(r => r.id === out.id ? out : r));
        lease.setNotice('Your in-app acknowledgement is recorded.');
    } });
    if (!captureWorkApprovalContext('inbox'))
        return null;
    return (
        <section aria-label="Canonical work approval notifications" className="my-4 rounded-xl border p-4 space-y-3">
            <h2 className="text-base font-semibold text-heading">My governed work notifications</h2>
            <p>These notices are for your account in the selected legal entity. Check the current record before acting. Marking a notice as read only records your acknowledgement.</p>
            <button disabled={lease.waiting} onClick={() => void load()}>Load my governed notifications</button>
            {next && <button disabled={lease.waiting || lease.phase !== 'ready'} onClick={() => void load(next)}>More governed notifications</button>}
            {lease.notice && <p role="status">{lease.notice}</p>}
            {lease.phase === 'ready' && rows.length === 0 && <p role="status">No governed notifications for this account in the selected legal entity.</p>}
            {rows.map(n => !('kind' in n)
                ? <WorkNoticeCard key={n.id} notice={n} disabled={lease.waiting || lease.phase !== 'ready'} acknowledge={() => void read(n)} />
                : <article key={n.id} aria-label={`Governed notification ${n.id}`} className="rounded border p-3"><h3>{'reminder' in n && n.reminder ? 'Reminder - ' : ''}{n.title}</h3><p>{n.body}</p><p>{n.eventKey} · {n.policyClass} · {n.locale} · {n.createdAt}</p><p>Recipient reasons: {n.reasons.join(', ')} · In-app {n.channelDecision} · {n.readAt ? 'Read ' + n.readAt : 'Unread'}</p>{'kind'in n&&n.kind==='milestone-billing-eligibility'?<p>Milestone {n.milestoneId} · Approval instance {n.instanceId} · Delivery {n.deliveryStatus}</p>:'kind'in n&&(n.kind==='budget-approval'||n.kind==='purchase-order-review'||n.kind==='contract-term-review'||n.kind==='tm-valuation-policy-review')?<p>{n.sourceType==='PurchaseOrder'?'Purchase order':n.sourceType==='ContractTerms'?'Contract revision':n.sourceType==='TmValuationPolicy'?'Valuation policy':n.sourceType} {n.sourceId} &middot; {n.kind==='purchase-order-review'?'Release proposal':n.kind==='contract-term-review'?'Term proposal':n.kind==='tm-valuation-policy-review'?'Policy proposal':'Budget proposal'} {n.draftId}</p>:'kind'in n&&n.kind==='commercial-approval-prompt'?<p>Commercial proposal {n.candidateId} &middot; Pre-submission request</p>:'kind'in n&&n.kind==='integration-alert'?<p>Provider {n.provider === 'graph_email' ? 'Graph Email' : n.provider === 'graph_teams' ? 'Graph Teams' : 'HTTPS finance'} &middot; Incident {n.eventId}</p>:'kind'in n&&n.kind==='assignment-effective'?<p>Assignment {n.assignmentId} &middot; Accepted in-app delivery {n.deliveryStatus}</p>:'kind'in n&&n.kind==='invoice-action'?<p>Invoice batch {n.batchId} · Action required</p>:'kind'in n&&n.kind==='retainer-risk'?<p>Retainer version {n.versionId} · {n.startsOn} through {n.endsOn} · {n.metric}</p>:'kind'in n&&n.kind==='purchase-order-risk'?<p>Purchase order {n.orderId} · {n.metric}</p>:'kind'in n&&n.kind==='monthly-margin-risk'?<p>Engagement {n.engagementId} · {n.monthStart.slice(0,7)} · Margin below approved threshold</p>:'kind'in n&&n.kind==='fixed-fee-risk'?<p>Engagement {n.engagementId} · {n.metric==='effort'?'Delivery hours':'Labor cost'} warning</p>:'kind'in n&&n.kind==='invoice-export'?<p>Invoice batch {n.batchId} · Delivery {n.deliveryStatus}</p>:'kind'in n&&n.kind==='invoice-reversal-decision'&&n.reasons.every(reason=>reason==='affected_worker')?<p>Invoice correction review {n.instanceId}</p>:'kind'in n&&(n.kind==='invoice-reversal-review'||n.kind==='invoice-reversal-decision')?<ReversalDecisionPanel id={n.instanceId} batchId={n.batchId}/>:'kind'in n&&n.kind==='invoice-batch-approval'?<p>Invoice batch {n.batchId} · Approval instance {n.instanceId}</p>:'kind'in n&&n.kind==='tm-billing-eligibility'?<p>Billing eligibility · Snapshot {n.snapshotId}</p>:'kind'in n&&n.kind==='commercial-candidate-approval'?<p>Commercial candidate {n.candidateId} · Approval instance {n.instanceId}</p>:'kind'in n&&n.kind==='leave-approval'?<p>Leave {n.requestId} · Revision {n.revision} · Approval instance {n.instanceId} · Accepted in-app delivery {n.deliveryStatus}</p>:'kind'in n&&(n.kind==='assignment-approval'||n.kind==='assignment-creation-approval')?<p>{n.kind==='assignment-creation-approval'?'Creation request for reserved assignment':'Assignment'} {n.assignmentId} · Approval instance {n.instanceId} · Accepted in-app delivery {n.deliveryStatus}</p>:<p>Work period {n.periodId} · Accepted in-app delivery {n.deliveryStatus}</p>}{!n.readAt && <button disabled={lease.waiting || lease.phase === 'uncertain'} onClick={() => void read(n)}>Mark governed notification read {n.id}</button>}</article>)}
        </section>
    );
};


function ReversalDecisionPanel({id,batchId}:{id:string;batchId:string}) {
  const [source,setSource]=useState<ReversalInspection|null>(null);
  const [choice,setChoice]=useState<'Approved'|'Rejected'|''>('');
  const [reason,setReason]=useState('');
  const clear=()=>{setSource(null);setReason('');setChoice('');};
  const lease=useApprovalLease(clear);
  const inspect=()=>lease.run('inbox',false,async(c,live)=>{
    clear();
    const result=await workApprovals.reversalReview(id,batchId,c);
    if(live())setSource(result);
  });
  const decide=()=>source?.canDecide && choice && reason.trim().length>=3 && lease.run('inbox',true,async(c,live)=>{
    const input={source,decision:choice,reason:reason.trim()};
    clear();
    const result=await workApprovals.reversalReview(id,batchId,c,input);
    if(live())setSource(result);
  });
  return <section aria-label="Reversal review evidence">
    <p>{source?.kind ?? 'Invoice correction'} review {id} · Invoice batch {batchId}</p>
    <button type="button" disabled={lease.waiting} onClick={()=>void inspect()}>Inspect reversal evidence</button>
    {lease.notice && <p role="status">{lease.notice}</p>}
    {source && <div>
      <p>Requested {source.kind ?? 'full reversal'} of {source.currency} {source.amount} · {source.requestReason}</p>
      <p>Line {source.lineId} · Original export {source.artifactId} · SHA-256 {source.sha256}</p>
      <p>{source.externalReference ? 'Downstream confirmation '+source.externalReference : 'Awaiting downstream confirmation'}</p>
      <p>Policy {source.policyId} · Review {source.status} · {source.decisions.length} of {source.stageCount} decisions recorded</p>
      <ol>{source.decisions.map(d=><li key={d.id}>Stage {d.sequence} · {d.decision} · {d.activeRole} {d.actorId} · {d.reason}</li>)}</ol>
      {source.canDecide && <fieldset disabled={lease.waiting}>
        <label>Reversal decision <select aria-label="Reversal decision" value={choice} onChange={e=>setChoice(e.target.value as typeof choice)}>
          <option value="">Choose a decision</option><option>Approved</option><option>Rejected</option>
        </select></label>
        <label>Reversal decision reason <input aria-label="Reversal decision reason" value={reason} maxLength={1000} onChange={e=>setReason(e.target.value)}/></label>
        <button type="button" disabled={!choice||reason.trim().length<3} onClick={()=>void decide()}>Record reversal decision</button>
      </fieldset>}
    </div>}
  </section>;
}
