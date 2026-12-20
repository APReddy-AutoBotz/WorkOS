// The desk and Access Preview describe the same prerequisites. Only the API
// can authorize the current session, report scope and individual records.
export const invoiceDraftViewKeys = [
  'commercial.contracts.view',
  'commercial.tm_billing.view',
  'commercial.invoice_drafts.view',
  'employees.view',
  'notifications.view',
] as const;

export const reconciliationViewKeys = [...invoiceDraftViewKeys, 'commercial.invoice_export.view'] as const;
export const reportExportKey = 'reports.export';
