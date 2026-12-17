import {assertReleaseGrantUpgrade, expectedMigrationsFrom} from './support/expected-migrations.mjs';
import assert from 'node:assert/strict';
import {runMigrations} from '../server/migrate.mjs';
import {commercialFixture as f,withCommercialDatabase,migrateCommercialDatabase,withCommercialApi} from './support/commercial-drafting-test.mjs';
import {seedActualWork,adoptActualInputs,actualCapacityDefinition} from './support/actual-work-test.mjs';
import {withPreCalendarLeaveMigrations} from './support/calendar-leave-test.mjs';
import {checkLegacyLeaveDates} from './support/legacy-leave-dates.mjs';
import {shiftCapacityDate} from '../shared/worker-capacity.mjs';
import {readCalendarLeaveQuote} from '../shared/calendar-leave.mjs';
const table=async(p,t)=>(await p.query(`select to_jsonb(t) value from ${t} t order by to_jsonb(t)::text`)).rows;

async function checkBalanceReceipt(pool, request, employee) {
  const target = {employee_id: f.ownerId, leave_type_id: 'leave-type-unpaid'};
  const submit = date => request('/api/leave/requests', {
    method: 'POST', identity: employee,
    body: {...target, start_date: date, end_date: date, reason: 'Synthetic unpaid absence'},
  });
  const approvedLeave = await submit('2032-06-07');
  assert.equal(approvedLeave.status, 200, JSON.stringify(approvedLeave.body));
  const approval = await request('/api/leave/requests/' + approvedLeave.body.id + '/status', {
    method: 'PATCH', body: {status: 'Approved', comments: 'Synthetic confirmed absence'},
  });
  assert.equal(approval.status, 200, JSON.stringify(approval.body));
  const pendingLeave = await submit('2032-06-08');
  assert.equal(pendingLeave.status, 200, JSON.stringify(pendingLeave.body));

  const save = (values, identity) => request('/api/leave/balances', {
    method: 'POST', identity, body: {...target, year: 2032, opening_days: 8, ...values},
  });
  const stored = async id => {
    const {rows: [row]} = await pool.query('select * from leave_balances where id = $1', [id]);
    return JSON.parse(JSON.stringify(row));
  };
  const history = async id => (await pool.query(`select action, old_value, new_value, organization_id, legal_entity_id
    from audit_logs where entity_type='LeaveBalance' and entity_id=$1 order by created_at, id`, [id])).rows;

  const created = await save({});
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const id = created.body.id;
  assert.deepEqual(created.body, await stored(id));
  assert.equal(Number(created.body.used_days), 1);
  assert.equal(Number(created.body.pending_days), 1);
  assert.equal(Number(created.body.available_days), 6);
  const [creation] = await history(id);
  assert.equal(creation.action, 'Create Leave Balance');
  assert.equal(creation.old_value, null);
  assert.deepEqual(creation.new_value, created.body);
  assert.equal(creation.organization_id, f.organizationId);
  assert.equal(creation.legal_entity_id, f.legalEntityId);

  const updated = await save({id, adjusted_days: 0.5});
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  assert.equal(Number(updated.body.available_days), 6.5);
  assert.deepEqual(updated.body, await stored(id));
  const savedHistory = await history(id);
  assert.equal(savedHistory.length, 2);
  assert.equal(savedHistory[1].action, 'Update Leave Balance');
  assert.deepEqual(savedHistory[1].old_value, created.body);
  assert.deepEqual(savedHistory[1].new_value, updated.body);

  assert.equal((await save({id}, employee)).status, 403);
  await pool.query(`create function refuse_balance_audit() returns trigger language plpgsql as $$
    begin raise exception 'Synthetic balance audit refusal'; end $$`);
  await pool.query(`create trigger refuse_balance_audit before insert on audit_logs
    for each row when (new.entity_type='LeaveBalance') execute function refuse_balance_audit()`);
  const refused = await save({id, opening_days: 12});
  assert.equal(refused.status, 500);
  assert.deepEqual(await stored(id), updated.body);
  assert.deepEqual(await history(id), savedHistory);
  await pool.query('drop trigger refuse_balance_audit on audit_logs');
}

async function checkAmendedLeaveBalance(pool, request, identity) {
  const annual = 'leave-type-annual';
  const sick = 'leave-type-sick';
  const source = '2030-06-03';
  const destination = '2031-06-02';
  await pool.query(`insert into leave_balances
    (employee_id, leave_type_id, balance_year, accrued_days, adjusted_days)
    values ($1, $2, 2030, 24, -23), ($1, $2, 2031, 24, -24), ($1, $3, 2030, 24, -24)`,
    [f.ownerId, annual, sick]);
  const body = (date, type) => ({
    leave_type_id: type, start_date: date, end_date: date, reason: 'Synthetic amended leave'
  });
  const created = await request('/api/leave/requests', {
    method: 'POST', identity, body: {...body(source, annual), employee_id: f.ownerId}
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const edit = (date, type) => request('/api/leave/requests/' + created.body.id, {
    method: 'PATCH', identity, body: body(date, type)
  });
  const snapshot = async () => Promise.all(
    ['leave_requests', 'leave_balances', 'approval_records', 'audit_logs', 'leave_calendar_evidence'].map(name => table(pool, name))
  );
  const deny = async (date, type) => {
    const before = await snapshot();
    const result = await edit(date, type);
    assert.equal(result.status, 422, 'an unfunded destination must reject the amendment');
    assert.match(result.body.error, /Insufficient leave balance/);
    assert.deepEqual(await snapshot(), before, 'rejection preserves the reservation and workflow evidence');
  };
  await deny(destination, annual);
  await deny(source, sick);
  assert.equal((await edit(source, annual)).status, 200, 'the original reservation can be reused');
  const adjust = (year, days) => pool.query(`update leave_balances set adjusted_days = $4
    where employee_id = $1 and leave_type_id = $2 and balance_year = $3`, [f.ownerId, annual, year, days]);
  await adjust(2030, -23.5);
  await deny(source, annual);
  await adjust(2031, -23);
  const moved = await edit(destination, annual);
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  const balances = await pool.query(`select balance_year, pending_days::float8 as pending, available_days::float8 as available
    from leave_balances where employee_id = $1 and leave_type_id = $2 and balance_year in (2030, 2031)
    order by balance_year`, [f.ownerId, annual]);
  assert.deepEqual(balances.rows, [
    {balance_year: 2030, pending: 0, available: 0.5}, {balance_year: 2031, pending: 1, available: 0}
  ]);
}
await withCommercialDatabase(async ({pool}) => withPreCalendarLeaveMigrations(async rootDir => {
  await runMigrations({pool, rootDir, logger:{log(){}}});
  await seedActualWork(pool);
  await pool.query(`insert into leave_requests(id,employee_id,leave_type_id,start_date,end_date,total_days,status,reason)
    values('synthetic-before061',$1,'leave-type-annual','2020-01-01','2020-01-02',0.5,'Approved','Synthetic existing ambiguous legacy source')`, [f.ownerId]);
  await pool.query(`insert into approval_delegations(id,delegator_id,delegate_id,role,start_date,end_date,updated_at)
    values('synthetic-prior-grant',$1,$2,'TeamLead',current_date,current_date,'2020-05-01T12:34:56Z')`, [f.ownerId,f.otherOwnerId]);
  const keep = ['employees','leave_requests','leave_balances','approval_records','role_permissions','worker_capacity_versions',
    'worker_capacity_evidence','actual_work_evidence','timesheets','timesheet_entries','work_submission_evidence'];
  const snapshot = async () => Object.fromEntries(await Promise.all(keep.map(async t => [t, await table(pool,t)])));
  const before = await snapshot();
  for (const row of before.leave_requests) row.value.calendar_evidence_id = null;
  assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom('061_wos04_calendar_leave_intake'));
  const migratedGrant = await pool.query("select granted_at = updated_at as preserved from approval_delegations where id='synthetic-prior-grant'");
  assert.equal(migratedGrant.rows[0].preserved, true);
  assert.deepEqual(await table(pool,'leave_calendar_evidence'),[]);
  const upgraded = await snapshot();
  assertReleaseGrantUpgrade(before.role_permissions.map(row => row.value), upgraded.role_permissions.map(row => row.value));
  assert.deepEqual({...upgraded,role_permissions:before.role_permissions},before);
  assert.deepEqual((await migrateCommercialDatabase(pool)).applied,[]);
  assert.deepEqual(await snapshot(),upgraded);
}));
await withCommercialDatabase(async({pool,databaseUrl})=>{await migrateCommercialDatabase(pool);const{identities,today}=await seedActualWork(pool);await pool.query("insert into role_permissions(role_name,permission_key,enabled)values('Employee','leave.self_service',true)on conflict(role_name,permission_key)do update set enabled=true");await withCommercialApi({enableLeave:true, databaseUrl,identities,timeZone:'Pacific/Kiritimati'},async({request})=>{
 const quotePath=id=>'/api/v1/leave-calendar/workers/'+id+'/period?',params=(from=today,to=today)=>new URLSearchParams({startsOn:from,endsOn:to}),quote=(from=today,to=today,id=f.ownerId,options={})=>request(quotePath(id)+params(from,to),{identity:identities.reader,...options}),post=(q,extra={},options={})=>request('/api/leave/requests',{method:'POST',identity:identities.reader,body:{employee_id:f.ownerId,leave_type_id:'leave-type-annual',start_date:q.startsOn,end_date:q.endsOn,total_days:99,expected_calendar_token:q.sourceToken,reason:'Synthetic private request',...extra},...options}),capacity=(from=today,to=today)=>request('/api/v1/worker-capacity/workers/'+f.ownerId+'/period?'+params(from,to)),direct=(id,status)=>request('/api/leave/requests/'+id+'/status',{method:'PATCH',body:{status,comments:'Synthetic business decision'}}),history=(id,before)=>request('/api/v1/leave-calendar/requests/'+id+'/history'+(before?'?before='+before:''),{identity:identities.reader});
 await checkAmendedLeaveBalance(pool, request, identities.reader);
 await checkBalanceReceipt(pool, request, identities.reader);
 await checkLegacyLeaveDates(pool, databaseUrl, identities, request);
 assert.equal((await quote()).body.quote.mode,'legacy');assert.equal((await quote(today,today,f.foreignOwnerId)).status,404);assert.equal((await quote(today,today,f.ownerId,{authenticated:false})).status,401);assert.equal((await quote(today,shiftCapacityDate(today,-1))).status,400);assert.equal((await quote('2026-12-31','2027-01-01')).status,400);await adoptActualInputs(request,today);
 let q=(await quote()).body.quote;assert.equal(q.mode,'calendar');assert.equal(q.totalDaysExact,'1');readCalendarLeaveQuote(q,f.ownerId,today,today);assert.doesNotMatch(JSON.stringify(q),/private|email|reason.*Synthetic|contract|margin|cost_rate/);
 const keepRead=['leave_requests','leave_balances','approval_records','audit_logs','leave_calendar_evidence','timesheets','timesheet_entries'],beforeRead=Object.fromEntries(await Promise.all(keepRead.map(async t=>[t,await table(pool,t)])));await quote();for(const t of keepRead)assert.deepEqual(await table(pool,t),beforeRead[t],'quote is neutral');
 let created=await post(q);assert.equal(created.status,200,JSON.stringify(created.body));const id=created.body.id;assert.equal(Number(created.body.total_days),1);assert.equal(created.body.start_date,today);assert.equal(created.body.end_date,today);assert(created.body.calendar_evidence_id);const first=(await pool.query('select * from leave_calendar_evidence where id=$1',[created.body.calendar_evidence_id])).rows[0];assert.equal(first.quote.days[0].fractionExact,'1');await assert.rejects(pool.query("insert into leave_calendar_evidence select gen_random_uuid(),organization_id,legal_entity_id,employee_id,request_id,2,starts_on,ends_on,total_days,input_canonical,source_token,quote,actor_id,active_role,source,now()from leave_calendar_evidence where id=$1",[first.id]),{code:'WCL01'});const forged=await pool.connect();try{await forged.query('begin');await forged.query("select set_config('workos.calendar_leave_context',$1,true)",[JSON.stringify({actorId:first.actor_id,activeRole:first.active_role,organizationId:first.organization_id,legalEntityId:first.legal_entity_id,employeeId:first.employee_id})]);await assert.rejects(forged.query("insert into leave_calendar_evidence select gen_random_uuid(),organization_id,legal_entity_id,employee_id,request_id,2,starts_on,ends_on,total_days,input_canonical,source_token,jsonb_set(quote,'{days,0,fractionExact}','\"0\"'),actor_id,active_role,source,now()from leave_calendar_evidence where id=$1",[first.id]),{code:'WCL02'});}finally{await forged.query('rollback');forged.release();}assert.equal((await capacity()).body.result.totals.availableHoursExact,'8','Submitted leave is not a capacity reduction');let balance=(await pool.query('select * from leave_balances where employee_id=$1 and leave_type_id=$2 and balance_year=$3',[f.ownerId,'leave-type-annual',Number(today.slice(0,4))])).rows[0];assert.equal(Number(balance.pending_days),1);assert.equal(Number(balance.used_days),0);assert.equal((await post(q)).status,422,'existing overlap contract');
 const approval=(await pool.query("select * from approval_records where entity_type='LeaveRequest'and entity_id=$1",[id])).rows[0];assert(approval);await pool.query("insert into working_calendar_holidays(id,organization_id,calendar_id,holiday_date,label,holiday_type,active,effective_from)values('synthetic-calendar-stale',$1,'synthetic-actual-calendar',$2,'Synthetic current holiday','Company',true,'1970-01-01')",[f.organizationId,today]);assert.equal((await quote()).body.quote.totalDaysExact,'0');assert.equal((await direct(id,'Approved')).status,409);assert.equal((await request('/api/approvals/'+approval.id+'/status',{method:'PATCH',body:{status:'Approved'}})).status,409);assert.equal((await pool.query('select status from leave_requests where id=$1',[id])).rows[0].status,'Submitted');assert.equal((await request('/api/leave/requests/'+id,{method:'PATCH',identity:identities.reader,body:{leave_type_id:'leave-type-annual',start_date:today,end_date:today,expected_calendar_token:q.sourceToken,reason:'Synthetic stale edit'}})).status,409);await pool.query("delete from working_calendar_holidays where id='synthetic-calendar-stale'");q=(await quote()).body.quote;
 for(let i=0;i<11;i++){const edit=await request('/api/leave/requests/'+id,{method:'PATCH',identity:identities.reader,body:{leave_type_id:'leave-type-annual',start_date:today,end_date:today,expected_calendar_token:q.sourceToken,reason:'Synthetic explicit revision '+i}});assert.equal(edit.status,200,JSON.stringify(edit.body));}
 let h=await history(id);assert.equal(h.status,200);assert.equal(h.body.evidence.length,10);assert.equal(h.body.evidence[0].sequence,12);assert.equal(h.body.nextBefore,3);const older=await history(id,h.body.nextBefore);assert.deepEqual(older.body.evidence.map(e=>e.sequence),[2,1]);assert.deepEqual((await pool.query('select * from leave_calendar_evidence where id=$1',[first.id])).rows[0],first);await assert.rejects(pool.query('update leave_calendar_evidence set quote=quote where id=$1',[first.id]));await assert.rejects(pool.query('delete from leave_calendar_evidence where id=$1',[first.id]));assert.equal((await history(id+'-missing')).status,404);
 assert.equal((await request('/api/approvals/'+approval.id+'/status',{method:'PATCH',body:{status:'Approved',comments:'Synthetic generic decision on current calendar'}})).status,200);let cap=(await capacity()).body.result;assert.equal(cap.totals.leaveReductionHoursExact,'8');assert.equal(cap.totals.availableHoursExact,'0');balance=(await pool.query('select * from leave_balances where employee_id=$1 and balance_year=$2',[f.ownerId,Number(today.slice(0,4))])).rows[0];assert.equal(Number(balance.pending_days),0);assert.equal(Number(balance.used_days),1);await assert.rejects(pool.query('update leave_requests set total_days=2 where id=$1',[id]));await assert.rejects(pool.query('update leave_requests set calendar_evidence_id=null where id=$1',[id]));assert.equal((await request('/api/leave/requests/'+id,{method:'PATCH',identity:identities.reader,body:{leave_type_id:'leave-type-annual',start_date:today,end_date:today,reason:'Synthetic approved edit denied'}})).status,422);
 const actual=(await request('/api/v1/actual-work/workers/'+f.ownerId+'/period?'+params())).body.result;assert.equal(actual.includedHoursExact,'0');assert.equal(actual.status,'not_applicable');const {randomUUID}=await import('node:crypto');const proof=await request('/api/v1/actual-work/workers/'+f.ownerId+'/evidence',{method:'POST',body:{startsOn:today,endsOn:today,expectedSourceToken:actual.sourceToken,requestId:randomUUID(),reason:'Synthetic immutable new leave actual proof'}});assert.equal(proof.status,201,JSON.stringify(proof.body));const frozen=(await pool.query('select * from actual_work_evidence where id=$1',[proof.body.evidence.id])).rows[0];
 const release = (enabled,expectedRevision) => request('/api/organization-setup/module-releases/leave',{method:'PUT',body:{enabled,expectedRevision,evidence:'Synthetic leave release rollback review'}});
 assert.equal((await release(false,1)).status,201);
 assert.equal((await quote()).body.error.code,'MODULE_DISABLED');
 assert.equal((await post(q)).body.code,'MODULE_DISABLED');
 assert.equal((await history(id)).status,200);
 assert.deepEqual((await capacity()).body.result.totals,cap.totals);
 assert.deepEqual((await pool.query('select * from actual_work_evidence where id=$1',[frozen.id])).rows[0],frozen);
 assert.equal((await release(true,2)).status,201);
 assert.equal((await request('/api/leave/requests/'+id+'/cancel',{method:'PATCH',identity:identities.reader,body:{comments:'Synthetic own cancel after approval'}})).status,200);assert.equal((await capacity()).body.result.totals.availableHoursExact,'8');balance=(await pool.query('select * from leave_balances where employee_id=$1 and balance_year=$2',[f.ownerId,Number(today.slice(0,4))])).rows[0];assert.equal(Number(balance.used_days),0);assert.deepEqual((await pool.query('select * from actual_work_evidence where id=$1',[frozen.id])).rows[0],frozen);assert.deepEqual((await pool.query('select * from leave_calendar_evidence where id=$1',[first.id])).rows[0],first);
 await pool.query('update leave_balances set adjusted_days=-366 where employee_id=$1',[f.ownerId]);assert.equal((await post(q)).status,422,'existing paid balance guard');await pool.query('update leave_balances set adjusted_days=0 where employee_id=$1',[f.ownerId]);await pool.query("update working_calendars set active=false where id='synthetic-actual-calendar'");const unknown=await quote();assert.equal(unknown.body.quote.status,'unavailable');assert.equal((await post(unknown.body.quote)).status,422);await pool.query("update working_calendars set active=true where id='synthetic-actual-calendar'");q=(await quote()).body.quote;
 const race=await Promise.all([post(q),post(q)]);assert.deepEqual(race.map(v=>v.status).sort(),[200,422]);const raceId=race.find(v=>v.status===200).body.id;assert.equal((await direct(raceId,'Rejected')).status,200);const legacyOmitted=await post(q,{expected_calendar_token:undefined});assert.equal(legacyOmitted.status,200);assert(legacyOmitted.body.calendar_evidence_id);assert.equal((await direct(legacyOmitted.body.id,'Approved')).status,200);
 const next=shiftCapacityDate(today,1);assert.equal((await request('/api/v1/worker-capacity/workers/'+f.ownerId+'/profiles',{method:'POST',body:{expectedLatestId:(await request('/api/v1/worker-capacity/workers/'+f.ownerId+'/profiles')).body.latest.id,effectiveFrom:next,definition:{...actualCapacityDefinition,utilizationEligible:false},reason:'Synthetic personal leave independent of utilization'}})).status,201);const nextQuote=(await quote(next,next)).body.quote;assert.equal(nextQuote.totalDaysExact,'1');assert.equal((await post(nextQuote)).status,200);
 await pool.query("update role_permissions set enabled=false where role_name='Employee'and permission_key='leave.self_service'");assert.equal((await quote()).status,403);assert.equal((await history(id)).status,403);assert.equal((await post(q)).status,403);
 assert.deepEqual((await pool.query('select * from actual_work_evidence where id=$1',[frozen.id])).rows[0],frozen);
 });});
console.log('Calendar leave fresh/060 upgrade/replay, genuine custom-weekend request/edit/balance, direct+generic stale decisions, immutable paginated revisions, approval/cancel/R6/actual proof, overlap concurrency, omitted quote, unavailable/scope/permission/year/eligibility negatives passed.');
