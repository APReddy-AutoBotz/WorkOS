-- Preserve the existing event and recipient ledger for explicitly enabled scheduled evaluations.
alter table work_period_notice_runs alter column actor_id drop not null;
alter table work_period_notice_runs add constraint work_period_notice_run_actor
  check ((actor_id is null and active_role='System') or (actor_id is not null and active_role<>'System'));

create or replace function guard_period_notice_append()returns trigger language plpgsql as $$
declare ctx jsonb;p work_period_notice_policies;r work_period_notice_runs;ev work_period_notice_events;scheduled boolean;
begin
 begin ctx=nullif(current_setting('workos.work_approval_context',true),'')::jsonb;exception when others then ctx=null;end;
 scheduled := coalesce(current_setting('workos.work_period_notice_scheduler',true)='active'
   and ctx->>'activeRole'='System' and ctx->>'actorId' is null,false);
 if ctx is null or (scheduled and tg_table_name not in
   ('work_period_notice_runs','work_period_notice_events','work_period_notice_recipients','work_period_notice_deliveries'))
   or (not scheduled and not exists(select 1 from users where id=(ctx->>'actorId')::uuid and status='Active'))
 then raise exception 'Use the scoped notice command.' using errcode='WDN01';end if;
 if tg_table_name='work_period_notice_policies'then
  select * into p from work_period_notice_policies where organization_id=new.organization_id and legal_entity_id=new.legal_entity_id order by sequence desc limit 1;
  if ctx->>'organizationId'is distinct from new.organization_id or ctx->>'legalEntityId'is distinct from new.legal_entity_id or ctx->>'actorId'is distinct from new.actor_id::text or ctx->>'activeRole'is distinct from new.active_role or new.sequence<>coalesce(p.sequence,0)+1 or new.effective_from<(clock_timestamp()at time zone'UTC')::date or(p.id is not null and new.effective_from<=p.effective_from)or not exists(select 1 from reporting_periods where organization_id=new.organization_id and legal_entity_id=new.legal_entity_id and frequency='Weekly'and starts_on=new.effective_from)then raise exception 'Notice policy must append at a prospective Weekly boundary.'using errcode='WDN02';end if;return new;
 elsif tg_table_name='work_period_notice_templates'then select * into p from work_period_notice_policies where id=new.policy_id;
  if ctx->>'organizationId'is distinct from p.organization_id or ctx->>'legalEntityId'is distinct from p.legal_entity_id or new.locale is distinct from p.definition->>'locale'or not exists(select 1 from jsonb_array_elements(p.definition->'templates')t where t->>'key'=new.event_key and t->>'subject'=new.subject and t->>'body'=new.body)then raise exception 'Use the retained scoped template.'using errcode='WDN01';end if;return new;
 elsif tg_table_name='work_period_notice_runs'then
  if (scheduled and (new.actor_id is not null or new.active_role <> 'System' or new.outcome->>'disposition' is distinct from 'Emitted'))
   or (not scheduled and new.actor_id is null)
   or ctx->>'organizationId'is distinct from new.organization_id or ctx->>'legalEntityId'is distinct from new.legal_entity_id or ctx->>'actorId'is distinct from new.actor_id::text or ctx->>'activeRole'is distinct from new.active_role or ctx->>'operationId'is distinct from new.operation_id or new.source_token<>encode(digest(new.source_canonical,'sha256'),'hex')or not exists(select 1 from employees where id=new.employee_id and organization_id=new.organization_id and legal_entity_id=new.legal_entity_id)or not exists(select 1 from reporting_periods where id=new.period_id and organization_id=new.organization_id and legal_entity_id=new.legal_entity_id and frequency='Weekly')or new.sequence<>(select coalesce(max(sequence),0)+1 from work_period_notice_runs where organization_id=new.organization_id and legal_entity_id=new.legal_entity_id and employee_id=new.employee_id and period_id=new.period_id)then raise exception 'Use exact scoped source evaluation.'using errcode='WDN03';end if;return new;
 elsif tg_table_name='work_period_notice_events'then select * into r from work_period_notice_runs where id=new.run_id;if new.organization_id is distinct from r.organization_id or new.legal_entity_id is distinct from r.legal_entity_id or new.employee_id is distinct from r.employee_id or new.period_id is distinct from r.period_id then raise exception 'Canonical phase ownership must match its source run.'using errcode='WDN01';end if;
 elsif tg_table_name='work_period_notice_recipients'then select e.* into ev from work_period_notice_events e where e.id=new.event_id;select * into r from work_period_notice_runs where id=ev.run_id;
 elsif tg_table_name='work_period_notice_deliveries'then select e.* into ev from work_period_notice_events e join work_period_notice_recipients n on n.event_id=e.id where n.id=new.recipient_id;select * into r from work_period_notice_runs where id=ev.run_id;
 else select e.* into ev from work_period_notice_events e join work_period_notice_recipients n on n.event_id=e.id where n.id=new.recipient_id and n.user_id=new.user_id;select * into r from work_period_notice_runs where id=ev.run_id;
  if ctx->>'actorId'is distinct from new.user_id::text then raise exception 'Read only your own notice.'using errcode='WDN01';end if;
 end if;
 if r.id is null or (scheduled and (r.actor_id is not null or r.operation_id is distinct from ctx->>'operationId'))
   or ctx->>'organizationId'is distinct from r.organization_id or ctx->>'legalEntityId'is distinct from r.legal_entity_id then raise exception 'Notice evidence scope unavailable.'using errcode='WDN01';end if;return new;
end $$;
