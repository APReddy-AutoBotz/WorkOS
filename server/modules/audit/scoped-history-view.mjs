import {managedServiceAuditFields} from '../commercial-drafting/managed-service-audit.mjs';
import {safeNotificationMetadata, safeNotificationDeliveryResults, isNotificationDeliveryEvent} from '../notifications/delivery-diagnostics.mjs';

const sensitiveIdentityKeys = new Set([
  'entraobjectid',
  'providersubject',
  'providerupn',
  'teamstenantid',
  'teamsuser',
  'teamsupn',
  'teamsuserid',
  'upn',
]);
const sensitiveHistoryKeys = new Set(['actionurl']);
const bearerTeamsActionUrlPattern = /(?:https?:\/\/[^\s\"'<>]*?)?\/teams\/actions\/([a-z0-9_-]+)/gi;
const teamsActionTokenPattern = /^(?:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|[a-f0-9]{64})$/i;

const normalizeKey = key => key.toLowerCase().replaceAll('_', '').replaceAll('-', '');

const collectSensitiveHistoryValues = (value, values = {identities:new Set(), actionTokens:new Set()}) => {
  if (typeof value === 'string') {
    for (const [, token] of value.matchAll(bearerTeamsActionUrlPattern)) {
      if (teamsActionTokenPattern.test(token)) values.actionTokens.add(token);
    }
    return values;
  }
  if (Array.isArray(value)) {
    value.forEach(item => collectSensitiveHistoryValues(item, values));
    return values;
  }
  if (!value || typeof value !== 'object') return values;
  for (const [key, child] of Object.entries(value)) {
    if (sensitiveIdentityKeys.has(normalizeKey(key)) && typeof child === 'string' && child) values.identities.add(child);
    collectSensitiveHistoryValues(child, values);
  }
  return values;
};

export const redactIdentityFields = value => {
  return redactHistoryWithValues(value, collectSensitiveHistoryValues(value));
};

const redactHistoryText = (value, actionTokens) => {
  if (typeof value !== 'string') return value;
  let redacted = value.replace(bearerTeamsActionUrlPattern, '[redacted action URL]');
  for (const token of actionTokens) redacted = redacted.replaceAll(token, '[redacted action token]');
  return redacted;
};

const redactHistoryWithValues = (value, sensitiveValues) => {
  if (typeof value === 'string') return redactHistoryText(value, sensitiveValues.actionTokens);
  if (Array.isArray(value)) return value.map(item => redactHistoryWithValues(item, sensitiveValues));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key, child]) => {
      const normalizedKey = normalizeKey(key);
      return !sensitiveIdentityKeys.has(normalizedKey)
        && !sensitiveHistoryKeys.has(normalizedKey)
        && !(normalizedKey === 'id' && containsSensitiveIdentityValue(child, sensitiveValues.identities));
    })
    .map(([key, child]) => [key, redactHistoryWithValues(child, sensitiveValues)]));
};

const containsSensitiveIdentityValue = (reference, sensitiveValues) => {
  if (typeof reference !== 'string' || !reference) return false;
  const normalizedReference = reference.toLowerCase();
  return [...sensitiveValues].some(value => normalizedReference.includes(value.toLowerCase()));
};

// General audit access is independent of confidential commercial access.
const protectedCommercialAuditFields = {
  ...managedServiceAuditFields,
  'Project Cost': ['id','bindingId','incurredOn','currency','status'],
  'Fixed Fee Transition': ['approvalId','engagementId','policyId','snapshotId'],
  'Fixed Fee Period Statement': ['id','engagementId','periodId','revision','version','token','reductionExplained'],
};

const sharedCommercialAuditValue = (value, entityType, fields) => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  let snapshot = value;
  if (entityType === 'Project Cost' && Object.hasOwn(value,'binding_id')) {
    snapshot = {id:value.id,bindingId:value.binding_id,incurredOn:value.incurred_on,
      currency:value.currency,status:value.decision??'Pending'};
  }
  if (entityType === 'Fixed Fee Period Statement' && Object.hasOwn(value,'reductionExplanation')) {
    snapshot = {...value,reductionExplained:value.reductionExplanation!=null};
  }
  return Object.fromEntries(fields.filter(field=>Object.hasOwn(snapshot,field)).map(field=>[field,snapshot[field]]));
};

export const redactAuditHistoryRows = rows => rows.map(({authority_origin_transaction: _transaction, ...row}) => {
  const sensitiveValues = collectSensitiveHistoryValues([
    row.old_value, row.new_value, row.details, row.reason, row.entity_id, row.source_identifier,
  ]);
  const redacted = {
    ...row,
    old_value: redactHistoryWithValues(row.old_value, sensitiveValues),
    new_value: redactHistoryWithValues(row.new_value, sensitiveValues),
  };
  if (row.module === 'Notifications' && row.action === 'Send Notification') {
    for (const key of ['old_value','new_value']) {
      if (redacted[key] && typeof redacted[key] === 'object' && !Array.isArray(redacted[key]))
        redacted[key] = {...redacted[key],deliveryResults:safeNotificationDeliveryResults(redacted[key].deliveryResults)};
    }
  }
  for (const key of ['details', 'reason']) {
    if (Object.hasOwn(row, key)) redacted[key] = redactHistoryText(row[key], sensitiveValues.actionTokens);
  }
  for (const key of ['entity_id', 'source_identifier']) {
    if (Object.hasOwn(row, key)) {
      redacted[key] = containsSensitiveIdentityValue(row[key], sensitiveValues.identities)
        ? null : redactHistoryText(row[key], sensitiveValues.actionTokens);
    }
  }
  const commercialFields = row.module === 'Commercial Drafting' && Object.hasOwn(protectedCommercialAuditFields,row.entity_type)
    ? protectedCommercialAuditFields[row.entity_type] : null;
  if (commercialFields) {
    redacted.old_value = sharedCommercialAuditValue(redacted.old_value,row.entity_type,commercialFields);
    redacted.new_value = sharedCommercialAuditValue(redacted.new_value,row.entity_type,commercialFields);
    redacted.reason = null;
    redacted.details = 'Commercial evidence retained in the scoped finance record.';
  }
  return redacted;
});

export const redactIntegrationHistoryRows = rows => rows.map(row => {
  const sensitiveValues = collectSensitiveHistoryValues([row.request_payload, row.response_payload, row.entity_id]);
  return {
    ...row,
    entity_id: row.event_type === 'EntraLoginRejected' || containsSensitiveIdentityValue(row.entity_id, sensitiveValues.identities)
      ? null
      : redactHistoryText(row.entity_id, sensitiveValues.actionTokens),
    request_payload: isNotificationDeliveryEvent(row.event_type) ? {} : redactHistoryWithValues(row.request_payload, sensitiveValues),
    response_payload: isNotificationDeliveryEvent(row.event_type)
      ? safeNotificationMetadata(row.response_payload,row.status==='Failed')
      : redactHistoryWithValues(row.response_payload, sensitiveValues),
  };
});
