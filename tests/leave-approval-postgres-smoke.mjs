import {assertApprovalCompletionProjection,seedApprovalCompletionPolicy} from './support/approval-completion-channel-test.mjs';
import assert from 'node:assert/strict';
import {assertLeaveDecisionAudit, readLeaveDecision, refuseLeaveDecisionAudit} from './support/leave-decision-audit.mjs';
import {createNotificationProviders} from '../server/modules/notifications/notification-providers.mjs';
import {processLegacyNotificationChannels} from '../server/modules/notifications/protected-approval-channel-worker.mjs';
import {randomUUID} from 'node:crypto';
import {expectedMigrationsFrom, includeReleaseGrant} from './support/expected-migrations.mjs';
import {withCommercialDatabase,migrateCommercialDatabase,withCommercialApi,commercialFixture as f,withCommercialMigrationsThrough} from './support/commercial-drafting-test.mjs';
import {runMigrations} from '../server/migrate.mjs';
import {seedWorkApproval,readApprovalOwner} from './support/work-approval-test.mjs';
import {adoptActualInputs} from './support/actual-work-test.mjs';
import {LEAVE_APPROVAL_BASE as base,leaveOk as ok,leaveDefinition,adoptLeavePolicy,createLeave,leaveReviews,currentLeaveReview,readLeaveReview,decideLeave,leaveCommand,leaveCapacity,canonicalLeaveInbox} from './support/leave-approval-test.mjs';
const table=async(pool,t)=>(await pool.query(`select to_jsonb(t)v from ${t} t order by to_jsonb(t)::text`)).rows;
await withCommercialDatabase(async({pool})=>{
 await withCommercialMigrationsThrough(127, async rootDir => {await runMigrations({pool,rootDir,logger:{log(){}}});const fx=await seedWorkApproval(pool);
  await pool.query("insert into leave_requests(id,employee_id,leave_type_id,start_date,end_date,total_days,status,reason)values('synthetic-old-leave',$1,'leave-type-annual',$2,$2,1,'Submitted','Synthetic pre-upgrade source')",[f.ownerId,fx.today]);
  const keep=['leave_requests','leave_balances','role_permissions','users','approval_records','work_approval_instances'],before=Object.fromEntries(await Promise.all(keep.map(async t=>[t,await table(pool,t)])));
  assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom('128_wos05_configured_leave_stages'));
  await includeReleaseGrant(pool, before.role_permissions);
  for(const t of keep)assert.deepEqual(await table(pool,t),before[t]);for(const t of ['leave_approval_policies','leave_approval_instances','leave_approval_events'])assert.deepEqual(await table(pool,t),[]);assert.deepEqual((await migrateCommercialDatabase(pool)).applied,[]);
 });
});
await withCommercialDatabase(async({pool,databaseUrl})=>{
 await migrateCommercialDatabase(pool);const fx=await seedWorkApproval(pool),{today,identities:ids}=fx;
 await seedApprovalCompletionPolicy(pool,ids.manager.id);
 await pool.query("insert into role_permissions(role_name,permission_key,enabled)values('Employee','leave.self_service',true)on conflict(role_name,permission_key)do update set enabled=true");
 await withCommercialApi({enableLeave:true, databaseUrl,identities:ids,onServerError:s=>process.stderr.write(s),timeZone:'Pacific/Kiritimati'},async({request})=>{
  const release = await request('/api/organization-setup/module-releases/teams',{method:'PUT',body:{enabled:true,expectedRevision:0,evidence:'Synthetic staged leave notification delivery'}});
  assert.equal(release.status,201,JSON.stringify(release.body));
  const preferences=await request('/api/organization-setup/module-releases/notifications',{method:'PUT',body:{enabled:true,expectedRevision:0,evidence:'Synthetic leave delivery preferences'}});
  assert.equal(preferences.status,201,JSON.stringify(preferences.body));
  await adoptActualInputs(request,today);const permissions=await table(pool,'role_permissions'),owner=await readApprovalOwner(request,ids.manager);
  const old=await createLeave(request,fx);assert.equal(old.instance,undefined);const p=await adoptLeavePolicy(request,fx);assert.deepEqual(await table(pool,'role_permissions'),permissions);
  await pool.query("insert into teams_user_links(employee_id,teams_user_id,status) values($1,'synthetic-legacy-leave-recipient','Linked') on conflict(employee_id) do nothing",[f.ownerId]);
  const editBody={leave_type_id:'leave-type-annual',start_date:today,end_date:today,expected_calendar_token:old.quote.sourceToken,reason:'Synthetic old unconfigured edit after adoption'};ok(await request('/api/leave/requests/'+old.leave.id,{method:'PATCH',identity:ids.reader,body:editBody}));assert.deepEqual(await leaveReviews(request,old.leave.id),[]);await pool.query("insert into notification_preferences(employee_id,event_type,in_app,email,teams)values($1,'ApprovalDecided',true,true,true)on conflict(employee_id,event_type)do update set in_app=true,email=true,teams=true",[f.ownerId]);ok(await request('/api/leave/requests/'+old.leave.id+'/cancel',{method:'PATCH',identity:ids.reader}));
  const {rows:beforeDispatch}=await pool.query("select a.channel from notification_delivery_attempts a join notification_events e on e.id=a.notification_id where e.entity_id=$1 and e.event_type='ApprovalDecided'",[old.leave.id]);
  assert.deepEqual(beforeDispatch,[{channel:'InApp'}]);
  // The API fixture publishes module releases in its isolated test environment.
  const priorEnvironment=process.env.WORKOS_RELEASE_ENVIRONMENT;
  try {
    process.env.WORKOS_RELEASE_ENVIRONMENT='test';
    await processLegacyNotificationChannels(pool,createNotificationProviders({env:{}}));
  } finally {
    if(priorEnvironment===undefined) delete process.env.WORKOS_RELEASE_ENVIRONMENT;
    else process.env.WORKOS_RELEASE_ENVIRONMENT=priorEnvironment;
  }
  const compatibilityDelivery=(await pool.query("select a.channel,a.provider,a.status from notification_delivery_attempts a join notification_events e on e.id=a.notification_id where e.entity_type='LeaveRequest'and e.event_type='ApprovalDecided'and e.entity_id=$1 order by a.channel",[old.leave.id])).rows;assert.deepEqual(compatibilityDelivery.map(r=>r.channel),['Email','InApp','Teams']);assert(compatibilityDelivery.filter(r=>r.channel!=='InApp').every(r=>r.provider==='mock' && r.status==='Delivered'),'Only synthetic mock adapters are allowed in this compatibility test');
  const disable=await request('/api/organization-setup/module-releases/notifications',{method:'PUT',body:{enabled:false,expectedRevision:1,evidence:'Verify mandatory leave notices after notification center rollback'}});
  assert.equal(disable.status,201,JSON.stringify(disable.body));
  const d=leaveDefinition(ids),yesterday=new Date(Date.parse(today+'T00:00:00Z')-86400000).toISOString().slice(0,10),tomorrow=new Date(Date.parse(today+'T00:00:00Z')+86400000).toISOString().slice(0,10);
  for(const malformed of [{...d,entityType:null},{...d,entityType:'Timesheet'},{...d,workerIds:[f.ownerId,f.ownerId]},{...d,stages:[{userId:ids.reader.id,role:'Employee'}]}])assert([400,403,409].includes((await request(base+'/policies',{method:'POST',body:{expectedOwnerKey:owner,expectedLatestId:p.id,effectiveFrom:tomorrow,definition:malformed,reason:'Synthetic invalid explicit policy'}})).status));
  assert.equal((await request(base+'/policies',{method:'POST',body:{expectedOwnerKey:owner,expectedLatestId:p.id,effectiveFrom:yesterday,definition:d,reason:'Synthetic backdated policy'}})).status,409);
  assert.equal((await request(base+'/policies',{method:'POST',identity:ids.reader,body:{expectedOwnerKey:await readApprovalOwner(request,ids.reader),expectedLatestId:p.id,effectiveFrom:tomorrow,definition:d,reason:'Synthetic missing existing governance'}})).status,403);
  const created=await createLeave(request,fx),id=created.leave.id,i=created.instance;assert(i);assert.equal(i.revision,1);assert.equal(i.requesterUserId,ids.reader.id);assert.equal(i.policy.id,p.id);assert.equal(await leaveCapacity(request,today,ids.reader),'8');
  const approval=(await pool.query("select * from approval_records where entity_type='LeaveRequest'and entity_id=$1",[id])).rows[0];assert.equal(approval.due_at,null);
  for(const path of ['/api/leave/requests/'+id+'/status','/api/approvals/'+approval.id+'/status'])assert.equal((await request(path,{method:'PATCH',body:{status:'Approved',comments:'Synthetic compatibility bypass'}})).status,409);
  await assert.rejects(pool.query("update leave_requests set status='Approved'where id=$1",[id]),{code:'LGA03'});await assert.rejects(pool.query("update approval_records set status='Approved'where id=$1",[approval.id]),{code:'LGA03'});await assert.rejects(pool.query('delete from leave_requests where id=$1',[id]),{code:'LGA03'});
  assert.equal((await request(base+'/instances/'+i.id,{identity:ids.denied})).status,404);assert.equal((await decideLeave(request,ids.second,i)).status,403);assert.equal((await decideLeave(request,ids.reader,i)).status,403);
  // SQL commands cannot omit the canonical current-stage handoff or source revision.
  const sql=await pool.connect();try{
   const context=action=>sql.query("select set_config('workos.leave_approval_context',$1,true)",[JSON.stringify({actorId:ids.manager.id,activeRole:'Admin',organizationId:f.organizationId,legalEntityId:f.legalEntityId,instanceId:i.id,operationId:'synthetic-direct-command',action})]);
   await sql.query('begin');await context('Source');await sql.query("update leave_requests set reason='Synthetic unretained source edit'where id=$1",[id]);await assert.rejects(sql.query('commit'),{code:'LGA04'});await sql.query('rollback');
   await sql.query('begin');await context('Decide');await sql.query("insert into leave_approval_transitions(id,instance_id,sequence,stage,decision,actor_id,active_role,request_id,request_fingerprint,reason,operation_id,outcome)values($1,$2,1,0,'Approved',$3,'Admin',$4,$5,'Synthetic missing handoff','synthetic-direct-command',$6)",[randomUUID(),i.id,ids.manager.id,randomUUID(),'a'.repeat(64),{status:'Pending',sequence:1,currentStage:1}]);await assert.rejects(sql.query('commit'),{code:'LGA04'});await sql.query('rollback');
  }finally{await sql.query('rollback');sql.release();}
  const original=await table(pool,'leave_approval_instances');
  ok(await decideLeave(request,ids.manager,i),201);const first=await readLeaveReview(request,i.id);assert.equal(first.state.status,'Pending');assert.equal(await leaveCapacity(request,today,ids.reader),'8');
  const interimAudit = await pool.query("select id from audit_logs where entity_type='LeaveRequest' and entity_id=$1 and action in ('Approved Leave','Rejected Leave')", [id]);
  assert.equal(interimAudit.rowCount, 0, 'a pending stage does not decide the leave source');
  const oldTransitions=(await pool.query('select * from leave_approval_transitions where instance_id=$1 order by sequence',[i.id])).rows;
  ok(await request('/api/leave/requests/'+id,{method:'PATCH',identity:ids.reader,body:{...editBody,reason:'Synthetic revised private leave reason'}}));
  const revisions=await leaveReviews(request,id);assert.equal(revisions.length,2);assert.equal(revisions[0].current,false);assert.equal(revisions[1].revision,2);assert.equal(revisions[1].policy.id,p.id);assert.equal(revisions[1].state.sequence,0);assert.notEqual(revisions[1].sourceToken,i.sourceToken);assert.deepEqual((await table(pool,'leave_approval_instances')).filter(x=>original.some(y=>y.v.id===x.v.id)),original);assert.deepEqual((await pool.query('select * from leave_approval_transitions where instance_id=$1 order by sequence',[i.id])).rows,oldTransitions);
  assert.equal((await decideLeave(request,ids.second,first)).status,409,'Old source revision cannot receive a later stage');
  const revised=revisions[1],before=async()=>({requests:await table(pool,'leave_requests'),balances:await table(pool,'leave_balances'),transitions:await table(pool,'leave_approval_transitions'),events:await table(pool,'leave_approval_events'),recipients:await table(pool,'leave_approval_recipients'),deliveries:await table(pool,'leave_approval_deliveries')}),saved=await before(),key=randomUUID();
  await pool.query("create function synthetic_leave_delivery_failure()returns trigger language plpgsql as $$begin raise exception 'Synthetic mandatory leave delivery failure';end$$;create trigger synthetic_leave_delivery_failure before insert on leave_approval_deliveries for each row execute function synthetic_leave_delivery_failure()");try{assert.equal((await decideLeave(request,ids.manager,revised,'Approved',key)).status,503);assert.deepEqual(await before(),saved);}finally{await pool.query('drop trigger synthetic_leave_delivery_failure on leave_approval_deliveries;drop function synthetic_leave_delivery_failure()');}
  const race=await Promise.all([decideLeave(request,ids.manager,revised,'Approved',key),decideLeave(request,ids.manager,revised,'Approved',key)]);assert.deepEqual(race.map(r=>r.status).sort(),[200,201]);assert.deepEqual(race[0].body.receipt,race[1].body.receipt);assert.equal((await decideLeave(request,ids.manager,revised,'Approved',key,'Different content')).status,409);
  let current=await readLeaveReview(request,revised.id);assert.equal(current.state.sequence,1);assert.equal(await leaveCapacity(request,today,ids.reader),'8');
  const rejectedBefore=await before();await pool.query("update users set status='Inactive'where id=$1",[ids.reader.id]);try{assert.equal((await decideLeave(request,ids.second,current,'Rejected')).status,409);assert.deepEqual(await before(),rejectedBefore);}finally{await pool.query("update users set status='Active'where id=$1",[ids.reader.id]);}
  const rejectKey=randomUUID(), beforeRejection=await readLeaveDecision(pool,id);
  const rejected=await decideLeave(request,ids.second,current,'Rejected',rejectKey);
  ok(rejected,201);
  await assertLeaveDecisionAudit(pool,{id,actor:ids.second,response:rejected.response,before:beforeRejection,
    status:'Rejected',reason:rejected.body.receipt.reason});
  assert.equal(await leaveCapacity(request,today,ids.reader),'8');
  assert.equal((await pool.query("select count(*)::int n from leave_approval_recipients r join leave_approval_events e on e.id=r.event_id where e.instance_id=$1 and e.event_key='approval.rejected_or_correction_required'",[revised.id])).rows[0].n,1);
  // A new request starts a new explicit source; rejection does not reopen it.
  const next=await createLeave(request,fx),firstNext=next.instance;ok(await decideLeave(request,ids.manager,firstNext),201);current=await readLeaveReview(request,firstNext.id);
  // Final calendar and paid-balance validation occurs before any final effect.
  const balance=(await pool.query('select * from leave_balances where employee_id=$1 and leave_type_id=$2',[f.ownerId,'leave-type-annual'])).rows[0];await pool.query('update leave_balances set adjusted_days=-1000 where id=$1',[balance.id]);const balanceChanged=await before();try{assert.equal((await decideLeave(request,ids.second,current)).status,422);assert.deepEqual(await before(),balanceChanged);}finally{await pool.query('update leave_balances set adjusted_days=$2 where id=$1',[balance.id,balance.adjusted_days]);}
  await pool.query("update working_calendars set active=false where id='synthetic-actual-calendar'");const unavailableCalendar=await before();try{assert.equal((await decideLeave(request,ids.second,current)).status,409);assert.deepEqual(await before(),unavailableCalendar);}finally{await pool.query("update working_calendars set active=true where id='synthetic-actual-calendar'");}
  const sourceGuard=await pool.connect();try{await sourceGuard.query('begin');await sourceGuard.query("select set_config('workos.leave_approval_context',$1,true)",[JSON.stringify({actorId:ids.second.id,activeRole:'Admin',organizationId:f.organizationId,legalEntityId:f.legalEntityId,instanceId:current.id,operationId:'synthetic-source-bypass',action:'Decide'})]);await assert.rejects(sourceGuard.query("update leave_requests set status='Approved'where id=$1",[next.leave.id]),{code:'LGA03'});}finally{await sourceGuard.query('rollback');sourceGuard.release();}
  const finalKey=randomUUID(),finalRace=await Promise.all([decideLeave(request,ids.second,current,'Approved',finalKey),decideLeave(request,ids.second,current,'Approved',finalKey)]);assert.deepEqual(finalRace.map(r=>r.status).sort(),[200,201]);assert.deepEqual(finalRace[0].body.receipt,finalRace[1].body.receipt);assert.equal(await leaveCapacity(request,today,ids.reader),'0');const approvedHistory=(await pool.query('select * from leave_approval_transitions where instance_id=$1 order by sequence',[current.id])).rows;
  const approvedCancelPath='/api/leave/requests/'+next.leave.id+'/cancel';
  assert.equal((await request(approvedCancelPath,{method:'PATCH',identity:ids.second,body:{expectedStatus:'Submitted'}})).status,403);
  assert.equal((await request(approvedCancelPath,{method:'PATCH',identity:ids.reader,body:{expectedStatus:'Rejected'}})).status,400);
  const staleSelfCancellation=await request(approvedCancelPath,{method:'PATCH',identity:ids.reader,body:{expectedStatus:'Submitted'}});
  assert.equal(staleSelfCancellation.status,409);assert.equal(staleSelfCancellation.body.code,'LEAVE_REQUEST_CHANGED');
  assert.equal((await readLeaveReview(request,current.id)).cancelled,null);
  assert.equal(await leaveCapacity(request,today,ids.reader),'0');
  ok(await request(approvedCancelPath,{method:'PATCH',identity:ids.reader,body:{expectedStatus:'Approved'}}));assert.equal(await leaveCapacity(request,today,ids.reader),'8');assert.equal((await pool.query("select count(*)::int n from notification_events where entity_type='LeaveRequest'and entity_id=$1",[next.leave.id])).rows[0].n,0,'Governed cancellation must not enter the preference-driven legacy delivery path');assert.deepEqual((await pool.query('select * from leave_approval_transitions where instance_id=$1 order by sequence',[current.id])).rows,approvedHistory);assert.equal((await readLeaveReview(request,current.id)).state.status,'Approved');
  // Explicit future empty worker selection does not rewrite an existing route.
  const future=await adoptLeavePolicy(request,fx,{...d,workerIds:[]},p.id,tomorrow);assert.equal(future.definition.workerIds.length,0);
  const pending=await createLeave(request,fx);ok(await request('/api/leave/requests/'+pending.leave.id+'/status',{method:'PATCH',identity:ids.manager,body:{status:'Cancelled',comments:'Synthetic scoped compatibility cancellation of governed leave'}}));assert.equal((await pool.query("select count(*)::int n from notification_events where entity_type='LeaveRequest'and entity_id=$1",[pending.leave.id])).rows[0].n,0,'Existing authorized status cancellation also skips the legacy dispatcher for governed sources');assert.equal((await decideLeave(request,ids.manager,pending.instance)).status,409);assert.equal(await leaveCapacity(request,today,ids.reader),'8');
  // On-behalf intake retains the actual requester separately from the worker.
  // Fail the later UUID-sorted recipient delivery after the first was inserted;
  // the entire event/recipient/reason/delivery and source decision must roll back.
  const onBehalf=await createLeave(request,fx,ids.requester,{employee_id:f.ownerId});assert.equal(onBehalf.instance.requesterUserId,ids.requester.id);assert.notEqual(onBehalf.instance.requesterUserId,ids.reader.id);ok(await request('/api/leave/requests/'+onBehalf.leave.id,{method:'PATCH',identity:ids.reader,body:{leave_type_id:'leave-type-annual',start_date:today,end_date:today,expected_calendar_token:onBehalf.quote.sourceToken,reason:'Synthetic affected-worker edit of an on-behalf request'}}));onBehalf.instance=await currentLeaveReview(request,onBehalf.leave.id);assert.equal(onBehalf.instance.revision,2);assert.equal(onBehalf.instance.requesterUserId,ids.requester.id);const projectedRequester=(await pool.query("select requester_id,requester_name from approval_records where entity_type='LeaveRequest'and entity_id=$1",[onBehalf.leave.id])).rows[0];assert.equal(projectedRequester.requester_id,ids.requester.id);assert.equal(projectedRequester.requester_name,ids.requester.username);assert.equal((await pool.query('select actor_id from leave_approval_instances where id=$1',[onBehalf.instance.id])).rows[0].actor_id,ids.reader.id);const laterRecipient=[ids.requester.id,ids.reader.id].sort().at(-1);assert.match(laterRecipient,/^[a-f0-9-]{36}$/);const protectedBefore=await before(),protectedKey=randomUUID();
  await pool.query(`create function synthetic_later_leave_recipient_failure()returns trigger language plpgsql as $$begin if(select user_id::text from leave_approval_recipients where id=new.recipient_id)='${laterRecipient}'then raise exception 'Synthetic second mandatory recipient failure';end if;return new;end$$;create trigger synthetic_later_leave_recipient_failure before insert on leave_approval_deliveries for each row execute function synthetic_later_leave_recipient_failure()`);try{assert.equal((await decideLeave(request,ids.manager,onBehalf.instance,'Rejected',protectedKey)).status,503);assert.deepEqual(await before(),protectedBefore);}finally{await pool.query('drop trigger synthetic_later_leave_recipient_failure on leave_approval_deliveries;drop function synthetic_later_leave_recipient_failure()');}
  const protectedResult=ok(await decideLeave(request,ids.manager,onBehalf.instance,'Rejected',protectedKey),201);assert.deepEqual(ok(await decideLeave(request,ids.manager,onBehalf.instance,'Rejected',protectedKey)).receipt,protectedResult.receipt);const protectedRecipients=(await pool.query("select r.user_id,r.reasons,d.status from leave_approval_recipients r join leave_approval_events e on e.id=r.event_id join leave_approval_deliveries d on d.recipient_id=r.id where e.instance_id=$1 and e.event_key='approval.rejected_or_correction_required'order by r.user_id",[onBehalf.instance.id])).rows;assert.equal(protectedRecipients.length,2);assert.deepEqual(protectedRecipients.find(r=>r.user_id===ids.requester.id).reasons,['requester']);assert.deepEqual(protectedRecipients.find(r=>r.user_id===ids.reader.id).reasons,['affected_worker']);assert(protectedRecipients.every(r=>r.status==='Delivered'));
  for(const t of ['leave_approval_policies','leave_approval_templates','leave_approval_instances','leave_approval_transitions','leave_approval_events','leave_approval_recipients','leave_approval_deliveries','leave_approval_cancellations'])await assert.rejects(pool.query(`delete from ${t}`));
  const notices=await canonicalLeaveInbox(request,ids.reader);assert(notices.length);const n=notices[0];assert.equal((await request('/api/v1/work-approvals/inbox/'+n.id+'/read',{method:'POST',identity:ids.second,body:{expectedOwnerKey:await readApprovalOwner(request,ids.second)}})).status,404);const mark=ok(await request('/api/v1/work-approvals/inbox/'+n.id+'/read',{method:'POST',identity:ids.reader,body:{expectedOwnerKey:await readApprovalOwner(request,ids.reader)}}));assert(mark.notification.readAt);
  await assertApprovalCompletionProjection(pool,'Leave');
  console.log('Configured leave PostgreSQL/API source revisions, pinned policy, no intermediate availability, current-stage/source guards, complete mandatory rollback, replay/concurrency, rejection, final balance, cancellation and owned inbox/read passed.');
 });
});

await withCommercialDatabase(async({pool,databaseUrl})=>{
 await migrateCommercialDatabase(pool);
 const fx=await seedWorkApproval(pool), ids=fx.identities;
 await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('Employee','leave.self_service',true) on conflict(role_name,permission_key) do update set enabled=true");
 await withCommercialApi({enableLeave:true,databaseUrl,identities:ids},async({request})=>{
  await adoptActualInputs(request,fx.today);
  const policy=leaveDefinition(ids);
  await adoptLeavePolicy(request,fx,{...policy,stages:policy.stages.slice(0,1)});
  const {leave,instance}=await createLeave(request,fx);
  const balance=async()=>(await pool.query("select used_days::numeric::float8 used from leave_balances where employee_id=$1 and leave_type_id='leave-type-annual'",[f.ownerId])).rows[0].used;
  const previous=await balance();
  const beforeDecision=await readLeaveDecision(pool,leave.id), key=randomUUID();
  const affected=['leave_requests','leave_balances','approval_records','leave_approval_transitions',
    'leave_approval_events','leave_approval_recipients','leave_approval_deliveries','audit_logs'];
  const snapshot=()=>Promise.all(affected.map(name=>table(pool,name)));
  const pending=await snapshot();
  await refuseLeaveDecisionAudit(pool,async()=>{
    const refused=await decideLeave(request,ids.manager,instance,'Approved',key);
    assert.equal(refused.status,422);
    assert.equal(refused.body.error.code,'WORK_APPROVAL_AUTHORITY');
    assert.deepEqual(await snapshot(),pending);
  });
  const accepted=await decideLeave(request,ids.manager,instance,'Approved',key);
  ok(accepted,201);
  assert.equal(ok(await decideLeave(request,ids.manager,instance,'Approved',key)).replayed,true);
  await assertLeaveDecisionAudit(pool,{id:leave.id,actor:ids.manager,response:accepted.response,
    before:beforeDecision,status:'Approved',reason:accepted.body.receipt.reason});
  const final=await readLeaveReview(request,instance.id);
  assert.equal(final.state.status,'Approved');
  assert.equal(final.transitions.length,1);
  assert.equal((await pool.query('select status from leave_requests where id=$1',[leave.id])).rows[0].status,'Approved');
  assert.equal((await pool.query("select status from approval_records where entity_type='LeaveRequest' and entity_id=$1",[leave.id])).rows[0].status,'Approved');
  assert.equal(await balance(),previous+1);
  assert.equal(await leaveCapacity(request,fx.today,ids.reader),'0');
  assert((await canonicalLeaveInbox(request,ids.reader)).some(n=>n.instanceId===instance.id && n.eventKey==='approval.completed'));
 });
});
