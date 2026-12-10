import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Database, Download, RefreshCcw, ShieldCheck } from 'lucide-react';
import { PageHeader } from '../components/ui/PageHeader';
import { Card } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import { NoticeBanner } from '../components/ui/NoticeBanner';
import { adminService } from '../services/api';
import type { DataQualityReport } from '../types';
import { downloadCsv, downloadCsvText } from '../lib/csv';
import { api, checkBackend, isDemoFallbackAllowed, normalizeDataQualityReport } from '../services/apiClient';
import { captureRateContext, hasRatePermission, isRateContextCurrent } from '../services/rateCandidates';

const scoreVariant = (score: number): 'success' | 'warning' | 'danger' => {
  if (score >= 95) return 'success';
  if (score >= 85) return 'warning';
  return 'danger';
};

export const DataQuality = () => {
  const pageSize = 200;
  const [page, setPage] = useState(1);
  const [issueType, setIssueType] = useState('');
  const [localReport, setLocalReport] = useState(false);
  const [report, setReport] = useState<DataQualityReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const generation = useRef(0);
  const exportPending = useRef(false);
  const reportContext = useRef<ReturnType<typeof captureRateContext>>(null);

  const loadReport = async (requestedPage = 1, requestedIssueType = '') => {
    const run = ++generation.current;
    const current = () => generation.current === run;
    const context = captureRateContext(current);
    setIssueType(requestedIssueType);
    setLoading(true);
    setError('');
    setReport(null);
    setNotice('');
    setExportError('');
    try {
      reportContext.current = context;
      const demo = isDemoFallbackAllowed() && !await checkBackend();
      if (!demo && (!context || !isRateContextCurrent(context))) throw new Error('Choose an active organization and legal entity.');
      const query = new URLSearchParams({ page: String(requestedPage) });
      if (requestedIssueType) query.set('issueType', requestedIssueType);
      const result = demo ? await adminService.getDataQualityReport() : normalizeDataQualityReport(
        await api.requestWithContext<Record<string,unknown>>('GET',`/api/reports/data-quality?${query}`,undefined,context!),
      );
      if (current() && (context ? isRateContextCurrent(context) : isDemoFallbackAllowed())) {
        setReport(result);
        setPage(requestedPage);
        setLocalReport(demo);
      }
    } catch (err) {
      if (current()) setError(err instanceof Error ? err.message : 'Data quality report failed.');
    } finally {
      if (current()) setLoading(false);
    }
  };

  useEffect(() => {
    void loadReport();
    const invalidate = () => {
      generation.current++;
      reportContext.current = null;
      setReport(null);
      setLoading(false);
      setNotice('');
      setExportError('');
    };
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
    if (!report || exportPending.current || !hasRatePermission('reports.export')) return;
    const run = generation.current;
    const current = () => generation.current === run;
    const context = captureRateContext(current);
    exportPending.current = true;
    setExporting(true);
    setExportError('');
    setNotice('');
    try {
      if (isDemoFallbackAllowed() && !await checkBackend()) {
        if (current() && hasRatePermission('reports.export')) exportDemoReport();
        return;
      }
      if (!context || !isRateContextCurrent(context)) throw new Error('Scope unavailable');
      const result = await api.requestWithContext<{fileName:string; issueCount:number; csv:string}>(
        'POST','/api/reports/data-quality/export',issueType ? {issueType} : {},context,
      );
      if (!isRateContextCurrent(context)) return;
      if (!/^data-quality-report-\d{4}-\d{2}-\d{2}\.csv$/.test(result.fileName) ||
          typeof result.csv !== 'string' || !result.csv.length || !Number.isSafeInteger(result.issueCount) || result.issueCount < 0)
        throw new Error('Invalid data quality export');
      downloadCsvText(result.fileName,result.csv);
      setNotice(`Exported ${result.issueCount} data-quality issue${result.issueCount === 1 ? '' : 's'}.`);
    } catch {
      if (current()) setExportError('The export could not be confirmed. Check your access and try again.');
    } finally {
      exportPending.current = false;
      setExporting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex h-[55vh] items-center justify-center">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-primary/20 border-t-primary" />
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Data Quality"
          subtitle="Production handover checks for employee master, identity, capacity, and allocation integrity."
          breadcrumb={['Reports', 'Data Quality']}
        />
        <NoticeBanner type="danger" title="Report unavailable" message={error || 'No report payload was returned.'} />
        <button onClick={() => void loadReport(1, issueType)} className="btn-secondary px-4 py-2.5">Reload report</button>
      </div>
    );
  }

  const offset = (page - 1) * pageSize;
  const matchingCount = issueType ? report.byType[issueType] ?? 0 : report.issueCount;
  const issueTypes = Object.keys(report.byType);
  if (issueType && !issueTypes.includes(issueType)) issueTypes.push(issueType);
  issueTypes.sort((a, b) => a.localeCompare(b));
  const visibleIssues = localReport
    ? report.issues.filter(issue => !issueType || issue.issueType === issueType).slice(offset, offset + pageSize)
    : report.issues;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Data Quality"
        subtitle="Production handover checks for employee master, identity, capacity, and allocation integrity."
        breadcrumb={['Reports', 'Data Quality']}
        actions={
          <>
            <button disabled={exporting || !hasRatePermission('reports.export')} onClick={exportReport} className="btn-secondary flex items-center gap-2 px-4 py-2.5">
              <Download size={14} /> Export CSV
            </button>
            <button onClick={() => void loadReport(1, issueType)} className="btn-secondary flex items-center gap-2 px-4 py-2.5">
              <RefreshCcw size={14} /> Refresh
            </button>
          </>
        }
      />

      {exportError && <NoticeBanner type="danger" title="Data Quality Export" message={exportError} onClose={() => setExportError('')} />}
      {notice && (
        <NoticeBanner
          type="success"
          title="Data Quality Export"
          message={notice}
          onClose={() => setNotice('')}
        />
      )}

      <NoticeBanner
        type={report.issueCount === 0 ? 'success' : report.score >= 85 ? 'warning' : 'danger'}
        title={report.issueCount === 0 ? 'Ready for production data review' : 'Data issues need owner assignment'}
        message={`${report.issueCount} issue${report.issueCount === 1 ? '' : 's'} found across ${report.totalRecords} scoped employee records. Generated ${new Date(report.generatedAt).toLocaleString()}.`}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
        <Card className="p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-body/50">Confidence Score</p>
              <p className="mt-3 text-4xl font-black text-heading">{report.score}%</p>
            </div>
            <div className="rounded-2xl bg-orange-50 p-3 text-primary">
              <ShieldCheck size={22} />
            </div>
          </div>
          <Badge variant={scoreVariant(report.score)} className="mt-4">{report.score >= 95 ? 'Strong' : report.score >= 85 ? 'Review' : 'Blocked'}</Badge>
        </Card>
        <Card className="p-5">
          <p className="text-[10px] font-black uppercase tracking-widest text-body/50">Issue Count</p>
          <p className="mt-3 text-4xl font-black text-heading">{report.issueCount}</p>
          <p className="mt-2 text-xs font-medium text-body/60">Open data-quality exceptions</p>
        </Card>
        <Card className="p-5">
          <p className="text-[10px] font-black uppercase tracking-widest text-body/50">Scoped Records</p>
          <p className="mt-3 text-4xl font-black text-heading">{report.totalRecords}</p>
          <p className="mt-2 text-xs font-medium text-body/60">Employees visible to active role</p>
        </Card>
        <Card className="p-5">
          <p className="text-[10px] font-black uppercase tracking-widest text-body/50">Top Issue Type</p>
          <p className="mt-3 text-xl font-black text-heading">{topIssueTypes[0]?.[0] || 'None'}</p>
          <p className="mt-2 text-xs font-medium text-body/60">{topIssueTypes[0]?.[1] || 0} matching records</p>
        </Card>
      </div>

      {topIssueTypes.length > 0 && (
        <Card className="p-5">
          <div className="mb-4 flex items-center gap-2">
            <Database size={16} className="text-primary" />
            <h2 className="text-sm font-black uppercase tracking-widest text-heading">Issue Mix</h2>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {topIssueTypes.map(([type, count]) => (
              <div key={type} className="rounded-xl border border-border-light p-4">
                <p className="text-xs font-black text-heading">{type}</p>
                <p className="mt-2 text-2xl font-black text-primary">{count}</p>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-light p-5">
          <div className="flex items-center gap-2">
            {matchingCount === 0 ? <CheckCircle2 size={17} className="text-success" /> : <AlertTriangle size={17} className="text-primary" />}
            <h2 className="text-sm font-black uppercase tracking-widest text-heading">Open Exceptions</h2>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm font-medium text-heading">
              Issue type
              <select className="rounded-lg border border-border-light bg-white px-3 py-2" value={issueType}
                onChange={event => void loadReport(1, event.currentTarget.value)}>
                <option value="">All issue types</option>
                {issueTypes.map(type => <option key={type} value={type}>{type} ({report.byType[type] ?? 0})</option>)}
              </select>
            </label>
            <Badge variant="neutral">{visibleIssues.length} of {matchingCount} rows</Badge>
          </div>
        </div>
        {visibleIssues.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-bold text-heading">{matchingCount ? 'No exceptions remain on this page.' : 'No matching data-quality exceptions found.'}</p>
            <p className="mt-2 text-xs text-body/60">Keep this report in the UAT evidence pack before production handover.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-slate-50 text-[10px] font-black uppercase tracking-widest text-body/50">
                <tr>
                  <th className="px-5 py-3">Issue</th>
                  <th className="px-5 py-3">Entity</th>
                  <th className="px-5 py-3">Owner</th>
                  <th className="px-5 py-3">Impact</th>
                  <th className="px-5 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-light">
                {visibleIssues.map(issue => (
                  <tr key={`${issue.entityType}-${issue.entityId}-${issue.issueType}`} className="align-top hover:bg-orange-50/40">
                    <td className="px-5 py-4">
                      <Badge variant={issue.rateEvidence ? 'danger' : 'warning'}>{issue.issueType}</Badge>
                      <p className="mt-2 text-[10px] font-bold uppercase tracking-widest text-body/40">{issue.entityType}</p>
                    </td>
                    <td className="px-5 py-4 text-xs font-bold text-heading">
                      {issue.entityType === 'Employee' ? (
                        <Link to={`/employees/${issue.entityId}`} className="hover:text-primary">{issue.entity}</Link>
                      ) : issue.entity}
                      {issue.submissionPeriodEvidence && <details className="mt-2 max-w-xs break-all font-medium text-body">
                        <summary className="cursor-pointer">Submission deadline evidence</summary>
                        <p>{issue.submissionPeriodEvidence.periodCode} · {issue.submissionPeriodEvidence.periodStartsOn} – {issue.submissionPeriodEvidence.periodEndsOn}</p>
                        <p>Deadline {issue.submissionPeriodEvidence.deadlineAt.slice(0,16).replace('T',' ')} UTC</p>
                        <p>Grace ended {issue.submissionPeriodEvidence.graceEndsAt.slice(0,16).replace('T',' ')} UTC</p>
                      </details>}
                      {issue.approvalEvidence && <details className="mt-2 max-w-xs break-all font-medium text-body">
                        <summary className="cursor-pointer">Approval evidence</summary>
                        <p>{issue.approvalEvidence.severity} severity · {issue.approvalEvidence.reviewStatus}</p>
                        <p>Timesheet {issue.entityId}</p>
                        {issue.approvalEvidence.submissionId && <p>Submission {issue.approvalEvidence.submissionId}</p>}
                        {issue.approvalEvidence.approvalInstanceId && <p>Approval {issue.approvalEvidence.approvalInstanceId}</p>}
                        {issue.approvalEvidence.approvalStage && <p>Stage {issue.approvalEvidence.approvalStage}</p>}
                      </details>}
                      {issue.rateEvidence && <details className="mt-2 max-w-xs break-all font-medium text-body">
                        <summary className="cursor-pointer">Approved work evidence</summary>
                        <p>{issue.rateEvidence.severity} severity · Work date {issue.rateEvidence.workDate}</p>
                        <p>Submission {issue.rateEvidence.submissionId}</p>
                        <p>Decision {issue.rateEvidence.decisionId}</p>
                        <p>Project binding {issue.rateEvidence.projectBindingId}</p>
                        <p>Engagement {issue.rateEvidence.engagementId}</p>
                      </details>}
                    </td>
                    <td className="px-5 py-4 text-xs font-medium text-body/70">{issue.owner}</td>
                    <td className="max-w-xs px-5 py-4 text-xs font-medium leading-relaxed text-body/70">{issue.impact}</td>
                    <td className="max-w-xs px-5 py-4 text-xs font-bold leading-relaxed text-heading">{issue.suggestedAction}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(page > 1 || matchingCount > pageSize) && (
          <nav aria-label="Exception pages" className="flex items-center justify-between border-t border-border-light px-5 py-3">
            <button className="btn-secondary" disabled={page === 1} onClick={() => void loadReport(page - 1, issueType)}>Previous page</button>
            <span>Page {page}</span>
            <button className="btn-secondary" disabled={offset + pageSize >= matchingCount} onClick={() => void loadReport(page + 1, issueType)}>Next page</button>
          </nav>
        )}
      </Card>
    </div>
  );
};
