// These CHECK functions turn nested permission errors into false. Check the
// caller's access before INSERT so a deployment fault is not a stale policy.
const approval = [
  'valid_commercial_approval_definition',
  'valid_work_approval_definition',
  'valid_approval_stage_duration',
  'valid_approval_stage_reminder',
  'valid_approval_escalation_target',
  'valid_stage_overdue_message',
];
const valuation = ['valid_governed_tm_policy', 'valid_uncapped_tm_policy'];

async function checkAccess(client, validators, logError) {
  // Earlier upgrade fixtures predate some nested checks. Only test installed
  // functions here. PostgreSQL still enforces the actual definition constraint.
  const { rows } = await client.query(
    `select validator from unnest($1::text[]) as validator
     where pg_catalog.has_function_privilege(
       pg_catalog.to_regprocedure('public.' || validator || '(jsonb)'), 'EXECUTE'
     ) is false limit 1`,
    [validators],
  );
  if (!rows.length) return;
  logError?.({ code: 'POLICY_VALIDATION_DENIED_' + rows[0].validator });
  throw Object.assign(new Error('Policy validation is unavailable. Ask an administrator to check the setup.'), {
    statusCode: 503,
    code: 'POLICY_VALIDATION_UNAVAILABLE',
  });
}

export const checkApprovalPolicyAccess = (client, logError) => checkAccess(client, approval, logError);
export const checkValuationPolicyAccess = (client, logError) => checkAccess(client, valuation, logError);
