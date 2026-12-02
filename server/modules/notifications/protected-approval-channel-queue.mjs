export const protectedApprovalCorrectionKey = 'approval.rejected_or_correction_required';

// This projection is written inside the protected inbox transaction. It
// carries authority and correlation only. The worker supplies external copy
// from the retained channel policy after committing the claim.
export async function enqueueProtectedApprovalChannels(client, req, notice) {
  const availability = await client.query("select to_regclass('public.protected_approval_channel_deliveries') as ready");
  if (!availability.rows[0]?.ready) return;

  const {organizationId, legalEntityId} = req.organizationScope;
  await client.query(`
    with current_policies as (
      select distinct on (channel) id, channel, mode
      from protected_approval_channel_policies
      where organization_id = $1 and legal_entity_id = $2 and effective_at <= clock_timestamp()
      order by channel, revision desc
    ), recipient as (
      select u.id, e.id as employee_id, pref.email, pref.teams,
        coalesce((select max(generation) from invoice_reviewer_link_changes where account_id = u.id), 0) as generation,
        case when nullif(btrim(e.email), '') is not null
          then digest(jsonb_build_array('Email', e.email)::text, 'sha256') end as email_destination,
        case when link.status = 'Linked' and nullif(btrim(link.teams_user_id), '') is not null
          then digest(jsonb_build_array('Teams', link.provenance_reference, link.teams_user_id, link.teams_tenant_id)::text, 'sha256')
        end as teams_destination
      from users u
      left join employees e on e.id = u.employee_record_id and (e.organization_id, e.legal_entity_id) = ($1, $2)
      left join notification_preferences pref on pref.employee_id = e.id and pref.event_type = $3
      left join teams_user_links link on link.employee_id = e.id
      where u.id = $4
    ), delivery as (
      select p.id as policy_id, p.channel, r.employee_id, r.generation,
        case when p.channel = 'Email' then r.email_destination else r.teams_destination end as destination,
        case
          when p.mode = 'Required' then 'Required'
          when p.channel = 'Email' and r.email or p.channel = 'Teams' and r.teams then 'Enabled'
          else 'SuppressedPreference'
        end as decision
      from current_policies p cross join recipient r where p.mode <> 'Disabled'
    )
    insert into protected_approval_channel_deliveries (
      organization_id, legal_entity_id, policy_id, channel, source_kind, event_id, in_app_recipient_id,
      account_id, employee_id, link_generation, operation_id, canonical_template_id, canonical_locale,
      recipient_reasons, destination_fingerprint, channel_decision, status, next_attempt_at
    )
    select $1, $2, policy_id, channel, $5, $6, $7, $4, employee_id, generation, $8, $9, $10,
      $11, destination, decision,
      case when decision = 'SuppressedPreference' then 'Suppressed' else 'Pending' end,
      case when decision <> 'SuppressedPreference' then clock_timestamp() end
    from delivery
    on conflict (organization_id, legal_entity_id, event_id, account_id, channel) do nothing
  `, [
    organizationId, legalEntityId, protectedApprovalCorrectionKey, notice.accountId,
    notice.sourceKind, notice.eventId, notice.recipientId, notice.operationId,
    String(notice.templateId), notice.locale, notice.reasons,
  ]);
}
