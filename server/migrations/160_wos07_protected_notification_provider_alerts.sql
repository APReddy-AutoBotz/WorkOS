alter table protected_approval_channel_attempts
    add column graph_failure_observed boolean not null default false,
    add constraint protected_approval_channel_graph_failure_is_settled check (
        not graph_failure_observed or (
            provider = 'graph' and outcome is not null and outcome in ('NotDelivered', 'Unconfirmed')
            and code in ('PROVIDER_REJECTED', 'PROVIDER_UNCONFIRMED')
        )
    );

create or replace function retain_protected_approval_channel_attempt() returns trigger
language plpgsql as $$
begin
    if tg_op = 'DELETE' or old.outcome is not null or new.outcome is null
       or (to_jsonb(new) - array['outcome', 'code', 'status_code', 'settled_at', 'graph_failure_observed']) <>
          (to_jsonb(old) - array['outcome', 'code', 'status_code', 'settled_at', 'graph_failure_observed']) then
        raise exception 'Protected approval channel attempt evidence is immutable' using errcode = '23514';
    end if;
    return new;
end $$;

-- A retained HTTP rejection is also reliable evidence for pre-upgrade attempts.
-- A local routing refusal, unknown crash recovery or mock is never sampled.
create index protected_approval_observed_graph_failures
    on protected_approval_channel_attempts(settled_at, delivery_id)
    where provider = 'graph' and outcome in ('NotDelivered', 'Unconfirmed')
      and code in ('PROVIDER_REJECTED', 'PROVIDER_UNCONFIRMED')
      and (graph_failure_observed or status_code between 300 and 599);

create view protected_approval_graph_failures as
    select d.organization_id, d.legal_entity_id, d.channel, a.settled_at as observed_at
    from protected_approval_channel_attempts a join protected_approval_channel_deliveries d on d.id = a.delivery_id
    where a.provider = 'graph' and a.outcome in ('NotDelivered', 'Unconfirmed')
      and a.code in ('PROVIDER_REJECTED', 'PROVIDER_UNCONFIRMED')
      and (a.graph_failure_observed or a.status_code between 300 and 599);
