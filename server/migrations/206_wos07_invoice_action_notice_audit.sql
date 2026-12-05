create function invoice_action_audit_values(saved_id uuid, org text, legal text, kind text)
returns table(old_value jsonb, new_value jsonb)
language plpgsql stable set search_path=pg_catalog,public,pg_temp as $$
begin
  if kind='template' then
    return query select
      case when prior.id is not null then jsonb_build_object(
        'templateId',prior.id,'engagementId',prior.engagement_id,'sequence',prior.sequence,
        'effectiveFrom',prior.effective_from,'locale',prior.definition->'locale','eventKey',prior.definition->'key'
      ) end,
      jsonb_build_object(
        'templateId',saved.id,'engagementId',saved.engagement_id,'sequence',saved.sequence,
        'effectiveFrom',saved.effective_from,'locale',saved.definition->'locale','eventKey',saved.definition->'key',
        'subjectChanged',(saved.definition->'subject') is distinct from (prior.definition->'subject'),
        'bodyChanged',(saved.definition->'body') is distinct from (prior.definition->'body')
      )
    from invoice_action_templates saved
    left join invoice_action_templates prior on
      (prior.organization_id,prior.legal_entity_id,prior.engagement_id,prior.id)=
      (saved.organization_id,saved.legal_entity_id,saved.engagement_id,saved.previous_id)
    where (saved.organization_id,saved.legal_entity_id,saved.id)=(org,legal,saved_id)
      and (saved.previous_id is null or prior.id is not null);
  elsif kind='assessment' then
    return query select null::jsonb,jsonb_build_object(
      'eventId',e.id,'batchId',e.batch_id,'templateId',t.id,'templateSequence',t.sequence,
      'eventKey',e.event_key,'triggerKind',e.trigger_kind,'lineageHash',e.lineage_hash,
      'lineCount',e.line_count,'locale',e.locale,
      'requiredRecipientCount',(select count(*) from invoice_action_recipients r
        where r.event_id=e.id and r.channel_decision='Required'),
      'inAppDeliveryCount',(select count(*) from invoice_action_recipients r
        join invoice_action_deliveries d on d.recipient_id=r.id
        where r.event_id=e.id and (d.channel,d.status)=('InApp','Delivered')),
      'externalChannelReceiptCount',(select count(*) from invoice_action_channel_deliveries d
        where (d.organization_id,d.legal_entity_id,d.event_id)=(org,legal,e.id::text))
    )
    from invoice_action_events e
    join invoice_action_templates t on (t.organization_id,t.legal_entity_id,t.id)=
      (e.organization_id,e.legal_entity_id,e.template_id)
    where (e.organization_id,e.legal_entity_id,e.id)=(org,legal,saved_id);
  end if;
end $$;

create function invoice_action_audit_matches(a audit_logs, kind text, legacy_value jsonb)
returns boolean language sql stable set search_path=pg_catalog,public,pg_temp as $$
  with context as (select nullif(current_setting('workos.invoice_action_context',true),'')::jsonb request)
  select case
    when request->>'auditVersion' is null then a.new_value=legacy_value
    when request->>'auditVersion'='v1'
      and a.entity_type=case kind when 'template' then 'InvoiceActionTemplate' when 'assessment' then 'InvoiceActionEvent' end
      and a.source='Web' and a.correlation_id=request->>'correlationId' then exists (
        select from invoice_action_audit_values(a.entity_id::uuid,a.organization_id,a.legal_entity_id,kind) expected
        where a.old_value is not distinct from expected.old_value and a.new_value=expected.new_value
      )
    else false
  end from context;
$$;

create or replace function complete_invoice_action_write() returns trigger language plpgsql as $$
declare b invoice_draft_batches;expected uuid[];
begin
  if tg_table_name='invoice_action_templates' then
    if not invoice_action_engagement_supported(new.organization_id,new.legal_entity_id,new.engagement_id)
      or not invoice_batch_approval_actor_valid(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'manager')
      or not exists(select from audit_logs a
        where (a.organization_id,a.legal_entity_id,a.user_id,a.active_role)=(new.organization_id,new.legal_entity_id,new.actor_id::text,new.active_role)
          and (a.module,a.action,a.entity_id,a.operation_id)=('Invoice Action Notice','Configure Template',new.id::text,new.operation_id)
          and invoice_action_audit_matches(a,'template',jsonb_build_object('templateId',new.id,'engagementId',new.engagement_id)))
    then raise exception 'Template authority and sanitized audit must commit together.' using errcode='IAN03'; end if;
    return null;
  end if;

  select * into b from invoice_draft_batches where id=new.batch_id;
  if b.id is null or new.template_id is distinct from invoice_action_template_current(b)
    or not invoice_action_assessment_matches(b,new) or not invoice_action_event_actor_current(b,new)
  then raise exception 'Current source deficiency and scoped actor must remain valid through commit.' using errcode='IAN03'; end if;
  if not exists(select from audit_logs a
    where (a.organization_id,a.legal_entity_id,a.user_id,a.active_role)=(b.organization_id,b.legal_entity_id,new.actor_id::text,new.active_role)
      and (a.module,a.action,a.entity_id,a.operation_id)=('Invoice Action Notice',invoice_action_audit_name(new.trigger_kind),new.id::text,new.operation_id)
      and invoice_action_audit_matches(a,'assessment',jsonb_build_object('eventId',new.id,'batchId',b.id,'templateId',new.template_id,'lineageHash',new.lineage_hash))
  ) then raise exception 'Event and sanitized audit must commit together.' using errcode='IAN03'; end if;

  select array_agg(distinct x.recipient order by x.recipient) into expected
    from invoice_action_expected_recipients(b) x;
  if cardinality(expected) not between 1 and 2
    or (select count(*) from invoice_action_recipients where event_id=new.id)<>cardinality(expected)
    or exists(
      select from invoice_action_expected_recipients(b) x
      where not invoice_action_batch_visible(b,x.recipient,x.held_role)
    )
    or exists(
      select from invoice_action_expected_recipients(b) x
      group by x.recipient having not exists(
        select from invoice_action_recipients r join invoice_action_deliveries d on d.recipient_id=r.id
        where r.event_id=new.id and r.user_id=x.recipient and r.in_app and r.channel_decision='Required'
          and r.reasons=(select array_agg(y.recipient_reason order by y.recipient_reason)
            from invoice_action_expected_recipients(b) y where y.recipient=x.recipient)
          and (d.channel,d.status,d.attempt)=('InApp','Delivered',1)
      )
    )
  then raise exception 'Complete exact scoped mandatory in-app delivery required.' using errcode='IAN03'; end if;
  return null;
end $$;
