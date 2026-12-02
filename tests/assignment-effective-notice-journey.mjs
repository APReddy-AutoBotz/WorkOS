import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {assignmentEffectiveNoticeKey as key} from '../shared/assignment-effective-notice.mjs';
import {commercialFixture as f, migrateCommercialDatabase, withCommercialApi, withCommercialDatabase} from './support/commercial-drafting-test.mjs';
import {adoptAssignmentApproval, createApprovalAssignment, decideAssignment, getAssignmentApprovalSource,
  proposeAssignment, seedAssignmentApproval} from './support/assignment-approval-test.mjs';
import {WORK_APPROVAL_BASE} from './support/work-approval-test.mjs';

const ok = (response, expected = 200) => {
  assert.equal(response.status, expected, JSON.stringify(response.body));
  return response.body;
};
async function waitFor(read, ready, message) {
  const limit = Date.now() + 95_000;
  let actual;
  while (Date.now() < limit) {
    actual = await read();
    if (ready(actual)) return actual;
    await delay(750);
  }
  assert.fail(`${message}: ${JSON.stringify(actual)}`);
}

await withCommercialDatabase(async ({pool, databaseUrl}) => {
  await migrateCommercialDatabase(pool);
  const fixture = await seedAssignmentApproval(pool);
  const {identities:ids} = fixture;
  const scope = [f.organizationId, f.legalEntityId];
  const manager = ids.first.employeeRecordId;
  await pool.query("insert into user_roles(user_id,role_id) select $1,id from roles where name='ProjectManager'", [ids.first.id]);
  await pool.query('update projects set manager_id=$1 where id=$2', [manager, f.projectId]);
  await pool.query(`insert into teams_user_links (employee_id,teams_user_id,teams_tenant_id)
    values ($1,'synthetic-assignment-worker','synthetic-assignment-tenant')`, [f.ownerId]);
  await pool.query(`insert into notification_preferences(employee_id,event_type,in_app,email,teams)
    values ($1,$3,false,false,true), ($2,$3,false,false,false)`, [f.ownerId, manager, key]);
  const inbox = `${WORK_APPROVAL_BASE}/inbox`;
  const channelPath = `/api/notifications/assignment-channels/${key}`;
  const external = async id => (await pool.query(`select account_id, channel, status, recipient_reasons, channel_decision
    from assignment_notice_channel_deliveries where event_id=$1 order by channel, account_id`, [id])).rows;

  await withCommercialApi({databaseUrl, identities:ids, runBackgroundWorkers:true, onServerError:message=>console.error(message)}, async ({request}) => {
    for (const module of ['notifications', 'teams']) ok(await request(`/api/organization-setup/module-releases/${module}`, {
      method:'PUT', body:{enabled:true, expectedRevision:0, evidence:'Synthetic assignment notice fixture'},
    }), 201);
    const policy = {expectedOrganizationId:scope[0], expectedLegalEntityId:scope[1], expectedRevision:0,
      mode:'Required', locale:'en-GB', subject:'Review your assignment', body:'Open your workspace to review the current assignment.',
      reason:'Synthetic assignment notice channel policy'};
    const configure = (channel, body, identity = ids.manager) => request(`${channelPath}/${channel}`, {method:'PUT', body, identity});
    assert.equal((await configure('Email', policy, ids.reader)).status, 403);
    assert.equal((await configure('Email', {...policy, expectedLegalEntityId:f.otherLegalEntityId})).status, 409);
    ok(await configure('Email', policy), 201);
    ok(await configure('Teams', {...policy, mode:'Optional'}), 201);

    const opening = await createApprovalAssignment(request, fixture);
    const current = ok(await getAssignmentApprovalSource(request, opening.id, ids.requester)).source;
    const futureDate = new Date(Date.parse(`${fixture.today}T00:00:00Z`) + 2 * 86400_000).toISOString().slice(0,10);
    await pool.query(`update organization_profile_versions set effective_to=$2::date-1
      where organization_id=$1 and effective_to is null and effective_from < $2::date`, [scope[0], futureDate]);
    await pool.query(`insert into organization_profile_versions(organization_id,name,legal_name,product_display_name,
      support_contact,default_locale,default_time_zone,base_currency,fiscal_year_start,default_week_start,effective_from)
      values ($1,'Synthetic organization','Synthetic organization','Synthetic workforce','example@example.invalid',
        'en-GB','Asia/Kolkata','USD','01-01',1,$2)`, [scope[0], futureDate]);
    const future = ok(await request('/api/allocations', {method:'POST', body:{employee_id:f.ownerId, project_id:f.projectId,
      role_on_project:'Synthetic future assignment', percentage:10, start_date:futureDate, end_date:futureDate,
      billable:false, status:'Active', comments:'Synthetic prospective notice'}}));
    const scheduled = (await pool.query(`select q.effective_at, q.outcome, v.id from assignment_notice_schedule q
      join assignment_versions v on v.id=q.version_id where v.assignment_id=$1`, [future.id])).rows[0];
    assert.equal(scheduled.effective_at.toISOString(), new Date(`${futureDate}T00:00:00+05:30`).toISOString());
    await assert.rejects(pool.query(`insert into assignment_effective_notice_events(version_id,template_version,locale,title,body)
      values ($1,1,'en-US','Synthetic forged notice','Synthetic forged notice')`, [scheduled.id]), {code:'ASN03'});

    await adoptAssignmentApproval(request, fixture);
    let pending = ok(await proposeAssignment(request, fixture, current), 201).instance;
    const readEvents = async () => (await pool.query(`select e.version_id, q.approved_material, v.assignment_id, a.approval_transition_id
      from assignment_effective_notice_events e join assignment_notice_schedule q on q.version_id=e.version_id
      join assignment_notice_sources a on a.version_id=e.version_id join assignment_versions v on v.id=e.version_id
      order by v.sequence`)).rows;
    const openingEvents = await waitFor(readEvents, rows => rows.some(row => row.version_id === current.versionId), 'Opening notice was not received');
    assert.deepEqual(openingEvents, [{version_id:current.versionId, approved_material:false, assignment_id:opening.id, approval_transition_id:null}]);
    const workerInbox = ok(await request(inbox, {identity:ids.reader}));
    const worker = workerInbox.notifications.find(n => n.eventId === current.versionId);
    assert(worker, 'the affected worker can read their own notice');
    assert.equal(worker.eventKey, key);
    assert.equal(worker.channelDecision, 'Required');
    assert.deepEqual(worker.reasons, ['affected_worker']);
    const managerInbox = ok(await request(inbox, {identity:ids.first, role:'ProjectManager'}));
    const managerNotice = managerInbox.notifications.find(n => n.eventId === current.versionId);
    assert(managerNotice, 'the scoped project manager can read their own notice');
    assert.deepEqual(managerNotice.reasons, ['assignment_manager']);
    await assert.rejects(pool.query(`insert into assignment_effective_notice_recipients(version_id,user_id,reasons)
      values ($1,$2,array['assignment_manager'])`, [current.versionId, ids.requester.id]), {code:'ASN04'});
    const acknowledge = (id, ownerKey) => request(`${inbox}/${id}/read`, {method:'POST', identity:ids.reader, body:{expectedOwnerKey:ownerKey}});
    assert.equal((await acknowledge(managerNotice.id, workerInbox.ownerKey)).status, 404);
    assert.equal((await request(inbox, {identity:ids.reader, scope:{organizationId:scope[0], legalEntityId:f.otherLegalEntityId}})).status, 403);
    assert.ok(ok(await acknowledge(worker.id, workerInbox.ownerKey)).notification.readAt);
    ok(await acknowledge(worker.id, workerInbox.ownerKey));
    assert.equal((await pool.query('select count(*)::int as n from assignment_effective_notice_reads where recipient_id=$1', [worker.id])).rows[0].n, 1);
    ok(await decideAssignment(request, ids.manager, pending), 201);
    pending = ok(await request(`${WORK_APPROVAL_BASE}/assignments/instances/${pending.id}`, {identity:ids.second})).instance;
    const material = ok(await decideAssignment(request, ids.second, pending), 201).receipt;
    assert.equal(material.outcome.status, 'Approved');

    const results = await waitFor(()=>external(current.versionId), rows => rows.filter(row => row.status==='Accepted').length===3,
      'Required Email and opted-in Teams did not complete');
    assert.equal(results.length, 4);
    assert.equal(results.filter(row => row.channel==='Email' && row.channel_decision==='Required').length, 2);
    assert.deepEqual(results.filter(row => row.channel==='Teams').map(row=>[row.account_id,row.status]).sort(),
      [[ids.reader.id,'Accepted'],[ids.first.id,'Suppressed']].sort());
    const materialEvents = await waitFor(readEvents, rows => rows.some(row=>row.approved_material), 'Material notice was not received');
    assert.equal(materialEvents.length, 2);
    assert.equal(materialEvents[1].approval_transition_id, material.id);
    assert.equal((await pool.query('select outcome from assignment_notice_schedule where version_id=$1', [scheduled.id])).rows[0].outcome,'Pending');
    assert.equal((await pool.query(`select count(*)::int n from assignment_notice_channel_attempts a
      join assignment_notice_channel_deliveries d on d.id=a.delivery_id where d.event_id=$1 and a.outcome='Accepted'`, [current.versionId])).rows[0].n, 3);
    await pool.query('update projects set manager_id=$1 where id=$2', [f.ownerId, f.projectId]);
    const afterTransfer = ok(await request(inbox, {identity:ids.first, role:'ProjectManager'}));
    assert(!afterTransfer.notifications.some(n=>n.eventId===current.versionId));
  });
});
console.log('Effective assignment inbox, approval linkage, recipient fencing and mock Email/Teams passed.');
