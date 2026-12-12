import { adminService, allocationService, clientService, employeeService, exportCatalogReport, projectService, timesheetService, utilizationReportService } from '../services/api';
import type { CatalogReport } from '../services/api';
import { downloadCsv, downloadCsvText } from './csv';
import {brandedCsvFilename} from '../../shared/report-filename.mjs';

import { productConfig } from '../config/productConfig';
import { term, termPlural, termPluralTitle, termTitle } from '../config/terminology';
import { checkBackend, getOrganizationScope, isDemoFallbackAllowed } from '../services/apiClient';
import type { OrganizationScope } from '../services/apiClient';
import {authService} from '../services/authService';
import {getEffectivePermissions} from '../services/permissions';
import {captureRateContext, isRateContextCurrent} from '../services/rateCandidates';
const matchesScope = (expected: OrganizationScope | null, current: OrganizationScope | null) => (
  expected?.organizationId === current?.organizationId
  && expected?.legalEntityId === current?.legalEntityId
);
export type CsvExportOutcome = 'completed' | 'completed-original-scope' | 'cancelled' | 'history-unconfirmed';
export interface ReportExportOption {
  id: keyof typeof reportPermissions;
  title: string;
  description: string;
  fileName: string;
  category: 'Workforce' | 'Delivery' | 'Planning' | 'Time' | 'Governance';
}

// Match the read permissions on each server command. The server still checks
// current grants and record scope independently for every export.
const reportPermissions = {
  master_emp: ['employees.view', 'projects.view', 'timesheets.submit'],
  master_client: ['clients.view'],
  master_prj: ['projects.view'],
  util_report: ['reports.view_utilization'],
  timesheet_logs: ['timesheets.submit', 'employees.view'],
  alloc_matrix: ['projects.view', 'timesheets.submit'],
  system_audit: ['audit.view'],
};

const reportOptions = (): ReportExportOption[] => [
  { id: 'master_emp', title: `${termTitle('employee')} Master Export`, description: `${termPluralTitle('employee')}, reporting ${termPlural('manager')}, ${termPlural('regionalOwner')}, capacity, and identity placeholders.`, fileName: 'employees.csv', category: 'Workforce' },
  { id: 'master_client', title: 'Client Master Export', description: `Client ownership, industry, status, and ${productConfig.terminology.regionalOwner} scope.`, fileName: 'clients.csv', category: 'Delivery' },
  { id: 'master_prj', title: `${termTitle('project')} Master Export`, description: `${termPluralTitle('project')}, clients, ${termPlural('manager')}, dates, status, and ${term('engagement')} attributes.`, fileName: 'projects.csv', category: 'Delivery' },
  { id: 'util_report', title: 'Utilization Analysis', description: `Planned and actual utilization summary by ${term('employee')}.`, fileName: 'utilization-report.csv', category: 'Planning' },
  { id: 'timesheet_logs', title: `${termTitle('worklog')} Audit Export`, description: `${termTitle('worklog')} status, entries, work type, and approval evidence.`, fileName: 'timesheets.csv', category: 'Time' },
  { id: 'alloc_matrix', title: 'Allocation Matrix', description: `${termTitle('employee')}-${term('project')} assignments, allocation percentages, and effective dates.`, fileName: 'allocations.csv', category: 'Planning' },
  { id: 'system_audit', title: 'Full Traceability Audit',
    description: 'The latest 500 audit records in the selected legal entity.', fileName: 'audit-logs.csv', category: 'Governance' },
];

export const getReportExportOptions = () => {
  const granted = new Set(getEffectivePermissions(authService.getCurrentUser()));
  if (!granted.has('reports.export')) return [];
  return reportOptions().filter(({id}) => reportPermissions[id].every(key => granted.has(key)));
};

const catalogResources: Partial<Record<string, CatalogReport>> = {
  master_emp: 'employee-directory',
  master_client: 'client-master',
  master_prj: 'project-master',
  timesheet_logs: 'worklog-audit',
  alloc_matrix: 'allocation-matrix',
};

export const downloadAuditedCsv = async (
  fileName: string,
  rows: object[],
  channel: string,
  status: 'Success' | 'Partial' | 'Failed' = 'Success',
  expectedScope: OrganizationScope | null = getOrganizationScope(),
): Promise<CsvExportOutcome> => {
  if (!matchesScope(expectedScope, getOrganizationScope())) return 'cancelled';
  downloadCsv(fileName, rows);

  try {
    await adminService.saveImportExportLog({
      operation: 'Export',
      channel,
      fileName,
      status,
      totalRows: rows.length,
      validRows: status === 'Failed' ? 0 : rows.length,
      errorRows: status === 'Failed' ? rows.length : 0,
    }, expectedScope, true);
  } catch {
    // The browser download already started. A failed or scope-invalidated history
    // or audit write must not be reported as though the file was cancelled.
    return 'history-unconfirmed';
  }
  return matchesScope(expectedScope, getOrganizationScope()) ? 'completed' : 'completed-original-scope';
};

export const brandedReportFilename = (filename: string) => brandedCsvFilename(filename, productConfig.reportBrand);

export type ReportReceipt = {
  fileName: string;
  sourceDate?: string;
  generatedAt: string;
  recordCount: number;
};

export const downloadReportExport = async (id: string, {
  current = () => true, onReceipt,
}: {current?: () => boolean; onReceipt?: (receipt: ReportReceipt) => void} = {}): Promise<CsvExportOutcome> => {
  const expectedScope = getOrganizationScope();
  const option = getReportExportOptions().find(item => item.id === id);
  if (!option) throw new Error('This report is unavailable for the current role.');
  const context = captureRateContext(current);
  const stillSelected = () => current() && matchesScope(expectedScope, getOrganizationScope())
    && (!context || isRateContextCurrent(context));
  if (!stillSelected()) return 'cancelled';

  if (!isDemoFallbackAllowed() || await checkBackend()) {
    if (!stillSelected()) return 'cancelled';
    if (!context) throw new Error('Select an active scope before downloading the report.');
    const resource = catalogResources[id];
    const result = resource ? await exportCatalogReport(resource, context)
      : id === 'system_audit' ? await adminService.exportScopedAuditHistory({mode:'traceability'}, context)
      : await utilizationReportService.exportAnalysis(context);
    if (!stillSelected()) return 'cancelled';

    const {fileName, csv, generatedAt, recordCount} = result;
    downloadCsvText(fileName, csv);
    const sourceDate = 'sourceDate' in result && typeof result.sourceDate === 'string' ? result.sourceDate : undefined;
    onReceipt?.({fileName, generatedAt, recordCount, sourceDate});
    return 'completed';
  }

  let rows: object[];
  if (id === 'master_emp') {
    rows = (await employeeService.getAll()).map(e => ({ ...e, mappedCountryDirectorIds: e.mappedCountryDirectorIds.join('|') }));
  } else if (id === 'master_client' || id === 'timesheet_logs') {
    rows = id === 'master_client'
      ? (await clientService.getAll()).map(client => ({ ...client, countryDirectorIds: client.countryDirectorIds.join('|') }))
      : (await timesheetService.getAll()).map(t => ({ ...t, entries: JSON.stringify(t.entries) }));
  } else if (id === 'master_prj') {
    rows = await projectService.getAll();
  } else if (id === 'alloc_matrix') {
    rows = await allocationService.getAll();
  } else if (id === 'system_audit') {
    rows = await adminService.getAuditLogs();
  } else {
    const [employees, report] = await Promise.all([employeeService.getAll(), utilizationReportService.getPlanned()]);
    const verifiedPlans = new Map(report.rows.map(worker => [worker.id, worker]));
    rows = employees.map(e => ({
      employeeId: e.employeeId,
      name: e.name,
      department: e.department,
      country: e.country,
      plannedUtilization: verifiedPlans.get(e.id)?.plannedUtilization ?? '',
      actualUtilization: e.actualUtilization,
      activeProjectCount: verifiedPlans.get(e.id)?.activeProjectCount ?? '',
      status: e.status,
    }));
  }

  if (!stillSelected()) return 'cancelled';
  const fileName = brandedReportFilename(option.fileName);
  return downloadAuditedCsv(fileName, rows, option.title, 'Success', expectedScope);
};
