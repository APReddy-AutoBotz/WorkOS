import {quoteCsvCell} from './csv-cell.mjs';

export const timesheetApprovalCsvHeader = ['Employee', 'EmployeeId', 'WeekEnding', 'Status', 'ProjectOrClient', 'WorkType',
  'Category', 'Date', 'Hours', 'Remark', 'ApprovedBy', 'RejectedBy', 'RejectionReason'].map(quoteCsvCell).join(',');

export const timesheetApprovalCsvLine = (sheet, entry) => '\n' + [
  sheet.employeeName, sheet.employeeId, sheet.weekEnding, sheet.status,
  entry.projectName || entry.clientName || '', entry.workType, entry.category || '', entry.date,
  entry.hours, entry.remark || '', sheet.approvedBy || '', sheet.rejectedBy || '',
  sheet.rejectionReason || sheet.rejectionNote || '',
].map(quoteCsvCell).join(',');

export const timesheetApprovalCsvFilename = date => 'timesheet-approval-export-' + date + '.csv';

export const timesheetApprovalMatchesSearch = (sheet, workerSearch, projectSearch) =>
  sheet.employeeName.toLowerCase().includes(workerSearch.toLowerCase())
  && (!projectSearch || sheet.entries.some(entry =>
    (entry.projectName || entry.clientName || '').toLowerCase().includes(projectSearch.toLowerCase())));

export const timesheetApprovalObservation = (filters, checksum) =>
  JSON.stringify([filters.status, filters.week, filters.workerSearch, filters.projectSearch, filters.timesheetIds, checksum]);
