import { contractChargeGrant } from './contract-charge-sources.mjs';
import { assertCommercialAuthority } from '../commercial-drafting/service.mjs';

// Discovery is narrower than submission by known account. Never turn a valid
// invoice role into permission to browse the whole workforce.
export async function invoiceOwnerChoices(c, r, input, buildEmployeeScopeWhere, fail) {
  const {organizationId, legalEntityId} = r.organizationScope;
  const {engagementId, period, search, after} = input;
  const {rows: [engagement]} = await c.query(
    `select model from commercial_engagements
     where organization_id=$1 and legal_entity_id=$2 and id=$3 and billable and origin='manual'`,
    [organizationId, legalEntityId, engagementId],
  );
  const model = engagement?.model;
  if (!['time_and_materials','milestone','fixed_fee','retainer','managed_service'].includes(model)
      || (period && model !== 'managed_service'))
    throw fail(404, 'INVOICE_DRAFT_SOURCE', 'Scoped billing engagement unavailable.');

  const charge = model === 'fixed_fee' ? 'FIXED_FEE_INSTALLMENT'
    : model === 'retainer' ? 'RETAINER_PERIOD'
    : model === 'managed_service' ? (period ? 'MANAGED_SERVICE_PERIOD' : 'MANAGED_SERVICE_UNIT')
    : null;
  const params = [organizationId, legalEntityId, search, after ?? null];
  let source = '';
  if (charge) {
    const permission = contractChargeGrant(charge);
    await assertCommercialAuthority(c, r, permission);
    params.push(permission);
    source = 'and invoice_notice_actor_has($1,$2,u.id,role.name,$5)';
  } else if (model === 'milestone') {
    await assertCommercialAuthority(c, r, 'commercial.milestone_billing.view');
    source = "and milestone_billing_actor_valid($1,$2,u.id,role.name,'viewer')";
  }
  const visible = buildEmployeeScopeWhere(r, params, 'e');
  const {rows} = await c.query(
    `select u.id, e.name, e.employee_id as code, array_agg(role.name order by role.name) as roles
     from users u
     join employees e on e.id=u.employee_record_id and e.status='Active' and (${visible})
     join user_roles ur on ur.user_id=u.id
     join roles role on role.id=ur.role_id
     where u.status='Active' and ($4::uuid is null or u.id>$4)
       and (strpos(lower(e.name),lower($3))>0 or strpos(lower(e.employee_id),lower($3))>0)
       and invoice_draft_actor_valid($1,$2,u.id,role.name,'own') ${source}
     group by u.id,e.name,e.employee_id order by u.id limit 26`,
    params,
  );
  const users = rows.slice(0, 25);
  return {engagementId, period, search, users, nextAfter: rows.length > users.length ? users.at(-1).id : null};
}
