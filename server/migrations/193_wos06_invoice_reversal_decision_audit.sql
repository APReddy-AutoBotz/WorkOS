create or replace function require_reversal_decision_audit() returns trigger language plpgsql as $$
declare
  audit_version text := nullif(current_setting('workos.reversal_decision_audit_version', true), '');
  matched boolean;
begin
  select exists (
    select 1
    from invoice_reversal_reviews s
    join invoice_batch_approval_policies p on p.id = s.policy_id
    join invoice_line_reversal_requests r on r.id = s.request_id
    join audit_logs a on a.organization_id = s.organization_id and a.legal_entity_id = s.legal_entity_id
    cross join lateral (
      select jsonb_array_length(p.definition->'stages') as stage_count
    ) stage
    cross join lateral (
      select jsonb_build_object('reviewId', s.id, 'sequence', new.sequence,
        'decision', new.decision, 'confirmationId', new.confirmation_id) as legacy,
        jsonb_build_object('reviewId', s.id, 'policyId', s.policy_id,
          'confirmationId', new.confirmation_id, 'stageCount', stage.stage_count) as review
    ) fields
    where s.id = new.review_id and a.entity_id = new.id::text
      and a.module = 'Invoice Corrections' and a.entity_type = 'Invoice Reversal Decision'
      and a.action = case when r.adjustment_kind is null then 'Decide Full Line Reversal' else 'Decide Charge Adjustment' end
      and a.operation_id = new.operation_id and a.active_role = new.active_role
      and a.user_id = new.actor_id::text and a.reason = new.reason
      and (
        (a.old_value = fields.review || jsonb_build_object('status', 'Pending', 'decisionsRecorded', new.sequence - 1)
          and a.new_value = fields.review || fields.legacy || jsonb_build_object(
            'status', case when new.decision = 'Rejected' then 'Rejected'
                           when new.sequence = stage.stage_count then 'Approved'
                           else 'Pending' end,
            'decisionsRecorded', new.sequence))
        -- A previous application release still writes the exact reference receipt during rollback.
        or (audit_version is null and a.old_value is null and a.new_value = fields.legacy)
      )
  ) into matched;
  if not matched then
    raise exception 'Matching reversal decision evidence required' using errcode = '23514';
  end if;
  return null;
end $$;
