import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { TerminologyRevision } from '../config/RuntimeTerminology';
import { Link } from 'react-router-dom';
import { ChevronsLeft, ChevronsRight, Download, RefreshCcw } from 'lucide-react';
import { PageHeader } from '../components/ui/PageHeader';
import { KPIStrip } from '../components/ui/KPIStrip';
import { Badge } from '../components/ui/Badge';
import { adminService } from '../services/api';
import type { DataQualityReport } from '../types';
import { downloadCsv, downloadCsvText } from '../lib/csv';
import { api, ApiClientError, checkBackend, isDemoFallbackAllowed, qualityPageSize, readDataQualityPage } from '../services/apiClient';
import { captureRateContext, hasRatePermission, isRateContextCurrent } from '../services/rateCandidates';

const title = 'Data Quality';
const breadcrumb = ['Reports', title];
// Each display page must fit entirely within one validated API response.
const rowOptions = [25, 50, 100, 200].filter(size => qualityPageSize % size === 0);
const serverPage = (page: number, size: number) => Math.floor((page - 1) * size / qualityPageSize) + 1;
const canExport = () => hasRatePermission('reports.data_quality') && hasRatePermission('reports.export');

export const DataQuality = () => {
  useContext(TerminologyRevision);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(rowOptions[0]);
  const [issueType, setIssueType] = useState('');
  const [localReport, setLocalReport] = useState(false);
  const [report, setReport] = useState<DataQualityReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const generation = useRef(0);
  const pendingRead = useRef<AbortController | null>(null);
  const exportPending = useRef(false);
  const reportContext = useRef<ReturnType<typeof captureRateContext>>(null);

  const filterRef = useRef<HTMLSelectElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const previousRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const pageDirection = useRef<'next' | 'previous' | null>(null);
  const restoreFocus = useRef(false);

  useEffect(() => {
    if (!loading && restoreFocus.current) {
      restoreFocus.current = false;
      const buttons = pageDirection.current === 'next' ? [nextRef, previousRef] : [previousRef, nextRef];
      const button = pageDirection.current && buttons.find(ref => ref.current && !ref.current.disabled)?.current;
      pageDirection.current = null;
      (button ?? filterRef.current ?? retryRef.current)?.focus();
    }
  }, [loading, page]);

  const stopWaiting = (timedOut = false) => {
    if (!pendingRead.current) return;
    pendingRead.current.abort();
    pendingRead.current = null;
    setLoading(false);
    if (timedOut) setError('The report took too long to load. Reload to check the latest exceptions.');
    else {
      restoreFocus.current = true;
      setNotice('Report check stopped. Reload when you’re ready to continue.');
    }
  };

  const loadReport = async (requestedPage = 1, requestedIssueType = '', fromControl = false) => {
    restoreFocus.current = fromControl;
    const run = ++generation.current;
    pendingRead.current?.abort();
    const controller = new AbortController();
    const current = () => generation.current === run && !controller.signal.aborted;
    pendingRead.current = controller;
    const slowTimer = window.setTimeout(() => { if (current()) setSlow(true); }, 5000);
    const deadline = window.setTimeout(() => {
      if (current()) stopWaiting(true);
    }, 60000);
    const clearTimers = () => {
      window.clearTimeout(slowTimer);
      window.clearTimeout(deadline);
    };
    controller.signal.addEventListener('abort', clearTimers, {once:true});
    const context = captureRateContext(() => generation.current === run);
    setIssueType(requestedIssueType);
    setPage(requestedPage);
    setExporting(false);
    exportPending.current = false;
    setLoading(true);
    setSlow(false);
    setError('');
    setReport(null);
    setNotice('');
    setExportError('');
    try {
      reportContext.current = context;
      const demo = isDemoFallbackAllowed() && !await checkBackend();
      if (!current()) return;
      if (!demo && (!context || !isRateContextCurrent(context))) throw new Error('Choose an active organization and legal entity.');
      const batch = serverPage(requestedPage, pageSize);
      const query = new URLSearchParams({ page: String(batch) });
      if (requestedIssueType) query.set('issueType', requestedIssueType);
      const result = demo ? await adminService.getDataQualityReport() : readDataQualityPage(
        await api.requestWithContext('GET', `/api/reports/data-quality?${query}`, undefined, context!, controller.signal),
        batch, requestedIssueType,
      );
      if (current() && (context ? isRateContextCurrent(context) : isDemoFallbackAllowed())) {
        setReport(result);
        setLocalReport(demo);
      }
    } catch (err) {
      if (current()) setError(err instanceof ApiClientError && err.status === 403
        ? 'You no longer have access to this report in the selected workspace.'
        : 'We could not verify the exceptions for this workspace. Reload to try again.');
    } finally {
      clearTimers();
      if (current()) {
        pendingRead.current = null;
        setLoading(false);
      }
    }
  };

  const invalidate = () => {
    generation.current++;
    pendingRead.current?.abort();
    pendingRead.current = null;
    reportContext.current = null;
    pageDirection.current = null;
    restoreFocus.current = false;
    setReport(null);
    setIssueType('');
    setPage(1);
    setError('');
    setLoading(false);
    setNotice('');
    setExportError('');
  };

  useEffect(() => {
    void loadReport();
    const checkIdentity = () => {
      if (reportContext.current && !isRateContextCurrent(reportContext.current)) invalidate();
    };
    window.addEventListener('focus', checkIdentity);
    window.addEventListener('storage', checkIdentity);
    window.addEventListener('workos:organization-scope-switch-requested', invalidate);
    const reload = () => { void loadReport(); };
    window.addEventListener('workos:organization-scope-changed', reload);
    return () => {
      generation.current++;
      pendingRead.current?.abort();
      window.removeEventListener('focus', checkIdentity);
      window.removeEventListener('storage', checkIdentity);
      window.removeEventListener('workos:organization-scope-switch-requested', invalidate);
      window.removeEventListener('workos:organization-scope-changed', reload);
    };
  }, []);

  const topIssueTypes = useMemo(() => {
    if (!report) return [];
    return (Object.entries(report.byType) as Array<[string, number]>)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
  }, [report]);

  const exportDemoReport = () => {
    if (!report) return;
    const issues = issueType ? report.issues.filter(issue => issue.issueType === issueType) : report.issues;
    const rows = issues.map(issue => ({
      generatedAt: report.generatedAt,
      confidenceScore: report.score,
      issueType: issue.issueType,
      entityType: issue.entityType,
      entityId: issue.entityId,
      entity: issue.entity,
      owner: issue.owner,
      impact: issue.impact,
      suggestedAction: issue.suggestedAction,
    }));
    const fallback = rows.length > 0 ? rows : [{
      generatedAt: report.generatedAt,
      confidenceScore: report.score,
      issueType: 'No open issues',
      entityType: '',
      entityId: '',
      entity: '',
      owner: '',
      impact: '',
      suggestedAction: '',
    }];
    const fileName = `data-quality-report-${new Date().toISOString().slice(0, 10)}.csv`;
    downloadCsv(fileName, issueType ? fallback.map(row => ({ ...row, filterIssueType: issueType })) : fallback);
    adminService.logAction('Export', 'Data Quality', `Exported ${issues.length} data-quality issue rows with score ${report.score}%`);
    setNotice(`Exported ${issues.length} data-quality issue${issues.length === 1 ? '' : 's'}.`);
  };

  const exportReport = async () => {
    if (!report || exportPending.current || !canExport()) return;
    const run = generation.current;
    const context = reportContext.current;
    const current = () => generation.current === run;
    exportPending.current = true;
    setExporting(true);
    setExportError('');
    setNotice('');
    try {
      if (context && !isRateContextCurrent(context)) return invalidate();
      if (localReport && isDemoFallbackAllowed() && !await checkBackend()) {
        if (current() && (!context || isRateContextCurrent(context)) && canExport()) exportDemoReport();
        return;
      }
      if (!context || localReport) throw new Error('Reload the report');
      const result = await adminService.exportDataQuality(issueType, context);
      if (!current()) return;
      if (!isRateContextCurrent(context) || !canExport()) return invalidate();
      downloadCsvText(result.fileName, result.csv);
      setNotice(`Exported ${result.issueCount} data-quality issue${result.issueCount === 1 ? '' : 's'}.`);
    } catch {
      if (current() && context && !isRateContextCurrent(context)) return invalidate();
      if (current()) setExportError('The export could not be confirmed. Check your access and try again.');
    } finally {
      if (current()) {
        exportPending.current = false;
        setExporting(false);
      }
    }
  };

  if (loading || !report) {
    return (
      <div className="space-y-4">
        <PageHeader title={title} breadcrumb={breadcrumb} />
        {loading ? (
          <div className="dashboard-card flex flex-wrap items-center justify-between gap-4 p-5">
            <div role="status" className="min-w-0 flex-1 basis-64">
              <p className="flex items-center gap-2 font-semibold text-heading">
                <RefreshCcw size={17} aria-hidden="true" className="shrink-0 text-primary motion-safe:animate-spin" />
                {slow ? 'Still checking data quality' : 'Checking data quality…'}
              </p>
              <p className="mt-1 text-sm text-body">
                {slow ? 'This is taking longer than usual. You can wait up to a minute or stop and reload the report.'
                  : 'Verifying employee records and exceptions for this workspace.'}
              </p>
            </div>
            {slow && <button type="button" className="btn-secondary min-h-11"
              onClick={() => stopWaiting()}>Stop waiting</button>}
          </div>
        ) : (
          <>
            {notice ? <p role="status" className="rounded-xl bg-bg-secondary p-4 text-sm text-heading">{notice}</p> :
            <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-900">
              {error || 'Workspace access changed. Reload the report for your current workspace.'}
            </p>}
            <button ref={retryRef} onClick={() => void loadReport(page, issueType, true)} className="btn-secondary min-h-11">Reload report</button>
          </>
        )}
      </div>
    );
  }

  const offset = (page - 1) * pageSize;
  const matchingCount = issueType ? report.byType[issueType] ?? 0 : report.issueCount;
  const issueTypes = Object.keys(report.byType);
  if (issueType && !issueTypes.includes(issueType)) issueTypes.push(issueType);
  issueTypes.sort((a, b) => a.localeCompare(b));
  const start = localReport ? offset : offset % qualityPageSize;
  const issues = localReport && issueType ? report.issues.filter(issue => issue.issueType === issueType) : report.issues;
  const visibleIssues = issues.slice(start, start + pageSize);
  const lastPage = Math.max(1, Math.ceil(matchingCount / pageSize));
  const changePage = (target: number, size = pageSize) => {
    if (exportPending.current || !rowOptions.includes(size)) return;
    const context = reportContext.current;
    if (context ? !isRateContextCurrent(context) : !localReport || !isDemoFallbackAllowed()) return invalidate();
    if (size === pageSize && target !== page) {
      pageDirection.current = target > page ? 'next' : 'previous';
      restoreFocus.current = true;
    }
    if (!localReport && serverPage(target, size) !== serverPage(page, pageSize)) {
      // Resizing keeps the first visible row, so only navigation can cross a batch.
      return void loadReport(target, issueType, true);
    }
    setPageSize(size);
    setPage(target);
  };
  const generated = new Date(report.generatedAt).toISOString();
  const selectType = (type: string) => void loadReport(1, type, true);
  const canViewEmployee = hasRatePermission('employees.view');

  return (
    <div className="space-y-5 text-sm leading-relaxed text-body [overflow-wrap:anywhere]">
      <PageHeader
        title={title}
        subtitle={`${localReport ? 'Demo' : 'Workspace'} snapshot · ${generated.slice(0,10)} at ${generated.slice(11,19)} UTC`}
        breadcrumb={breadcrumb}
        actions={
          <>
            <button disabled={exporting} onClick={() => selectType(issueType)} className="btn-secondary flex items-center gap-2">
              <RefreshCcw size={16} aria-hidden="true" /> Refresh
            </button>
            {canExport() && (
              <button disabled={exporting} onClick={exportReport} className="btn-primary flex items-center gap-2">
                <Download size={16} aria-hidden="true" /> {exporting ? 'Verifying CSV…' : 'Export CSV'}
              </button>
            )}
          </>
        }
      />
      {exportError && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-900">{exportError}</p>}
      {notice && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-emerald-900">{notice}</p>}

      <section aria-label="Workspace quality">
        <KPIStrip kpis={[
          {title: 'Open exceptions', value: report.issueCount, icon: 'AlertTriangle'},
          {title: 'Scoped employees', value: report.totalRecords, icon: 'Users'},
          {title: 'Confidence score', value: report.totalRecords ? report.score + '%' : 'Unavailable', icon: 'Activity'},
        ]} />
        <details className="-mt-3">
          <summary className="cursor-pointer font-medium text-heading">How the score works</summary>
          <p className="mt-2 max-w-3xl">
            The score starts at 100% and falls to zero at four exceptions per employee on average.
            It covers every issue type in this workspace. It cannot certify readiness for release.
          </p>
        </details>
      </section>
      {!report.totalRecords && <p role="status">No employees are visible in this scope. A confidence score requires employee records.</p>}

      {topIssueTypes.length > 0 && (
        <section aria-labelledby="quality-mix" className="@container">
          <h2 id="quality-mix" className="mb-2 font-semibold text-heading">Most frequent issues</h2>
          <div className="grid gap-2 @[33rem]:grid-cols-2 @[55rem]:grid-cols-3">
            {topIssueTypes.map(([type, count]) => (
              <button key={type} disabled={exporting} aria-pressed={issueType === type}
                onClick={() => selectType(type === issueType ? '' : type)}
                className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border-light bg-white px-3 py-2 text-left text-heading hover:border-primary aria-pressed:border-primary aria-pressed:ring-1 aria-pressed:ring-primary">
                <span>{type}</span>
                <Badge variant={issueType === type ? 'info' : 'neutral'} className="shrink-0 text-sm tabular-nums">{count}</Badge>
              </button>
            ))}
          </div>
        </section>
      )}

      <section aria-labelledby="quality-exceptions" className="@container dashboard-card">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border-light p-4">
          <div className="min-w-0 flex-[1_1_16rem]">
            <h2 id="quality-exceptions" className="text-base font-semibold text-heading">Exception review</h2>
            {issueType && <p className="font-medium">{issueType}</p>}
            <p role="status" className="tabular-nums">
              {visibleIssues.length && matchingCount > pageSize
                ? `Rows ${offset + 1}–${offset + visibleIssues.length} of ${matchingCount}`
                : `${visibleIssues.length} of ${matchingCount} rows`}
            </p>
            {canExport() && <p>CSV includes all current matches across pages.</p>}
          </div>
          <label className="min-w-0 max-w-full flex-[1_1_19rem] font-medium text-heading @[42rem]:max-w-sm">
            Issue type
            <select ref={filterRef} disabled={exporting} className="report-filter" value={issueType}
              onChange={event => selectType(event.currentTarget.value)}>
              <option value="">All issue types</option>
              {issueTypes.map(type => <option key={type} value={type}>{type} ({report.byType[type] ?? 0})</option>)}
            </select>
          </label>
        </div>
        {(page > 1 || matchingCount > rowOptions[0]) && (
          <nav aria-label="Exception pages" className="flex flex-wrap items-center justify-between gap-2 border-b border-border-light px-4 py-3">
            <label className="flex items-center gap-2 font-medium text-heading">
              Rows per page
              <select className="report-filter mt-0 w-auto" disabled={exporting} value={pageSize}
                onChange={event => {
                  const size = Number(event.currentTarget.value);
                  changePage(Math.floor(offset / size) + 1, size);
                }}>
                {rowOptions.map(size => <option key={size} value={size}>{size}</option>)}
              </select>
            </label>
            <span className="font-semibold tabular-nums text-primary-strong">
              {page <= lastPage ? `Page ${page} of ${lastPage}` : `Page ${page} unavailable`}
            </span>
            <div className="flex flex-wrap gap-1">
              <button className="btn-secondary grid size-11 place-items-center p-0 disabled:opacity-50" aria-label="First page" title="First page"
                disabled={exporting || page === 1} onClick={() => changePage(1)}><ChevronsLeft aria-hidden="true" size={16} /></button>
              <button ref={previousRef} className="btn-secondary min-h-11 px-2 disabled:opacity-50" aria-label="Previous page"
                disabled={exporting || page === 1} onClick={() => changePage(page - 1)}>Previous</button>
              <button ref={nextRef} className="btn-secondary min-h-11 px-2 disabled:opacity-50" aria-label="Next page"
                disabled={exporting || page >= lastPage} onClick={() => changePage(page + 1)}>Next</button>
              <button className="btn-secondary grid size-11 place-items-center p-0 disabled:opacity-50" aria-label="Last page" title="Last page"
                disabled={exporting || page === lastPage} onClick={() => changePage(lastPage)}><ChevronsRight aria-hidden="true" size={16} /></button>
            </div>
          </nav>
        )}
        {visibleIssues.length === 0 ? (
          <div className="p-5">
            <p>{matchingCount ? 'No exceptions remain on this page.' : 'No matching data-quality exceptions found.'}</p>
            {(issueType || page > 1) && <button disabled={exporting} onClick={() => selectType('')}
              className="btn-secondary mt-3 min-h-11">Show all issue types</button>}
          </div>
        ) : (
          <table className="report-roster w-full table-fixed text-left">
            <caption className="sr-only">Data quality exceptions · {issueType || 'All issue types'} · Page {page}</caption>
            <thead className="bg-slate-50 text-heading">
              <tr>{['Issue', 'Entity', 'Owner', 'Impact', 'Action'].map(label => <th key={label} scope="col">{label}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-border-light">
              {visibleIssues.map(issue => (
                <tr key={JSON.stringify([issue.entityType, issue.entityId, issue.issueType])} className="hover:bg-slate-50">
                  <td>
                    <Badge className="rounded-md text-sm" variant={issue.rateEvidence ? 'danger' : 'warning'}>{issue.issueType}</Badge>
                    <p className="mt-1">{issue.entityType}</p>
                  </td>
                  <td className="font-medium text-heading">
                    {issue.entityType === 'Employee' && canViewEmployee ? (
                      <Link to={`/employees/${encodeURIComponent(issue.entityId)}`} className="underline decoration-slate-400 underline-offset-4 hover:text-primary-strong">{issue.entity}</Link>
                    ) : issue.entity}
                    {issue.submissionPeriodEvidence && <details className="mt-2 font-normal text-body">
                      <summary className="cursor-pointer font-medium text-heading underline underline-offset-4">Submission deadline evidence</summary>
                      <p>{issue.submissionPeriodEvidence.periodCode} · {issue.submissionPeriodEvidence.periodStartsOn} – {issue.submissionPeriodEvidence.periodEndsOn}</p>
                      <p>Deadline {issue.submissionPeriodEvidence.deadlineAt.slice(0,16).replace('T',' ')} UTC</p>
                      <p>Grace ended {issue.submissionPeriodEvidence.graceEndsAt.slice(0,16).replace('T',' ')} UTC</p>
                    </details>}
                    {issue.approvalEvidence && <details className="mt-2 font-normal text-body">
                      <summary className="cursor-pointer font-medium text-heading underline underline-offset-4">Approval evidence</summary>
                      <p>{issue.approvalEvidence.severity} severity · {issue.approvalEvidence.reviewStatus}</p>
                      <p>Timesheet {issue.entityId}</p>
                      {issue.approvalEvidence.submissionId && <p>Submission {issue.approvalEvidence.submissionId}</p>}
                      {issue.approvalEvidence.approvalInstanceId && <p>Approval {issue.approvalEvidence.approvalInstanceId}</p>}
                      {issue.approvalEvidence.approvalStage && <p>Stage {issue.approvalEvidence.approvalStage}</p>}
                    </details>}
                    {issue.rateEvidence && <details className="mt-2 font-normal text-body">
                      <summary className="cursor-pointer font-medium text-heading underline underline-offset-4">Approved work evidence</summary>
                      <p>{issue.rateEvidence.severity} severity · Work date {issue.rateEvidence.workDate}</p>
                      <p>Submission {issue.rateEvidence.submissionId}</p>
                      <p>Decision {issue.rateEvidence.decisionId}</p>
                      <p>Project binding {issue.rateEvidence.projectBindingId}</p>
                      <p>Engagement {issue.rateEvidence.engagementId}</p>
                    </details>}
                  </td>
                  <td className="col-span-2" data-label="Owner">{issue.owner}</td>
                  <td className="col-span-2" data-label="Impact">{issue.impact}</td>
                  <td className="col-span-2 font-medium text-heading" data-label="Action">{issue.suggestedAction}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {visibleIssues.length > 10 && (
          <div className="border-t border-border-light p-4">
            <button className="btn-secondary min-h-11" disabled={exporting} onClick={() => filterRef.current?.focus()}>
              Back to filters and pages
            </button>
          </div>
        )}
      </section>
    </div>
  );
};
