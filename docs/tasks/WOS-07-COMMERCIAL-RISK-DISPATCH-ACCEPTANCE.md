# Commercial risk dispatch acceptance

WOS-INT-002/003, WOS-IAM-005 and WOS-NFR-REL-004 apply to the required Email decision for purchase-order, retainer expiry and closed-month margin risks. These acceptance fixtures use the existing background worker, real PostgreSQL records, approved routing policy and a mock Email adapter. The tests verify the event, original operation and one settled attempt for each selected recipient.

- Run `node tests/billing-reconciliation-journey-browser-smoke.mjs` for verified commitment evidence. Run with `--reject-reversal` for the populated upgrade and opening-balance evidence. Both journeys record one accepted attempt for the current owner and a suppressed attempt for a recipient whose engagement assignment was removed after queueing.
- Run `node tests/service-effort-reconciliation-postgres-smoke.mjs` for the retained closed-month margin breach. The fixture establishes the applicable month-end threshold, checks in-app reasons and acknowledgement, and then watches for one accepted required Email.
- Run `npm run test:commercial-drafting-journey -- --restore-credit` to execute the hosted retainer expiry journey, or use `--stale-reviewer-only` for the focused case. The current manager has three retained recipient reasons and receives one required Email. An engagement owner removed after queueing loses inbox access and the worker records `RECIPIENT_NOT_AUTHORIZED` for that Email.

The buyer's live provider check uses the approved environment and authorized pilot recipients. Retain the event and attempt references when recording the result. Application rollback uses the existing optional policy controls and retains risk and delivery evidence.
