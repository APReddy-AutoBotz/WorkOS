import {recordAuditEvent} from './modules/audit/audit-record.mjs';

export async function lockLinkedWorkerAccess(client, req, employeeId) {
  const {organizationId, legalEntityId} = req.organizationScope;
  const {rows} = await client.query(`
    with accounts as materialized (
      select id, status from users where employee_record_id=$1 order by id for update
    ), memberships as materialized (
      select user_id, active from user_organization_scopes
      where organization_id=$2 and legal_entity_id=$3 and user_id in (select id from accounts)
      order by user_id for update
    )
    select accounts.id, accounts.status, memberships.active as scope_active
    from accounts left join memberships on memberships.user_id=accounts.id order by accounts.id
  `, [employeeId, organizationId, legalEntityId]);
  return new Map(rows.map(({id, ...access}) => [id, {employee_id: employeeId, ...access}]));
}

function accessSyncReason(prior, access, via) {
  if (!prior) return `Provisioned worker account through ${via}`;
  if (prior.status === access.status) return `Synchronized legal-entity membership through ${via}`;
  return `${access.status === 'Disabled' ? 'Exited' : 'Reactivated'} through ${via}`;
}

export async function auditLinkedWorkerAccess(client, req, employeeId, before, {via, reason, ...evidence}) {
  const after = await lockLinkedWorkerAccess(client, req, employeeId);
  for (const [id, access] of after) {
    const prior = before.get(id);
    if (prior && prior.status === access.status && prior.scope_active === access.scope_active) continue;
    await recordAuditEvent(client, req, {
      module: 'Identity',
      action: 'Synchronize Worker Account Access',
      entityType: 'User',
      entityId: id,
      oldValue: prior ?? null,
      newValue: access,
      details: 'Synchronized account status and legal-entity membership with worker lifecycle',
      ...evidence,
      reason: reason ?? accessSyncReason(prior, access, via),
    });
  }
}

export const workerHistoryClosureAudit = (employeeId, closed, reason) => ({
  module:'Workforce',
  action:'Close Superseded Worker History',
  entityType:'Employee',
  entityId:employeeId,
  oldValue:{...closed,effective_to:null},
  newValue:closed,
  reason,
  details:'Closed the preceding worker lifecycle version',
});

export const initializeNewWorkerLifecycle = async (client, {
  employeeId,
  organizationId,
  legalEntityId,
  actorId,
  isNew,
}) => {
  if (!isNew) return false;

  const profile = await client.query(`
    insert into worker_profiles (employee_id, organization_id, legal_entity_id, lifecycle_status, effective_from)
    select e.id, $2, $3,
      case e.status when 'Exited' then 'Exited' when 'On Leave' then 'On Leave' else 'Active' end,
      coalesce(e.joining_date, e.created_at::date, current_date)
    from employees e
    where e.id=$1 and e.organization_id=$2 and e.legal_entity_id=$3
  `, [employeeId, organizationId, legalEntityId]);
  if (profile.rowCount !== 1) throw new Error('New worker profile initialization failed');
  const history = await client.query(`
    insert into worker_history (employee_id, organization_id, legal_entity_id, effective_from, status, snapshot, actor_id)
    select e.id, $2, $3, wp.effective_from, wp.lifecycle_status, to_jsonb(e), $4
    from employees e
    join worker_profiles wp on wp.employee_id=e.id and wp.organization_id=$2 and wp.legal_entity_id=$3
    where e.id=$1 and e.organization_id=$2 and e.legal_entity_id=$3
  `, [employeeId, organizationId, legalEntityId, actorId]);
  if (history.rowCount !== 1) throw new Error('Initial worker history creation failed');
  return true;
};

const reactivationConflict = () => {
  const error = new Error('Worker reactivation conflicts with existing history');
  error.code = 'WORKER_VERSION_CONFLICT';
  return error;
};

const lifecycleDateOnly = value => value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);

/** Read-only lifecycle check shared by Employee Master preview and apply. */
export const assertWorkerMayReactivate = async (client, {
  employeeId,
  organizationId,
  legalEntityId,
  effectiveFrom,
  status,
}) => {
  if (!['Active', 'On Leave'].includes(status)) throw reactivationConflict();
  const effectiveDate = lifecycleDateOnly(effectiveFrom);
  const profile = (await client.query(`
    select lifecycle_status, effective_from::text effective_from
    from worker_profiles
    where employee_id=$1 and organization_id=$2 and legal_entity_id=$3
    for update
  `, [employeeId, organizationId, legalEntityId])).rows[0];
  const latest = (await client.query(`
    select status, effective_from::text effective_from, effective_to::text effective_to
    from worker_history
    where employee_id=$1 and organization_id=$2 and legal_entity_id=$3
    order by worker_history.effective_from desc limit 1 for update
  `, [employeeId, organizationId, legalEntityId])).rows[0];

  if (
    !profile || !latest ||
    !['Exited', 'Disabled'].includes(profile.lifecycle_status) ||
    latest.status !== profile.lifecycle_status ||
    lifecycleDateOnly(profile.effective_from) !== lifecycleDateOnly(latest.effective_from) ||
    latest.effective_to != null ||
    effectiveDate <= lifecycleDateOnly(latest.effective_from)
  ) throw reactivationConflict();

  return {profile, latest};
};

// Call inside the same transaction as the employee and linked-identity writes.
export const synchronizeWorkerReactivation = async (client, {
  employeeId,
  organizationId,
  legalEntityId,
  actorId,
  effectiveFrom,
  status,
  reason,
  source,
}) => {
  const effectiveDate = lifecycleDateOnly(effectiveFrom);
  const {profile, latest} = await assertWorkerMayReactivate(client, {
    employeeId, organizationId, legalEntityId, effectiveFrom: effectiveDate, status,
  });

  try {
    const closed = await client.query(`
      update worker_history set effective_to=$4::date - 1
      where employee_id=$1 and organization_id=$2 and legal_entity_id=$3
        and effective_from=$5 and status=$6 and effective_to is null
      returning id::text id,status,effective_from::text effective_from,effective_to::text effective_to
    `, [employeeId, organizationId, legalEntityId, effectiveDate, lifecycleDateOnly(latest.effective_from), profile.lifecycle_status]);
    if (closed.rowCount !== 1) throw reactivationConflict();

    const history = await client.query(`
      insert into worker_history (employee_id, organization_id, legal_entity_id, effective_from, status, snapshot, actor_id)
      select e.id, $2, $3, $4::date, $5::text,
        jsonb_build_object('status', $5::text, 'reason', $6::text, 'source', $7::text, 'previousStatus', $8::text, 'employee', to_jsonb(e)), $9
      from employees e
      where e.id=$1 and e.organization_id=$2 and e.legal_entity_id=$3 and e.status=$5::text
      returning employee_id
    `, [employeeId, organizationId, legalEntityId, effectiveDate, status, reason, source, profile.lifecycle_status, actorId]);
    if (history.rowCount !== 1) throw reactivationConflict();

    const updatedProfile = await client.query(`
      update worker_profiles
      set lifecycle_status=$4, effective_from=$5, updated_at=now()
      where employee_id=$1 and organization_id=$2 and legal_entity_id=$3
        and lifecycle_status=$6 and effective_from=$7
      returning employee_id
    `, [employeeId, organizationId, legalEntityId, status, effectiveDate, profile.lifecycle_status, lifecycleDateOnly(profile.effective_from)]);
    if (updatedProfile.rowCount !== 1) throw reactivationConflict();

    await restoreLinkedWorkerIdentity(client, { employeeId, organizationId, legalEntityId });
    return closed.rows[0];
  } catch (error) {
    if (['23P01', '23505', '23514'].includes(error.code)) throw reactivationConflict();
    throw error;
  }
};

export const disableLinkedWorkerIdentity = async (client, {
  employeeId,
  organizationId,
  legalEntityId,
}) => {
  const users = await client.query(`
    update users set status='Disabled', updated_at=now()
    where employee_record_id=$1
    returning id
  `, [employeeId]);
  if (users.rowCount) {
    const scopes = await client.query(`
      update user_organization_scopes set active=false
      where user_id=any($1::uuid[]) and organization_id=$2 and legal_entity_id=$3
      returning user_id
    `, [users.rows.map(user => user.id), organizationId, legalEntityId]);
    if (scopes.rowCount !== users.rowCount) {
      throw new Error('Linked worker identity scope synchronization failed');
    }
  }
  return users.rowCount;
};

export const restoreLinkedWorkerIdentity = async (client, {
  employeeId,
  organizationId,
  legalEntityId,
}) => {
  const users = await client.query(`
    update users set status='Active', updated_at=now()
    where employee_record_id=$1
    returning id
  `, [employeeId]);
  if (users.rowCount) {
    const scopes = await client.query(`
      update user_organization_scopes set active=true
      where user_id=any($1::uuid[]) and organization_id=$2 and legal_entity_id=$3
      returning user_id
    `, [users.rows.map(user => user.id), organizationId, legalEntityId]);
    if (scopes.rowCount !== users.rowCount) {
      const error = new Error('Linked worker identity scope synchronization failed');
      error.code = 'WORKER_IDENTITY_SYNC_CONFLICT';
      throw error;
    }
  }
  return users.rowCount;
};
