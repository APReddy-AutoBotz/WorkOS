alter table budget_approval_policies add column stage_due_minutes integer;

alter table budget_approval_policies
  add constraint commercial_review_stage_due_minutes_valid
  check (stage_due_minutes is null or (enabled and stage_due_minutes > 0));

create function commercial_review_stage_due_at(draft uuid, org text, legal text)
returns timestamptz language sql stable as $$
  select opened.created_at + make_interval(mins => p.stage_due_minutes)
  from budget_approval_drafts d
  join budget_approval_policies p on p.id = d.policy_id
  join lateral (
    select sequence, outcome, created_at
    from budget_approval_transitions
    where draft_id = d.id
    order by sequence desc
    limit 1
  ) opened on true
  where d.id = draft
    and (p.organization_id, p.legal_entity_id) = (org, legal)
    and p.stage_due_minutes is not null
    and p.id = budget_approval_current_policy(org, legal, p.entity_type, p.entity_id)
    and opened.outcome in ('Submitted', 'Approved')
    and opened.sequence < jsonb_array_length(p.stages)
$$;
