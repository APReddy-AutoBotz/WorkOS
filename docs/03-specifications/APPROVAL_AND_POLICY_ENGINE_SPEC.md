# Approval and Policy Engine Specification

**Governing requirements:** WOS-CORE-003, WOS-CORE-005; WOS-ORG-009; WOS-IAM-003, WOS-IAM-005, WOS-IAM-010; WOS-APR-001 through WOS-APR-008; WOS-INT-002.

## Select workers for staged review

An administrator can search the loaded directory by worker name or code and show selected workers only. Searching, paging and changing the view must preserve every draft selection, including workers outside the current page. Count all selections toward the existing limit of 200. Show any workers that still need loading or cannot be displayed in the current scope without exposing hidden identifiers. Removing an unavailable selection requires explicit action. Keep the existing confirmation for a version covering no workers.

Explain the project and direct-report requirements of the selected reviewers before adoption. Showing a held role does not establish eligibility for a particular week. The server checks scope and permissions at submission and decision time.

## Check an unconfirmed work decision

If the reviewer loses a decision response, focus the history check and hide the previous decision controls. This check reads the same approval under current permissions. Confirm only a retained transition matching the attempted request, actor, role, source, stage sequence, decision and reason in the same owner scope. A different request may have completed the stage. Never resubmit automatically.

After an unavailable read, the reviewer can try the check again. Opening a different record, leaving the workspace or changing scope clears the in-memory check. Current server evidence determines whether another decision is available.

## Review retained work

Individual and batch reviewers must see each submitted date, work context, exact hours, source billability, notes and available references together in the original order. Keep each date on one line. On narrow panels stack the fields within each entry and retain their accessible column headings. Changing the available width must preserve the current submission, decision and evidence links.

## Outcome

A reusable engine routes work, leave, assignment, budget, commercial and invoice-ready decisions through scoped, auditable and configurable stages and emits one canonical notification-event family for approval work across all domains.

## Policy model

A policy defines entity type, organization/legal entity, optional engagement/project/worker criteria, value threshold, stage sequence, approver role/relationship, SLA, reminder/escalation and effective dates.

An approval instance records source entity/version, requester, current stage, status, due date and immutable decision history.

## Rejection in the approval inbox and team leave calendar

The direct decision flows show the selected record, employee and available request details before rejection. A reviewer must enter a nonblank reason. Cancel and Escape dismiss the form before submission. An account, role or scope change invalidates the open review. The request uses the captured session and organization scope. The client only displays success after receiving the selected ID, rejected state and matching reason. Review the source after an uncertain result. Configured stages retain their existing decision flow.

## Leave access in the Approvals Inbox

An authorized inbox reader can see a scoped approval record without permission to read the underlying leave request. When Leave is enabled, only an active role with `leave.self_service` may request and display the supporting dates or open the configured leave queue. The queue retains its additional eligibility checks. Pending direct leave decisions independently require `leave.approve`. A known configured stage never offers direct decision buttons. With Leave disabled the inbox skips both the details and the leave controls. The API verifies the current actor, scope and workflow on every decision.

## Timesheet queue paging

The browser reads one page through `POST /api/v1/timesheets/approval-desk?status=Submitted`. Optional `week` is an exact ISO week-ending date. The JSON body carries literal worker and project or client searches plus a nullable cursor. The server applies the current permissions, legal entity, reviewer relationship and filters before selecting up to 100 headers. Sort by week ending and update time descending, then ID ascending. Only selected rows receive detailed work evidence. The existing GET reader remains available for compatibility and decision reconciliation.

Load more appends one page. A changed header selection, missing cursor row or access failure closes the queue until a fresh read. The revision covers ordered visible headers and their displayed names. It cannot authorize a decision or guarantee individual entries remain unchanged. Each decision still checks its reviewed version and authority. Bulk preview and CSV inspection use only the ordered records shown. Changing a filter starts a new selection. The server independently verifies the inspected export against its source.

### Interrupted bulk review

An acknowledged timesheet decision must match the selected ID, scope and requested status, including the supplied reason for a rejection. An interrupted bulk refresh closes the stale queue to further decisions and exports. The reviewer may check the original IDs in groups of up to 25 through the existing scoped GET reader. A failed check can be repeated without replaying a decision. Omitted rows disclose no retained worker label or date. The panel distinguishes the original acknowledgement from the currently observed state. Reloading or changing scope ends the review.

## Shared commercial approval records

The Approvals workspace can retrieve one page of shared records for an exact engagement or project budget, purchase order, contract, or T&M engagement. The record links the retained proposal and policy to its source. It includes the canonical state, stage and deadline, the ordered actor and decision history, and an application or retirement reference when applicable. Applied reviews report Approved with their application reference. Withdrawn and superseded reviews report Cancelled with a separate retirement receipt and retained earlier decisions.

The commercial records endpoints run the same source, legal entity and participant checks as the existing source review list and apply those checks before pagination. They project retained draft and stage rows, including proposals from earlier revisions. Purchase-order release, budget application, contract publication and T&M valuation policy publication keep their existing controlled workflows.

## States

```mermaid
stateDiagram-v2
    [*] --> Pending
    Pending --> Approved: final stage approved
    Pending --> Rejected: reject
    Pending --> Cancelled: source cancelled
    Pending --> Pending: advance stage
    Approved --> Reopened: protected reopen for eligible non-invoice source only
    Reopened --> Pending: resubmit
```

Only the current pending stage can be decided. Bulk operations independently validate every item and fail safely with per-item outcomes.

Generic `Approved → Reopened` is available only when the governing source-type state machine defines a valid atomic transition back to a correctable state. **Invoice-ready batches are excluded:** once an invoice batch reaches `Approved`, its approval instance is final for that batch version and cannot be generically reopened. A stale, concurrent or replayed reopen attempt for an `Approved`, `Exported`, `Billed/Confirmed` or `Cancelled` invoice batch returns a stable conflict without changing approval, batch, occupancy or export state.

### Inspect approved-work correction evidence

An authorized approval administrator can inspect the current approved submission in its selected legal entity. The inspection checks each work date and the week ending against effective reporting periods. Missing weekly coverage or overlapping periods of the same frequency are reported as unverified. Any applicable non-open period closes the correction window.

The inspection identifies exact submission references in retained T&M valuations, fixed-fee work costs, progress values and completion forecasts, retainer statements, and managed-service monthly margins. Fixed-fee forecasts saved before migration 226 are shown as potentially related aggregates when their scope and dates overlap the work. A newer forecast can also indicate an overlap when it observed the same entry as unresolved under a missing or different submission reference. The inspection follows exact T&M valuation membership into retained period snapshots and exact fixed-fee progress references into approved valuation transitions and signed period statements. T&M and retainer sources also follow retained billing reviews, original eligibility and correction events, register items, invoice lines, active reservations, reviews, CSV exports and billing confirmations. Releasing a draft reservation preserves the invoice line history. The response includes evidence categories and the existing source reference, with financial values available in the relevant scoped workspaces. An empty reference list still requires downstream reconciliation and an adopted source-specific reopen policy.

### Reopen an eligible approved timesheet

A scoped administrator with permission-management authority can adopt or disable the legal entity policy. A scoped Admin independent of the requester and worker, with the explicit approved-timesheet reopen permission inspects the current approved source, enters a reason and acts on that inspection. The first policy covers verified internal work and governed T&M work with exact retained terms. Every applicable period must be open. Historical ambiguities, unresolved material and retained commercial dependencies block correction.

The `Reopened` receipt records the original approval, current policy, request, actor, reason and audit operation. The timesheet returns to an editable Draft. Its original submission, decision and approval-stage history remain available. The worker resubmits through ordinary capture and starts a fresh approval instance. Replaying the same command returns the existing receipt.

## Delegation

Before a new delegation or revocation is sent, the approver reviews the original approver, delegate account, held role, source types, complete set of target IDs, UTC interval and reason. Revocation also identifies the original grant. Cancel and Escape send no request. Changing account, role or scope invalidates the review. Confirmation sends the reviewed selection through the existing server checks. An uncertain write still requires receipt reconciliation.

Delegations are time-bound, role/entity scoped and cannot exceed the delegator's current permission or data scope. Revocation and leaver changes invalidate future use. Under WOS-APR-004 a new grant applies only to approval instances created after the grant. A pending instance stays outside that grant across stage changes. Changing the delegate, role, effective dates or active status starts a new grant boundary. Editing the reason preserves the boundary.

Invoice delegations identify selected batch IDs and one shared held role. Both accounts need authority over the full batch. A new review retains each eligible grant and the delegate's worker-link generation. A delegate cannot share a worker identity with the requester, owner, preparer or a named reviewer. Stage notices include the eligible delegate. Each decision rechecks the grant window and revocation, both actors and every line. The stage decision retains the actual actor and delegation binding. An employee-link change after a delegated decision invalidates the same identity check used by the protected review.

Billing-rate and confidential-cost delegation grants each select exact candidate versions and one shared held role. Both accounts must retain candidate decision authority and the corresponding source access. Cost candidate access includes the affected worker's scope. The delegate must use an independent active worker identity and cannot share it with a named reviewer, requester, candidate author, policy author, owner or affected worker. New reviews retain the binding and the delegate's worker-link generation. Stage actions, reminders and overdue notices include an eligible delegate. Escalation keeps its own authority and recipient reason. The decision identifies the actual reviewer and binding in the protected candidate history. General audit and delegated notices omit financial values, and general delegation audit omits candidate IDs and free-text reasons.

Budget, purchase-order release, contract-term and T&M valuation review delegations select exact review policy IDs and one shared held role. The delegating account must be a named reviewer on every policy. Both accounts must hold the review authority for each source in the selected legal entity. A review saved during the grant window records its stage binding and both worker-link generations. The delegate must have an independent active worker identity. A review created earlier or pinned to another policy stays outside the grant. A delegated decision retains the actual actor and binding. Revocation, expiry or loss of authority closes delegated review access and leaves protected decision evidence available to authorized source reviewers. The original named approver remains eligible under the ordinary stage rules.

A billing-rate or confidential-cost review reports when the named reviewer on its current stage loses scoped decision authority. The review and earlier decisions remain visible through the existing candidate permissions. A scoped candidate manager can cancel the inspected pending review, recover the original cancellation receipt, and submit a fresh review under the effective policy. Earlier stage decisions and notices remain attached to the cancelled review. The fresh review starts at stage one and the server validates every named reviewer before it issues new stage notices.

## Period policy

Periods progress through Open, Submission Closed, Approval Closed and Financially Locked. Protected reopen requires reason, authority and audit; it does not erase prior decisions or snapshots and remains subject to the source-type state machine.

## Canonical approval notification events

For a work approval, show the recorded event, subject, message, UTC time and acknowledgement state together. A request or reminder describes the event when it was sent. Only a current source inspection can establish who may act now. When a subject contains the full timesheet reference, retain the original subject in **Notice details** alongside the event key, recipient reasons, delivery decision, timestamps and identifiers. **Mark as read** acknowledges the notice without deciding the work. A failed reload clears the previous list and cannot stand in for a verified empty inbox.

The approval engine, not individual domain modules, emits the shared versioned `approval.*` events defined by WOS-INT-002 for work, leave, assignment, commercial and invoice-batch approvals:

| Event/template key | Trigger | Default relationship recipients | Policy class |
|---|---|---|---|
| `approval.action_required` | A valid generic approval stage becomes pending | Current-stage approver or approvers | `ACTION_REQUIRED` |
| `approval.rejected_or_correction_required` | Rejection or correction-required decision | Requester; affected worker where applicable; commercial change owner for commercial sources; invoice-batch owner and finance preparer where applicable. Resolve from authoritative scoped relationships, deduplicate identities and retain all applicable recipient reasons or deterministic precedence. | `ACTION_REQUIRED` |
| `approval.completed` | Final approval | Requester plus affected worker where distinct | `INFORMATIONAL` |
| `approval.overdue_or_escalated` | Due threshold exceeded or escalation created | Current approver or approvers plus configured escalation target | `CONTROL_MANDATORY` |

Event identity is deterministic from approval-instance ID/version, stage or decision version, event key and triggering operation ID. Replaying the same transition or retrying delivery must not create a second domain event, in-app record or accepted channel-delivery result.

### Mutually exclusive domain-action events

Domain modules may emit their own canonical action event only outside a pending generic approval stage:

- `commercial.approval_required` is a **pre-submission requester/change-owner event**. It may be emitted only when a proposed rate, budget, PO, contract-term or commercial-policy mutation is policy-blocked because the requester/change owner must create, complete or submit the generic approval request. It is never emitted for approvers and never emitted when a valid generic approval stage is pending.
- `invoice_batch.action_required` is a **batch-owner remediation event**. It may be emitted only for pre-submission evidence, reconciliation, validation or export-preparation deficiencies while no generic approval stage is pending. A generic approval rejection or correction-required decision uses `approval.rejected_or_correction_required`, not `invoice_batch.action_required`.

For one source entity/version and triggering operation, at most one action-required notification event may be created. If a generic approval stage becomes pending, `approval.action_required` is the exclusive action-request event and suppresses the two domain-action events for that transition. If a generic rejection/correction decision is recorded, `approval.rejected_or_correction_required` is the exclusive action-required event for that decision and suppresses both domain-action events.

Domain modules may provide approved template variables and source links, but must not create competing event keys such as separate timesheet-, leave-, assignment-, commercial- or batch-specific versions of the same approval transition. Domain-specific non-approval events remain separate, for example `assignment.created_or_materially_changed`, `commercial.risk_threshold_breached` and `invoice_batch.export_failed`.

Recipient resolution is server-authoritative. The engine resolves current approvers, requester, affected worker, commercial change owner, invoice-batch owner, finance preparer and escalation target from the approval instance, source type, governing source contract, policy, delegation and organization/legal-entity/entity relationship at the triggering version. Client-supplied recipients, role labels or addresses are never authoritative. A missing, stale or out-of-scope mandatory source-owner relationship fails closed visibly; callers cannot redirect or omit protected recipients. Identity deduplication preserves all applicable recipient reasons or the approved deterministic precedence.

Reviewers can filter each assignment and leave queue to current overdue stages. The server checks the pinned stage deadline and source revision before applying the page limit. The existing worker and project visibility rules apply. Migration 139 adds a read model that the reminder collector also uses. A compatible earlier application can continue to use the preserved reminder candidate view.

Assignment changes, creation requests and leave approvals may specify a positive whole-minute reminder lead shorter than the stage duration. During that window, each eligible named approver or bound delegate receives one in-app reminder referring to the original action. The deadline closes the delivery window. The work inbox validates the receipt against its assignment or leave source type, and reading a reminder acknowledges only that receipt. To discontinue reminders for future requests, adopt a prospective policy without a lead. Retain migration 138 and use a compatible worker for instances already governed by a timed policy.

A timed assignment or leave stage generates one overdue event when the worker observes its deadline or when a decision arrives late. The original stage approver, currently eligible bound delegates and optional escalation recipient receive one in-app receipt per person. Escalation grants no decision rights. An unavailable mandatory recipient prevents delivery to the whole group. The worker records the failure and retries after one minute, doubling the interval up to 64 minutes. Reviewers can inspect the retained stage, deadline and attempt count after a decision.

A timed assignment or leave policy may provide its own overdue title and body. The delivery records its pinned policy ID, locale and rendered text. Supported variables are workerCode, sourceRef, stageNumber and decisionReason. An overdue stage has an empty decisionReason. Text inserted for a variable is never expanded a second time. Policies without an override use the standard English message. If the retained template cannot render from valid source data, the worker records a template failure and retries the whole delivery.

Migration 140 starts observation of existing open clocks and preserves historical decisions. For rollback, keep its breach, attempt and receipt tables and run a compatible worker. Adopt an untimed policy to end future clocks.

A named work-stage approver and an eligible delegate each receive a reminder or overdue notice when the policy calls for one. If the delegate is also the escalation target, one overdue receipt retains both reasons. Revoking a grant ends future delegated decisions and deliveries. Existing decision and delivery evidence remains available within the recipient's current scope.

Assignment and leave policies may specify whole minutes per stage. The first stage starts when its approval instance is created. Subsequent stages start at the recorded decision that opened them. The inspector reports the deadline and overdue status at the server observation time for current pending stages. Closed, superseded and untimed instances have no current deadline.

Invoice batch policies may also set the time allowed for each named stage in whole minutes. The policy version pinned at submission supplies the duration. The batch approval API uses the creation time for the first stage and the preceding decision time for each later stage. The overdue review filter applies the same engagement, legal-entity and source visibility as the review list before paging. A closed, superseded, untimed or stale-source review has no current deadline. The duration applies to invoice batch decisions, while the linked reversal request has its own review lifecycle.

Changing the invoice review filter or loading another page clears the current selection, inspection and unsent decision or withdrawal. A reviewer must inspect again before acting. Review IDs must increase in PostgreSQL UUID order after the requested cursor. Only a full page of 50 reviews may have a continuation, which must match the final review ID. An unavailable or inconsistent page clears the list and offers a retry from page one with the requested filter. A denied read clears the engagement's invoice approval inputs and evidence. Receipt recovery for a previously attempted write remains separate.

An invoice batch policy can set a reminder lead shorter than the stage duration, an escalation account with invoice source read access, and an overdue message in the policy locale. While the stage is in the reminder window, the existing approval worker delivers one reminder of the original action to the named reviewer. After the deadline, or when immutable history shows a decision arrived late, the worker records one `approval.overdue_or_escalated` event. It resolves the named reviewer and configured escalation account, checks current source access for each entire batch, and retains both recipient reasons when the accounts coincide. An unavailable mandatory recipient prevents all in-app delivery and records a retryable failure. The worker retries after one minute, doubling the delay up to 64 minutes. A retained overdue event can be delivered after the stage closes. Reminders expire when the stage closes or reaches its deadline. The inspector shows delivery attempts, and recipients acknowledge each notice independently. An escalation receipt follows the recipient's existing read grants. Decisions still require named stage authority.

For billing-rate and confidential-cost candidate reviews, an authorized policy manager may set a positive whole-minute duration for each stage. The pending stage uses its retained opening action event and the duration from the pinned policy version. The candidate workspace displays the deadline in UTC and can load current overdue requests for the selected candidate. The server applies that candidate's organization, legal-entity and source access before evaluating the filter. A completed, cancelled or stale request leaves the overdue results. An overdue review follows the same named-stage decision rules.

Billing-rate and confidential-cost candidate policies can configure a reminder lead shorter than the stage duration, a scoped escalation account and an overdue message in the policy locale. An open stage can send one reminder with its retained action message. A missed deadline or a retained late decision can generate one mandatory overdue event. The worker checks named review authority and source access for both recipients, and one identity receives one receipt with every applicable reason. A scope refusal records a failed attempt and creates zero receipts. The worker retries from one minute up to 64 minutes. Each recipient's inbox and acknowledgement recheck source access. The candidate workspace shows retained attempts after the stage closes. The retained stage and any eligible prospective delegation govern decisions.

Budget, purchase-order release, contract-term and T&M valuation policy reviews can specify an optional time per stage in whole minutes. The submitted review uses the duration on its retained policy version. The submission opens stage one. Each intermediate approval opens the next stage. The server returns the deadline and the observation time for the open stage. The overdue filter uses the same candidate source and permissions as the ordinary review list and applies before the page cap. Draft, final and superseded-policy reviews have no current stage deadline.

Omitting the duration from a newly configured version leaves that version untimed. Stage timing does not change reviewer authority, the decision state machine or commercial amounts.

A timed budget, purchase-order release, contract-term or T&M valuation review policy may opt in to in-app notifications. Existing policy versions retain their timing settings and behavior. A prospective policy may include a whole-minute reminder lead shorter than the stage duration, a named escalation account and held role, and an overdue title and body in the selected policy locale. Custom text may reference the source and stage number. The default messages use English. Providers and recipient contact addresses are outside this flow.

An open stage can send one reminder to its eligible named reviewer. The reminder delivery window ends at the deadline or when the stage stops being current. The worker records an overdue event for a current stage at its deadline or for a decision recorded after its deadline. The named reviewer and configured escalation account each need current access to the same source and legal entity. The named reviewer must retain decision authority. Delivery to the whole group waits if a mandatory recipient is unavailable. The first retry is after one minute, with subsequent delays doubling up to 64 minutes. An accepted receipt is unique per event and account, and retains both reasons when the accounts coincide. Retained overdue events can retry after the stage closes. The workspace shows delivery attempts, and the work inbox rechecks source scope before showing or acknowledging a receipt. Escalation grants no decision permission.

## Authorization and audit

Reviewed commercial decisions cover billing-rate and confidential-cost candidates. Inspect the exact candidate version, owner event, policy and stage before selecting the decision and reason. Each queued item uses the existing scoped decision transaction with its inspected version and stage. A definitive refusal leaves other items eligible for independent processing. An uncertain response stops further submissions until the reviewer confirms the original request under the same account, active role and scope. The decision receipt is pinned to the review and request. Candidate amounts are shown only in the scoped inspection.

Reviewed invoice decisions use the same source-specific scope as individual decisions for time and materials, milestones, fixed-fee installments, retainer periods, managed-service units and periods, and eligible correction batches. The reviewer inspects the retained line evidence and the current stage before queuing a decision. Credit totals preserve their negative sign, and access to the original source is required. Receipt recovery matches the reviewed batch, lineage, policy, stage and actual decision actor.

Decision authority combines active role, permission, organization/legal entity, source-entity relationship, policy stage and delegation. Decision, reassignment, escalation, delegation and reopen actions are audited.

Each timed in-app reminder or overdue delivery attempt writes a shared audit entry in the same transaction as the delivery outcome. The entry records the system actor, organization and legal entity, approval source and stage, pinned policy and deadline, original operation, attempt number, reason and accepted receipt count. A failed attempt retains its reason and zero receipts. If the audit write fails, the delivery transaction rolls back. Audit payloads omit message text and recipient identities.

Each emitted approval notification retains the approval-instance/source version, stage or decision version, triggering operation ID, recipient relationship/reason, policy class, template version, organization/legal-entity scope and notification idempotency identity.

## Acceptance cases

Positive:

- Single- and multi-stage approvals for work, leave, assignment, commercial and invoice-batch changes.
- Valid delegation decides only covered scoped items during its effective window.
- One `approval.action_required` event is emitted when a stage becomes pending and is delivered to the current-stage approvers.
- A policy-blocked commercial draft emits `commercial.approval_required` to the requester/change owner before submission, then emits only `approval.action_required` after the generic stage becomes pending.
- A batch evidence/reconciliation deficiency emits `invoice_batch.action_required` to the batch owner before submission, then emits only `approval.action_required` after the generic stage becomes pending.
- Generic rejection/correction reaches the requester plus every applicable affected-worker/commercial-owner/invoice-batch-owner/finance-preparer relationship after identity deduplication, preserving recipient reasons.
- Completion and escalation emit the canonical shared event key once with the required relationship recipients and policy class.
- SLA reminders/escalations are idempotent and reportable.
- Invoice-batch correction/rejection remains possible while the batch is `Draft` or `Under Review`; final approval atomically leaves no pending stage and moves the batch to `Approved`.

Negative:

- Stale/non-current stage, out-of-scope record, expired delegation, self-approval prohibition and financially locked change are denied.
- Bulk selection cannot use one authorized record to authorize others. In a reviewed invoice queue, reevaluate each source grant at decision time. If access to a queued source was revoked after inspection, deny that row without changing its approval, reservation, notifications or decision audit. Other queued decisions can proceed when they independently pass their checks.
- Changing a policy does not rewrite prior approval history.
- Retrying the same transition cannot emit duplicate approval events or accepted deliveries.
- A pending commercial or invoice-batch approval cannot also emit its domain-specific action-required event for the same operation.
- An approval rejection/correction cannot also emit `commercial.approval_required` or `invoice_batch.action_required` for the same decision.
- A domain module cannot replace a canonical `approval.*` key with an incompatible domain-specific key.
- A caller cannot redirect a notification, suppress a mandatory recipient or broaden recipient scope.
- Missing, stale, out-of-scope or partially enqueued mandatory source-owner recipients fail closed visibly.
- Generic reopen of an invoice batch in `Approved`, `Exported`, `Billed/Confirmed` or `Cancelled` is rejected without mutating batch, approval, occupancy or export state.

## Migration and rollback

Existing approval records map to generic instances with preserved entity links and decisions. Compatibility endpoints remain until parity tests pass. Rollback preserves migrated records and disables new policy routes rather than deleting evidence. Notification-event migration preserves event/idempotency identities so replay cannot create duplicate records.

## WOS-00F invoice-batch specialization

- Correction/rejection is allowed while an invoice batch is `Draft` or `Under Review`. Final approval atomically records the terminal decision and enters `Approved`, leaving no pending instance.
- Invoice-batch generic reopen is forbidden for `Approved`, `Exported`, `Billed/Confirmed` and terminal `Cancelled`. A stale, concurrent or replayed reopen returns the same stable conflict with no approval, batch, membership, occupancy or export mutation.
- Before successful export, an authorized material correction performs protected `Approved → Cancelled`, reason and audit recording, and occupancy release in one transaction. A replacement version selects still-current eligible items and has a new approval; prior approval and membership history are immutable.
- Failed export leaves `Approved` and does not reopen approval. After export, authorized versioned reversal/supersession creates eligibility for a new correction batch and approval; exported/billed versions are not reopened or cancelled.

For `approval.rejected_or_correction_required`, the server resolves a finite recipient set from the source type and authoritative scoped relationships. Requester is mandatory; affected worker is included where applicable; commercial-source decisions include the commercial change owner; invoice-batch decisions include the batch owner and finance preparer where applicable. Explicit source-owner relationships may be added only by the governing source contract. Resolve and authorize the complete set before persistence, then deduplicate by identity while retaining every reason (or deterministic precedence). The canonical event/notification identity, all protected in-app recipient records and all reason mappings commit as one atomic persistence unit through a transactional outbox or equivalent. A missing, stale or out-of-scope mandatory relationship or any protected creation, enqueue or persistence failure leaves zero successful protected event/in-app recipient mutations; mixed partial state is forbidden. Separate sanitized failure evidence cannot represent partial success. Caller omission or redirection is ignored and denied. Corrected retry under the same decision/idempotency identity creates the complete set exactly once without inheriting partial state. Optional external email/collaboration delivery begins after the protected commit and retries independently without deleting or duplicating internal state or rolling back the valid core transaction unless separately approved policy requires atomic external delivery, preserving WOS-INT-005. This event remains mutually exclusive with both domain action events.


### External delivery for protected corrections

An authorized notification and settings operator may publish an Email or Teams policy for the selected legal entity. Each revision retains the policy channel, mode, locale, approved plain-text copy and operator evidence. Optional mode follows the recipient's channel preference. Required mode preserves the applicable recipient set and supersedes its channel preference. Mandated in-app delivery continues to come from the canonical approval event. A new policy applies only to future correction decisions.

The native correction transaction reserves external intents with the same canonical event identity, scope, authorized account, in-app receipt, recipient reasons and originating operation. The intent pins the account link generation and a fingerprint of the destination. An independent worker claims committed intents. Before calling a provider it checks the current policy, release settings, preference, in-app receipt access and destination. External copy comes from the retained channel policy and cannot interpolate the protected source or decision reason.

The worker retains the correlation ID, provider outcome and scheduled retry. An accepted provider request has one terminal receipt. Confirmed failures retry with exponential backoff and observe a longer provider-requested delay. A lost or unconfirmed send is held for operator reconciliation. Scope refusals and changed destinations are suppressed. [Graph send acceptance](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0) · [Graph throttling](https://learn.microsoft.com/en-us/graph/throttling)

## Reassign a pending timesheet reviewer

Sending a reassignment retires the displayed assessment, replacement choice and reason. If the result is unconfirmed, the administrator must inspect the pending reviewer again. The interface must not imply that the previous reviewer still lacks authority or that the transfer succeeded or failed. A new attempt requires a fresh eligible choice and reason.

An independent scoped Admin with permission to manage approval configuration can reassign the current governed timesheet stage when its named reviewer loses current decision authority. Select an eligible account with the same held role and direct authority over this source. The replacement must be independent of the requester and worker. It cannot be the administrator performing the reassignment, a reviewer named at another stage or an earlier decision actor.

The command checks the inspected source, stage, prior assignment and reporting periods. It retains the previous and replacement reviewers with the actor, reason and operation, and records the replacement’s required in-app handoff in the same transaction as the audit. Earlier decisions, the approved policy, original notice history and current stage deadline remain available. Prospective delegation stays bound to the original named reviewer. A later reinstatement of the previous account’s access leaves the replacement as the named reviewer. Invoice reviews continue through their source-specific withdrawal and replacement controls.

## Withdraw a pending timesheet approval

The original requester may withdraw their current submitted timesheet in the same active role and legal entity while every applicable reporting period is open for content changes. Withdrawal checks the inspected submission and stage sequence and preserves the submitted entries, earlier decisions, original policy and delivered notices. The approval and submission history record Cancelled. The editable timesheet returns to correction.

The withdrawal receipt, cancelled compatibility record, correction status and before/after audit commit together. A stale stage or terminal approval refuses a new withdrawal. Replaying an identical request returns the retained receipt. Closed or missing periods prevent the return to correction. New overdue detection and delivery stop for withdrawn reviews. A new submission re-evaluates the effective routing policy and retains its own review history.

## Withdraw a pending assignment proposal

The original requester can withdraw an inspected creation or material-change proposal in the original active role and legal entity. The requester must retain assignment management and worker/project access. The command binds the retained source and current decision sequence. The withdrawal receipt, Cancelled projection and before/after audit commit together. Same-request replay returns the original receipt. A completed, rejected, withdrawn or changed stage refuses a new withdrawal.

Inspection checks the current named reviewer against the same held role, assignment permissions, independence and worker/project scope used by the decision command. When a current reviewer loses authority, the inspected pending proposal shows a warning. An existing delegation still requires the original named reviewer to retain authority. Use the original requester’s withdrawal and submit a new proposal after the replacement policy takes effect.

Withdrawal preserves the existing allocation, source versions, decisions and delivered notices. The retired proposal cannot receive another decision, enter project closure counts or create new stage reminders.

## Recover a configured leave request

When a named reviewer loses leave decision authority, the policy manager can publish a prospective replacement policy. An affected worker can cancel the pending source in My Leave and submit a fresh request when that policy is effective. The original review keeps its policy and stage history. A source edit still uses the pinned policy.

My Leave uses the worker-owned cancellation route and checks the displayed status against the locked source. The cancellation, compatibility record and audit commit together. After an interrupted response, reload the request and inspect the cancellation receipt in configured leave approvals. A fresh request starts with the effective policy and its first independent stage. Pending stages preserve the approved-leave balance.

## Withdraw a pending commercial review

For WOS-APR-006 and WOS-CORE-005, the original proposer in the original active role can withdraw an inspected pending engagement or project budget amendment, purchase order release, contract term revision or T&M valuation policy proposal. The account must retain scoped proposal authority. The command checks the retained policy and stage and can retire a review whose source or policy now needs revalidation. The protected reason, earlier stage history and scoped audit remain available. The exact replay returns the same receipt. Review actions, timed notices and closure counts use the retained withdrawal. A fresh proposal uses the current source, effective policy and independent reviewers. Approved proposals continue through their separate application workflow. Closure preflight classifies an unapplied budget proposal as requiring revalidation when its own amendment sequence, lifecycle sequence or parent contract version changes. That category continues to block closure for pending and approved proposals.

A named reviewer on the retained or effective budget policy may resolve a finally approved and unapplied engagement or project budget proposal after a later amendment sequence, lifecycle sequence or contract version makes application permanently stale. The reviewer must retain the scoped budget decision permissions and be independent of the original requester, retained owner and current source owner. The command verifies the inspected policy, final approval sequence and current pins. Its separate receipt and audit commit together. The original approval stays in history, and the resulting Superseded status clears only that proposal's closure obligation. Any replacement budget amendment needs a fresh proposal and review under the effective policy.

The source workspaces show up to 20 reviews per page. Older pages use the same exact source and current participant permissions. The order follows the retained creation timestamp and proposal ID. The overdue filter carries forward when paging through overdue reviews. An original proposer can reload the inspected page to recover the withdrawal receipt after an uncertain response. For an overdue review that has already been withdrawn, open its retained record from the full review list.

## Replace a pending invoice correction review

For WOS-APR-006 and WOS-INV-004/008, the requester in the original active role can replace the inspected pending review of a full-line reversal, discount or write-off. The command checks the current decision sequence and exact billing confirmation. The new review uses the effective policy and verifies independent reviewers and source scope again. Its first stage, replacement reference and audit evidence commit together. Approval and rejection are terminal for replacement. Replaying the same command returns its retained receipt.

The earlier review and its decisions remain available in history. The active review alone can receive new decisions or count as pending for commercial closure. Approved adjustments still reduce the original charge balance at final decision. The exported artifact, confirmation, original line occupancy and financial request retain their identities across attempts.

## Single invoice stage confirmation

For a pending invoice under review, the named current reviewer or eligible delegate with decision access reviews the decision and trimmed reason before confirming. Show the retained amount and currency, period, stage, account, role, delegation where applicable, batch and review references, lineage and expandable item evidence. A current pending review must agree with the current batch on state, lineage, line count, currency and signed decimal total. The server validates the stage, actor, scope and source again on write.

The original requester with the retained role and submission permissions may review and confirm withdrawal even when the pending review is stale. Preserve historical inspection. Cancel and Escape perform no write. Changing scope, selecting a different review or inspecting again discards unsubmitted input. Reconcile uncertain writes using the original receipt.

## Employee reassignment during invoice review

Under WOS-IAM-009 and WOS-INV-006, submission records the current employee-link generation of the requester, batch owner, preparer and every configured reviewer. Assigning, removing or replacing a participant’s employee link makes the open review stale. The requester can withdraw it and submit the batch again. The original review remains available in history. The account link change and the next decision serialize on the affected user record.

The workspace tells a scoped reader when a pending review is stale. Only the retained requester in the original active role can use the withdrawal control. After the withdrawal receipt is confirmed, the requester can re-inspect the same draft, select the effective policy and confirm the retained lineage again. The new submission opens a fresh review and records the current employee-link generations. The withdrawal and submission retain distinct receipts.

Migration 082 establishes the baseline for current pending reviews at upgrade. Earlier employee-link changes cannot be reconstructed from that baseline. The receipt stores account IDs and generation numbers. Names and employee identifiers stay out of the receipt. Retain the migration when rolling the application back so database decisions continue to check the recorded generations.
