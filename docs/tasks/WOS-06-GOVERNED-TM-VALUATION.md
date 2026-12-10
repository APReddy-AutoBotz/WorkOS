# Governed T&M valuation — bounded development plan

The original design and evidence notes below describe the earlier draft. The current mainline integration uses migrations 065b–065f and the acceptance gates in the WorkOS CI workflow.

## Requirement lineage and dependency

WOS-COM-001–004/006/013–015, CORE003–005/008, IAM003/005/010 and the commercial specification require deterministic decimal-safe T&M calculations from approved eligible work, exact effective rate/cost/rounding sources, protected visibility and retained source evidence. Base the isolated development branch on frozen approved-rate-source candidate `48fa23911d077f77b9c2464b51768da4dc0258c6`, tree `b080f902507de14fd80bbcc3065cffd6a34b8085`. This is not integration: do not publish until that dependency itself has been published and its exact-head hosted gates pass.

## Explicit selected boundary

An authorized commercial actor explicitly configures a prospective, versioned engagement policy with currency, precision, rounding mode, per-entry rounding, explicit cap and no-exclusion treatment and an explicit choice that no additional approval is required for this policy. A buyer requiring policy approval must leave this workflow unavailable until the canonical policy-approval path is implemented; no treatment is preselected. Supported rounding modes are decimal half-up, half-even and down; every field must be entered, with no buyer default. Unsupported caps, exclusions, FX, unit conversions, overtime pricing, amended commercial terms and other engagement models remain unavailable rather than guessed. The T&M model, selected engagement and original governed project binding must come from retained authoritative sources.

Calculate only explicitly selected, positive billable entries with retained governed T&M project/binding/assignment references and an exact approved immutable work-submission decision. Each source has an exact work date, unit HOUR and explicit native currency. Both adopted billing and separately confidential cost sources must resolve uniquely for that date, currency and unit; ambiguity, missing authority, unavailable legacy lineage or mixed currency makes the command fail closed. Pin the exact work submission/entry/approval, governing term references, adopted candidate/approval/owner versions, rounding-policy version, actor and UTC time. Use integer-decimal arithmetic, preserve exact quantities and unrounded products, then apply the explicitly selected precision/mode once per entry. Revenue, cost and margin here are operational calculation evidence only; there is no eligibility, invoice or statutory-recognition authority.

A protected append-only snapshot and line ledger, scoped by organization/legal entity and engagement, must retain immutable original evidence and results with a redacted general audit. Avoid double valuation of the same source entry by a database-unique current occupancy in the same transaction; exact retry returns the same snapshot, changed keys and competing requests conflict. Corrections/reversals and release of occupancy remain unavailable until their explicit lineage is implemented; no historical rewrite or implicit revaluation. New explicit valuation creation/read and margin permissions are opt-in definitions with no role or user grants; existing billing and cost access, scope and current named actor/role remain independently required. No real accounts or permissions are configured.

## Acceptance before publication

Prove real React/API/PostgreSQL configured policy → governed work approval → explicitly adopted billing/cost sources → T&M valuation with exact source and rounding evidence. Cover no-policy, missing/conflicting rate, wrong currency/unit, unapproved/rejected work, legacy/unbound, unauthorized/foreign/cost visibility, immutable historical references, current role/scope/source changes, same-key replay, different-key/concurrent duplicate refusal, audit rollback and session-switch/uncertain-response handling. Prove explicit rounding ties and decimal extremes without floating point, additive fresh/populated upgrade/replay with no buyer grants or backfill, and unchanged prior work/approval/rate histories. Use focused development tests and a justified independent fresh-checkout subset, then unchanged hosted CI on a dependent Draft. Full period aggregation, caps/exclusions, FX, additional financial models, billing eligibility, register/batches, formal reviews, integration, UAT and release are separate unpassed outcomes.

## Development evidence and explicit limits

Synthetic local React/API/PostgreSQL tests now exercise explicit policy selection, named staged work approval, separately adopted billing and cost sources, source inspection, exact decimal calculation, original receipt recovery, accepted-late scope clearing and later snapshot inspection. Database tests exercise SQL/application rounding parity, protected permission denial, foreign-worker scope, same-key and different-key races, source-adoption serialization, audit rollback and retained earlier results. A populated 079 upgrade/replay preserves existing approved work, adopted rates, audits and grants, and creates empty valuation tables with no grants. One earlier browser test incorrectly expected an inner message after the parent workspace unmounted it; the corrected test checks the actual parent-level clearing behavior. A permissions test initially lacked the established test-mode configuration and passed with it restored. Earlier SQL prototype parsing and setup failures are retained outside the repository.

The permitted policy explicitly states no extra approval, cap or exclusion; a buyer needing any of those controls cannot use this bounded path until its respective governed implementation exists. Commercial pre-submission action notices, additional rate dimensions, amended terms, FX, other rounding granularity, correction/reversal, complete period aggregation, other commercial models and billing/invoice stages remain open. Frozen-source fresh-checkout and exact-head hosted receipts, qualified formal reviews, integration, UAT and release are still required.

Finance can load older policies by descending version and more approved entries by descending work date and ascending entry ID. Each request checks current engagement access and worker scope. Reload from the first page to include newly approved work. Reverting the application requires no data conversion.

Inspect a retained snapshot to see the original native currency, hourly amounts, candidate IDs, bindings, priorities and effective periods. The governed-tm/1 calculation selects a unique highest-priority adopted match for each source. The opt-in read follows the snapshot’s immutable adoption IDs. It requires valuation, billing, cost and worker scope. Reverting the application preserves retained financial records.

After calculation, original receipt recovery or historical inspection, the workspace displays both pre-rounding products and per-entry rounded amounts from the retained snapshot. The explanation uses the exact policy version attached to the calculation. The existing financial and worker access checks protect its cost figures. An application revert preserves all receipts.

## Period gross margin

Select an engagement and inclusive work dates, then load the period margin. Each currency row totals the retained rounded values of entries visible under the current workforce and confidential cost permissions. Gross-margin percentage divides total margin by total billable value and rounds to two decimals, with ties away from zero. A zero denominator displays as undefined. Reload to include newly retained entries. Billing eligibility remains a separate decision. The report performs no writes and requires no migration. Reverting the application removes the report. For retained figures, use the numbered period versions below.

## Retained period versions

Load the period and choose **Retain this period** to save the inspected membership and native-currency totals. Creation requires valuation creation, cost access and visibility of all contributing workers. WorkOS records the scope, actor, calculation version, exact valuation IDs, worker IDs and audit event. Repeating the same selection returns its existing version. Later work adds a version when an authorized user inspects and retains the updated report. Open a version by number or leave the field empty for the latest. Current permissions and access to every retained worker govern historical reads. Open a retained version to page through its contributing entries and inspect the original billing and cost rate receipts.

Migration `065s_wos06_tm_period_versions` adds append-only storage without grants or backfill. Roll back the application while preserving the table and its history. Period locking, non-T&M amounts and portfolio reporting remain open.

## Financial period enforcement

New T&M valuations use the approved entry's work date. A Weekly reporting period must cover it. Every covering Weekly, Monthly and Fiscal period must permit financial work. Open, Submission Closed and Approval Closed permit valuation of work already approved. Planned, Financially Locked and Closed prevent a new snapshot. PostgreSQL coordinates each insert with organization setup, including concurrent creation of a covering period. Existing receipts, report versions and same-request replays remain available under current access controls.

Migration `065t_wos06_tm_financial_period_lock` adds an insert trigger without backfill, role grants or changes to existing amounts. Keep the database guard when reverting the application. Protected reopening and post-export corrections remain separate work.

## Protected financial reopening

In Governance, inspect a reporting date, select the frequency and review the full date range, status and revision. Locking requires settings management and a reason. Reopening also requires the explicit `periods.financial_reopen` permission. It returns Financially Locked to Approval Closed. Other covering locks still apply. Previously approved work may be valued once every covering period permits it. Work submission, approval, retained valuations, invoice batches and exported artifacts retain their existing history and rules. A stale or uncertain result requires inspecting the current revision before another action.

Migration `065u_wos06_financial_period_reopen` adds reporting-period revisions and a deferred database check for the authority and audit evidence of a financial reopen. Existing periods start at revision 1. No role or user grant is seeded. Keep the database migration and history when reverting the application.

WOS-APR-007 and WOS-TIM-009 — Create an editable period before financial lock or permanent closure. Both transitions require a current, scoped inspection and an audited reason. Closed is terminal. The T&M PostgreSQL and browser journeys exercise the financial transition API and permanent closure.

The work-date policy lookup uses organization, legal entity, engagement and the selected entry's work date. It returns the applicable retained version across all history pages. An empty result prevents rate inspection. The operator confirms the version before valuation, and the database rechecks it against the approved entry on write. Acceptance includes twenty scheduled successors, no effective policy, denied access and calculation from the original work-date policy.

### Per-entry billable ceiling

WOS-COM-003/004/006 and WOS-INV-001 support a buyer-selected maximum for each approved entry. Policy version 2 requires a positive ceiling expressed in the engagement currency, with at most the policy's selected number of decimal places. The server applies the lesser of hours times the adopted billing rate and the ceiling, then rounds. Cost uses the full approved hours times the adopted cost rate. The snapshot records the uncapped product, ceiling, amount after the ceiling, final rounded amount and margin. Billing eligibility requires its own approval.

Migration 073 preserves all version 1 policies and snapshots. Existing uncapped policies continue to use version 1 arithmetic. Contract-wide, purchase-order and cumulative period caps require separate controls. To suspend new capped policies, disable their creation and retain the version 2 reader, calculator and database checks for existing policy and snapshot history.

### Non-chargeable engagement phases

For WOS-COM-003/004/006, a scoped policy owner may exclude all billing for an engagement beginning on the policy's effective date. The next effective policy controls subsequent work dates. The approved work and both adopted rate references remain attached to each valuation. The raw hours-times-rate product stays available for reconciliation. Billable value is zero, labor cost is rounded as usual, and gross margin is the negative of that cost. The billing review source filter refuses the snapshot.

Migration 074 adds this version 3 policy prospectively. It leaves existing policies and snapshots intact. To end a non-chargeable phase, publish a successor with the intended charging terms. Preserve version 3 read and calculation support for historical work if new policy creation is disabled.

### Retained period pricing reconciliation

WOS-COM-006 and WOS-RPT-003. Open a retained period version and select **Reconcile period pricing**. The report applies the original per-entry precision and rounding to the retained hours-times-rate product, then sums by currency. Gross value less ceiling reductions and non-chargeable value equals the period's retained billable total. Each reduction is measured after per-entry rounding. Policy reductions are intentional commercial terms. The read requires current authority for every worker in the selected version and uses its fixed membership, including when later work has been valued.

### Project allocations and period actuals

WOS-COM-005 and WOS-RPT-003. Select **Compare project budgets and actuals** on a retained period. Each row links the project budget source referenced by the approved work to the hours, billable value and labor cost for the matching valuations. The allocation covers the entire project. Actuals cover only contributing entries in the selected version. Current worker scope must cover the entire retained period. The report reads immutable project bindings, commercial terms and valuation membership. It does not forecast remaining cost or infer a separate cost budget.

### Approved work under amended terms

WOS-COM-005, WOS-COM-006 and WOS-COM-014. Migration 075 validates each project, engagement and contract reference against the activation terms or the named, effective amendment for that entity. All three references must identify one T&M contract version in the engagement currency covering the work date. A partial adoption prevents valuation until qualifying work evidence exists. The snapshot retains amendment IDs and the adopted rate sources. Billing review and invoice evidence link back to that snapshot. A later amendment does not rewrite a saved valuation.

The real PostgreSQL/browser journeys cover amendment adoption at all three levels, valuation, the amended project allocation, independent billing eligibility and invoice export. Negative checks cover a mixed contract version, an amendment on a different entity and work before the amendment took effect. To suspend creation under amended terms, restore the previous valuation write guard through a forward migration and retain read support for existing evidence.

### Staged valuation policy publication

WOS-COM-014, WOS-INT-002 and WOS-APR-001/002/003/006. Migration 154 adds opt-in review per governed T&M engagement before publishing a version of the existing valuation policy. Use the scoped engagement owner and a current account and held role linked to that worker. Retain the prior policy ID, exact proposed definition, effective date and reason. Existing valuation authority applies to policy publication. Reviewers need explicit eligibility to decide and the existing authority to read the proposal.

The pre-submission notice goes to the proposer and engagement owner. Each named independent reviewer receives an action notice when their stage begins. A rejection commits together with the required correction notices. Once approved, the proposer publishes through the existing policy writer. A database guard verifies the exact current proposal and its stage history. The policy continues to resolve by work date. Retained valuations still reference their original policies. Engagements without an effective review policy use the existing command.

Acceptance covers direct-write refusal while configured, a populated upgrade and replay, stale source and role changes, independent sequential decisions, atomic notice recovery, effective policy selection by work date, historical valuation receipts and the work inbox. Use a disposable PostgreSQL database and a real Chromium journey. Rehearse application rollback with the migration and review ledger retained.

[PostgreSQL acceptance](../../tests/tm-valuation-policy-review-postgres-smoke.mjs) · [Chromium journey](../../tests/tm-valuation-policy-review-browser-smoke.mjs) · [Operations and rollback](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#tm-valuation-policy-publication-reviews)
