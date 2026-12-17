import {startPeriodicWorker} from '../../runtime-lifecycle.mjs';
import {assignmentEffectiveNoticeKey, assignmentEffectiveTemplateId} from '../../../shared/assignment-effective-notice.mjs';
import {enqueueAssignmentEffectiveChannels} from './protected-approval-channel-queue.mjs';
import {processAssignmentNoticeChannels} from './protected-approval-channel-worker.mjs';

async function recipients(client, source, scope, options) {
  const {rows:relationships} = await client.query(`
    select related.id, u.id as user_id,
      coalesce(case when related.id = $3 then 'affected_worker' end, 'assignment_manager') as reason,
      $4 in (related.id, related.employee_id) as manages
    from employees related
    left join users u on u.employee_record_id = related.id and u.status = 'Active'
    where (related.organization_id, related.legal_entity_id) = ($1, $2)
      and (related.id = $3 or $4 in (related.id, related.employee_id))
    order by related.id
  `, [scope.organizationId, scope.legalEntityId, source.employee_id, source.manager_id]);
  if (!relationships.some(row => row.reason === 'affected_worker') ||
      (source.manager_id && relationships.filter(row => row.manages).length !== 1)) return null;

  const resolved = [];
  for (const row of relationships) {
    if (!row.user_id) return null;
    const user = await options.fetchUserAuthRowByWhere(client, 'where u.id = $1', [row.user_id]);
    if (!user || !(await client.query(`select 1 from users u join user_organization_scopes s on s.user_id = u.id
        where (u.id, s.organization_id, s.legal_entity_id, u.employee_record_id) = ($1, $2, $3, $4)
            and u.status = 'Active' and s.active for share of u, s`,
    [user.id, scope.organizationId, scope.legalEntityId, row.id])).rowCount) return null;
    const required = ['notifications.view', 'employees.view', 'projects.view'];
    if (row.reason === 'assignment_manager') required.push('allocations.view');
    let authorized = false;
    for (const role of user.roles) {
      const permissions = await options.getEffectivePermissionsForUser(client, user.id, role);
      if (!required.every(permission => permissions.includes(permission))) continue;
      const actor = {organizationScope:scope, user:{sub:user.id, activeRole:role, permissions,
        employeeRecordId:user.employee_record_id, employeeId:user.employee_id, countryDirectorId:user.country_director_id}};
      const parameters = [source.employee_id, source.project_id];
      const worker = options.buildEmployeeScopeWhere(actor, parameters, 'worker');
      const project = options.buildProjectScopeWhere(actor, parameters, 'p');
      if ((await client.query(`select 1 from employees worker cross join projects p
          where worker.id = $1 and p.id = $2 and ${worker} and ${project}`, parameters)).rowCount) {
        authorized = true;
        break;
      }
    }
    if (!authorized) return null;
    const reasons = row.reason === 'affected_worker' && row.manages ? [row.reason, 'assignment_manager'] : [row.reason];
    resolved.push({accountId:user.id, reasons});
  }
  return resolved;
}

async function claim(client) {
  return (await client.query(`
    select q.version_id, v.organization_id, v.legal_entity_id, v.assignment_id,
      v.snapshot->>'employeeId' as employee_id, v.snapshot->>'projectId' as project_id, s.operation_id
    from assignment_notice_schedule q join assignment_notice_sources s on s.version_id = q.version_id
    join assignment_versions v on v.id = s.version_id
    where q.outcome = 'Pending' and q.next_check_at <= statement_timestamp()
    order by q.next_check_at, q.version_id limit 1 for update of q skip locked
  `)).rows[0];
}

async function eligible(client, versionId) {
  return (await client.query(`select
      q.opens_assignment and not exists (
        select 1 from assignment_versions next where next.assignment_id = v.assignment_id
          and next.sequence > v.sequence and next.recorded_at < q.effective_at
      ) as opening_valid,
      q.approved_material and not exists (
        select 1 from assignment_approval_transitions t
        join assignment_approval_instances i on i.id = t.instance_id
        join assignment_versions next on next.assignment_id = v.assignment_id
          and next.sequence > v.sequence and next.recorded_at < q.effective_at
        cross join lateral jsonb_each(i.proposed_definition) as field(key, value)
        where t.id = s.approval_transition_id and field.value is distinct from i.before_snapshot->field.key
          and next.snapshot->field.key is distinct from field.value
      ) as material_valid
    from assignment_notice_schedule q join assignment_notice_sources s on s.version_id = q.version_id
    join assignment_versions v on v.id = q.version_id
    where q.version_id = $1
  `, [versionId])).rows[0];
}

const settle = (client, version, outcome) => client.query(
  'update assignment_notice_schedule set outcome = $2, last_issue = null where version_id = $1', [version, outcome]);
const retry = (client, version, issue) => client.query(`update assignment_notice_schedule
  set next_check_at = clock_timestamp() + interval '5 minutes', last_issue = $2 where version_id = $1`, [version, issue]);

async function deliver(client, notice, options) {
  const scope = {organizationId:notice.organization_id, legalEntityId:notice.legal_entity_id};
  const {rows:[source]} = await client.query(`select a.employee_id, a.project_id, nullif(p.manager_id, '') as manager_id
    from project_allocations a join projects p on (p.organization_id, p.legal_entity_id, p.id) = (a.organization_id, a.legal_entity_id, a.project_id)
    where (a.organization_id, a.legal_entity_id, a.id, a.employee_id, a.project_id) = ($1,$2,$3,$4,$5)
    for share of a, p`, [scope.organizationId, scope.legalEntityId, notice.assignment_id, notice.employee_id, notice.project_id]);
  const valid = source && await eligible(client, notice.version_id);
  if (!(valid?.opening_valid || valid?.material_valid)) {
    await settle(client, notice.version_id, 'Superseded');
    return;
  }
  const accounts = await recipients(client, source, scope, options);
  if (!accounts) {
    await retry(client, notice.version_id, 'RECIPIENT_UNAVAILABLE');
    return;
  }
  const title = valid.opening_valid ? 'Assignment is effective' : 'Approved assignment change is effective';
  await client.query(`insert into assignment_effective_notice_events(version_id, template_version, locale, title, body)
    values ($1, 1, 'en-US', $2, $3)`, [notice.version_id, title, 'Review the current assignment in your workspace.']);
  for (const account of accounts) {
    const {rows:[record]} = await client.query(`insert into assignment_effective_notice_recipients(version_id, user_id, reasons)
        values ($1, $2, $3) returning id`, [notice.version_id, account.accountId, account.reasons]);
    await enqueueAssignmentEffectiveChannels(client, {organizationScope:scope}, {
      eventKey:assignmentEffectiveNoticeKey, eventId:notice.version_id, recipientId:record.id,
      accountId:account.accountId, reasons:account.reasons, operationId:notice.operation_id,
      locale:'en-US', templateId:assignmentEffectiveTemplateId,
    });
  }
  await settle(client, notice.version_id, 'Delivered');
}

export async function processAssignmentEffectiveNotices(pool, options, limit = 10) {
  for (let i = 0; i < limit; i += 1) {
    const client = await pool.connect();
    let discard = false;
    try {
      await client.query('begin');
      const notice = await claim(client);
      if (!notice) {
        await client.query('commit');
        return;
      }
      await client.query('savepoint assignment_notice_delivery');
      try {
        await deliver(client, notice, options);
      } catch (error) {
        await client.query('rollback to savepoint assignment_notice_delivery');
        await retry(client, notice.version_id, 'PROCESSING_UNAVAILABLE');
        console.error('Assignment notice delivery unavailable.', /^[A-Z0-9]{5}$/.test(error?.code) ? error.code : 'UNAVAILABLE');
      }
      await client.query('commit');
    } catch (error) {
      await client.query('rollback').catch(() => { discard = true; });
      throw error;
    } finally {
      client.release(discard);
    }
  }
}

export function startAssignmentEffectiveNoticeWorker(pool, server, providers, options) {
  const stop = startPeriodicWorker(async () => {
    if (!pool) return;
    try {
      await processAssignmentEffectiveNotices(pool, options);
    } catch (error) {
      console.error('Assignment notice processing unavailable.', /^[A-Z0-9]{5}$/.test(error?.code) ? error.code : 'UNAVAILABLE');
    }
    try {
      await processAssignmentNoticeChannels(pool, providers, options);
    } catch (error) {
      console.error('Assignment notice channel processing unavailable.', /^[A-Z0-9]{5}$/.test(error?.code) ? error.code : 'UNAVAILABLE');
    }
  });
  server.once('close', stop);
  return stop;
}
