# Invoice export notification integration — bounded continuation

The original design notes below describe the earlier drafts. The mainline integration follows merged invoice-batch approval and uses migrations 065i and 065j.

## Requirement and dependency

WOS-INT-002 and the canonical matrix require one `invoice_batch.exported_or_billed_confirmed` INFORMATIONAL event for an accepted CSV export, and `invoice_batch.export_failed` OPERATIONAL_CRITICAL for a recorded generation failure. WOS-INT-003/005 require stable operation identity and isolation of optional delivery failures; WOS-INV-006/007 retain exact exported artifact and occupancy. The test matrix in `docs/04-quality/TEST_STRATEGY.md` requires the owner/finance recipient relationships, integration administrator and configured alert route, preference behavior, and no duplicate event on retrieval or replay.

This local development branch starts at the unpublished CSV candidate 28559436738a0753630688aadaf5cfad1b6d2f36/tree f5e9905110208dd56a0af5340d0c885e49377764. That candidate's local gates are still in progress and PR107's hosted gate remains pending. This branch is not integration or release acceptance.

## Boundary and explicit configuration

The batch owner comes from the retained scoped batch. Finance/billing owner, integration administrator, approved versioned templates, locale and operational alert-route target must be selected explicitly in a prospective scoped configuration; do not infer that the finance preparer or caller holds any of those relationships. Configuration uses an explicit opt-in management capability with no role or user grants. Validate named users, currently held roles and scope before activation and again for delivery. No default recipients, templates, routing, external delivery, schedules, real grants or provider credentials are created.

Produce a single stable canonical event for each accepted artifact or recorded failure, with source/version, triggering operation, complete recipient reasons, selected template version, locale, policy class and sanitized variables. Replays and artifact retrieval do not make another event. INFORMATIONAL delivery honors preferences; OPERATIONAL_CRITICAL required in-app and configured alert-route work cannot be opted out. The configured route may be represented as pending outbox evidence for a separately authorized adapter; this slice makes no claim that an external alert was delivered. Never treat a user-selected arbitrary address as authority.

Core artifact acceptance and recorded failure must not be silently undone by optional delivery failure. Persist sufficient transactional event/outbox or explicit failure evidence to retry the same event without duplicating the artifact, notification, recipient or delivery attempt. Preserve immutable receipt, role/scope fences, failure evidence, permanent occupancy and all protected state transitions.

## Acceptance before publication

On a frozen combined source, exercise the real React/API/PostgreSQL configured workflow, explicit named source relationships and versioned templates, saved in-app notification/read evidence, required alert-route outbox identity and preference decisions, account/scope loss and missing relationship, atomic event/outbox persistence, optional failure isolation, generation failure, repeat and concurrent retries, no duplicate on artifact retrieval, no uncontrolled recipients, unchanged no-grant upgrade/replay and no external delivery. Verify prior CSV/approval regressions in an independent clean checkout and unchanged hosted CI. Report actual pending alert delivery and do not conflate it with a successful external dispatch. Publish the combined CSV and notification change as one dependent Draft against PR107 only after PR107 has exact-head hosted acceptance, the combined head has its own local checks, and the dependency/ref/run reconciliation is complete. Do not publish the incomplete CSV checkpoint separately. No merge/deploy or review claim.

## Implemented local boundary and remaining limits

The candidate requires explicit prospective route and policy configuration before a new CSV operation. It records one canonical event per artifact or recorded failure, resolves the batch owner and separately configured finance owner, adds the configured integration administrator for operational failure, retains all reasons for deduplicated recipients, and applies informational preferences or mandatory in-app delivery as specified. An operational failure also retains an internal alert outbox entry as `Pending`; that is not evidence that any external alert was sent. No external adapter or scheduler is included.

If event or recipient persistence fails, the candidate preserves the export or recorded generation failure and appends sanitized recovery evidence without committing a partial recipient set. A distinct opt-in recovery capability may record a deliberate scoped recovery attempt with its actual actor and operation. Recovery reconstructs the pinned event identity and original operation without impersonating the source actor; the original failure evidence remains immutable. A same-key retry returns the original recovery receipt, and a new attempt cannot duplicate an already completed event or recipient set. The UI exposes current notification status and the configured internal route, and explicitly labels the external alert as pending.

This does not implement an external alert adapter, external-delivery retry/backoff, provider delivery, downstream billing confirmation, correction/reversal, other source models, final formal reviews, stack integration, UAT or release. These remain open. A stale or superseded pinned alert route needs an explicit authorized configuration decision before delivery; the candidate does not infer a replacement route.

## Migration 170 follow-up

Acceptance of CSV or finance-provider delivery and downstream billing confirmation now use the same canonical informational key for optional Email and Teams. Each result and channel pins its original operation, template and recipients. The policy effective at the original result applies even when a notice is recovered later. Queue failures leave accepted results, canonical recipients and in-app receipts intact. An operator with invoice recovery authority can retry the exact missing channel projection. Provider retry and failure reports use the existing notification worker and integration health controls.

The existing operational failure event continues to use its configured alert route. See the [invoice success runbook](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#invoice-export-and-billing-success-notices) for configuration and recovery.
