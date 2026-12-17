-- Allow prospective invoice policy versions to set the same whole-minute clock as other named approvals.
-- Existing policy versions and approval history require no backfill.
create or replace function valid_invoice_batch_approval_policy(d jsonb) returns boolean language plpgsql immutable set search_path=pg_catalog,public,pg_temp as $$
begin
 if d ? 'stageDueMinutes' then
   if jsonb_typeof(d->'stageDueMinutes') is distinct from 'number' then return false; end if;
   if (d->>'stageDueMinutes')::numeric not between 1 and 2147483647
     or trunc((d->>'stageDueMinutes')::numeric) <> (d->>'stageDueMinutes')::numeric then return false; end if;
   d := d - 'stageDueMinutes';
 end if;
 if d ? 'namedChargeAdjustments' then
   if d->'namedChargeAdjustments' is distinct from 'true'::jsonb then return false; end if;
   if exists(select 1 from jsonb_array_elements(d->'stages') s group by (s->>'userId')::uuid having count(*)>1) then return false; end if;
   d := d - 'namedChargeAdjustments';
 end if;
 if d ? 'fullLineReversals' then
   if d->'fullLineReversals' is distinct from 'true'::jsonb then return false; end if;
   if exists (select 1 from jsonb_array_elements(d->'stages') stage
     group by (stage->>'userId')::uuid having count(*)>1) then return false; end if;
   d := d - 'fullLineReversals';
 end if;
 if jsonb_typeof(d) is distinct from 'object' or not(d?&array['entityType','engagementId','stages','locale','templates','completionInApp']) or (select count(*) from jsonb_object_keys(d))<>6 or d->>'entityType' is distinct from 'InvoiceBatch' or jsonb_typeof(d->'engagementId') is distinct from 'string' or length(btrim(d->>'engagementId')) not between 1 and 200 then return false;end if;
 if not valid_work_approval_definition((d-'engagementId')||jsonb_build_object('entityType','Timesheet','workerIds','[]'::jsonb)) then return false;end if;
 if exists(select 1 from jsonb_array_elements(d->'templates') t where regexp_replace(t->>'subject','\{\{(sourceRef|stageNumber)\}\}','','g') ~ '[{}]' or regexp_replace(t->>'body','\{\{(sourceRef|stageNumber)\}\}','','g') ~ '[{}]') then return false;end if;
 return true;
exception when others then return false;end $$;

create or replace function complete_invoice_batch_policy() returns trigger language plpgsql as $$
declare
 stage jsonb;
 previous_duration jsonb;
 expected_before jsonb;
 expected_after jsonb := jsonb_build_object('policyId',new.id,'engagementId',new.engagement_id);
 timed boolean;
begin
 select definition->'stageDueMinutes' into previous_duration from invoice_batch_approval_policies
 where id=new.previous_id and organization_id=new.organization_id
   and legal_entity_id=new.legal_entity_id and engagement_id=new.engagement_id;
 timed := previous_duration is not null or new.definition ? 'stageDueMinutes';
 if timed then
   expected_after := expected_after || jsonb_build_object('stageDueMinutes',new.definition->'stageDueMinutes');
   if new.previous_id is not null then
     expected_before := jsonb_build_object('policyId',new.previous_id,'stageDueMinutes',previous_duration);
   end if;
 end if;
 if not invoice_batch_approval_actor_valid(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'manager')
   or not exists(select 1 from audit_logs a
     where a.organization_id=new.organization_id and a.legal_entity_id=new.legal_entity_id
       and a.user_id=new.actor_id::text and a.active_role=new.active_role and a.module='Invoice Batch Approval'
       and a.action='Configure Policy' and a.entity_id=new.id::text and a.operation_id=new.operation_id
       and a.new_value=expected_after and (not timed or a.old_value is not distinct from expected_before))
 then raise exception 'Policy authority and redacted audit must commit together.' using errcode='IBA03';end if;
 if exists(select from commercial_engagements e where e.id=new.engagement_id and e.organization_id=new.organization_id and e.legal_entity_id=new.legal_entity_id and e.model='retainer')
 and (not invoice_notice_actor_has(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'commercial.retainer_eligibility.issue')
 or exists(select from jsonb_array_elements(new.definition->'stages') s where not invoice_notice_actor_has(new.organization_id,new.legal_entity_id,(s->>'userId')::uuid,s->>'role','commercial.retainer_eligibility.issue')))
 then raise exception 'Retainer authority must persist through commit' using errcode='IBA03';end if;
 if exists(select from commercial_engagements e where e.id=new.engagement_id and e.organization_id=new.organization_id and e.legal_entity_id=new.legal_entity_id and e.model='fixed_fee')
 and (not invoice_notice_actor_has(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'commercial.fixed_fee_eligibility.issue')
 or exists(select from jsonb_array_elements(new.definition->'stages') s where not invoice_notice_actor_has(new.organization_id,new.legal_entity_id,(s->>'userId')::uuid,s->>'role','commercial.fixed_fee_eligibility.issue')))
 then raise exception 'Fixed-fee authority must persist through commit' using errcode='IBA03';end if;
 if exists(select from commercial_engagements e where e.id=new.engagement_id and e.organization_id=new.organization_id and e.legal_entity_id=new.legal_entity_id and e.model='managed_service')
 and not exists (
  select from (values ('commercial.service_units.issue'),('commercial.service_periods.issue')) g(permission)
  where invoice_notice_actor_has(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,g.permission)
  and not exists(select from jsonb_array_elements(new.definition->'stages') s where not invoice_notice_actor_has(new.organization_id,new.legal_entity_id,(s->>'userId')::uuid,s->>'role',g.permission)))
 then raise exception 'Common managed-service source authority must persist through commit' using errcode='IBA03';end if;
 for stage in select v from jsonb_array_elements(new.definition->'stages') v loop if not invoice_batch_approval_actor_valid(new.organization_id,new.legal_entity_id,(stage->>'userId')::uuid,stage->>'role','decider') or (exists(select 1 from commercial_engagements e where e.id=new.engagement_id and e.organization_id=new.organization_id and e.legal_entity_id=new.legal_entity_id and e.model='milestone') and not milestone_billing_actor_valid(new.organization_id,new.legal_entity_id,(stage->>'userId')::uuid,stage->>'role','viewer')) then raise exception 'Every named stage must retain authority through commit.' using errcode='IBA03';end if;end loop;
 if exists(select 1 from commercial_engagements e where e.id=new.engagement_id and e.organization_id=new.organization_id and e.legal_entity_id=new.legal_entity_id and e.model='milestone') and not milestone_billing_actor_valid(new.organization_id,new.legal_entity_id,new.actor_id,new.active_role,'viewer') then raise exception 'Milestone authority must persist through commit.' using errcode='IBA03';end if;return null;
end $$;
