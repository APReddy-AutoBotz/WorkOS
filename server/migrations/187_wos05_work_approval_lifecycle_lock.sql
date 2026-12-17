-- Enter the shared lifecycle lock before the work evidence and approval guards.
create trigger a00_lock_work_submission_lifecycle before insert on work_submission_evidence
for each row execute function lock_billing_register_lifecycle();
create trigger a00_lock_work_policy_lifecycle before insert on work_approval_policy_versions
for each row execute function lock_billing_register_lifecycle();
create trigger a00_lock_work_approval_lifecycle before insert on work_approval_instances
for each row execute function lock_billing_register_lifecycle();
create trigger a00_lock_assignment_approval_lifecycle before insert on assignment_approval_instances
for each row execute function lock_billing_register_lifecycle();

create function lock_work_approval_parent_lifecycle() returns trigger language plpgsql as $$
declare
  org text;
  legal text;
begin
  if tg_table_name='work_submission_decisions' then
    select source.organization_id,source.legal_entity_id into org,legal
      from work_submission_evidence source where source.id=new.submission_id;
  elsif tg_table_name='assignment_approval_transitions' then
    select source.organization_id,source.legal_entity_id into org,legal
      from assignment_approval_instances source where source.id=new.instance_id;
  else
    select source.organization_id,source.legal_entity_id into org,legal
      from work_approval_instances source where source.id=new.instance_id;
  end if;
  if org is not null and not pg_try_advisory_xact_lock(hashtextextended('commercial-lifecycle:' || org || ':' || legal,0)) then
    raise exception 'Commercial lifecycle evidence is being checked. Retry the work approval operation.' using errcode='40001';
  end if;
  return new;
end $$;

create trigger a00_lock_work_submission_decision_lifecycle before insert on work_submission_decisions
for each row execute function lock_work_approval_parent_lifecycle();
create trigger a00_lock_work_stage_lifecycle before insert on work_approval_transitions
for each row execute function lock_work_approval_parent_lifecycle();
create trigger a00_lock_assignment_stage_lifecycle before insert on assignment_approval_transitions
for each row execute function lock_work_approval_parent_lifecycle();

-- Only timesheet compatibility records contribute to the closure assessment.
-- Use the same retained sheet and worker relationship to resolve their scope.
create function lock_work_compatibility_lifecycle() returns trigger language plpgsql as $$
declare
  sheet_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  old_sheet uuid;
  old_worker text;
  new_sheet uuid;
  new_worker text;
  scope_key text;
begin
  if tg_op<>'INSERT' and old.entity_type='Timesheet' and old.entity_id~sheet_uuid then
    old_sheet:=old.entity_id::uuid;
    old_worker:=old.subject_employee_id;
  end if;
  if tg_op<>'DELETE' and new.entity_type='Timesheet' and new.entity_id~sheet_uuid then
    new_sheet:=new.entity_id::uuid;
    new_worker:=new.subject_employee_id;
  end if;
  if old_sheet is not null or new_sheet is not null then
    for scope_key in
      select distinct 'commercial-lifecycle:' || sheet.organization_id || ':' || sheet.legal_entity_id
      from timesheets sheet
      where (sheet.id,sheet.employee_id) in ((old_sheet,old_worker),(new_sheet,new_worker))
      order by 1
    loop
      if not pg_try_advisory_xact_lock(hashtextextended(scope_key,0)) then
        raise exception 'Commercial lifecycle evidence is being checked. Retry the timesheet approval operation.' using errcode='40001';
      end if;
    end loop;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;

create trigger a00_lock_work_compatibility_lifecycle before insert or update or delete on approval_records
for each row execute function lock_work_compatibility_lifecycle();
