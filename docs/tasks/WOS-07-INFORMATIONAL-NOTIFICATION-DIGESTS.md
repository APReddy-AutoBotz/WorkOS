# Informational notification digests

## Scope

Implement the digest preference in WOS-INT-002 for `approval.completed` and `invoice_batch.exported_or_billed_confirmed`. Preserve WOS-INT-003 delivery identity, WOS-INT-005 failure isolation, WOS-IAM-005 data scope, and WOS-NFR-REL-004 recovery evidence.

The delivery schedule for this package is a daily UTC digest. The recipient explicitly selects a digest for either enabled external channel. Existing preferences continue to deliver immediately. In-app remains an independent choice. An administrator's current optional channel policy and a current verified destination are required. Action-required, mandatory-control and operational-critical event delivery keeps its existing rules.

## Implementation plan

1. Extend personal notification preferences with an explicit immediate or daily delivery choice for each supported external channel. Keep existing defaults for historical rows. Validate the event, channel and authenticated owner through the existing preferences route and capture the change in its audit record.
2. At canonical event creation, use the retained recipient, original occurrence time, effective optional policy and selected frequency. Write a single durable external delivery record for each authorized recipient and channel. Keep the digest scheduling record and its corresponding delivery decision atomic. Retry a recoverable projection against the original result without adding an immediate send.
3. Group due records by organization, legal entity, recipient, channel, locale and schedule window. Bound the item count and rendered size. Record bundle identity and membership in PostgreSQL. Reuse the provider adapters and preserve the original event and template versions on the individual items. Render only approved informational variables and scoped internal links.
4. Before each send, recheck each member's current role, source visibility, preference, policy and verified destination. Record excluded members and send only the authorized items. Retain bounded attempts and delivery results with sanitized codes. Retry confirmed transport refusals with backoff and retain an unconfirmed receipt if provider acceptance is ambiguous.
5. Expose the choices in Notification Center and document the daily cutoff, current-preference behavior and rollback. Keep persistent evidence and disable digest dispatch before reverting to a compatible application version.

## Acceptance

- PostgreSQL fresh install and a populated upgrade preserve old immediate preferences, completed events, attempts and existing in-app choices.
- An approval completion and an invoice success can share one due digest for the same authorized scope, channel and recipient. An event before initial digest opt-in or a replay does not create another delivery.
- A separate recipient, legal entity, channel, locale or scheduling window produces a separate bundle. Work and billing control alerts continue their existing immediate behavior.
- A revoked role or data scope, preference withdrawal, disabled policy or changed destination suppresses the affected item. The payload and operational diagnostics omit private source fields.
- Concurrent workers, a scheduler restart, a confirmed refusal and unknown provider acceptance preserve one delivery identity and exact sanitized attempt evidence.
- Chromium covers independent In-app, Email and Teams settings. Production checks cover fail-closed startup. The digest worker uses synthetic Graph responses in its isolated test journey. Hosted acceptance publishes the tested image for the exact draft tree.

## Execution

Run `node tests/invoice-export-notification-journey-postgres-smoke.mjs --digest` for the populated 170 upgrade, real source transitions, due-window bundling, concurrent assembly, mock provider transport and retry/suppression receipts. Run `npm run test:notification-diagnostics-browser` for authorized preference changes, per-channel persistence and the existing diagnostics boundary. Run `npm run test:migrations` and the retained immediate delivery journeys for migration and compatibility evidence.
