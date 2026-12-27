import {createHash,randomUUID} from 'node:crypto';
import {effectiveReleases} from '../module-releases.mjs';
import {listAuthorizedOrganizationScopes} from '../../organization-setup.mjs';
import {recordAuditEvent} from '../audit/audit-record.mjs';
import {currentFridayWorkWeek} from '../../../shared/own-work-actions.mjs';
import {personalCommand,personalAnswer,personalBrief} from './personal-week.mjs';
import {prepareRelativeWork} from './personal-entry.mjs';

const digest = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const denied = () => Object.assign(new Error('Personal Teams unavailable'),{statusCode:403});
const scope = req => [req.organizationScope.organizationId,req.organizationScope.legalEntityId,
  req.user.sub,req.user.employeeRecordId,req.binding];

async function transaction(pool,run) {
  const c = await pool.connect();
  let discard = false;
  try {
    await c.query('begin isolation level repeatable read');
    await c.query("set local statement_timeout='4s'");
    const result = await run(c);
    await c.query('commit');
    return result;
  } catch (error) {
    await c.query('rollback').catch(() => {discard=true;});
    throw error;
  } finally { c.release(discard); }
}

// No role selection, caller-supplied scope, UPN lookup or group inference.
async function resolveEmployee(c,options,{oid,account},operationId) {
  const {settings:{app,tenant},getEffectivePermissionsForUser} = options;
  const {rows} = await c.query(`
    select u.id,u.username,e.id employee,e.employee_id,e.organization_id,e.legal_entity_id,
      l.provenance_reference teams_ref,i.provenance_reference entra_ref,lower(i.provider_subject) subject,
      coalesce((select max(generation) from invoice_reviewer_link_changes where account_id=u.id),0) generation,
      (now() at time zone 'UTC')::date::text today
    from teams_user_links l join employees e on e.id=l.employee_id
    join users u on u.employee_record_id=e.id
    join identity_provider_links i on i.employee_id=e.id and i.provider='entra'
    join user_roles ur on ur.user_id=u.id join roles r on r.id=ur.role_id and r.name='Employee'
    where l.status='Linked' and i.status='Linked' and e.status='Active' and u.status='Active'
      and lower(l.teams_tenant_id)=$1 and lower(l.teams_user_id)=lower(i.provider_subject)
      and ($2::text is null or lower(i.provider_subject)=$2) and ($3::uuid is null or u.id=$3)
      and (e.joining_date is null or e.joining_date <= (now() at time zone 'UTC')::date)
      and (e.exit_date is null or e.exit_date >= (now() at time zone 'UTC')::date)
    limit 2 for share of u,e,l,i,ur`,[tenant,oid??null,account??null]);
  if (rows.length !== 1) throw denied();
  const x = rows[0];
  const scopes = await listAuthorizedOrganizationScopes(c,x.id);
  const organizationScope = scopes.find(v => v.organizationId === x.organization_id && v.legalEntityId === x.legal_entity_id);
  if (!organizationScope) throw denied();
  const releases = await effectiveReleases(c,x.organization_id);
  if (!releases.teams) throw denied();
  const permissions = await getEffectivePermissionsForUser(c,x.id,'Employee');
  if (!['employee_workspace.view','timesheets.submit','employees.view','projects.view'].every(p => permissions.includes(p)))
    throw denied();
  return {organizationScope,operationId,correlationId:operationId,today:x.today,
    canSubscribe:releases.notifications && permissions.includes('notifications.view'),
    binding:digest([tenant,app,x.subject,x.teams_ref,x.entra_ref,x.generation,x.id,x.employee,x.organization_id,x.legal_entity_id]),
    user:{sub:x.id,username:x.username,activeRole:'Employee',employeeId:x.employee_id,employeeRecordId:x.employee,permissions}};
}

async function reserve(c,req,intent,key,signals=[]) {
  const {rows:[row]} = await c.query(`insert into personal_teams_receipts
    (organization_id,legal_entity_id,account_id,employee_id,binding,operation_id,intent,fingerprint,signals)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict(fingerprint) do nothing returning id`,
    [...scope(req),req.operationId,intent,digest(key),signals]);
  return row?.id;
}

const flags = row => ({follow_ups:!!row?.follow_ups,utilization:!!row?.utilization});
async function changeSettings(c,req,message,command,options) {
  if (command.enabled && (!req.canSubscribe || options.settings.hour === null)) return 'Daily checks are unavailable.';
  const {rows:[old]} = await c.query(`select * from personal_teams_subscriptions
    where (organization_id,legal_entity_id,account_id)=($1,$2,$3) for update`,scope(req).slice(0,3));
  if (old && Date.parse(message.timestamp) <= +old.changed_at) return 'A more recent preference is already in effect.';
  const prefs = flags(old?.binding === req.binding ? old : null);
  if (command.topic === 'both') prefs.follow_ups = prefs.utilization = false;
  else prefs[command.topic] = command.enabled;
  const enabled = prefs.follow_ups || prefs.utilization;
  const {rows:[row]} = await c.query(`insert into personal_teams_subscriptions
    (organization_id,legal_entity_id,account_id,employee_id,binding,destination,follow_ups,utilization,changed_at)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9)
    on conflict(organization_id,legal_entity_id,account_id) do update set
      employee_id=excluded.employee_id,binding=excluded.binding,destination=excluded.destination,
      follow_ups=excluded.follow_ups,utilization=excluded.utilization,changed_at=excluded.changed_at
    returning id`,[...scope(req),enabled ? message.address : {},prefs.follow_ups,prefs.utilization,message.timestamp]);
  await recordAuditEvent(c,req,{source:'Teams',module:'Notifications',action:'Change personal Teams checks',
    entityType:'PersonalTeamsSubscription',entityId:row.id,oldValue:flags(old),newValue:prefs,
    details:'Changed optional daily checks for the authenticated employee.'});
  return 'Follow-ups '+(prefs.follow_ups?'on':'off')+' · Utilization alerts '+(prefs.utilization?'on':'off')+
    (enabled ? '. Daily from '+options.settings.hour+':00 UTC when actionable. Send “stop” to end both.' : '.');
}

export async function receivePersonalMessage(options,message,operationId=randomUUID()) {
  const {pool,settings} = options;
  const command = personalCommand(message.text);
  if (!message.oid) throw denied();
  const request = await transaction(pool,async c => {
    const req = await resolveEmployee(c,options,{oid:message.oid},operationId);
    const id = await reserve(c,req,command.intent,['inbound',settings.tenant,settings.app,message.address.conversationId,message.id]);
    if (!id) return null;
    const {rows:[{busy}]} = await c.query(`select exists(select 1 from personal_teams_receipts
      where account_id=$1 and created_at > now()-interval '1 minute' offset 20) busy`,[req.user.sub]);
    if (busy && !(command.intent === 'settings' && !command.enabled)) throw Object.assign(new Error('Rate limited'),{statusCode:429});
    let text;
    if (command.intent === 'entry') {
      const week = currentFridayWorkWeek(req.today);
      const item = command.relative ? prepareRelativeWork(command.relative,req.today,message.timestamp) : command;
      if (item.error) text = item.error;
      else {
        await c.query('insert into personal_teams_previews(receipt_id,week_ending,entry) values($1,$2,$3)',[id,week,item.entry]);
        const date = item.date ? item.date+' UTC · '+command.relative.hours+'h · ' : '';
        text = date+'Week ending '+week+'. Review the entry and choose any required category within 15 minutes. Nothing saved.\n'+
          settings.origin+'/timesheets?teamsPreview='+id;
      }
    } else if (command.intent === 'settings') text = await changeSettings(c,req,message,command,options);
    else text = await personalAnswer(c,req,command,options);
    return {id,text,address:message.address,replyId:message.id};
  });
  if (request) await deliver(options,request);
}

export async function readPreview(options,request,id) {
  if (request.user.activeRole !== 'Employee') throw denied();
  return transaction(options.pool,async c => {
    const req = await resolveEmployee(c,options,{account:request.user.sub},randomUUID());
    if (req.user.employeeRecordId !== request.user.employeeRecordId ||
        req.organizationScope.organizationId !== request.organizationScope.organizationId ||
        req.organizationScope.legalEntityId !== request.organizationScope.legalEntityId) throw denied();
    const {rows:[preview]} = await c.query(`select p.entry,p.week_ending::text as "weekEnding",r.employee_id as "employeeId"
      from personal_teams_receipts r join personal_teams_previews p on p.receipt_id=r.id
      where (r.organization_id,r.legal_entity_id,r.account_id,r.employee_id,r.binding)=($1,$2,$3,$4,$5)
        and r.id=$6 and p.expires_at>clock_timestamp() and p.week_ending=$7::date`,
      [...scope(req),id,currentFridayWorkWeek(req.today)]);
    if (!preview) throw denied();
    return preview;
  });
}

// Commit the reservation first. A timeout after POST is ambiguous and must never trigger a second send.
async function deliver({connector,pool},{id,address,text,replyId}) {
  let state = 'Accepted';
  try { await connector.send(address,text,replyId); }
  catch (error) {
    state = /^Bot delivery returned HTTP 4\d\d/.test(error.message) ? 'Rejected' : 'Unconfirmed';
    console.error(JSON.stringify({event:'personal-teams-delivery',id,state}));
  }
  await pool.query('update personal_teams_receipts set state=$2,completed_at=now() where id=$1',[id,state]);
}

export async function runDailyChecks(options,limit=30) {
  const {pool,settings} = options;
  if (settings.hour === null) return;
  const {rows} = await pool.query(`select id from personal_teams_subscriptions
    where (follow_ups or utilization) and (last_checked is null or last_checked < (now() at time zone 'UTC')::date)
      and extract(hour from now() at time zone 'UTC') >= $1
    order by last_checked nulls first,id limit $2`,[settings.hour,limit]);
  for (const {id} of rows) {
    try {
      const request = await transaction(pool,async c => {
        const {rows:[s]} = await c.query(`select * from personal_teams_subscriptions
          where id=$1 and (follow_ups or utilization)
          and (last_checked is null or last_checked < (now() at time zone 'UTC')::date)
          and extract(hour from now() at time zone 'UTC') >= $2 for update skip locked`,[id,settings.hour]);
        if (!s) return;
        const req = await resolveEmployee(c,options,{account:s.account_id},randomUUID()).catch(error => {
          if (error.statusCode !== 403) throw error;
          return null;
        });
        await c.query("update personal_teams_subscriptions set last_checked=(now() at time zone 'UTC')::date where id=$1",[id]);
        if (!req?.canSubscribe || s.binding !== req.binding || s.employee_id !== req.user.employeeRecordId ||
            s.organization_id !== req.organizationScope.organizationId || s.legal_entity_id !== req.organizationScope.legalEntityId) return;
        const brief = await personalBrief(c,req,s,options);
        if (!brief) return;
        const receipt = await reserve(c,req,'brief',['brief',s.organization_id,s.legal_entity_id,s.account_id,req.today],brief.signals);
        if (receipt) return {id:receipt,text:brief.text,address:s.destination};
      });
      if (request) await deliver(options,request);
    } catch {
      console.error(JSON.stringify({event:'personal-teams-check-failed',id}));
    }
  }
}
