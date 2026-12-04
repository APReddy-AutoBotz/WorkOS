import assert from 'node:assert/strict';
import {withCommercialDatabase,migrateCommercialDatabase,seedCommercialIdentities,seedCommercialReferences,withCommercialApi,commercialFixture as f} from './support/commercial-drafting-test.mjs';

async function checkNotificationPreferences(pool, request, employee) {
 const path = '/api/notification-preferences';
 const keys = ['invoice_batch.export_failed', 'integration.delivery_failed_or_degraded'];
 const write = (event, employeeId = f.ownerId, channels = {}) => request(path, {identity:employee, method:'POST',
   body:{employee_id:employeeId, event_type:event, in_app:false, email:true, teams:false, ...channels}});
 const history = () => pool.query(`select * from notification_preferences where event_type=any($1::text[]) order by id`, [keys]);
 for (const key of keys) {
   const attempted = await write(key);
   assert.equal(attempted.status, 409);
   assert.equal(attempted.body.code, 'OPERATIONAL_ALERT_POLICY_MANAGED');
   assert.equal((await write(key, f.ownerId, {in_app:true, email_frequency:'Daily'})).status, 409);
   assert.equal((await write(key, f.otherOwnerId)).status, 403);
 }
 assert.equal((await history()).rowCount, 0);
 await pool.query(`insert into notification_preferences(employee_id,event_type,in_app,email,teams)
   select $1, event, false, true, false from unnest($2::text[]) event`, [f.ownerId, keys]);
 await pool.query(`insert into notification_preferences(employee_id,event_type,in_app)
   values ($1,'invoice_batch.export_failed',false)`, [f.otherOwnerId]);
 const previous = (await history()).rows;
 const auditCount = async () => (await pool.query('select count(*)::int n from audit_logs')).rows[0].n;
 const count = await auditCount();
 const visible = await request(path, {identity:employee});
 assert.equal(visible.status, 200);
 const critical = visible.body.filter(p => keys.includes(p.event_type));
 assert.deepEqual(critical.map(p => p.event_type).sort(), [...keys].sort());
 assert(critical.every(p => p.employee_id === f.ownerId && p.in_app && p.external_delivery_policy === 'ConfiguredAlertRoute'));
 for (const key of keys) assert.equal((await write(key)).status, 409);
 assert.deepEqual((await history()).rows, previous);
 assert.equal(await auditCount(), count);
 const required = [
   'ApprovalRequested', 'ApprovalDecided', 'AllocationChangeApproved', 'work_period.submission_due',
   'work_period.submission_overdue', 'approval.action_required', 'approval.overdue_or_escalated',
   'approval.rejected_or_correction_required', 'assignment.created_or_materially_changed',
   'invoice_batch.action_required', 'commercial.approval_required', 'commercial.risk_threshold_breached',
 ];
 await pool.query(`insert into notification_preferences(employee_id,event_type,in_app,email,teams)
   select $1, event, false, false, true from unnest($2::text[]) event`, [f.ownerId, required]);
 const effective = await request(path, {identity:employee});
 assert.equal(effective.status, 200);
 const requiredReads = effective.body.filter(row => required.includes(row.event_type));
 assert.deepEqual(requiredReads.map(row => row.event_type).sort(), [...required].sort());
 for (const row of requiredReads) {
   assert.deepEqual([row.in_app,row.email,row.teams], [true,false,true], row.event_type+' effective preference');
 }
 const untouched = await pool.query('select count(*)::int n from notification_preferences where employee_id=$1 and event_type=any($2) and not in_app',[f.ownerId,required]);
 assert.equal(untouched.rows[0].n,required.length);
 assert.equal(await auditCount(),count);
 for (const key of required) {
   const saved = await write(key);
   assert.equal(saved.status,200);
   assert.deepEqual([saved.body.in_app,saved.body.email,saved.body.teams],[true,true,false],key+' saved preference');
 }
 assert.equal((await write('AllocationChangeApproved',f.otherOwnerId)).status,403);
 const reread = await request(path,{identity:employee});
 assert.equal(reread.status,200);
 assert.deepEqual(reread.body.filter(row=>required.includes(row.event_type) && row.in_app && row.email && !row.teams)
   .map(row=>row.event_type).sort(),[...required].sort());
 const informational = await write('approval.completed');
 assert.equal(informational.status, 200);
 assert.equal(informational.body.in_app, false);
}

await withCommercialDatabase(async({pool,databaseUrl})=>{
 await migrateCommercialDatabase(pool);await seedCommercialReferences(pool);
 const identities=await seedCommercialIdentities(pool);
 identities.reader.employeeRecordId=f.ownerId;identities.reader.employeeId='SYNTHETIC-COMMERCIAL-LOCAL';
 identities.denied.employeeRecordId='notification-team-lead';identities.denied.employeeId='SYN-NOTICE-LEAD';
 await pool.query('update users set employee_record_id=$1 where id=$2',[f.ownerId,identities.reader.id]);
 await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,organization_id,legal_entity_id,status)
 values('notification-team-lead','SYN-NOTICE-LEAD','Synthetic notification lead','notice-lead@example.test','Lead','Delivery','US','director-commercial','org-default','legal-default','Active')`);
 await pool.query('update users set employee_record_id=$1 where id=$2',[identities.denied.employeeRecordId,identities.denied.id]);
 await pool.query('update employees set reporting_manager_id=$1 where id=$2',[identities.denied.employeeRecordId,f.ownerId]);
 for(const role of ['Admin','Employee','TeamLead'])await pool.query("insert into role_permissions(role_name,permission_key,enabled) values($1,'notifications.manage',true) on conflict(role_name,permission_key)do update set enabled=true",[role]);
 await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('Admin','notifications.view',true),('Employee','notifications.view',true) on conflict(role_name,permission_key) do update set enabled=true");
 await pool.query(`insert into employees(id,employee_id,name,email,designation,department,country,primary_country_director_id,organization_id,legal_entity_id,status)
 values('notification-other-local','SYN-NOTICE-OTHER','Synthetic unrelated worker','notice-other@example.test','Analyst','Delivery','US','director-commercial','org-default','legal-default','Active')`);
 for(const [key,worker] of [['own',f.ownerId],['unrelated','notification-other-local'],['legal',f.otherOwnerId],['foreign',f.foreignOwnerId],['orphan',null]]){
  await pool.query("insert into notification_events(id,recipient_employee_id,event_type,title,body)values($1,$2,'SyntheticScope','Synthetic notice','Synthetic body')",['event-'+key,worker]);
  await pool.query("insert into notification_delivery_attempts(id,notification_id,channel,provider,status,response_metadata)values($1,$2,'Email','placeholder-private-provider-detail','Delivered',$3)",[key,'event-'+key,JSON.stringify({statusCode:202,mode:'graph',error:'placeholder-private-provider-detail',nested:{credential:'placeholder-private-provider-detail'},recipient:key+'@example.test'})]);
 }
 const privateDetail='placeholder-private-provider-detail';
 await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('Admin','integrations.identity',true),('Admin','audit.view',true) on conflict(role_name,permission_key) do update set enabled=true");
 await pool.query(`insert into notification_delivery_attempts(id,notification_id,channel,provider,status,attempted_at)
 select 'foreign-new-'||i,'event-foreign','Teams','mock','Failed',now()+interval '1 day' from generate_series(1,305) i`);
 await pool.query(`insert into integration_event_logs(id,provider,event_type,entity_type,entity_id,status,request_payload,response_payload,organization_id,legal_entity_id)
 values('synthetic-delivery-history','email','EmailNotificationFailed','NotificationEvent','event-own','Failed',$1,$1,$2,$3)`,[JSON.stringify({error:privateDetail,sender:privateDetail,nested:{token:privateDetail},statusCode:503}),f.organizationId,f.legalEntityId]);
 await pool.query(`insert into audit_logs(user_id,user_name,user_role,module,action,entity_type,entity_id,details,new_value,organization_id,legal_entity_id)
 values($1,'Synthetic administrator','Admin','Notifications','Send Notification','NotificationEvent','event-own','Synthetic notification audit',$2,$3,$4)`,[identities.manager.id,JSON.stringify({title:'Synthetic retained notice',deliveryResults:[{channel:'Email',provider:'graph',status:'Failed',error:privateDetail,nested:{token:privateDetail}}]}),f.organizationId,f.legalEntityId]);
 const retained=async()=>({attempts:(await pool.query('select * from notification_delivery_attempts order by id')).rows,integrations:(await pool.query('select * from integration_event_logs order by id')).rows,audit:(await pool.query('select * from audit_logs order by id')).rows});

 const serverErrors = [];
 await withCommercialApi({databaseUrl,identities,onServerError:error=>serverErrors.push(error)},async({request})=>{
  const release=await request('/api/organization-setup/module-releases/notifications',{method:'PUT',body:{enabled:true,expectedRevision:0,evidence:'Synthetic scoped diagnostics'}});
  assert.equal(release.status,201,JSON.stringify(release.body));
  await checkNotificationPreferences(pool,request,identities.reader);
  const before=await retained();
  for(const prefix of ['/api']){
   const read=async(identity,scope)=>{const r=await request(prefix+'/notification-delivery-attempts',{identity,...scope?{scope}:{}});assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(JSON.stringify(r.body).includes(privateDetail),false);assert.ok(r.body.every(row=>JSON.stringify(row.response_metadata)===JSON.stringify({mode:'graph',statusCode:202})));return r.body.map(x=>x.id).sort();};
   assert.deepEqual(await read(identities.manager),['own','unrelated'],'Admin history remains in the active legal entity');
   await pool.query('insert into user_organization_scopes(user_id,organization_id,legal_entity_id,active)values($1,$2,$3,true)',[identities.manager.id,f.organizationId,f.otherLegalEntityId]);
   assert.deepEqual(await read(identities.manager,{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}),['legal'],'Scope switch selects only the newly active legal entity');
   assert.deepEqual(await read(identities.reader),['own'],'Granted notification permission does not widen employee data scope');
   assert.deepEqual(await read(identities.denied),['own'],'TeamLead does not see unrelated workers');
   await pool.query("update employees set reporting_manager_id=$1 where id='notification-other-local'",[identities.denied.employeeRecordId]);
   assert.deepEqual(await read(identities.denied),['own','unrelated'],'Authorized direct report remains visible');
   await pool.query("update employees set reporting_manager_id=null where id='notification-other-local'");
   assert.deepEqual(await read(identities.denied),['own'],'Removed reporting relationship immediately removes delivery history');
   assert.equal((await request(prefix+'/notification-delivery-attempts',{authenticated:false})).status,401);
  }
  for(const path of ['/api/integrations/events','/api/v1/integrations/events','/api/integrations/health','/api/audit-logs','/api/v1/audit-logs']) {
   const result=await request(path);assert.equal(result.status,200,`${path}: ${JSON.stringify(result.body)}`);
   assert.equal(JSON.stringify(result.body).includes(privateDetail),false,`${path} must sanitize historical diagnostic copies`);
   assert.ok(JSON.stringify(result.body).includes('NOTIFICATION_DELIVERY_FAILED'),`${path} retains safe failure evidence`);
  }
  assert.deepEqual(await retained(),before,'Scoped/redacted readers do not rewrite historical records');
  await pool.query("update role_permissions set enabled=false where role_name='Employee' and permission_key='notifications.manage'");
  assert.equal((await request('/api/notification-delivery-attempts',{identity:identities.reader})).status,403);

  const acknowledge = (id, options) => request(`/api/notifications/event-${id}/read`, {method:'PATCH', ...options});
  const readAudit = async () => (await pool.query(`select user_id,active_role,source,entity_type,entity_id,
      organization_id,legal_entity_id,operation_id,correlation_id,created_at,old_value,new_value
    from audit_logs where module='Notifications' and action='Mark Notification Read' order by id`)).rows;
  assert.equal((await acknowledge('own',{authenticated:false})).status,401);
  assert.equal((await acknowledge('unrelated',{identity:identities.reader})).status,404);
  for (const id of ['legal','foreign','orphan','missing']) assert.equal((await acknowledge(id)).status,404);
  assert.deepEqual(await readAudit(),[]);
  assert.equal((await pool.query('select count(*)::int as total from notification_events where read_at is not null')).rows[0].total,0);

  const results = await Promise.all([acknowledge('own',{identity:identities.reader}),acknowledge('own')]);
  for (const result of results) {
    assert.equal(result.status,200,`${JSON.stringify(result.body)} ${serverErrors.join('')}`);
    assert.ok(result.body.read_at);
  }
  const readAt = results[0].body.read_at;
  assert.equal(results[1].body.read_at,readAt);
  const [event,...duplicates] = await readAudit();
  assert.deepEqual(duplicates,[]);
  const winner = results.findIndex(result => result.response.headers.get('x-operation-id') === event.operation_id);
  assert.ok(winner >= 0);
  assert.deepEqual([event.user_id,event.active_role],winner === 0 ? [identities.reader.id,'Employee'] : [identities.manager.id,'Admin']);
  assert.deepEqual([event.source,event.entity_type,event.entity_id,event.organization_id,event.legal_entity_id],
    ['Web','NotificationEvent','event-own',f.organizationId,f.legalEntityId]);
  assert.equal(event.correlation_id,results[winner].response.headers.get('x-correlation-id'));
  assert.ok(event.created_at instanceof Date);
  assert.deepEqual(event.old_value,{read_at:null});
  assert.deepEqual(event.new_value,{read_at:readAt});
  assert.equal((await acknowledge('own')).body.read_at,readAt);
  await pool.query("update notification_events set read_at='2026-01-01T00:00:00Z' where id='event-unrelated'");
  assert.equal((await acknowledge('unrelated')).body.read_at,'2026-01-01T00:00:00.000Z');
  assert.deepEqual(await readAudit(),[event]);

  await pool.query(`create function reject_synthetic_notice_read_audit() returns trigger language plpgsql as $$
    begin raise exception 'Synthetic read audit refusal'; end $$;
    create trigger reject_synthetic_notice_read_audit before insert on audit_logs for each row
    when (new.entity_id='event-legal' and new.action='Mark Notification Read')
    execute function reject_synthetic_notice_read_audit()`);
  const otherScope = {scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}};
  try {
    const refused = await acknowledge('legal',otherScope);
    assert.equal(refused.status,500);
    assert.deepEqual(refused.body,{error:'Notification read update failed'});
    assert.equal((await pool.query("select read_at from notification_events where id='event-legal'")).rows[0].read_at,null);
    assert.deepEqual(await readAudit(),[event]);
  } finally {
    await pool.query('drop trigger reject_synthetic_notice_read_audit on audit_logs; drop function reject_synthetic_notice_read_audit()');
  }
  const recovered = await acknowledge('legal',otherScope);
  assert.equal(recovered.status,200,JSON.stringify(recovered.body));
  assert.ok(recovered.body.read_at);
  const otherEvent = (await readAudit()).find(row => row.entity_id === 'event-legal');
  assert.equal(otherEvent.legal_entity_id,f.otherLegalEntityId);
  assert.equal(otherEvent.operation_id,recovered.response.headers.get('x-operation-id'));
 });
 await withCommercialApi({databaseUrl,identities,emailProvider:'synthetic-unsupported-provider'},async({request})=>{
  const result=await request('/api/notifications/test-delivery',{method:'POST',body:{employee_id:f.ownerId,channels:['InApp','Email'],title:'Synthetic provider outcome',body:'Synthetic body'}});
  assert.equal(result.status,200,JSON.stringify(result.body));
  assert.deepEqual(result.body.deliveryResults,[
    {channel:'InApp',provider:'internal',status:'Delivered'},
    {channel:'Email',provider:'unknown',status:'Failed',errorCode:'NOTIFICATION_DELIVERY_FAILED'},
  ],'the receipt must distinguish the retained inbox notice from the failed external attempt');
  const attempts=(await pool.query('select channel,provider,status,response_metadata from notification_delivery_attempts where notification_id=$1 order by channel',[result.body.id])).rows;
  assert.deepEqual(attempts.map(r=>[r.channel,r.status]),[['Email','Failed'],['InApp','Delivered']]);
  assert.equal(attempts[0].provider,'unknown');
  assert.equal(attempts[0].response_metadata.errorCode,'NOTIFICATION_DELIVERY_FAILED');
  assert.equal(Object.hasOwn(attempts[0].response_metadata,'error'),false);
  const log=(await pool.query("select response_payload from integration_event_logs where entity_id=$1 and event_type='EmailNotificationFailed' order by created_at desc limit 1",[f.ownerId])).rows[0];
  assert.deepEqual(log.response_payload,{errorCode:'NOTIFICATION_DELIVERY_FAILED'});
  const audit=(await pool.query("select new_value from audit_logs where module='Notifications' and action='Send Notification' and new_value->>'id'=$1",[result.body.id])).rows[0];
  const failed=audit.new_value.deliveryResults.find(r=>r.channel==='Email');
  assert.equal(failed.provider,'unknown');
  assert.equal(failed.errorCode,'NOTIFICATION_DELIVERY_FAILED');assert.equal(Object.hasOwn(failed,'error'),false);
 });
});
console.log('Notification delivery history scope and sanitization, read acknowledgement actor and scope, concurrent replay, legacy timestamps and audit rollback passed.');
