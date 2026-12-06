# PR-007D — Governed material amendments and term rollover

## Integration correction evidence — 2026-11-14 (in progress)

The integration branch includes the corrected client-profile candidate `36b20f1d3cecb339ef9a481dc4ac55eb3aeb0eb2`. Historical development-only restrictions below describe the original slice; the owner's subsequent instructions authorize reviewed, tested integration and eligible merge, without deployment or full release acceptance.

An actual permission-configuration regression failed because `commercial.amendments.manage` was absent from the server registry. The correction registers this capability while explicitly excluding it from Admin defaults. The real PostgreSQL/HTTP suite now passes discovery, unauthorized enrollment denial, explicit role and individual grants, revocation, actor/active-role permission history and proof that previews do not adopt terms. Fresh install, exact042 upgrade/replay, stale previews, concurrency, dependency constraints, atomic audit rollback and immutable history also passed. Amendment contract and service suites passed.

Synthetic preview digests now use the shared generated-value helper instead of fixed credential-shaped strings; invalid digest length/case and stale-preview negatives remain. Scanner rules and production token validation are unchanged. A mistaken invocation of the nonexistent `scripts/scan-secrets.mjs` did not validate scanning; the corrected acceptance command passed the actual `scripts/scan-bootstrap.mjs --self-test` gate and adversarial fixtures.

Local correction acceptance passed type checking, lint, the full aggregate test command and the production frontend build (18.81 seconds). The first real React/API/PostgreSQL browser run timed out loading the local fixture before workflow assertions; the unchanged retry passed exact confirmation, explicit parent-to-child adoption without cascade, stale lifecycle conflict/reload, On Hold preservation, pending/current distinction, immutable history, escaping and scope/token/permission invalidation. Both outcomes are retained in local evidence. Accepted main `25d291ffa60b84cfbc117090077bb4ad5bafc96f` was integrated at `d5fef67725e900d2827bf488c327b316ab81a3ce`; compared with the included client-profile candidate, only three documentation files changed. Exact-head security review and hosted CI remain pending. No merge clearance or release acceptance is claimed.

## Baseline and bounded continuation

Continue the owner's 2026-10-20 implementation direction without a formal-review development hold. This isolated slice starts from unchanged Draft PR53 head `f609a8e261c3a450487ed4ccfd4fb26c760d59e9`, tree `84a001697739718d8a95d7b11f0df25cc5d9ac98`. PR53 remained Draft/unmerged, main remained `b9a57f8a462d8585bb3f73129080d6fae5173343`, all five active Actions queues were empty, and the latest controller run39386666444 succeeded before writes. One WorkOS writer owns this slice with disjoint UI/test helpers. Development sequencing is not release, merge, prerequisite or production acceptance.

## Outcome and constraints

WOS-CTR-003, with related WOS-ENG-001–005: explicitly adopt a newer immutable version of the same scoped contract for one already-governed Contract, Engagement or Project at a time. Additive migration043 stores append-only effective-dated amendments, material before/after evidence, reason, approval reference, actor, active role and operation/correlation identity. The contract version, current lifecycle sequence and amendment sequence must match. A server-authoritative preview is bound to the exact actor, scope, input and dependency evidence and must be revalidated by the command. Unknown outcomes require reading history before any resubmission.

Contract adoption uses the exact selected version dates/value. Child amendments preserve client, model, currency, contract and historical start; only the remaining dated term and allocation budget change. The parent must explicitly adopt the selected version and cover remaining dates. Existing child terms do not cascade when a parent changes. Current/future UTC dates are explicit, chronology is append-only and only one pending amendment per entity is permitted. Pending parent amendments freeze new governed dependencies. Dependency dates, decimal allocations, ownership and existing future assignment/work evidence must remain consistent; absent PO consumption/balance data never becomes zero.

## Compatibility, confidentiality and evidence

Original drafts, contract versions, activation events/pins, project bindings, neutral mappings and accepted work remain immutable. Effective term resolution is separate and read-only; lifecycle resumption and new governed project commands use adopted terms without rewriting history or recalculating valuation/billing. Existing common legacy project/client CRUD/import/seed safeguards remain authoritative. No new default or live grants are added. Commercial view plus separate amendment and lifecycle manage permissions are required for preview/commands. Material evidence remains protected; shared audit receives opaque pointers only.

Required evidence includes strict transport/context/permission boundaries, fresh/042-upgrade/replay preservation, concurrency and stale previews, UTC dates, exact parent adoption, child date/budget limits, future dependency protection, confidential audit isolation, transactional rollback and actual React/API/PostgreSQL acceptance. Retain all fourteen existing fixture suites and real import, drafting, lifecycle and customer-profile journeys plus all aggregate gates. Local browser/socket restrictions remain unchanged; hosted exact-head CI provides browser/HTTP proof. Exact executed results belong in the dependent Draft PR receipt.

No work-date/assignment-policy convergence, retrospective repricing, billing eligibility, PO consumption/balances, automatic renewal, corporate consolidation, terminal closure, real credentials/customer data, production grants, excluded repository/PR writes, Ready, merge or deployment is included. Rollback retains the append-only ledger and disables this additive UI/routes only through a forward-compatible binary. The operations runbook is unchanged; this bounded task, backlog and traceability describe this slice only.

## Staged contract term publication

WOS-CTR-003, WOS-COM-014 and WOS-INT-002 cover the publication of effective-dated revisions. Migration 153 adds an opt-in policy per contract and legal entity. Configure a current scoped change owner and one to ten named reviewers with explicit decision access. The proposed revision keeps its source version, exact decimal value, dates, terms, schedules and document references. Saving sends an in-app prompt to the proposer and owner. Submission and each approved stage notify the next named reviewer. A rejection requires correction notices to both recipients in the same transaction.

The proposer publishes after all stages pass. The database checks the current policy, source version, author and exact reviewed terms before inserting the immutable publication. An effective published version can be selected by new drafts. Existing lifecycle records adopt the new version through their separate amendment action. Contracts without an effective policy continue using direct append.

[Populated upgrade and API acceptance](../../tests/contract-term-review-postgres-smoke.mjs) · [Chromium journey](../../tests/contract-term-review-browser-smoke.mjs) · [Operations and rollback](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#contract-term-publication-reviews)

## Budget value thresholds

WOS-APR-002 and WOS-COM-014. Migration 155 lets an authorized policy operator set a minimum resulting total budget for staged review on an engagement or project. The amount is inclusive and uses the source's native currency and exact decimal precision. A policy with no threshold keeps its current review behavior. The threshold applies when the total budget is the only changed budget field. Changes to hours, expenses or labor cost continue through the configured stages, including mixed changes.

The authoritative preview resolves the decision from the latest effective policy and the exact retained and proposed terms. The database rechecks the same decision when the amendment is applied. A threshold match uses the existing protected proposal path and canonical notices. An amendment below the threshold uses the existing direct adoption path and its authorization, lifecycle and audit checks. Currency ambiguity or stale source or policy evidence keeps the write guarded.

Verify populated upgrade and replay, an unset threshold, values just below, at and above the boundary, and zero or fractional amounts. Exercise mixed changes, stale previews, policy rotation, nested scope denial, direct database refusal, immutable earlier approvals and the real proposer and reviewer browser flows. Keep the threshold and prior approval records when rehearsing application rollback.

[PostgreSQL acceptance](../../tests/budget-approval-value-threshold-postgres-smoke.mjs) · [Chromium journey](../../tests/budget-approval-journey-browser-smoke.mjs)
