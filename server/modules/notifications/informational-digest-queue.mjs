import {getGovernedAppUrls} from '../../identity-discovery.mjs';
import {protectedApprovalChannelAuthorizer} from './protected-approval-channel-authority.mjs';
import {approvalCompletionChannelLedger, invoiceSuccessChannelLedger} from './protected-approval-channel-queue.mjs';

export const informationalDigestLedger = Object.freeze({
  deliveries:'informational_digest_deliveries',
  attempts:'informational_digest_attempts',
});

export async function assembleInformationalDigest(client) {
  const {rows:[lock]} = await client.query(
    "select pg_try_advisory_xact_lock(hashtextextended('informational-digest-bundling',0)) as acquired");
  if (!lock.acquired) return false;

  const {rows:items} = await client.query(`
    with ready as not materialized (
      select i.* from informational_digest_items i
      where i.digest_due_at <= clock_timestamp()
        and not exists (
          select from informational_digest_members m
          where (i.ledger='ApprovalCompletion' and m.approval_delivery_id=i.id)
             or (i.ledger='InvoiceSuccess' and m.invoice_delivery_id=i.id)
        )
    ), first_item as (
      select * from ready order by digest_due_at, id, ledger limit 1
    )
    select r.* from ready r join first_item f on
      (r.organization_id,r.legal_entity_id,r.account_id,r.employee_id,r.channel,
       r.canonical_locale,r.delivery_locale,r.digest_due_at)
      =(f.organization_id,f.legal_entity_id,f.account_id,f.employee_id,f.channel,
        f.canonical_locale,f.delivery_locale,f.digest_due_at)
    order by r.digest_due_at,r.id,r.ledger limit 12
  `);
  if (!items.length) return false;
  const first = items[0];
  const {rows:[bundle]} = await client.query(`
    insert into informational_digest_deliveries
      (organization_id,legal_entity_id,account_id,employee_id,channel,locale,delivery_locale,window_ends_at)
    values($1,$2,$3,$4,$5,$6,$7,$8) returning id
  `, [first.organization_id, first.legal_entity_id, first.account_id, first.employee_id,
    first.channel, first.canonical_locale, first.delivery_locale, first.digest_due_at]);
  await client.query(`
    insert into informational_digest_members(bundle_id,position,approval_delivery_id,invoice_delivery_id)
    select $1, position::integer,
      case when ledger='ApprovalCompletion' then id end,
      case when ledger='InvoiceSuccess' then id end
    from unnest($2::text[],$3::uuid[]) with ordinality as items(ledger,id,position)
  `, [bundle.id, items.map(item => item.ledger), items.map(item => item.id)]);
  return true;
}

function inboxUrl() {
  try {
    const link = new URL('/notifications', getGovernedAppUrls().appUrl).href;
    if (link.length <= 400) return link;
  } catch {
    // Local mode can run without governed public URLs.
  }
  return '/notifications';
}

function digestCopy(items, locale) {
  const titles = items.map(item => item.item_title);
  let suffix = '';
  if (titles.length > 1) {
    let additional = String(titles.length - 1);
    try {
      additional = new Intl.NumberFormat(locale).format(titles.length - 1);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
    suffix = ` (+${additional})`;
  }
  const topic = [...titles[0]].slice(0, 160 - suffix.length).join('');
  const link = inboxUrl();
  const lines = titles.map(title => '• ' + title.slice(0, 120));
  return {subject:topic + suffix, body:[...lines, link].join('\n')};
}

export function informationalDigestMessage(providers, options) {
  const authorize = {
    ApprovalCompletion:protectedApprovalChannelAuthorizer(providers, options, approvalCompletionChannelLedger),
    InvoiceSuccess:protectedApprovalChannelAuthorizer(providers, options, invoiceSuccessChannelLedger),
  };
  return async (client, attempt) => {
    const {rows:items} = await client.query(`
      select m.id as member_id, i.*
      from informational_digest_members m join informational_digest_items i
        on (i.ledger='ApprovalCompletion' and i.id=m.approval_delivery_id)
        or (i.ledger='InvoiceSuccess' and i.id=m.invoice_delivery_id)
      where m.bundle_id=$1 order by m.position
    `, [attempt.id]);
    const eligible = [];
    const decisions = [];
    let recipient;
    for (const item of items) {
      const routing = await authorize[item.ledger](client, {...item, provider:attempt.provider});
      let refusal = routing.code ?? null;
      if (!refusal && recipient && (recipient.email !== routing.email || recipient.teamsUser !== routing.teamsUser)) {
        refusal = 'DESTINATION_CHANGED';
      }
      if (!refusal) {
        recipient = routing;
        eligible.push(item);
      }
      decisions.push(refusal);
    }
    await client.query(`
      insert into informational_digest_attempt_items(bundle_id,attempt_id,member_id,refusal_code)
      select $1, $2, member_id, refusal_code
      from unnest($3::uuid[],$4::text[]) as choices(member_id,refusal_code)
    `, [attempt.id, attempt.attempt_id, items.map(item => item.member_id), decisions]);
    if (!recipient) return {code:decisions[0] ?? 'RECIPIENT_NOT_AUTHORIZED'};
    const copy = digestCopy(eligible, attempt.delivery_locale);
    await client.query(`insert into informational_digest_attempt_payloads(attempt_id,item_count,payload_sha256)
      values($1,$2,digest($3::text,'sha256'))`,[attempt.attempt_id,eligible.length,JSON.stringify(copy)]);
    return {...recipient, ...copy};
  };
}
