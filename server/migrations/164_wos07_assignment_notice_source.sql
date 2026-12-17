-- Version ownership comes from assignment_versions. Only new writes are captured.
create table assignment_notice_sources (
    version_id uuid primary key references assignment_versions(id),
    operation_id text not null check (operation_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
    correlation_id text not null check (correlation_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
    approval_transition_id uuid unique references assignment_approval_transitions(id)
);

create trigger retain_assignment_notice_source before update or delete on assignment_notice_sources
    for each row execute function reject_commercial_draft_rewrite();
create trigger guard_assignment_notice_source before insert on assignment_notice_sources
    for each row execute function guard_assignment_version_origin();

create function capture_assignment_notice_provenance() returns trigger language plpgsql as $$
declare
    writer jsonb;
    approval jsonb;
    source_operation text := new.id::text;
    source_correlation text := new.id::text;
    final_transition uuid;
begin
    if new.change_kind = 'ObservedBaseline' then
        return new;
    end if;

    -- A database-origin mutation already has a server-generated version identity.
    if new.source <> 'Database' then
        writer := nullif(current_setting('workos.assignment_version_context', true), '')::jsonb;
        if writer->>'operationId' ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$' then
            source_operation := writer->>'operationId';
        end if;
        if writer->>'correlationId' ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$' then
            source_correlation := writer->>'correlationId';
        end if;
        begin
            approval := nullif(current_setting('workos.assignment_approval_context', true), '')::jsonb;
        exception when invalid_text_representation then
            approval := null;
        end;
    end if;

    if approval->>'operationId' = source_operation and new.change_kind in ('Created', 'Updated') then
        select t.id into final_transition
        from assignment_approval_instances i
        join assignment_approval_transitions t on t.instance_id = i.id
        where i.id::text = approval->>'instanceId'
            and (i.organization_id, i.legal_entity_id, i.assignment_id) =
                (new.organization_id, new.legal_entity_id, new.assignment_id)
            and i.employee_id = new.snapshot->>'employeeId'
            and i.project_id = new.snapshot->>'projectId'
            and t.operation_id = source_operation
            and t.actor_id::text = new.actor_id and t.active_role = new.active_role
            and t.decision = 'Approved' and t.outcome->>'status' = 'Approved'
            and ((new.change_kind = 'Created' and i.operation_kind = 'Creation'
                  and new.snapshot = i.proposed_definition || jsonb_build_object(
                      'assignmentId', i.assignment_id, 'employeeId', i.employee_id, 'projectId', i.project_id))
                or (new.change_kind = 'Updated' and i.operation_kind = 'MaterialChange'
                  and new.snapshot = i.before_snapshot || i.proposed_definition));
    end if;
    insert into assignment_notice_sources(version_id, operation_id, correlation_id, approval_transition_id)
    values (new.id, source_operation, source_correlation, final_transition);
    return new;
end $$;

create trigger retain_assignment_notice_provenance after insert on assignment_versions
    for each row execute function capture_assignment_notice_provenance();
