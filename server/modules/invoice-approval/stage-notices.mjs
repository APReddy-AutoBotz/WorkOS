import {processRiskTransaction} from '../commercial-drafting/fixed-fee-risk-worker.mjs';
import {enqueueOverdueApprovalNotices} from '../notifications/protected-approval-channel-queue.mjs';

export async function processInvoiceStageNotices(pool) {
  const {rows:[schema]} = await pool.query("select to_regclass('public.invoice_stage_notice_events') is not null as ready");
  if (!schema.ready) return;
  for (let n=0; n<20; n++) {
    const processed = await processRiskTransaction(pool, async c => {
      const {rows:[candidate]} = await c.query(`select clock.action_id, kinds.kind, e.id as event_id
        from invoice_stage_notice_clocks clock join invoice_draft_batches b on b.id=clock.batch_id
        cross join (values ('Reminder'),('Overdue')) kinds(kind)
        left join invoice_stage_notice_events e on e.action_id=clock.action_id and e.kind=kinds.kind
        left join lateral (select a.attempt,a.failure,a.created_at from invoice_stage_notice_attempts a
          where a.event_id=e.id order by a.attempt desc limit 1) last on true
        where (invoice_stage_notice_eligible(clock,kinds.kind,statement_timestamp())
          or (e.id is not null and kinds.kind='Overdue'))
          and (last.attempt is null or (last.failure is not null and statement_timestamp() >= last.created_at
            + interval '1 minute'*power(2,least(last.attempt-1,6))))
        order by clock.due_at,clock.action_id,kinds.kind limit 1 for update of b skip locked`);
      if (!candidate) return false;
      let eventId = candidate.event_id;
      if (!eventId) {
        const inserted = await c.query(`insert into invoice_stage_notice_events(action_id,kind) values($1,$2)
          on conflict (action_id,kind) do nothing returning id`,[candidate.action_id,candidate.kind]);
        eventId = inserted.rows[0]?.id;
      }
      if (eventId) {
        await c.query('insert into invoice_stage_notice_attempts(event_id) values($1)',[eventId]);
        if (candidate.kind === 'Overdue') await enqueueOverdueApprovalNotices(c,'InvoiceBatch',eventId);
      }
      return true;
    });
    if (!processed) break;
  }
}

export async function invoiceStageNoticeHistory(c, instanceId) {
  const {rows:[schema]} = await c.query("select to_regclass('public.invoice_stage_notice_events') is not null as ready");
  if (!schema.ready) return [];
  return (await c.query(`select clock.stage,clock.due_at as "dueAt",e.kind,coalesce(last.attempt,0) as attempts,
    case when last.attempt is not null and last.failure is null then 'Delivered'
      when e.kind='Reminder' and not invoice_stage_notice_eligible(clock,e.kind,statement_timestamp()) then 'Expired'
      when last.failure is not null then 'Recipient unavailable' else 'Pending' end as status
    from invoice_stage_notice_clocks clock join invoice_stage_notice_events e on e.action_id=clock.action_id
    left join lateral (select a.attempt,a.failure from invoice_stage_notice_attempts a where a.event_id=e.id
      order by a.attempt desc limit 1) last on true
    where clock.instance_id=$1 order by clock.stage,e.kind desc`,[instanceId])).rows;
}
