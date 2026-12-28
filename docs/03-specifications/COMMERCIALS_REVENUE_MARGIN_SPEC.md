# Commercials, Revenue, Margin and Invoice-Readiness Specification

**Governing requirements:** WOS-CORE-003 through WOS-CORE-005, WOS-CORE-008; WOS-COM-001 through WOS-COM-015; WOS-INV-001 through WOS-INV-008; WOS-GOV-001 through WOS-GOV-002.

## Milestone invoice eligibility

PostgreSQL may reuse the query plan for milestone invoice items. Each evaluation must still check the supplied batch, line source, retained evidence, current contract terms, caller and owner against the statement snapshot. A prepared query must reflect committed permission changes on its next read under read committed isolation. No permission result, amount or eligibility decision carries over to another statement.

## Continue a saved invoice draft

After the server confirms creation or reservation, including through the original receipt, read the saved draft and current registers under the same account, role and entity. Show them together only after checking the saved batch identity and any reserved line against the fresh inspection. Keep the inspected draft selectable even outside the first list page. Clear the item, reason and prior confirmation. Preserve a separate unfinished creation form when a line is reserved.

Present the current state, period, line descriptions and server totals first. Match the engagement by its client, contract, source and currency before displaying its name. Keep owner and source references accessible on demand. Show historical totals guidance only for cancelled drafts. An ineligible owner remains visible as a warning.

If a refresh fails, retain the confirmation and offer a read-only retry for temporary failures. Remove stale details and stop on access loss or a missing draft. An unconfirmed write still requires its original receipt. Never repeat a write automatically. Cancellation retains its separate review and manual register reload.

## Milestone draft access

After verifying the organization, legal entity and engagement model, check milestone billing view authority once per milestone draft inspection, including empty drafts. Each new inspection must resolve current access. Each retained worker snapshot still requires an individual scope check in line order. Reserving another item independently checks the incoming source, eligibility and occupancy.

## Outcome

WorkOS deterministically resolves commercial terms, values approved evidence across supported engagement models, preserves snapshots, reports billable value/cost/margin and optional non-statutory operational earned-management revenue, and prepares traceable invoice-ready exports.

## Commercial terms

- Effective-dated billing rate cards with dimensions such as client, contract, engagement, project, role, worker, location and grade.
- Deterministic precedence and explicit no-rate/conflict outcomes.
- Confidential effective-dated cost rates and optional burden components.
- Currency precision, configured exchange-rate inputs and rounding by amount type.
- Budgets for hours/units, revenue, cost and expenses with approved change history.
- POs with committed/consumed/remaining value and thresholds.

### Effective dates for proposed rate versions

Billing and confidential worker cost proposals use inclusive UTC dates. When a user appends a version, show the previous end date and suggest the later of the next day and the server date from the scoped candidate list. Clear the end date and confirmation. A separate candidate uses its own stream. Require explicit confirmation again after a date change. Explain overlaps, reversed intervals and the absence of a later supported date before submission.

These checks guide entry. The server still checks the current date, scope and latest version on every write. An unconfirmed request must be reconciled through its original receipt. A proposal alone has no effect on valuation or billing.

### Draft client and owner search

On a new contract or engagement, retain the initial list and let an authorized editor search all active clients or owners in the draft’s organization and legal entity. Require both contract view and manage grants. Match literal text in names and return at most 25 choices ordered by name and ID per page. Only match or display an employee code when the editor has workforce viewing permission and can see that worker. Otherwise use the commercial record ID already available to the editor to distinguish repeated names.

A search, page change or cancellation preserves the draft and its selection. Only an explicit choice replaces the selected ID. Discard stale results when the query, draft or session changes. Recheck all write permissions, dates and references on save. WOS-CTR-001, WOS-ENG-002 and WOS-NFR-PERF-005 apply independently of proposal ownership.

### Choosing a proposal owner

Inspect the selected version before a change. Owner editors with workforce viewing access can search eligible account and role pairs by visible employee name, code or role. Apply the candidate's organization, legal entity, source visibility and management checks, the caller's workforce scope and the existing owner eligibility rule. Only the caller's own eligible account can appear without a visible worker label. Return pages of up to 50 eligible accounts. Filter loaded results locally and indicate when more are available.

Require a deliberate selection and reason. Changing the search or entry method clears the selected pair. Keep direct entry of an existing account ID and role available under the same write checks. Revalidate the source, current owner version, account and role at save time. Ownership identifies a recipient and confers no approval or financial permission.

If the owner changed during editing, prompt the editor to review the latest assignment. If the selected account and role lost eligibility, prompt the editor to choose another pair. Announce the refusal and provide a keyboard-accessible reload action. Discard the old selection and reason. Reload must only read the current assignment and eligible choices. An uncertain write still requires a receipt lookup.

## Calculation paths

- T&M: approved eligible quantity × resolved rate, subject to caps/exclusions/rounding.
- Fixed fee: contract/schedule value with consumed effort/cost and an explicitly selected operational earned-management policy; hours are not automatically invoiceable.
- Milestone: accepted/approved milestone value and billing eligibility.
- Retainer: period capacity/value consumption, rollover/expiry and overage.
- Managed service: configured service units/tickets/shifts with optional time/cost evidence.

### Protect unfinished commercial drafts

Commercial drafting shows the create actions before review panels. The record index reports only the current authorized workspace snapshot and identifies partial lists. In-page shortcuts transfer keyboard focus without changing history, refreshing data, submitting or discarding edits. Invoice destinations require the same grants as the panels they open. A new draft receives focus once. Typing and revisiting other sections must preserve its contents.

In the commercial draft editor, compare entered values with the initial blank or prefilled terms. Include document links and nested schedules. Before replacing, discarding or reloading a changed contract, revision, engagement, purchase order or milestone, show the consequence and focus the safe choice. Cancellation preserves the editor. Confirmation applies only to the reviewed action in the same active scope. A server publication must leave any other open draft available for review.

Review an in-app departure through a link or browser history before abandoning changes. Preserve edits on cancellation and same-page jumps. A confirmation must retire only the current visit, including when the user immediately returns. During a pending or unconfirmed save, explain that leaving cannot cancel a submitted operation. Either dialog choice must recheck session ownership. Access redirects take priority. Keep only one discard review open at a time.

Request the browser’s exit warning for changed drafts, pending submissions and uncertain outcomes. Never persist local terms for recovery or automatically repeat a submission. Access loss clears private data immediately. If a save needs reconciliation, discarding the editor must keep creation disabled until a successful server read.

### Fixed-fee contract schedules

In Commercial Drafting, add installments to a fixed-fee contract or its next version. Enter due dates within the contract term in chronological order. Amounts use contract currency and support four decimal places. A populated schedule must reconcile to the full contract value. An empty schedule represents terms still to be scheduled. Inspect the contract version history to recover earlier due dates and amounts. Contract read and manage permissions govern inspection and revision. Each saved version retains its own schedule in the protected commercial audit history.

Migration 079 adds the installment list to immutable contract versions. Existing versions have an empty schedule. A revision that omits the schedule inherits the earlier version’s installments and must still reconcile to the revised contract value. An explicit empty list clears the schedule on the new version. During an application rollback, retain the column and constraint and suspend contract revisions until the restored API can preserve installment history. Under WOS-COM-007 and WOS-INV-001, migration 080 allows an independent authorized reviewer to approve a due installment against an active fixed-fee engagement with the same adopted terms. Open the version history, inspect the installment register, choose the installment and engagement, and record the reason. The approved-unbilled receipt retains the eligibility date in UTC, contract version, installment position, due date, exact amount, lifecycle and amendment references, and reviewer identity. The financial calendar must allow the approval.

Installment positions identify previously issued charges across versions and engagements. A revised schedule must retain the due date and amount at every issued position before additional positions can be approved. Changes affecting an issued position require reconciliation before further issuance. A matching retry retrieves the original receipt. Withdraw the fixed-fee issuance permission to suspend approvals, retaining events, register membership and audit records. Migration 081 supports fixed-fee reservations in Invoice-ready draft batches under WOS-INV-002 and WOS-INV-003. Select a fixed-fee engagement, eligibility-date period, invoice owner and role. Inspect the draft to find available installments. The server checks the register item, originating event, contract terms, date, amount and tenant scope before reserving each whole item. One active reservation can hold an item. Inspect a retained line for the contract version, due date and original approval reason. Cancelling the draft releases its reservations and preserves the historical line totals.

Both the owner and preparer require fixed-fee access in addition to their invoice permissions. To suspend new reservations, withdraw preparation authority while retaining authorized cancellation access. During rollback preserve the migration, historical lines and occupancy records. Fixed-fee batch approval, export, downstream billing confirmation and earned-management policy adoption remain separate delivery gates.

## Configured exchange rates

Organization Profile lets a settings administrator record a directed rate for the selected legal entity, source currency and date. One unit of source currency converts to the stated number of organization base currency units. WorkOS resolves the organization base currency for that date, retains the source reference and reason, and appends any correction as a new revision. A matching request retry retrieves its original revision.

The settings preview uses the selected revision and exact decimal operands. The user chooses zero to four output decimal places and half-up, half-even or toward-zero rounding. A stale revision, a changed target currency or a missing rate prevents conversion. Each date requires its own configured input. The settings preview is read-only.

The editor must verify the organization, legal entity, source currency, rate date and consecutive revision history returned by inspection. It supplies the inspected base currency as a precondition. The server resolves the effective base from the locked profile and rejects a changed base before appending a revision. Historical pairs remain visible. A rate for a prior base cannot seed a new pair or a conversion preview.

Confirm a save only when its receipt and a scoped inspection agree on the new revision, identifier, directed pair, date, rate, source and reason. After an interrupted save, inspect before offering a retry. A matching entry alone cannot prove who wrote it. Offer an identical retry only while the inspected base and previous revision still match and there is no verified receipt or explicit conflict. Verify the server preview against the selected rate, inputs, precision and rounding before display.

Protect rate, source reference and reason edits alongside profile changes during navigation and profile reload. A local rate discard requires confirmation and preserves separate profile edits. Lock the inspected currency and date while edits or a submission remain unresolved. A stale preview must retain the draft for review and prevent saving until a new inspection. Release browser exit protection on exact reversion, confirmed discard or successful reconciliation. Clear private state on loss of the relevant access. Do not persist unsaved values in the browser.

In the T&M workspace, a preparer can retain an organization-base revision for an inspected native valuation. The source work date identifies the directed rate and organization base currency. The preparer selects precision and rounding for the translated billable value and cost. The calculation subtracts the two rounded amounts to determine organization-base margin. Each immutable revision retains the source valuation and sourced exchange-rate revision, precision, rounding, reason and actor. Current worker scope and financial-period authority govern new revisions. Billing continues to use the original engagement-currency snapshot.

A retained T&M period can also retain an organization-base report. It uses the source period membership and resolves the organization base currency separately for each work date. Entries already in that currency use their native amounts. Other entries require a matching retained conversion. WorkOS shows missing coverage before retention and gives totals only with complete coverage. The report sums rounded entries by currency and calculates margin percentage from each currency’s total billable value and total cost. Each revision records the contributing valuation, dated base profile and applicable conversion and rate versions.

Fixed-fee forecast preparers with current margin access can retain organization-base expected revenue and estimated labor cost at completion for an inspected forecast version. WorkOS matches the directed rate and organization base currency to the forecast’s retained work-through date. The preparer chooses precision and rounding. WorkOS translates and rounds each amount, subtracts the rounded cost from the rounded revenue, and calculates labor-margin percentage to two decimal places when rounded revenue is positive. Both forecast inputs and a matching configured rate are required. Each revision preserves the original forecast, dated rate, reason and actor.

When the native forecast retained approved non-labor costs, the base-currency revision also retains their converted amount, approved-entry count and source fingerprint. Round the approved project cost independently using the same dated rate and configured rounding. Add it to the rounded estimated labor cost, then subtract both from rounded expected revenue. The resulting forecast margin includes approved non-labor costs through the selected date. Future or unapproved expenses are outside that measure. A forecast without retained project-cost evidence continues to report labor margin.

## Operational earned-management revenue

Operational earned-management revenue is a project-control metric, not statutory accounting recognition. T&M may use the approved-eligible-value profile. For fixed-fee, milestone, retainer and managed-service models the calculation is disabled until an authorized effective-dated profile is selected. Supported profiles include fixed-fee time-elapsed, fixed-fee progress/effort, milestone acceptance, retainer service-period/base/overage and managed-service accepted-unit/period-charge.

Each profile defines source evidence, timing, formula inputs, exclusions, currency/FX, rounding, version, approval owner and correction/recalculation behavior. Billing eligibility is a separate decision and cannot be inferred merely because operational earned-management revenue exists.

## Snapshot

Each versioned snapshot records source, quantity/unit, term/rate/cost/FX sources, values, currency, rounding, outputs, calculation version, actor/job and timestamp. Later term changes do not mutate prior finalized versions.

A calculation snapshot is valuation evidence. It never enters an invoice-ready batch directly and does not become billing authority merely because it contains billable value or operational earned-management revenue.

## Source-specific billing eligibility

For T&M billing, flag a pending review that the server marks as no longer current. Show its status and completed decision count, retain the review and owner identifiers in expandable details and withhold decision controls. Explain how an authorized manager can check the source, policy and owner, cancel with a reason and request a fresh review if eligible. Direct other reviewers to a billing manager. Never infer which condition changed. A terminal review keeps its final status without restart guidance.

Lifecycle inspection counts a milestone as accepted when its scoped final milestone-acceptance event exists. A pending, rejected or cancelled request has no such event. Subsequent invoice preparation and settlement do not undo the acceptance. A contract inspection covers its engagements and a project inspection covers its parent engagement's milestones. Reading this count requires current milestone review access. Other lifecycle readers receive an unavailable value.

The server creates a versioned `billing_eligibility_event` only after one authoritative source version satisfies its source-specific evidence rules:

- **T&M:** an approved eligible T&M calculation snapshot and its underlying approved work evidence.
- **Milestone:** an accepted milestone version and any required client/internal approval evidence.
- **Fixed fee:** an approved or contractually due billing-schedule version; effort or earned-management progress alone is insufficient.
- **Retainer:** an approved base-period, rollover, expiry or overage event version under the applicable contract policy.
- **Managed service:** an approved fixed-period charge or accepted service-unit event version.
- **Adjustment:** an approved commercial adjustment, credit, discount, write-off or correction version.

For WOS-INV-004, finance must identify one original charge for each discount or write-off. Use the charge currency. At final approval, the server checks the requested amount against the original amount less all previously approved credits against that charge, including full reversals. Approval consumes that balance immediately, even if the credit has yet to reach the invoice register. Rejection consumes nothing. Issuing or exporting an approved credit must not deduct it a second time.

For example, a charge of 100 with an approved discount of 30 can support a write-off of up to 70. Two reviewers approving adjustments against the same charge concurrently must see the same cap enforced across both decisions. A retry of an accepted decision uses the recorded approval.

Every eligibility event records source type and immutable source version, organization/legal entity, client/contract/engagement, approval or contractual-due/acceptance evidence, eligible date, currency, decimal amount, calculation/policy/rounding evidence where applicable, event version/status, and reversal/supersession lineage.

## Invoice owner discovery

Invoice preparers can search active workers within their authorized directory scope by name or employee code. The server limits results to active accounts with current invoice ownership authority for the selected legal entity and source. It returns eligible roles for explicit selection. Search does not grant access to any item or guarantee a later reservation. Creation rechecks the named account and role. A preparer with an approved account ID and role may still supply them directly without widening directory visibility.

## Approved-unbilled register

The only batchable object is a versioned `approved_unbilled_item`. Exactly one register item is created for one billing-eligibility-event version. The register item retains the complete event lineage and current/historical batch membership state.

A raw work entry, commercial snapshot, milestone, fixed-fee schedule, retainer event, managed-service event or adjustment may be displayed as evidence, but it cannot be selected or submitted directly as an invoice-ready line.

## Invoice readiness

For time and materials, list only loaded register items matching the inspected draft's client, contract, engagement, currency and selected period basis. Distinguish the work date from the eligibility date. Show the amount and keep the full source references available before reservation. The list position is for orientation only. The server validates the selected item and version at reservation.

In a narrow panel, wrap both dates and the full amount within each choice and the selection. Escape dismisses the list without changing the entry. Resizing and choosing the same entry preserve the reason. Changing or clearing the selection resets it. Opening or closing the picker never reserves an item.

For time-based invoice reviews, show each retained work date alongside the original line number and native amount during submission, single and bulk inspection, and decision confirmation. Keep the item version, eligibility event, snapshot and work entry references available for inspection. The work date is independent of the batch period basis. Preserve the server's line order and control total. The confirmation dialog describes the proposed action until the server records a decision.

Finance users query the approved-unbilled register and create batches by client, legal entity, engagement, period and currency. Every invoice-ready line references exactly one approved-unbilled-item version and, through it, exactly one billing-eligibility-event version and source version.

WorkOS v1 does not split one approved-unbilled-item version across multiple invoice-ready lines. A separately billable portion must originate upstream as a distinct authorized/versioned eligibility event and approved-unbilled item with reconciled source and control totals.

### Unique current line occupancy

For each approved-unbilled-item ID/version, PostgreSQL permits at most one current occupying invoice-ready line/membership. A database-unique current-occupancy record is acquired in the same transaction as line/membership creation and points to the current line and batch.

The control rejects:

- A duplicate line inserted twice into the same batch.
- The same item version inserted into another open/active or final batch.
- Concurrent duplicate acquisition under different requests.
- Presentation splitting or partial billing that reuses the same item version.

An identical retry with the same idempotency key and canonical request returns the existing line/membership result. Reusing that key with changed input, using a different key while occupancy exists or racing a concurrent request returns a stable conflict.

A correction draft selected from multiple whole credit items acquires their occupancies in one transaction. If one item is occupied, refuse the request without persisting a new batch, line, occupancy or successful reservation audit for any selected item.

Historical line/membership records are immutable and remain available for audit and reconciliation. They do not replace the current-occupancy control.

### Canonical batch states and occupancy

The canonical states are `Draft`, `Under Review`, `Approved`, `Exported`, `Billed/Confirmed` and `Cancelled`.

- **Open/active occupying:** `Draft`, `Under Review`, `Approved`.
- **Final occupying:** `Exported`, `Billed/Confirmed`.
- **Non-occupying terminal:** `Cancelled`, only for a batch cancelled before any successful export or downstream billing confirmation.

An approved-unbilled item is excluded from the available register while its database current-occupancy record exists. Database uniqueness, transactional locking and idempotency enforce the exclusion under same-batch, cross-batch and concurrent operations.

Minimum transitions are:

```text
Draft → Under Review | Cancelled
Under Review → Draft | Approved | Cancelled
Approved → Exported | Cancelled
Exported → Billed/Confirmed
```

`Cancelled` and `Billed/Confirmed` are terminal. `Exported` cannot transition to `Cancelled`.

### Export acceptance

An initial export or delivery may originate only from an `Approved` batch. A failed provider delivery or CSV-artifact generation leaves the batch `Approved`, retains current occupancy and records the failed operation.

After acquiring the batch lock and checking for an authorized replay, a new CSV export must confirm that the batch is still approved. If a competing export already succeeded, return `409 INVOICE_CSV_SOURCE` without creating another artifact or receipt. A source conflict on export or billing confirmation requires fresh inspection. The operator can retrieve the verified CSV or read the retained attestation without making a new submission.

A new export queue, batch selection or source inspection must retire previous approval evidence, schema choice, confirmation, reason, notification status and locally verified bytes before a fresh response is accepted. A failed read must leave the previous export action unavailable. A new retrieval must remove the prior download until verification succeeds. Pending CSV writes retain the original operation for read-only recovery and prevent a new batch selection.

The single `Approved → Exported` transition occurs only when either:

1. A configured provider accepts the exact immutable versioned payload and matching control totals; or
2. WorkOS atomically creates and records an immutable, versioned CSV artifact, validates matching control totals and makes that exact artifact available for controlled retrieval.

The CSV acceptance record contains export-operation ID, idempotency key, immutable artifact ID/version, checksum, schema version, line count, control totals, generated timestamp, authorized actor and source → event → register → line → batch lineage.

Repeated requests with the same idempotency key return the same accepted artifact or provider-operation result. They must not regenerate content, duplicate downstream delivery or reapply the transition. `Exported` and `Billed/Confirmed` batches may support idempotent retrieval/redownload or downstream-status confirmation of the already accepted artifact, but cannot initiate another delivery or become `Exported` again.

A retained download must match the inspected artifact and batch, final approval, decision, lineage, source schema, currency, line count and any visible provider reservation. Verify the stored payload and checksum independently. Compare control totals where available. A historical batch that can no longer render a current control may still supply its verified, immutable artifact. A mismatch clears the download and any actions requiring verified bytes.

The export workspace shows the selected batch ID, state, period, source status, currency and control total together. An unavailable total must be identified explicitly. Finance can expand **Approval and lineage** by keyboard, compare each line with its register item and eligibility event, and inspect the verified artifact ID, schema and SHA-256 before download. Keep approval and file evidence readable at compact widths.

After an uncertain CSV export, show the original batch and request IDs together. Explain that receipt lookup is read-only and that Finance must reconcile both IDs if the receipt stays unavailable. Keep the write controls locked while the request remains unresolved in this workspace. Support keyboard receipt checks at compact widths. A verified receipt ends the recovery prompt.

After reserving a provider export, verify the returned identifier against a fresh authorized read of the inspected batch. Match the approval, final decision, lineage, client, contract, engagement, source type, period, lines and control totals. Use the server's current destination availability and status. If the response is missing or inconsistent, withhold delivery and CSV acceptance. A deliberate read can recover the reservation currently recorded on that same approved batch. This read establishes batch ownership of the reservation, without attributing it to the interrupted request.

Before delivery or retry, Finance reviews the existing provider reservation, approved total, currency, line count, period, client, engagement and acting scope. Approval, decision, contract, lineage and schema are available in the review. Opening or dismissing it sends nothing. Confirmation targets only that reservation. A changed account, role, session or scope requires a fresh inspection. An unconfirmed result can mean the provider already received the export. The server decides under lock whether it can deliver the reserved bytes or only reconcile the existing receipt, including when the source is no longer current.

A manual billing attestation records the downstream reference and reason for one exported invoice or credit. If the reply is interrupted, Finance reads the original receipt or checks the batch record. Both actions are read-only. Matching requires the same request, actor, role, source type, batch, artifact ID, version, digest, amount, currency, reference and reason. An exported batch with no receipt remains uncertain. A different confirmation must be identified separately. On reinspection, only the original actor in the recorded role can check notification status. The response must match both request and batch, with complete event evidence for a recorded or incomplete delivery.

A pre-export cancellation from `Draft`, `Under Review` or `Approved` requires reason, authority and audit. The atomic cancellation preserves historical line/membership evidence and releases the database current-occupancy record. The item returns to the available register only if its eligibility event is still current, unreversed, unsuperseded, in scope and otherwise valid. Re-batching creates a new line/membership version and reacquires occupancy; it never rewrites or reactivates the cancelled line.

The cancellation dialog shows the inspected state, retained total, affected items, acting account, active role and reason. It distinguishes cancelling a draft, ending a pending review and cancelling an approved batch. Opening or dismissing the dialog never writes. Confirmation submits the inspected line count and cancellation token. The server rechecks authority and state. A changed review requires fresh inspection. Discard unsubmitted input when inspection or scope changes and reconcile uncertain outcomes by reading the original receipt.

After `Exported` or `Billed/Confirmed`, occupancy remains permanent. Corrections use a versioned reversal or superseding eligibility event, corresponding approved-unbilled item and correction batch. The original source/event/register/line/batch/export lineage remains occupied and immutable. Accepted CSV artifacts and provider payload evidence are never overwritten.

Finalization preserves source → event → register → unique current occupancy → line → batch → export control totals and immutable evidence.

WorkOS exports invoice-ready data; it does not issue statutory invoices or post a ledger.

## Authorization and confidentiality

Billing access, cost-rate access, margin access, commercial-term maintenance, eligibility-event creation, batch preparation, cancellation, final approval, initial export, final-artifact retrieval and billing confirmation are distinct permissions. Every query and export is scoped. Sensitive values are excluded from logs and broad DTOs.

## Acceptance and golden vectors

Positive vectors cover:

- Rate precedence/effective dates, currency/rounding and T&M caps.
- Every enabled operational earned-management profile and policy-disabled fail-closed cases.
- T&M, milestone, fixed-fee, retainer, managed-service and adjustment eligibility-event creation.
- One-to-one eligibility-event/register-item creation.
- One approved-unbilled-item version producing exactly one current line/membership.
- Same-key identical retry returning the existing line/membership result.
- Source → event → register → occupancy → line → batch/export control-total reconciliation.
- Valid Draft/Under Review/Approved occupancy and pre-export cancellation/release followed by controlled re-batching through a new line version.
- Idempotent failed-provider retry that remains `Approved` until acceptance.
- Successful CSV acceptance with immutable artifact/version/checksum/schema/line-count/control-total evidence.
- Repeated CSV/provider request with the same idempotency identity returning the same accepted result without duplicate delivery or re-transition.
- `Approved → Exported → Billed/Confirmed` permanent occupancy.
- Idempotent retrieval/redownload or status confirmation from final states without new delivery.
- Versioned reversals/supersessions and valid correction flows after export/confirmation.
- Budget/EAC and finalized batch/export totals.

Negative vectors cover:

- Missing/conflicting rate, expired PO, invalid FX and stale term version.
- Unauthorized cost/margin, eligibility-event, initial-export or final-artifact access.
- Raw source or calculation-snapshot direct-batch bypass.
- Source lacking approval, acceptance or contractual-due evidence.
- Duplicate event/register creation.
- Duplicate item insertion twice into the same batch.
- Duplicate item insertion across two occupying batches.
- Concurrent duplicate current-occupancy acquisition.
- Different-key duplicate request while occupancy exists.
- Idempotency-key reuse with a changed line request.
- Partial-billing or presentation-splitting attempt that reuses one approved-unbilled-item version.
- Initial export request from any state other than `Approved`.
- Duplicate downstream delivery or second `Exported` transition from `Exported` or `Billed/Confirmed`.
- Idempotency-key reuse with different payload/artifact identity.
- CSV artifact missing checksum, schema version, line count, control totals, actor or immutable version.
- Cancellation after Exported or Billed/Confirmed.
- Reversed/superseded/stale register item.
- Locked period, out-of-scope batch, duplicate adjustment, invalid transition and failed control-total reconciliation.

## Recalculation, correction and audit

Controlled recalculation creates a new snapshot version and reason. Credits/write-offs/discounts are approved versioned source records; invoice eligibility then creates their event/register lineage. Occupancy acquisition/release, cancellation, finalization, provider/CSV export acceptance, retrieval, confirmation and correction preserve control totals and evidence.

## Gate C acceptance boundary

The product-owner Gate C review occurs only after PR-010, PR-011 and PR-012 are merged and PR-012 engineering acceptance is independently proven at an exact head. Evidence must prove commercial terms, deterministic calculations, source-specific eligibility, the approved-unbilled register, database-enforced unique current line occupancy, complete batch occupancy/release states, provider and CSV export acceptance, immutable export lineage, correction paths, authorization and reconciliation. PR-011 calculation-engine evidence alone cannot satisfy Gate C, and Gate C cannot substitute for PR-012 engineering acceptance.

## Migration and rollback

Commercial tables are additive and feature gated. Seeded vectors and neutral defaults are synthetic. The invoice-readiness migration creates and validates the database-unique current-occupancy control and detects ambiguous duplicates before enabling line creation. Before export/final occupancy use controlled cancellation/disable where valid; after snapshots, eligibility events, register items, accepted export artifacts, Exported/Billed/Confirmed batches or downstream confirmations exist, use forward corrections and preserve evidence.

## Invoice-batch correction boundary

An approved batch is never returned to review. Before export, protected cancellation releases current occupancy atomically and a replacement/new approval is built only from currently eligible items. Failed export retains approved occupancy and final approval. Exported or billed/confirmed history is immutable; correction is forward-only through reversal/supersession eligibility and a new correction batch and approval. This specialization extends the canonical invoice lifecycle and does not create a competing state machine.

### Retainer contract periods

Each immutable retainer contract version may define up to 120 ordered, non-overlapping service periods within the term. Each period records inclusive dates, positive included hours and a nonnegative base fee in contract currency, each with up to four decimal places. Gaps are allowed. An empty list represents unspecified periods. Operational valuation and billing eligibility require their own approved policy and evidence.

The approved-hours view aggregates positive governed project hours against the contract version retained at submission and the inclusive service period containing the work date. The final approval and approved timesheet must agree. Billable and non-billable hours appear separately within the viewer’s worker scope. These figures represent operational work evidence. Capacity deductions, rollover, earned valuation and billing eligibility require separate policy decisions.

Each contract version can select billable hours or all approved hours for consumption and either expiry or full carry-forward to the next scheduled service period on that version. The final period expires unused capacity. The inclusive end date closes at midnight UTC entering the next day. Gaps preserve carry-forward until the next scheduled period starts. The report recomputes from currently approved evidence and shows balances only for started periods, an explicit policy and entity-wide worker visibility. Capacity in excess of the allowance is reported in hours. Charging it requires separate commercial approval.

A version with a capacity policy may waive overage or select a contract hourly rate effective on the inclusive service-period end date. The latter policy applies only to adopted billing candidates bound to that contract in the contract currency and HOUR unit. A unique highest priority is required. The preview gives the exact unrounded extension of currently approved excess hours, with candidate, adoption, approval and effective dates. An open period can change as work is approved. Later adoptions can change a fresh preview. A retained billing decision must freeze its source and apply an approved monetary rounding rule.

Retainer monetary terms may select half-up, half-even or round-down with zero to four decimal places in contract currency. Round the base fee and excess-hour extension separately and sum the rounded components. A missing rounding policy or unresolved rate leaves the monetary period total unavailable. Only full service periods starting on or after the contract version’s effective date can contribute capacity, carry-forward or a period price. Partial periods require explicit revised coverage. Approved work hours remain visible.

An authorized preparer may inspect current period evidence and retain a statement after its inclusive UTC end date. The statement freezes the applicable terms, capacity and pricing policy, approved entry/submission/decision references, source quantities and rate approval, plus rounded monetary components. Carry-forward statements include contributing prior service periods on that version. Each revision pins its predecessor and reviewed evidence hash. Append-only statement preparation grants no billing eligibility. Independent approval remains required.

Closure preflight includes a zero-base period after its inclusive end date when reconciled approved work exceeds the allowance under an adopted hourly overage policy. Prepare and review the statement after resolving any unavailable rate or rounding policy. If an earlier approval recorded a different excess quantity, reconcile the retained evidence before proceeding. Billing registration still requires an independently approved statement and a positive approved amount.

A separately authorized, entity-wide reviewer can approve or reject the latest prepared statement once, with a reason, while its current source hash matches. The reviewer and preparer must be distinct accounts with different active worker identities in the selected entity. A changed preparer link invalidates its identity witness even if restored. A reviewer who changed worker links after preparation must review a later preparation or leave the decision to another authorized reviewer. Rejected statements and statements with an obsolete preparer identity can be prepared again with a predecessor reference. A pending statement can also be renewed with a different reason to establish a fresh review window. Concurrent preparation and review serialize before the reviewer reads its version. Review decisions are immutable and audited.

A scoped retainer reviewer can retain an organization-base report from an independently approved, closed-period statement. The original inclusive service-period end identifies the rate date. The reviewer chooses precision and rounding for the approved base fee and overage. The report adds the two translated and rounded components. Each revision pins the statement, review, exchange-rate revision, rounding, actor and reason. Native statement amounts continue to determine invoice eligibility and charges.

An authorized billing operator may issue a whole closed-period charge from the latest independently approved statement with current evidence. The operator selects a billable retainer engagement covering the period under the adopted terms. Every contributing work entry must belong to that engagement. A prior charge covering any of the same service dates blocks issuance anywhere on the contract. The eligibility event pins the period price, statement, review, contract version, engagement and lifecycle evidence. The open financial period check applies on the UTC issue date.

Retainer drafts use the eligibility date, buyer scope, engagement, currency and contract from the register. Both preparer and owner need current invoice authority and the retainer registration grant. The server reserves a whole current item, checks the retained statement revision and period price, and keeps one active occupancy across batches. A cancelled draft retains its line history and releases the item for a new draft.

A retainer invoice review pins the effective engagement approval policy, line count, exact currency total and ordered register-to-statement evidence. Each stage requires a distinct active worker independent of requester, preparer and owner. A changed worker link invalidates the pending review even if restored. Withdrawal or rejection returns the batch to Draft with its occupied items and retained decision history.

Approved retainer invoice batches use CSV schema workos.invoice-retainer-csv/1. Each row retains the statement ID, item and event versions, encoded billing evidence including the review ID and rounded components, eligible date, batch period, currency and native amount. WorkOS checks the final approval, identity pins, exact total, byte content and SHA-256 before recording acceptance.

Retainer billing confirmation records a scoped manual attestation against the accepted retainer CSV. The receipt pins the artifact ID, version, checksum, currency, total and downstream reference. The transaction preserves occupancy and records audit and notification evidence. An identical request recovers the receipt. Conflicting reuse is rejected.

Retainer full-line reversal reviews pin the requester, owner, preparer and each named stage to their workforce identities at submission. Reviewers must represent distinct active workers independent of those parties. Each decision rechecks the retained generations, actor authority and source scope. The original artifact, billing receipt and occupied item remain available throughout review.

After final independent reversal approval, a full retainer credit takes its currency and signed amount from the retained original line. The credit references the original billing event, item, line, accepted artifact and confirmation. Its own item reservation and correction batch approval precede credit export. An accepted credit artifact retains the original checksum and original line identifier.

Managed-service contract versions retain up to 50 quantity dimensions. Each has a unique uppercase code, a display label and zero to four decimal places. The empty list represents unconfigured terms. Omitting the dimensions from a revision carries them forward. An explicit empty list clears the new version. Service evidence must refer to the applicable contract version and dimension.

A delivered quantity identifies its engagement, service date, adopted version, configured dimension and source reference. References are unique per engagement and dimension. Retrying an identical capture by the same actor and role returns its receipt. Capture has no approval or invoice effect.

Each managed-service receipt may have one immutable acceptance or rejection with a reason. Both parties require distinct active worker identities in the entity. The recorder link must still match its retained generation, and the reviewer link must predate capture. Historical decisions remain visible.

Managed-service unit terms may include an exact non-negative decimal price in contract currency, with up to 14 integer and four fractional digits. The price is optional for each dimension. Omitting the dimension list on revision carries prices forward. Replacing a dimension without its price clears that price on the new version. Configuring a price alone creates no financial snapshot or billing event.

The accepted-unit operational profile applies by UTC service date. An authorized engagement policy owner explicitly selects accepted units or disabled, a prospective effective date, a reason and zero to four output decimal places. Each snapshot multiplies the immutable accepted quantity by its pinned contract-version price in contract currency, with no FX conversion, and rounds once half up. A missing price, effective policy, current review identity or open financial authority prevents creation. Explicitly priced zero is valid. The snapshot pins its receipt, acceptance, contract version and policy. Later changes cannot recalculate it. Historical corrections require a separately governed correction flow. This non-statutory management measure confers no billing eligibility.

A managed-service dimension opts into accepted-unit billing by specifying a pinned price and billing precision (zero through four decimal places). The eligible charge is accepted quantity times contract unit price, rounded once half up to the billing precision. Only positive representable charges on a billable engagement qualify. The decision checks service-date adopted terms, current evidence identities, explicit issuer authority and the issue-date financial period. The event pins the source, acceptance, terms, price, quantity, rounding and lifecycle references. Each acceptance has at most one immutable event and approved-unbilled item. Operational valuation is an independent workflow.

Managed-service drafts select approved-unbilled items by eligibility date. The preparer and owner need their invoice permissions and managed-service billing access. Reservation verifies the accepted unit, retained terms, current source identities and unique occupancy, then records a whole line with source evidence. An authorized cancellation releases occupancy and preserves line history.

Managed-service batch approval pins the exact reserved lines, eligibility events, source evidence and total. Named reviewers require current billing access, active worker identities and independence from the requester, preparer and owner. An approval decision revalidates the retained identities, source evidence and item reservations under the configured policy.

## Exporting approved service units

Use schema `workos.invoice-service-unit-csv/1` for approved managed-service unit batches. Each line identifies its register item, eligibility event and retained service evidence. The verifier reconciles quantity and unit price to the rounded line amount. The downstream confirmation pins the retained artifact digest, currency and total.

A managed-service full-line reversal retains the original eligibility event, register item, export checksum and any downstream confirmation. The approved credit equals the negative of the original line in its currency. Review and issuance require current participant identities and source scope. The correction batch follows its own approval and delivery workflow.

## Fixed-period managed-service terms

A managed-service contract version may retain up to 120 fixed-period charges in date order. Dates must be inclusive, non-overlapping and within the contract term. Each positive amount uses contract currency with up to four decimal places. Gaps are allowed. Omitting the schedule on revision carries it forward. An explicit empty list clears it for that version. Approval, management valuation and billing eligibility require their own decisions.

## Independent fixed-period charge review

A scoped reviewer may approve or reject one closed period on its contract version when the version was adopted and the contract stayed active throughout the period. A lifecycle transition or amendment inside the period requires reconciliation. Reviewer and version author must be distinct accounts and workers with current entity membership and stable links since version creation. The decision retains the effective lifecycle and amendment references, exact amount, currency and reason. Operational valuation and issuance each require separate controls.

## Approved-period valuation

At most one engagement may value a given approved contract-period review. The engagement must cover the whole period under the reviewed terms in contract currency. PostgreSQL checks the retained author and reviewer worker links and the financial reporting period at the period end date. The approved-period profile effective on that date rounds the retained positive charge half up to its configured precision. The immutable snapshot pins the source amount, rounded amount, review, policy, contract version and engagement adoption evidence. Billing eligibility is independent.

## Fixed-period charge eligibility

An authorized finance operator can issue an independently approved period for a billable engagement with matching client, currency, contract and adopted terms throughout that period. The charge uses the exact contractual amount. The issue date must be open for financial activity. A single transaction retains the eligibility event, original decision and dates, contract and engagement lifecycle evidence, register item, operator reason and audit. A second engagement cannot register the same charge.

## Reserve registered service-period charges

Fixed-period drafts use a dedicated source and eligibility-date range. The preparer and owner require invoice and scoped period billing permissions. Each line must reference a whole, unoccupied approved-unbilled item with current approved-period evidence, matching engagement, contract, currency and eligibility date. Cancellation preserves the line and releases its occupancy.

### Fixed-period invoice batch approval

The invoice approval policy applies to the engagement. Its manager and every configured reviewer must share authority over at least one managed-service charge type. Each review request and decision then checks the specific batch source, active participants, independence, item reservations, retained evidence and total. An approval for a fixed-period charge preserves the dates and contract version from the original period decision.

### Fixed-period CSV and manual confirmation

Schema `workos.invoice-service-period-csv/1` links each exported line to its register item, eligibility event and period review. Encoded evidence includes the original contractual amount and currency, period dates, contract version and engagement. The download verifier reconciles these values with the line and batch totals. Manual downstream confirmation records the external reference and checksum of the accepted artifact.

### Managed-service credit authority

Correction review and credit issuance require current permission for the original charge type. Each named reviewer must remain independent of the requester, preparer and owner through their linked worker identities. A fixed-period full-line credit retains the original event, register item, review, export digest, native amount and downstream confirmation where present. The correction batch goes through independent approval before export.

### Supporting effort on a service receipt

A recorder may report their own effort on the service date, up to 24 hours with four decimal places. Omitted effort stays unknown. The receipt retains the hours with the verified recorder and worker identity. In receipt history, the active recorder with capture permission and scoped service reviewers can read the effort. A retry must match the original effort, including whether it was supplied. Approved timesheet hours, service valuation and billing keep their existing independent evidence sources.

### Worker cost on accepted service effort

The source rule `worker-hourly-priority/1` selects a single highest-priority adopted hourly cost for the recorded worker, the service date and the engagement currency. An accepted receipt with recorded effort and current recorder/reviewer identities is required for a new snapshot. The snapshot retains the candidate, adoption, review, rate, priority, effective dates, currency, hours and their exact product. No rounding is applied to this supporting input. Financial statements and period reports can apply their own governed presentation rules. The financial period must permit a new snapshot. A later adoption or rate tie preserves the original cost.

For WOS-COM-010, a service reviewer with utilization reporting and worker scope may compare an accepted receipt with approved timesheet entries. The comparison requires an exact work reference, worker, service date, engagement, immutable version pin and matching submission evidence. A second unrejected receipt with effort for the same reference in this scope makes the result ambiguous. Missing evidence, unverifiable work and more than 100 candidate entries yield no approved total. The comparison is read-only and has no effect on costs, valuation or invoice eligibility.

### Managed-service engagement controls

The commercial workspace exposes one set of service controls per visible managed-service engagement across all its contract versions. Access to monthly margin, scheduling the operational valuation policy and configuring alert recipients each depends on its own grants and server scope. Fixed-period contracts require no unit dimensions, unit capture or unit review permission to reach these tools. Opening the controls requests no unit history and performs no write.

A shortcut from unit capture or fixed-period valuation opens the selected engagement's controls. Collapsing and reopening that section preserves unsaved fields within the current workspace. The financial report must still mark incomplete evidence as unavailable. The choice of valuation policy has no effect on invoice eligibility.

### Managed-service valuation schedule

A policy owner with contract visibility chooses an operational profile for one managed-service engagement. Accepted units and approved periods require an explicit half-up precision from zero to four decimal places. Disabling valuation requires an explicit selection with no precision. Each change includes a reason, the latest known policy ID and an effective date no earlier than the server UTC date and strictly later than the latest policy.

The policy read returns the engagement, server UTC date, current policy and latest scheduled policy under one consistent database snapshot. An absent policy and an explicit disabled policy both prevent valuation. The editor distinguishes these cases and shows future changes separately. It confirms a change against the returned engagement, new policy ID, effective date, profile, precision and reason, then checks the latest record and owner against that receipt.

After an interrupted change, check the schedule by reading it again. A matching read alone cannot establish who wrote it. If the schedule differs, keep the draft locked until the operator chooses to discard it and read the schedule. A refused write stays refused. An access denial clears the schedule and draft. Policy changes preserve earlier valuations, billing eligibility and invoice decisions.

### Managed-service valuation receipts

An authorized operator inspects an accepted unit or approved fixed period under its own valuation permission. For new valuations, load the policy effective on the service date or period end. For an existing snapshot, return its original policy under the same engagement and legal scope. A missing unit price blocks recording. An explicit zero price remains valid.

The operator submits only the selected policy ID and, for a unit, its accepted review ID. PostgreSQL calculates the amount and enforces the approval, financial period, scope and audit rules. Before displaying the saved value, the client verifies the engagement, contract version, review, policy, currency, date and source amounts against the selected record. It checks the server amount against the policy's exact half-up precision, including zero. The client never submits its own monetary result.

Check a successful receipt against a new inspection. An interrupted response, mismatched record or conflict requires a read before any further write. A denied request clears the displayed amount. A matching record after an interrupted write cannot establish authorship. These actions leave billing eligibility, invoice readiness and registration unchanged.

### Managed-service calendar-month margin (WOS-COM-011)

One engagement, legal entity and calendar month define a reporting period across contract versions. The unit service date and fixed-period charge end date determine the reporting month. An issued full-line credit revises its original delivery month on the next inspection. Registered billable value is distinct from operational earned-management revenue. The latter still requires its own effective policy. Supporting worker costs come from immutable accepted-effort cost records. Approved hours come from the engagement’s approved project timesheets.

A gross margin requires accepted evidence, retained cost for every accepted receipt, no pending receipts, and full reconciliation between recorded effort and approved entries. Report coverage includes unpriced or otherwise unregistered units. With complete coverage, subtract exact retained worker cost from registered billable value. Divide by positive net billable value for the percentage and round half away from zero to two decimal places. With zero or negative net billable value, the percentage is unavailable. With incomplete coverage, show known billable value, retained cost and coverage counts and leave both margin fields empty.

Month retention requires current engagement-wide worker visibility and dedicated financial viewing and recording grants. A preview token binds the submitted command to the inspected sources and amounts. Repeated retention of the same current evidence returns the existing version. Later evidence can produce another immutable version. Each version retains charge and credit IDs, receipt, review and cost IDs, and timesheet entry, submission and decision IDs.

#### Organization-base reporting for retained managed-service months

A scoped finance user may retain a base-currency revision of an exact native month version. The rate date is the UTC date the native version was retained or the last calendar day of the reporting month, whichever is earlier. WorkOS resolves the organization profile and exact directed rate for that date. When the native currency already equals the organization base currency, the conversion uses an identity factor.

The preparer selects precision and rounding. WorkOS rounds the translated signed net billable value and retained worker cost separately. When native coverage supports a gross margin, the translated margin subtracts the rounded cost from the rounded net billable value. The percentage uses the rounded translated amounts and is unavailable when translated billable value is zero or negative. Incomplete native coverage leaves both translated margin fields unavailable.

Each revision retains the native month version, dated base profile, exchange-rate revision where applicable, precision, rounding, actor and reason. Changed rates require a new revision. Reports retain current worker visibility requirements and the native values continue to govern billing and period thresholds.

The managed-service margin portfolio can display base-currency evidence for the latest retained native month of each visible engagement. It uses the latest saved conversion of that exact native version. It counts engagements with no retained month, no conversion, or incomplete margin across the full visible portfolio. Totals are available only when every visible engagement has a complete converted margin. Sum the already-rounded billable and cost amounts separately by retained base currency, then calculate gross margin and its percentage from those totals. Pagination applies to engagement rows and does not change portfolio coverage or totals.

Reviewers can move in either direction through retained margins. Each page request rechecks access. Keep only the page cursors for navigation. Clear the previous results and coverage during a request or after a refusal. When a failed page change removes the focused control, move focus to Retry unless the reviewer has moved elsewhere. Enter retries the requested page with a fresh access check. Changing the month, threshold or currency view clears navigation history. Narrow panels keep native assessments and retained conversion evidence together and provide a keyboard-accessible table view.

### Fixed-fee installment approval identities

At issuance, the schedule author and approver must be separate active accounts linked to distinct active workers in the selected organization and legal entity. The author’s link must be continuous since the contract version was written. Retain the accounts, workers and link generations against the immutable eligibility event. Recheck that evidence on approval retries, invoice item discovery, reservation and reservation retries. Relinking an account away and back invalidates continuity. The register retains the original amount, event and item when verification fails.

Migration 095 classifies existing approvals using observed worker-link history. It can retain an upgrade receipt when the original contract version and event were recorded under link monitoring and both account links are independently verifiable. Other historical items stay readable and unavailable for new reservations.

### Fixed-fee invoice-batch approval

A fixed-fee invoice batch uses the engagement’s effective named-review policy and eligible-date basis. Policy managers, submitters, preparers, owners and named reviewers need authority over fixed-fee installments in the selected legal entity and the permissions for their respective invoice roles. Every reviewer represents an active worker independent from the requester, preparer, owner and other review stages. Submission pins the policy, line count, lineage, currency and total. Approval and rejection revalidate current worker identities and source reservations, including the author and approver of the underlying installments. Rejection preserves occupancy while returning the batch to Draft. Final approval advances the batch to Approved.

### Fixed-fee installment export and confirmation

Only a currently approved batch with occupied, verified installment lines may produce a fixed-fee artifact. The versioned schema `workos.invoice-fixed-fee-csv/2` carries the original contract version and full installment evidence in encoded text columns, the eligibility event and version, register item and version, batch line, eligible date, currency and amount. The exporter checks the pinned approval, reviewer identities, retained lines and total at commit. The download verifier checks the SHA-256 checksum, row order, schema, installment reference, due date, currency and exact amount against the control total.

Creating and retrieving an artifact require their respective export permissions and current fixed-fee source access. A manual downstream confirmation requires the retained artifact ID, version, checksum, currency, total and the external billing reference. Successful export and confirmation keep each installment occupied.

WOS-INV-004/006/007/008. A full reversal of an exported fixed-fee installment retains the original line, eligibility event, occupancy, artifact and any downstream confirmation. Independent named reviewers must hold current fixed-fee issue authority. Credit issuance creates an equal and opposite eligibility event in the original currency. The correction batch requires separate approval, export and downstream confirmation.

WOS-COM-007 approved effort uses the work date and engagement’s governed project bindings. The report checks the latest submission, final approval decision, retained entry fields and contract references. Unverified approved entries are counted separately and contribute no hours. Employee and utilization-report access apply in the selected legal entity. The report reads work evidence independently of installment issuance and earned-management policy.

Fixed-fee cost uses both billable and non-billable approved hours. Resolve adopted hourly cost candidates for the worker, engagement currency, and work date. Require a unique highest-priority candidate. Multiply hours by the hourly rate in PostgreSQL numeric arithmetic and retain the exact product without intermediate monetary rounding. Migration 099 pins the work entry, submission, final decision, contract version, candidate, adoption, effective dates, rate, priority, amount, actor and operation. Subsequent adoptions affect only uncosted entries. A month with missing or unresolved work displays a partial subtotal.

WOS-COM-007 / WOS-RPT-004. Fixed-fee allocation exposure uses the engagement’s activated contract allocation or its latest effective engagement amendment at the selected date. Sum retained labor costs by work date from inception through that date, using evidence available at report time. Report the contract version, engagement amendment, approved entry count, retained cost count and exact allocation less retained cost. Incomplete coverage suppresses a favorable assessment. An already exceeded allocation remains visible. This labor-cost comparison excludes expenses, future work, earned-management valuation and invoice state.

The labor-cost budget is optional for fixed-fee engagement amendments. Amounts use engagement currency and up to four decimal places. Omitting the field carries forward the last effective amount. Zero is an explicit budget. The amendment retains the before/after terms, effective date, actor, approval reference and reason. An unset budget has no monetary variance. The risk report compares the effective budget with retained labor cost using the same coverage and work-date rules as the engagement allocation.

Fixed-fee engagement amendments may retain a decimal hours budget with their approval reference and effective date. Omitting hours on a subsequent amendment preserves the effective value. Zero is explicit. The effort variance deducts verified approved work through the report date regardless of worker cost adoption. Missing approval evidence suppresses a favorable status, while verified hours alone can establish an overrun.

Fixed-fee hours and labor-cost forecasts are versioned independently for each engagement and work-through date. A scoped operator records assumptions for remaining work. For each measure the server adds the proposed remaining quantity to verified actuals only when evidence coverage is complete. Native decimal arithmetic preserves exact hours and costs without intermediate rounding. Each version records the currency, effective terms, budgets, actuals, assumptions, source fingerprint, actor, operation and estimates. Financial billing and earned-management decisions remain independent.

New forecast versions retain each observed work entry with its submission, decision and verification state, along with the retained labor-cost receipts used in the forecast. A change in an observed approval identity invalidates the inspected save token. The save and audit receipt commit together, with the audit recording a fingerprint of the retained references. Historical versions keep their original reports and evidence tokens.

A finance operator with forecast recording authority may enter expected total engagement revenue at completion in engagement currency. A blank value means unspecified. The operator supplies the assumption and rationale for each version. Recording it has no earned-management or invoice effect.

For each retained fixed-fee forecast, calculate the forecast margin after labor cost from that version’s expected total revenue less estimated labor cost at completion. Show the exact signed currency amount and, for positive revenue, the amount divided by forecast revenue as a percentage rounded half away from zero to two places. Missing revenue or incomplete cost evidence leaves both measures unavailable. The measure excludes other costs and has no billing or earned-management effect.

For each fixed-fee forecast version, calculate separate hours and labor-cost variances as retained estimate at completion minus the budget retained with that version. Use exact signed decimals in hours or engagement currency. Positive values indicate overruns and negative values indicate headroom. A missing input suppresses its own comparison.

### Fixed-fee elapsed-time revenue basis (WOS-COM-011)

The product owner selected the engagement’s approved monetary allocation and approved service dates as the basis for the elapsed-time profile. Each engagement in a multi-engagement contract uses its own allocation and dates. Both must be explicit and belong to the same effective approved engagement terms. Missing allocation, missing dates or an unavailable approval reference makes the valuation unavailable.

A buyer must still authorize and select the effective-dated policy before WorkOS can retain any earned-management valuation. Each retained version must identify the applicable engagement terms, allocation, service dates, currency, rounding policy and policy approval. Changing the engagement terms must preserve earlier versions. Work capture, billing eligibility and invoice readiness retain their independent approval paths.

The elapsed-service-days profile uses inclusive UTC calendar dates. The approved amendment selects half-up rounding and zero to four decimal places. For service day d of D, subtract the rounded cumulative allocation through day d−1 from the rounded cumulative allocation through day d. This assigns rounding residuals deterministically. Only the policy effective on the selected day contributes. Dates before adoption, dates outside the approved term, future days and days on hold are ineligible. Calendar days through the current UTC date may be inspected. The report uses the engagement currency without FX. Changing terms requires another approved amendment and a reviewed policy choice. Corrections append a daily version when the governing evidence changes. Retained history remains available to authorized finance users. The daily amount has no effect on billing, forecasts or statutory accounting.

The elapsed-time period report accepts up to 366 inclusive UTC dates ending on or before today. For each day it compares the latest retained version with the full current approved source report. A changed approval with the same amount still requires reconciliation. Days without a policy or retained record are outside policy. Missing or stale evidence withholds the period total. When all applicable days match, sum their latest retained amounts exactly once in engagement currency. The report is read-only and uses the daily finance scope.

For a selected fixed-fee forecast version, the revenue comparison uses all applicable elapsed service days from policy inception through the forecast date. Count eligible days across effective engagement terms, inclusive service dates, and engagement and parent lifecycle changes. Compare the latest retained version of each service day with its current approved source. Require at least one applicable day and complete reconciliation. Subtract earned revenue from the selected expected total in engagement currency with exact signed decimal arithmetic. An unspecified forecast leaves only the remaining amount unavailable. This live comparison is independent of the immutable forecast report and invoice eligibility.

Fixed-fee margin reads require the opt-in commercial.fixed_fee_margin.view permission in addition to scoped financial access. The actual labor margin subtracts verified labor cost through the selected date from reconciled elapsed-time revenue. Require complete work and cost evidence. For remaining margin, require a forecast version matching the current evidence fingerprint and subtract its remaining cost from remaining revenue. Preserve a signed amount even when remaining revenue is negative. Calculate a percentage only on positive revenue, rounding half away from zero to two decimals. Historical forecast margin remains available from the immutable forecast version.

### Fixed-fee earned-management value from delivery effort

The product owner approved cumulative verified delivery hours divided by the approved engagement effort budget as the progress measure. Include both billable and non-billable delivery hours. Cap progress at 100% before multiplying by the approved engagement allocation. Require a positive effort budget, effective approved terms and explicit policy adoption. Unresolved approval evidence withholds valuation. Calculate in engagement currency with the selected precision. Preserve the source hours, budget, allocation and approval references with each retained version. A progress value is cumulative. Never sum it with earlier cumulative values or elapsed-day earnings for the same work.

An amendment selects one active fixed-fee valuation profile and half-up precision from zero to four decimals. The precision must represent the allocation exactly. WorkOS counts verified engagement delivery entries dated from the approved service start through the selected date, including earlier verified effort within the engagement term when a policy is adopted midterm. The valuation date must fall in the approved service term on or after policy adoption, and both engagement and parent contract must be active. Round once after applying the capped ratio in the engagement currency. Each snapshot pins its amendment, lifecycle approvals, entry IDs, worker IDs, work dates, hours, submission IDs and decision IDs. Source changes create a new version. Billing authority remains independent.

Under an effective effort profile, forecast revenue and labor margin use only the latest cumulative progress version for the selected date. Require its source fingerprint, currency and amount to match the currently verified approved work. A missing, held, stale or unresolved source leaves earned value unavailable. Use the single cumulative amount without adding elapsed-day earnings or earlier progress versions. Following a switch away from an effort profile, withhold the cross-profile forecast comparison pending an approved transition reconciliation.

### Effort-to-elapsed policy decision

Carry forward the verified cumulative effort value at the end of the day before the switch. Spread only the residual approved engagement allocation over the remaining inclusive service dates. Use the approved elapsed precision and round cumulative amounts half up. For example, a closing value of 60 against an allocation of 70 over 30 remaining days yields a first-day cumulative value of 60.33 and a final value of 70. A changed closing fingerprint, unresolved work, or incompatible allocation withholds the proposal. Finance approval pins the engagement amendment and closing snapshot with a reason and audit event. Use the resulting schedule for forecast earned value only while those sources still match. A new closing version requires new approval. A later amendment or service interruption withholds the comparison. Whole-allocation daily elapsed entries cease at the switch.

### Financial period authority for fixed-fee management values

Apply the entity reporting calendar to the daily service date or cumulative work-through date. A residual transition affects its switch date through the end of its service term. Require continuous permitted weekly coverage from the switch through the review day, or for the switch day when scheduled. Honor any existing financial or final lock on the remaining schedule. Future weeks may be configured later. Retained history and identical replays remain available after a lock.

### Signed fixed-fee period movement

The selected entity reporting period defines both boundaries. Compare the cumulative management value through the preceding calendar day with the cumulative value through period end. Opening zero is permitted before engagement service began. Require verified retained evidence on each other boundary. Retain the currency, opening and closing sources, period revision, movement, signer, timestamp and reason. A financially locked or closed period ending on or before the current UTC day can be signed with explicit finance authority. A second signature requires an audited reopening and a later locked revision. A decline in verified cumulative value may be signed only with an explicit finance explanation of the reduction. Preserve that explanation and the signed negative movement alongside the original statement history.

### Standing managed-service margin thresholds

WOS-RPT-004 and WOS-INT-002. A governed managed-service engagement amendment may adopt an exact signed threshold percentage with up to two fractional digits. The approval reference, effective date and threshold are retained with the terms. An omitted threshold carries forward the prior approved value. An explicit disabled value ends it from the new effective date. The one-off reporting comparator remains available. For a mandatory alert, evaluate the retained monthly margin against the approved threshold in force on the last calendar day of that reporting month. Wait until the month has ended in UTC. An amendment effective on the last day applies to that month. A later amendment applies prospectively. A disabled or absent threshold and an unavailable margin percentage cannot establish a breach. Use the retained margin percentage and a strict below-threshold comparison. Delivery must retain evidence of the financial version and applicable approved terms.

### Fixed-fee expense budgets

WOS-COM-007. The engagement amendment may specify a nonnegative expense budget in engagement currency to four decimal places. Retain it in versioned terms, preview evidence and amendment history. Omitting the value carries forward the approved amount. Before its first adoption the budget is unset. Show the applicable value on the scoped, dated allocation report. Actual expenses require independent evidence before inclusion in costs or margin.

### Project expense allocation within a fixed-fee engagement

WOS-COM-007. Project expense budgets draw on the expense budget in the parent’s adopted terms. Apply the existing exact-decimal sibling reservation rule across current and pending amendments. A parent reduction must still cover its remaining project expense allocations. Report current in-term project allocations by work date. Open and held projects retain their allocation through their approved term.

### Commercial alert delivery history

WOS-INT-002 covers the in-app delivery record separately from email or collaboration provider evidence. For each authorized source, display at most 20 distinct alerts with the latest five retained attempts per alert, newest attempt first. A pending alert has no attempts and a next attempt time. A failed alert has a failure reason and a next attempt time. A delivered alert has a delivery time and neither a failure nor a next attempt. The newest recorded attempt must agree with the summary. Earlier attempts must be consecutive failures. Older fixed-fee sends may predate attempt retention and must identify any unavailable detail in the displayed window.

A failed read or inconsistent history clears the prior result. Report a failed evaluation separately from the last recorded alerts. A missing fixed-fee scan means that evaluation is unconfirmed. A managed-service alert refers to a retained margin version and has no budget scan. Reading history never requests another delivery.

### Verify invoice notification settings

WOS-INT-002, WOS-IAM-005 and WOS-NFR-REL-004/005. Verify the requested route transport, activation, version and actor on both save and receipt lookup. The internal outbox is the default when no transport is specified. HTTPS uses the deployment receiver. Only an active saved route may populate the policy route field automatically.

The engagement's returned policies must form a sequence from version one, with distinct IDs, matching previous versions, consistent engagement references and one template per event. Hide the previous history and editing controls until a reload succeeds. Preserve unsaved entries for that same engagement. Discard them when changing engagement or after a verified save. An unconfirmed write keeps its original request. Read the receipt without submitting again.

### Verify invoice notice recovery

A verified export or generation failure and a billing attestation retain their own receipts. An authorized original actor in the same role and scope may ask for channel failure history on that receipt. The status read must match the request, batch and event type. A retained failure records an earlier attempt to queue a notification. Current recovery eligibility, external delivery and the financial result are separate facts. A missing or mismatched response clears prior notification evidence. It must never initiate another export, confirmation or delivery.

WOS-INT-002, WOS-IAM-005 and WOS-NFR-REL-004/005. Invoice and credit recovery must identify the selected batch and the requested starting point in every response. Show at most 20 targets per page in ascending ID order. A continuation requires a full page and the final target ID. Retire the entire selection and reason if the next page cannot be verified. The operator reviews the original policy, target and reason. The browser supplies that policy ID as a condition on recovery. The server resolves the original policy from retained evidence and rejects a mismatch before recording an attempt. A receipt confirms an attempt only.

### Verify risk notice policy changes

For fixed-fee budget, managed-service margin, retainer and purchase-order alerts, the editor confirms a save only when the response identifies the selected source and the next version with both submitted account and role pairs, effective date, locale, title and body. The server retains the actor and reason on the scoped revision. A read of current settings cannot establish who submitted it.

If a save is uncertain or conflicts with another revision, keep the submitted fields read-only while checking the latest policy in the same scope. A failed check permits another read. If the settings differ, require an explicit choice to discard the draft before editing the current revision. Access denial clears the fields. A matching read after a conflict preserves the refusal. No check resends a change or schedules a delivery.

### Fixed-fee effort and labor-cost warnings

An authorized fixed-fee engagement amendment may set a common warning percentage (1–100 inclusive) for its approved effort and labor-cost budgets. Each metric is evaluated separately. Positive verified usage reaches the warning when usage × 100 is at least budget × percentage, using exact decimals. Any positive usage reaches a zero budget. An absent budget is identified separately. Incomplete evidence below threshold suppresses a favorable result. Omission carries forward the effective setting and explicit disablement applies from the replacement amendment date.

A fixed-fee risk notice policy versions the engagement-specific commercial manager and finance/billing owner accounts and held roles, locale, title and body. The server resolves the engagement owner from its worker record. Each revision takes effect on its approved date and retains the prior assignment, actor and reason. WOS-INT-002 requires mandatory in-app delivery when a verified threshold is reached.

### Released purchase-order risk register

WOS-CTR-002 and WOS-COM-013 require dated order visibility and exact consumption warnings. The register uses the same scoped release authority and database balance calculation as individual order inspection. Expiry is evaluated on the UTC business date. The order remains in force on its inclusive end date. Availability and threshold warnings are independent of expiry. The caller selects the expiry horizon and can page through every matching order. Inspection is read-only.

The register shows the loaded count, server UTC date and whether more results are available. Pages must advance in server order within the same view, horizon and UTC date. Each alert assignment finding needs evidence of missing assignments or unavailable owners. A failed or inconsistent continuation clears the accumulated results. The reviewer can retry from the first page with the same filters. An access denial requires reloading the workspace. Each page is a live read. A review spanning multiple pages does not freeze balances.

### Purchase-order alert assignments

A commercial reviewer can assign engagements from the same contract to a released purchase order before its first use. Finance can filter the purchase-order risk register for orders missing assignments or a current owner with inbox access. Assignment revisions retain the reviewer and reason. New commitments retain their before and after balances for threshold and exhaustion review. Older commitments have no reconstructed balance evidence.

WOS-CTR-002, WOS-COM-013 and WOS-INT-002 remain in progress. The in-app worker finds expired released orders, including unused orders, and verified commitment threshold and exhaustion events. A buyer assigns the dedicated purchase-order notice configuration permission, selects a commercial manager and finance/billing owner, and supplies the effective date and template. Delivery requires all assigned engagement owners and both named recipients to qualify. Overlapping recipients receive one notice. Finance can inspect delivery failures, attempts and recovery. When upgrading, an already at-risk order with older commitments receives a dated opening-balance observation for risks without a verified crossing.

### Retainer risk inspection

The entity-scoped register inspects up to ten activated or explicitly adopted contract versions per page, including historical versions. Each finding identifies its own contract version and period. Versions are evaluated independently and have no combined balance. Overconsumption requires positive approved hours above available capacity. Expiry requires positive unused hours after the inclusive end date, after applying the version’s rollover terms. Future work dates are excluded. A missing policy produces a configuration finding. A hold or incompatible change during a covered period requires finance review and suppresses the quantity, including dependent rollover balances. No pricing or billing decision follows from this inspection.

The assignment view checks saved versions, including unused versions. It reports missing assignments and unavailable owners only. Each view distinguishes an empty scan from a completed page with no findings and identifies additional pages even when a page has no findings. Moving between pages requests a fresh scoped read using the server cursor. Pages are live observations. A change of UTC date requires restarting the review. A failed or inconsistent response clears the results. A denied request requires reloading the workspace.

### Retainer risk recipients

The buyer requires explicit engagement assignments per contract version, including unused versions. The owner of a sibling engagement gains no access through the contract alone. Current owners are resolved at delivery and receipt access. A same-contract retainer engagement can be assigned before it adopts new terms. Assignment to one version does not confer access to another. Finance sees missing assignments and unavailable owners. Mandatory recipients also include the named scoped commercial manager and finance/billing owner. One person filling multiple roles receives one receipt.

An approved fixed-fee installment can reserve a released purchase order in the invoice export workspace. Coverage uses the eligibility date, pinned contract version, currency and full installment amount. The database locks the order and checks its available balance before recording the commitment.


### Approved fixed-fee project costs

WOS-COM-007, WOS-COM-011 and WOS-COM-015. Finance uses independently approved project cost entries recorded in WorkOS as actual non-labor cost. Prepare an incurred amount in project currency with its source reference. A separate authorized finance worker approves or rejects it with a reason. Only approved amounts enter gross margin through the selected day. Labor margin remains visible separately. Margin-authorized forecast versions retain the approved cost basis and resulting gross margin. Assign the project cost preparation and decision permissions to the appropriate buyer roles. Existing financial period locks apply. To suspend entry, revoke the two grants and retain previously approved records and forecasts.

### Milestone acceptance earned-management (WOS-COM-011)

A prospective policy revision applies to one scoped engagement on its effective UTC date. A commercial manager must choose contract currency or organization base currency, the required evidence type, precision, rounding and the assigned reviewer and role. A disabled or absent policy prevents valuation. The source is one retained milestone and the matching active engagement and contract version. Internal or client-attested acceptance evidence must carry a reference and a submission reason. The assigned active worker must be independent of the preparer.

Approval qualifies the retained milestone amount once. WorkOS uses the approval's UTC date for recognition, checks the reporting period and rounds the full amount under the effective policy. Base-currency output uses the exact configured rate for that date, or identity conversion when the milestone currency equals base currency. The approval retains the policy, source amount, date, rounded amount and rate evidence. Zero-valued milestones can be accepted, including those under non-billable engagements. Rejected, pending, duplicated and out-of-scope evidence contributes no value. The engagement displays retained totals by output currency. Billing eligibility, invoice readiness and statutory recognition require their own processes.

Reject incorrect pending evidence and submit a replacement. After approval, a preparer can request a reversal or replacement of the current receipt and provide a reason and evidence reference. The assigned reviewer independently confirms the correction using an enabled policy and financial period coverage on the UTC decision date. Each approved correction links to its predecessor. The original receipt retains its approval date, amount and exchange-rate evidence. One approved successor can replace each receipt.

A reversal removes that milestone from current earned totals. It uses the target receipt's retained source and currency, so it can reverse previously approved delivery after a lifecycle close or hold. A replacement revalidates current milestone terms and applies the effective policy and exact rate on the correction date. A replacement can restore a reversed milestone. Current engagement totals use only the current approved receipt for each milestone. Review history exposes the prior amount and decision date. Earlier approvals, financial evidence and billing lineage stay available for historical inspection.


### Approved milestone billing under amended terms

Resolve milestone billing terms on the milestone due date. The approved contract and engagement terms must identify the same version, cover the due date and use the milestone's native currency. The contract and engagement must also be active when the review is requested and decided. The requester confirms the displayed amendment references. A change to the applicable terms invalidates a pending review and requires a new request.

The final decision retains the contract version, any applicable contract and engagement amendments, original milestone amount and acceptance evidence. Amended sources use evidence version 2 in the same billing event, approved-unbilled register, invoice line and CSV evidence envelope. Invoice-period selection still uses the eligibility date. Existing version 1 evidence retains its original shape and bytes. The retained amendments identify the approved basis after later amendments are published.
