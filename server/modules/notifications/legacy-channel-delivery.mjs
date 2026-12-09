import {createHash} from 'node:crypto';
import {effectiveReleases} from '../module-releases.mjs';
import {lockCurrentNotificationScope} from '../integrations/integration-alert-service.mjs';
import {qualifiedDirectorSql} from '../identity-access/workforce-authority.mjs';

export const legacyChannelLedger = Object.freeze({
  deliveries:'legacy_notification_channel_deliveries', attempts:'legacy_notification_channel_attempts',
});

export function renderNotificationText(template, fallback, context) {
  return (template || fallback || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g,
    (_match, key) => String(context[key] ?? ''));
}

async function accountForEmployee(client, employeeId, organizationId, legalEntityId) {
  const {rows:[account]} = await client.query(`
    select u.id, coalesce((select max(generation) from invoice_reviewer_link_changes where account_id=u.id),0) as generation
    from users u join employees e on e.id=u.employee_record_id
    join user_organization_scopes s on s.user_id=u.id
    where u.employee_record_id=$1 and u.status='Active' and s.active
      and e.status in ('Active','On Leave') and (e.organization_id,e.legal_entity_id)=($2,$3)
      and (s.organization_id,s.legal_entity_id)=($2,$3)
      and exists (select 1 from user_roles ur join roles r on r.id=ur.role_id where ur.user_id=u.id
        and (r.name<>'CountryDirector' or (${qualifiedDirectorSql('e')}) is not null) and (
        exists (select 1 from role_permissions p where p.role_name=r.name and p.permission_key='notifications.view' and p.enabled)
        or exists (select 1 from user_permission_grants g where g.user_id=u.id and g.permission_key='notifications.view')))
    for share of u,s
  `, [employeeId,organizationId,legalEntityId]);
  return account;
}

// Keep the selected address/link stable until this transaction finishes. A
// recreated Teams link gets a new provenance reference even for the same user.
async function destination(client, employeeId, channel) {
  if (channel === 'Email') {
    const {rows:[row]} = await client.query(`
      select email, digest(jsonb_build_array('Email',email)::text,'sha256') as fingerprint
      from employees where id=$1 and nullif(btrim(email),'') is not null for share
    `, [employeeId]);
    return row;
  }
  const {rows:[row]} = await client.query(`
    select teams_user_id, teams_tenant_id,
      digest(jsonb_build_array('Teams',provenance_reference,teams_user_id,teams_tenant_id,updated_at at time zone 'UTC')::text,'sha256') as fingerprint
    from teams_user_links where employee_id=$1 and status='Linked' and btrim(teams_user_id)<>'' for share
  `, [employeeId]);
  return row;
}

async function reserveChannels(client, req, notice, employee, eventId) {
  if (!employee.release_settings_available) return [];
  const releases = await effectiveReleases(client, employee.organization_id);
  if (!releases.notifications) return [];
  const {rows:[preference]} = await client.query(`
    select email,teams from notification_preferences where employee_id=$1 and event_type=$2 for share
  `, [employee.id,notice.eventType]);
  const channels = ['Email','Teams'].filter(channel => preference?.[channel.toLowerCase()] && (channel==='Email' || releases.teams));
  if (!channels.length) return [];

  const account = await accountForEmployee(client, employee.id, employee.organization_id, employee.legal_entity_id);
  const context = {...notice,employeeName:employee.name,actionUrl:process.env.APP_URL || ''};
  for (const channel of channels) {
    const target = await destination(client, employee.id, channel);
    const {rows:[template]} = await client.query(`
      select subject,body from notification_templates where event_type=$1 and channel=$2 and active
    `, [notice.eventType,channel]);
    await client.query(`
      insert into legacy_notification_channel_deliveries
        (notification_id,organization_id,legal_entity_id,employee_id,account_id,link_generation,operation_id,
         channel,destination_fingerprint,subject,body)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
    `, [eventId,employee.organization_id,employee.legal_entity_id,employee.id,account?.id,account?.generation,
      req.operationId,channel,target?.fingerprint,renderNotificationText(template?.subject,notice.title,context),
      renderNotificationText(template?.body,notice.body,context)]);
  }
  return channels;
}

export async function recordLegacyNotification(client, req, notice, audit) {
  const {organizationId,legalEntityId} = req.organizationScope;
  const {entityType,entityId,eventType,recipientEmployeeId,title,body,severity} = notice;
  const {rows:[employee]} = await client.query(`
    select e.*, to_regclass('module_release_decisions') is not null as release_settings_available
    from approval_records a join employees e on e.id=a.subject_employee_id
    where (a.entity_type,a.entity_id,e.id,e.organization_id,e.legal_entity_id)=($1,$2,$3,$4,$5)
    for share of a,e
  `, [entityType,entityId,recipientEmployeeId,organizationId,legalEntityId]);
  if (!employee || !req.operationId) throw new Error('Legacy notice requires a scoped source recipient and operation.');
  const identity = JSON.stringify([organizationId,legalEntityId,entityType,entityId,eventType,employee.id,req.operationId]);
  const eventId = 'notification-' + createHash('sha256').update(identity).digest('hex');
  const {rows:[event]} = await client.query(`
    insert into notification_events (id,recipient_employee_id,event_type,title,body,entity_type,entity_id,severity)
    values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (id) do nothing returning *
  `, [eventId,employee.id,eventType,title,body,entityType,entityId,severity ?? 'Info']);
  if (!event) return;
  await client.query(`
    insert into notification_delivery_attempts (notification_id,channel,provider,status,response_metadata)
    values ($1,'InApp','internal','Delivered','{"mode":"internal","deterministic":true}')
  `, [event.id]);
  const channels = await reserveChannels(client, req, notice, employee, event.id);
  await audit(client, req, {module:'Notifications',action:'Send Notification',entityType,entityId,
    newValue:{...event,deliveryResults:[{channel:'InApp',provider:'internal',status:'Delivered'}],queuedChannels:channels},
    details:'Recorded the inbox notification and selected delivery channels.',source:'System'});
}

export function legacyChannelAuthorizer(providers) {
  return async (client, intent) => {
    const scope = {organizationId:intent.organization_id, legalEntityId:intent.legal_entity_id};
    if (!await lockCurrentNotificationScope(client, scope)) return {code:'RECIPIENT_NOT_AUTHORIZED'};
    const {rows:[event]} = await client.query(`
      select n.event_type from notification_events n
      join approval_records a on (a.entity_type,a.entity_id,a.subject_employee_id)=(n.entity_type,n.entity_id,n.recipient_employee_id)
      join employees e on e.id=a.subject_employee_id
      where n.id=$1 and (e.id,e.organization_id,e.legal_entity_id)=($2,$3,$4) and e.status in ('Active','On Leave')
      for share of n,a,e
    `, [intent.notification_id,intent.employee_id,intent.organization_id,intent.legal_entity_id]);
    if (!event) return {code:'RECIPIENT_NOT_AUTHORIZED'};
    const releases = await effectiveReleases(client, intent.organization_id);
    if (!releases.notifications || (intent.channel==='Teams' && !releases.teams) ||
        intent.provider==='unknown' || (intent.provider==='mock' && process.env.APP_MODE==='production')) return {code:'CHANNEL_DISABLED'};

    const account = await accountForEmployee(client,intent.employee_id,intent.organization_id,intent.legal_entity_id);
    if (!account || account.id!==intent.account_id || String(account.generation)!==String(intent.link_generation)) {
      return {code:'RECIPIENT_NOT_AUTHORIZED'};
    }
    const {rows:[preference]} = await client.query(`
      select email,teams from notification_preferences where employee_id=$1 and event_type=$2 for share
    `, [intent.employee_id,event.event_type]);
    if (!preference?.[intent.channel.toLowerCase()]) return {code:'PREFERENCE_WITHDRAWN'};
    const target = await destination(client,intent.employee_id,intent.channel);
    if (!target || !intent.destination_fingerprint?.equals(target.fingerprint)) return {code:'DESTINATION_CHANGED'};
    if (intent.channel==='Teams') {
      const tenant = target.teams_tenant_id?.trim().toLowerCase();
      if (intent.provider==='graph' && tenant && tenant!==providers.teamsTenantId?.toLowerCase()) return {code:'DESTINATION_CHANGED'};
      return {teamsUser:target.teams_user_id};
    }
    const brand = intent.provider==='graph' && (await client.query(`
      select branding->>'emailBrand' as label from organization_profile_versions where organization_id=$1
      and current_date between effective_from and coalesce(effective_to,'infinity'::date) order by effective_from desc limit 1
    `, [intent.organization_id])).rows[0]?.label;
    return {email:target.email,subject:brand ? `${brand} · ${intent.subject}` : intent.subject};
  };
}
