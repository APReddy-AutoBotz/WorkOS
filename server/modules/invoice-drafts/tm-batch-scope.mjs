// Uses the item and event in the surrounding register query, including released
// historical lines and the original charge of a correction.
export const visibleTmInvoiceBatches = batchVisible => `not exists (
  select 1 from invoice_draft_lines related
  join invoice_draft_lines member on member.batch_id=related.batch_id
  join billing_eligibility_events member_event on member_event.id=member.event_id
  join billing_eligibility_events member_charge on member_charge.id=coalesce(member_event.reverses_event_id,member_event.id)
  left join commercial_tm_valuations batch_v on batch_v.id=member_charge.snapshot_id
  left join work_submission_evidence batch_sub on batch_sub.id=batch_v.submission_id
  left join timesheets batch_h on batch_h.id=batch_sub.timesheet_id
  left join employees batch_worker on batch_worker.id=batch_h.employee_id
  where (related.item_id=item.id and related.item_version=item.version or related.event_id in (ev.id,ev.reverses_event_id))
    and not coalesce((${batchVisible}),false)
)`;
