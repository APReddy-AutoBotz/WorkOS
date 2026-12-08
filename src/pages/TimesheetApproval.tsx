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
import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { PageHeader } from '../components/ui/PageHeader';
import { Badge } from '../components/ui/Badge';
import { timesheetService, employeeService, projectService, adminService, allocationService } from '../services/api';
import type {ApprovalDeskExportFilters, ApprovalDeskStatus} from '../services/api';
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
  ArrowUpRight,
  ChevronRight,
  Info,
  Layers,
  LayoutGrid,
  FileText,
  ShieldCheck,
  Send
} from 'lucide-react';
import { cn } from '../lib/utils';
import { motion, AnimatePresence } from 'motion/react';
import {canonicalHours} from '../../shared/work-hours.mjs';
const formatHours=(value:number)=>`${canonicalHours(value)}h`;

import { productConfig } from '../config/productConfig';
const sheetKey = (sheet: TimesheetSummary) => sheet.id || `${sheet.employeeId}:${sheet.weekEnding}`;
type DecisionResult = {key: string; label: string; status: string; outcome: string};
const reviewChanged = (error: unknown) => error instanceof ApiClientError && error.code === 'WORK_REVIEW_VERSION_CHANGED';

function approvalContext() {
  const user = authService.getCurrentUser();
  const scope = getOrganizationScope();
  return JSON.stringify([getToken(), user?.id, user?.role, user?.permissionRole, scope?.organizationId, scope?.legalEntityId]);
}
export const TimesheetApproval = () => {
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
  const [loading, setLoading] = useState(true);
  const [loadedFilter, setLoadedFilter] = useState<{status: ApprovalDeskStatus; week?: string; localDemo?:true} | null>(null);
  const [weekOptions, setWeekOptions] = useState<string[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [rejectionTarget, setRejectionTarget] = useState<TimesheetSummary | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [rejectionError, setRejectionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [preview, setPreview] = useState<TimesheetSummary[] | null>(null);
  const [results, setResults] = useState<DecisionResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [needsReload, setNeedsReload] = useState(false);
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
  const changingFilter = loadedFilter?.status !== statusFilter || loadedFilter?.week !== selectedWeek;

  useEffect(() => {
    const controller = new AbortController();
    const fetchData = async () => {
      try {
        const [tsData, empData, projData, allocData] = await Promise.all([
          timesheetService.getApprovalDesk(statusFilter, selectedWeek, controller.signal),
          employeeService.getDirectory(),
          projectService.getAll(),
          allocationService.getAll(),
        ]);
        if (controller.signal.aborted || !isCurrent()) return;
        setTimesheets(tsData.rows);
        setWeekOptions(tsData.weeks);
        setLoadedFilter({status:statusFilter, week:selectedWeek, localDemo:tsData.localDemo});
        setEmployees(empData);
        setProjects(projData);
        setAllocations(allocData);
      } catch {
        if (!controller.signal.aborted && isCurrent()) setLoadFailed(true);
      } finally {
        if (!controller.signal.aborted && isCurrent()) setLoading(false);
      }
    };
    fetchData();
    return () => controller.abort();
  }, [isCurrent, statusFilter, selectedWeek]);

  const filteredTimesheets = useMemo(() => {
    if (changingFilter) return [];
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
  }, [timesheets, employees, allocations, projects, searchQuery, projectQuery, weekFilter, statusFilter, user, changingFilter]);

  const selectedTimesheet = filteredTimesheets.find(t => `${t.employeeId}:${t.weekEnding}` === selectedId);
  const submittedFilteredTimesheets = filteredTimesheets.filter(ts => ts.status === 'Submitted');

  const refreshTimesheets = async () => {
    if (!isCurrent()) return false;
    const tsData = await timesheetService.getApprovalDesk(statusFilter, selectedWeek);
    if (!isCurrent()) return false;
    invalidateExport();
    setTimesheets(tsData.rows);
    setWeekOptions(tsData.weeks);
    return true;
  };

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
        setNeedsReload(true);
        setActionNotice(reviewChanged(error) ? 'This timesheet changed after you reviewed it. Reload approvals and review the revised work.' :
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
          reviewChanged(outcome.reason) ? 'Work changed. Review the revised timesheet.' :
          outcome.reason instanceof ApiClientError && outcome.reason.status === 403 ? 'Approval denied' : 'No acknowledgement';
        decisionOutcomes.set(sheetKey(batch[index]), message);
      });
    }
    if (!await refreshTimesheets() || !isCurrent()) return;
    const latest = await timesheetService.getReviewedApprovalRows(selection.map(sheetKey), isCurrent);
    if (!isCurrent()) return;
    const byKey = new Map(latest.map(ts => [sheetKey(ts), ts]));
    const rows = selection.map(ts => {
      const key = sheetKey(ts);
      const current = byKey.get(key);
      return {key, label: current ? `${ts.employeeName} · ${current.weekEnding}` : 'Timesheet outside current view',
        status: current?.status ?? 'Unavailable', outcome: decisionOutcomes.get(key) ?? 'No acknowledgement'};
    });
    setSelectedId(null);
    setResults(rows);
    const approved = rows.filter(row => row.status === 'Approved').length;
    setActionNotice(`Bulk review complete. ${approved} of ${rows.length} timesheets currently approved.`);
  };

  const canExport = loadedFilter?.localDemo || hasPermission(user,'reports.export');
  const handleExport = async () => {
    if (!canExport || activeExport.current || changingFilter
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

  if (loading) {
    return (
      <div className="h-[60vh] flex items-center justify-center">
        <Clock className="animate-spin text-primary" size={32} />
      </div>
    );
  }

  if (loadFailed) return (
    <div role="alert" className="p-6">
      <p>Approval records could not be loaded.</p>
      <button className="btn-secondary mt-3" onClick={() => window.location.reload()}>Reload approvals</button>
    </div>
  );

  const roleTitle = user?.role === 'Admin' ? 'Timesheet Governance' : 'Timesheet Approval Desk';
  const roleSubtitle = user?.role === 'CountryDirector'
    ? 'Reviewing timesheets for resources mapped to your region/projects.'
    : user?.role === 'Admin'
      ? 'Full oversight of practice-wide effort compliance and audit trail.'
      : 'Review and approve consultant contributions for the current period.';

  return (
    <div className="animate-in fade-in duration-500 pb-12 relative">
      <PageHeader
        title={roleTitle}
        subtitle={roleSubtitle}
        breadcrumb={['Operations', 'Allocations & Timesheets']}
        actions={
          <div className="flex items-center gap-3">
             <button
                onClick={handleExport}
                disabled={!canExport || exporting || changingFilter} aria-busy={exporting}
                className="btn-secondary py-2.5 px-5 flex items-center gap-2"
             >
                <Download size={14} /> {exporting ? 'Preparing export…' : 'Ops Export'}
             </button>
             {ROUTE_ROLES.timesheetApproval.some(role => role === user?.role) && hasPermission(user, 'timesheets.approve') && (
               <button
                  disabled={busy || needsReload || !!preview || !!rejectionTarget || !submittedFilteredTimesheets.length}
                  onClick={() => { if (isCurrent()) { setResults([]); setActionNotice(''); setPreview(submittedFilteredTimesheets); } }}
                  className="btn-primary py-2.5 px-5 flex items-center gap-2 shadow-lg shadow-primary/20"
               >
                  <CheckCircle2 size={14} /> Bulk Approve
               </button>
             )}
          </div>
        }
      />

      {preview && (
        <section aria-label="Bulk approval preview" className="mt-4 rounded-lg border p-4">
          <p>Approve {preview.length} submitted timesheet{preview.length === 1 ? '' : 's'} from the selected filters?</p>
          <details><summary>Review selected timesheets</summary><ul>
            {preview.map(ts => <li key={sheetKey(ts)}>{ts.employeeName} · {ts.weekEnding}</li>)}
          </ul></details>
          <button className="btn-primary" onClick={() => runDecision(handleBulkApprove)}>Confirm bulk approval</button>
          <button className="btn-secondary" onClick={() => setPreview(null)}>Cancel</button>
        </section>
      )}
      {actionNotice && (
        <div className="mt-4 flex items-start justify-between gap-4 rounded-2xl border border-emerald-100 bg-emerald-50 px-5 py-4 text-sm font-semibold text-emerald-800 shadow-sm">
          <div role="status">{actionNotice}
            {results.length > 0 && <details><summary>View individual outcomes</summary><ul>
              {results.map(row => <li key={row.key}>{row.label} · {row.status} · {row.outcome}</li>)}
            </ul></details>}
          </div>
          {needsReload && <button className="btn-secondary" onClick={() => window.location.reload()}>Reload approvals</button>}
          <button disabled={needsReload} onClick={() => setActionNotice('')} className="text-[10px] font-bold uppercase tracking-widest text-emerald-700 hover:text-emerald-950">
            Dismiss
          </button>
        </div>
      )}

      <div className="mt-8 flex flex-col lg:flex-row gap-8">
        {/* Main List */}
        <div className="flex-1 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 bg-white p-4 rounded-2xl border border-border-light shadow-sm">
            <div className="relative flex-1 max-w-sm">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
              <input
                type="text"
                placeholder="Search by consultant name..."
                value={searchQuery}
                onChange={(e) => { invalidateExport(); setSearchQuery(e.target.value); }}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl py-2.5 pl-10 pr-4 text-xs focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all"
              />
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder="Project or client..."
                value={projectQuery}
                onChange={(e) => { invalidateExport(); setProjectQuery(e.target.value); }}
                className="bg-white border border-border-light rounded-xl px-4 py-2.5 text-xs font-bold text-heading outline-none focus:ring-2 focus:ring-primary/20"
              />
              <select
                value={weekFilter}
                disabled={busy || !!preview || !!rejectionTarget || exporting}
                onChange={(e) => {
                  setSelectedId(null);
                  invalidateExport();
                  setWeekFilter(e.target.value);
                }}
                className="bg-white border border-border-light rounded-xl px-4 py-2.5 text-xs font-bold uppercase tracking-widest text-heading outline-none focus:ring-2 focus:ring-primary/20"
              >
                <option value="All Weeks">All Weeks</option>
                {weekOptions.map(week => <option key={week} value={week}>{week}</option>)}
              </select>
              <select
                value={statusFilter}
                disabled={busy || !!preview || !!rejectionTarget || exporting}
                onChange={(e) => {
                  setSelectedId(null);
                  invalidateExport();
                  setStatusFilter(e.target.value as ApprovalDeskStatus);
                }}
                className="bg-white border border-border-light rounded-xl px-4 py-2.5 text-xs font-bold uppercase tracking-widest text-heading outline-none focus:ring-2 focus:ring-primary/20"
              >
                <option value="All">All Statuses</option>
                <option value="Submitted">Pending Review</option>
                <option value="Approved">Approved</option>
                <option value="Rejected">Flagged</option>
              </select>
            </div>
          </div>

          <div className="bg-white border border-border-light rounded-3xl overflow-hidden shadow-sm">
            <table className="w-full text-left" aria-busy={changingFilter}>
              <thead className="bg-slate-50 border-b border-border-light">
                <tr>
                  <th className="py-5 px-8 text-[10px] font-bold text-gray-400 uppercase tracking-widest">Consultant</th>
                  <th className="py-5 px-6 text-[10px] font-bold text-gray-400 uppercase tracking-widest">Week Ending</th>
                  <th className="py-5 px-6 text-[10px] font-bold text-gray-400 uppercase tracking-widest text-center">Hours</th>
                  <th className="py-5 px-6 text-[10px] font-bold text-gray-400 uppercase tracking-widest">Status</th>
                  <th className="py-5 px-8 text-[10px] font-bold text-right uppercase tracking-widest">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-light">
                {filteredTimesheets.map((ts) => (
                  <tr
                    key={`${ts.employeeId}:${ts.weekEnding}`}
                    className={cn(
                      "hover:bg-slate-50/50 transition-colors cursor-pointer group",
                      selectedId === `${ts.employeeId}:${ts.weekEnding}` && "bg-orange-50/30"
                    )}
                    onClick={() => {
                      const key = `${ts.employeeId}:${ts.weekEnding}`;
                      if (isCurrent()) setSelectedId(selectedId === key ? null : key);
                    }}
                  >
                    <td className="py-5 px-8">
                       <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-center font-bold text-xs text-primary">
                             {ts.employeeName.split(' ').map(n => n[0]).join('')}
                          </div>
                          <div>
                            <p className="text-sm font-bold text-heading group-hover:text-primary transition-colors">{ts.employeeName}</p>
                            <p className="text-[10px] text-gray-400 font-bold uppercase tracking-widest">Practice Unit</p>
                          </div>
                       </div>
                    </td>
                    <td className="py-5 px-6">
                      <p className="text-xs font-mono font-medium text-body">{ts.weekEnding}</p>
                    </td>
                    <td className="py-5 px-6 text-center">
                      <div className="flex flex-col items-center">
                        <span className="text-sm font-bold text-heading">{formatHours(ts.totalHours)}</span>
                        <span className="text-[10px] text-success font-bold">{formatHours(ts.billableHours)} Billable</span>
                      </div>
                    </td>
                    <td className="py-5 px-6">
                      <Badge variant={ts.status === 'Submitted' ? 'neutral' : ts.status === 'Approved' ? 'success' : 'danger'}>
                        {ts.status === 'Submitted' ? 'Pending Approval' : ts.status}
                      </Badge>
                    </td>
                    <td className="py-5 px-8 text-right">
                       <button className="p-2 text-gray-300 group-hover:text-primary hover:bg-orange-50 rounded-lg transition-all">
                          <ChevronRight size={18} />
                       </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Review Panel */}
        <AnimatePresence>
          {selectedId && selectedTimesheet && (
            <motion.div
              initial={{ opacity: 0, x: 50 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 50 }}
              className="w-full lg:w-[450px] bg-white border border-border-light rounded-3xl shadow-2xl p-8 sticky top-24 self-start h-[calc(100vh-160px)] flex flex-col"
            >
              <div className="flex items-center justify-between mb-8">
                <div>
                  <h3 className="text-lg font-bold text-heading">Submission Audit</h3>
                  <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-0.5">{`${productConfig.terminology.regionalOwner} Review`}</p>
                </div>
                <button
                  onClick={() => setSelectedId(null)}
                  className="p-2 hover:bg-slate-50 rounded-xl transition-colors text-gray-400"
                >
                  <ArrowUpRight size={18} />
                </button>
              </div>

              <div className="space-y-8 overflow-y-auto pr-2 flex-1">
                <div className="flex items-center gap-4 p-4 bg-slate-50 rounded-2xl border border-border-light">
                   <div className="w-12 h-12 rounded-xl bg-white border border-border-light flex items-center justify-center font-bold text-primary shadow-sm text-lg">
                      {selectedTimesheet.employeeName.split(' ').map(n => n[0]).join('')}
                   </div>
                   <div>
                     <WorkCaptureWarnings warnings={selectedTimesheet.captureWarnings}/>
              <WorkSubmissionAssurance assurance={selectedTimesheet.workAssurance} status={selectedTimesheet.status} entryCheck={selectedTimesheet.duplicateEntryCheck} />
              {selectedTimesheet.id&&<div key={`${selectedTimesheet.id}:${selectedTimesheet.writeToken}`}><WorkSubmissionHistory timesheetId={selectedTimesheet.id} expectedEmployeeId={selectedTimesheet.employeeId} directReportReview={user?.role === 'TeamLead'}/></div>}
                     <h4 className="font-bold text-heading">{selectedTimesheet.employeeName}</h4>
                     <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Period: {selectedTimesheet.weekEnding}</p>
                   </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="p-4 rounded-2xl border border-gray-100 space-y-1">
                    <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest">Planned Capacity</p>
                    <p className="text-xl font-bold text-heading">40.0h</p>
                  </div>
                  <div className="p-4 rounded-2xl border border-gray-100 space-y-1">
                    <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest">Logged Effort</p>
                    <p className="text-xl font-bold text-primary">{formatHours(selectedTimesheet.totalHours)}</p>
                  </div>
                </div>

                <div className="space-y-4">
                  <h5 className="text-[10px] font-bold text-gray-400 uppercase tracking-widest flex items-center gap-2">
                    <Layers size={14} /> Effort Breakdown
                  </h5>
                  <div className="space-y-3">
                    {selectedTimesheet.entries.map((entry, idx) => (
                      <div key={idx} className="p-4 border border-slate-50 rounded-xl hover:border-border-light transition-all">
                        <div className="flex justify-between items-start mb-2">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-heading truncate">
                                {entry.workType === 'Project Work' ? entry.projectName : (entry as any).clientName || entry.workType}
                            </p>
                            <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest leading-none">
                              {entry.workType} {entry.category && `• ${entry.category}`}
                            </p>
                          </div>
                          <span className="text-xs font-bold text-primary tabular-nums">{formatHours(entry.hours)}</span>
                        </div>
                        <WorkCategory value={entry.categoryReference} code={entry.categoryCode}/><WorkSourceIdentity value={entry.sourceIdentity}/>
                        {entry.remark && (
                          <div className="mt-2 bg-slate-50 p-3 rounded-lg border border-slate-100 italic">
                             <p className="text-[10px] text-slate-600 leading-relaxed font-medium">"{entry.remark}"</p>
                          </div>
                        )}
                        <div className="mt-3 pt-3 border-t border-slate-50 flex items-center justify-between">
                           <Badge variant="success" className="text-[9px] py-0.5">
                              Client Effort
                           </Badge>
                           <span className="text-[9px] text-gray-400 font-mono italic">{entry.date}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {selectedTimesheet.status === 'Submitted' ? (
                <div className="pt-8 border-t border-gray-100 mt-auto grid grid-cols-2 gap-4">
                  <button
                    disabled={busy || needsReload || !!preview} onClick={() => openRejectModal(selectedTimesheet)}
                    className="btn-secondary py-3 flex items-center justify-center gap-2 text-danger hover:bg-red-50 hover:border-red-100"
                  >
                    <XCircle size={16} /> Flag Review
                  </button>
                  <button
                    disabled={busy || needsReload || !!preview} onClick={() => runDecision(() => handleApprove(selectedTimesheet))}
                    className="btn-primary py-3 flex items-center justify-center gap-2 shadow-lg shadow-primary/20"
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
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {!selectedId && (
        <div className="mt-12 bg-slate-dark text-white rounded-2xl p-8 flex items-center gap-6 shadow-xl relative overflow-hidden">
           <div className="absolute top-0 right-0 p-4 opacity-5">
              <ShieldCheck size={120} />
           </div>
           <div className="p-4 bg-primary text-white rounded-2xl shadow-lg relative z-10">
              <Info size={24} />
           </div>
           <div className="relative z-10">
             <h4 className="text-lg font-bold text-white">Director Approval Governance</h4>
             <p className="text-sm text-white/60 mt-1 leading-relaxed max-w-2xl font-medium">{`
               ${productConfig.terminology.regionalOwner}s must review project hours and client miscellaneous tasks. Actual utilization calculations
               are strictly derived from these approved client efforts. Internal company activities are not tracked in this module.
             `}</p>
           </div>
        </div>
      )}

      <AnimatePresence>
        {rejectionTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-6 backdrop-blur-sm"
            onClick={closeRejectModal}
          >
            <motion.div
              initial={{ opacity: 0, y: 24, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 24, scale: 0.98 }}
              className="w-full max-w-xl rounded-3xl border border-border-light bg-white p-7 shadow-2xl"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-start gap-4">
                <div className="rounded-2xl bg-red-50 p-3 text-danger">
                  <AlertTriangle size={22} />
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.24em] text-slate-400">Send Back For Correction</p>
                  <h3 className="mt-1 text-xl font-bold text-heading">{rejectionTarget.employeeName}</h3>
                  <p className="mt-1 text-sm font-medium text-body">Week ending {rejectionTarget.weekEnding}. The employee will see this reason when correcting the timesheet.</p>
                </div>
              </div>

              <label className="mt-6 block text-[10px] font-bold uppercase tracking-widest text-slate-400">
                Rejection reason
              </label>
              <textarea
                value={rejectionReason}
                onChange={(event) => {
                  setRejectionReason(event.target.value);
                  setRejectionError('');
                }}
                rows={5}
                autoFocus
                className="mt-2 w-full resize-none rounded-2xl border border-border-light bg-slate-50 p-4 text-sm font-medium text-heading outline-none transition-all focus:border-primary focus:bg-white focus:ring-4 focus:ring-primary/10"
                placeholder="Example: Please split the client workshop hours by project and add remarks for the client misc task."
              />
              {rejectionError && (
                <p className="mt-2 text-xs font-semibold text-danger">{rejectionError}</p>
              )}

              <div className="mt-7 flex items-center justify-end gap-3">
                <button onClick={closeRejectModal} className="btn-secondary px-5 py-3">
                  Cancel
                </button>
                <button disabled={busy || needsReload || !!preview} onClick={() => runDecision(confirmReject)} className="btn-primary px-5 py-3 shadow-lg shadow-primary/20">
                  Send Back
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
