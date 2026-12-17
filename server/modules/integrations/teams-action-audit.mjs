import {redactIdentityFields} from '../audit/scoped-history-view.mjs';

// The row ID links audit records without granting the ability to execute an action.
export function teamsActionAuditState(action, approval) {
  return {
    actionReference: action.id,
    action: action.action,
    expires_at: action.expires_at,
    used_at: action.used_at,
    ...(approval ? {approval: {id: approval.id, status: approval.status, decided_at: approval.decided_at}} : {}),
  };
}

export function teamsActionAuditReason(reason, bearer) {
  return reason ? redactIdentityFields(reason).replaceAll(bearer, '[redacted action token]') : null;
}
