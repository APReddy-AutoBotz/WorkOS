import { approvalKeys, approvalText, approvalUuid } from './work-approval.mjs';
export const INVOICE_ACTION_REQUIRED = 'invoice_batch.action_required';
export const INVOICE_ACTION_TRIGGERS = Object.freeze(/** @type {const} */ ([
  'EMPTY_DRAFT_ASSESSMENT',
  'EVIDENCE_REQUIRED',
  'RECONCILIATION_REQUIRED',
  'VALIDATION_REQUIRED',
  'EXPORT_PREPARATION_REQUIRED',
]));
const named = (x) =>
  approvalKeys(x, ['userId', 'role']) && approvalUuid(x.userId) && approvalText(x.role, 100);
// This validates the explicit template shape; the database remains the authority
// for source state, current actors, scope, recipients and persistence.
export const validInvoiceActionTemplate = (d) => {
  try {
    return (
      approvalKeys(d, ['entityType', 'engagementId', 'locale', 'key', 'subject', 'body']) &&
      d.entityType === 'InvoiceBatch' &&
      approvalText(d.engagementId) &&
      typeof d.locale === 'string' &&
      Intl.getCanonicalLocales(d.locale)[0] === d.locale &&
      d.key === INVOICE_ACTION_REQUIRED &&
      approvalText(d.subject, 200) &&
      approvalText(d.body, 8000) &&
      [d.subject, d.body].every((s) => !/[{}]/u.test(s.replaceAll('{{sourceRef}}', '')))
    );
  } catch {
    return false;
  }
};
export const invoiceActionNeeded = (s) =>
  Boolean(
    s &&
      s.state === 'Draft' &&
      s.current === true &&
      s.lineCount === 0 &&
      s.pendingStage === false &&
      s.trigger === 'EMPTY_DRAFT_ASSESSMENT',
  );
export const invoiceActionRecipients = (owner, preparer) => {
  if (!named(owner) || !named(preparer))
    throw new TypeError('Exact retained owner and preparer relationships are required.');
  const map = new Map();
  for (const [identity, reason] of [
    [owner, 'invoice_batch_owner'],
    [preparer, 'finance_preparer'],
  ]) {
    const entry = map.get(identity.userId) ?? { userId: identity.userId, relationships: [] };
    entry.relationships.push({ reason, role: identity.role });
    map.set(identity.userId, entry);
  }
  return [...map.values()]
    .sort((a, b) => a.userId.localeCompare(b.userId))
    .map((x) => ({ ...x, relationships: x.relationships.sort((a, b) => a.reason.localeCompare(b.reason)) }));
};
export const renderInvoiceActionNotice = (template, batchId) => {
  if (!validInvoiceActionTemplate(template) || !approvalUuid(batchId))
    throw new TypeError('An explicit invoice action template and source are required.');
  const render = (s) => s.replaceAll('{{sourceRef}}', `invoice-batch/${batchId}`);
  return { title: render(template.subject), body: render(template.body) };
};
