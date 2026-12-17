import {useEffect, useId, useRef, useState} from 'react';
import {Link} from 'react-router-dom';
import {isFridayWorkWeek} from '../../shared/own-work-actions.mjs';
import {validCapacityRange} from '../../shared/worker-capacity.mjs';
import {ApiClientError} from '../services/apiClient';
import {authService} from '../services/authService';
import {savedWorkWeekPath} from '../services/ownWorkActions';
import {
  captureOwnWorkContext, isOwnWorkContextCurrent, ownWorkPlanningService, type OwnWorkContext, type OwnWorkPage,
} from '../services/ownWorkPlanning';
import {hasPermission} from '../services/permissions';
import {AssignmentVersions} from './AssignmentVersions';
import {GovernedActualWork} from './GovernedActualWork';
import {OwnPeriodCapacity} from './OwnPeriodCapacity';
import {WorkSubmissionHistory} from './WorkSubmissionHistory';

type Cursors = {afterAssignment?: string; beforeWork?: string};
const dateInput = 'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-base font-normal sm:text-sm';

export function OwnWorkPlanning() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState<OwnWorkPage | null>(null);
  const [assignment, setAssignment] = useState<string | null>(null);
  const [work, setWork] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const generation = useRef(0);
  const owner = useRef<OwnWorkContext | null>(null);
  const ownerKey = useRef<string | null>(null);
  const cursors = useRef<Cursors>({});
  const hint = useId();

  useEffect(() => {
    const clear = () => {
      ++generation.current;
      owner.current = null;
      ownerKey.current = null;
      cursors.current = {};
      setPage(null);
      setAssignment(null);
      setWork(null);
      setFrom('');
      setTo('');
      setBusy(false);
      setNotice('Access or scope changed. Load your period again.');
    };
    const check = () => {
      if (owner.current && !isOwnWorkContextCurrent(owner.current)) clear();
    };
    const events = ['workos:organization-scope-switch-requested', 'workos:organization-scope-changed'];
    events.forEach(e => window.addEventListener(e, clear));
    window.addEventListener('storage', check);
    window.addEventListener('focus', check);
    return () => {
      ++generation.current;
      events.forEach(e => window.removeEventListener(e, clear));
      window.removeEventListener('storage', check);
      window.removeEventListener('focus', check);
    };
  }, []);

  const valid = validCapacityRange(from, to);
  const invalidRange = Boolean(from && to && !valid);
  const load = async (next: Cursors = {}) => {
    if (!valid || busy) return;
    const request = ++generation.current;
    const context = captureOwnWorkContext(() => request === generation.current);
    owner.current = context;
    setBusy(true);
    setPage(null);
    setAssignment(null);
    setWork(null);
    setNotice('');
    try {
      const result = await ownWorkPlanningService.load({
        startsOn: from, endsOn: to, ...next, expectedOwnerKey: ownerKey.current ?? undefined,
      }, context);
      if (request !== generation.current) return;
      ownerKey.current = result.ownerKey;
      cursors.current = next;
      setPage(result);
    } catch (error) {
      if (request !== generation.current) return;
      ownerKey.current = null;
      cursors.current = {};
      setNotice(error instanceof ApiClientError && error.status === 409
        ? 'Your linked worker or scope changed. Confirm your account and load the period again.'
        : 'We could not load this period. Check your account and scope, then try again.');
    } finally {
      if (request === generation.current) setBusy(false);
    }
  };

  const change = (which: 'from' | 'to', value: string) => {
    if (which === 'from') setFrom(value);
    else setTo(value);
    setPage(null);
    setAssignment(null);
    setWork(null);
    setNotice('');
    cursors.current = {};
  };

  if (!captureOwnWorkContext()) return null;
  const canSubmit = hasPermission(authService.getCurrentUser(), 'timesheets.submit');
  return <section aria-label="My authoritative period"
    className="my-5 min-w-0 space-y-4 rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-sm [overflow-wrap:anywhere] sm:p-6 [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-2 [&_:focus-visible]:outline-heading">
    <div>
      <h2 className="text-lg">Capacity and work</h2>
      <p>Review availability, saved timesheets and assignments for your linked worker record.</p>
    </div>
    <form onSubmit={e => { e.preventDefault(); void load(); }}>
      <fieldset disabled={busy} className="grid min-w-0 items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <legend className="sr-only">Choose a period</legend>
        <label className="min-w-0 font-semibold text-heading">My period starts
          <input className={dateInput} aria-describedby={hint} type="date" required value={from} onChange={e => change('from', e.target.value)}/>
        </label>
        <label className="min-w-0 font-semibold text-heading">My period ends
          <input className={dateInput} aria-describedby={hint} aria-invalid={invalidRange} type="date" required value={to} onChange={e => change('to', e.target.value)}/>
        </label>
        <button type="submit" className="btn-primary min-h-11" disabled={!valid}>Load my period</button>
      </fieldset>
      <p id={hint} role="status" className={invalidRange ? 'mt-2 text-red-800' : 'mt-2 text-xs'}>
        {invalidRange && to < from ? 'Choose an end date on or after the start date.'
          : invalidRange ? 'Select a valid period of 366 days or fewer.' : 'Choose up to 366 days, including both dates.'}
      </p>
    </form>
    {busy && <p role="status">Loading your period…</p>}
    {notice && <p role="status">{notice}</p>}
    {page && <>
      <p role="status" className="flex flex-wrap justify-between gap-2 border-t border-slate-200 pt-4">
        <strong className="text-heading">{page.worker.name} · {page.worker.code} · {page.worker.status}</strong>
        <span className="tabular-nums">{page.startsOn} – {page.endsOn}</span>
      </p>
      <OwnPeriodCapacity capacity={page.capacity}/>
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base">My saved work periods</h3>
          {canSubmit && <Link className="font-semibold text-primary underline" to="/timesheets">Open timesheets</Link>}
        </div>
        <p>Only approved, included work counts toward actual utilization.</p>
        <ul aria-label="My saved work periods" className="divide-y divide-slate-200">
          {page.workPeriods.map(w => <li key={w.id} className="space-y-2 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-semibold text-heading">Work ending {w.weekEnding} · Current state: {w.status}</p>
                <p>{w.retainedSubmissionSequence
                  ? 'Latest retained submission ' + w.retainedSubmissionSequence + ' · ' + (w.retainedDecisionStatus ?? 'No retained decision')
                  : 'No retained submission or decision history recorded.'}</p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {canSubmit && (w.status === 'Draft' || w.status === 'Rejected') && isFridayWorkWeek(w.weekEnding) &&
                  <Link className="btn-primary inline-flex min-h-11 items-center" to={savedWorkWeekPath(w.weekEnding)}>
                    {w.status === 'Rejected' ? 'Correct rejected timesheet' : 'Continue draft timesheet'} for {w.weekEnding}
                  </Link>}
                <button type="button" aria-expanded={work === w.id} className="btn-secondary min-h-11"
                  onClick={() => { setWork(work === w.id ? null : w.id); setAssignment(null); }}>
                  {work === w.id ? 'Hide' : 'View'} history<span className="sr-only"> for {w.weekEnding}</span>
                </button>
              </div>
            </div>
            {work === w.id && <WorkSubmissionHistory key={page.ownerKey + w.id} timesheetId={w.id} expectedEmployeeId={page.worker.id}/>}
          </li>)}
        </ul>
        {!page.workPeriods.length && <p>No saved work periods on this page.</p>}
        {page.nextWork && <button className="btn-secondary min-h-11" onClick={() => void load({...cursors.current, beforeWork: page.nextWork!})}>Older own work periods</button>}
      </section>
      <GovernedActualWork mode="own" period={{workerId: page.worker.id, ownerKey: page.ownerKey,
        startsOn: page.startsOn, endsOn: page.endsOn, capacityToken: page.capacity.sourceToken}}/>
      <section className="space-y-3">
        <h3 className="text-base">My assignments overlapping this period</h3>
        <p>Showing {page.assignments.length} {page.assignments.length === 1 ? 'record' : 'records'} on this page. Quantities cover the recorded assignment dates.</p>
        <ul aria-label="My period assignments" className="divide-y divide-slate-200">
          {page.assignments.map(a => <li key={a.id} className="space-y-2 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-semibold text-heading">{a.projectName} · {a.projectCode} · {a.snapshot.role ?? 'No role recorded'}</p>
                <p>{a.snapshot.quantityExact}{a.snapshot.quantityUnit === 'hours' ? 'h total' : '%'} · {a.snapshot.startsOn}–{a.snapshot.endsOn} · {a.snapshot.status} · {a.snapshot.billable ? 'Billable within recorded source' : 'Non-billable'}</p>
                <p>{a.versionId ? 'Tracked assignment version ' + a.sequence : 'Assignment history before tracking is not recorded.'}</p>
              </div>
              <button className="btn-secondary min-h-11" aria-expanded={assignment === a.id}
                onClick={() => { setAssignment(assignment === a.id ? null : a.id); setWork(null); }}>
                {assignment === a.id ? 'Hide assignment' : 'Inspect my assignment'}<span className="sr-only"> {a.id}</span>
              </button>
            </div>
            {assignment === a.id && <AssignmentVersions key={page.ownerKey + a.id} assignmentId={a.id} expectedEmployeeId={page.worker.id} readOnly onClose={() => setAssignment(null)}/>}
          </li>)}
        </ul>
        {!page.assignments.length && <p>No assignment records on this page.</p>}
        {page.nextAssignment && <button className="btn-secondary min-h-11" onClick={() => void load({...cursors.current, afterAssignment: page.nextAssignment!})}>Next own assignments</button>}
      </section>
      {(cursors.current.afterAssignment || cursors.current.beforeWork) &&
        <button className="btn-secondary min-h-11" onClick={() => void load()}>First own period pages</button>}
    </>}
  </section>;
}
