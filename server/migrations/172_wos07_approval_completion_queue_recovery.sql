create table approval_completion_queue_recovery_attempts (
  failure_id uuid not null references approval_completion_channel_enqueue_failures(id),
  attempt integer not null check(attempt between 1 and 8),
  outcome text not null check(outcome in ('Recovered','Unavailable')),
  attempted_at timestamptz not null default clock_timestamp(),
  primary key(failure_id,attempt)
);
create unique index approval_completion_queue_one_recovery
  on approval_completion_queue_recovery_attempts(failure_id) where outcome='Recovered';
create trigger retain_approval_completion_queue_recovery_attempt before update or delete
  on approval_completion_queue_recovery_attempts for each row execute function reject_commercial_draft_rewrite();

create view approval_completion_queue_recovery_state as
  select f.id,f.organization_id,f.legal_entity_id,coalesce(a.attempt,0) as attempts,
    case when a.outcome='Recovered' then 'Recovered'
      when a.attempt=8 then 'Exhausted' else 'Pending' end as status,
    case when a.outcome='Recovered' or a.attempt=8 then null
      when a.attempt is null then f.created_at
      else a.attempted_at + make_interval(secs => 60 * power(2,a.attempt-1)) end as next_attempt_at
  from approval_completion_channel_enqueue_failures f
  left join lateral (
    select r.attempt,r.outcome,r.attempted_at
    from approval_completion_queue_recovery_attempts r
    where r.failure_id=f.id order by r.attempt desc limit 1
  ) a on true;
