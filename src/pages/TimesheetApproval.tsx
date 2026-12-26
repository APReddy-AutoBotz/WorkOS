import { BulkApprovalRecovery, type DecisionResult } from '../components/BulkApprovalRecovery';
import {ROUTE_ROLES} from '../services/accessControl';
import {hasPermission} from '../services/permissions';
import {buildTimesheetCsv} from '../lib/timesheetCsv';
import {downloadCsvText} from '../lib/csv';
import {timesheetApprovalCsvFilename, timesheetApprovalMatchesSearch} from '../../shared/timesheet-approval-csv.mjs';
import {ApiClientError, getToken, getOrganizationScope} from '../services/apiClient';
import {WorkCategory} from '../components/WorkCategory';
import {WorkSourceIdentity} from '../components/WorkSourceIdentity';
import {WorkCaptureWarnings} from '../components/WorkCaptureWarnings';
import {WorkSubmissionHistory} from '../components/WorkSubmissionHistory';
import { WorkSubmissionAssurance } from '../components/WorkSubmissionAssurance';
import { TerminologyRevision } from '../config/RuntimeTerminology';
import { useContext, useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } from 'react';
import { PageHeader } from '../components/ui/PageHeader';
import { Badge } from '../components/ui/Badge';
import { timesheetService, adminService } from '../services/api';
import type {ApprovalCursor, ApprovalDeskExportFilters, ApprovalDeskQuery, ApprovalDeskStatus} from '../services/api';
import { authService } from '../services/authService';
import { TimesheetSummary, Employee, Project, Allocation } from '../types';
import { filterEmployeesByOrgVisibility } from '../services/orgChart';
import {
  CheckCircle2,
  XCircle,
  Clock,
  Search,
  Download,
  AlertTriangle,
  X,
  ChevronRight,
  Layers,
  Inbox
} from 'lucide-react';
import { cn } from '../lib/utils';
import {canonicalHours} from '../../shared/work-hours.mjs';
const formatHours=(value:number)=>`${canonicalHours(value)}h`;

import { termTitle } from '../config/terminology';
const sheetKey = (sheet: TimesheetSummary) => sheet.id || `${sheet.employeeId}:${sheet.weekEnding}`;
type BulkAttempt = Pick<TimesheetSummary, 'employeeId' | 'employeeName' | 'weekEnding'> & {key: string; outcome: string};
const reviewChanged = (error: unknown) => error instanceof ApiClientError && error.code === 'WORK_REVIEW_VERSION_CHANGED';
const noLongerPending = (error: unknown) => error instanceof ApiClientError &&
  error.status === 422 && error.code === 'WORK_REVIEW_NO_LONGER_PENDING';

function approvalContext() {
  const user = authService.getCurrentUser();
  const scope = getOrganizationScope();
  return JSON.stringify([getToken(), user?.id, user?.role, user?.permissionRole, scope?.organizationId, scope?.legalEntityId]);
}
export const TimesheetApproval = () => {
  useContext(TerminologyRevision);
  const [stale, setStale] = useState(false);
  const invalidate = useCallback(() => setStale(true), []);
  if (stale) return (
    <div role="status" className="p-6">
      <p>The approval view closed because your account, role or organization scope changed.</p>
      <button className="btn-secondary mt-3" onClick={() => window.location.reload()}>Reload approvals</button>
    </div>
  );
  return <ApprovalWorkspace invalidate={invalidate} />;
};

function ApprovalWorkspace({invalidate}: {invalidate: () => void}) {
  const [timesheets, setTimesheets] = useState<TimesheetSummary[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [allocations, setAllocations] = useState<Allocation[]>([]);
  const [loadedFilter, setLoadedFilter] = useState<{query:ApprovalDeskQuery; localDemo?:true} | null>(null);
  const [weekOptions, setWeekOptions] = useState<string[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const returnButton = useRef<HTMLButtonElement>(null);
  const correctionDialog = useRef<HTMLDialogElement>(null);
  const correctionButton = useRef<HTMLButtonElement>(null);
  const [rejectionTarget, setRejectionTarget] = useState<TimesheetSummary | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [rejectionError, setRejectionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [preview, setPreview] = useState<TimesheetSummary[] | null>(null);
  const [results, setResults] = useState<DecisionResult[]>([]);
  const [recovery, setRecovery] = useState<BulkAttempt[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [needsReload, setNeedsReload] = useState(false);
  const reloadButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (needsReload && !recovery) reloadButton.current?.focus();
  }, [needsReload, recovery]);
  const decisionLock = useRef(false);
  const user = authService.getCurrentUser();

  const [owner] = useState(approvalContext);
  const live = useRef(true);
  const activeExport = useRef<AbortController | null>(null);
  const exportSelection = useRef(0);
  const observedExportSelection = exportSelection.current;
  const invalidateExport = () => {
    exportSelection.current += 1;
    activeExport.current?.abort();
  };
  const [exporting, setExporting] = useState(false);
  const cancel = useCallback(() => {
    live.current = false;
    activeExport.current?.abort();
    invalidate();
  }, [invalidate]);

  const isCurrent = useCallback(() => {
    if (!live.current) return false;
    if (owner === approvalContext()) return true;
    cancel();
    return false;
  }, [cancel, owner]);

  useEffect(() => {
    live.current = true;
    const check = () => { isCurrent(); };
    window.addEventListener('storage', check);
    window.addEventListener('focus', check);
    window.addEventListener('workos:organization-scope-switch-requested', cancel);
    window.addEventListener('workos:organization-scope-changed', check);
    return () => {
      live.current = false;
      activeExport.current?.abort();
      activeExport.current = null;
      window.removeEventListener('storage', check);
      window.removeEventListener('focus', check);
      window.removeEventListener('workos:organization-scope-switch-requested', cancel);
      window.removeEventListener('workos:organization-scope-changed', check);
    };
  }, [cancel, isCurrent]);

  // Filter states
  const [searchQuery, setSearchQuery] = useState('');
  const [projectQuery, setProjectQuery] = useState('');
  const [weekFilter, setWeekFilter] = useState('All Weeks');
  const [statusFilter, setStatusFilter] = useState<ApprovalDeskStatus>('Submitted');
  const selectedWeek = weekFilter === 'All Weeks' ? undefined : weekFilter;
  const query = useMemo<ApprovalDeskQuery>(() => ({
    status:statusFilter, week:selectedWeek, workerSearch:searchQuery, projectSearch:projectQuery,
  }), [statusFilter, selectedWeek, searchQuery, projectQuery]);
  const changingFilter = loadedFilter?.query !== query;
  const [nextCursor, setNextCursor] = useState<ApprovalCursor | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const pageRequest = useRef<AbortController | null>(null);
  const firstNewRow = useRef<number | null>(null);
  const queueBody = useRef<HTMLTableSectionElement>(null);
  const queueHeading = useRef<HTMLHeadingElement>(null);

  const loadFirstPage = useCallback(async (signal?: AbortSignal) => {
    if (!isCurrent()) return false;
    const page = await timesheetService.getApprovalDesk(query, null, signal);
    if (signal?.aborted || !isCurrent()) return false;
    if (page.localDemo) {
      setEmployees(page.directory.employees);
      setProjects(page.directory.projects);
      setAllocations(page.directory.allocations);
    }
    setTimesheets(page.rows);
    setWeekOptions(page.weeks);
    setNextCursor(page.nextCursor);
    setLoadedFilter({query, localDemo:page.localDemo});
    return true;
  }, [query, isCurrent]);

  useEffect(() => {
    const controller = new AbortController();
    const load = () => loadFirstPage(controller.signal).catch(() => {
      if (!controller.signal.aborted && isCurrent()) setLoadFailed(true);
    });
    const timer = query.workerSearch || query.projectSearch ? window.setTimeout(load, 220) : undefined;
    if (timer === undefined) void load();
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      pageRequest.current?.abort();
    };
  }, [loadFirstPage, query, isCurrent]);

  const filteredTimesheets = useMemo(() => {
    if (changingFilter) return [];
    if (!loadedFilter?.localDemo) return timesheets;
    const employeesById = new Map<string, Employee>(employees.map(employee => [employee.id, employee]));
    const scopedEmployeeIds = new Set(filterEmployeesByOrgVisibility({
      user,
      employees,
      allocations,
      projects,
    }).map(employee => employee.id));

    return timesheets.map(ts => ({...ts, employeeName: employeesById.get(ts.employeeId)?.name ?? ts.employeeName})).filter(ts => {
      // Role-based visibility
      if (user?.role === 'CountryDirector' || user?.role === 'TeamLead') {
        if (!scopedEmployeeIds.has(ts.employeeId)) return false;
      }

      if (user?.role === 'ProjectManager') {
        const managedProjects = projects.filter(p =>
          p.managerId === user.id || p.managerId === user.employeeId || p.managerName === user.name
        );
        const managedProjectIds = new Set(managedProjects.map(p => p.id));

        const hasManagedProject = ts.entries.some(entry => {
          if (entry.workType !== 'Project Work' || !entry.projectId) return false;
          return managedProjectIds.has(entry.projectId);
        });
        if (!hasManagedProject) return false;
      }

      const matchesWeek = weekFilter === 'All Weeks' || ts.weekEnding === weekFilter;
      const matchesStatus = statusFilter === 'All' || ts.status === statusFilter;
      return matchesWeek && matchesStatus && timesheetApprovalMatchesSearch(ts,searchQuery,projectQuery);
    });
  }, [timesheets, employees, allocations, projects, searchQuery, projectQuery, weekFilter, statusFilter, user, changingFilter, loadedFilter]);

  const selectedTimesheet = filteredTimesheets.find(t => `${t.employeeId}:${t.weekEnding}` === selectedId);
  const submittedFilteredTimesheets = filteredTimesheets.filter(ts => ts.status === 'Submitted');

  useEffect(() => {
    if (!selectedId) return;
    detailHeading.current?.focus({preventScroll: true});
    detailHeading.current?.scrollIntoView({block: 'nearest'});
  }, [selectedId]);

  useLayoutEffect(() => {
    const dialog = correctionDialog.current;
    if (!dialog || !rejectionTarget) return;
    dialog.showModal();
    dialog.querySelector('textarea')?.focus();
    return () => dialog.close();
  }, [rejectionTarget]);

  const closeDetails = () => {
    setSelectedId(null);
    returnButton.current?.focus();
  };

  const refreshTimesheets = async () => {
    invalidateExport();
    return loadFirstPage();
  };

  const loadMore = async () => {
    if (pageRequest.current || !nextCursor || changingFilter || activeExport.current ||
        decisionLock.current || preview || rejectionTarget || needsReload || !isCurrent()) return;
    const controller = new AbortController();
    pageRequest.current = controller;
    setLoadingMore(true);
    invalidateExport();
    setSelectedId(null);
    try {
      const page = await timesheetService.getApprovalDesk(query, nextCursor, controller.signal);
      if (controller.signal.aborted || !isCurrent()) return;
      firstNewRow.current = filteredTimesheets.length;
      setTimesheets(previous => [...previous, ...page.rows]);
      setNextCursor(page.nextCursor);
    } catch {
      if (!controller.signal.aborted && isCurrent()) {
        setTimesheets([]);
        setNextCursor(null);
        setLoadFailed(true);
      }
    } finally {
      pageRequest.current = null;
      if (!controller.signal.aborted && isCurrent()) setLoadingMore(false);
    }
  };

  useLayoutEffect(() => {
    if (loadingMore || firstNewRow.current === null) return;
    const row = queueBody.current?.rows.item(firstNewRow.current)?.querySelector('button');
    firstNewRow.current = null;
    (row ?? queueHeading.current)?.focus();
  }, [loadingMore]);

  const runDecision = async (operation: () => Promise<void>) => {
    if (decisionLock.current || needsReload || !isCurrent()) return;
    decisionLock.current = true;
    setBusy(true);
    setResults([]);
    setActionNotice('');
    try {
      await operation();
    } catch (error) {
      if (isCurrent()) {
        setRejectionTarget(null);
        setNeedsReload(true);
        setActionNotice(noLongerPending(error) ? 'This timesheet is no longer awaiting review. Reload approvals and choose All Statuses to check the outcome.' :
          reviewChanged(error) ? 'This timesheet changed after you reviewed it. Reload approvals and review the revised work.' :
          'The latest decision status could not be confirmed. Reload approvals before retrying.');
      }
    } finally {
      decisionLock.current = false;
      if (isCurrent()) setBusy(false);
    }
  };

  const handleApprove = async (ts: TimesheetSummary) => {
    if (!isCurrent()) return;
    if (ts.status !== 'Submitted') {
      setActionNotice('Only submitted timesheets can be approved.');
      return;
    }
    await timesheetService.approve(
      ts.id || `${ts.employeeId}:${ts.weekEnding}`,
      undefined, isCurrent, ts.writeToken
    );
    if (!await refreshTimesheets() || !isCurrent()) return;
    setActionNotice(`Approved ${ts.employeeName}'s timesheet for ${ts.weekEnding}.`);
    if (selectedId === `${ts.employeeId}:${ts.weekEnding}`) setSelectedId(null);
  };

  const openRejectModal = (ts: TimesheetSummary) => {
    if (!isCurrent()) return;
    if (ts.status !== 'Submitted') {
      setActionNotice('Only submitted timesheets can be sent back for correction.');
      return;
    }
    setRejectionTarget(ts);
    setRejectionReason(ts.rejectionReason || ts.rejectionNote || '');
    setRejectionError('');
  };

  const closeRejectModal = () => {
    correctionDialog.current?.close();
    correctionButton.current?.focus();
    setRejectionTarget(null);
    setRejectionReason('');
    setRejectionError('');
  };

  const confirmReject = async () => {
    if (!isCurrent() || !rejectionTarget) return;
    const remark = rejectionReason.trim();
    if (!remark) {
      setRejectionError('A rejection reason is required before sending this timesheet back.');
      return;
    }
    await timesheetService.reject(rejectionTarget.id || `${rejectionTarget.employeeId}:${rejectionTarget.weekEnding}`, remark, isCurrent, rejectionTarget.writeToken);
    if (!await refreshTimesheets() || !isCurrent()) return;
    setActionNotice(`Rejected ${rejectionTarget.employeeName}'s timesheet for ${rejectionTarget.weekEnding}.`);
    if (selectedId === `${rejectionTarget.employeeId}:${rejectionTarget.weekEnding}`) setSelectedId(null);
    closeRejectModal();
  };

  const readBulkResults = async (attempts: BulkAttempt[]): Promise<DecisionResult[]> => {
    const latest = await timesheetService.getReviewedApprovalRows(
      attempts.map(item => item.key), isCurrent, loadedFilter?.localDemo === true
    );
    if (!isCurrent()) return [];
    const byKey = new Map(latest.map(row => [sheetKey(row), row]));
    return attempts.map(({key, employeeId, employeeName, weekEnding, outcome}) => {
      const current = byKey.get(key);
      if (current && (current.employeeId !== employeeId || current.weekEnding !== weekEnding)) {
        throw new Error('The reviewed record no longer matches this week.');
      }
      return {key, label: current ? `${employeeName} · ${weekEnding}` : 'Timesheet outside current view',
        status: current?.status ?? 'Unavailable', outcome};
    });
  };

  const handleBulkApprove = async () => {
    if (!isCurrent()) return;
    if (!preview?.length) return;
    const selection = preview;
    setPreview(null);
    const decisionOutcomes = new Map<string, string>();
    for (let offset = 0; offset < selection.length; offset += 4) {
      if (!isCurrent()) return;
      const batch = selection.slice(offset, offset + 4);
      const outcomes = await Promise.allSettled(batch.map(ts => timesheetService.approve(sheetKey(ts), undefined, isCurrent, ts.writeToken)));
      outcomes.forEach((outcome, index) => {
        const message = outcome.status === 'fulfilled' ? 'Decision acknowledged' :
          noLongerPending(outcome.reason) ? 'No longer awaiting review' :
          reviewChanged(outcome.reason) ? 'Work changed. Review the revised timesheet.' :
          outcome.reason instanceof ApiClientError && outcome.reason.status === 403 ? 'Approval denied' : 'No acknowledgement';
        decisionOutcomes.set(sheetKey(batch[index]), message);
      });
    }
    if (!isCurrent()) return;
    const attempts = selection.map(ts => ({
      key: sheetKey(ts), employeeId: ts.employeeId, employeeName: ts.employeeName, weekEnding: ts.weekEnding,
      outcome: decisionOutcomes.get(sheetKey(ts)) ?? 'No acknowledgement',
    }));
    setSelectedId(null);
    let rows: DecisionResult[];
    try {
      if (!await refreshTimesheets() || !isCurrent()) return;
      rows = await readBulkResults(attempts);
      if (!isCurrent()) return;
    } catch {
      if (isCurrent()) {
        // No stale queue, decision controls or entry details during reconciliation.
        setTimesheets([]);
        setRecovery(attempts);
        setNeedsReload(true);
      }
      return;
    }
    setResults(rows);
    const approved = rows.filter(row => row.status === 'Approved').length;
    setActionNotice(`Bulk review complete. ${approved} of ${rows.length} timesheets currently approved.`);
  };

  const canExport = loadedFilter?.localDemo || hasPermission(user,'reports.export');
  const handleExport = async () => {
    if (!canExport || activeExport.current || pageRequest.current || changingFilter
      || observedExportSelection !== exportSelection.current || !isCurrent()) return;
    const scope = getOrganizationScope();
    if (!scope && !loadedFilter?.localDemo) return;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && isCurrent();
    activeExport.current = controller;
    setExporting(true);
    setActionNotice('');
    try {
      const inspected = await buildTimesheetCsv(filteredTimesheets, controller.signal);
      if (!current()) return;
      if (loadedFilter?.localDemo) {
        const url = URL.createObjectURL(inspected.blob);
        try {
          const link = document.createElement('a');
          link.href = url;
          link.download = timesheetApprovalCsvFilename(new Date().toISOString().slice(0,10));
          link.click();
        } finally {
          URL.revokeObjectURL(url);
        }
        adminService.logAction('Export','Timesheet Governance', 'Exported ' + inspected.rowCount + ' timesheet approval rows from current filter scope');
      } else if (scope) {
        const filters: ApprovalDeskExportFilters = {status:statusFilter, week:selectedWeek ?? null,
          workerSearch:searchQuery, projectSearch:projectQuery, timesheetIds:filteredTimesheets.map(sheet=>sheet.id ?? '')};
        const result = await timesheetService.exportApprovalDesk(filters,inspected,{scope,token:getToken()},controller.signal);
        if (!current() || !hasPermission(authService.getCurrentUser(),'reports.export')) return;
        downloadCsvText(result.fileName,result.csv);
      }
      const {rowCount} = inspected;
      setActionNotice(`Exported ${rowCount} timesheet entr${rowCount === 1 ? 'y' : 'ies'} from the current filter scope.`);
    } catch (error) {
      if (current()) setActionNotice(error instanceof ApiClientError && error.status === 409
        ? 'Timesheet approval results changed. Reload approvals before exporting.'
        : 'The export could not be confirmed. Check export history before retrying.');
    } finally {
      if (activeExport.current === controller) {
        activeExport.current = null;
        setExporting(false);
      }
    }
  };

  if (!loadFailed && !loadedFilter) {
    return (
      <div role="status" className="flex h-[60vh] items-center justify-center gap-3 text-sm">
        <Clock aria-hidden="true" className="animate-spin text-primary" size={24} /> Loading approvals
      </div>
    );
  }

  if (loadFailed) return (
    <div role="alert" className="p-6">
      <p>Approval records could not be loaded.</p>
      <button className="btn-secondary mt-3" onClick={() => window.location.reload()}>Reload approvals</button>
    </div>
  );

  const roleTitle = `${termTitle('worklog')} approvals`;
  const roleSubtitle = 'Review submitted work, check the evidence and return entries that need correction.';
  const filtered = Boolean(searchQuery || projectQuery || selectedWeek || statusFilter !== 'Submitted');
  const locked = loadingMore || busy || Boolean(preview || rejectionTarget);

  return (
    <div className="animate-in fade-in duration-500 pb-12 relative">
      <PageHeader
        title={roleTitle}
        subtitle={roleSubtitle}
        actions={
          <div className="flex w-full flex-wrap items-center gap-2">
             <button
                onClick={handleExport}
                disabled={!canExport || exporting || changingFilter || locked || needsReload} aria-busy={exporting}
                className="btn-secondary inline-flex min-h-11 items-center gap-2 px-3 text-sm"
             >
                <Download size={14} /> {exporting ? 'Preparing export…' : 'Export CSV'}
             </button>
             {ROUTE_ROLES.timesheetApproval.some(role => role === user?.role) && hasPermission(user, 'timesheets.approve') && (
               <button
                  disabled={locked || exporting || needsReload || !submittedFilteredTimesheets.length}
                  onClick={() => { if (isCurrent()) { setResults([]); setActionNotice(''); setPreview(submittedFilteredTimesheets); } }}
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-slate-dark px-3 text-sm font-semibold text-white disabled:opacity-50"
               >
                  <CheckCircle2 size={14} /> Bulk Approve
               </button>
             )}
          </div>
        }
      />

      {recovery && (
        <BulkApprovalRecovery count={recovery.length} check={() => readBulkResults(recovery)} isCurrent={isCurrent} />
      )}
      {preview && (
        <section aria-label="Bulk approval preview" className="my-4 space-y-3 rounded-xl border border-border-light bg-white p-5 text-sm [overflow-wrap:anywhere]">
          <p>Approve {preview.length} submitted timesheet{preview.length === 1 ? '' : 's'} from the selected filters?</p>
          {nextCursor && <p>Only the submitted records shown in this queue are included. More results are available.</p>}
          <details className="max-h-56 overflow-auto"><summary className="cursor-pointer font-semibold text-heading">Review selected timesheets</summary><ul>
            {preview.map(ts => <li key={sheetKey(ts)}>{ts.employeeName} · {ts.weekEnding}</li>)}
          </ul></details>
          <button className="btn-primary mr-2" disabled={busy || needsReload} onClick={() => runDecision(handleBulkApprove)}>Confirm bulk approval</button>
          <button className="btn-secondary" disabled={busy} onClick={() => setPreview(null)}>Cancel</button>
        </section>
      )}
      {needsReload && !recovery && (
        <section aria-label="Approval queue out of date" className="my-5 rounded-2xl border border-border-light bg-white p-5 shadow-sm">
          <h2 className="font-semibold text-heading">Approval queue out of date</h2>
          <p id="approval-reload-reason" role="status" className="mt-1 text-sm text-body">{actionNotice}</p>
          <button ref={reloadButton} aria-describedby="approval-reload-reason" className="btn-primary mt-4 min-h-11"
            onClick={() => window.location.reload()}>Reload approvals</button>
        </section>
      )}
      {actionNotice && !needsReload && (
        <div className="my-4 flex flex-wrap items-start gap-3 rounded-xl border border-border-light bg-white p-4 text-sm text-heading [overflow-wrap:anywhere]">
          <div role="status" className="min-w-0 flex-auto">{actionNotice}
            {results.length > 0 && <details><summary>View individual outcomes</summary><ul>
              {results.map(row => <li key={row.key}>{row.label} · {row.status} · {row.outcome}</li>)}
            </ul></details>}
          </div>
          <button onClick={() => setActionNotice('')} className="text-[10px] font-bold uppercase tracking-widest text-emerald-700 hover:text-emerald-950">
            Dismiss
          </button>
        </div>
      )}

      {!recovery && !needsReload && <div className="mt-5 flex flex-col items-start gap-5 xl:flex-row">
        <section aria-label="Approval queue" className="w-full min-w-0 flex-1 overflow-clip rounded-2xl border border-border-light bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4 sm:px-5">
            <h2 ref={queueHeading} tabIndex={-1} className="text-base font-semibold">Review queue</h2>
            <p className="text-sm tabular-nums text-body" aria-live="polite">
              {changingFilter ? 'Updating queue…' : `${filteredTimesheets.length} shown · ${submittedFilteredTimesheets.length} awaiting review`}
            </p>
          </div>
          <div className="grid grid-cols-1 gap-3 p-4 min-[400px]:grid-cols-2 sm:p-5">
            <label className="min-w-0 text-xs font-medium min-[400px]:col-span-2 sm:col-span-1">
              {termTitle('employee')}
              <span className="relative mt-1.5 block">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-body" size={16} />
                <input type="text" maxLength={200} placeholder="Search by name" disabled={locked} value={searchQuery}
                  onChange={e => { setSelectedId(null); invalidateExport(); setSearchQuery(e.target.value); }}
                  className="approval-filter pl-9" />
              </span>
            </label>
            <label className="min-w-0 text-xs font-medium min-[400px]:col-span-2 sm:col-span-1">
              {termTitle('project')} or client
              <input type="text" maxLength={200} placeholder="Search by keyword" disabled={locked} value={projectQuery}
                onChange={e => { setSelectedId(null); invalidateExport(); setProjectQuery(e.target.value); }}
                className="approval-filter mt-1.5" />
            </label>
            <label className="min-w-0 text-xs font-medium">
              Week ending
              <select value={weekFilter} disabled={locked || exporting} className="approval-filter mt-1.5"
                onChange={e => { setSelectedId(null); invalidateExport(); setWeekFilter(e.target.value); }}>
                <option value="All Weeks">All Weeks</option>
                {weekOptions.map(week => <option key={week} value={week}>{week}</option>)}
              </select>
            </label>
            <label className="min-w-0 text-xs font-medium">
              Status
              <select value={statusFilter} disabled={locked || exporting} className="approval-filter mt-1.5"
                onChange={e => { setSelectedId(null); invalidateExport(); setStatusFilter(e.target.value as ApprovalDeskStatus); }}>
                <option value="All">All Statuses</option>
                <option value="Submitted">Pending Review</option>
                <option value="Approved">Approved</option>
                <option value="Rejected">Flagged</option>
              </select>
            </label>
          </div>

          {!changingFilter && nextCursor && (
            <p className="border-t border-border-light bg-bg-secondary px-4 py-3 text-sm sm:px-5">
              More results available. Bulk approval and CSV export use only the rows shown.
            </p>
          )}
          <div className="approval-queue">
            <table className="w-full text-left text-sm" aria-busy={changingFilter || loadingMore} aria-label="Timesheet submissions">
              <thead className="border-y border-border-light bg-bg-secondary text-xs text-body">
                <tr>
                  <th scope="col">{termTitle('employee')}</th>
                  <th scope="col">Week ending</th>
                  <th scope="col">Hours</th>
                  <th scope="col">Status</th>
                  <th scope="col"><span className="sr-only">Review</span></th>
                </tr>
              </thead>
              <tbody ref={queueBody} className="divide-y divide-border-light">
                {filteredTimesheets.map(ts => {
                  const key = `${ts.employeeId}:${ts.weekEnding}`;
                  const expanded = selectedId === key;
                  return (
                    <tr key={key} className={cn("cursor-pointer hover:bg-bg-secondary", expanded && "bg-bg-secondary")}
                      onClick={event => {
                        if (locked || !isCurrent()) return;
                        returnButton.current = event.currentTarget.querySelector('button');
                        setSelectedId(expanded ? null : key);
                      }}>
                      <td>
                        <p className="font-semibold text-heading [overflow-wrap:anywhere]">{ts.employeeName}</p>
                      </td>
                      <td className="tabular-nums">
                        <span className="approval-field-label">Week ending</span>{ts.weekEnding}
                      </td>
                      <td className="tabular-nums">
                        <span className="font-semibold text-heading">{formatHours(ts.totalHours)}</span>
                        <span className="block text-xs">{formatHours(ts.billableHours)} billable</span>
                      </td>
                      <td>
                        <Badge variant={ts.status === 'Submitted' ? 'neutral' : ts.status === 'Approved' ? 'success' : 'danger'}>
                          {ts.status === 'Submitted' ? 'Pending Approval' : ts.status}
                        </Badge>
                      </td>
                      <td>
                        <button type="button" aria-expanded={expanded} disabled={locked}
                          aria-controls={expanded ? 'submission-detail' : undefined}
                          aria-label={`${expanded ? 'Close' : 'Review'} ${ts.employeeName} for ${ts.weekEnding}`}
                          className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-lg text-sm font-semibold text-heading hover:bg-white">
                          <span className="approval-field-label">{expanded ? 'Close' : 'Review'}</span>
                          <ChevronRight size={17} aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!changingFilter && nextCursor && (
              <div className="flex justify-center border-t border-border-light p-4">
                <button className="btn-secondary min-h-11 px-4 text-sm" type="button"
                  disabled={locked || exporting || needsReload} onClick={loadMore}>
                  {loadingMore ? 'Loading more timesheets…' : 'Load more timesheets'}
                </button>
              </div>
            )}
            {!changingFilter && !nextCursor && !filteredTimesheets.length && (
              <div className="space-y-2 px-4 py-10 text-center">
                <Inbox size={28} className="mx-auto text-body" aria-hidden="true" />
                <h3 className="font-semibold">{filtered ? 'No matching submissions' : 'No pending submissions'}</h3>
                <p className="text-sm">{filtered ? 'Change the filters to see more work.' : 'Submitted work in your scope will appear here.'}</p>
                {filtered && <button type="button" className="btn-secondary text-sm" disabled={locked || exporting}
                  onClick={() => {
                    invalidateExport();
                    setSelectedId(null);
                    setSearchQuery('');
                    setProjectQuery('');
                    setWeekFilter('All Weeks');
                    setStatusFilter('Submitted');
                  }}>Reset filters</button>}
              </div>
            )}
          </div>
        </section>

        {selectedTimesheet && (
          <section id="submission-detail" aria-labelledby="submission-title"
            className="approval-detail w-full min-w-0 rounded-2xl border border-border-light bg-white p-4 shadow-sm [overflow-wrap:anywhere] sm:p-5 xl:w-[26rem] xl:shrink-0"
            onKeyDown={event => { if (event.key === 'Escape' && !locked) closeDetails(); }}>
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  <h2 id="submission-title" tabIndex={-1} ref={detailHeading} className="scroll-mt-4 text-lg font-semibold">Submission Audit</h2>
                  <p className="mt-1 text-sm font-semibold text-heading">{selectedTimesheet.employeeName}</p>
                  <p className="mt-0.5 text-xs text-body">Week ending {selectedTimesheet.weekEnding}</p>
                </div>
                <button type="button" aria-label="Close submission" disabled={locked} onClick={closeDetails}
                  className="shell-action text-body hover:bg-bg-secondary"><X size={19} /></button>
              </div>

              <div className="min-h-0 space-y-4 approval-evidence">
                <dl className="grid grid-cols-2 gap-3">
                  <div className="rounded-xl border border-border-light bg-bg-secondary p-3">
                    <dt className="text-xs font-semibold text-primary-strong">Logged hours</dt>
                    <dd className="mt-1 text-xl font-semibold tabular-nums text-heading">{formatHours(selectedTimesheet.totalHours)}</dd>
                  </div>
                  <div className="rounded-xl border border-border-light bg-bg-secondary p-3">
                    <dt className="text-xs font-semibold text-primary-strong">Billable hours</dt>
                    <dd className="mt-1 text-xl font-semibold tabular-nums text-heading">{formatHours(selectedTimesheet.billableHours)}</dd>
                  </div>
                </dl>
                <WorkCaptureWarnings warnings={selectedTimesheet.captureWarnings}/>
                <WorkSubmissionAssurance assurance={selectedTimesheet.workAssurance} status={selectedTimesheet.status} entryCheck={selectedTimesheet.duplicateEntryCheck} />
                {selectedTimesheet.id && <div key={`${selectedTimesheet.id}:${selectedTimesheet.writeToken}`}>
                  <WorkSubmissionHistory timesheetId={selectedTimesheet.id} expectedEmployeeId={selectedTimesheet.employeeId} directReportReview={user?.role === 'TeamLead'}/>
                </div>}
                <div className="space-y-4">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-heading">
                    <Layers size={16} /> Effort Breakdown
                  </h3>
                  <div className="space-y-3">
                    {selectedTimesheet.entries.map((entry, idx) => (
                      <div key={idx} className="p-4 border border-slate-50 rounded-xl hover:border-border-light transition-all">
                        <div className="mb-2 flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-heading">
                                {entry.workType === 'Project Work' ? entry.projectName || entry.workType : entry.clientName || entry.workType}
                            </p>
                            <p className="mt-1 text-xs text-body">
                              {entry.workType} {entry.category && `• ${entry.category}`}
                            </p>
                          </div>
                          <span className="max-w-[45%] shrink-0 text-sm font-semibold tabular-nums text-heading">{formatHours(entry.hours)}</span>
                        </div>
                        <WorkCategory value={entry.categoryReference} code={entry.categoryCode} readOnly/><WorkSourceIdentity value={entry.sourceIdentity}/>
                        {entry.remark && (
                          <div className="mt-2 bg-slate-50 p-3 rounded-lg border border-slate-100 italic">
                             <p className="whitespace-pre-wrap text-sm leading-relaxed text-body">"{entry.remark}"</p>
                          </div>
                        )}
                        <div className="mt-3 pt-3 border-t border-slate-50 flex items-center justify-between">
                           <Badge variant={entry.billable ? 'success' : 'neutral'}>
                              {entry.billable ? 'Billable' : 'Non-billable'}
                           </Badge>
                           <span className="text-xs tabular-nums text-body">{entry.date}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {selectedTimesheet.status === 'Submitted' ? (
                <div className="mt-4 grid grid-cols-2 gap-2 border-t border-border-light pt-4 text-sm">
                  <button
                    ref={correctionButton} disabled={busy || needsReload || !!preview} onClick={() => openRejectModal(selectedTimesheet)}
                    className="btn-secondary flex items-center justify-center gap-1 px-2 py-3 text-red-800"
                  >
                    <XCircle size={16} /> Request changes
                  </button>
                  <button
                    disabled={busy || needsReload || !!preview} onClick={() => runDecision(() => handleApprove(selectedTimesheet))}
                    className="flex items-center justify-center gap-1 rounded-lg bg-slate-dark px-2 py-3 font-semibold text-white disabled:opacity-50"
                  >
                    <CheckCircle2 size={16} /> Approve
                  </button>
                </div>
              ) : (
                <div className="pt-8 border-t border-gray-100 mt-auto">
                  <div className="rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3 text-xs font-bold text-slate-500">
                    Decision controls are available only for submitted timesheets.
                  </div>
                </div>
              )}
          </section>
        )}
      </div>}

      {!recovery && !needsReload && !selectedTimesheet && (
        <p className="mt-4 text-sm leading-6 text-body">
          Review the work category, hours and supporting evidence before deciding. Approved work can include non-billable time.
        </p>
      )}

      {rejectionTarget && (
        <dialog ref={correctionDialog} aria-labelledby="correction-heading"
          onCancel={event => { event.preventDefault(); if (!busy) closeRejectModal(); }}
          className="fixed inset-0 m-auto max-h-[90dvh] w-[min(32rem,calc(100vw-2rem))] max-w-none overflow-y-auto rounded-2xl bg-white p-5 text-body shadow-xl backdrop:bg-black/50">
              <div className="flex items-start gap-4">
                <div className="rounded-2xl bg-red-50 p-3 text-danger">
                  <AlertTriangle size={22} />
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.24em] text-slate-400">Send Back For Correction</p>
                  <h3 id="correction-heading" className="mt-1 [overflow-wrap:anywhere] text-xl font-bold text-heading">Return work for {rejectionTarget.employeeName}</h3>
                  <p className="mt-1 text-sm font-medium text-body">Week ending {rejectionTarget.weekEnding}. The person who submitted this work will see this reason when correcting the timesheet.</p>
                </div>
              </div>

              <label htmlFor="correction-reason" className="mt-6 block text-sm font-semibold text-heading">
                Rejection reason
              </label>
              <textarea
                id="correction-reason"
                aria-invalid={Boolean(rejectionError)}
                aria-describedby={rejectionError ? 'correction-error' : undefined}
                value={rejectionReason}
                onChange={(event) => {
                  setRejectionReason(event.target.value);
                  setRejectionError('');
                }}
                rows={5}
                className="mt-2 w-full resize-none rounded-2xl border border-border-light bg-slate-50 p-4 text-sm font-medium text-heading outline-none transition-all focus:border-primary focus:bg-white focus:ring-4 focus:ring-primary/10"
                placeholder="Describe what needs to change."
              />
              {rejectionError && (
                <p id="correction-error" role="alert" className="mt-2 text-sm font-semibold text-red-800">{rejectionError}</p>
              )}

              <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
                <button disabled={busy} onClick={closeRejectModal} className="btn-secondary px-5 py-3">
                  Cancel
                </button>
                <button disabled={busy || needsReload || !!preview} onClick={() => runDecision(confirmReject)} className="btn-primary px-5 py-3 shadow-lg shadow-primary/20">
                  Send Back
                </button>
              </div>
        </dialog>
      )}
    </div>
  );
};
