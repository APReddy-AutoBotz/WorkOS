import assert from 'node:assert/strict';
import {checkReportingPeriodDates, checkSetupRetirementDates} from './support/setup-business-dates.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {commercialFixture as fixture, withCommercialApi, withCommercialDraftingApi} from './support/commercial-drafting-test.mjs';

const hours = rows => rows.find(row => row.key === 'expectedWeeklyHours')?.value;
const settings = count => ({
  expectedWeeklyHours: count, utilizationThresholdHigh: 100, utilizationThresholdLow: 80, benchThreshold: 20,
});

async function withOffsetDatabase({pool,databaseUrl,identities},test){
  // Put the API database session on a different calendar day from UTC
  // at any hour without changing the shared database or host.
  const apiUrl=new URL(databaseUrl);
  const {rows:[{zone}]}=await pool.query(`select case
    when extract(hour from now() at time zone 'UTC') < 12 then 'Etc/GMT+12'
    else 'Pacific/Kiritimati' end as zone`);
  apiUrl.searchParams.set('options','-c timezone='+zone);
  await withCommercialApi({databaseUrl:apiUrl.toString(),identities,timeZone:'Asia/Kolkata'},async({request})=>{
    const {today,tomorrow}=(await pool.query(`select (now() at time zone 'UTC')::date::text today,
      ((now() at time zone 'UTC')::date+1)::text tomorrow`)).rows[0];
    await test({request,today,tomorrow});
  });
}

async function verifyLegalEntityProfileAudit({pool,databaseUrl,identities}){
  await withOffsetDatabase({pool,databaseUrl,identities},async({request,today,tomorrow})=>{
    const base='/api/v1/organization-setup/legal-entities';
    const originalDate=today;
    const fields={code:'SYN-LEGAL-DATE-AUDIT',legalName:'Synthetic original legal name',
      reportingCurrency:'USD',address:{line1:'Synthetic registered address',city:'Synthetic city',countryCode:'US'},
      status:'Active',registrationIdentifier:'SYN-LEGAL-AUDIT-REG',taxIdentifier:'SYN-LEGAL-AUDIT-TAX',effectiveFrom:originalDate};
    const created=await request(base,{method:'POST',body:fields});
    assert.equal(created.status,201,JSON.stringify(created.body));
    const id=created.body.id;
    const scope={organizationId:fixture.organizationId,legalEntityId:id};
    const path=base+'/'+id;
    const scheduled={...fields,legalName:'Synthetic successor legal name',effectiveFrom:tomorrow};
    const publish=(body=scheduled,options={})=>request(path,{method:'PUT',scope,body,...options});
    const readProfiles=async()=> (await pool.query(`select id,effective_from::text,effective_to::text,legal_name
      from legal_entity_profile_versions where legal_entity_id=$1 order by effective_from`,[id])).rows;
    const readAudit=async()=> (await pool.query(`select action,id,old_value,new_value,user_id,active_role,source,operation_id,
      organization_id,legal_entity_id from audit_logs where entity_type='Legal Entity' and entity_id=$1`,[id])).rows;
    const before=await readProfiles(),previous=before[0];
    const originalAudit=await readAudit();
    assert.deepEqual(originalAudit.map(row=>[row.action,row.organization_id,row.legal_entity_id]),
      [['Create Legal Entity',fixture.organizationId,null]]);
    assert.equal((await request(path,{method:'PUT',body:scheduled})).status,404);
    assert.equal((await publish(scheduled,{identity:identities.reader})).status,403);
    await pool.query(`create trigger refuse_legal_entity_publication_audit before insert on audit_logs for each row
      when (new.action='Update Legal Entity') execute function refuse_setup_publication_audit()`);
    assert.equal((await publish()).status,500);
    assert.deepEqual(await readProfiles(),before);
    assert.deepEqual(await readAudit(),originalAudit);
    await pool.query('drop trigger refuse_legal_entity_publication_audit on audit_logs');
    const successor=await request(path.replace('/api/v1/','/api/'),{method:'PUT',scope,body:scheduled});
    assert.equal(successor.status,200,JSON.stringify(successor.body));
    assert.equal((await request(path+'?asOf='+today,{scope})).body.legal_name,fields.legalName);
    assert.equal((await request(path+'?asOf='+tomorrow,{scope})).body.legal_name,scheduled.legalName);
    const versions=await readProfiles();
    assert.deepEqual(versions[0],{...previous,effective_to:today});
    assert.equal(versions[1].effective_from,tomorrow);
    const audits=await readAudit();
    assert.equal(audits.length,3);
    const closure=audits.find(row=>row.action==='Close Superseded Legal Entity Profile');
    const publication=audits.find(row=>row.action==='Update Legal Entity');
    assert.deepEqual(closure.old_value,{id:previous.id,effective_from:originalDate,effective_to:null});
    assert.deepEqual(closure.new_value,{...closure.old_value,effective_to:today});
    assert.equal(publication.new_value.profile.id,versions[1].id);
    assert.equal(publication.new_value.profile.effective_from,tomorrow);
    assert.deepEqual(publication.old_value.entity,publication.new_value.entity,'future scheduling preserves current entity authority');
    const discoverName=async()=>{
      const scopes=await request('/api/v1/auth/organization-scopes');
      assert.equal(scopes.status,200);
      return scopes.body.find(x=>x.legalEntityId===id)?.legalEntityName;
    };
    assert.equal(await discoverName(),fields.legalName,'scope discovery uses the current UTC profile');
    assert.ok(closure.operation_id);
    assert.equal(closure.operation_id,publication.operation_id);
    for(const row of [closure,publication]){
      assert.equal(row.user_id,identities.manager.id);
      assert.equal(row.active_role,'Admin');
      assert.equal(row.source,'Web');
      assert.equal(row.organization_id,fixture.organizationId);
      assert.equal(row.legal_entity_id,id);
    }
    const selectedAudit=await request('/api/v1/audit-logs',{scope});
    assert.equal(selectedAudit.status,200);
    assert.ok(selectedAudit.body.some(row=>row.id===closure.id));
    const originalScopeAudit=await request('/api/v1/audit-logs');
    assert.equal(originalScopeAudit.status,200);
    assert.ok(!originalScopeAudit.body.some(row=>row.id===closure.id));
    assert.equal((await publish({...fields,effectiveFrom:'1999-01-01'})).status,409);
    const corrected=await publish({...fields,legalName:'Synthetic same-date correction'});
    assert.equal(corrected.status,200,JSON.stringify(corrected.body));
    assert.equal(await discoverName(),'Synthetic same-date correction');
    assert.equal((await pool.query('select name from legal_entities where id=$1',[id])).rows[0].name,
      'Synthetic same-date correction','a correction effective today updates current authority');
    assert.deepEqual((await readProfiles()).map(row=>[row.effective_from,row.effective_to]),
      [[originalDate,today],[tomorrow,null]]);
    assert.equal((await readAudit()).filter(row=>row.action===closure.action).length,1);
  });
  console.log('Legal entity version audit scope, rollback and live-date boundaries passed with an Asia/Kolkata API.');
}

await withCommercialDraftingApi(async ({pool, request, identities, actorId, databaseUrl}) => {
  await pool.query(`insert into role_permissions(role_name,permission_key,enabled)
    values ('Admin','settings.manage',true),('Employee','settings.manage',false)
    on conflict(role_name,permission_key) do update set enabled=excluded.enabled`);
  const otherAdmin = {...identities.denied,role:'Admin'};
  await pool.query("insert into user_roles(user_id,role_id) select $1,id from roles where name='Admin'",[otherAdmin.id]);
  const save = (count, identity) => request('/api/settings', {method:'POST', body:settings(count), identity});
  assert.equal((await save(40)).status,200);
  assert.equal((await save(50,identities.reader)).status,403);

  const blocker = await pool.connect();
  let pending;
  try {
    await blocker.query('begin');
    await blocker.query('lock table system_settings in share mode');
    pending = Promise.allSettled([save(36),save(32,otherAdmin)]);
    const deadline = Date.now()+10000;
    for (;;) {
      const {rows:[{writers}]} = await blocker.query(`select count(distinct pid)::int as writers from pg_locks
        where relation='system_settings'::regclass and database=(select oid from pg_database where datname=current_database()) and not granted`);
      if (writers === 2) break;
      assert(Date.now()<deadline,'Both Settings API requests must be waiting to write');
      await delay(25);
    }
  } finally {
    try { await blocker.query('rollback'); } finally { blocker.release(); }
  }
  const replies = await pending;
  for (const [i,reply] of replies.entries()) {
    assert.equal(reply.status,'fulfilled');
    assert.equal(reply.value.status,200);
    assert.equal(hours(reply.value.body),[36,32][i]);
  }
  const audit = () => pool.query(`select old_value,new_value,user_id,active_role,source,organization_id,legal_entity_id
    from audit_logs where action='Update Settings' and entity_type='SystemSettings' and entity_id='system'`);
  const {rows} = await audit();
  assert.equal(rows.length,3);
  const changes = rows.filter(row => row.new_value.expectedWeeklyHours !== 40);
  const first = changes.find(row => hours(row.old_value) === 40);
  assert(first);
  const second = changes.find(row => row !== first);
  assert.equal(hours(second.old_value),first.new_value.expectedWeeklyHours);
  for (const row of rows) {
    assert.equal(row.user_id,row.new_value.expectedWeeklyHours === 32 ? otherAdmin.id : actorId);
    assert.equal(row.active_role,'Admin');
    assert.equal(row.source,'Web');
    assert.equal(row.organization_id,null);
    assert.equal(row.legal_entity_id,null);
  }
  for (const [path,entity,lockPrefix,fields] of [
    ['/api/catalogs/industries','CatalogItem','catalog-item',{}],
    ['/api/country-directors','CountryDirector','country-director',{region:'Synthetic region'}],
  ]) {
    const id = 'synthetic-concurrent-'+lockPrefix;
    const gate = await pool.connect();
    let saves;
    try {
      await gate.query('begin');
      await gate.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[lockPrefix+':'+id]);
      saves = Promise.allSettled([identities.manager,otherAdmin].map((identity,index) =>
        request(path,{method:'POST',identity,body:{id,...fields,name:'Synthetic revision '+index}})));
      const deadline = Date.now()+10000;
      for (;;) {
        const {rows:[{writers}]} = await gate.query(`select count(*)::int as writers from pg_locks
          where locktype='advisory' and not granted and database=(select oid from pg_database where datname=current_database())`);
        if (writers === 2) break;
        assert(Date.now()<deadline,'Both first-time saves must reach the serialization point');
        await delay(25);
      }
    } finally {
      try { await gate.query('rollback'); } finally { gate.release(); }
    }
    const responses = await saves;
    const {rows:events} = await pool.query('select action,user_id,old_value,new_value from audit_logs where entity_type=$1 and entity_id=$2',[entity,id]);
    assert.equal(events.length,2);
    const create = events.find(row => row.action.startsWith('Create '));
    const update = events.find(row => row.action.startsWith('Update '));
    assert.equal(create.old_value,null);
    assert.deepEqual(update.old_value,create.new_value);
    for (const [i,response] of responses.entries()) {
      assert.equal(response.status,'fulfilled');
      assert.equal(response.value.status,200);
      assert.equal(response.value.body.name,'Synthetic revision '+i);
      const event = events.find(row => row.user_id === [actorId,otherAdmin.id][i]);
      assert.deepEqual(event.new_value,response.value.body);
    }
  }
  const catalogPath='/api/v1/organization-setup/catalogs/department';
  const catalogCode='SYN-CATALOG-SUPERSESSION';
  const publishCatalog=(name,effectiveFrom,options={})=>request(options.path??catalogPath,{
    method:'POST',identity:options.identity,body:{code:catalogCode,name,effectiveFrom,...options.fields},
  });
  const original=await publishCatalog('Synthetic original department','2030-01-01');
  assert.equal(original.status,201,JSON.stringify(original.body));
  assert.equal(original.body.effective_from,'2030-01-01');
  assert.equal((await publishCatalog('Synthetic unauthorized department','2030-02-01',{identity:identities.reader})).status,403);
  assert.equal((await publishCatalog('Synthetic out-of-scope department','2030-02-01',{fields:{legalEntityId:fixture.otherLegalEntityId}})).status,403);
  const storedCatalog=()=>pool.query(`select id,effective_to::text,active from organization_catalog_items
    where organization_id=$1 and legal_entity_id=$2 and catalog_type='department' and code=$3 order by effective_from`,
  [fixture.organizationId,fixture.legalEntityId,catalogCode]);
  const storedOriginal=(await storedCatalog()).rows;
  await pool.query(`create function refuse_catalog_close_audit() returns trigger language plpgsql as $$
    begin raise exception 'Synthetic catalog audit failure'; end $$;
    create trigger refuse_catalog_close_audit before insert on audit_logs for each row
    when (new.action='Close Superseded Catalog Version') execute function refuse_catalog_close_audit()`);
  assert.equal((await publishCatalog('Synthetic rolled back department','2030-02-01')).status,500);
  assert.deepEqual((await storedCatalog()).rows,storedOriginal);
  await pool.query('drop trigger refuse_catalog_close_audit on audit_logs');
  const catalogRace=await Promise.all([
    publishCatalog('Synthetic department from versioned API','2030-02-01'),
    publishCatalog('Synthetic department from compatibility API','2030-02-01',{path:'/api/organization-setup/catalogs/department'}),
  ]);
  assert.deepEqual(catalogRace.map(response=>response.status).sort(),[201,409],JSON.stringify(catalogRace.map(r=>r.body)));
  const successor=catalogRace.find(response=>response.status===201).body;
  assert.deepEqual((await storedCatalog()).rows,[{id:original.body.id,effective_to:'2030-01-31',active:true},
    {id:successor.id,effective_to:null,active:true}]);
  const catalogAudit=(await pool.query(`select action,entity_id,user_id,active_role,source,reason,operation_id,
    organization_id,legal_entity_id,old_value,new_value from audit_logs where entity_type='department' and entity_id=any($1::text[])`,
  [[original.body.id,successor.id]])).rows;
  assert.equal(catalogAudit.length,3);
  const closure=catalogAudit.find(row=>row.action==='Close Superseded Catalog Version');
  const creation=catalogAudit.find(row=>row.entity_id===successor.id);
  assert.equal(closure.entity_id,original.body.id);
  assert.deepEqual(closure.old_value,original.body);
  const {updated_at:updatedAt,...closedRecord}=closure.new_value;
  const {updated_at:originalUpdatedAt,...originalRecord}=original.body;
  assert.deepEqual(closedRecord,{...originalRecord,effective_to:'2030-01-31'});
  const priorCatalog=await request(catalogPath+'?asOf=2030-01-31');
  assert.equal(priorCatalog.status,200);
  assert.deepEqual(priorCatalog.body.find(row=>row.id===original.body.id),closure.new_value);
  assert.ok(updatedAt>=originalUpdatedAt);
  assert.equal(creation.action,'Create Catalog Item');
  assert.deepEqual(creation.new_value,successor);
  assert.ok(closure.operation_id);
  assert.equal(closure.operation_id,creation.operation_id);
  for(const row of [closure,creation]){
    assert.equal(row.user_id,actorId);
    assert.equal(row.active_role,'Admin');
    assert.equal(row.source,'Web');
    assert.equal(row.organization_id,fixture.organizationId);
    assert.equal(row.legal_entity_id,fixture.legalEntityId);
  }
  assert.equal(closure.reason,'New catalog version takes effect.');
  await pool.query(`insert into role_permissions(role_name,permission_key,enabled) values('Admin','audit.view',true)
    on conflict(role_name,permission_key) do update set enabled=true`);
  const scopedAudit=await request('/api/v1/audit-logs');
  assert.equal(scopedAudit.status,200,JSON.stringify(scopedAudit.body));
  assert.ok(scopedAudit.body.some(row=>row.entity_id===original.body.id
    && row.action===closure.action && row.operation_id===closure.operation_id));
  const otherScopeAudit=await request('/api/v1/audit-logs',{scope:{organizationId:fixture.organizationId,legalEntityId:fixture.otherLegalEntityId}});
  assert.equal(otherScopeAudit.status,403);

  const calendarPath='/api/v1/organization-setup/calendars';
  const calendarAlias='/api/organization-setup/calendars';
  const crossScope={organizationId:fixture.organizationId,legalEntityId:fixture.otherLegalEntityId};
  const calendarAuditFor=async(type,ids)=>(await pool.query(`select action,entity_id,old_value,new_value,
    user_id,active_role,source,operation_id,organization_id,legal_entity_id from audit_logs
    where entity_type=$1 and entity_id=any($2::text[])`,[type,ids])).rows;
  const verifyCalendarAudit=(rows,closeAction,publishAction,previous,current,dayBefore)=>{
    assert.equal(rows.length,3);
    const closed=rows.find(row=>row.action===closeAction);
    const published=rows.find(row=>row.action===publishAction&&row.new_value.id===current.id);
    assert.deepEqual(closed.old_value,previous);
    assert.deepEqual(closed.new_value,
      {...previous,effective_to:dayBefore});
    assert.deepEqual(published.new_value,current);
    assert.ok(closed.operation_id);
    assert.equal(closed.operation_id,published.operation_id);
    for(const row of [closed,published]){
      assert.equal(row.user_id,actorId);
      assert.equal(row.active_role,'Admin');
      assert.equal(row.source,'Web');
      assert.equal(row.organization_id,fixture.organizationId);
      assert.equal(row.legal_entity_id,fixture.legalEntityId);
    }
  };
  const {country_code:countryCode}=(await pool.query('select country_code from legal_entities where id=$1',[fixture.legalEntityId])).rows[0];
  let legalCalendar;
  for(const applicability of [{type:'legal_entity'},{type:'country',countryCode},
    {type:'worker_group',workerGroupId:fixture.businessUnitId}]){
    const code='SYN-AUDIT-'+applicability.type.toUpperCase();
    const fields={code,name:'Synthetic calendar',timezone:'UTC',workingDays:[1,2,3,4,5],
      hoursPerDay:8,effectiveFrom:'2030-01-01',applicability};
    const initial=await request(calendarPath,{method:'POST',body:fields});
    assert.equal(initial.status,201,JSON.stringify(initial.body));
    assert.equal(initial.body.effective_from,fields.effectiveFrom);
    const replacement={...fields,hoursPerDay:7.5,effectiveFrom:'2030-02-01'};
    if(applicability.type==='legal_entity'){
      assert.equal((await request(calendarPath,{method:'POST',body:replacement,identity:identities.reader})).status,403);
      assert.equal((await request(calendarAlias,{method:'POST',body:replacement,scope:crossScope})).status,403);
      await pool.query(`create function refuse_setup_publication_audit() returns trigger language plpgsql as $$
        begin raise exception 'Synthetic setup publication audit failure'; end $$;
        create trigger refuse_calendar_publish_audit before insert on audit_logs for each row
        when (new.action='Version Calendar') execute function refuse_setup_publication_audit()`);
      assert.equal((await request(calendarPath,{method:'POST',body:replacement})).status,500);
      await pool.query('drop trigger refuse_calendar_publish_audit on audit_logs');
      assert.deepEqual((await pool.query('select id,effective_to from working_calendars where organization_id=$1 and code=$2',
        [fixture.organizationId,code])).rows,[{id:initial.body.id,effective_to:null}]);
      assert.equal((await calendarAuditFor('Working Calendar',[initial.body.id])).length,1);
    }
    const current=await request(calendarAlias,{method:'POST',body:replacement});
    assert.equal(current.status,201,JSON.stringify(current.body));
    assert.equal((await request(calendarPath,{method:'POST',body:replacement})).status,409);
    if(applicability.type==='legal_entity')legalCalendar=current.body.id;
    verifyCalendarAudit(await calendarAuditFor('Working Calendar',[initial.body.id,current.body.id]),
      'Close Superseded Calendar Version','Version Calendar',initial.body,current.body,'2030-01-31');
    for(const [date,id] of [['2030-01-31',initial.body.id],['2030-02-01',current.body.id]]){
      const dated=await request(calendarPath+'?asOf='+date);
      assert.equal(dated.status,200);
      assert.deepEqual(dated.body.filter(row=>row.code===code).map(row=>row.id),[id]);
    }
  }
  const holidayPath=calendarPath+'/'+legalCalendar+'/holidays';
  const holidayFields={holidayDate:'2030-05-10',label:'Synthetic company holiday',holidayType:'Company',effectiveFrom:'2030-02-10'};
  const holiday=await request(holidayPath,{method:'POST',body:holidayFields});
  assert.equal(holiday.status,201,JSON.stringify(holiday.body));
  assert.deepEqual([holiday.body.holiday_date,holiday.body.effective_from],[holidayFields.holidayDate,holidayFields.effectiveFrom]);
  const reviseHoliday=holidayPath+'/'+holiday.body.holiday_id;
  const newHoliday={...holidayFields,label:'Synthetic revised company holiday',effectiveFrom:'2030-03-01'};
  await pool.query(`create trigger refuse_calendar_publish_audit before insert on audit_logs for each row
    when (new.action='Update Calendar Holiday') execute function refuse_setup_publication_audit()`);
  assert.equal((await request(reviseHoliday,{method:'PUT',body:newHoliday})).status,500);
  await pool.query('drop trigger refuse_calendar_publish_audit on audit_logs');
  assert.equal((await calendarAuditFor('Calendar Holiday',[holiday.body.holiday_id])).length,1);
  assert.deepEqual((await pool.query('select id,effective_to from working_calendar_holidays where holiday_id=$1',[holiday.body.holiday_id])).rows,
    [{id:holiday.body.id,effective_to:null}]);
  const holidayUpdate=await request(reviseHoliday.replace(calendarPath,calendarAlias),{method:'PUT',body:newHoliday});
  assert.equal(holidayUpdate.status,200,JSON.stringify(holidayUpdate.body));
  assert.deepEqual([holidayUpdate.body.holiday_date,holidayUpdate.body.effective_from],[newHoliday.holidayDate,newHoliday.effectiveFrom]);
  assert.equal((await request(reviseHoliday,{method:'PUT',body:newHoliday})).status,409);
  verifyCalendarAudit(await calendarAuditFor('Calendar Holiday',[holiday.body.holiday_id]),
    'Close Superseded Calendar Holiday Version','Update Calendar Holiday',holiday.body,holidayUpdate.body,'2030-02-28');

  await withOffsetDatabase({pool,databaseUrl,identities},async({request:send,today,tomorrow})=>{
    const name='Synthetic current organization';
    for(const effectiveFrom of [today,tomorrow]){
      const result=await send('/api/v1/organization-setup/profile',{method:'PUT',body:{
        name:effectiveFrom===today?name:'Synthetic next organization',legalName:'Synthetic legal name',
        productDisplayName:'Synthetic product',supportContact:'support@example.invalid',defaultLocale:'en-US',
        defaultTimeZone:'UTC',baseCurrency:'USD',fiscalYearStart:'01-01',defaultWeekStart:1,effectiveFrom}});
      assert.equal(result.status,200,JSON.stringify(result.body));
      assert.equal((await pool.query('select name from organizations where id=$1',[fixture.organizationId])).rows[0].name,name);
      const scopes=await send('/api/v1/auth/organization-scopes');
      assert.equal(scopes.status,200);
      assert.equal(scopes.body.find(x=>x.organizationId===fixture.organizationId)?.organizationName,name);
    }
  });
  const configurationDate='2040-01-01';
  await checkReportingPeriodDates(pool, request, identities, fixture);
  await checkSetupRetirementDates(pool, request);
  const terminology=Object.fromEntries(['employee','manager','teamLead','businessUnit','region','regionalOwner','engagement','project','worklog']
    .map(key=>[key,{singular:'Synthetic '+key,plural:'Synthetic '+key+'s',helpText:'Synthetic configuration'}]));
  const termPath='/api/v1/organization-setup/terminology';
  const stagedTerminology=await request(termPath,{method:'POST',body:{terms:terminology,effectiveFrom:'2039-12-01'}});
  assert.equal(stagedTerminology.status,201,JSON.stringify(stagedTerminology.body));
  for(const configuration of [
    {name:'profile',method:'PUT',table:'organization_profile_versions',status:200,
      publication:'Update Organization Profile',closure:'Close Superseded Organization Profile',
      body:{name:'Synthetic planned organization name',legalName:'Synthetic planned legal name',
        productDisplayName:'Synthetic planned product',supportContact:'support@example.invalid',defaultLocale:'en-US',
        defaultTimeZone:'UTC',baseCurrency:'USD',fiscalYearStart:'01-01',defaultWeekStart:1,effectiveFrom:configurationDate}},
    {name:'terminology',method:'POST',table:'terminology_versions',status:201,
      publication:'Version Terminology',closure:'Close Superseded Terminology Version',
      body:{terms:{...terminology,employee:{singular:'Synthetic worker',plural:'Synthetic workers',helpText:'Synthetic updated label'}},
        effectiveFrom:configurationDate}},
  ]){
    const setupPath='/api/v1/organization-setup/'+configuration.name;
    const publish=(path,options={})=>request(path,{method:configuration.method,body:configuration.body,...options});
    const history=async()=> (await pool.query(`select to_jsonb(v) version from ${configuration.table} v
      where organization_id=$1 order by effective_from`,[fixture.organizationId])).rows.map(row=>row.version);
    const events=async()=> (await pool.query(`select * from audit_logs where organization_id=$1 and action in ($2,$3)`,
      [fixture.organizationId,configuration.closure,configuration.publication])).rows;
    const before=await history(),beforeEvents=await events();
    const predecessor=before.at(-1);
    assert.equal(predecessor.effective_to,null);
    assert.equal((await publish(setupPath,{identity:identities.reader})).status,403);
    assert.equal((await publish(setupPath,{scope:crossScope})).status,403);
    await pool.query(`create trigger refuse_configuration_publish_audit before insert on audit_logs for each row
      when (new.action='${configuration.publication}') execute function refuse_setup_publication_audit()`);
    assert.equal((await publish(setupPath)).status,500);
    assert.deepEqual(await history(),before);
    assert.deepEqual((await events()).map(row=>row.id).sort(),beforeEvents.map(row=>row.id).sort());
    await pool.query('drop trigger refuse_configuration_publish_audit on audit_logs');
    const published=await publish(setupPath.replace('/api/v1/','/api/'));
    assert.equal(published.status,configuration.status,JSON.stringify(published.body));
    const after=await history();
    const closed={...predecessor,effective_to:'2039-12-31'};
    assert.deepEqual(after.slice(-2,-1),[closed]);
    const saved=(await events()).filter(row=>!beforeEvents.some(previous=>previous.id===row.id));
    assert.equal(saved.length,2);
    const closureAudit=saved.find(row=>row.action===configuration.closure);
    const publicationAudit=saved.find(row=>row.action===configuration.publication);
    assert.equal(closureAudit.old_value.id,predecessor.id);
    assert.equal(closureAudit.old_value.effective_to,null);
    assert.deepEqual(closureAudit.new_value,{...closureAudit.old_value,effective_to:closed.effective_to});
    assert.equal(publicationAudit.new_value.id,after.at(-1).id);
    assert.equal(publicationAudit.new_value.effective_from,configurationDate);
    assert.equal(closureAudit.operation_id,publicationAudit.operation_id);
    assert.ok(closureAudit.operation_id);
    for(const row of saved){
      assert.equal(row.user_id,actorId);
      assert.equal(row.active_role,'Admin');
      assert.equal(row.source,'Web');
      assert.equal(row.legal_entity_id,null);
    }
    const scoped=await request('/api/v1/audit-logs');
    assert.equal(scoped.status,200);
    assert.ok(!scoped.body.some(row=>saved.some(event=>event.id===row.id)));
  }

  const permissionKey='projects.view';
  await pool.query("insert into role_permissions(role_name,permission_key,enabled) values('Admin','permissions.manage',true) on conflict(role_name,permission_key) do update set enabled=true");
  await pool.query("delete from role_permissions where role_name='Employee' and permission_key=$1",[permissionKey]);
  const gate=await pool.connect();
  let permissionSaves;
  try {
    await gate.query('begin');
    const lockKey='workos:permission-administration';
    await gate.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[lockKey]);
    permissionSaves=Promise.allSettled([identities.manager,otherAdmin].map((identity,i)=>
      request('/api/permissions/roles/Employee',{method:'PATCH',identity,body:{permissionKey,enabled:i===0}})));
    const deadline=Date.now()+10000;
    for(;;){
      const {rows:[{writers}]}=await gate.query(`select count(*)::int as writers from pg_locks
        where locktype='advisory' and not granted and database=(select oid from pg_database where datname=current_database())
          and classid::bigint=((hashtextextended($1,0)>>32)&4294967295)
          and objid::bigint=(hashtextextended($1,0)&4294967295)`,[lockKey]);
      if(writers===2)break;
      assert(Date.now()<deadline,'Both permission saves must reach the same first-write boundary');
      await delay(25);
    }
  } finally {
    try {await gate.query('rollback');} finally {gate.release();}
  }
  for(const [i,reply] of (await permissionSaves).entries()){
    assert.equal(reply.status,'fulfilled');
    assert.equal(reply.value.status,200,JSON.stringify(reply.value.body));
    assert.equal(reply.value.body.enabled,i===0);
  }
  const permissionRows=(await pool.query(`select changed_by,old_value,new_value from permission_change_history
    where role_name='Employee' and permission_key=$1`,[permissionKey])).rows;
  const permissionEvents=(await pool.query(`select user_id,old_value,new_value from audit_logs
    where entity_type='RolePermission' and entity_id=$1`,['Employee:'+permissionKey])).rows;
  assert.equal(permissionRows.length,2);
  assert.equal(permissionEvents.length,2);
  const initial=permissionRows.find(row=>row.old_value===null);
  assert(initial,'One history entry must record the initial permission');
  const replacement=permissionRows.find(row=>row!==initial);
  assert.deepEqual(replacement.old_value,initial.new_value);
  const stored=(await pool.query("select * from role_permissions where role_name='Employee' and permission_key=$1",[permissionKey])).rows[0];
  assert.deepEqual(JSON.parse(JSON.stringify(stored)),replacement.new_value);
  for(const row of permissionRows){
    const event=permissionEvents.find(event=>event.user_id===row.changed_by);
    assert.deepEqual(event.old_value,row.old_value);
    assert.deepEqual(event.new_value,row.new_value);
  }
  await pool.query("alter table audit_logs add constraint reject_role_permission_audit check (action <> 'Update Role Permission') not valid");
  const rejected=await request('/api/permissions/roles/Employee',{
    method:'PATCH',body:{permissionKey,enabled:!stored.enabled},
  });
  assert.equal(rejected.status,500);
  const retained=await pool.query("select * from role_permissions where role_name='Employee' and permission_key=$1",[permissionKey]);
  assert.deepEqual(retained.rows,[stored]);
  const history=await pool.query("select count(*)::int as count from permission_change_history where role_name='Employee' and permission_key=$1",[permissionKey]);
  assert.equal(history.rows[0].count,2);
  const grantPath='/api/permissions/user-grants';
  const managerGrant = await request(grantPath, {
    method: 'POST', body: {userId: otherAdmin.id, permissionKey: 'permissions.manage'},
  });
  assert.equal(managerGrant.status, 200);
  for (const [path, options] of [
    ['/api/permissions/config', {}],
    ['/api/permissions/roles/Employee', {method:'PATCH', body:{permissionKey, enabled:true}}],
    [grantPath, {method:'POST', body:{userId:identities.reader.id, permissionKey}}],
    [grantPath+'/'+managerGrant.body.id, {method:'DELETE'}],
  ]) {
    const reply = await request(path, {...options, identity:identities.denied});
    assert.equal(reply.status, 403, 'The non-admin active role cannot administer permissions');
  }
  assert.equal((await request(grantPath+'/'+managerGrant.body.id, {method:'DELETE'})).status, 200);
  const target=identities.reader.id;
  const grantToReader=identity=>request(grantPath,{method:'POST',identity,body:{userId:target,permissionKey}});
  assert.equal((await grantToReader(identities.reader)).status,403);
  const results=await Promise.all([grantToReader(identities.manager),grantToReader(otherAdmin)]);
  for(const reply of results)assert.equal(reply.status,200,JSON.stringify(reply.body));
  const grant=results[0].body;
  assert.deepEqual(results[1].body,grant);
  const grantor=grant.granted_by;
  assert([actorId,otherAdmin.id].includes(grantor));
  const confirmer=grantor===actorId?otherAdmin:identities.manager;
  const grantEvents=async()=>(await pool.query(`select action,user_id,old_value,new_value from audit_logs
    where entity_type='UserPermissionGrant' and entity_id=$1`,[grant.id])).rows;
  const events=await grantEvents();
  assert.equal(events.length,2);
  assert.deepEqual(events.find(e=>e.action==='Grant User Permission'),{
    action:'Grant User Permission',user_id:grantor,old_value:null,new_value:grant,
  });
  assert.deepEqual(events.find(e=>e.action==='Confirm Existing User Permission'),{
    action:'Confirm Existing User Permission',user_id:confirmer.id,old_value:grant,new_value:grant,
  });
  const grantHistory=(await pool.query(`select changed_by,new_value from permission_change_history
    where change_type='UserGrant' and user_id=$1 and permission_key=$2`,[target,permissionKey])).rows;
  assert.deepEqual(grantHistory,[{changed_by:grantor,new_value:grant}]);
  assert.equal((await request(grantPath+'/'+grant.id,{method:'DELETE',identity:confirmer})).status,200);
  const reissued=await grantToReader(confirmer);
  assert.equal(reissued.status,200);
  assert.notEqual(reissued.body.id,grant.id);
  assert.equal(reissued.body.granted_by,confirmer.id);
  assert.deepEqual((await grantEvents()).find(e=>e.action==='Revoke User Permission').old_value,grant);
  await pool.query("alter table audit_logs add constraint reject_new_user_grant check (action <> 'Grant User Permission') not valid");
  assert.equal((await request(grantPath+'/'+reissued.body.id,{method:'DELETE',identity:confirmer})).status,200);
  assert.equal((await grantToReader(confirmer)).status,500);
  assert.equal((await pool.query('select id from user_permission_grants where user_id=$1 and permission_key=$2',[target,permissionKey])).rowCount,0);
  assert.equal((await pool.query("select id from permission_change_history where change_type='UserGrant' and user_id=$1 and permission_key=$2",[target,permissionKey])).rowCount,2);
  const authorityGate = await pool.connect();
  let queuedEdit;
  try {
    await authorityGate.query('begin');
    await authorityGate.query("select pg_advisory_xact_lock(hashtextextended('workos:permission-administration',0))");
    queuedEdit = grantToReader(otherAdmin);
    const deadline = Date.now() + 10000;
    for (;;) {
      const waiting = await authorityGate.query(`select 1 from pg_locks where not granted
        and pg_backend_pid() = any(pg_blocking_pids(pid)) and locktype='advisory'`);
      if (waiting.rowCount) break;
      assert(Date.now() < deadline, 'The authenticated permission edit must reach the transaction gate');
      await delay(25);
    }
    await authorityGate.query("delete from user_roles where user_id=$1 and role_id=(select id from roles where name='Admin')", [otherAdmin.id]);
    await authorityGate.query('commit');
  } finally {
    await authorityGate.query('rollback');
    authorityGate.release();
  }
  const deniedEdit = await queuedEdit;
  assert.equal(deniedEdit.status, 403);
  assert.equal(deniedEdit.body.code, 'IDENTITY_ADMINISTRATION_REQUIRED');
  assert.equal((await pool.query('select id from user_permission_grants where user_id=$1 and permission_key=$2',[target,permissionKey])).rowCount,0);
  const before = (await request('/api/settings')).body;
  assert.equal(hours(before),second.new_value.expectedWeeklyHours);
  const expected = {...settings(hours(before)),blockOverAllocation:false,demoSubmissionMode:false,...Object.fromEntries(
    before.filter(row=>['blockOverAllocation','demoSubmissionMode'].includes(row.key)).map(row=>[row.key,row.value]))};
  const guarded = (changes,base=expected) => request('/api/settings',{method:'POST',body:{expected:base,changes}});
  assert.equal((await guarded({...expected,currency:'EUR'})).status,400);
  assert.equal((await guarded(expected,{})).status,400);
  assert.equal((await guarded({...expected,expectedWeeklyHours:169})).status,400);
  assert.equal((await guarded(expected,{...expected,benchThreshold:29})).status,409);
  assert.equal((await audit()).rowCount,3);
  assert.deepEqual((await request('/api/settings')).body,before);

  // Resolve permissions again after acquiring the writer lock.
  const accessBlocker=await pool.connect();
  let queued;
  try {
    await accessBlocker.query('begin');
    await accessBlocker.query('lock table system_settings in share mode');
    queued=guarded({...expected,benchThreshold:22});
    const deadline=Date.now()+10000;
    while (!(await accessBlocker.query(`select 1 from pg_locks where relation='system_settings'::regclass
      and pg_backend_pid()=any(pg_blocking_pids(pid)) and not granted`)).rowCount) {
      assert(Date.now()<deadline,'The reviewed save must wait on the settings writer lock');
      await delay(25);
    }
    await accessBlocker.query("update role_permissions set enabled=false where role_name='Admin' and permission_key='settings.manage'");
    await accessBlocker.query('commit');
  } finally {
    await accessBlocker.query('rollback');
    accessBlocker.release();
  }
  assert.equal((await queued).status,403);
  await pool.query("update role_permissions set enabled=true where role_name='Admin' and permission_key='settings.manage'");
  assert.equal((await audit()).rowCount,3);
  assert.deepEqual((await request('/api/settings')).body,before);

  await pool.query("alter table audit_logs add constraint simulate_audit_failure check (action <> 'Update Settings') not valid");
  assert.equal((await save(42)).status,500);
  assert.equal((await guarded({...expected,benchThreshold:21})).status,500);
  assert.deepEqual((await request('/api/settings')).body,before);
  assert.equal((await audit()).rowCount,3);
  await pool.query('alter table audit_logs drop constraint simulate_audit_failure');
  const outcomes=await Promise.all([guarded({...expected,benchThreshold:25}),guarded({...expected,expectedWeeklyHours:41})]);
  assert.deepEqual(outcomes.map(x=>x.status).sort(),[200,409]);
  const confirmed=outcomes.find(x=>x.status===200).body;
  assert.deepEqual((await request('/api/settings')).body,confirmed);
  const persisted=Object.fromEntries(confirmed.map(row=>[row.key,row.value]));
  assert.equal(persisted.benchThreshold===25,persisted.expectedWeeklyHours!==41);
  assert.deepEqual(confirmed.filter(row=>['currency','timesheetPolicyMaxHours'].includes(row.key)),
    before.filter(row=>['currency','timesheetPolicyMaxHours'].includes(row.key)));
  const {rows:updated}=await audit();
  assert.equal(updated.length,4);
  const entry=updated.find(row=>Object.hasOwn(row.new_value,'demoSubmissionMode'));
  assert.deepEqual(entry.old_value,before);
  assert.deepEqual(entry.new_value,{...expected,benchThreshold:persisted.benchThreshold,expectedWeeklyHours:persisted.expectedWeeklyHours});
  assert.equal(entry.organization_id,null);
  console.log('Guarded business rules passed malformed and stale refusal, queued permission loss, audit rollback and one winner for concurrent saves.');
},{timeZone:'Asia/Kolkata',afterApi:verifyLegalEntityProfileAudit});
console.log('Concurrent settings, catalog, role-permission and individual grant audit history, per-save responses and atomic rollback passed.');
