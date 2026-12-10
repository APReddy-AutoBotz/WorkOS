import {formatPercent} from './metric-display.mjs';
import {toCsv} from './csv-records.mjs';

export const matchesWorklogMonth = (sheet, month) => month === 'all' || sheet.weekEnding.startsWith(month);
export const matchesWorklogStatus = (sheet, status) => status === 'Consolidated'
  || status === 'Approved Only' && sheet.status === 'Approved'
  || status === 'Pending Review' && sheet.status === 'Submitted';
export const matchesWorklogSearch = (sheet, search) =>
  sheet.employeeName.toLowerCase().includes(search.toLowerCase());

export function approvedWorklogPercent(hours, count, weeklyHours) {
  if (!Number.isFinite(weeklyHours) || weeklyHours <= 0 || count <= 0 || !Number.isFinite(hours)) return null;
  return hours / (count * weeklyHours) * 100;
}

export const worklogPercent = (sheet, weeklyHours) => sheet.status === 'Approved'
  ? approvedWorklogPercent(sheet.billableHours, 1, weeklyHours) : null;
export const worklogPercentLabel = (sheet, actual) => sheet.status !== 'Approved'
  ? 'Not approved' : actual === null ? 'Unavailable' : formatPercent(actual);

export const actualWorklogFilename = mode => mode === 'global'
  ? 'actual-utilization-global-report.csv' : 'actual-utilization-visible-logs.csv';

export function actualWorklogExportRows(sheets, mode, weeklyHours) {
  return sheets.map(sheet => ({
    employeeId: sheet.employeeId,
    employeeName: sheet.employeeName,
    weekEnding: sheet.weekEnding,
    totalHours: sheet.totalHours,
    billableHours: sheet.billableHours,
    ...(mode === 'global' ? {
      actualUtilization: worklogPercentLabel(sheet, worklogPercent(sheet, weeklyHours)),
      status: sheet.status,
      submittedAt: sheet.submittedAt || '',
      approvedAt: sheet.approvedAt || '',
      rejectedAt: sheet.rejectedAt || '',
      rejectionReason: sheet.rejectionReason || '',
    } : {
      status: sheet.status,
      entries: JSON.stringify(sheet.entries),
    }),
  }));
}

export function actualWorklogSelection(sheets, filters, weeklyHours) {
  const filtered = sheets.filter(sheet => matchesWorklogMonth(sheet, filters.month)
    && matchesWorklogStatus(sheet, filters.status)
    && (filters.mode === 'global' || matchesWorklogSearch(sheet, filters.search)));
  const rows = actualWorklogExportRows(filtered, filters.mode, weeklyHours);
  const csv = toCsv(rows);
  const ids = filtered.map(sheet => sheet.id);
  return {rows, csv, ids, observation: JSON.stringify([filters.sourceDate, weeklyHours, ids, csv])};
}
