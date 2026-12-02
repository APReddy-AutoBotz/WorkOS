# WorkOS Requirements Traceability

WOS-APR-004/005/006, WOS-IAM-005, WOS-CORE-005 and WOS-INT-002. Migration 158 binds prospective commercial delegation to exact budget, purchase-order release, contract-term and T&M valuation review policies. The budget fixture exercises historical exclusion, exact-policy refusal, overlap, delegated inbox acknowledgement, a recorded decision and revocation. The purchase-order, contract-term and T&M fixtures verify the source-specific decision and retained binding. [Budget PostgreSQL](../../tests/budget-approval-postgres-smoke.mjs), [purchase-order PostgreSQL](../../tests/purchase-order-release-review-postgres-smoke.mjs), [contract terms PostgreSQL](../../tests/contract-term-review-postgres-smoke.mjs), [T&M policy PostgreSQL](../../tests/tm-valuation-policy-review-postgres-smoke.mjs), and [budget Chromium](../../tests/budget-approval-journey-browser-smoke.mjs).

WOS-APR-005 and WOS-INT-002. The work inbox validates and acknowledges material assignment, assignment creation and leave reminders alongside ordinary approval notifications. The [client contract](../../tests/work-approval-service-smoke.mjs) checks valid mixed receipts and rejects malformed reminders. Run the [deadline fixture](../../tests/assignment-leave-stage-deadlines.mjs) with `--browser` to exercise delivery and each acknowledgement in Chromium against disposable PostgreSQL.

WOS-APR-005, WOS-INT-002/003, WOS-IAM-005 and WOS-CORE-005. Migration 156 adds opt-in stage deadlines to engagement and project budgets, purchase-order releases, contract terms and T&M policy publication. Migration 157 adds optional reminders and mandatory in-app notices for opted-in overdue stages, prospective escalation roles, bounded retries, delivery attempts and scoped acknowledgements. A pending stage uses its recorded opening transition and pinned policy version. The overdue filter applies scope and deadline before the list limit. Policy audit retains the changed duration, recipient and template digest. Evidence covers timing, source visibility, recipient deduplication, localized text, refusal and acknowledgement. [Budget PostgreSQL](../../tests/budget-approval-postgres-smoke.mjs), [purchase-order PostgreSQL](../../tests/purchase-order-release-review-postgres-smoke.mjs), [contract terms PostgreSQL](../../tests/contract-term-review-postgres-smoke.mjs), [T&M policy PostgreSQL](../../tests/tm-valuation-policy-review-postgres-smoke.mjs), and [budget Chromium](../../tests/budget-approval-journey-browser-smoke.mjs).

WOS-INT-002/003/004/005, WOS-CORE-005, WOS-OPS-006 and WOS-NFR-OBS-002. [Provider degradation alerts](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#provider-degradation-alerts) use observed Graph Email, Graph Teams, and HTTPS finance failures in the selected legal entity. Migration 149 stores prospective policies, incidents, mandatory recipient and read evidence, the pinned alert destination, retries, and recovery. The [scoped Chromium journey](../../tests/integration-alert-journey.mjs) checks real Graph failure attribution, mandatory recipients, scope and adoption refusals, a single alert per continuing breach, recovery, acknowledged delivery and destination fencing. The [finance journey](../../tests/invoice-export-notification-journey-postgres-smoke.mjs) checks unconfirmed and rejected deliveries against the retained provider destination. The [route contract](../../tests/integration-alert-transport-smoke.mjs) checks the bounded HTTPS receipt.

WOS-ENG-004 and WOS-IAM-005. Closure inspection includes approved managed-service fixed-period reviews on the contract and accepted unit receipts on the contract or selected engagement. Currency totals for unit receipts use the same calculation as the registration preview. The [PostgreSQL and browser journey](../../tests/commercial-drafting-journey-browser-smoke.mjs) verifies the amounts, access boundaries, removal after issuance and exclusion of rejected and unpriced evidence.

WOS-ENG-004 and WOS-IAM-005. Retainer contract closure inspection totals the latest approved, unregistered statements by currency for reviewers with contract-wide worker visibility and retainer billing access. The [retainer registration journey](../../tests/commercial-drafting-journey-browser-smoke.mjs) verifies the retained amount, worker and entity restrictions, persistence after an unsuccessful registration, and removal after successful registration.

WOS-CORE-005, WOS-GOV-002 and WOS-NFR-REL-003. The [notification settings PostgreSQL and Chromium journey](../../tests/notification-diagnostics-browser-smoke.mjs) checks deployment template updates by natural key, the sequence of scoped preference changes under concurrent saves, server-authored actor and role, scope denial and rollback when audit persistence fails. At each navigation the browser evidence matches the selected organization and legal entity before checking the returned rows and sanitized payload.

WOS-RPT-006, WOS-CORE-005, WOS-GOV-002 and WOS-IAM-005. The [audit CSV Chromium and PostgreSQL journey](../../tests/import-audit-journey-browser-smoke.mjs) verifies Audit Trail and Full Traceability downloads, independent export permission, actor and scope attribution, file digest and rollback of export receipts and history on audit failure.

WOS-INT-001/004/005 and WOS-NFR-REL-004. Email and Teams share explicit Graph and deterministic mock adapters. Integration Health uses the same supported modes and credential checks as delivery. The [adapter tests](../../tests/notification-providers-smoke.mjs) exercise request handling, timeout configuration and safe provider failures. The [notification diagnostics journey](../../tests/notification-diagnostics-browser-smoke.mjs) verifies Graph mail acceptance and refusal, Teams recipient scope, retained in-app delivery after an external failure, and an unsupported provider reported as unavailable.

WOS-OPS-007 and WOS-NFR-SEC-011. The deployment dependency audit uses the locked React Router DOM and React Router packages at 7.18.7. The patch update addresses the reported upstream advisories while retaining the existing `npm audit --audit-level=high` release gate.

WOS-CORE-005, WOS-GOV-002/004 and WOS-NFR-PRV-002. The [migration and API journey](../../tests/migration-runner-smoke.mjs) checks that a Teams mapping update records the actor, active role, source, status change, and identity-field change flags under a stable opaque reference. It also checks cross-scope refusal, existing mapping upgrades, and rollback when the audit write fails.

WOS-CORE-005 and WOS-ORG-003. Creating an effective-dated organization catalog version records any change to the predecessor's end date in the same scoped audit operation as the new version. The [settings audit PostgreSQL journey](../../tests/settings-audit-postgres-smoke.mjs) checks both API aliases, scope and permission refusals, concurrent publication and rollback when the closure audit fails.

WOS-CORE-004/005 and WOS-ORG-008. Working calendar and holiday revisions record the predecessor's changed end date beside the new version under the same scoped operation ID. The [settings audit PostgreSQL journey](../../tests/settings-audit-postgres-smoke.mjs) checks all three calendar applicability types, the historical date boundary, both API aliases, scope denial and rollback when the publication audit fails.

WOS-CORE-004/005, WOS-ORG-001 and WOS-ORG-006. Organization profile and terminology publications audit the predecessor's exact end-date change at organization scope. Profile audit payloads record the version's name and live organization name separately. The settings audit and date suites check organization ownership, rollback on publication audit failure and date parity across three time zones. [Settings audit acceptance](../../tests/settings-audit-postgres-smoke.mjs) · [Profile dates](../../tests/organization-profile-date-smoke.mjs) · [Terminology dates](../../tests/terminology-date-smoke.mjs)

WOS-CORE-004/005 and WOS-ORG-002. Legal-entity profile publication records the predecessor's changed end date under the same operation ID as the successor. The closure receipt carries the profile ID and effective dates. The [settings audit PostgreSQL journey](../../tests/settings-audit-postgres-smoke.mjs) checks selected-entity visibility, rollback on publication audit failure, scheduled authority, and the inclusive UTC end-date boundary in an Asia/Kolkata API process.

WOS-CORE-004/005, WOS-IAM-005 and WOS-WKF-006. The organization setup worker transition checks the active role's worker relationship again after taking the worker lock. Replay and history writes use the exact legal entity. Predecessor closure and publication share an audit operation and record the history ID, dates and status. The [setup PostgreSQL journey](../../tests/setup-read-boundaries-postgres-smoke.mjs) verifies both API aliases, a relationship change while the write waits, scoped replay and rollback on audit failure.

WOS-CORE-004/005 and WOS-WKF-006. Employee save, deactivation and Employee Master import record superseded worker history under the same audit operation as the employee mutation. Import closure evidence retains its batch and source reference. The [protected identity PostgreSQL journey](../../tests/protected-identity-administration-postgres-smoke.mjs) verifies both import aliases, exit and reactivation dates, terminal replay, linked identity state and atomic rollback in an Asia/Kolkata API process.

WOS-IAM-005, WOS-RES-004 and WOS-RPT-001. The [resource planning PostgreSQL journey](../../tests/native-forecast-postgres-smoke.mjs) compares team-lead and administrator visibility for a shared worker. The [planning browser journey](../../tests/planning-signals-browser-smoke.mjs) verifies how unavailable load and project count appear.

WOS-RPT-002 and WOS-RES-004 count distinct projects per worker across utilization reports, workforce records and planning detail. The [PostgreSQL forecast journey](../../tests/native-forecast-postgres-smoke.mjs) reconciles three active assignments on one project to one project and their combined utilization.

WOS-RPT-001 and WOS-RES-004 use the same daily assignment calculation for the dashboard client distribution and worker forecast. The [PostgreSQL journey](../../tests/native-forecast-postgres-smoke.mjs) checks dated quantities and access. The [dashboard browser journey](../../tests/data-quality-export-browser-smoke.mjs) checks date selection and revocation. The report is read-only and requires no migration.

WOS-IAM-005 and WOS-INT-002. Dashboard submission review selects a scoped Weekly reporting period by date. A clean draft still requires submission. Earlier weeks, records in another legal entity and workers outside the report scope do not determine the result. An authorized operator can inspect the existing deadline notice policy and record an evaluation for the selected worker and period. [Dashboard PostgreSQL and browser journey](../../tests/data-quality-export-browser-smoke.mjs)

## Closure inspection and data scope

WOS-ENG-004 and WOS-IAM-005 have verified coverage for the following questions a reviewer can answer before closing a contract, engagement or project.

| Review question | Verified behavior | Evidence |
| --- | --- | --- |
| Which registered items still await billing confirmation? | Milestone and contract charges and credits remain visible until the current invoice has a matching confirmation. T&M totals also apply worker, batch and project visibility. | [Milestones #453](https://github.com/APReddy-AutoBotz/WorkOS/pull/453), [contract charges #454](https://github.com/APReddy-AutoBotz/WorkOS/pull/454), [T&M #455](https://github.com/APReddy-AutoBotz/WorkOS/pull/455) |
| Which approved T&M entries have yet to reach the register? | The reviewer sees separate counts for work awaiting valuation and valued work awaiting registration. Registering an entry removes it from the second count. | [PR #456](https://github.com/APReddy-AutoBotz/WorkOS/pull/456), [PostgreSQL reconciliation journey](../../tests/billing-reconciliation-postgres-smoke.mjs) |
| Which workforce records can this reviewer see? | Assignment and unfinished work counts use the allocation and timesheet list scopes. Pending timesheet approvals use the inbox scope. Missing source permission displays an access message. Multiple project lines on one sheet count as one pending approval. | [PR #457](https://github.com/APReddy-AutoBotz/WorkOS/pull/457), [database and API journey](../../tests/commercial-lifecycle-postgres-smoke.mjs) |
| Which assignment proposals still await approval? | New assignments count before an allocation exists. Creation and material change proposals count once until rejection or final approval. Worker and project scope both apply. | [PR #458](https://github.com/APReddy-AutoBotz/WorkOS/pull/458), [two-stage assignment journey](../../tests/assignment-creation-postgres-smoke.mjs), [hosted checks](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46275384121) |
| What has the contract committed or consumed against released purchase orders? | Finance can inspect committed, consumed and remaining amounts by currency. All three closure levels show the contract totals. Confirmation transfers a reservation to consumption while leaving the remaining balance unchanged. | [Purchase order commitment and confirmation journey](../../tests/support/fixed-fee-approval-journey.mjs), [scope and permission checks](../../tests/commercial-lifecycle-postgres-smoke.mjs) |
| Which fixed-fee installments still await registration? | At contract level the adopted schedule shows due and future counts and exact amounts separately. Prior registrations carry across versions by installment number. A missing or unverifiable schedule remains unavailable. | [Schedule and registration journey](../../tests/commercial-drafting-journey-browser-smoke.mjs) |

Terminal closure remains open. A zero count covers the viewer’s records. Acceptance still requires evidence for outstanding obligations across engagement models and reconciliation of balances beyond released purchase orders. [Workforce acceptance issue](https://github.com/APReddy-AutoBotz/WorkOS/issues/6)

## Platform, reporting and approval evidence

WOS-NFR-REL-009. Managed shutdown drains admitted HTTP requests and active worker runs before releasing both database pools. [Shutdown ordering checks](../../tests/runtime-shutdown.test.mjs) · [Production signal check](../../tests/production-identity-smoke.mjs)

WOS-RPT-005/006 and WOS-CORE-005. Data Quality CSV exports use a fresh scoped snapshot and commit a server-authored audit record before releasing the file. [PostgreSQL/API verification](../../tests/support/data-quality-export.mjs)

WOS-INT-001/003/004/005 worklog intake merged in [PR #428](https://github.com/APReddy-AutoBotz/WorkOS/pull/428). The existing versioned and legacy routes share the CSV provider. Readiness and latest applied-batch counts use the authorized integration health view. The [PostgreSQL source identity suite](../../tests/work-source-identity-postgres-smoke.mjs) exercises disabled intake, readback, conflicting key reuse and recovery. [Work-package acceptance criteria](../tasks/WOS-07-WORKLOG-IMPORT-PROVIDER.md)

WOS-APR-005 and WOS-INT-002 localized overdue notifications merged in [PR #421](https://github.com/APReddy-AutoBotz/WorkOS/pull/421) at `909a139d`. Migration 141 uses the pinned assignment or leave policy as the custom template version and retains the rendered receipt. The [deadline suite](../../tests/assignment-leave-stage-deadlines.mjs) checks literal substitution and preservation of populated delivery evidence. Commercial and invoice delegation and escalation have separate acceptance criteria tracked in the [approval workstream](https://github.com/APReddy-AutoBotz/WorkOS/issues/7#issuecomment-7257726566).

WOS-APR-005 and WOS-CORE-005 invoice batch stage deadlines use migration 143 and the scoped [invoice approval browser journey](../../tests/invoice-batch-approval-journey-browser-smoke.mjs). The journey configures a one-minute stage, checks the observed overdue filter and source scope, and verifies the scoped configuration audit for adding and removing the duration. It also verifies that advancing or closing the stage removes the old deadline from the queue. The [PostgreSQL review suite](../../tests/invoice-batch-approval-postgres-smoke.mjs) checks permitted durations and preserves the stored untimed review, policy and occupancy during upgrade and replay.

WOS-APR-005, WOS-INT-002 and WOS-CORE-005 use migration 144 and the existing invoice browser and PostgreSQL journeys for in-app reminders and overdue escalation. The worker uses the retained action and policy, records scoped delivery attempts, and verifies source access before sending the reminder or complete overdue recipient group. The journey checks the real reminder and overdue boundaries, retries after a scope refusal, locale, separate acknowledgements, configuration audit and denial of an escalation account's decision.

WOS-APR-005 assignment and leave escalation merged in [PR #420](https://github.com/APReddy-AutoBotz/WorkOS/pull/420) at `32615235` after [all four checks passed](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46147557727). It uses migration 140, the scheduled approval worker and scoped delivery history. The [stage deadline suite](../../tests/assignment-leave-stage-deadlines.mjs) exercises a late decision, competing collectors, overlapping recipients, unavailable escalation accounts, retry backoff and separate acknowledgements.

WOS-APR-005 overdue reporting merged in [PR #419](https://github.com/APReddy-AutoBotz/WorkOS/pull/419) at `7a0f3cac` with all four checks passing. It uses migration 139 and the current assignment and leave approval queues. [The PostgreSQL/API suite](../../tests/assignment-leave-stage-deadlines.mjs) exercises each queue before expiry, after expiry, after advancing and after closing the instance.

WOS-APR-005 assignment and leave advance reminders merged in [PR #418](https://github.com/APReddy-AutoBotz/WorkOS/pull/418) at `b33dac43` after all four hosted checks passed. Migration 138 links each delivery to its pinned action recipient and retains acknowledgement separately. See the real-clock, concurrent collector and API checks in [the stage timing suite](../../tests/assignment-leave-stage-deadlines.mjs).

WOS-00F invoice approval finality, WOS-APR-006 and WOS-INV-002. The [approval suite](../../tests/invoice-batch-approval-postgres-smoke.mjs) covers cancellation. The [billing confirmation suite](../../tests/invoice-billing-confirmation-postgres-smoke.mjs) covers approved, exported and confirmed batches. Both exercise the retained requester withdrawing the same review concurrently and repeating the request. They compare approval, membership, occupancy, export and confirmation evidence across the refusal.

WOS-COM-007/012/015. The [project cost browser journey](../../tests/support/project-cost-journey.mjs) checks separate preparer and reviewer sessions, pending and approved costs, live gross margin, the prior forecast and the newly retained forecast.

WOS-IAM-003/005/006. Permission management requires the active Admin role. The [PostgreSQL regression](../../tests/settings-audit-postgres-smoke.mjs) checks a retained grant while another role is active and loss of administrator authority while a write is queued. The [permission settings test](../../tests/dynamic-permissions-smoke.mjs) checks the navigation decision.

WOS-CORE-005. The [deployment setup audit test](../../tests/settings-audit-postgres-smoke.mjs) exercises two administrators saving the same new role permission, catalog item and country director, then verifies creation, predecessor values and actor attribution. The same test verifies concurrent individual grants, confirmation audit evidence and a new grant identity after revocation.

WOS-CORE-005. The [settings audit regression](../../tests/settings-audit-postgres-smoke.mjs) verifies competing deployment settings saves, per-request results, scoped permission denial and atomic rollback when audit persistence fails.

WOS-TIM-011/012. The [PostgreSQL import suite](../../tests/work-source-identity-postgres-smoke.mjs) compares the saved header and entries before and after malformed and mixed-status companion rows. It covers both API versions, employee ID aliases and partial success for an independent worker. The [browser journey](../../tests/work-source-identity-journey-browser-smoke.mjs) verifies preflight also withholds the companion rows.

WOS-TIM-003 and WOS-TIM-011. The [work import database suite](../../tests/work-source-identity-postgres-smoke.mjs) exercises malformed billability across project, allocation and work imports. The [CSV browser journey](../../tests/work-source-identity-journey-browser-smoke.mjs) covers the upload error and subsequent valid preview.

WOS-WKF-007. The [employee browser journey](../../tests/own-work-planning-journey-browser-smoke.mjs) opens a previous week directly from its draft and rejection actions, submits the correction and checks that the correction action disappears after approval.

WOS-RPT-001/002. The [database regression](../../tests/native-forecast-postgres-smoke.mjs) covers missing, positive and zero approved actuals, and the [overview browser check](../../tests/utilization-reports-browser-smoke.mjs) verifies that workers missing approved evidence stay out of current exceptions.

WOS-RPT-001/002. The [forecast database regression](../../tests/native-forecast-postgres-smoke.mjs) checks the approved-week cutoff across four report endpoints, including an intervening submitted week and a forecast horizon that extends past the cutoff.

WOS-WKF-003/005. [Annual availability acceptance](../../tests/annual-planning-availability-postgres-smoke.mjs) covers employee scope, holiday and leave overlap across calendar years, a leap year, a part-time profile change and incomplete portfolio evidence. The [planning browser test](../../tests/planning-signals-browser-smoke.mjs) distinguishes confirmed zero hours from unavailable hours.

WOS-NFR-PERF-003. The annual report test reads 250 independently configured workers through the scoped API, verifies all 250 hour totals and enforces the five-second dashboard target for that request.

WOS-RES-006. The [planning signals browser journey](../../tests/planning-signals-browser-smoke.mjs) verifies roll-offs from day zero through day 45, exclusion of earlier and later endings, chronological highlights, and the second page of matching workers. The API and the test-mode report use the same date rule as the planning workspace.

WOS-RES-005 and WOS-RES-008. The [assignment creation PostgreSQL journey](../../tests/assignment-creation-postgres-smoke.mjs) reads the worker forecast before submission, after submission, after first-stage approval and after final approval. It checks the hours contributed by a future one-day assignment and the eligible capacity denominator.

WOS-INV-003 and WOS-INV-008. The milestone invoice client regression verifies a two-line export with distinct case-sensitive milestone IDs and independently rejects repeated milestones, lines, items and events at generation and download.

WOS-INV-003 and WOS-INV-008. The invoice CSV service regression checks each T&M lineage identity independently on rendering and verified download, including repeated UUIDs with different casing, valid two-line totals and a matching checksum.

WOS-RES-006. The [PostgreSQL report journey](../../tests/native-forecast-postgres-smoke.mjs) checks explicit zero thresholds against worker bands, bench counts and the resource planning flags. It also checks report defaults when threshold settings are absent.

The [planned utilization browser journey](../../tests/planned-utilization-browser-smoke.mjs) checks the displayed filters and matching workers when a buyer selects 65% and 125% as the band limits. Workers exactly at either limit stay in the middle band.

WOS-INV-006. The populated milestone upgrade journey starts the API with a configured finance adapter and verifies that existing invoice batches can be inspected before provider tables are installed. It checks retained artifact bytes, billing confirmation and occupancy after migration.

WOS-INV-006 and WOS-NFR-REL-004. The finance provider receipt test covers declared and streamed response sizes on delivery and lookup, including retry with the same operation and acceptance at the size limit.

WOS-CORE-004 and WOS-COM-007. The project cost register evaluates effective project dates for the selector and keeps project labels available for historical entries. The fixed-fee PostgreSQL journey checks the start boundary, a prior date and a future incurred date.

WOS-RPT-002. The forecast browser journey verifies dated project allocation counts at each horizon, percentage-point excess, measured zero demand and missing capacity.

WOS-RPT-002 and WOS-RPT-006. The compatibility forecast reader validates the report horizon and source date. The forecast browser journey checks complete checkpoint dates, UTC roll-off boundaries and dated export rows with a different local clock.

WOS-RPT-002 and WOS-RPT-005. The actual utilization browser journey verifies missing-worker drilldown, paging, status-filter independence and weekly coverage restricted to distinct eligible workers.

WOS-RPT-002 and WOS-RPT-006. The compatibility utilization report distinguishes approved zero billable hours from unapproved work or unavailable weekly capacity. Its global CSV uses the same inclusion rule. Weekly plan gaps require matching worker coverage. The actual utilization browser journey verifies both rendered and exported results.

WOS-OPS-001. The Dockerfile and Compose deployment use digest-pinned upstream inputs. The container input test verifies build/runtime sharing and PostgreSQL parity with CI. Initial digests were observed in [main validation](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/45273167876).

WOS-RPT-004 and WOS-INT-002. The commercial amendment PostgreSQL/browser journey adopts a signed managed-service margin threshold and verifies its approved history. Mandatory notice delivery remains open.

WOS-OPS-008 and WOS-NFR-RELSE-002. CI exports the tested image by immutable image ID, compares the OCI source label with the checkout, inventories installed runtime npm and OS packages, verifies SHA-256 checksums and retains the bundle for download.

WOS-RPT-004 / WOS-COM-015. The managed-service margin portfolio compares the latest visible retained engagement-month version with an entered threshold. PostgreSQL and browser journeys cover retention, missing evidence, pagination boundaries and current financial authority.

WOS-COM-009 — Retainer contract periods retain inclusive dates, included hours and exact base fees. API and browser tests cover creation, version history, overlapping dates, model restrictions and scoped reads. The retainer consumption PostgreSQL journey covers multi-stage approval, exact hour sums, service periods, historical version attribution and worker scope. Migration 082e, the commercial drafting browser and PostgreSQL journeys, and exact-decimal balance cases cover explicit capacity policy, carry-forward, expiry, over-capacity hours and entity-wide visibility. Migration 082f and the retainer PostgreSQL and browser journeys cover versioned overage terms, permission and scope denial, currency matching, adopted-source lineage, exact multiplication, and fail-closed ambiguity. Migration 082g and the retainer API and browser journeys cover versioned currency precision, component rounding, ties, full-period effective dates and the resulting period total. Migration 082h and PostgreSQL/browser journeys cover source reconciliation, close-date enforcement, stale commands, immutable statement history, scoped access and retry-safe audit. Migration 082i and the commercial drafting browser journey cover independent statement decisions, shared worker identity, changed links, stale versions, rejection, re-preparation and idempotent decisions. Migration 082j implements WOS-INV-001 retainer registration. The commercial drafting journey exercises the grant, approved statement and review, historical engagement coverage, register receipt and matching retry. Migration 082k covers WOS-INV-002 and WOS-INV-003 retainer drafts, immutable line evidence, source-specific access and one active reservation per register item. Under WOS-INV-005, WOS-INV-006 and WOS-APR-006, migration 082l and the commercial drafting browser journey cover retainer invoice review, independent named stages, stale worker links, withdrawal, rejection and approval. Migration 082m and the commercial drafting journey cover WOS-INV-007 retainer CSV export, approval pins, source-specific schema, unchanged retry bytes and access controls. Migration 082n and the commercial drafting browser journey cover WOS-INV-005 through WOS-INV-008 for manual retainer billing confirmation, current authorization, immutable receipts, rollback and replay. Migration 082o and the commercial drafting journey cover WOS-INV-007/008 retainer full-line reversal intake and independent staged decisions with pinned workforce identities. Migration 082p and the commercial drafting browser journey cover WOS-INV-003/005/006/007/008 for full retainer credit issuance, reservation, independent batch approval, linked export, exact totals, rollback and replay.

WOS-COM-008 and WOS-INV-001 — The milestone browser and PostgreSQL journey verifies that switching between milestones with different amounts clears the acceptance evidence and ownership inputs and disables submission.

WOS-COM-003 and WOS-INV-001 — T&M billing preparers and reviewers can inspect a retained valuation’s work, rate and commercial references. The PostgreSQL browser journey checks both views against the scoped source response and verifies that switching snapshots clears the review draft.

WOS-COM-008 and WOS-INV-001 — Milestone review cancellation checks the inspected decision sequence. The real browser and PostgreSQL journey verifies stale-stage refusal, current-stage cancellation, read-only recovery and approved-unbilled register totals.

WOS-COM-001, WOS-COM-002 and WOS-COM-014 — Rate review cancellations are bound to the inspected stage. The browser journey verifies that an obsolete cancellation cannot interrupt subsequent approval and adoption.

WOS-COM-014 and WOS-INV-001 — T&M billing cancellation checks the inspected decision sequence under the review lock. API and browser regressions verify a stale cancellation leaves the next approval stage and register intact.

WOS-COM-003 and WOS-COM-006 — Adopted-rate ties return two scoped candidate IDs at the highest priority. PostgreSQL, service and browser checks cover the evidence and absence of a selected source.

WOS-COM-001–003 — The rate adoption browser journey compares the inspected adoption receipt with the original persisted decision and checks the resolved source binding, version, UTC effective range and priority.

WOS-NFR-PERF-005 and WOS-NFR-SEC-004 — billing and cost candidate history uses bounded pages with a source-scoped version cursor. The rate-candidate browser/API journey checks navigation, concurrent insertion, source mismatch and denied access.

WOS-NFR-PERF-001/002/003/008 — the Standard-profile release check measures 90 staged submissions, 90 first-stage decisions and 90 final decisions with concurrent employee reads and scoped reports. PostgreSQL assertions verify intermediate and final source state, independent actors and notification recipients.

WOS-NFR-SEC-004, WOS-NFR-PERF-001/002/008 — the direct-report review list and retained history require team-lead approval access and a current reporting relationship in the selected entity. Browser and PostgreSQL tests cover correction history, reassignment, permission revocation and 90 reviewed-version decisions under Standard-profile load.

WOS-NFR-SEC-004 and WOS-NFR-UX-006 — the approval desk pins each decision to its reviewed work version. The browser/PostgreSQL journey rejects a delayed approval and rejection after resubmission and checks the retained source, decision and audit records.

WOS-NFR-UX-006 and WOS-NFR-OBS-005 — bulk timesheet approval previews the filtered selection, validates decisions individually via the approval API and reads back each current status. The approval browser journey covers cancellation, partial completion, lost responses, repeated confirmation and unavailable readback.

WOS-NFR-SEC-004 — timesheet approval binds single and bulk decisions to the loaded account, role and organization scope. The browser/API/PostgreSQL journey verifies that a stale rejection sends no request and that a late acknowledgement cannot repopulate a closed view.

WOS-NFR-PERF-006 — Timesheet Ops Export formats filtered entries in bounded batches. `test:timesheet-export-browser` exercises browser input during a 10,000-entry export, CSV row integrity and cancellation on scope switch. Server-side export isolation remains a separate release criterion.

WOS-OPS-006 and WOS-NFR-OBS-003/006 — delivery monitoring covers pending invoice-alert depth and age, integration and notification failures, and invoice-notice persistence and production failures. `test:delivery-health` checks the PostgreSQL snapshot, minimal grants and unavailable-schema behavior. Invoice export failure and recovery journeys cover nonempty queue and failure readings.

WOS-OPS-006 and WOS-NFR-OBS-003. Commercial notice monitoring reports four queue depths, retry counts and overdue age from one database snapshot. [Restricted-reader checks](../../tests/delivery-health-postgres.mjs) · [Purchase-order delivery recovery](../../tests/support/purchase-order-risk-delivery.mjs)

PR-007D integration correction (WOS-CTR-003, WOS-CORE-003/005, WOS-NFR-SEC-004/005): amendment authority is discoverable and explicitly configurable through the server permission catalog, with no default grants. Real PostgreSQL/API regression evidence covers denied enrollment, role and individual grant/revoke behavior and actor-attributed permission history without term adoption. See the governed-amendments task receipt for executed results and remaining acceptance gates.

### WOS-APR-006 reviewer comments

The shared approval inbox and team leave calendar send the reviewer’s entered rejection reason. The existing legacy approval browser journey checks that blank input leaves the record pending and the entered comment reaches PostgreSQL. The two journeys also verify the reason in Approval History and on the worker’s own leave request after reload. The approval journey also verifies that a Teams rejection without a reason leaves the link usable and that retry stores the entered comment.

## WOS03 current-main integration candidate

Bootstrap hygiene follow-up: the integration candidate replaces static synthetic test credentials with ephemeral values, preserves malformed-input and redaction assertions, and fixes Windows file-URL conversion in scanner self-tests. The unchanged scanner passes240 files and all adversarial fixtures; required CI now runs both on an Ubuntu24.04 validation runner compatible with the locked browser. The prior30-finding checkpoint and Ubuntu26.04 installation failure remain recorded in the integration task. Fresh hosted acceptance is still required.

WOS-CORE-003/005 and WOS-GOV-001/002/004: [PR41 integration acceptance](../tasks/WOS-03-INTEGRATION-ACCEPTANCE.md) reconciles the existing modular/API/audit package with accepted main documentation and dependency repairs. Existing real import-to-audit browser/API/PostgreSQL tests are brought forward from PR50's later stack to test the actual combined candidate. Fresh install and pre-journey unit/type/lint checks pass; combined journey, remaining runtime checks, current-head hosted acceptance and review remain pending. This does not close configurable retention, buyer authentication, deployment or full release gates.

**Status:** Blueprint mapping; PR/test/evidence columns are populated as implementation proceeds.  
**Authoritative requirements:** `PRODUCT_REQUIREMENTS.md` and `NON_FUNCTIONAL_REQUIREMENTS.md`

## Current product-direction refresh

WOS-GOV-005: [current product-direction task](../tasks/WOS-00-CURRENT-PRODUCT-DIRECTION.md) reconciles README, vision, roadmap, provenance and current status to observed GitHub main/draft evidence. This is documentation traceability, not acceptance of the runtime requirements described by the vision. The [retained-authority clarification](../tasks/WOS-00-RETAINED-REQUIREMENTS-AUTHORITY.md) preserves the legacy text while identifying current requirements and blocking-review authority. The prior status report is retained as dated historical evidence.

## 1. Traceability rules

WOS-NFR-SEC-011 and WOS-GOV-005: [main dependency audit repair](../tasks/WOS-03-MAIN-DEPENDENCY-REPAIR.md) updates advisory-affected locked dependencies and adds negative parser, proxy-scope and application-schema regression evidence. This prerequisite does not accept the unmerged feature stack.

Every accepted requirement must link to:

1. Governing requirement ID.
2. Work package and GitHub issue/task.
3. Pull request and exact accepted commit.
4. Automated tests.
5. Manual/browser/migration/security evidence where applicable.
6. Release containing the accepted capability.

A requirement cannot be marked accepted from a PR description or implementation-agent summary alone.

## 2. Domain-to-workstream mapping

| Requirement range | Primary planned PRs | Required evidence class | State |
|---|---|---|---|
| WOS-CORE-001, 006–007 | PR-003 | Configurable branding/terminology, demo-production separation and forbidden-term evidence | Blueprint |
| WOS-CORE-002 | PR-004 | Organization/legal-entity ownership, setup and cross-scope evidence | Blueprint |
| WOS-CORE-003 | PR-006 | Modular-monolith, versioned API and compatibility evidence | Partial; WOS-03B pilot in progress; completion evidence pending |
| WOS-CORE-004 | PR-004, 007–012 | Effective dates, historical versions, immutable history and controlled corrections | Blueprint |
| WOS-CORE-005 | PR-006 through PR-014 | Common and module-specific production-mutation/audit evidence. [Role switch audit and retry](../../tests/current-role-authority-postgres-smoke.mjs) covers the previous role, selected role and session issuance after audit persistence. [Production identity acceptance](../../tests/production-identity-smoke.mjs) covers deferred login audit failure and recovery. | Partial; WOS-03B shared writer and authoritative organization/legal-entity/deployment mutation ownership are in progress; module coverage remains open |
| WOS-CORE-008 | PR-010 through PR-013 | Decimal-safe deterministic calculations, immutable evidence and reconciliation | Blueprint |
| WOS-ORG-001–010 | PR-004 | Fresh/upgrade migrations, organization-scoped uniqueness across effective identifier ranges (including concurrency), scope negatives and guided-setup journeys | Not started |
| WOS-IAM-001–010 | PR-003, 004, 006, 014 | Mandatory configured production OIDC/named accounts, fail-closed startup/authentication for missing/invalid/unavailable identity configuration, non-production/demo-only local/shared identities, session and authorization evidence | Not started |
| WOS-WKF-001–002, 006 | PR-004 | Worker migration, relationship/lifecycle dependencies and scoped administration | Not started |
| WOS-WKF-003–005, 007–008 | PR-008 | Capacity, skills, single-count leave, self-service and scoped workforce views | Not started |
| WOS-CLI-001–002 | PR-007 | Scoped client master, customer billing profiles and parent links; PR-007C subset below | Draft development; terminal lifecycle remains unavailable |
| WOS-CTR-001–003 | PR-007, 010 | Contract/PO effective-date and lifecycle; PR-007A drafting and PR-007B lifecycle subsets below | Draft development; not accepted |
| WOS-ENG-001–005 | PR-007 | Engagement validation, migration and browser evidence; PR-007A drafting and PR-007B lifecycle subsets below | Draft development; bounded lifecycle/projects implemented, amendments/closure remainder open |
| WOS-RES-001–009 | PR-004, 008, 009 | Assignment, capacity, over-allocation, approval and history | Not started |
| WOS-TIM-001–012 | PR-008, 009 | Daily/weekly capture, policy, correction, duplicate and lock evidence | Not started |
| WOS-APR-001–008 | PR-009 | State machine, delegation, SLA, bulk decisions, locks, shared approval notification events and one-action-event-per-transition evidence | Not started |
| WOS-COM-001–015 | PR-010, 011 | Financial vectors, confidentiality, snapshots, fixed-fee non-statutory earned-management fail-closed behavior and reconciliation | Not started |
| WOS-INV-001–008 | PR-012 | Source eligibility, one-to-one approved-unbilled register, direct-bypass rejection, database-unique current occupancy with same-batch/cross-batch/concurrent/idempotency/route/split-line vectors, cancellation/re-batching, permanent final occupancy, Approved-only provider/CSV acceptance, corrections and source-to-export reconciliation | In progress. Finance browser reservation, delivery, reload, receipt recovery and downstream attestation (WOS-INV-006/007), reviewed correction cancellation (WOS-INV-004/006) and fixed-fee membership replay (WOS-INV-003) are covered by the existing provider and commercial drafting journeys. Gate C remains open. |
| WOS-RPT-001–007 | PR-013 | Scoped reports, leakage/data quality, Approved-only initial finance export, final-state retrieval/status controls and snapshot/event/register/batch/export reconciliation | Not started |
| WOS-INT-001–006 | PR-013, 014 | Thirteen canonical notification events/templates, four policy classes, mutually exclusive generic-pending versus pre-submission/domain-remediation triggers, default relationship recipients, preferences/mandatory decisions, in-app/email/collaboration delivery evidence, idempotency/failure isolation/health, worklog/finance adapters and production identity evidence | Not started |
| WOS-GOV-001–005 | PR-002, 005, 006, 016 | Append-only audit, provenance, export and release traceability | Partial; PR-005 release traceability merged; PR-006 shared audit/provenance seams are in progress; remaining controls stay open |
| WOS-OPS-001–010 | PR-003, 005, 015, 016 | Build/container, mandatory production OIDC environment/startup validation, migration, recovery, monitoring and handover | Partial; PR-005 CI/migration/profile controls merged; recovery and handover remain open |
| WOS-NFR-SEC-001–014 | PR-003, 005, 006, 009, 010, 012, 013, 014, 016 | Threat, mandatory configured production OIDC, no production local/shared fallback, authorization, secure configuration and scan evidence | Partial; PR-005 production configuration and scan controls merged; remaining security controls stay open |
| WOS-NFR-PRV-001–006 | PR-004, 008, 010, 012, 013, 014, 016 | Minimization, sensitive-field scope, retention/anonymization and privacy export | Blueprint |
| WOS-NFR-REL-001–009 | PR-005, 006, 008, 009, 011, 012, 013, 015, 016 | Fail-closed, transaction/idempotency, recovery and exact-head reliability | Partial; PR-005 migration lock/health controls merged; recovery and remaining controls stay open |
| WOS-NFR-PERF-001–008 | PR-006, 008, 011, 012, 013, 015, 016 | Pagination/query review, bounded jobs/exports and Standard-profile performance | Blueprint |
| WOS-NFR-DAT-001–008 | PR-004, 007–013, 016 | Ownership, temporal integrity, precision, constraints, lineage and reconciliation | Blueprint |
| WOS-NFR-MNT-001–008 | PR-002 through PR-016 | Modules, typed contracts, complexity, documentation and maintainability | Partial; WOS-03B conventions and first seams in progress; remaining controls stay open |
| WOS-NFR-DPL-001–007 | PR-003, 005, 015, 016 | Container/environment portability, mandatory production identity configuration, migration and deployment | Partial; PR-005 image/profile/environment controls merged; rollback/recovery remain open |
| WOS-NFR-OBS-001–006 | PR-005, 006, 009, 011, 012, 013, 015, 016 | Correlation, logs, job/integration/notification health and alerts | Partial; PR-005 health/build metadata merged; PR-006 request IDs and safe structured API failure logs are in the initial API pilot; job/integration observability and the remaining OBS controls stay open |
| WOS-NFR-UX-001–006 | PR-003, 004, 008, 009, 012, 013, 016 | Accessibility, responsive journeys, terminology/locale and errors | Blueprint |
| WOS-NFR-CMP-001–004 | PR-003, 004, 006, 008, 013, 014, 016 | Browser/API/version compatibility and provider-neutral contracts | Partial; initial v1 compatibility path is in progress; wider browser/provider evidence remains open |
| WOS-NFR-RELSE-001–005 | PR-002 through PR-016 | Version, changelog, migration/rollback, artifact and release evidence | Blueprint |

The PR-006 selected-scope Audit Trail loading/retry increment addresses a bounded part of WOS-NFR-UX-001/005 and OBS-005 in support of WOS-GOV-002/CORE-005 and the named Auditor read-only evidence journey. Its strict presentation reader preserves API failures rather than reporting empty evidence, retains existing permission/no-scope denial, suppresses late-scope/unmounted responses, clears current details on reload and guards exports until current evidence loads. `test:scoped-audit-history` covers real service error/empty/permission/no-scope behavior, default Dashboard/report-export fallback compatibility and production retry after cached health failure; `test:scoped-audit-browser` covers safe states, keyboard retry, export guards, scope races, unmount and narrow presentation and is added to the existing full CI browser step without removing other gates. These are bounded implementation/test contracts, not full Audit/GOV/UX/WOS-03B/product acceptance. Organization-wide and designation recovery is covered by the separate bounded increment below; deployment/integration recovery is addressed in the separate bounded increment below. Grants, retained audit data, policy and schema are unchanged.

The separate PR-006 organization-auditor recovery increment extends the same bounded UX-001/005 and OBS-005 evidence to designation discovery and designated-organization history. API-only presentation readers distinguish failed reads from successful emptiness and preserve scope-free server authority, effective permission, active-role and explicit per-user/per-organization grant checks. Actor/role, designation generation, selected organization and request generation prevent stale rows/details after selection, refresh, access change or unmount. Non-disclosing 404 uses generic access-unavailable guidance; recovery revalidates designations. `test:organization-audit-view` covers strict service failures/empty responses, no-scope GET isolation, permission denial, URL encoding, cached-health retry and safe presentation. `test:organization-audit-browser` covers two-stage loading/retry, keyboard access, selection/actor/role races, 404 recovery, failed-discovery isolation, unmount, narrow states and absent exports; it is added alongside every previous CI gate. Full named Auditor lineage and broad GOV/UX/OBS/WOS-03B acceptance remain open; no live grant, backend query, schema, retention, formal review or merge control is changed.

The separate PR-006 deployment-auditor recovery increment closes the known failure-as-empty presentation gap in the two deployment views, addressing bounded UX-001/005 and OBS-005 evidence. Independent API-only readers retain scope-free identity/active-role/effective-permission/explicit individual-grant authority and server redaction/both-null scope queries. Independent state and current-ready detail keys preserve a successful view while the other fails; actor/role/request generation, permission loss/regrant, retry and unmount suppress stale rows and exit snapshots. `test:deployment-audit-view` covers strict service 401/403/404/503/network/malformed payload versus successful empty, no-scope GET-only behavior, permission no-request denial, cached-health retry, safe presentation and unchanged compatibility readers. `test:deployment-audit-browser` covers mixed failure/detail preservation, keyboard recovery, empty/filter-empty states, identity/role/generation/permission races, unmount, narrow status, no scoped/organization reads, no writes and absent exports. The fifth browser suite is additive to every existing CI gate. No grants, role defaults, backend query, schema, dependencies, retention, formal review or merge controls change; complete named journeys and product acceptance remain open.

## 3. Work-package traceability

PR identifiers after PR #1 are planned sequence identifiers until opened.

The following table preserves the original planning and corrective-hold checkpoint. For subsequent controller decisions and current workstream closure, see the [launch acceptance checkpoint](IMPLEMENTATION_STATUS.md#launch-acceptance-checkpoint).

| Work package | Requirement groups | Issue | PR | Accepted commit | Release | Status |
|---|---|---|---|---|---|---|
| WOS-00 | Programme/architecture/NFR/control | #2 / corrective #13 | Historical PR #1 merged; Draft PR #14 active | Historical `main@880b3dc244bf516c4e535fb68e455e6153aec395`; corrected baseline pending | v0.1.0 | Corrective hold; accepted weight 0/suspended until PR #14 receives a clean exact-head review, guarded merge and corrected-baseline recording |
| WOS-01A | Source provenance/bootstrap | #3 | Draft PR #12 | Pending | v0.2.0 | Dependency-blocked; no resume, rebase, source import or implementation until PR #14 is clean exact-head reviewed, guarded-merged, the corrected exact `main` SHA is recorded, the controller explicitly reauthorizes WOS-01A, and PR #12 is recreated or rebased from that corrected baseline |
| WOS-01B | Neutral branding/configuration | #3 | Planned PR-003 | Pending | v0.2.0 | Not started |
| WOS-02 | Organization/setup | #4 | Planned PR-004 | Pending | v0.4.0 | Not started |
| WOS-03A | CI/migration/deployment | #5 | PR-005 / #40 | PR head `f704dde68ac7d11ac00c082786a9f96474e2b665`; merge commit `b9a57f8a462d8585bb3f73129080d6fae5173343` | v0.4.0 | Merged; exact-head CI and controller acceptance passed. Production-configured container/Compose startup remains untested |
| WOS-03B | Modular/API foundation | #5 | Draft PR-006 / #41 | Evidence recorded on PR #41 | v0.4.0 | In progress; PR #41 remains Draft, its description tracks exact-head CI/review evidence, and full WOS-03B acceptance remains open |
| WOS-04A | Contracts/engagements | #6 | Planned PR-007 | Pending | v0.5.0 | Not started |
| WOS-04B | Assignments/work capture | #6 | Planned PR-008 | Pending | v0.5.0 | Not started |
| WOS-05 | Approval/policy engine | #7 | Planned PR-009 | Pending | v0.5.0 | Not started |
| WOS-06A | Rates/costs/terms | #8 | Planned PR-010 | Pending | v0.7.0 | Not started |
| WOS-06B | Commercial engine | #8 | Planned PR-011 | Pending | v0.7.0 | Not started |
| WOS-06C | Billing eligibility, approved-unbilled and invoice readiness | #8 | Planned PR-012 | Pending | v0.7.0 | Not started |
| WOS-07 | Reports, leakage, notifications and adapters | #9 | Planned PR-013 | Pending | v0.8.0 | Not started |
| WOS-08A | Security/identity | #10 | Planned PR-014 | Pending | v0.9.0 | Not started |
| WOS-08B | Operations/recovery/performance | #10 | Planned PR-015 | Pending | v0.9.0 | Not started |
| WOS-09 | v1 acceptance/handover | #11 | Planned PR-016 | Pending | v1.0.0 | Not started |

## 4. WOS-00 documentation evidence

| Evidence ID | Evidence | Status |
|---|---|---|
| DOC-WOS-00-001 | Historical consolidated controller cross-document review | Historical PR #1 evidence; PR #1 merged at `main@880b3dc244bf516c4e535fb68e455e6153aec395`, now under WOS-00F corrective hold |
| DOC-WOS-00-002 | Independent Codex/Sol reviews and resolution mapping | Historical PR #1 Rounds 1–14 plus active WOS-00F PR #14 follow-up evidence; no clean final WOS-00F review claimed |
| DOC-WOS-00-003 | Product-owner Gate B decision | Approved 2026-08-23; exact final head binds after clean review |
| DOC-WOS-00F-001 | Active WOS-00F correction and verification evidence | Draft PR #14 active; latest independent review `PRR_kwDOUAv8Lc8AAAABKqRg4w` of `1efca7ad2dcc4c7d2b8a0cb298a829e98fd385c6` found two P2 authority/traceability inconsistencies; this convergence addresses them, but a fresh clean exact-head review remains mandatory |

### Review history represented by DOC-WOS-00-002

1. `492715dc8a40de6431365b6e52378d317721f617` — five P1, two P2.
2. `c2e3dbb74bc7c78a8f946222497850ac0c49ac78` — two P1.
3. `1f36b49461b86516b5855dbf9930a75f234b58e1` — one P1.
4. `9fc70babdf7c4d5c72f9d18a54f8c2318c903b3b` — one P1.
5. `649db270e8d43af152076e1f99e07c7204c575fc` — two P1.
6. `7124709e4f6682ded0321c58d22a6851a5e32b9d` — four P1, two P2.
7. `76f05c9da71d21b1f774afc91e13dad4323d6358` / review `PRR_kwDOUAv8Lc8AAAABKh3paA` — two P1: Gate C prerequisite and mandatory notification matrix.
8. `b30ec6f921262602edcab9e9d96a2dbb1c8571b2` / review `PRR_kwDOUAv8Lc8AAAABKh6Tsg` — two P1: Approved-only reporting/export semantics and mandatory production OIDC architecture wording.
9. `be42c047f6bcf2d4aa3476a7368bea04ebff1e70` / review `PRR_kwDOUAv8Lc8AAAABKh-0NA` — one P1 and one P2: mandatory production OIDC in quality baselines and stale controller evidence.
10. `d0e20c82c9ff3e9df4cfd14668024f7a4663c5a8` / review `PRR_kwDOUAv8Lc8AAAABKh_5pA` — three P2: authoritative Gate B state, complete review evidence representation and mandatory production OIDC in the architecture ADR summary.
11. `cd45de9181858d722e2974e92d6aaa53ba04ec17` / review `PRR_kwDOUAv8Lc8AAAABKiBoBw` — two P1 and one P2: fixed-fee statutory-recognition ambiguity, overlapping approval action events and accepted OIDC decision wording.
12. `a023ebef80fad7aea354f3759801a430de18cb6e` / review/timeline `PRR_kwDOUAv8Lc8AAAABKiJB1g`, actionable thread `PRRT_kwDOUAv8Lc6bdgWF` — one P1: unique current line occupancy for each approved-unbilled-item version.
13. `86484cde78f1350a4a0a3f55f368f2e919353663` / review `PRR_kwDOUAv8Lc8AAAABKiIDxA` — one P1 and one P2: explicit PR-012 occupancy vectors/ownership and stale Round-12 evidence.

14. Post-merge review of PR #1 head `e8e05e0f17e78e7ef19a35c078601ebda5881a45` — P1 `PRRT_kwDOUAv8Lc6beCXL` and P2 `PRRT_kwDOUAv8Lc6beCXQ`, triggering WOS-00F after PR #1 had merged.
15. Review `PRR_kwDOUAv8Lc8AAAABKkn3EA` of WOS-00F head `039789b7860d38115c7dfbd39dd26c0a36314a6a` — three P2 consistency findings, subsequently corrected and resolved.
16. Review `PRR_kwDOUAv8Lc8AAAABKlyssg` of exact head `78d89bc3a4cda87354eb3e494ea8c816bd2f5bbf` — P2 `PRRT_kwDOUAv8Lc6bneWi` (stale primary traceability) and P2 `PRRT_kwDOUAv8Lc6bneWu` (atomic protected-recipient creation), corrected.
17. Review `PRR_kwDOUAv8Lc8AAAABKl2Ozw` of the same exact head — P2 `PRRT_kwDOUAv8Lc6bnl_f` (actual verification outcomes) and P2 `PRRT_kwDOUAv8Lc6bnl_i` (rollback must preserve the corrective hold), corrected.
18. Review `PRR_kwDOUAv8Lc8AAAABKnPSiQ` of exact head `c6185a7f5b39dda71c4198c305263e65e85f8264` — three P2 findings: stale WOS-01 authorization, forbidden-term scan contradiction and Mermaid-validation overclaim, corrected.
19. Review `PRR_kwDOUAv8Lc8AAAABKnm5YA` of exact head `c6185a7f5b39dda71c4198c305263e65e85f8264` — two P2 findings: missing corrected-main baseline recording in backlog authority and incomplete A–I adversarial evidence, corrected.
20. Review `PRR_kwDOUAv8Lc8AAAABKpzHEw` of exact head `81f58a01d980031c87415bf5ba5347ec39877eed` — two P2 current-authority findings, corrected.
21. Review `PRR_kwDOUAv8Lc8AAAABKp-K9w` of exact head `81f58a01d980031c87415bf5ba5347ec39877eed` — one P2 current-authority finding, corrected.
22. Review `PRR_kwDOUAv8Lc8AAAABKqRg4w` of exact head `1efca7ad2dcc4c7d2b8a0cb298a829e98fd385c6` — two P2 findings: the WOS-01A traceability row omitted explicit controller reauthorization plus PR #12 recreate/rebase, and implementation status retained stale prior-review scope; this convergence corrects both without claiming a clean final review.

The WOS-00F corrective hold supersedes every historical authorization to begin WOS-01 after PR #1 merged. PR #12 remains blocked until PR #14 is clean-reviewed and merged, the corrected exact `main` SHA is recorded, the controller explicitly reauthorizes WOS-01A, and PR #12 is recreated or rebased from that corrected baseline before source import resumes. This correction addresses the active findings but does not claim a clean final review; the next acceptance evidence must be a fresh clean independent review of the exact moved PR #14 head.

## 5. Evidence taxonomy

| Prefix | Evidence type |
|---|---|
| `UT-` | Unit/domain test |
| `API-` | API/contract test |
| `AUTH-` | Authorization/negative-scope test |
| `MIG-` | Fresh/upgrade migration evidence |
| `BWR-` | Browser role journey |
| `FIN-` | Financial vector/reconciliation |
| `SEC-` | Security/threat/scan evidence |
| `PERF-` | Performance/load evidence |
| `OPS-` | Deployment/monitoring/recovery evidence |
| `DOC-` | Documentation/provenance/consistency evidence |
| `UAT-` | Production-like acceptance evidence |

Evidence lives under versioned `docs/evidence/v<release>/` paths. Secrets, personal data and bulky transient artifacts are stored externally with only safe summaries/references committed.

## 6. Requirement acceptance states

| State | Meaning |
|---|---|
| Blueprint | Defined and mapped; no implementation accepted |
| In progress | Active branch/PR; no accepted credit |
| Engineering ready | Implementation/tests merged; environment/UAT/release gates remain |
| Accepted | All evidence and approvals complete at an exact commit |
| Deferred | Explicitly removed from current release with rationale |
| Rejected | Decision made not to implement; authority updated |

## 7. Implementation PR traceability requirements

Every implementation PR includes requirement IDs, evidence IDs, exact head, required checks and limitations.

### PR-011 evidence minimum

- Fixed-fee and every non-T&M operational earned-management policy profile is explicitly non-statutory, effective-dated and fail-closed when no authorized policy is selected.
- Operational earned-management results never create billing eligibility or invoice readiness and do not treat approved hours as automatically invoiceable.
- Deterministic financial golden vectors independently specify policy inputs, timing, currency/FX, rounding, version and correction behavior.

### PR-012 evidence minimum

- Source-family eligibility vectors and direct raw-source bypass rejection.
- One-to-one event/register creation and database-unique current occupancy: same-batch, cross-batch and concurrent duplicate rejection with no orphan line, duplicate amount or control-total drift.
- Same-key identical retry returns the existing membership; same-key changed-input and different-key duplicates conflict; bulk, import and compatibility routes cannot bypass occupancy.
- Partial-billing/presentation-splitting reuse is rejected; separately billable portions require distinct authorized/versioned event/item versions and reconciled source totals.
- Valid pre-export cancellation releases only current occupancy atomically; controlled re-batching creates a new immutable membership version; final occupancy is permanent and corrections use reversal/superseding lineage.
- Provider and immutable CSV-artifact acceptance; failed-operation and final-state retrieval semantics.
- Reversals/supersessions and source → event → register → line → batch/export reconciliation.

#### Commercial acceptance evidence for independent review

| Control under review | Executable evidence | Result to inspect |
|---|---|---|
| Approved-unbilled is the entry point (WOS-INV-001/003) | [T&M eligibility](../../tests/tm-billing-eligibility-postgres-smoke.mjs) and [draft acquisition](../../tests/invoice-draft-postgres-smoke.mjs) | Approval produces registered evidence. Passing a valuation snapshot as the register item or passing a partial amount is rejected. |
| One active reservation and reconciled batch totals (WOS-INV-002/008) | [Concurrent acquisition and cancellation](../../tests/invoice-draft-postgres-smoke.mjs) | Two batches compete for the same item. Identical retry returns the winning line, changed input conflicts, and retrying the losing request leaves its batch empty. Read both batch totals and compare the winning amount and currency with approved evidence. After cancellation, re-batching retains the original membership history. |
| Traceable export and confirmation (WOS-INV-003/006/007) | [Milestone artifact](../../tests/milestone-invoice-client-smoke.mjs), [T&M artifact](../../tests/invoice-csv-service-smoke.mjs) and [fixed-fee provider recovery](../../tests/support/fixed-fee-approval-journey.mjs) | Inspect duplicate source rejection and signed-off totals. For a lost provider response, match the confirmed artifact ID and checksum to the original reservation. |
| Corrections after export (WOS-INV-004/006) | [Billing reconciliation journey](../../tests/billing-reconciliation-journey-browser-smoke.mjs) | Follow the approved credit through reservation, approval, export and signed reconciliation. Review released history separately from active occupancy. |

The [PostgreSQL reconciliation suite](../../tests/billing-reconciliation-postgres-smoke.mjs) checks one audit receipt for concurrent export requests with equivalent UUID spellings and a repeat across report types. For WOS-INV-006 and WOS-INT-002, the [installment export journey](../../tests/support/fixed-fee-export-journey.mjs) verifies selection-specific reasons and recovers a failed notice against the same retained invoice.

For Gate C, the independent reviewer still needs to record findings against the selected release revision, including model-specific eligibility, applicable import and compatibility entry points, authorized portions, locked periods and source-to-export reconciliation. The product owner records the commercial acceptance decision after the required work-package merges and independent review. [Release criteria](../04-quality/RELEASE_ACCEPTANCE_CRITERIA.md)

### PR-013 evidence minimum

- One positive and one negative deterministic vector for each of the thirteen canonical WOS-INT-002 event/template keys.
- Event/template/source versions, trigger, default relationship recipients and one of four policy classes.
- In-app mandatory behavior; preference rules; mandatory override/no-opt-out; visible no-recipient failure.
- Recipient scope/redirection negatives and no v1 client recipient.
- Shared `approval.*` event reuse across work, leave, assignment, commercial and batch approvals.
- Transition evidence that `commercial.approval_required` fires only before generic submission to requester/change owner and that a pending generic stage fires only `approval.action_required`.
- Transition evidence that `invoice_batch.action_required` fires only for non-approval batch-owner remediation and never for pending approval or generic rejection/correction.
- One source entity/version/operation cannot create more than one action-required notification; replay remains idempotent across event, in-app and channel delivery.
- Versioned locale/template-variable safety and sanitized provider/health evidence.
- Email/collaboration/worklog/finance adapter contracts, including Approved-only initial finance export and final-state retrieval/status-only behavior.

### PR-014 evidence minimum

- Production startup/readiness rejects missing, invalid or unavailable required OIDC configuration.
- Production authentication remains fail-closed and cannot enable WorkOS local authentication.
- Local credentials and shared/demo identities operate only in approved non-production/demo profiles and are disabled or absent in production.
- Disabled users and revoked sessions lose access through the mandatory production identity path.

## 8. v1 acceptance summary

Completed by PR-016:

```text
Total v1 requirements:
Accepted:
Deferred by approved scope:
Open blocking:
Open non-blocking:
Exact release commit:
Release tag:
Security disposition:
Migration evidence:
Commercial reconciliation:
Restore rehearsal:
Buyer UAT:
Owner Gate D approval:
```

## WOS-OPS-006 and WOS-NFR-OBS-001/003/006 HTTP monitoring

The health suite checks window rollover, interrupted responses, latency boundaries and exclusion of request content. The production identity suite verifies traffic summaries from the running API during provider outage and recovery. The release runbook assigns alert handling and explains multi-replica aggregation.

## WOS-NFR-PERF-001/002/003/007/008 Standard-profile API evidence

The `test:standard-profile` CI job step checks populated employee timesheet history, persisted draft saves, submissions and independent direct-manager approvals alongside utilization report results across 75 concurrent sessions. The workflow summary records measurements and thresholds. Staged approval timing, buyer-scale UAT and browser measurements remain open.

## WOS-IAM-008 account-wide revocation

Migration 082b and the session revocation PostgreSQL and production identity suites cover account-specific generation changes, operator authority, transactional evidence, rejection of earlier credentials and issuance after revocation.

## WOS-IAM-008 production session policy

Migration 082a and the session-policy and production-identity suites cover deployment-wide lifetime audit, denied changes, failed audit rollback and refusal to issue a new session from a stale replica.

## WOS-00F corrective traceability

WOS-OPS-005 and WOS-NFR-REL-006/008 have a CI rehearsal in `tests/postgres-restore-rehearsal.mjs`. It compares every public table across a real archive restore, replays the migration runner and verifies commercial reads, scoped denials and an audited write. Buyer backup custody and measured recovery objectives require deployment evidence.

## WOS-02 organization and setup foundation traceability

| Requirement | Implementation evidence | Executable evidence |
|---|---|---|
| WOS-CORE-001, WOS-CORE-002, WOS-CORE-004, WOS-CORE-006 | Ordered organization ownership migration, modular server setup boundary, persisted setup facts and centrally consumed effective-dated runtime terminology across navigation, forms, organization/planning views, report/export labels and notification-facing copy, with canonical contracts preserved | `npm run test:organization-setup`; `npm run test:terminology-runtime`; retained `npm test` |
| WOS-ORG-001–WOS-ORG-010 | Effective-dated, audited organization profiles whose base-name compatibility projection remains current until a scheduled version is effective; governed legal-entity administration, including future-effective legal-entity display and lifecycle authority that cannot alter current scope; scoped organizational catalogs; country/legal-entity/canonical-worker-group working calendars with deterministic work weeks, standard hours and public/company holiday authority; governed periods/terminology; deterministic backfill; database-enforced composite ownership, effective-range identifier uniqueness and non-overlapping versions; row-locked Weekly/Monthly/Fiscal reporting-period authority over every timesheet work date; dependency-safe retirement; and guided readiness across every WOS-ORG-010 area, including the production startup configuration validator | `server/migrations/022_organization_setup_foundation.sql`; `server/migrations/023_wos02_scope_lifecycle_integrity.sql`; `server/migrations/024_wos02_final_review_closure.sql`; `server/migrations/025_wos02_timesheet_scope_integrity.sql`; `server/migrations/026_wos02_canonical_legal_scope_integrity.sql`; `server/migrations/027_wos02_reporting_period_authority.sql`; `server/migrations/028_wos02_organization_legal_entity_profiles.sql`; `server/migrations/029_wos02_working_calendar_authority.sql`; `server/migrations/030_wos02_reporting_period_frequency.sql`; `server/migrations/031_wos02_legal_entity_effective_authority.sql`; `server/migrations/032_wos02_legal_identifier_effective_ranges.sql`; `server/organization-setup.mjs`; `server/reporting-periods.mjs`; `server/working-calendars.mjs`; `server/setup-readiness.mjs`; `tests/organization-setup-smoke.mjs`; `.github/scripts/wos02-org-profile-acceptance.mjs` |
| WOS-IAM-005 | Persisted user organization/legal-entity assignments, effective-date-aware current-scope discovery and server validation, exact employee-record identity, fail-closed ambiguous employee-code login, identity-only session bootstrap before scope selection, a full-page authorized browser scope gate before protected data loads, explicit selected-scope headers on protected calls and role switches, atomic leaver account/scope disablement, and deterministic demo identity/scope provisioning | Cross-scope, ambiguous-identity, no-scope protected-data denial, identity-only refresh and row-lifecycle contracts in `tests/organization-setup-smoke.mjs` and `.github/scripts/wos02-final-review-live-acceptance-core.mjs`; real-Chrome multi-scope callback/selection evidence in controller `.github/scripts/wos02-multiscope-scope-selection-browser-acceptance.mjs`; demo identity/scope contracts in `tests/backend-contract-smoke.mjs` |
| WOS-WKF-001, WOS-WKF-002, WOS-WKF-006 | Worker ownership/type/profile/history, atomic initial worker state for canonical save/import, version-owned legal history access, scoped allocation and timesheet imports, organization-scoped timesheet identity, dependency-aware disable/exit/reactivation transitions, and replay-safe demo worker lifecycle initialization | Lifecycle initialization/reactivation, idempotency, identity synchronization, bounds, row-scope and no-write conflict contracts in `tests/organization-setup-smoke.mjs`; demo lifecycle contracts in `tests/backend-contract-smoke.mjs` |

The WOS approval, invoice and integration requirement families are clarified by WOS-00F. PR-009 owns generic approval finality, stable conflicts and authorization evidence; PR-012 owns invoice-batch cancellation/replacement, reversal/supersession, occupancy and export evidence; PR-013 owns bounded server-side recipient resolution, atomic all-or-nothing protected event/in-app recipient and reason-mapping persistence, zero-partial-state negatives, corrected exactly-once retry, downstream external-channel isolation, delivery idempotency and event exclusivity. Historical PR #1 evidence remains distinct from active PR #14 evidence. PR #12 remains blocked while the merged baseline is under corrective hold and until the complete five-part WOS-01A dependency law is satisfied.

## WOS-03A — PR-005 CI, migrations and production profiles (merged)

WOS-NFR-RELSE-001/002 require both database and browser jobs on a full verification run. The release package is built after the jobs succeed. The final gate checks the separate results for scope selection, database, browser and deployment. [Release runbook](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#ci-for-progress-updates)

PR #40 merged the accepted PR-005 head `f704dde68ac7d11ac00c082786a9f96474e2b665` as main commit `b9a57f8a462d8585bb3f73129080d6fae5173343`. Exact-head CI [run #37307197672](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/37307197672), configured review and controller acceptance passed. The PR record retains the complete check matrix and acceptance details.

| Requirement group | Merged implementation/evidence | Acceptance status |
|---|---|---|
| WOS-OPS-001–004, WOS-OPS-007, WOS-OPS-009; WOS-NFR-DPL-001–006 | `.github/workflows/workos-ci.yml`, `Dockerfile`, `compose.yaml`, `server/environment.mjs`, `server/health.mjs`, `server/migration-runner.mjs`, `server/migrate.mjs`, and exact-head CI | Passed at PR #40 head |
| WOS-NFR-SEC-006, WOS-NFR-SEC-011 | Full-history Gitleaks step with comments/artifact upload disabled; locked dependency audit; production fallback/secret validation | Passed at PR #40 head; five low and two moderate dependency advisories remain |
| WOS-NFR-REL-002, WOS-NFR-MNT-004–007 | Separate liveness/readiness/build metadata, ordered migration ledger, transaction advisory lock, new-file checksums and migration operations documentation | Passed at PR #40 head |
| WOS-GOV-005 | PR-005 task authority and traceability documentation linked to Issue #5 | Merged with PR #40 |

CI built the production image and verified its fail-closed startup path, but did not start the image or Compose stack with valid production configuration. The positive identity/readiness smoke used Node, disposable PostgreSQL and a local identity fixture; no production credentials, customer data or external identity provider were used. Full backup/restore rehearsal, monitoring ownership, broader structured logging and v1 handover remain with later operations/recovery packages.

## WOS-03B — PR-006 modular and API foundation (in progress)

This bounded candidate is based on the merged PR-005 main commit. It introduces shared identity, API request-context, versioned error and audit seams while preserving existing route behavior. It does not claim completion of all WOS-CORE-003, WOS-CORE-005 or WOS-GOV-001–004 requirements; additional domain extraction, audit/provenance coverage and retention work remain in this and later packages.

| Requirement group | Candidate implementation/evidence | Current acceptance status |
|---|---|---|
| WOS-CORE-003; WOS-NFR-MNT-001–008 | `server/modules/identity-access/`, `server/modules/audit/`, `server/modules/imports/`, `server/modules/integrations/`, `server/modules/notifications/`, `server/modules/leave/leave-router.mjs`, `server/api/`, this API architecture contract, shared identity/organization/audit/import/integration-history/notification mounts and the injected leave capability-router mount, legacy/v1 route parity tests (including shared generic import/export-history POST validation, `imports.manage`, server-owned actor/scope and database-error handling), and bounded extraction from `server/index.mjs` | Draft PR #41 records local gates and exact-head CI/review for the previously published incremental pilot. This draft also extracts existing leave/catalog/balance/request route registrations into the injected capability router with route/auth/scope/audit contract coverage; The existing legacy-only `/api/reports/availability` read is now extracted into an injected reports-router seam without changing its permissions, authoritative employee scope, SQL, current-year behavior, annual calculation or response contract; focused HTTP and real disposable-PostgreSQL/API regression probes cover the seam, guard refusals and active-role/organization/legal-entity filtering. Full WOS-CORE-003 acceptance remains open |
| WOS-CORE-005; WOS-GOV-001–004; WOS-IAM-005; WOS-NFR-PRV-002 | Shared `recordAuditEvent` writer, additive migrations `033_wos03_audit_operation_context.sql`, `034_wos03_employee_import_provenance.sql`, `035_wos03_scoped_history.sql`, and `036_wos03_identity_link_provenance_reference.sql`; imported employee, client, project, Allocation Control and timesheet CSV records retain source, a supplied source identifier where available, server-generated batch reference and successful processing result; preflight and server-rejected rows on those five apply paths also retain an optional validated source identifier in the existing scoped batch-history result, with null for timesheets and for unproven mappings; identity-link API upserts retain provider source, a unique immutable opaque server-generated provenance reference, request operation context and successful processing result without copying external subject/UPN into those mutation entries; the Entra callback retains the same reference and server-generated callback operation ID on its login success audit/event when it synchronizes an employee link; legacy import readiness compatibility checks exact saved organization/legal-entity fields without assigning scope to or exposing null-scope audit rows; deployment-level Entra role-mapping audit/event records remain unscoped; audit, import/export, integration histories and Teams action tokens carry nullable server-owned organization/legal-entity scope. Wider-scope producers now pass their authoritative owner explicitly: legal-entity creation is organization-owned, its later updates retain exact legal-entity ownership, and deployment-global catalog, country-director, leave-type, leave-policy and holiday-calendar audit events, notification-template audit events, and role-definition deactivation audit events remain null-scope, including blocked deactivations | PostgreSQL/API tests cover CSV and identity-link create/update provenance, rejected-row identifier retention and response/persistence parity across all five CSV apply paths, original parsed-row mapping after preflight filtering, malformed-ID rejection, scoped tenant exclusion, stable opaque references and upgrade backfill without changing legacy identity values, exact-pair history reads and readiness compatibility, generic-import-marker rejection, Admin scope denial, authorized multi-scope selection, fail-closed execution/send of cross-scope and legacy null-scope tokens, unscoped legacy-row exclusion, deployment-level role mapping exclusion from scoped audit/event reads, identity-field and bearer-action-URL redaction, scoped integration health aggregates, migration upgrade without changing historical history, and append-only audit preservation. The import/export UI exposes retained batch metadata (including project schema version and server-side dry-run state when present) and row diagnostics through accessible read-only disclosures and bounded paging of the existing authorized response. Presentation tests cover escaped/missing/malformed diagnostics; the synthetic browser fixture checks keyboard disclosure, paging, retry, late scope responses, unmount/remount and narrow layout. The generic `POST /api/import-export-logs` endpoint keeps legacy free-form channel labels; its syntactically validated client IDs are untrusted diagnostic values and do not prove upstream identity or channel-specific invariants. The dedicated timesheet apply route and normal UI preflight always emit null because timesheets lack an upstream row ID. Row numbers follow the parser's nonblank-record convention, so physical line numbers may differ after blank lines. Real API/PostgreSQL route tests verify organization-owned legal-entity creation is visible only to the organization reader, later edits remain visible only in that legal entity’s exact-pair history, and deployment catalog/country-director outcomes, leave-type/policy/calendar create/update outcomes, notification-template create/update and blocked/successful role deactivations are null-scope, visible to the designated deployment reader and excluded from selected-scope history. Existing Entra login audit/event payloads still store current subject/UPN values, which ordinary scoped history views redact. The agreed foundation limit is that identity-link mutation history retains only an opaque reference, resulting status and changed-field flags; prior subject/UPN values are not retained. Future versioned external-identifier history remains outside this bounded foundation. WOS-GOV-003 remains open: PR-006 adds no deletion/anonymization behavior, and such operations remain disabled pending a buyer-defined retention period and approval owners. The v1 Project Master and Client Master import endpoints add the scoped schema-version/idempotency/dry-run contract in migration `039_wos03_import_operation_contract.sql`; in backend mode, the Import / Export UI performs the server dry run before apply for both and offers only server-approved rows. Each new CSV selection receives distinct dry-run/apply keys; same-payload retries reuse the corresponding key and changed-file selections start fresh keys. Zero-valid-row dry runs retain a server batch and audit without writing project or client rows. Legacy `/api/imports/projects/apply` and `/api/imports/clients/apply` retain their existing payloads and `imports.manage` gate; import-history reads use `imports.manage` within the exact selected organization/legal-entity pair; this exposes saved filenames, row error details and caller-supplied source identifiers only to users with the existing import permission. Dry-run batch/audit evidence and no-write, same-key replay/conflict, different-key project-code serialization, reversed-order multi-row lock acquisition, normal-project/API cross-route serialization, authoritative v1 client IDs, non-disclosing v1 scope conflicts, and Client Master dry-run/apply replay/conflict probes are covered by disposable-PostgreSQL/API tests. The versioned import contract now covers Employee Master, Project Master, Client Master, Allocation Control and Timesheet Import using migration `039_wos03_import_operation_contract.sql`. Employee Master uses `employee-master/1` with scoped actor/key idempotency; its durable request identity omits `initialPassword`, password-only retries replay the original batch without changing credentials, and changed non-credential fields conflict. The versioned Employee request identity excludes filenames and free-form client diagnostic text, retaining schema version, total row count, original row numbers, allowlisted field names and non-credential row data; versioned batch labels and preflight messages are server-controlled, and submitted credentials echoed in validated source identifiers are redacted. The legacy route retains filename/diagnostic behavior with exact submitted-credential echo redaction, including the legacy browser preflight marker. The v1 response identifies first acceptance with replayed=false and stored-result retries with replayed=true; the UI calls out replay without claiming credentials changed. Pending import state and async responses are bound to the selected organization/legal-entity pair, and the service checks that captured pair after backend detection before sending an import POST. Disposable PostgreSQL/API tests cover concurrent password-only retries with the unchanged original filename and stale diagnostic echo, server-controlled versioned labels/messages, unchanged stored credential hash, changed business-row conflict, legacy credential-echo redaction, and atomic batch/audit/key persistence; browser coverage verifies stable same-key transport retry, fresh key on file reselection, preflight redaction, scope-change invalidation, and no credential in saved history. Employee Master v1 now supports a password-free server dry run: it accepts only a non-secret initialPasswordPresent indicator (not the credential), requires a server-controlled filename, sanitizes diagnostics, validates selected-scope references/conflicts/manager and lifecycle rules, and stores only a dry-run batch, ImportBatch audit and scoped idempotency result. It does not write employees, accounts, roles, scopes, lifecycle history or employee-row audits. Dry-run and apply use separate idempotency channels/keys; same-key preview retries replay the original batch and changed canonical non-secret input conflicts. The Import / Export UI builds Employee preview rows from an explicit canonical nonsecret field allowlist before fetch, so arbitrary CSV columns such as password and accessToken are not transmitted; it adds only the boolean initialPasswordPresent indicator, applies only server-approved Employee rows in backend mode, and supports same-key validation retry. Disposable PostgreSQL/API tests verify no business-data changes, safe batch/audit/hash/response contents, scope isolation, same-organization/different-legal-entity conflicts without identifier disclosure, missing-credential validation, unsafe preview rejection and concurrent replay; synthetic UI/API contract evidence verifies extra credential columns are absent from the captured preview request and checks the retry/application key split. Employee Master dry-run behavior is implemented for this versioned contract; full WOS-03B acceptance remains open. Allocation Control uses `allocation-control/1` with server-authoritative duplicate validation after employee/project aliases resolve to canonical IDs, exact legacy ID duplicate behavior, cumulative no-write over-allocation validation that accounts for reassignment from source to destination employees, and scoped idempotency/replay/conflict. Timesheet Import uses `timesheet-import/1` with employee/project alias resolution before duplicate-row validation, the existing seven-day work-date/week-ending rule for versioned requests, no synthetic upstream row IDs, operation-level replay, exact existing per-employee/week replacement semantics, and period validation. Both retain the `imports.manage` write gate, preserve their existing scoped/business/partial-result behavior, and use server dry-run batch/audit/idempotency evidence without writing business rows or row/group success audits. The Import / Export UI performs each versioned server dry run before apply with distinct stable retry keys and applies only server-approved rows. Disposable PostgreSQL/API tests cover dry-run no-write, batch/audit/key atomicity, changed-key conflict, concurrent same-key replay, scope isolation, allocation cumulative overlap, timesheet group replacement and null source identifiers; synthetic browser/API tests cover versioned transport, validation gating, same-key retry and fresh file keys. These are bounded PR-006 additions, not full WOS-03B acceptance; history access uses the existing imports.manage permission within the exact selected organization/legal-entity pair, as approved by the product owner. Import/apply and export requests also retain their initiating organization/legal-entity pair: late apply successes and errors are hidden, and short-lived generic import-apply and export warnings survive the full-page scope-selector reload on both Import / Export and Reports Center. Exports are canceled before download if scope changes while report data is loading; once a download starts, its history and audit writes remain bound to the captured scope. The UI distinguishes cancellation, completion in the original scope, and a downloaded file whose history or paired audit could not be confirmed. Synthetic browser/API regressions cover those outcomes, delayed stale apply success/error, no old-scope history leak and reload-persistent warning behavior. Rejected-row source IDs for other paths, remaining import/integration provenance paths and provider configuration ownership remain open |
| WOS-CORE-005; WOS-GOV-002; WOS-IAM-004, 006; WOS-NFR-SEC-004, 005 | Additive migration `037_wos03_deployment_audit_permission.sql` registers protected `audit.deployment.view` with every role disabled and creates no user grants. Legacy and v1 `/deployment-audit-logs` readers require an authenticated active account, an active role still assigned to that account, effective permission and a matching explicit per-user grant; the final data query repeats these checks while selecting only rows with both organization and legal-entity scope null through the shared redaction. Ordinary audit readers keep their exact-pair filter. Role-wide enablement is rejected. The existing `permissions.manage` path may designate a different active user with an assigned role; self-grants, roleless and inactive targets are rejected, and stale grantor roles cannot assign or revoke this exception. Grant/revoke audit events for this capability remain null-scope. The Audit Trail page exposes deployment-wide history to explicitly designated users, including users without ordinary scoped audit permission. A designated user can reach this page without a selected scope, even if they also hold `audit.view`; without a validated scope the page defaults to deployment history and does not fetch or expose the selected-organization tab. After the gate validates a selected pair, the existing scoped audit view remains available under its exact-pair API filter. Login sends a designated auditor without a valid selected scope to this reader | Migration/API tests cover default-deny role rows, absence of seeded grants, denied readers without a grant, inactive targets/accounts and stale active-role claims, rejection of role-wide enablement, self-grants and stale grantor roles, an explicit non-Admin user designation and revocation, both legacy/v1 aliases without selected scope, exact-null selection, and shared sensitive-field redaction. Routing/permission tests cover a designated user with both audit permissions and the no-scope login path; scoped history is withheld until the gate validates a selected pair. No live auditor grant is created; final-candidate CI and independent review remain required before readiness |
| WOS-CORE-005; WOS-GOV-002; WOS-IAM-004, 006; WOS-NFR-SEC-004, 005 | Additive migration `038_wos03_organization_audit_access.sql` allows organization-owned audit rows with `organization_id` set and `legal_entity_id` null, adds organization referential integrity, and registers protected `audit.organization.view` with every role disabled and no seeded designation. Profile and terminology writers explicitly record their organization-level ownership, leaving historical rows unchanged. Legacy and v1 organization-audit readers require an active account, active assigned role, effective permission derived from a user-specific organization grant, and a matching designation rechecked in the final query; they return only the requested organization's rows with null legal-entity scope through shared redaction. Ordinary `/audit-logs` remains an exact selected-pair read, and deployment/null-scope history remains in its separate reader. Existing `permissions.manage` authority can designate and revoke organization access only from a verified active scope in that organization; self-grants, role-wide enablement, generic user grants, inactive targets and targets without active membership in that organization are rejected. Grant/revoke events are appended at organization scope. The Audit Trail exposes only organizations designated to the signed-in user, including when no legal entity is selected, and does not use that permission to load scoped workspace data | Disposable PostgreSQL/HTTP tests cover all roles denied and no seeded grants, migration compatibility, organization-owned profile/terminology writes, designated positive access without selected scope, exact organization-only filtering, cross-organization and legal-entity exclusion, default-deny, stale-role and disabled-account denial, self/foreign-organization grant rejection, role-wide and generic-grant rejection, append-only grant/revoke events, legacy/v1 parity, ordinary exact-pair non-disclosure, and no live grants. Routing tests cover scope-free navigation and no demo workspace fallback. No production grants or deployment are created; exact-tree independent review and exact-head CI remain required before readiness |
| WOS-CORE-003; WOS-NFR-OBS-001–006; WOS-NFR-CMP-001–004 | Validated correlation IDs, generated state-changing operation IDs, `/api/v1` stable errors and legacy-compatible error parsing; shared identity/organization-setup routers mounted on legacy and v1 prefixes | Draft PR #41 records targeted API and route-parity tests plus full `npm test`; broader browser/controller acceptance remains open |

The existing PR-006 API error contract now exposes validated optional correlation/operation references beside fixed import preview/apply and history-load failure guidance (WOS-NFR-OBS-002/005 and UX-001/002). References identify individual HTTP attempts only, remain ephemeral in component state, and clear on retry/success/file/scope lifecycle changes; delayed previous-scope failures cannot expose them. The UI does not copy raw error messages, stacks, request bodies, credential values or idempotency keys into this projection, and does not fabricate missing references. Unit/presentation and synthetic browser regressions cover valid/invalid/header-backed metadata, all five import channels, unchanged retry payloads/keys, failed-retry reference replacement, history retry/unmount/scope races and 390px layout. No backend, schema, permission, retention or dependency change is included. Broader OBS/WOS-03B and formal current-head acceptance remain open.

The ordinary scoped and v1 `/api/integrations/events` readers exclude null-scope system events, including unmatched Entra login failures. The legacy and v1 `/api/deployment-integration-events` readers expose only records with both scope columns null to an active account with its current role still assigned and an explicit `audit.deployment.view` user grant; role defaults remain disabled and no live grant is seeded. The reader repeats those predicates in its bounded final query, returns the existing integration-event shape through shared provider-identity and bearer-URL redaction, and requires no selected organization scope. UI access is available only under the same deployment permission and does not export these events. Migration/API coverage includes a scope-free non-Admin designated user, denied ungranted and role-default-only users, stale/revoked authorization, exact-null/null results, legacy/v1 parity, identity and bearer-URL redaction, and continued exclusion from selected-scope history. No separate integration-event role, grant model, schema change, or production auditor assignment is introduced.

The legacy `POST /api/leave/balances` writer resolves and locks the target employee under the verified organization/legal-entity and active-role data scope before reading prior balance state or mutating. It uses the resolved employee ID and derives audit ownership from that row. The PostgreSQL/API regression rejects a scope-A request targeting a scope-B employee with a generic response, no balance values, no mutation and no audit, then verifies an authorized scope-B update is recorded and visible only in scope B. It also confirms that unknown and out-of-scope balance IDs return the same generic response, while a create without an ID receives a server-generated ID and correct scoped audit ownership.

Local migration-runner execution is unavailable because the authoring container has no PostgreSQL server or Docker. The current candidate includes route probes that run in the required workflow's disposable PostgreSQL service. PR #41's description records migration/import outcomes for published code heads; this section tracks scope and coverage rather than per-head run status.


Bounded PR-006 audit-provenance presentation (WOS-CORE-005; WOS-GOV-002, 004; WOS-NFR-OBS-002; WOS-NFR-UX-001, 005): current-ready audit-entry details expose only saved, authorized and server-redacted source/active role, correlation/operation references, import batch, source identifier and processing result. Nullable historical context remains unavailable; request/viewer context is never substituted. Pure normalization/projector tests cover malformed/missing/bounded context, plain escaped text, bearer URL suppression, dry-run non-inference, redacted provider identity and retained opaque identity-link references. Strict scoped/organization/deployment readers preserve saved metadata; additive browser cases cover keyboard opening, narrow wrapping, scope/designation/actor/role invalidation, cross-view failure isolation and unchanged fixed-column exports. A minimal selected-scope actor/active-role/effective-permission request-key guard closes a same-scope stale-context gap. No producer, schema, permission/grant, server query/redaction, retention, integration-event interpretation or export-content changes are included. The complete named Auditor lineage journey, GOV/OBS and WOS-03B/product acceptance remain open; exact-tree independent review and exact-head full CI remain required.

The separate dependent [Utilization overview read-recovery increment](../tasks/UTILIZATION-OVERVIEW-READ-RECOVERY.md) adds bounded WOS-NFR-UX-001/005 and OBS-005 evidence: failed/unavailable/access reads cannot appear as successful zero/no-exceptions reports; announced loading and genuine empty success are distinct; keyboard retry rechecks cached availability; request generations and unmount suppress obsolete results. `test:utilization-overview` exercises the actual unchanged report services and safe presentation; `test:utilization-overview-browser` exercises the complete three-lens overview, successful values/links, recovery, stale reads and narrow layout. These checks are additive to existing CI. Backend authority, calculations, normalizers, export, schema, dependencies and PR41 evidence stay unchanged. This is not full reporting, WOS-03B, GOV/UX/OBS or product acceptance; the dependency/non-overlap and formal current-head review/merge gates remain open.

The separate dependent [Planned Utilization detail read-recovery increment](../tasks/PLANNED-UTILIZATION-READ-RECOVERY.md) extends bounded WOS-NFR-UX-001/005 and OBS-005 evidence to the existing planned detail page. Its complete current report/directors/settings snapshot distinguishes failures from genuine empty and filter-empty success; fixed accessible retry rechecks cached availability; request generations and unmount invalidate obsolete content. Both export controls and the handler require current ready evidence while preserving successful CSV/helper/audit semantics. `test:planned-utilization-read` and `test:planned-utilization-browser` add real-service and full-page synthetic evidence alongside all prior gates. This is not broad reporting/export governance, WOS-03B or product acceptance. Actual/Forecast, backend/authorization/calculation/normalizer/schema/dependency/diagnostic changes are excluded; dependency and formal current-head gates remain open.

The separate dependent [Actual Utilization detail read-recovery increment](../tasks/ACTUAL-UTILIZATION-READ-RECOVERY.md) adds bounded WOS-NFR-UX-001/005 and OBS-005 evidence. Existing actual-report/timesheet/settings reads form one current snapshot; failures are distinct from genuine composite empty and filter-empty success; accessible retry rechecks cached availability; generation/unmount guards invalidate obsolete results. Both export controls and action-time handlers require current ready evidence, preserving current-ready empty exports and existing Global Report month/status scope versus Audit Trail search scope. `test:actual-utilization-read` covers four actual business endpoints, including nested employee lookup; `test:actual-utilization-browser` covers complete component, success semantics, actual CSV/scoped history/audit and race/empty recovery. All prior gates remain. Forecast, backend/auth/calculation/normalizer/schema/dependency/helper/diagnostic changes are excluded; formal current-head and programme/release acceptance remain open.

The separate dependent [Forecast Utilization detail read-recovery increment](../tasks/FORECAST-UTILIZATION-READ-RECOVERY.md) adds bounded WOS-NFR-UX-001/005 and OBS-005 evidence. Existing employee/project/allocation/settings and selected-horizon report readers form one complete current frontend snapshot. Safe loading/access/unavailable/error and genuine/section/filter-empty presentation distinguishes failed report reads from legitimate successful omitted-row fallback and authoritative zero. Synchronous generation/horizon/unmount invalidation protects both export controls and retained callbacks; successful calculations, date/checkpoint semantics, filtering, independent roll-offs and CSV/helper/scoped audit remain unchanged. `test:forecast-utilization-read` covers real nested/duplicate production-reader contracts and recovery; `test:forecast-utilization-browser` adds full-page horizon/race/empty/export evidence as the ninth additive browser suite. No backend/auth/calculation/normalizer/schema/dependency/diagnostic change or broader reporting/WOS-03B/product acceptance is included; formal current-head and release gates remain open.

## Bounded organization profile editor

WOS-ORG-001 and the profile-entry portion of WOS-ORG-010 are covered by the [organization profile editor task](../tasks/ORGANIZATION-PROFILE-EDITOR.md), `src/pages/OrganizationProfileEditor.tsx`, `src/services/organizationProfileScope.ts`, captured-scope profile/readiness methods in `src/services/api.ts` and `src/services/apiClient.ts`, and the production-service and synthetic browser profile suites. The isolated page is reachable through Governance Settings/readiness and Admin navigation without awaiting unrelated catalog readers. This exposes existing server-authoritative metadata/version/audit behavior, with only a narrow profile date-as-text transport correction that preserves calendar dates in non-UTC server processes. Future saves are scheduled, same-date updates remain mutable and earlier dates conflict; no ETag, immutable-history, environment-branding or whole-guided-setup completion claim is made. Formal dependency/owner/review/UAT/release gates remain open.

`tests/organization-profile-date-smoke.mjs` additionally exercises actual PostgreSQL profile route dates, same-date updates, earlier-date409, scheduled/current/asOf responses and audit in UTC, Asia/Kolkata and America/Los_Angeles on hosted CI. Other date semantics remain out of scope.


## Bounded terminology configuration editor

WOS-ORG-006 and only the terminology-entry portion of WOS-ORG-010 are covered by the [terminology configuration editor task](../tasks/TERMINOLOGY-CONFIGURATION-EDITOR.md), its isolated administration page, captured-context service contract, representative previews and tests. Singular/plural/help text for nine immutable canonical keys uses the existing settings.manage, resolved scope, version transaction and organization-wide audit. The narrow date-as-text correction covers only terminology transport/comparisons. Runtime generation/context guards reject obsolete responses; save feedback survives the existing refresh/remount without re-submission. Existing covered navigation/form/report consumers remain unchanged; no production-email, branding, readiness-completion, immutable-history or midnight-timer claim is made. Formal dependency/review/owner/UAT/release gates remain open.


## Bounded working-calendar inspector increment

The read-only calendar portion of WOS-ORG-008 and only the calendar entry point of WOS-ORG-010 are covered by the [working calendar inspector task](../tasks/WORKING-CALENDAR-INSPECTOR.md), isolated `WorkingCalendarInspector` page, captured-context `workingCalendarInspector` service and production-service/browser/three-timezone date tests. Independent Admin/Governance navigation exposes existing scoped GET calendar/holiday authority without mutations. One captured current-date snapshot is shared by both reads; list/detail retry and context/selection generations reject obsolete callbacks/results. Both unchanged 200-row caps are explicitly disclosed. Saved worker-group version-row IDs and inactive flags are shown without inferred names/lineage. Only the two GET DATE projections change; predicates, ordering, limits, authorization, ownership and response arrays remain unchanged. No full WOS-ORG-008/010, assignment, winning-calendar, capacity or legacy utilization integration credit is claimed. Formal dependency/review/owner/UAT/release gates remain open.

## Integrated import-to-audit acceptance increment

WOS-IAM-005, WOS-CORE-005 and WOS-INT-003 Client Master matching merged in [PR #430](https://github.com/APReddy-AutoBotz/WorkOS/pull/430). The [migration and API suite](../../tests/migration-runner-smoke.mjs) checks both candidate records after an ambiguous CSV row, independent-row processing and versioned receipt replay.

WOS-CLI-001 and WOS-INT-003. [Client rename API tests](../../tests/commercial-lifecycle-postgres-smoke.mjs) cover projects with a matching client ID, projects with a different ID and stale name, and projects with only a legacy name.

WOS-CORE-005 and WOS-IAM-010. Deployment-wide job role definition saves record the actor and before/after values in the same transaction as the change. The existing migration-runner API journey covers create, edit, blocked deactivation, successful deactivation and scoped audit visibility.

WOS-CORE-005. The manual import/export history API creates one scoped audit event in the same transaction as the history row. The existing two-alias API fixture verifies the persisted actor, role, scope and generated ID, and checks rollback on audit failure. Report export browser journeys exercise the single request.

The [integrated journey](../tasks/IMPORT-AUDIT-ACCEPTANCE-JOURNEY.md), forwardported and accepted in PR41 with PR50 retaining historical evidence after PR49 acceptance, provides coherent evidence for WOS-CORE-003/005 and WOS-GOV-002/004: actual React Import / Export, versioned API, disposable migrated PostgreSQL, retained history after reload and a second named account's actual Audit Trail provenance. It distinguishes saved dry-run/success event context from later GET traces, checks another legal entity and denied unassigned scope, and asserts no inspection mutation. No production behavior/schema/permission/grant/dependency change or whole-requirement acceptance is implied. All twelve existing browser suites and formal dependency/review/UAT/release gates remain retained.

## PR-007A commercial drafting evidence (development-only exception)

The [bounded task](../tasks/WOS-04-COMMERCIAL-DRAFTING-FOUNDATION.md) traces WOS-CORE-003–005, WOS-CTR-001–003 and WOS-ENG-001–002/005 to additive migration040, the commercial-drafting schema/service/router, captured-context frontend service and real drafting workspace. Coverage is create-only contracts, seven-model engagement drafts, PO/milestone drafts, immutable future contract terms and neutral legacy project mappings. `test:commercial-drafting-contract` covers strict schemas, dates/decimal strings, opt-in denial and transaction/error boundaries; `test:commercial-drafting-service` covers actual production service mapping, dispatch and context ownership; `test:commercial-drafting-postgres` covers fresh/upgrade, constraints, real API positives/negatives, concurrency and protected audit lineage; browser and real PostgreSQL browser journeys cover the actual React workflow. All prior suites remain mandatory. Exact executed results/head belong in the Draft PR, not assumed from this mapping.

Full material audit evidence is confidential in append-only commercial events; general Audit Trail receives opaque snapshot references only. There is no new default grant, audit-route change, billing eligibility, acceptance, closure or calculation. Client hierarchy, manual projects/workstreams, lifecycle/version convergence, work-date integration, PO consumption and commercial balances remain open. This is not whole PR-007/WOS-04 acceptance, prerequisite completion, merge or production authority.

## PR-007B governed lifecycle evidence (development-only exception)

WOS-ENG-004 and WOS-IAM-005 closure inspection uses retained milestone acceptance events and the database's current milestone viewer authorization. The [milestone approval journey](../../tests/milestone-billing-postgres-smoke.mjs) checks the count before and after final approval. The [lifecycle suite](../../tests/commercial-lifecycle-postgres-smoke.mjs) checks contract, engagement and project scope.

WOS-ENG-004 and WOS-IAM-005. Closure inspection counts released orders with a nonzero committed balance using the same permissions and PostgreSQL balance calculation as the individual order view. [Commitment and confirmation journey](../../tests/support/fixed-fee-approval-journey.mjs)

WOS-CORE-004 and WOS-ENG-004. The amendment API journey checks engagement and project owner coverage against an effective service extension, a future extension and employment ending on the last covered day. [PostgreSQL assertions](../../tests/commercial-amendments-postgres-smoke.mjs)

The [bounded lifecycle task](../tasks/WOS-04-GOVERNED-LIFECYCLE.md) maps additional WOS-CTR-001/003 and WOS-ENG-001–005 portions to additive migration041, separate append-only lifecycle/binding service, exact-version activation, Active/On Hold commands, real project/workstream creation and explicit no-history Proposed legacy promotion. All legacy direct/indirect project CRUD/status/CSV/seed writers converge on the common guarded boundary for governed rows, preserving neutral-only legacy behavior. `test:commercial-lifecycle-contract` covers strict command/permission/transaction contracts; `test:commercial-lifecycle-service` covers production transport and context ownership; `test:commercial-lifecycle-postgres` and the real browser journey cover persisted scope/history/concurrency/projection/legacy-writer behavior. Exact executed results belong in the dependent Draft PR, not assumed here.

Draft snapshots and immutable contract pins remain unchanged; full material lifecycle evidence is commercially protected and shared audit receives opaque pointers only. The new lifecycle-management permission is opt-in, with no default/live grants. Actual existing closure blockers can be inspected, but terminal close/delete is explicitly unavailable because unbilled/balance/consumption/acceptance evidence is not yet implemented. Client hierarchy, amendments, term rollover, work-date integration and remaining financial lifecycle remain open. This is not whole PR-007 acceptance, prerequisite completion or release authority.

The integration review's WOS-ENG-003 historical-promotion correction requires trusted scoped creation provenance and exclusively Proposed history, preserving the exclusion of previously operational or unverifiable legacy records. The PostgreSQL suite exercises real legacy POST/PATCH and both CSV aliases resetting state, pre-scope audit history, neutral snapshots, missing/ambiguous/malformed/client-reported evidence, unchanged rejection snapshots and valid scoped Proposed creation. This gate does not infer historical eligibility from the current status or absence of work rows alone.

## PR-007C scoped client and customer billing profiles (development-only exception)

The [bounded customer-profile task](../tasks/WOS-04-SCOPED-CLIENT-PROFILES.md) addresses WOS-CLI-001–002 through additive migration042, protected client-profile routes/service, an actual scope-owned React workspace, explicit stable client codes, separate nullable legal/display identity, independent customer billing entities/business units and effective-dated acyclic parent-account links. Existing operational industry/status/account owner/organization ownership remain canonical and unchanged. Append-only profile histories use expected versions and current/future dates; no missing legacy legal name/currency is guessed and no contract pin, project/work identity or neutral history is rewritten.

`test:client-profiles-contract` covers strict schema/permission/transaction/error boundaries; `test:client-profiles-service` covers captured frontend identity/scope/transport and stale state; `test:client-profiles-postgres` covers fresh/upgrade/replay, scope/date/version/cycle races, confidential projection/audit isolation and legacy writer/seed compatibility; fixture and actual PostgreSQL React browser journeys are additive. Exact executed results belong to the Draft PR receipt. Protected material evidence and opt-in view/manage permissions introduce no default/live grants; shared audit remains opaque. No retirement, tax/payment identifier, invoice routing, cross-legal consolidation or billing authority is provided. This is bounded development, not whole programme acceptance, independent release review, merge or deployment authority.

Integration correction evidence for WOS-CLI-001–002 also covers real permission configuration discovery, authorized non-Admin role and individual enrollment, revocation, unauthorized grant rejection and unchanged absence of defaults. Frontend permission metadata matches migration042: confidential scoped capabilities are opt-in, not restricted to Admin recipients. Strict billing-unit response validation rejects arrays rather than coercing them into enum strings; service and browser negatives cover both valid enum spellings wrapped in arrays.

## PR-007D governed material amendments (development-only exception)

The [bounded amendment task](../tasks/WOS-04-GOVERNED-AMENDMENTS.md) advances WOS-CTR-003 and related WOS-ENG-001–005 through additive migration043 and explicit protected per-entity previews/commands. Governed adoption is separate from immutable draft/activation history and never silently cascades child terms or recalculates accepted work. Commands validate expected contract/lifecycle/amendment versions, current/future UTC dates, compatible parent adoption, owner/scope/client/model/currency, remaining dates and decimal allocation/dependency limits. New amendment authority is opt-in alongside view/lifecycle permissions, with no default/live grants and opaque shared audit.

Strict contract/service checks and real PostgreSQL/HTTP/React acceptance are additive; all prior fixtures and journeys remain mandatory. Exact executed results belong in the Draft PR receipt. Current governed terms are not historical financial snapshots, consumption, balances or billing authority. Work-date/assignment-policy convergence remains PR-008; whole PR-007 acceptance, terminal closure, formal release review, Ready, merge and deployment remain unavailable/not authorized by this slice.

## PR-008A bounded development evidence

MyTimesheet assurance ownership correction supports WOS-CORE-003/005 and WOS-NFR-UX-001/005: current-week/identity editor ownership prevents delayed reads or save outcomes from relabeling another period's evidence. `test:timesheet-ownership-browser` covers controlled delayed read/save, return-to-week and identity replacement races, with loading/save guards and current-owner completion. This complements, rather than replaces, real PostgreSQL and work-assignment browser acceptance.

| Requirement portions | Implementation | Required executable evidence | Status |
|---|---|---|---|
| WOS-CORE-003–005; WOS-RES-002/009; WOS-TIM-004/008/009/011 | Shared manual/import dated assignment and work authority; scoped worker and independently adopted governed parent timelines; server non-billability; append-only submission/decision evidence; protected correction and all-entry period decisions; neutral legacy preservation and operator assurance | `test:work-assignment-policy`, `test:work-assignment-postgres`, `test:work-assignment-journey`; migration044 fresh/043 upgrade/replay; retained full CI and browser matrix | Bounded development slice only; hosted exact-head outcome recorded in dependent Draft PR. Full PR-008 and formal acceptance remain open. |

## PR-008B bounded development evidence

| Requirement portions | Implementation | Required executable evidence | Status |
|---|---|---|---|
| WOS-CORE-003–005; bounded WOS-TIM-005/008/009/011/012; UX-001/005 | Scoped append-only Weekly-boundary increments/aggregate limits/comments; decimal-safe manual/import authority and replacement overlays; separate capture references; old/new content-date guards; policy editor and lossless compatibility grid | `test:work-capture-policy`, `test:work-capture-grid`, `test:work-capture-service`, `test:work-capture-postgres`, `test:work-capture-journey`; migration045 fresh/044 upgrade/replay; all retained exact-head gates | Bounded development only. Exact execution belongs in the dependent Draft PR. Full categories/evidence/modes/overtime/deadlines/reopen and whole PR-008/formal acceptance remain open. |

PR-008B scope-recovery correction supports WOS-NFR-UX-001/005: delayed-response browser evidence covers a failed organization switch during preflight or POST, replacement reads before and after settlement, stale assurance suppression and explicit authoritative reload before editing resumes. The retained original candidate and independently reviewed correction are distinct evidence.

### PR-008C bounded continuation: explicit daily/weekly presentation

WOS-TIM-001 and the retained WOS-CORE-003–005 / WOS-TIM-004–006/008–009/011–012 controls are addressed by the fresh dependent candidate in `docs/tasks/WOS-04-WORK-CAPTURE-MODES.md`. Additive migration046 and scoped append-only settings enable daily/weekly presentation explicitly, with no default/grants or approval/calendar re-keying. The complete-header revision contract, deliberate legacy omission behavior, manual/import timing parity, OLD/NEW period guards and lossless exact/unseen entries have dedicated `work-capture-modes` unit, transport, PostgreSQL/API and real React journey test sources. This is implementation traceability, not executed acceptance proof: fresh exact-tree local/independent review and exact-head hosted gates must pass. Unavailable earlier local evidence is not reused; PR008A/B and whole-PR/formal acceptance statuses remain unchanged.


PR-008C integration adds WOS-NFR-UX-001/005 response-boundary evidence: malformed capture-mode histories/projections and append acknowledgements reject before editor publication, while empty and bounded truncated histories remain supported. Mode-aware timing coverage retains keyed week/identity isolation and explicit reload after abandoned-command settlement.

### PR-008D bounded continuation: work-entry evidence links

WOS-TIM-003 evidence-link dimension is implemented as an optional per-entry URL in [PR-008D](../tasks/WOS-04-WORK-ENTRY-EVIDENCE.md). The current integration includes corrected PR57 `01bb4fa6de46ddf210915a85f94381b81c6be5b9`, merged at `07967fddfe8ae0e6304d338db2f71b9f7e3a2198` after exact-head acceptance. Migration047, shared manual/import omitted-field preservation, evidence-only revisions, immutable correction snapshots and real React/API/PostgreSQL gates cover this bounded dimension. Remaining entry dimensions and full PR008 acceptance remain open. The owner subsequently authorized reviewed integration; the original development-only exception is historical. This Draft still requires its own local acceptance, independent exact-head review and hosted checks before an eligible merge. No release or deployment acceptance is inferred.

### PR-008E bounded continuation: descriptive work references

WOS-TIM-003's optional task/ticket/milestone reference text is implemented in [PR-008E](../tasks/WOS-04-WORK-ENTRY-REFERENCE.md), integrated with accepted PR58 `a7d8da030d10686a8ca317df592a8c76670ba0c6`. Additive migration048, manual/both import contracts, independent metadata omission/clear preservation, reference-only revisions and immutable history have dedicated unit/PostgreSQL/React gates. This text is not an authoritative milestone binding, source identity or duplicate/financial key. Independent exact-head review and new integration acceptance remain required; the original review deferral is historical. Full TIM003/PR008 and release acceptance remain open.

### PR-008F bounded continuation: buyer-configurable required evidence

WOS-TIM-005's evidence requirement is addressed by [PR-008F](../tasks/WOS-04-REQUIRED-EVIDENCE-POLICY.md), integrated with accepted PR59 `c0a62519f544d752da2678e29eb8da50df4f679b`. The existing capture policy gains an opt-in positive-entry URL requirement, independent of text references and with no default adoption. Migration049 preserves old rules/work/history and adds deferred SQL enforcement. Manual/import parity, legacy option inheritance, effective opt-out, immutable decisions/corrections, fresh/048 upgrade/replay and actual React/API/PostgreSQL configuration/entry journeys have dedicated tests. Fresh independent review and exact-head integration checks remain required under the owner's subsequent authorization; the original review deferral is historical. Full TIM005/PR008 and release acceptance remain open.

PR-008F integration adds bounded WOS-NFR-UX-001/005 response validation: unknown required-evidence flags and unverifiable latest-policy projections reject before editor publication; malformed append acknowledgements require reconciliation without automatic retries.

### PR-008G bounded continuation: deterministic identical-entry flags

[PR-008G](../tasks/WOS-04-IDENTICAL-ENTRY-FLAGS.md) addresses WOS-TIM-012's flagging alternative within one saved header on accepted PR60 `703ed725e689ae133f6d4c375c76fc2829a0dec2`. Complete canonical content equality groups distinct actual persisted entries; exact decimal quantities and all context/comment/reference differences are preserved. Manual reads/saves expose server-derived diagnostics; worker and approver see last-saved advisories separately from the immutable new-submission summary. Migration050 adds only nullable diagnostic metadata, leaves old submissions unchecked and retains existing immutability. Dedicated unit, real PostgreSQL/API and React/API/PostgreSQL tests cover legacy/fresh/upgrade/replay, scope/CAS/history, zero/hidden/weekend entries and unchanged import partial-result semantics. No hard rejection, work deletion or financial effect is added. Cross-header/upstream source identity, full TIM012/PR008, integration and release acceptance remain outstanding.

Current owner authorization supersedes the historical review/merge deferral above. Fresh local acceptance, independent exact-head review and hosted gates are required before integration; release and buyer acceptance remain open.

PR-008G integration also addresses bounded WOS-NFR-UX-001/005 response integrity: work-type diagnostics require a literal allowed string; malformed coercible arrays cannot enter the typed projection. The unused-field edge has regression evidence and separate correction review requirements.

### PR-008H bounded continuation: retained submission and correction history

[PR-008H](../tasks/WOS-04-WORK-SUBMISSION-HISTORY.md) makes WOS-TIM-008/specification retained evidence inspectable from existing worker/approver workspaces, dependent on unchanged PR61 `5b301346688b324af6913ae2ef4d66d2be31b7de`. Pre-implementation plan commit `2b4d596` defines the read-only bounded contract. Existing header-list permission and role/scope predicates are shared verbatim by the paginated history reader; stored exact work dimensions and recorded decisions are allowlisted, with absent legacy metadata and missing history explicit. No workflow, policy, grant, schema, work or financial behavior changes. Unit/transport, real PostgreSQL/API and React/API/PostgreSQL tests cover all header-role branches, immutable correction/approval/import histories, legacy empty/omitted fields, cursor bounds, read neutrality, retry and late owner/header responses. Broader reopen/correction workflow, TIM008/PR008 and integrated acceptance remain open; optional formal reviews are deferred and outstanding.

Current owner authorization supersedes PR-008H historical development-only review/merge deferrals. Integration uses accepted PR61 correction `e7439e3f8e57e39b925c10e316c5b7ce18fb2d40`; fresh local evidence, independent exact-head review and hosted checks remain required. Full TIM008/PR008 and release acceptance remain open.

PR-008H integration adds bounded WOS-NFR-UX-001/005 strict response validation: historical work type and decision status must be literal allowed strings; malformed coercible values fail closed with negative regression coverage.

### PR-008I finite completeness map and named-role capture evidence

[The PR008 checklist](../tasks/WOS-04-PR008-ACCEPTANCE-CHECKLIST.md) accounts for all28 approved requirement IDs through immutable PR62:4 implemented ordinary boundaries,20 partial,4 missing (engineering classifications, not milestone credit). It defines finite R1–R10 outcomes, eight explicit business-decision groups and separate evidence/release gates. [PR-008I](../tasks/WOS-04-CAPTURE-ROLE-ACCEPTANCE.md) implements E1 only: real named Employee daily save/reload and Weekly UI submission, distinct approver required-reason rejection, Employee correction/UI resubmission, approval and retained history inspection. Exact quantities/references, actor IDs, immutable snapshots/decisions, denied worker decisions/retained overwrites/future content and legacy preservation are executable. No Admin/API substitution for worker submission, product runtime change, grant, schema or dependency change. Optional formal reviews and full PR008/integrated acceptance remain outstanding.

PR-008I current integration uses frozen PR62 `0f7f1eab7286cd9dc20e6d79879573ac1340539b` under the owner's later reviewed-integration authorization. The linked 28-row matrix is a preserved historical snapshot, not current readiness or approval evidence. Parent acceptance, the named Employee/approver journey, retained checks and independent exact-head review remain required; broader PR008 and release acceptance remain open.

### PR-008J: explicit overtime capture thresholds

WOS-TIM-005 and retained CORE003–005 controls are addressed by [R2 / PR-008J](../tasks/WOS-04-OVERTIME-CAPTURE-POLICY.md), dependent on unchanged PR63 `b40712739d613d5fef9f8b4926d70f1e691e9b08`. Pre-implementation plan commit `c60292ad5bcc5faceff37cd7282a42ecba19c995` resolves the eight apparent decision groups using approved sources: configuration mechanics are not eight owner blockers. No buyer values/defaults are activated. Migration051 adds nullable explicit daily/Weekly standard thresholds and warn/block treatment, current scoped worker/approver/import warnings, immutable capture references and persisted batch diagnostics. Existing exact all-header/all-state aggregation, hard maxima, assignment/period/CAS/approval and replay/history behavior are preserved. Unit/production transport, fresh/050 upgrade/replay, concurrent/API/direct-SQL and real named Employee/settings/import/approver journeys provide executable evidence. This is the bounded standard-threshold capture outcome; payroll, legal overtime, premium valuation, overrides/exception approval and financial effects are excluded. Full TIM005/PR008, remaining R outcomes and integrated acceptance are not claimed. Optional formal reviews remain deferred/outstanding.

### PR-008J reviewed integration checkpoint — 2026-11-15

The owner's subsequent authorization supersedes this package's historical review/scan/merge deferral and original fixed-Draft dependency. Current integration includes accepted PR63/main `68d292a77730194ef428b42695aaefe33d429b72`. Bounded WOS-TIM-005 and WOS-CORE-003–005 evidence, response-validation corrections, exact executed gates and pending review/browser/hosted gates are recorded in [the package task](../tasks/WOS-04-OVERTIME-CAPTURE-POLICY.md#integration-evidence--2026-11-15-in-progress). Keep Draft until those gates pass. Retain migration051 and all history/guards on rollback; no deployment, whole PR008 acceptance or earlier security-finding closure is implied.

### PR-008K: legal-entity Weekly submission deadlines and grace

[PR-008K](../tasks/WOS-04-SUBMISSION-DEADLINE-POLICY.md) addresses WOS-TIM-007 and retained CORE003–005 / TIM008/011 controls on unchanged PR64 `e80fdc634277ffd05648117f98ff345c4e60054f`. The pre-code plan selects an explicit supported UTC Weekly end-date profile and buyer-entered offset/time/grace/warn-or-block values, with no defaults/adoption. Migration052 adds nullable configuration, immutable new-submission timing, saved batch results and a deferred Submitted-transition guard. Draft saves and accepted decisions preserve existing semantics. Manual/both imports, preview/apply/replay, old omitted settings, negative scope/CAS, missing authority, exact deadline/grace equality/year boundaries, real named Employee preview/Draft work, Admin import submission/approver retained evidence and late-response suppression have executable gates. Existing Employee UI submission/correction cycle remains a separate retained gate. Browser tests do not override server time or rename API submissions as Employee UI submissions; valid short initial periods exercise current-clock enforcement, ordinary seven-day periods exercise calendar arithmetic. Canonical `work_period.submission_overdue` recipient/event delivery remains its specified PR009/notification dependency; none is emitted or scheduled. Additional regional/timezone/group profiles are unsupported extensions, not implied buyer policy. Optional formal reviews and full R3/PR008/integrated acceptance remain outstanding.

### PR-008K reviewed integration checkpoint — 2026-11-15

The owner's subsequent authorization supersedes this package's original fixed-Draft and review/scan/merge restrictions. Current integration includes accepted PR64/main `99bb7249d1f8ff4d2a223b293d2e72699afc4f79`. Bounded WOS-TIM-007 and retained CORE003–005/TIM008/011 evidence, response-validation corrections and pending gates are recorded in [the package task](../tasks/WOS-04-SUBMISSION-DEADLINE-POLICY.md#integration-evidence--2026-11-15-in-progress). Keep Draft until fresh local acceptance, independent exact-head review and hosted gates pass. Retain migration052 and immutable history/guards on rollback; notification delivery, full R3/PR008, buyer UAT and deployment remain separate.

### PR-008L: explicit source identity and source-linked duplicate contract

[PR-008L](../tasks/WOS-04-WORK-SOURCE-IDENTITY.md) addresses WOS-TIM-003/011/012 and retained CORE004/005/TIM008 controls on unchanged Draft PR65 `4b34af26ea2400c9b81af8d909ced6edbd4755be`. Pre-code plan `42b68e2fa7223134ec4122e5cea9260fd1ed172b` selects D5's explicit scoped namespace/ID and conservative create/conflict contract. No source IDs/defaults/links are inferred. Nullable migration053 and append-only claims prevent identified work from being captured twice across headers/workers/states, changed, cleared or rebound by replacement. Exact case/Unicode/decimal identity, independent omitted-metadata preservation, staged import duplicate checks, both import aliases/optional exact CSV columns, stable replay, immutable source snapshots/audit and new-client acknowledgement have unit/real PostgreSQL/API/React gates. Recorded source-linked cells are read-only; ordinary untagged work retains prior behavior. The real Employee UI captures/reloads/preserves source keys/zero/weekend/hidden work, import UI rejects collisions and proves capture acknowledgement, and approver/history views retain exact keys with late-owner suppression. Source keys are self-asserted metadata, never actor/provider verification or financial authority. Untagged cross-source inference, changed-source versioned amendments/live connectors and full R5/PR008/integrated acceptance are not claimed. R3 UTC-only and notification/integration limits remain unchanged; optional formal reviews stay outstanding.

### PR-008L reviewed integration checkpoint — 2026-11-15

Current owner authorization supersedes this package's historical fixed-Draft and review/scan/merge restrictions. Integration includes accepted PR65/main `956eb09cc88869a17793b3e862c4d45d596e8786`; bounded WOS-TIM-003/011/012 and retained CORE004/005/TIM008 evidence, lockfile reconciliation and remaining gates are recorded in [the package task](../tasks/WOS-04-WORK-SOURCE-IDENTITY.md#integration-evidence--2026-11-15-in-progress). Keep Draft until fresh local acceptance, independent exact-head review and hosted gates pass. Retain migration053, immutable claims/history/checks and guards on rollback. No provider verification, inferred links, changed-source amendment, financial authority, full milestone or deployment acceptance is implied.

## PR-008M structured workforce capabilities

WOS-WKF-004/008 and CORE004/005 continue through [worker capabilities](../tasks/WOS-04-WORKFORCE-CAPABILITIES.md), based on unchanged PR66. Migration054 adds scoped append-only capability profiles without seeding labels, grants, buyer defaults or legacy claims. Existing workforce permissions/relationship scope govern worker editor/history and exact planner filtering; explicit certification dates/no-expiry do not imply verification, proficiency rank, capacity or staffing authority. Shared/production transport, fresh/053 upgrade/replay, real PostgreSQL/API/CAS/scope and real HR/Employee browser journeys provide the bounded engineering evidence; exact-source retained/hosted receipts belong to the dependent Draft. Remaining R8 demand/assignment integration and R1/R4/R6/R7/R9/R10, formal reviews, integration/UAT/release acceptance remain open.

### PR-008M reviewed integration checkpoint — 2026-11-15

Current owner authorization supersedes the package's historical fixed-Draft and review/scan/merge restrictions. Integration includes accepted PR66/main `2a8828f9b0762cef514ab670882d12e6dffd2c0f`. Bounded WOS-WKF-004/008, WOS-CORE-004/005 and WOS-NFR-DAT-005 evidence and remaining gates are recorded in [the package task](../tasks/WOS-04-WORKFORCE-CAPABILITIES.md#reviewed-integration-checkpoint--2026-11-15). Keep Draft until local acceptance, independent exact-head review and hosted gates pass. Retain migration054, capability versions and audit on rollback; a compatible binary is required for edits. No new grants, verified certification, inferred rank/capacity, full R8 or enterprise release acceptance is implied.

## PR-008N demand-to-recorded-assignment journey

RES007, RES001/006/009, WKF004/008 and CORE004/005 continue through [resource demand](../tasks/WOS-04-RESOURCE-DEMAND.md). Migration055 creates scoped immutable demand definitions and exact assignment/capability-reference evidence without defaults/grants/backfill or source mutation. Existing project/worker scopes and allocation permissions govern complete version commands, deterministic whole-range capability candidates and explicit existing-assignment references. Real API/SQL/CAS/scope/history and actual Allocation Control React/API/PostgreSQL evidence close the bounded recording/linking journey; quantities remain in original units and planning status is explicit. This does not calculate capacity, reserve assignments, certify provenance, grant approval or infer quantitative fulfilment. R6/R7/R9 authority integration, other finite outcomes and formal/integration/UAT/release gates remain outstanding; exact-source receipts belong to the dependent Draft.

### PR-008N reviewed integration checkpoint — 2026-11-15

Current owner authorization supersedes this package's historical fixed-Draft and review/scan/merge restrictions. Integration includes accepted PR67/main `3d83653f54200ba7394c8cf7ea6fa00ec33c5f6b`; local acceptance, independent exact-head review and hosted gates remain required before merge. See [the package evidence](../tasks/WOS-04-RESOURCE-DEMAND.md#reviewed-integration-checkpoint--2026-11-15) for WOS-RES-007 and retained RES-001/006/009, WKF-004/008 and CORE-004/005. Preserve migration055 roots/versions/source snapshots/guards/audit on rollback. No inferred capacity, fulfilment, approval or full R8/release acceptance is implied.

## PR-008O effective capacity through demand planning

WKF003/005/007/008, ORG008, RES003/004/005, TIM010 and CORE004/005 continue through [effective worker capacity](../tasks/WOS-04-EFFECTIVE-WORKER-CAPACITY.md) on fixed PR68. Pre-code plan `785f5d98cbd1cad82f83eb439172525c94ac88fe` selects the R6 prerequisite for R7/R9 instead of another documentary surface. Migration056 creates empty scoped immutable prospective schedules and retained calculation evidence, with no backfill/defaults/grants or source edits. Explicit baseline, part-time percentage and all seven daily quantities must agree exactly. Existing calendar precedence and effective legal-entity country authority resolve each date; unconfigured, ambiguous or expired references remain unavailable. Real approved absence and calendar holidays reduce capacity once; noneligible profiles contribute zero eligible denominator while availability is separate. Unknown multiday legacy allocations/overlapping partial records are never spread or treated as zero. Real database/API/browser evidence exercises configuration → genuine leave approval → owned period totals → demand candidate availability and immutable retained results. No quantity conversion, ranking, reservation, approval or financial authority is added. R6's unresolved legacy/reference cases and R9's older report reconciliation remain open, along with the finite R1/R4/R7/R9/R10, R3 delivery, R8 downstream integration and E2/E3 gates. Optional formal reviews remain outstanding.

### PR-008O reviewed integration checkpoint — 2026-11-15

Current owner authorization supersedes this package's historical fixed-Draft and review/scan/merge restrictions. Integration includes accepted PR68/main `b4beea218d5bd46c0396f5149dd05531420523ac`; local acceptance, independent exact-head review and hosted gates remain required. See [the package evidence](../tasks/WOS-04-EFFECTIVE-WORKER-CAPACITY.md#reviewed-integration-checkpoint--2026-11-15) for bounded WKF-003/005/007/008, ORG-008, RES-003/004/005, TIM-010 and CORE-004/005. Preserve migration056 profiles, result/source evidence, guards and audit on rollback. Unavailable legacy authority, broader reconciliation and buyer/release acceptance remain open.


PR-008O correction evidence for WOS-WKF-003/005, RES-003/004/005 and CORE-004/005: additive migration056a preserves exact percentage validation; independent UI uncertainty recovery and strict status/calendar-tier decoding close reviewed correctness gaps. See the capacity package correction checkpoint; corrected-head acceptance remains required.

## PR-008P percentage assignment version authority

RES001/002/003/009 and CORE004/005 continue through [assignment versions](../tasks/WOS-04-ASSIGNMENT-VERSION-AUTHORITY.md) on fixed PR69. Pre-code plan `9f497ca486d3bcb7ff2e7c23289d0a253055062a` selects the existing percentage source, without inventing range-hours allocation or percentage↔hours denominators. Migration057 adds empty immutable scoped history; each future actual source mutation captures exact persisted quantity, full snapshot/revision and server writer/source/batch metadata atomically, including manual/both imports/soft end and explicitly Database SQL provenance. Pre-tracking state is honestly observed at first change, never reconstructed/backdated. A strict scoped reader and full source+ledger CAS editor perform real percentage updates, show separate R6 hours, preserve the legacy selected overlap/date/billability/approval-record behavior and withhold former out-of-scope worker/project history. New work submissions pin current assignment version IDs while prior snapshots and existing demand references stay unchanged. Real PostgreSQL fresh/056 upgrade/replay, API/direct-SQL/transport and named Employee/Allocation Control browser gates provide bounded evidence. Legacy writer numeric coercion remains unchanged; history captures the stored value, while the guarded editor preserves exact decimal strings. Hours allocation/conversion, cost/revenue rate treatment, effective capacity-based overlap policy, configurable material approval and complete R7/R6/PR008/integration acceptance remain outstanding. Optional formal reviews remain deferred.

The assignment reader projects only observed model and project-binding ID. Full observed contract/engagement/version pins remain in the immutable server ledger; the reader does not disclose them through work/assignment-read permission. A real governed-assignment owned-read test and strict client projection contract cover this boundary.


### PR-008P reviewed integration checkpoint — 2026-11-15

Current owner authorization supersedes historical fixed-Draft and review/scan/merge restrictions. Integration retains accepted capacity/main `f68d605d364941893836060f541ae021c70d654f`, including exact056a validation and owned evidence recovery. See [the assignment package evidence](../tasks/WOS-04-ASSIGNMENT-VERSION-AUTHORITY.md#reviewed-integration-checkpoint--2026-11-15) for bounded WOS-RES-001/002/003/009 and CORE-004/005. Local acceptance, independent exact-head review and hosted gates remain required. Preserve057 versions/pins/guards/audit on rollback; no inferred conversion, approval or full R7/release acceptance.


PR-008P correction for WOS-RES-003/009 and CORE-004/005: allocation approval/audit writers exclude private commercial query enrichment, and work capture reads the ledger after obtaining source locks so concurrent SQL updates cannot mismatch quantity and version. Real scoped API disclosure negatives and blocked-writer work-submission regression pass. See the assignment task's correction checkpoint for retained evidence and pending acceptance. Preserve migration057 and historical ledger/work/audit records on rollback; no new migration, conversion or broader release acceptance.

## PR-008Q own-worker period integration

WOS-WKF-007 and CORE003–005, retaining IAM003/005/010, WKF003/005 and RES001/009, advance through [own-worker planning](../tasks/WOS-04-OWN-WORK-PLANNING.md) on fixed PR70 `0264c84ce5ebe4710d97859cf35ade996d91f012`. The pre-code plan reconciles R7 configurable mechanics versus genuinely unspecified distribution/conversion. A canonical server-account-bound own read joins explicit-period R6 capacity, bounded R7 original-unit assignments/version references and current saved work/latest retained submission decisions. Actual Employee Workspace links read-only existing version/history components and existing named Employee work capture. No migration/default/backfill/grant, financial writer, conversion, approval or legacy coercion change. Production transport, real PostgreSQL/API canonical/negative/paging/zero/unavailable/read-neutrality and real Employee UI Draft→Submitted→Rejected→corrected Submitted→Approved refresh/history tests provide bounded engineering evidence. Manager decisions use the unchanged API, not a renamed approver UI claim. No identity-provider/UAT, full utilization/action/planner integration, R6/R7/R10 or milestone acceptance. Optional formal/independent reviews remain deferred/outstanding.


### PR-008Q reviewed integration checkpoint — 2026-11-16

Current owner authorization supersedes historical fixed-Draft/review/merge deferrals. Own-work planning integrates accepted main019aa52cb0e7e1ff35c0a8984672edd1c9bb6d58 and retains the corrected assignment/capacity controls. See the own-work planning task for WOS-WKF-007 and CORE-003/004/005 scope, literal-state regression and acceptance receipts. Final independent/hosted acceptance remains required. No new migration, grants, source writes, unit conversion or financial/approval authority. Rollback preserves all prior ledgers and hides the new view; broader reconciliation, security and buyer/release acceptance remain open.

## Current selected-role security integration — 2026-11-16

WOS-IAM-003/005/008/010 and WOS-NFR-SEC-003/004 receive bounded evidence through [current role authority](../tasks/WOS-04-CURRENT-ROLE-AUTHORITY.md). Shared identity guards reject removed selected roles and disabled accounts before scoped and identity-only routes. Signed provider provenance preserves all active mapped-group alternatives; permission and data scope remain independently enforced. Middleware, real PostgreSQL/API, signed-provider callback, commercial and migration regressions accompany the change. Exact integrated review and hosted acceptance remain required; per-session logout revocation and broader security findings remain open.

## Protected identity administration security increment — 2026-11-16

[Protected identity administration](../tasks/WOS-04-PROTECTED-IDENTITY-ADMINISTRATION.md) addresses bounded WOS-IAM-003/005/006/010, CORE-003/005 and NFR-SEC-002/004/005. Workforce profile/import and identity integration cannot implicitly grant security authority. Real API tests cover code-derived roles, explicit roles, credential replacement/reset, organization-audit and provider-bound targets, disabled/pending provider links, both import aliases, batch rollback and existing-account username collision safety. Mapped-only account maintenance preserves omitted local roles. No schema migration, new grant or production fallback; exact-head review and full acceptance remain required.

Protected identity correction: IAM-003/005/006/010 and CORE-003/005 include explicit legacy unlink across both subject columns, durable Disabled binding, safe state audit and current locked callback revalidation. Candidate32f9026's passing hosted CI is insufficient because independent review reproduced incomplete revocation. See the protected identity task correction checkpoint; corrected-head acceptance remains required.


Verified database TLS candidate: WOS-NFR-SEC-001/007/008/013, MNT-005 and DPL-003 map to `server/database-connection.mjs`, API/migration/seed callers, `tests/database-tls-smoke.mjs`, environment and production-startup tests; see [task](../tasks/WOS-03-VERIFIED-DATABASE-TLS.md). Accepted in PR164 after independent review and exact-head/main CI each passed all 76 steps.


Setup read security: CORE-003, IAM-003/004/005/010, WKF-006/007/008, ORG-010, NFR-SEC-004/008/013 and PRV-001 map to [setup read boundaries](../tasks/WOS-02-SETUP-READ-BOUNDARIES.md), shared setup routes/async handler, real PostgreSQL read negatives and v1 failure-envelope tests. Accepted in PR165 after exact-head and main CI each passed all 77 steps and independent review passed.


Bounded authentication throttling: WOS-IAM-001; WOS-CORE-003/005; WOS-NFR-SEC-001/002/008/013, MNT-005 and DPL-003 receive bounded evidence through [the task](../tasks/WOS-04-BOUNDED-AUTH-THROTTLE.md). Shared limiter/proxy modules, environment validation, actual HTTP negative tests and authoritative audit IP selection address memory retention, malformed limits and forwarded-header spoofing. Persistent/distributed throttling remains open; final exact-head acceptance is required.


The [security evidence ledger](../05-delivery/SECURITY_ACCEPTANCE_LEDGER.md) consolidates accepted bounded corrections and remaining release work. PR166's final documentation delta retains the independently reviewed authentication runtime and tests unchanged; exact final-head acceptance remains recorded in its PR.


Durable session revocation: WOS-IAM-008/010, CORE-003/005, NFR-SEC-001/003/004/012/013, MNT-005 and DPL-004 map to [the session task](../tasks/WOS-04-DURABLE-SESSION-REVOCATION.md), shared identity/logout controls, browser logout recovery, migration057a and real PostgreSQL/browser/provider negatives. Existing active-account/role/scope authority remains independently enforced. Configuration-change auditing, administrative revoke-all and broader security acceptance remain separate.


Independent leave decisions: WOS-IAM-003/005/010, WOS-APR-001/002/004/006, WOS-CORE-005 and WOS-NFR-SEC-004/012 map to [the leave decision task](../tasks/WOS-05-INDEPENDENT-LEAVE-DECISIONS.md), shared transactional authority, Teams rejection, migration057b and actual PostgreSQL/browser negatives. Valid current scoped delegation and cancellation remain supported. Other delegation domains remain separate.

Current workforce identity in PR168: WOS-IAM-003/005/009/010, WOS-CORE-003 and WOS-NFR-SEC-004 map to the shared identity guard, qualified director SQL, canonical issuance/refresh and `tests/live-workforce-bindings-postgres-smoke.mjs`. Retained sessions cannot preserve obsolete worker/director scope; canonical null bindings deny worker scope without denying unlinked administrator authority. Provider membership refresh and unrelated delegation domains remain separate.

Operational CSV safety: WOS-NFR-SEC-008 maps to the shared cell encoder, generic/Timesheet Approval consumers, hostile header/value regressions and real browser downloads. WOS-RPT-006 and WOS-NFR-PRV-005 retain existing export scope, filtered output and audit behavior; this package does not claim full export-governance acceptance. See [the task](../tasks/WOS-07-OPERATIONAL-CSV-SAFETY.md).
Production Compose wiring for WOS-IAM-008 is checked with a fractional session lifetime. Runtime environment tests cover invalid settings and the default. The real PostgreSQL session suite checks the issued expiry and denial after expiry. Auditing changes to this setting remains open.

WOS-IAM-001 and WOS-NFR-SEC-001/002/013: shared auth throttle migration 057c, API middleware and `test:persistent-auth-throttle` verify durable replica budgets and safe storage failure.

The production frontend build verifies WOS-ORG-005 document branding in `tests/document-metadata-smoke.mjs` and exercises the compiled login route in `tests/production-frontend-browser.mjs`. Build output checks cover default and configured metadata and a server-only environment marker. The compiled login check verifies that the deployment favicon survives runtime branding initialization.


Notification diagnostics: WOS-IAM-005/010, CORE-003, INT-002/004, NFR-SEC-004/008/013 and PRV-001 map to scoped delivery SQL, the typed diagnostic projection, new notification writes, historical integration/audit readers and real API/browser negative tests. See [the task](../tasks/WOS-05-NOTIFICATION-DIAGNOSTIC-BOUNDARY.md). Broader notification policy/retry and deployment-wide support access remain separate.

WOS-APR-004 named-stage delegation merged at `0e423dd0` in [PR #413](https://github.com/APReddy-AutoBotz/WorkOS/pull/413). The [database journey](../../tests/canonical-delegation-postgres-smoke.mjs) exercises new-instance scope, actual decision actors and retained history across work, assignment changes, creation and leave. The [upgrade test](../../tests/named-stage-delegation-upgrade.mjs) checks existing records across migration 136. The [overdue notification journey](../../tests/named-stage-delegation-overdue.mjs) verifies distinct and overlapping recipient roles, prior revocation and retained acknowledgements.

WOS-APR-005. The [assignment and leave deadline journey](../../tests/assignment-leave-stage-deadlines.mjs) checks explicit policy duration, stage boundaries and overdue status through the scoped approval APIs. The assignment creation and leave browser journeys exercise the duration field and deadline display.

Legacy approval/delegation: WOS-CORE-003/005, WOS-IAM-003/005/010, WOS-APR-004/005 and WOS-NFR-SEC-004/008/012 map to the bounded legacy delegation router/scope, immutable owner and current-authority validation, shared inbox/decision/SLA/Teams/command-center predicates, actual PostgreSQL/API negatives and browser refusal/correction journey. See [the task](../tasks/WOS-05-LEGACY-APPROVAL-SCOPE.md). Source-specific decisions and final release gates remain separate.

Settings persistence outcomes: WOS-CORE-003/005, WOS-NFR-OBS-005 and WOS-NFR-UX-003/005 map to AdminSettings guarded acknowledged saves/load retry and the real React/API/PostgreSQL journey. This is not full configuration-versioning acceptance; see [the task](../tasks/WOS-02-SETTINGS-SAVE-OUTCOMES.md).

## PR-008R explicit native-unit overlap enforcement

WOS-RES-003 and retained RES001/002/009, CORE003–005 advance through [assignment overlap policy](../tasks/WOS-04-ASSIGNMENT-OVERLAP-POLICY.md) on fixed PR71. Pre-code plan selects explicit buyer-entered native-percentage thresholds, not a new read surface or capacity conversion. Configuration/adoption→manual/guarded-edit/both-import/SQL enforcement→visible warnings/blocks→immutable source-version/batch decisions is one complete bounded functional outcome. Migration058 installs no values/grants or history/source conversions. Exact disjoint/equality/precision, prospective/CAS/adoption compatibility, versioned staged preview/apply/replay, apply-only legacy parity, SQL contention, fresh/057 upgrade/replay, production transport and real Allocation Control/import/history journeys provide engineering evidence. Old work and policy decisions remain unchanged. R7 range-hours distribution/conversion basis, effective financial treatment/selected approval and R6/R9 integration remain outstanding; native-unit configuration is implemented but unadopted for a buyer until entered explicitly. R1 remains missing category/context implementation, not a blanket buyer-policy blocker. Optional independent/formal reviews remain deferred/outstanding; no full R7/PR008, integration/UAT/release acceptance.

WOS-TIM-002 and WOS-TIM-003 map to migration 059, the scoped work category API, category-aware capture and import, and the PostgreSQL and browser acceptance suites. [Acceptance evidence](../tasks/WOS-04-WORK-CATEGORY-CONTEXT.md)

## PR-008T approved actual-work/capacity reconciliation

WOS-TIM-010, WKF005/007, CORE003–005 and bounded RPT002/006 advance through [approved actual-work reconciliation](../tasks/WOS-04-ACTUAL-WORK-RECONCILIATION.md), based on unchanged PR73 `2b6ca9544c2a49974b3d98be8bc0122aaaeb4873`. Pre-code plan `5c395feec192262ec4f1974d95eff721df969419` and [finite remainder](../tasks/WOS-04-REMAINDER-AFTER-PR73.md) separate implementation, composite proof and actual missing policy. Retained canonical inclusion/Approved decisions feed exact operational actual hours over unchanged R6 eligible capacity; own/report selected periods share that source, and additive empty migration060 retains immutable calculation/server CSV/hash evidence with source CAS, request replay and existing export audit. No defaults, conversion, financial/approval authority, private work/leave text or source mutation. Dedicated pure/production transport, real PostgreSQL fresh/059 upgrade/replay/concurrency and real React/API/PostgreSQL manual/import/approver/own/report/history gates provide bounded engineering evidence; final retained/hosted results belong to the exact Draft head. Known zero, unresolved legacy authority, future dates, weekday-only legacy intake, matching and intentionally differing legacy vectors are explicit. This addresses only the selected actual-work E2 subcase; broad R6–R10, PR009 dependencies, historical/report parity, E2/E3 and optional independent/formal reviews remain outstanding. No overall PR008 acceptance is claimed.

## PR-008U calendar-backed full-day leave intake

WOS-WKF-003/005/007, ORG008 and CORE003–005, retaining RES003/004/005 and TIM010, advance through [calendar leave intake](../tasks/WOS-04-CALENDAR-LEAVE-INTAKE.md) on unchanged PR74. Pre-code plan `83465f7eb801fa0acde97335e9132fa0341275c1` selects the existing calendar/absence dependency after resolving why forecast horizons do not define missing quantity conversions. Additive empty migration061 and nullable request reference retain exact new per-date full-day evidence. Scoped quote → existing real request/edit/paid balance → both existing decision entry points → immutable revisions → R6/own/actual/CSV preservation is one bounded functional path. No annual entitlement/accrual, authorization/approval hierarchy, work/financial authority, defaults/grants, half-day policy or legacy conversion is invented. Dedicated pure/production transport, real PostgreSQL fresh/060 upgrade/replay/concurrency and actual named Employee/manager React/API/PostgreSQL gates distinguish genuine intake from legacy fixtures. Final exact-head retained/hosted receipts belong to the dependent Draft. The [finite remainder](../tasks/WOS-04-REMAINDER-AFTER-PR74.md) keeps residual R6 migration/parity, R3/R4/R7–R10 integration, E2 proof and deferred independent/formal E3/owner-UAT/release gates open; no full PR008 acceptance.


## PR-008V native-percentage forecast and guarded planner

RES001/003/005/006/009, WKF003/005/008, CORE003–005 and bounded RPT002/006 advance through [native forecast/planner acceptance](../tasks/WOS-04-NATIVE-PERCENTAGE-FORECAST.md), pre-code plan `8cd6718e719fb2ab8ba4a5a3c20a23a295795b02` on unchanged PR75. The original-unit sum, explicit 1/2/3-month UTC checkpoints and existing backend threshold bands require no invented hours conversion. Scoped assignment/project/version sources → forecast → existing guarded edit/end/completion → explicit refresh → immutable migration062 calculation/server CSV/history is one bounded functional path. R6 hours/eligibility/absence remain separate; missing/hidden/limited or unconfigured authority never becomes zero/bench. Current consistent observations are not historical-time reconstruction, Active is not inferred Approved, and differing old UI classifications remain compatibility behavior. Fresh/061 upgrade/replay neutrality, exact source CAS/concurrent request replay, role/project re-scope, unknown legacy/threshold/overflow, strict production transport and real Forecast React/API/PostgreSQL journeys are required, with final frozen-head local/hosted receipts. The [finite remainder](../tasks/WOS-04-REMAINDER-AFTER-PR75.md) keeps physical planned/forecast parity, R6/R7/R8/R10 dependencies and E2/E3/UAT/release open. Optional formal reviews deferred, not passed; no defaults/grants/financial/approval/source changes or overall acceptance.

## PR-009A explicit staged submitted-work outcomes

APR001/002/003/006, CORE003–005, IAM003/005/010 and INT002/005 advance through [staged work acceptance](../tasks/WOS-05-STAGED-WORK-APPROVALS.md), pre-code plan `47f4be12e9f89a372f6762c8091b4e89645b2cfe` on unchanged dependent Draft PR76. Empty migration063 adds prospective legal-entity policy/template versions, exact submission instances, ordered named-account/held-role decisions and canonical in-app event/recipient/reason/read evidence. Explicit selected workers and stages grant no authority. Current source/self/role/relationship/scope/period checks govern each decision; intermediate handoff retains Submitted/Pending, terminal outcome atomically updates original work, immutable work decisions and compatibility approval. New matching manual/both-import submissions adopt the policy; old pending work stays legacy, Rejected correction retains the old instance and starts a new version. Mandatory notifications commit completely or roll back, duplicate identities retain both reasons, optional completion failure is isolated and recorded, and no external delivery occurs. Existing Approvals workspace and notification centre provide real configuration/retained entry inspection/decisions/history/owned read acknowledgement with strict production account/scope/source acknowledgement and late-response isolation. Fresh/062 upgrade/replay neutrality, negative/current-stage/source/period/direct/SQL paths, injected recipient failure/retry, import replay and real named Employee daily→weekly→two-actor approval/inbox journeys require exact frozen-head receipts. This is bounded work routing only: other sources/material assignment approval, staged delegation/reassignment, SLA/escalation/bulk, broader locale/delivery and source-specific protected reopen remain. [Finite remainder](../tasks/WOS-04-REMAINDER-AFTER-PR76.md) distinguishes implementation, explicit configuration and genuine business decisions. Optional independent/formal reviews, E3/UAT/integration/release remain outstanding; no full PR009/PR008 or merge/deployment acceptance.

## PR-009B bounded R3 deadline producer into canonical in-app notices

TIM007, WKF007, CORE003–005, IAM003/005/010 and INT002/003/005 advance through [deadline producer acceptance](../tasks/WOS-04-DEADLINE-INAPP-NOTICES.md), plan `8e7e629` committed before code on unchanged PR77. Empty additive migration064 retains prospective explicit worker/reminder/overdue-boundary/escalation-owner/locale/template policy, real-clock source evaluations and once-only canonical due/overdue events, complete mandatory in-app recipients/reasons/accepted deliveries and owned read evidence. Existing UTC capture timing, current native absent/Draft versus exact accepted source and row scope determine eligibility; accepted pending approval and zero manual/import source suppress missing-submission events. A lifecycle session lock before the snapshot plus source/event CAS prevents false notices racing submission; retry/concurrency/dedup and protected partial-persistence failures require actual PostgreSQL proof. Existing canonical inbox/client is source-discriminated while old approval rows remain readable. Real operator UI configuration/evaluation and named worker/owner read/reload, accepted named Employee API source and late-owner suppression form the bounded composite; no external adapter, scheduler principal/default cadence, source/approval/period/financial mutation or buyer default is introduced. Frozen-head retained core/API/PostgreSQL/browser/production and original hosted gates remain mandatory. [Finite remainder](../tasks/WOS-04-REMAINDER-AFTER-PR77.md) keeps overall R3/PR013 partial for unattended scheduling, wider profiles and unsupported legacy/correction/closed source interpretation; R4/R6–R10, E2/E3, reviews, integration/UAT/release remain outstanding.


### Local PR009C / existing-assignment material approvals

RES008/009, APR001/002/003/006, CORE003/004/005, IAM003/005/010 and INT002/003/005: [plan](../tasks/WOS-05-MATERIAL-ASSIGNMENT-APPROVALS.md), migration065, assignment-approval module/client/React policy/proposal/current-stage workspace and canonical inbox extension. Executable evidence: assignment-approval-smoke.mjs, assignment-approval-service-smoke.mjs, assignment-approval-postgres-smoke.mjs, assignment-approval-journey-browser-smoke.mjs plus retained suites; exact-source receipts recorded externally. Native units/current source/held-role scope, all-writer material denial, final existing guards, atomic recipients/delivery/rejection/retry and unchanged prior work/financial evidence. Local-only candidate: publication separately restricted; no hosted, review, integration/UAT/release acceptance claimed.

## Commercial draft reconciliation

WOS-CORE-003/005 and WOS-NFR-OBS-005/UX-005 cover commercial save recovery. The commercial drafting browser suite checks that a failed reconciliation read keeps creation unavailable and that retrying the read issues no additional write.

## Scoped workforce directory

WOS-WKF-008, ORG-004 and IAM-003/005/010 are covered by scoped directory API, PostgreSQL and browser tests. Team-lead traversal stays inside the current legal entity at every reporting level.

## Commercial rate candidates

WOS-COM-001–004 and COM-014/015 are partially implemented by effective-dated billing and cost candidates. API, migration and browser tests cover decimal precision, explicit priority, conflict and missing outcomes, read-after-write recovery and confidential cost permissions. The rate-governance package below adds approval and authoritative T&M calculation.

### WOS-06 commercial rate governance

| Requirement | Implementation evidence |
| --- | --- |
| WOS-COM-001–003, 014–015 | [Version ownership](../tasks/WOS-06-COMMERCIAL-OWNER-APPROVAL.md), [independent approval](../tasks/WOS-06-CANONICAL-CANDIDATE-APPROVAL.md) and [explicit adoption](../tasks/WOS-06-APPROVED-RATE-ADOPTION.md) |
| WOS-COM-001–004, 006, 013–015 | [Native-currency T&M valuation snapshots](../tasks/WOS-06-GOVERNED-TM-VALUATION.md) |
| WOS-INV-001/003, COM-006/011/014/015 | [Independent T&M eligibility review](../tasks/WOS-06-TM-ELIGIBILITY.md) |

Migrations 065b–065f retain immutable versions and existing commercial history. To roll back application access, revoke the new opt-in permissions and redeploy the previous application. Preserve the migration ledger, rate evidence, valuation snapshots and eligibility decisions.

WOS-INV-001–003/005/006/008 are partially covered by scoped draft membership and cancellation. Migration 065g enforces item-version reservation, event provenance and retained history. See [invoice draft acceptance](../tasks/WOS-06-INVOICE-BATCH-OCCUPANCY.md).

WOS-INV-006/008, APR-001–003/006/008 and INT-002/005 are covered for configured invoice batch review by migration 065h, protected in-app notices, independent named decisions and pinned batch membership. Roll back access by revoking the new approval permissions. Preserve review history and reservations, and resolve under-review batches before reverting the application. [Batch approval specification and acceptance](../tasks/WOS-06-INVOICE-BATCH-APPROVAL.md)

WOS-INV-006/007 and INT-002/003/005 cover [approved CSV export](../tasks/WOS-06-APPROVED-INVOICE-CSV.md) and [export notifications](../tasks/WOS-06-INVOICE-EXPORT-NOTIFICATIONS.md). Migrations 065i and 065j retain artifact bytes, failure receipts and notification evidence. To disable export, revoke its create permission and preserve the artifact, reservation, receipt and notice tables. Keep the current application for any batch with a retained export until its state can be reconciled safely.

WOS-INV-006/007/008, INT-002/003/005 and GOV-002 cover [manual billing confirmation](../tasks/WOS-06-BILLING-CONFIRMATION.md). Migration 065k binds a single confirmation to the retained export, keeps billed membership occupied and records the actor and source of the attestation. Disable new confirmations by revoking the confirm permission. Preserve existing records and keep a reader that understands confirmed state until any application rollback is reconciled.

WOS-APR-003/006/008, INV-006/008 and INT-002/003/005 cover [reviewed invoice decisions](../tasks/WOS-06-REVIEWED-INVOICE-BULK.md). Each queued item uses the existing scoped decision transaction and receipt. Reverting the client restores the single-review workflow and preserves recorded decisions.

WOS-INV-001/003/006/008 and RPT-007 cover [scoped T&M reconciliation](../tasks/WOS-06-SCOPED-BILLING-RECONCILIATION.md). Report and export use the same visibility rules and population. No schema migration is required. Reverting this report preserves the source records and export audit history.

WOS-INT-002/003/005 and WOS-INV-005/006 cover [empty invoice draft notices](../tasks/WOS-06-INVOICE-ACTION-REQUIRED.md). Current recipient access is checked again on inbox display and acknowledgement. Migration 065l retains event, recipient, delivery and read history.

WOS-COM-008, WOS-INV-001/003/005/008, WOS-APR-001/003/006 and WOS-INT-002 cover [milestone acceptance and approved-unbilled registration](../tasks/WOS-06-MILESTONE-ELIGIBILITY.md). Database, API and browser acceptance exercise named stages, evidence, current access, rollback and replay.

WOS-COM-008 and WOS-INV-001/003/005/006/008 cover [milestone invoice lineage](../tasks/WOS-06-MILESTONE-INVOICING.md). Evidence includes competing reservations, cancellation, mixed-source review outcomes, exact CSV and confirmation, access loss and populated T&M upgrade/replay.

WOS-COM-008, WOS-INV-001/003/006/008 and WOS-RPT-007 cover [milestone reconciliation](../tasks/WOS-06-SCOPED-BILLING-RECONCILIATION.md). The PostgreSQL and browser journey checks availability, reservation history, confirmed amounts, saved CSV bytes, audit, stale export and access revocation.

WOS-INV-006 and WOS-INV-008 — Pre-export cancellation pins invoice membership and review progress. The invoice approval PostgreSQL journey verifies stale-stage refusal, retained reservations, successful release and exact receipt replay.

WOS-INV-005 — Invoice line inspection displays the retained T&M work submission, entry, approval and adopted billing-rate identifiers or the milestone acceptance decision and submitted evidence links. The invoice draft and milestone invoice browser journeys verify both sources against the scoped API.

WOS-APR-005 and WOS-CORE-005 — Migration 145 adds prospective, audited stage durations to billing-rate and confidential-cost candidate review. The real browser and PostgreSQL journeys verify scoped overdue results, a new clock at stage handoff, unchanged decision authority, and the upgrade of an existing untimed pending review.

WOS-APR-005, WOS-INT-002 and WOS-CORE-005 — Migration 146 retains commercial reminders, overdue attempts and scoped acknowledgements. The candidate browser journey covers concurrent collection, atomic refusal and retry after scope restoration, localized delivery, one receipt for overlapping reasons and confidential-cost inbox isolation.

WOS-COM-011 — The T&M valuation workspace pages through retained policies and approved work. Select approved T&M work to see the valuation policy effective on its work date, then confirm that version before inspecting the adopted billing and cost rates. A buyer may set a maximum billable value per approved entry in engagement currency. The snapshot retains the full rate-times-hours amount, capped amount and full cost. A separate billing review uses the capped value. An authorized policy owner can also set an effective-dated non-chargeable phase. Approved work retains its hours, adopted rates and labor cost, with zero billable value and no billing eligibility. A subsequent policy restores charging prospectively. Finance can reconcile a retained period by currency, from value at adopted rates through ceiling reductions and non-chargeable work to final billable value. For contributing projects, finance can compare the whole-project commercial allocation referenced by the work with valued hours, billable value and labor cost for the retained period. Work approved under amended T&M terms can proceed through valuation and billing review when the project, engagement and contract evidence all identify the same applicable contract version. The retained valuation keeps each amendment ID. A separate commercial reviewer can release an in-force purchase order against the active contract version. Inspect release in the purchase order list shows the protected authorization reference. Open invoice reviews track the employee links of the requester, batch owner, preparer and every named reviewer. If a link changes, the requester can withdraw and resubmit for a fresh review. Restoring the old link still requires a fresh review. Commercial managers can capture dated installments on a fixed-fee contract version and inspect the schedule from its version history. PostgreSQL verifies that positive installment amounts in contract currency sum exactly to the version value. The schedule is planning evidence. Billing eligibility requires a separate decision. An independent reviewer with fixed-fee issuance access can select a due installment and its active billing engagement. Approval records one billing eligibility event and one approved-unbilled item for that installment across the contract. Inspect the installment register in contract version history to retrieve its receipt. In Invoice-ready draft batches, finance can reserve whole registered installments for one engagement and eligibility period, inspect their source evidence and release reservations by cancelling the draft. Finance can commit approved T&M and milestone invoice lines to a released purchase order in the same currency and contract version. Coverage uses the work date for T&M and the independent billing-eligibility date for accepted milestones. The order reserves the line amount until downstream billing confirmation moves it to gross consumed. The balance warns at the configured threshold and blocks an allocation above the available limit. In Invoice CSV export, reviewers with billing-rate access can inspect each T&M line to reconcile its amount to the retained hours, rate, ceiling and rounding. The governed T&M browser journey selects an older effective policy and traverses a same-date entry boundary before valuation.

WOS-INV-001 and WOS-APR-002 — For T&M eligibility, the server resolves the engagement’s review policy effective on its current UTC date across all versions. The billing browser journey schedules 22 future versions, appends against the latest version, and approves a snapshot under the current policy before checking its register item.

WOS-INV-001 and WOS-APR-002 — The milestone workspace pages through scoped milestones, acceptance reviews and available register items and resolves the policy effective today in UTC. The real PostgreSQL and browser test covers 53 milestones and reviews, 51 register items and an effective policy preceded in the list by 21 future versions.

WOS-APR-002 and WOS-INV-006 — The invoice approval browser journey schedules 22 future review policy versions and submits a prepared batch under the policy effective today. An unauthorized policy lookup is refused.

WOS-COM-014/015 — The commercial candidate approval journey schedules eleven future policies for both a billing and a confidential cost candidate, then uses the effective policy to complete independent review.

WOS-COM-002/003/011 — Snapshot inspection reads effective periods, binding and priority through the exact billing and cost adoption IDs retained at calculation. The browser test adopts a higher-priority billing rate, verifies the earlier snapshot and uses the new rate for a different entry. Cost and worker access apply to the read.

WOS-COM-003/004/011 — T&M calculation evidence presents the approved quantity, hourly rates, exact products and rounded billable and cost amounts, gross margin arithmetic, policy version, calculation version, actor and timestamp. The real browser journey verifies receipt recovery and later inspection with a different prospective rounding policy.

WOS-COM-011, WOS-COM-002 and WOS-COM-004 — The T&M period report totals retained valuation snapshots by currency. The governed T&M journey verifies the weighted margin across a rate change, date boundaries and restricted access. Formal period locking is tracked separately.

WOS-COM-011 and WOS-COM-015 — Numbered T&M period snapshots retain exact membership and protected historical totals. The governed T&M browser journey verifies replay, concurrent capture, immutable history across a rate change and current worker-scope restrictions.

WOS-COM-003, WOS-COM-011 and WOS-COM-015 — Retained period versions expose paged contributing valuations and their source receipts. The browser and PostgreSQL journey covers historical membership after a second version, original adopted rate selection, pagination and reader scope.

WOS-RPT-007 — Finance can reconcile visible T&M and milestone billing across engagements for an inclusive eligibility-date range. The portfolio report shows current register states and source, reservation, export and confirmation control totals by currency. The billing and milestone journeys verify same-day totals, source permissions and historical confirmation. The boundary test verifies complete totals across multiple pages, engagements, currencies and missing register items.

WOS-RPT-006 and WOS-RPT-007 — Portfolio CSV export binds the inspected scope, filters, source membership and controls. Browser and PostgreSQL tests cover downloaded bytes, audit evidence, permission loss, changed filters, stale occupancy and duplicate requests.

WOS-APR-007, WOS-TIM-009 and WOS-COM-006 — New T&M valuations require financial-period authority for the approved work date. PostgreSQL and browser tests cover closed periods, missing Weekly authority, concurrent period creation, retained receipts and eligible post-approval valuation. Protected reopening remains open.

WOS-APR-007 and WOS-TIM-009 — Governance can close a reporting period financially and reopen it to Approval Closed. The T&M PostgreSQL and browser journeys cover explicit authority, reason, exact revision, concurrent and stale requests, audit rollback and resumed valuation of approved work. Generic work and invoice reopening remain separate.

WOS-APR-007 and WOS-TIM-009 — Create an editable period before financial lock or permanent closure. Both transitions require a current, scoped inspection and an audited reason. Closed is terminal. The T&M PostgreSQL and browser journeys exercise the financial transition API and permanent closure.

WOS-APR-007 — Migration 065v validates the reporting periods covering each new billing eligibility event's UTC eligibility date. The decision requires Weekly coverage and permits Open, Submission Closed and Approval Closed periods only, including overlapping Monthly and Fiscal periods. A refusal rolls back the final approval, event and register item. Intermediate review, existing register reads and decision replay remain available. The T&M browser and milestone PostgreSQL journeys cover a refused final decision followed by a successful decision in an open calendar.

WOS-INV-004, WOS-INV-008 (partial) — Migration 065w retains a finance preparer's full-line reversal request against an occupied, exported T&M or milestone line and the confirmation current at intake. Readers and writers require both export inspection and draft preparation authority. The PostgreSQL and browser journeys cover concurrency, audit rollback, stale billing state and reopening the receipt. Approval, corrective eligibility, correction batches and supersession remain open. During rollback retain the additive request table and its audit records.

WOS-INV-004 and WOS-INV-008 (partial) — A new engagement policy version can explicitly enable its ordered, distinct named reviewers for full-line reversals. Existing definitions apply to invoice batches only. Finance can inspect the route for a retained reversal request using the policy effective today in UTC. All reviewers must hold current decision authority and source visibility across the batch, independently of the reversal requester and batch preparer. The read-only check creates no decision or eligibility event. Migration 065x extends policy validation without rewriting any version.

Full-line reversal submission (WOS-INV-004, WOS-INV-008, partial). The original requester can submit a retained request after inspecting its billing state and effective review policy. Submission pins the policy and confirmation and delivers one mandatory in-app action notice to the first independent reviewer. Check reversal reviewers again to recover the submitted receipt. The recipient can acknowledge the notice from the governed notifications inbox. Recording stage decisions, issuing corrective eligibility and exporting a correction batch remain pending.

WOS-INV-004, WOS-INV-008, WOS-APR-003 and WOS-APR-006 (partial). Migration 065z retains independent reversal stage decisions, recipient-specific delivery evidence and acknowledgments. Stage decisions pin the inspected downstream confirmation and require the named reviewer's current authority and source scope. Reviewers and the requester can recover retained outcomes. The original export, occupancy and amounts remain intact. The T&M browser journey exercises final approval and rejection, replay, rollback and recipient scope. Corrective eligibility and correction batch export remain separate delivery items. Preserve the additive history tables when rolling back the application.


### Full-line reversal eligibility (migration 066)

After final approval, a finance preparer with the explicitly granted `commercial.reversal_eligibility.create` permission can inspect the original line and issue one approved-unbilled credit. The database uses the original currency and full line amount, checks the financial calendar for the UTC issue date, and retains the original export, final decision and credit receipt. In Invoice CSV export, select an engagement and choose **View issued credits** to find the signed amount, original batch and line, and register item. Finance preparers see credits only when they can view the entire original batch. Finance preparers with draft ownership permission can select up to 50 whole credits from the same original export, enter a reason, and reserve them in one correction draft. The register shows the occupying batch. Authorized preparers can cancel the draft to release every credit and retain its line history. Select **Inspect correction draft** to verify the owner, signed total, eligibility dates, original export checksum and versioned credit lines. A recorded owner access loss requires cancellation and a replacement draft before review. Under Invoice batch approvals, use **Find correction drafts** and inspect the signed total and credit lines before submitting. The effective engagement policy supplies the named stages. Each reviewer must be independent of the requester, owner and preparer and retain access to the original export. Final approval retains the credit reservations. Rejection returns the batch to Draft. In Invoice CSV export, use **Find credit exports** to accept or retrieve the approved correction CSV. Each signed credit line identifies its original artifact, checksum and line. Select the original batch and choose **Check exported credits** to see which lines were credited. In Invoice billing confirmation, select the engagement and choose Find exported credits. A scoped confirmer inspects the retained artifact, checks its negative total and records the downstream credit reference. The receipt is a manual attestation. Recheck exported credits on the original invoice to see which credit lines have a downstream attestation. To suspend new attestations, revoke the confirmation permission and retain historical receipts and artifacts. This advances WOS-INV-001, WOS-INV-004, WOS-INV-008 and WOS-APR-007. To suspend issuance, revoke the issuance permission and retain all event, item and audit history.

Current worker classification (WOS-WKF-001 and WOS-WKF-002) is available in the scoped workforce directory. Search by the buyer-defined worker type label. Workers without a current matching profile and catalog entry appear as unclassified. Entity administrators can retire locally owned catalog entries after dependency checks. Organization-wide entries remain available for shared use. With workforce management access, open a worker, load types for the effective date and record the assignment with a reason. Future assignments take effect on their UTC date. Earlier entries and the original profile are retained.

WOS-INV-001, WOS-APR-001 and WOS-APR-003. Billing review policy history lists each retained version, its effective date, change reason and ordered reviewers. Use Load older billing policies to review earlier versions.

WOS-NFR-REL-006/007/008: the production-like archive rehearsal runs after the retainer credit browser journey with `--restore-credit`. Full public table fingerprints, migration replay, artifact bytes, financial lineage, both occupied items, access boundaries and idempotent confirmation receipts are verified after recovery. The CI job summary retains measured archive age and recovery duration for this synthetic workload.

WOS-NFR-REL-006/007/008 and WOS-NFR-DPL-007: `npm run test:restore` exercises the operator command against a populated pre-082q archive, checks every public table before upgrade, rejects reuse of a populated database, and checks transaction rollback on a mismatched archive.

WOS-COM-010 (managed-service contract terms): migration 082r, the commercial drafting API and the browser journey verify scoped versioned quantity dimensions, inheritance, explicit clearing, duplicate rejection, model restrictions, and preservation of historical versions.

WOS-COM-010 delivery evidence: migration 082s, the commercial drafting capture API and the commercial drafting browser journey cover scoped quantity capture, effective adopted terms, precision, duplicate references and immutable evidence. Migration 082t and the commercial drafting browser journey cover independent acceptance and rejection, recorder and reviewer identity changes, immutable decisions and concurrent replay. Time/cost links, valuation and eligibility remain open.

WOS-COM-010, WOS-COM-011 pricing prerequisite. Migration 082u and the commercial drafting browser journey cover optional prices on immutable unit definitions, exact price retention, unpriced and zero-price terms, invalid decimals and revision history.

WOS-COM-004, WOS-COM-010 and WOS-COM-011. Migration 082v, the commercial drafting API and real browser journey verify engagement policy selection, independent acceptance, service-date contract price, deterministic rounding, open-period enforcement and immutable managed-service valuation. Period-charge profiles, optional time/cost links, governed corrections and separate billing eligibility remain open.

WOS-COM-010, WOS-INV-001. Migration 082w and the commercial drafting journey verify accepted-unit contractual eligibility, distinct billing and valuation precisions, explicit issuer grant, immutable register lineage, locked-period rejection and replay. Invoice batch handling of managed-service items remains open.

WOS-INV-001 and WOS-INV-002 managed-service drafting. Migration 082x and the commercial drafting journey cover source-scoped draft creation, whole-item reservation and replay, exclusive occupancy across competing batches, cancellation and rebatching. Managed-service batch review, export and downstream confirmation remain open.

WOS-INV-002 managed-service approval. Migration 082y and the commercial drafting browser journey cover staged policy configuration, protected source inspection, independent reviewer authority, stale lineage rejection and a retained invoice decision on the reserved charge. Export and downstream confirmation remain open.

## Managed-service CSV delivery

WOS-INV-002, WOS-INV-003, WOS-INV-005, WOS-INV-006 and WOS-INV-007 are covered for service-unit export and confirmation by migration `082z_wos06_service_unit_invoice_export.sql` and the finance journey in `tests/commercial-drafting-journey-browser-smoke.mjs`. WOS-INV-004 full-line service-unit credits use migration `083_wos06_service_unit_corrections.sql` and the same finance journey to verify reviewer independence, signed amounts, replay and original artifact lineage.

## Managed-service fixed-period contract terms

WOS-COM-010 and the fixed-period source prerequisite of WOS-INV-001 use migration `084_wos06_service_period_charge_terms.sql`. The commercial drafting browser journey exercises capture, version history, inheritance, explicit removal, scope denial and invalid schedules. Period approval and eligibility are pending.

## Closed managed-service charge decisions

WOS-COM-010 and the approved fixed-period source for WOS-INV-001 use migration `085_wos06_service_period_reviews.sql`. The commercial drafting browser and PostgreSQL journey covers approval, independent worker identity, closed-period terms, replay and historical receipt inspection. Billing eligibility remains pending.

## Operational valuation of approved periods

WOS-COM-010 and WOS-COM-011 use migration `086_wos06_service_period_valuation.sql`. The commercial drafting journey tests the effective profile, closed financial period, independent period approval, decimal rounding, audit rollback, replay and immutable snapshot for a fixed charge. WOS-INV-001 period-charge issuance remains pending.

## Approved fixed-period billing registration

WOS-INV-001 and WOS-COM-010 use migration `087_wos06_service_period_eligibility.sql`. The commercial drafting journey verifies contractual amount, issue-date locks, authorization, duplicate protection, audit rollback and issuance independent of management valuation. The fixed-period draft reservation entry below covers the next step.

## Managed fixed-period draft reservation

WOS-INV-002, WOS-INV-003 and WOS-INV-008 use migration `088_wos06_service_period_invoice_drafts.sql`. The commercial drafting journey verifies period-charge selection, protected line evidence, exclusive reservation, cancellation and rebatching.

WOS-INV-003, WOS-INV-006 and WOS-INV-008 use migration 089 and the commercial drafting browser journey for fixed-period invoice review. Coverage includes independent reviewers, the retained charge total and lineage, the effective engagement policy and source-scoped access.

WOS-INV-003, WOS-INV-006, WOS-INV-007 and WOS-INV-008 use migration 090 and the commercial drafting browser journey for fixed-period CSV delivery. Coverage includes exact contract amount, integrity verification, approval and occupancy, atomic audit failure, replay, historical scope and downstream receipt confirmation.

WOS-INV-003, WOS-INV-004 and WOS-INV-006 through WOS-INV-008 use migration 091 for fixed-period corrections. The commercial drafting journey covers independent staged review, stale workforce identity, source-specific permissions, exact negative credit, unique reservation, correction approval, export and downstream confirmation.

WOS-COM-010 uses migration 092 for optional supporting time on managed-service unit receipts. The commercial drafting browser journey checks capture and review history, absent effort, exact decimals, out-of-range values, conflicting retries, concurrent replay and protected audit evidence.

WOS-COM-002, WOS-COM-003 and WOS-COM-010 use migration 093 for confidential worker-cost evidence on accepted managed-service receipts. The commercial drafting journey verifies scope and separate view/record grants, adopted source priority and ties, currency and date, period locking, exact multiplication, audit rollback, replay and historical readback after a newer rate adoption.

WOS-COM-007, WOS-INV-008, WOS-RPT-003 and WOS-RPT-007 — Fixed-fee billing reconciliation aggregates each registered installment and linked full-line credit once, by engagement, currency and current billing state. The commercial drafting React/API/PostgreSQL journey verifies signed totals at issuance, reservation, export and confirmation, permission withdrawal and the final browser table.

WOS-COM-007 / WOS-RPT-003 — Monthly fixed-fee effort in Commercial drafting. The fixed-fee effort PostgreSQL and browser journey covers staged approval, exact hours, worker scope, report permission withdrawal and the rendered result.

WOS-COM-007 / WOS-RPT-003 — Migration 099 and the fixed-fee effort PostgreSQL/API/browser journey cover scoped worker-cost previews, explicit retention, source priority, currency, dates, exact arithmetic, period locking, audit rollback, replay and reconciliation of retained monthly costs.

WOS-COM-007 / WOS-RPT-004 — Fixed-fee allocation risk is available from Commercial drafting. The PostgreSQL/API/browser effort journey compares partial and complete labor costs, exercises engagement-level amendments and verifies denial for a worker-restricted viewer.

WOS-COM-005 / WOS-COM-007 / WOS-RPT-003 / WOS-RPT-004 — The fixed-fee engagement amendment can retain an explicit effective-dated labor-cost budget. The amendment and fixed-fee effort browser/API/PostgreSQL journeys cover entry, approval evidence, preview integrity, inheritance, a pending zero budget, and an overrun distinct from the contract allocation.

WOS-COM-005 / WOS-COM-007 / WOS-RPT-003 / WOS-RPT-004 — Fixed-fee engagement hours budgets use amendment history and verified work. The commercial amendment browser and fixed-fee effort PostgreSQL journeys cover entry, before/after evidence, exact variance, unresolved work, inheritance and pending zero hours.

WOS-COM-012 / WOS-RPT-003 — Fixed-fee completion forecasts for hours and labor cost use reviewed remaining estimates, verified work and retained worker costs. Migration 100 and the fixed-fee effort PostgreSQL/API/browser journey cover scope, opt-in recording, stale evidence, audit rollback, concurrent replay, complete and partial estimates, and immutable version retrieval.

WOS-COM-012 / WOS-RPT-003 — Fixed-fee forecasts retain an optional total revenue estimate in engagement currency. The PostgreSQL/API/browser journey checks explicit zero, omission, invalid input, conflicting replay and historical version retrieval.

WOS-COM-007 / WOS-COM-012 / WOS-COM-015 / WOS-RPT-003 — Scoped finance users can inspect forecast margin after labor cost against a retained fixed-fee version. The fixed-fee PostgreSQL/API/browser journey exercises historical results, positive and zero revenue, incomplete evidence, restricted roles and the original API shape.

WOS-COM-007 / WOS-COM-012 / WOS-RPT-003 — Fixed-fee forecast review compares each version’s estimated hours and labor cost with its retained budgets. The fixed-fee effort API/browser journey covers overrun, headroom, incomplete inputs, scoped access and older versions.

WOS-COM-011 — The commercial specification records the owner-selected revenue basis for the elapsed-time profile. See the daily valuation acceptance coverage below.

WOS-COM-007 / WOS-COM-011 / WOS-COM-014 — Migration 101, governed fixed-fee amendments and the elapsed service-day API implement opt-in policy selection, native-currency daily calculation, source retention and scoped historical readback. The fixed-fee PostgreSQL/API/browser journey exercises disabled policy, date and permission boundaries, exact rounding, stale inputs, concurrent replay and immutability.

WOS-COM-011 / WOS-RPT-003 / WOS-NFR-DAT-007 — The fixed-fee period API and finance view reconcile dated evidence and expose the matched total only with complete applicable coverage. The PostgreSQL/API/browser journey covers missing and inapplicable days, a hold and reactivation, replacement versions, range limits and revoked access.

WOS-COM-011 / WOS-COM-012 / WOS-RPT-003 — The fixed-fee forecast compares a versioned expected total with current reconciled elapsed-time earned revenue through its work date. The PostgreSQL/API/browser journey covers missing evidence, a zero outlook, fractional remaining value, an absent outlook, lifecycle changes and replacement versions.

WOS-COM-007 / WOS-COM-012 / WOS-COM-015 / WOS-RPT-003 — Migration 102 adds opt-in fixed-fee margin access. The forecast PostgreSQL/API/browser journey covers actual and remaining labor margin, stale forecast evidence, negative remaining revenue and withdrawal of margin authority while revenue reporting remains available.

WOS-COM-011 — The fixed-fee effort profile uses all verified approved delivery hours against a positive approved hours budget, capped at 100% of the approved allocation.

WOS-COM-007 / WOS-COM-011 / WOS-COM-014 — Migration 103, governed engagement amendments and the scoped progress API/browser journey cover explicit effort policy selection, verified billable and non-billable hours, cap and rounding, immutable versions, replay, stale evidence and incomplete approvals.

WOS-COM-011 / WOS-COM-012 / WOS-RPT-003 — The financial forecast selects the applicable effort profile, validates the retained cumulative version and calculates remaining revenue in engagement currency. The PostgreSQL/API/browser journey checks missing, held, stale, superseded and incomplete evidence and native-currency subtraction.

### Fixed-fee transition proposal

WOS-COM-011, WOS-COM-012 and WOS-RPT-003. The fixed-fee effort PostgreSQL and browser journey verifies the scheduled residual projection and its retained closing source, scoped approval, retry behavior, source drift, final-day reconciliation and exclusion of the whole-allocation daily method. Migration 104 adds the append-only acceptance record.

### Fixed-fee valuation period authority

WOS-APR-007, WOS-COM-011 and WOS-NFR-DAT-006. Migration 105 and the fixed-fee PostgreSQL/browser journeys cover reporting-period checks on daily, cumulative and transition writes, retained history, and audited reopening.

### Fixed-fee period statements

WOS-APR-007, WOS-COM-011, WOS-RPT-003 and WOS-NFR-DAT-006. Migration 106, the fixed-fee PostgreSQL and browser journeys, and the opt-in permission registry cover locked-period sign-off, immutable evidence, duplicate requests and correction after reopening.

### WOS-COM-007 fixed-fee expense budgets

The commercial amendment API and browser journey cover approved decimal expense budgets. The fixed-fee PostgreSQL journey verifies dated reporting, inherited terms, explicit zero, preview tampering and denied scope.

### WOS-COM-007 project expense allocation

The commercial amendments React/API/PostgreSQL journey verifies a project expense allocation, over-allocation rejection, scoped roll-up and a parent reduction rejected below existing commitments.

### Fixed-fee effort and labor-cost risk warnings

WOS-COM-007 and WOS-RPT-004. The commercial amendment browser and fixed-fee PostgreSQL journeys cover opt-in configuration, disabled and missing settings, authorization, exact threshold equality, incomplete evidence and future amendments.

### Purchase-order alert assignments

WOS-CTR-002 and WOS-COM-013 use migrations 110–112 for opening exposure, commitment balances and threshold evidence. WOS-INT-002 routes mandatory in-app notices through explicit engagement assignments and a versioned policy. WOS-INT-005 is supported by per-order delivery status and immutable attempts. The commercial drafting journey covers unused orders and conflicting assignments. The billing reconciliation journeys exercise two engagement owners, an overlapping named recipient, a current and a populated-upgrade order, retries, inbox acknowledgement and revoked access.

### Retainer capacity risk register

WOS-COM-009 and WOS-RPT-004. The commercial drafting PostgreSQL/browser journey checks activation, expired hours, scoped access and navigation. The register is read-only and adds no migration. Application rollback restores the prior commercial workspace.

### Retainer risk delivery evidence

WOS-COM-009, WOS-RPT-004, WOS-INT-002 and WOS-INT-005. Migration 113 retains explicit assignments, observed quantities, notice policies, attempts and acknowledgements. The retainer PostgreSQL journey verifies concurrent overconsumption detection. The commercial browser journey exercises expiry before first use, a shared version, duplicate roles, missing assignments, retry and access revocation.

WOS-RPT-004 and WOS-INT-002 use migration 114 for month-end threshold assessment and migration 115 for managed-service recipient-policy authority. The existing service margin API journey exercises policy authorization, current recipients, replay and immutable history. Migration 116 retains month-end breaches and enforces the complete recipient set on dispatch. The existing service-effort acceptance exercises failed delivery, concurrent replay, current-scope denial and recipient acknowledgement through the inbox. Migration 130 also requires the configured manager and finance roles to have governed inbox access before accepting the recipient set.

### Fixed-fee engagement billing controls

WOS-RPT-007 and WOS-INV-008. Fixed-fee engagement reconciliation compares pinned installments and approved line reversals with eligibility events, register items, current occupancy, invoice lines, exports and confirmations. The commercial drafting browser journey follows a charge and credit through those states.

WOS-INV-008 and WOS-RPT-007. A portfolio export retains its report token and audit scope when the engagement selection changes. The PostgreSQL and Chromium journey verifies the file, audit record and report removal on a scope switch. [Reconciliation verification](../../tests/billing-reconciliation-journey-browser-smoke.mjs)

### Retainer and managed-service billing reconciliation

WOS-RPT-007 and WOS-INV-008. The commercial drafting journey follows registered retainer periods, managed-service periods and managed-service units alongside their full-line credits. The engagement report compares pinned source amounts, current and released lines, exports and confirmations using the source's existing billing permission.

WOS-RPT-007. The portfolio report accepts an eligible date range for registered fixed-fee installments, retainer periods, managed-service units or managed-service periods. The commercial drafting journey exercises the source permissions, signed balances, portfolio controls and audited CSV download.

WOS-CTR-002 and WOS-COM-013 extend purchase-order commitments to approved fixed-fee installments in migration 131. The existing commercial drafting journey exercises the approved line, an over-limit refusal, a successful browser allocation, replay and revoked source access.

### Governed work approval deadlines

WOS-APR-005. Governed timesheet policies can set an optional elapsed-minute deadline per stage. The scoped approval SLA report uses the retained start of the active stage. Pre-deadline reminders and mandatory overdue delivery are covered below.

### Scoped bulk timesheet approval

WOS-APR-008. The timesheet bulk action requires a configured approval role and the existing approval permission. The timesheet export and approval browser journey changes one reporting relationship after a Team Lead previews two rows, then verifies the HTTP denial and both stored outcomes.

WOS-APR-005 and WOS-INT-002. Timed timesheet policies retain an optional escalation recipient. The existing approval browser journey records that choice, and PostgreSQL acceptance rejects adoption when the recipient cannot see all selected workers. Migration 122 records mandatory in-app delivery attempts and acknowledgements. The real-clock approval journey verifies a temporarily unavailable escalation recipient, atomic retry, recipient-only visibility and acknowledgement.

WOS-APR-005. Migration 121 and the overdue worker retain elapsed stage deadlines once, including late decisions between scans. The existing approval browser journey checks premature writes are rejected. Its optional real-clock rehearsal uses a one-minute stage and concurrent discovery calls.

WOS-OPS-007 covers the progress-document CI path in `.github/workflows/workos-ci.yml`. The pinned Gitleaks CLI scans all fetched refs for every event. The release runbook describes the scope and full-validation fallback.

WOS-OPS-007 and WOS-NFR-RELSE-001 cover concurrent deployment, application verification and publication of the tested container. The [container checks](../../tests/container-inputs-smoke.mjs) exercise the final gate for successful, failed, cancelled and skipped job results across both journey jobs and verify the scoped artifact ID, exact source revision and complete payload checksums before publication.

### Discounts and write-offs against an original charge

WOS-INV-001 and WOS-INV-004. Migrations 123 and 124 bind each request to an exported line and artifact, require independent approval under a policy enabled for adjustments, enforce the charge balance at final approval and issue one signed register item per approved decision. The existing commercial drafting journey exercises competing approvals, coexistence with a full reversal, and issuance replay. Migration 125 preserves the eligibility event type on each invoice line. The journey reserves two approved credits against one charge, approves their batch, exports both signed CSV lines, records downstream confirmation and reconciles the confirmed amounts. Under WOS-INV-003, it also checks that an occupied credit blocks the entire two-item reservation. The API refuses the request and PostgreSQL retains the same lines, occupancies and reservation audit without creating a batch for the refused request.

WOS-RPT-007, WOS-INV-004 and WOS-NFR-DAT-007. T&M and milestone engagement and portfolio reconciliation includes signed issued corrections, attributed to the original charge. The existing billing reconciliation and milestone invoice journeys follow confirmed credits through report control totals. A milestone credit issued before the original invoice is confirmed retains its issuance evidence. Later confirmation preserves the signed balance and both CSV exports.

WOS-APR-005 and WOS-INT-002. A versioned timesheet approval policy can remind the current approver once before each pending stage deadline. The reminder links to the original action-required event and retains an independent receipt and acknowledgment. The real-clock work approval journey exercises early suppression, concurrent collection, recipient isolation, rendering and acknowledgement.

### Assignment creation approval

WOS-RES-008 extends the existing assignment policy with optional creation approval. Migration 127 preserves existing proposals. The assignment creation PostgreSQL and browser journeys cover the populated upgrade, direct-write rejection, named decisions and atomic creation of the first assignment version.

### Configured leave stages

WOS-APR-001, WOS-APR-002, WOS-APR-003, WOS-APR-006 and WOS-INT-002. Migration 128 pins each governed leave revision to an effective policy. The leave approval database and browser journeys cover intermediate and final decisions, an edited source, recipient acknowledgements, leave balances and restoration of availability after cancellation. Timed leave reminders and delegation are tracked separately.

### WOS-ORG-007 release decisions

Migration 129 and the organization setup API retain the approving account, deployment environment, evidence, UTC instant, state and revision for Teams, Entra administration, planning workspace, notification center and leave release decisions. The PostgreSQL journey covers permission and scope checks, concurrent-version protection, replay and organization-scoped audit. The shared approval browser journey enables Teams in Governance Settings, opens its normal route, then disables it and verifies the route guard. The PostgreSQL journey checks the effective flag and mapping API and verifies that in-app delivery continues while the optional Teams delivery follows the release state. The same browser journey activates and disables identity mapping. The protected-identity PostgreSQL journey checks access before activation, preserves security-administrator authority while active, and confirms the session remains usable after disable. The planning journey verifies the optional report is closed after disable while allocation and workforce reporting remain available. The notification-center journey checks that optional administration closes while approvals and required in-app receipts remain available. The leave journey verifies the protected administration route, pauses leave intake after disable, and retains authorized calendar history and historical work evidence.

WOS-APR-008. The approval desk reuses the reviewed queue from drafts #82 and #86 for governed work, assignment changes, assignment creation and released leave. The existing reviewed approval browser journey checks each server decision, mixed outcomes, denials and recovery using the original request ID.

WOS-APR-008, WOS-APR-006 and WOS-NFR-PRV-002. The [commercial bulk approval journey](../../tests/commercial-reviewed-decisions-browser-smoke.mjs) inspects billing-rate and confidential-cost candidates, refuses a stale stage in a mixed queue, pauses after a lost acknowledgement, hides the queue in another entity, and verifies the original receipt and independent database outcomes.

WOS-APR-008, WOS-APR-006, WOS-INV-006 and WOS-NFR-PRV-002. The [commercial drafting journey](../../tests/commercial-drafting-journey-browser-smoke.mjs) exercises reviewed bulk decisions for fixed-fee installments, retainers, managed-service units and periods, and corrections with signed control totals. The fixed-fee path revokes its source permission after inspection and verifies the denied write leaves no decision. The [invoice queue contract](../../tests/reviewed-invoice-batch-service-smoke.mjs) checks source permissions, exact signed totals and receipt identity across the supported formats.

WOS-APR-008 and WOS-CORE-005. The [mixed invoice browser journey](../../tests/milestone-mixed-bulk-postgres-smoke.mjs) revokes milestone billing access after a named reviewer queues one milestone and one T&M decision within the active legal entity. It checks the API outcomes, the T&M approval and its audit, and the preserved milestone approval, reservation and notification records.

WOS-CORE-005 deployment audit and identity administration. The [protected identity administration PostgreSQL suite](../../tests/protected-identity-administration-postgres-smoke.mjs) verifies competing group mapping saves, exact before and after values, actor and deployment scope, integration event contents and rollback if audit persistence fails. The mapping save uses an existing PostgreSQL table lock and requires no migration.

WOS-CORE-005 and WOS-GOV-002. Self-service password changes and scoped resets record whether a password change was required before and after the committed credential update. The payload contains only that boolean. The [migration and compatibility suite](../../tests/migration-runner-smoke.mjs) verifies the deployment audit reader, incorrect current-password refusal and rollback after audit failure. The [protected identity administration suite](../../tests/protected-identity-administration-postgres-smoke.mjs) verifies authorized reset receipts, denied resets and atomic rollback. The [login browser journey](../../tests/session-logout-browser-smoke.mjs) verifies mandatory password change, the audit receipt and sign-in with the replacement credential. For WOS-NFR-SEC-002, it also verifies submission when the current password is filled without a browser input event.

WOS-CORE-005 and WOS-RES-009. The [assignment version PostgreSQL suite](../../tests/assignment-version-postgres-smoke.mjs) exercises project completion through the API, including rejected and repeated requests, the recorded actor, role and reason, and preservation of existing assignment and work evidence.

WOS-ORG-007 and WOS-CORE-005. The [production identity suite](../../tests/production-identity-smoke.mjs) checks the recorded release owner, evidence, timestamp and state across activation, suspension and restoration. It exercises a retried suspension and a stale activation against the same authenticated session.

WOS-IAM-005, WOS-RPT-005 and WOS-RPT-006. The scoped data-quality query applies both worker and project visibility to allocation timeline issues before pagination, counts and export. The [PostgreSQL integration test](../../tests/native-forecast-postgres-smoke.mjs) compares a team lead's visible assignment with the administrator's complete result and reconciles dashboard and CSV totals.

WOS-APR-004, WOS-APR-006, WOS-CORE-005 and WOS-INT-002 — Migration 147 binds scoped, prospective invoice delegation at review creation and records the actual deciding account. The invoice approval journey exercises the original pending review, future stages, independent source access and the retained delegation receipt.

WOS-APR-004, WOS-APR-006, WOS-CORE-005, WOS-INT-002 and WOS-NFR-PRV-002 — Migration 148 binds prospective billing-rate and confidential-cost delegation to exact candidate versions. The [commercial approval journey](../../tests/commercial-approval-journey-browser-smoke.mjs) exercises both sources, denies wrong-stage and wrong-role access, checks delegated action and reminder delivery, and verifies that historical decisions retain the binding and actual actor after revocation.

WOS-INT-002, WOS-IAM-005, WOS-CORE-005 and WOS-NFR-PRV-002 — Migration 150 retains the `commercial.approval_required` pre-submission event, versioned copy, mandatory in-app delivery and recipient acknowledgement for billing-rate and confidential-cost candidates. The [PostgreSQL suite](../../tests/commercial-approval-postgres-smoke.mjs) exercises the populated 149 upgrade, pending and rejected-state exclusion, recipient isolation, atomic failure and retry, and concurrent prompt and submission. The [browser journey](../../tests/commercial-approval-journey-browser-smoke.mjs) covers the existing rate-candidate form, original receipt recovery, localized in-app display and acknowledgement.

WOS-APR-001/002/003/006, WOS-COM-005/014, WOS-INT-002, WOS-IAM-005 and WOS-CORE-005 — Migration 151 adds opt-in staged review for engagement and project budget amendments. The [PostgreSQL test](../../tests/budget-approval-postgres-smoke.mjs) exercises the populated upgrade, exact source pins, ordered decisions, deterministic event identities, scoped recipients and idempotent adoption. The [browser journey](../../tests/budget-approval-journey-browser-smoke.mjs) covers policy, proposal, owner notice, independent decision and separate adoption. Other commercial mutation sources, value-threshold policy matching, delegation, timers and external channels remain separate acceptance work.

WOS-APR-001/002/003/006, WOS-CTR-002, WOS-COM-014, WOS-INT-002, WOS-IAM-005 and WOS-CORE-005 — Migration 152 adds staged release review for the exact saved purchase order. The PostgreSQL acceptance checks a populated upgrade, legacy receipts, scoped decisions, mandatory notices and separate release. The Chromium journey covers the commercial release workspace and recipient inbox. [PostgreSQL acceptance](../../tests/purchase-order-release-review-postgres-smoke.mjs) · [Chromium journey](../../tests/purchase-order-release-review-browser-smoke.mjs) · [Configuration and rollback](../tasks/WOS-06-PURCHASE-ORDER-RELEASE.md#staged-release-review)

WOS-WKF-007, WOS-TIM-008 and WOS-IAM-005. The employee hub reads the current UTC work week and saved corrections for the server-linked worker. The [own-work PostgreSQL suite](../../tests/own-work-planning-postgres-smoke.mjs) checks ownership, scope, paging and read neutrality. The [own-work browser journey](../../tests/own-work-planning-journey-browser-smoke.mjs) verifies a conflicting browser date, a prior rejected week, the saved-week link and the correction through the existing work editor. The [governed actual-work journey](../../tests/actual-work-journey-browser-smoke.mjs) separately verifies employee and authorized report results from the same selected-period work and capacity inputs.

WOS-WKF-007, WOS-TIM-010, WOS-RPT-002 and WOS-IAM-005. The latest-approved-week self-service summary uses the governed actual-work calculation and compares it with the same report range. The [PostgreSQL suite](../../tests/actual-work-postgres-smoke.mjs) checks the UTC cutoff, empty history and worker binding. The [browser journey](../../tests/actual-work-journey-browser-smoke.mjs) checks the two employee views, unavailable weekly capacity and suppression of an in-flight response after a scope switch. The [service tests](../../tests/actual-work-service-smoke.mjs) distinguish measured zero from a period with no approval.

### Contract term publication reviews

WOS-CTR-003, WOS-COM-014, WOS-INT-002, WOS-APR-001/002/003/006, WOS-IAM-005 and WOS-CORE-005. Migration 153 links an exact staged proposal to the published contract version and guards the legacy append path for contracts with an effective policy. The PostgreSQL acceptance checks populated upgrade, scoped permissions, mandatory correction notices, exact publication and the unchanged lifecycle pin. The Chromium journey covers the commercial workspace and the owner inbox. [PostgreSQL acceptance](../../tests/contract-term-review-postgres-smoke.mjs) · [Chromium journey](../../tests/contract-term-review-browser-smoke.mjs) · [Operations and rollback](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#contract-term-publication-reviews)

### T&M valuation policy publication reviews

WOS-COM-014, WOS-INT-002, WOS-APR-001/002/003/006, WOS-IAM-005 and WOS-CORE-005. Migration 154 guards the existing valuation policy writer when an effective review policy applies. It links the exact reviewed definition to the published policy and requires the review owner account to match the scoped engagement owner. The workflow retains effective-date selection and the policy references on historical valuations. [PostgreSQL acceptance](../../tests/tm-valuation-policy-review-postgres-smoke.mjs) · [Chromium journey](../../tests/tm-valuation-policy-review-browser-smoke.mjs) · [Operations and rollback](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#tm-valuation-policy-publication-reviews)

### Budget value thresholds

WOS-APR-002 and WOS-COM-014. Migration 155 adds exact native-currency value routing for engagement and project total budgets. The preview pins the current policy and the database enforces the same inclusive threshold. Other budget fields keep their configured review requirement. Tests cover populated upgrade, scoped enforcement, below-threshold direct adoption and staged approval at the boundary. [PostgreSQL acceptance](../../tests/budget-approval-value-threshold-postgres-smoke.mjs) · [Chromium journey](../../tests/budget-approval-journey-browser-smoke.mjs)
