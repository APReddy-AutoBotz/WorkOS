# Enterprise delivery and integration roadmap

## Launch critical path

**Checkpoint:** 1 December 2026. **Planning baseline:** `3b3b5e07a15f86cb6c88cd7bf303cdbf9367e0c8`. WOS-00 and WOS-02 account for 18% of formal launch acceptance. The remaining work includes engineering gaps, independent review and buyer decisions. Use the [launch roadmap](#launch-work-by-accountable-role) for accountable roles and the [release acceptance criteria](../04-quality/RELEASE_ACCEPTANCE_CRITERIA.md) for gate authority.

### Start here

| Order | Accountable role | Work and exit condition |
| --- | --- | --- |
| 1 | Release lead | Keep finance review tied to `53dbf2ce4ad91858b50af41aebc254cc26498cda`. A retained copy of the 88,267,687-byte archive was checked on 1 December against its published SHA-256, all seven contents, the source revision and the image-ID receipt. Confirm the reviewer can access a copy after GitHub retention ends on 5 December 2026 at 14:13 IST. [Artifact and retention](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46124944709/artifacts/15255903390) |
| 2 | Independent finance reviewer, then product owner | Start the six synthetic cases and the PR-012 engineering review while engineering reconciles the other workstreams. Record each conclusion, exceptions and the exact revision in issue #8. The product owner verifies the required commercial merges and records Gate C after independent engineering acceptance. [Review worksheet](../04-quality/GATE_C_FINANCE_REVIEW.md) · [WOS-06 tracker](https://github.com/APReddy-AutoBotz/WorkOS/issues/8) |
| 3 | Engineering release lead | Reconcile the workstream trackers against integrated evidence. Start with the WOS-01 source attestations, WOS-03 remaining mutation audit coverage, and WOS-04/05/07 missing role or adapter evidence. Open a bounded implementation PR only for an unmet criterion with a named verification command. Record security and operations evidence on the candidate under WOS-08. [Open work by owner](#launch-work-by-accountable-role) |
| 4 | Release lead and buyer owner | Assign the pilot buyer and UAT owner in parallel with the finance and engineering work. Use the verified rehearsal package below to prepare the walkthrough and record the buyer's chosen revision and digest. Record identity, migration, role UAT, reconciliation, backup/restore and operational handover evidence. Record Gate D after the buyer and release decisions are available. [Buyer handover](https://github.com/APReddy-AutoBotz/WorkOS/issues/11) · [Handover checklist](BUYER_HANDOVER_CHECKLIST.md) |

### Evidence to use first

The finance candidate passed all four hosted jobs. Use the results below to locate exact assertions in the candidate workflow. Record the independent conclusion for each applicable lifecycle and source, and record any evidence gap against its requirement. [Candidate application job](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46124944709/job/140917395456) · [Pinned workflow commands](https://github.com/APReddy-AutoBotz/WorkOS/blob/53dbf2ce4ad91858b50af41aebc254cc26498cda/.github/workflows/workos-ci.yml)

| Requirement area | Successful candidate steps | Independent review focus |
| --- | --- | --- |
| WOS-INV-001–003 | 91, 93, 99, 102–103 | Trace each supported source to one versioned eligibility event and one approved-unbilled item. Verify the raw-source bypass refusals, separate valuation and eligibility decisions, and retained authority and amount on each source. |
| WOS-INV-005 | [93](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46124944709/job/140917395456#step:93:1), [99](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46124944709/job/140917395456#step:99:1) | The milestone policy requires a client reference. The journey rejects a missing reference without creating an eligibility event and checks the exact reference and link on the reserved invoice line. The T&M journey checks the retained approved work entry, submission, approval decision and adopted rate. Confirm whether the pilot buyer configures additional requirements. [Milestone policy and refusal](https://github.com/APReddy-AutoBotz/WorkOS/blob/53dbf2ce4ad91858b50af41aebc254cc26498cda/tests/milestone-invoice-postgres-smoke.mjs#L118-L191) · [Milestone invoice evidence](https://github.com/APReddy-AutoBotz/WorkOS/blob/53dbf2ce4ad91858b50af41aebc254cc26498cda/tests/milestone-invoice-postgres-smoke.mjs#L391-L401) · [T&M invoice evidence](https://github.com/APReddy-AutoBotz/WorkOS/blob/53dbf2ce4ad91858b50af41aebc254cc26498cda/tests/invoice-draft-journey-browser-smoke.mjs#L876-L880) |
| WOS-INV-003, 006 and 008 | 98–99, 102–103, 111 | Check fresh and populated upgrades, database uniqueness and concurrent acquisition. Reconcile same-key replay, conflicting retries, cross-batch and bulk/compatibility behavior, per-currency controls, cancellation and re-batching. Check split rejection and trace any separately authorized item portions. |
| WOS-INV-004 and 006–008 | 92–100, 102–103 | Trace approved-only CSV and provider delivery, failure and recovery, permanent final occupancy, authority and period checks, forward corrections, audit evidence and control totals through confirmation. Record each delivery path separately. |

### Buyer rehearsal package

Main revision `3b3b5e07a15f86cb6c88cd7bf303cdbf9367e0c8` passed all six hosted jobs. Its Linux AMD64 package is available for preparing the buyer rehearsal. Use `53dbf2ce4ad91858b50af41aebc254cc26498cda` for the independent PR-012 finance review. [Buyer rehearsal CI](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46364259139) · [Independent finance review](../04-quality/GATE_C_FINANCE_REVIEW.md)

The retained archive measured 88,317,744 bytes and matched SHA-256 `8d0d55150033cfab3322af3cb7c56e8ffb9eadb1a05dc0dda4d72960da7cf9b5`. Verification matched all seven payload checksums, the OCI manifest and ten image layers, and the source record and image revision label. The image ID is `sha256:f65f8896e5cd31d3285c6b3b024dffdd50e893ae70e58c843a6414f59dea06dc`. The archive includes the runtime SBOM and third-party notices. GitHub retention ends 7 December 2026 at 06:39 UTC. The release lead confirms buyer access to the selected package. [Tested image archive](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46364259139/artifacts/15352589422)

For WOS-OPS-007 and WOS-OPS-008, use these steps as engineering evidence when preparing the handover checklist. The buyer records environment-specific results against the selected revision before Gate D.

| Checklist area | Verified engineering evidence | Buyer evidence still due |
| --- | --- | --- |
| Commercial and source package | Compiled container readiness, build revision and fail-closed startup. [Production verification](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46364259139/job/141676432115#step:9:1) · [Container and inventory packaging](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46364259139/job/141676432115#step:19:1) | Selected artifact, access and the final release record. |
| Organization, access and role UAT | Compiled production login and real browser journeys. [Browser job](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46364259139/job/141666200090) | Named roles, identity configuration, buyer data, scope-denial cases and signed UAT results. |
| Operations and recovery | Fresh install, upgrade, concurrent migrations and isolated PostgreSQL recovery. [Migration verification](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46364259139/job/141676432115#step:10:1) · [Archive recovery](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46364259139/job/141676432115#step:14:1) | Buyer migration and recovery rehearsal, owners, recovery targets and applicable retention settings. |

### Current integration queue

[PR #467](https://github.com/APReddy-AutoBotz/WorkOS/pull/467) at `b8718a0a882d9709764f6b6e0f3da418a88ea459` and [Draft PR #468](https://github.com/APReddy-AutoBotz/WorkOS/pull/468) at `b6ae0db5129cb3bc116864a63d80b6087c9a5ec0` each had six successful hosted check runs on 1 December. The GitHub combined commit-status endpoint returned `pending` with zero status records for each. PR #467 has a general Codex review summary. The owner’s exact-head review request and merge authorization were absent from the observed comments. PR #468 still needs its review and Ready decision. Sequence these candidates ahead of creating a competing report or planning branch. Recheck main, exact heads and applicable gates before promotion. [#467 CI](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46434436082) · [#468 CI](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46435914657) · [Merge policy](PR_REVIEW_AND_MERGE_POLICY.md)

Use one outcome per implementation PR. Keep historical Draft stacks out of the release queue until their individual diffs establish a remaining requirement. Run independent evidence checks together and reuse the application, PostgreSQL and browser jobs already split in CI. Measure progress by accepted criteria, newly verified requirements and the remaining owner decisions. A candidate change requires the affected checks on the new revision before its evidence can be used for acceptance. [Delivery backlog](IMPLEMENTATION_BACKLOG.md)

For WOS-RPT-005 and WOS-INT-004, Data Quality and Integration Health use the current Teams link status. The correction is read-only. Reverting the application restores the previous report calculation without changing employee profiles, links or earlier export receipts.

The merged worklog adapter handles CSV intake. Operators can suspend new imports, retrieve prior receipts and inspect batch health within their authorized scope. Rollback uses the previous application revision and enables its original intake behavior. The package introduces no migration. [Scope and acceptance criteria](../tasks/WOS-07-WORKLOG-IMPORT-PROVIDER.md) · [Merged PR #428](https://github.com/APReddy-AutoBotz/WorkOS/pull/428)

Localized overdue notifications for assignment and leave merged at `909a139d` after the database and browser checks passed. [PR #421](https://github.com/APReddy-AutoBotz/WorkOS/pull/421) · [Hosted verification](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46150887113). Administrators can configure both message fields in the policy locale and inspect a failed rendering attempt. Migration 141 preserves prior receipts. Retain the migration and use a compatible worker for existing custom policies during rollback.

WOS-APR-005 assignment and leave escalation merged in [PR #420](https://github.com/APReddy-AutoBotz/WorkOS/pull/420) at `32615235` after [all four checks passed](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46147557727). The scheduled worker records elapsed deadlines and delivers to eligible stage approvers and the pinned escalation recipient. A late decision records the breach even when the worker has not yet polled. Delivery history exposes failed attempts and recovery.

WOS-APR-005 overdue reporting for assignment changes, assignment creation and leave merged in [PR #419](https://github.com/APReddy-AutoBotz/WorkOS/pull/419) at `7a0f3cac`. All four [hosted checks](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46144743837) passed. The queues apply the deadline filter before pagination. A closed stage, a replaced source or an untimed policy has no current overdue item.

WOS-APR-005 advance reminders for assignment changes, assignment creation and leave merged at `b33dac43`. All four hosted checks passed, including concurrent delivery, revoked delegation, independent acknowledgement and the populated migration 138 upgrade. [PR #418](https://github.com/APReddy-AutoBotz/WorkOS/pull/418) and [verification run](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46141854352).

WOS-APR-004 named-stage delegation merged at `0e423dd0` in [PR #413](https://github.com/APReddy-AutoBotz/WorkOS/pull/413). Migration 136 records prospective grants, revocations, stage bindings and the actor who used each binding. The hosted browser journey verified adoption, reviewed batch decisions across all four approval types, recovery after a lost acknowledgement, inbox delivery, retained CSV evidence and revocation. The database journeys check current reminder recipients and exercise the overdue worker with separate, overlapping and revoked delegate assignments. All four jobs passed before merge. [Delegation CI](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46133254081)

WOS-03 deployment settings saves now serialize the audit before-image, update and response. The permission registry also serializes concurrent first-time edits to the same role and permission, so both audit records retain the committed predecessor. Regression coverage includes competing administrators’ saves and rollback when audit persistence fails. Concurrent Entra group-to-role mapping edits preserve their committed predecessor and the acting administrator in both audit and integration history. [PR #422](https://github.com/APReddy-AutoBotz/WorkOS/pull/422) · [Hosted verification](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46149830119).

WOS-04 employee self-service now connects selected-period draft and rejection actions to the worker’s saved timesheet. The governed period calculation supplies employee utilization, and the employee browser journey verifies the correction path across approval states.

WOS-04 utilization coverage is visible in the overview. Current exceptions and the current average use workers with a qualifying approved week and positive configured weekly hours.

WOS-04 timesheet replacement merged at `756a105c` after all four checks passed. An invalid business row preserves the saved employee week, and an independent valid week can still be imported. Both API versions and the real CSV reupload journey were verified. This change requires no migration. [PR #427](https://github.com/APReddy-AutoBotz/WorkOS/pull/427) · [Hosted checks](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46161983283)

WOS-04 import billability merged at `65ec428d` after all four checks passed. [PR #426](https://github.com/APReddy-AutoBotz/WorkOS/pull/426) and [verified run](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46157606464). Project, assignment and timesheet imports check explicit billable values before writing. The CSV preview identifies the invalid row. The PostgreSQL suite checks both API versions and the browser journey checks correction and re-upload.

WOS-04 historical utilization uses the selected report date to bound approved work in planned, actual, forecast and resource planning reports. The database regression covers dates before, on and between approved week endings.

WOS-03 permission administration merged at `d873f41a` with four passing checks. [PR #423](https://github.com/APReddy-AutoBotz/WorkOS/pull/423) · [Hosted verification](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46151844934). Role matrix edits and individual grant changes revalidate the acting administrator inside the writing transaction. Schema and stored grants are compatible with the preceding release. Rolling the application back restores its previous permission checks.

WOS-04 annual availability reconciliation uses effective daily capacity in the production planning report. The worker and portfolio checks cover year-crossing approved leave, a holiday within that leave, a midyear part-time change, and unavailable schedule or absence evidence. The separate legacy leave availability report retains its compatibility calculation.

WOS-04 planning acceptance includes matching the 45-day roll-off count to the worker list and highlights. The browser journey covers both date boundaries and a list longer than the first ten results.

The [commercial acceptance evidence](../00-control/REQUIREMENTS_TRACEABILITY.md#commercial-acceptance-evidence-for-independent-review) includes reconciliation of both batch totals after competing requests for one approved item. Milestone export and download validate distinct accepted milestone IDs, lines, register items and eligibility events. T&M export generation and retained download validate one-to-one line, item, event and snapshot identities against the CSV rows. Invoice inspection during a populated upgrade discovers whether provider tables are installed before reading reservations. Finance provider delivery and receipt lookup enforce a 64 KiB response limit. An unreadable receipt leaves the reservation available for reconciliation with the original operation ID.

Closure review counts assignments and unfinished work within the viewer’s allocation and timesheet list scopes. Pending approvals follow the approval inbox scope. Each count requires access to its source. A viewer with restricted access can see zero while other workers still have open items (WOS-ENG-004, WOS-IAM-005). Assignment creation and change proposals count once while awaiting a decision, including between approval stages. The count follows the assignment reviewer’s worker and project visibility.

On the dashboard, select a date to see workers missing a submission for the corresponding Weekly reporting period. The report observes worker and director scope. Authorized operators can inspect reminder eligibility and the retained evaluation history for a listed worker.

Authorized reviewers can inspect committed, consumed and remaining purchase order amounts for the whole contract from any closure screen. Each currency has its own total. Invoice confirmation moves a committed amount to consumed, preserving the remaining balance.

Contract closure review shows the count and value of unregistered fixed-fee installments due through the inspection date and those due later. Finance sees the adopted schedule in its own currency. Registration assigns an installment to an engagement and removes it from the outstanding schedule. Approval and invoice checks still apply.

The [launch acceptance checkpoint](../00-control/IMPLEMENTATION_STATUS.md#launch-acceptance-checkpoint) lists the weight of each open workstream and the evidence still required for release.

The production Entra callback now waits for its identity and audit transaction to commit before issuing a session. Acceptance includes a database refusal at commit and a subsequent fresh sign-in.

Under WOS-CORE-005, the role switch records the actor and role transition before issuing the replacement session cookie or bearer token. Database-backed acceptance covers an unavailable audit write followed by a successful retry.

WOS-INV-008 reconciliation exports recognize an existing request across UUID letter case in both the concurrency lock and the audit lookup. Historical audit entries retain their original spelling.

The reconciliation browser journey changes the engagement selection before exporting the portfolio, verifies the downloaded bytes against the receipt and checks that a scope switch clears both reports. [Finance browser journey](../../tests/billing-reconciliation-journey-browser-smoke.mjs)

Fixed-fee installment notification recovery uses the accepted export artifact. The PostgreSQL and browser journey checks a failed notification, operator recovery, one notice for the artifact and permission removal. The recovery workspace clears dependent page positions and the prior reason when the selection changes. An uncertain submission retains its original receipt lookup.

## Launch work by accountable role

Under WOS-INT-002/005, Graph Teams dispatch resolves and locks the recipient’s current account link before calling the provider. A failed Teams attempt is recorded separately from the in-app event. Reverting this application change restores the previous recipient lookup. Disable the Teams module before rollback if stale profile identifiers are present.

Managed shutdown verification covers operations still in progress when a replica stops. The HTTP and worker tests exercise both completion orders. The packaged production check sends SIGTERM and verifies a successful exit. [Operations runbook](RELEASE_AND_OPERATIONS_RUNBOOK.md#stopping-a-replica)

The independent finance reviewer can use the [Gate C finance worksheet](../04-quality/GATE_C_FINANCE_REVIEW.md) to reconcile rates, costs, credits, provider receipts and CSV evidence on the selected candidate.

The 28 November checkpoint records 18% formal acceptance by charter weight. The table below covers the remaining 82%. Engineering can continue on those workstreams while finance reviews the selected candidate and the release lead arranges a pilot buyer. [Acceptance checkpoint and workstream weights](../00-control/IMPLEMENTATION_STATUS.md#launch-acceptance-checkpoint)

For workforce acceptance, the [assignment creation journey](../../tests/assignment-creation-postgres-smoke.mjs) covers a future assignment from proposal through final approval and measures its effect on planned hours. Use it alongside the leave-adjusted capacity and fixed-hour distribution checks for WOS-04.

The [assignment history suite](../../tests/assignment-version-postgres-smoke.mjs) covers the other end of the lifecycle. Closing a legacy project records who ended each active assignment, retains prior versions and preserves submitted work evidence.

Under WOS-CLI-001 and WOS-ENG-003, the project status endpoint verifies an active client before a project enters Proposed, Active or On Hold. The tests cover inactive clients, legacy names in another legal entity, reactivation, and preservation of assignment and work history. Completion remains available for old records. Application rollback restores the earlier status validation without changing the database.

Reconciled on 28 November 2026 against the eight open workstream issues. Engineering verified the main-branch handover archive for `53dbf2ce`, including project-cost reconciliation through #411. Independent commercial acceptance and buyer rehearsal each require a named revision. [Candidate verification](../00-control/IMPLEMENTATION_STATUS.md#launch-acceptance-checkpoint)

The WOS-04 report checks exercise zero-valued bench, underutilization and overload thresholds in the utilization and resource planning APIs.

Reporting acceptance for WOS-RPT-005 includes a team lead whose worker has assignments on two differently scoped projects. The allocation timeline issues in the report, dashboard and exported CSV must reconcile to the visible project.

Planning acceptance uses that mixed-project worker to check authorized detail, unavailable load, suppression of staffing signals and workforce command-center coverage. An administrator with complete visibility can still reconcile the worker’s combined load.

| Issue | Evidence to reuse | Next action and exit condition | Accountable role |
| --- | --- | --- | --- |
| [WOS-01 #3](https://github.com/APReddy-AutoBotz/WorkOS/issues/3) | Bootstrap import verified against all 118 included file hashes and five hosted acceptance jobs | Retain the historical import and reference-source attestations. [Buyer-configurable branding merged](https://github.com/APReddy-AutoBotz/WorkOS/pull/361). | Engineering release lead |
| [WOS-03 #5](https://github.com/APReddy-AutoBotz/WorkOS/issues/5) | Job role changes and manual import/export history commit together with their audit evidence. The settings, catalog item and country director checks verify concurrent saves against the audit history. The selected image passed startup and recovery checks. | Review the remaining mutation paths under WOS-CORE-005 and exercise module activation during the packaged buyer rehearsal. | Platform engineering |
| [WOS-04 #6](https://github.com/APReddy-AutoBotz/WorkOS/issues/6) | Hosted checks cover seven engagement models, work capture, assignment history, capacity, overlap and demand. | Reuse the verified leave-adjusted percentage and fixed-hour planning evidence from #380 and #381. Reconcile the remaining workforce criteria against #6. | Product engineering and planning owner |
| [WOS-05 #7](https://github.com/APReddy-AutoBotz/WorkOS/issues/7) | Hosted journeys cover named assignment creation and material changes, staged leave, and timed timesheet reminders and escalation. | Work, assignment creation, assignment changes and leave now have verified named-stage delegation. Assignment and leave also have timed reminders, localized escalations and retained receipts. Reconcile commercial and invoice approval coverage against issue #7. | Approval workflow owner |
| [WOS-06 #8](https://github.com/APReddy-AutoBotz/WorkOS/issues/8) | Rate adoption, registration, invoice reservation, approval, export and confirmation have integrated checks. The [project cost journey](../../tests/support/project-cost-journey.mjs) reconciles an independently approved expense to the live margin and the saved forecast. | Complete independent PR-012 review on a named revision, reconcile any findings and obtain product-owner Gate C acceptance. | Commercial engineering and finance owner |
| [WOS-07 #9](https://github.com/APReddy-AutoBotz/WorkOS/issues/9) | Mandatory PO and retainer notices; [closed-month margin alert](https://github.com/APReddy-AutoBotz/WorkOS/pull/359) passed bounded and hosted acceptance | Reuse the merged contract-charge and signed reconciliation reports documented in issue #9. Verify the remaining reporting and adapter criteria. Finance reviews the commercial results on its named candidate. | Reporting and integration engineering |
| [WOS-08 #10](https://github.com/APReddy-AutoBotz/WorkOS/issues/10) | The selected candidate passed packaged identity, performance and restore checks. The full-history scan passed after the five historical fingerprints received their recorded disposition in #378. | Operations assigns buyer-environment alert and recovery ownership. | Security and operations leads |
| [WOS-09 #11](https://github.com/APReddy-AutoBotz/WorkOS/issues/11) | The [buyer rehearsal package](#buyer-rehearsal-package) at `3b3b5e07` has passed CI and archive verification. | Assign the pilot buyer and UAT owner. Reconcile buyer data and complete the cross-role walkthrough and required operational handover before Gate D. | Release lead and buyer owner |

The compatibility forecast counts projects below 100% allocated using eligible workers and projects in term at the horizon end. Peak pressure requires positive workforce capacity.

Each worker’s active project count uses distinct project IDs on the reporting date or forecast horizon. Split assignments to one project contribute their individual loads and appear separately in planning detail.

The client deployment dashboard uses dated assignments and leave-adjusted hours for WOS-RPT-001 and WOS-RES-004. The PostgreSQL forecast journey reconciles the dashboard’s change in total hours after a fixed assignment, approved leave and a future assignment. Buyer reporting acceptance remains open.

Client Master import verification covers conflicting ID and name matches across preview, versioned apply and legacy apply. The import retains the rejected row number and continues processing independent valid rows. [Import specification](../03-specifications/IMPORT_MIGRATION_ONBOARDING_SPEC.md)

Client ownership verification also covers renames through manual save and CSV. It checks that stored project links survive stale display names and that name-only legacy projects acquire the correct link. [Lifecycle API checks](../../tests/commercial-lifecycle-postgres-smoke.mjs)

Forecast checkpoints and roll-offs use the UTC source date returned by the report. The chart labels individual checkpoint dates and the audited CSV includes the source and horizon end dates.

The compatibility utilization report distinguishes approved zero billable hours from unapproved work or unavailable weekly capacity. Its global CSV uses the same inclusion rule. Weekly plan gaps require matching worker coverage. The missing-worker list uses the scoped eligible roster and all timesheets in the selected period. Weekly submission coverage counts each eligible worker once, independently of the review filter.

Updated 2026-11-24. Owner direction: review the complete code, improve WorkOS into a premium enterprise utilization/operations product, keep vision/plan/README current, and merge eligible changes. This authorizes integration work; it does not waive repository acceptance gates or authorize production deployment. PRODUCT_REQUIREMENTS.md remains authoritative. No new commercial policy or unapproved product category is introduced.

Managed-service reporting supports a read-only comparison of a retained monthly margin percentage with a user-entered threshold (WOS-RPT-004). Finance can also page through the latest visible engagement margins for a month, including engagements with no retained version. An unavailable percentage stays unavailable. A buyer can adopt a standing managed-service margin threshold through a governed engagement amendment. WOS-INT-002 delivers managed-service month-end breaches to the governed inbox. A continuous breach produces one event. A verified recovery followed by a new breach produces another. The comparison entered by a portfolio reader applies only to that report. A failed continuation can now retry the same page with current permissions. Changing either filter clears the previous position. [Delivery and recovery](RELEASE_AND_OPERATIONS_RUNBOOK.md#configure-managed-service-margin-notices)

## Release evidence

Operations can sample pending and overdue mandatory commercial notices across four queues. The purchase-order journey checks a failed delivery and its recovery. Buyer operations sets the local schedule, alert thresholds and responder. [Commercial notice monitoring](RELEASE_AND_OPERATIONS_RUNBOOK.md#commercial-notice-monitoring)

Data Quality export verification covers both required permissions, employee and legal-entity scope, a checksum of the generated file, and rollback when audit recording fails. [Export acceptance checks](../../tests/support/data-quality-export.mjs)

The [production identity rehearsal](../../tests/production-identity-smoke.mjs) checks activation, suspension and restoration of Entra administration through the packaged API. It compares the effective module setting with access from the same signed-in session and verifies the audit event for each decision. Pilot administrators still need to rehearse their own module choices during buyer acceptance.

WOS-NFR-RELSE-001/002 verification now runs independent database and browser jobs before packaging the tested image. From the first job start to final validation, the sequential run took 50 minutes 15 seconds and the parallel run took 25 minutes 4 seconds. Both runs passed. [Sequential run](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46161983283) · [Parallel run](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/46168658031)

WOS-05 and WOS-06 share the invoice finality check. The T&M approval and confirmation suites exercise the withdrawal API across four final batch states using real approval, cancellation, export and confirmation transactions. The independent finance review and buyer acceptance remain open.

WOS-OPS-001 pins the Node and PostgreSQL image indexes verified in CI. Refreshing either input requires a reviewed digest update and a successful release build.

WOS-OPS-008 links the tested container to its source revision, portable archive, checksums and runtime software inventory. Buyer custody, release tag, signing decisions and Gate D acceptance remain open.

## Delivery priorities

Timesheet desk decisions now check the reviewed work version under the database lock. Direct integrations can pass the same precondition on the legacy status endpoint. Retirement of unconditional legacy calls requires a separate compatibility decision.

Bulk timesheet approvals support selection preview and per-record reconciliation after a partial failure or lost acknowledgement. The browser acceptance journey checks duplicate confirmation and failed refresh recovery.

Timesheet approval discards rows, review details and unsent correction reasons on scope switch. The browser journey checks stale decision prevention and a delayed server acknowledgement.

Production API traffic summaries provide the denominator for HTTP error rates and bounded latency measurements across replicas. The delivery monitor reports pending invoice alerts and recent integration and notification failures. External dispatch, buyer thresholds and alert routing remain open.

The Standard-profile performance gate measures authenticated timesheet history, draft saves, employee submissions, direct-manager review reads, version-checked approvals, named two-stage decisions and scoped utilization reporting. The timesheet approval CSV journey verifies browser responsiveness during 10,000-entry exports. Buyer infrastructure, browser startup, server-side export isolation and the Expanded profile need separate performance evidence.

The PostgreSQL recovery gate exercises a full synthetic database restore, financial record retrieval, role and entity boundaries, and an audited write after recovery. Buyer-scale recovery timings, backup custody and release sign-off remain open.

Billing and worker-cost candidate history now supports paging beyond the first 100 versions. A newly recorded candidate does not shift the older-page boundary.

The commercial rate candidate package adds dated billing and cost inputs, separate permissions and exact-decimal resolution previews. It uses scoped workforce selection and current employment status. Candidate versions have named owners, independent approval under the effective UTC policy and explicit adoption. Scheduling future reviews preserves access to the effective policy for both billing and cost candidates. Adopted rates support time-and-materials valuation snapshots and a separate billing-eligibility decision. Select approved T&M work to see the valuation policy effective on its work date, then confirm that version before inspecting the adopted billing and cost rates. A buyer may set a maximum billable value per approved entry in engagement currency. The snapshot retains the full rate-times-hours amount, capped amount and full cost. A separate billing review uses the capped value. An authorized policy owner can also set an effective-dated non-chargeable phase. Approved work retains its hours, adopted rates and labor cost, with zero billable value and no billing eligibility. A subsequent policy restores charging prospectively. Finance can reconcile a retained period by currency, from value at adopted rates through ceiling reductions and non-chargeable work to final billable value. For contributing projects, finance can compare the whole-project commercial allocation referenced by the work with valued hours, billable value and labor cost for the retained period. Work approved under amended T&M terms can proceed through valuation and billing review when the project, engagement and contract evidence all identify the same applicable contract version. The retained valuation keeps each amendment ID. A separate commercial reviewer can release an in-force purchase order against the active contract version. Inspect release in the purchase order list shows the protected authorization reference. Open invoice reviews track the employee links of the requester, batch owner, preparer and every named reviewer. If a link changes, the requester can withdraw and resubmit for a fresh review. Restoring the old link still requires a fresh review. Commercial managers can capture dated installments on a fixed-fee contract version and inspect the schedule from its version history. PostgreSQL verifies that positive installment amounts in contract currency sum exactly to the version value. The schedule is planning evidence. Billing eligibility requires a separate decision. An independent reviewer with fixed-fee issuance access can select a due installment and its active billing engagement. Approval records one billing eligibility event and one approved-unbilled item for that installment across the contract. Inspect the installment register in contract version history to retrieve its receipt. In Invoice-ready draft batches, finance can reserve whole registered installments for one engagement and eligibility period, inspect their source evidence and release reservations by cancelling the draft. Finance can commit approved T&M and milestone invoice lines to a released purchase order in the same currency and contract version. Coverage uses the work date for T&M and the independent billing-eligibility date for accepted milestones. The order reserves the line amount until downstream billing confirmation moves it to gross consumed. The balance warns at the configured threshold and blocks an allocation above the available limit. In Invoice CSV export, reviewers with billing-rate access can inspect each T&M line to reconcile its amount to the retained hours, rate, ceiling and rounding. Billing review policy history lists each retained version, its effective date, change reason and ordered reviewers. Use Load older billing policies to review earlier versions. T&M calculation receipts show per-entry rounding and the original margin calculation. Finance can select an inclusive work-date range to see hours, billable value, cost and gross-margin percentage for visible T&M snapshots in each currency. Finance can retain versioned period totals and retrieve the original figures after later work is valued. Open a retained version to page through its contributing entries and inspect the original billing and cost rate receipts. New T&M valuations now honor Weekly, Monthly and Fiscal reporting periods for the approved work date. Financial locks and permanent closure require a reviewed revision and an audited reason. Ordinary calendar setup rejects both transitions. Authorized users can reopen a financial lock to Approval Closed. Final T&M and milestone eligibility decisions enforce the financial calendar on their UTC eligibility date. Prior receipts remain available after closure. Correction of approved work, post-export adjustments and period controls for other commercial actions remain open. Retained T&M snapshot inspection exposes the original adopted rate periods, scope and priority after a later rate takes precedence. The valuation workspace supports paging through approved work and historical policy versions. T&M billing review resolves the effective policy across all scheduled versions. Non-T&M operational earned-management policy profiles remain open. WorkOS v1 exports invoice-ready data for a downstream invoicing system. Statutory invoice issuance and general-ledger posting are outside v1 scope. Invoice preparation now covers draft membership, duplicate reservation prevention and audited cancellation. Batch review selects the policy effective today in UTC across all scheduled versions and supports named approval stages, protected decisions and retained line reservations. Reviewers can queue individually inspected invoices and reconcile an uncertain decision from its original receipt. Approved batches support a retained CSV export and configurable success and failure notices. Manual billing confirmation records the external reference against an exact export and retains line occupancy. Scoped T&M reconciliation connects eligibility, reservation, export and confirmation in one report with currency-specific control totals. A finance preparer can assess an empty T&M invoice draft and send an in-app notice to its recorded owner and preparer. When one person holds both roles, they receive one notice with both reasons. Pre-export cancellation checks the inspected line history and approval stage before releasing reservations. Full-line credits now support post-export reversal. Superseding eligibility events and the remaining readiness checks are still open. [Rate candidate scope](../tasks/WOS-06-RATE-COST-CANDIDATES.md)

The milestone workspace resolves the current UTC policy across scheduled versions and pages through milestones, reviews and register items. Milestone engagements can record acceptance evidence and route it to named independent reviewers. Final approval adds one item in the milestone’s currency to the approved-unbilled register. Finance can now reserve accepted milestones, review the batch, export a source-specific CSV and record downstream confirmation. Finance can inspect supporting evidence on each T&M or milestone invoice line. The reconciliation report now covers individual milestone and T&M engagements with currency-specific totals. Finance can reconcile visible T&M and milestone billing across engagements for an inclusive eligibility-date range. The portfolio report shows current register states and source, reservation, export and confirmation control totals by currency. Authorized finance users can download the inspected portfolio totals as a CSV with its filters and timestamp. The audit record includes the file checksum. Finance preparers can record and retrieve a full-line reversal request against a verified T&M or milestone CSV, including after downstream confirmation. Policy administrators can now opt named invoice review stages into full-line reversal review. Preparers can inspect the effective policy and current reviewer independence and scope. The requester can submit the inspected reversal to the first independent reviewer. The submission retains its policy version, confirmation and recoverable first-stage notice. Named reviewers can inspect the original line, amount, export checksum and current downstream confirmation in their inbox. Each stage records its decision and reason. Approval advances to the next named reviewer. Rejection ends the review and notifies the affected parties. The requester can retrieve the final outcome. After final approval, a finance preparer with the explicitly granted `commercial.reversal_eligibility.create` permission can inspect the original line and issue one approved-unbilled credit. The database uses the original currency and full line amount, checks the financial calendar for the UTC issue date, and retains the original export, final decision and credit receipt. In Invoice CSV export, select an engagement and choose **View issued credits** to find the signed amount, original batch and line, and register item. Finance preparers see credits only when they can view the entire original batch. Finance preparers with draft ownership permission can select up to 50 whole credits from the same original export, enter a reason, and reserve them in one correction draft. The register shows the occupying batch. Authorized preparers can cancel the draft to release every credit and retain its line history. Select **Inspect correction draft** to verify the owner, signed total, eligibility dates, original export checksum and versioned credit lines. A recorded owner access loss requires cancellation and a replacement draft before review. Under Invoice batch approvals, use **Find correction drafts** and inspect the signed total and credit lines before submitting. The effective engagement policy supplies the named stages. Each reviewer must be independent of the requester, owner and preparer and retain access to the original export. Final approval retains the credit reservations. Rejection returns the batch to Draft. In Invoice CSV export, use **Find credit exports** to accept or retrieve the approved correction CSV. Each signed credit line identifies its original artifact, checksum and line. For WOS-INV-003 and WOS-INV-004, CSV generation and verification enforce a consistent original line and eligibility event across independently approved partial credits. Select the original batch and choose **Check exported credits** to see which lines were credited. In Invoice billing confirmation, select the engagement and choose Find exported credits. A scoped confirmer inspects the retained artifact, checks its negative total and records the downstream credit reference. The receipt is a manual attestation. Recheck exported credits on the original invoice to see which credit lines have a downstream attestation. To suspend new attestations, revoke the confirmation permission and retain historical receipts and artifacts. [Invoice workflow](../tasks/WOS-06-MILESTONE-INVOICING.md) Amended milestone terms and non-T&M valuation still require their own policies and tests. [Milestone review](../tasks/WOS-06-MILESTONE-ELIGIBILITY.md)

The scoped workforce directory provides worker selection for cost-rate maintenance. Directory access grants no commercial permissions. The directory displays and searches the currently effective buyer-defined worker type. Dated assignments are maintained from the selected worker. Entity administrators can retire locally owned catalog entries after dependency checks. Organization-wide entries remain available for shared use. With workforce management access, open a worker, load types for the effective date and record the assignment with a reason. Future assignments take effect on their UTC date. Earlier entries and the original profile are retained.

Commercial drafting recovery covers failed reconciliation reads after a lost or invalid save response.

Material assignment changes can now follow named approval stages. The work package covers edits and ending existing assignments, including import controls. Creation approvals are a separate package. [Material assignment approvals](../tasks/WOS-05-MATERIAL-ASSIGNMENT-APPROVALS.md)

Weekly submission notices cover operator-initiated evaluation of configured UTC deadlines and audited in-app delivery. Automatic scheduling and external delivery remain open. [Deadline notice work package](../tasks/WOS-04-DEADLINE-INAPP-NOTICES.md)

Staged timesheet approvals cover ordered decisions, correction history and recipient-scoped in-app notices. Buyers can adopt the policy prospectively for selected workers. Delegated stages and other approval sources remain separate work packages. [Approval work package](../tasks/WOS-05-STAGED-WORK-APPROVALS.md)

The planning forecast adds dated assignment percentages, project visibility checks and retained CSV evidence. Physical utilization forecasting still requires an approved conversion policy. [Forecast work package](../tasks/WOS-04-NATIVE-PERCENTAGE-FORECAST.md)

Calendar leave intake connects full-day leave to effective capacity. Acceptance covers approval independence, changed calendar inputs, paid balances and historical capacity reconciliation. [Work package](../tasks/WOS-04-CALENDAR-LEAVE-INTAKE.md)

The actual work report uses retained approval decisions, category versions and effective capacity. Acceptance includes the employee view, scoped reporting and a server-generated CSV with a retained checksum. [Reconciliation specification](../tasks/WOS-04-ACTUAL-WORK-RECONCILIATION.md)

The work category package adds migration 059 after the assignment overlap controls. Acceptance covers category adoption, named employee entry, CSV import, correction history and approval readback. [Work package](../tasks/WOS-04-WORK-CATEGORY-CONTEXT.md)

The next assignment package integrates effective-dated overlap rules and retained decision evidence with current allocation editing and CSV imports. Migration 058 follows the shared login throttle migration. Acceptance covers fresh installation, upgrade, concurrent writes and the Allocation Control browser journey. [Work package](../tasks/WOS-04-ASSIGNMENT-OVERLAP-POLICY.md)

The WOS-IAM-008 session configuration package passes buyer-selected lifetimes through production Compose and validates them at startup. Acceptance includes checking a rendered Compose override and measuring the expiry of a signed token. Migration 082a records the database operator, time and values for lifetime changes. Production replicas check the effective value at startup, readiness and sign-in.

The November 18 review verified current-session logout and absolute expiry against the merged application. The production identity and session-policy suites cover audited lifetime changes and stale replica denial. Migration 082b adds audited, deployment-operator revocation of every application session for a specified account. PostgreSQL and production identity tests exercise operator permissions, stale credentials and fresh sign-in. [Session evidence on main](SECURITY_ACCEPTANCE_LEDGER.md#session-evidence-on-main-november-18-2026)

Twenty-one React-to-PostgreSQL browser journeys now compile their fixture pages in memory and forward API traffic to each journey’s disposable database-backed server. Session logout, independent leave decisions, timesheet ownership and export, and the import/audit harness use the same compiler. The fourteen browser interaction suites have a dedicated fixture server.

The frontend toolchain migration replaces Vite in the production build, preview server, browser fixtures and development server. Browser coverage includes branding, styles, API proxying and preserving unsaved login input on a page edit. The release workflow checks lockfile installation, the full dependency audit and container startup. The shared login throttling checks exercise replica budgets, persistence and database failure. [Frontend toolchain](https://github.com/APReddy-AutoBotz/WorkOS/pull/176) and [Login throttling](https://github.com/APReddy-AutoBotz/WorkOS/pull/173)

| Priority | Outcome | Evidence required to advance |
|---|---|---|
| 1 | Integrate the verified foundation and security corrections | Inventory exact PR heads/dependencies/reviews; inspect actual diffs; resolve blocking findings; verify applicable CI and database/browser negatives; expected-head merge; main checks |
| 2 | Consistent utilization across workspaces | Explicit shared period, approved inclusion, effective capacity, distinct scoped workers, unknown versus zero, exact arithmetic, drilldown and governed exports; legacy views identified until parity |
| 3 | Reliable enterprise workflows | Recover failed reads, preserve edits, reconcile uncertain saves, accessible interaction and configurable terminology; real role-based browser/API/database journeys |
| 4 | Scale and operational resilience | Standard-profile representative data and75 concurrent sessions; read/mutation/report latency gates, bounded results and reviewed query plans; production-like backup/restore and RPO/RTO evidence |
| 5 | Release and buyer acceptance | Full frozen-source security review and finding disposition, branding/secret/dependency scans, one immutable release-head matrix, production identity/configuration, operations ownership and buyer UAT/handover |

This order preserves the existing backlog's work-package dependencies. It is not a promise of calendar dates or a substitute for the existing milestone definitions. Shared SaaS tenancy, statutory accounting, payroll and autonomous AI decisions remain outside v1.

Individual permission grants retain their original actor and role when a second administrator confirms them. Revocation followed by a new grant records a new grant identity.

WOS-APR-005 assignment and leave deadlines use the duration from the policy version pinned to the instance. Verification covers assignment creation and changes, leave, elapsed UTC deadlines, stage handoff and terminal decisions. Reminder delivery and escalation routing for these sources remain open.

## Integration procedure

1. Read live GitHub metadata, including all pages of open PRs, exact heads, base branches, review threads and checks. Separate obsolete controller branches from the active implementation dependency chain; do not merge every open PR merely because it exists.
2. Integrate independent documentation without importing unfinished implementation. Refresh README, vision and status from observed main state, and preserve historical records as evidence.
3. Review each implementation package and its prerequisite state. Previously passing checks can support only their exact tested source; later head changes require assessment and affected verification. Scope/security/migration/commercial reviews must inspect actual changed logic.
4. Use the repository's expected-head merge protection and normally squash. Any merge-method exception for a dependent stack must be documented with its ancestry/conflict reason. Do not bypass required reviews, checks or branch rules; do not force-push or directly push implementation to main.
5. Confirm the resulting main SHA and main-branch checks, reconcile dependent bases, and update task/issue traceability. Incomplete or blocking packages remain Draft. A merge does not itself approve release or deployment.

## Current working evidence

WOS-CLI-001 and WOS-CORE-005 cover regional ownership changes in the client master. Each applied edit or import row records the director IDs removed and inserted in the same transaction. Validation previews leave ownership unchanged, and an import replay returns the original batch. The change adds audit detail prospectively and requires no migration.

WOS-CLI-001 and WOS-CORE-005 cover client status changes and their audit evidence. Client saves, deactivation and import validation count scoped projects by client ID or the original name on a legacy project. Interactive rejections retain the blocked audit entry. Import errors identify the affected row. The application change requires no migration and can be reverted independently.

The project-client synchronization path records each material reference change under WOS-CORE-005 in the same transaction as the client save or CSV import. The PostgreSQL journey checks interactive renames, legacy linkage, import provenance, previews, repeated saves and legal-entity isolation. Existing history is preserved. Reverting the application stops new synchronization events and restores the previous timestamp behavior.

WOS-INT-002/005 and WOS-CORE-005 bind the Teams action-link receipt to its recorded channel attempt. The sender, integration history and audit distinguish provider acceptance, failure and simulated delivery. The additive response field requires no migration. Reverting the application restores the earlier receipt display.

WOS-NFR-PERF-005 and WOS-RPT-005 cover paginated Data Quality findings. Each report request calculates the visible page and full scoped totals from one database snapshot. The dashboard reads summary figures, the command center reads up to four example findings, and the audited CSV includes all findings. Reverting the application restores the prior read path without a migration.

The initial refresh observed main at `b9a57f8a462d8585bb3f73129080d6fae5173343` and 104 open PRs, mostly a dependent Draft chain; that count is a dated observation, not a progress metric. Dependency repair PR145, documentation PR144/147–159, modular API/import/audit foundation PR41, utilization recovery PR43–46, organization/terminology editors PR47/48, calendar inspector PR49, import/audit evidence PR50, commercial drafting PR51, governed lifecycle PR52, scoped customer profiles PR53, governed amendments PR54, assignment/work-date convergence PR55, capture policy PR56 daily/weekly capture with optimistic saves PR57 optional evidence links PR58, descriptive work references PR59 buyer-configurable required evidence PR60, identical-entry advisories PR61, retained submission-history inspection PR62 named-role capture evidence PR63, explicit overtime capture policy PR64, submission deadlines/grace PR65 source-linked capture protection PR66, workforce capabilities PR67 and demand/assignment-reference planning PR68 are merged. That historical integration checkpoint was `b4beea218d5bd46c0396f5149dd05531420523ac`; exact-head acceptance passed, PR67 main checks passed all 60 application and 5 secret-scan steps, and PR68 main checks passed all 62 application and 5 secret-scan steps. Merge commits preserve dependent-stack ancestry. Effective worker capacity PR69 and assignment-version authority PR70 have since merged; the latest checkpoint is `0709097bcf72f0be8c03654398f64f719a10bc8e`. PR69 exact-head/main checks passed all 69 steps; PR70 corrected-head checks passed all 71 steps and independent review passed. PR70 main verification also passed all 71 steps. Capacity and percentage assignment history remain separate; legacy capacity/report reconciliation, hours distribution/conversion and configurable approval remain open. Later work includes approved-work/capacity reporting, further commercial controls and security/recovery corrections. See [current status](../00-control/IMPLEMENTATION_STATUS.md) for exact evidence and limits.

The project-contribution replacement and retained export are published in Draft PR146. Local server, strict-client, immutable export and real React/API/PostgreSQL acceptance passed, as did all three corrected-head hosted jobs. Separately recorded bootstrap scanner debt and prerequisite integration remain open; passing CI does not establish delivery on main. Broader performance, restore, branding and release evidence also remain open.

## Keeping documents current

After each accepted package, record the merge SHA, requirement IDs, applicable exact-head evidence and remaining limitations. Update the current status and README when their user-facing claims change. Preserve historical task and review records; do not rewrite them into a claim that later fixes had already existed. Never publish a readiness percentage without an auditable requirement-by-requirement basis.

WOS-ENG-004 closure inspection includes the number of milestone register items awaiting billing confirmation. The milestone invoice journey verifies an exported charge and credit followed by separate confirmations. The count uses milestone and invoice reconciliation permissions and follows the engagement for project inspections. Other billing sources and terminal closure remain outstanding. The read-only change can be reverted without a database migration.

WOS-ENG-004 also covers registered fixed-fee installments, retainer periods, managed service units and managed service periods. The invoice correction journey compares source-specific closure counts with reconciliation as credits move through reservation, export and confirmation. Project inspections use the parent engagement. The remaining register source is time and materials, which requires worker and batch visibility checks. Terminal closure remains unavailable.

The WOS-ENG-004 time-and-materials closure count uses the registered item's original valuation snapshot for project attribution and shares the invoice reconciliation check for visible batch members. The reconciliation journey compares the same engagement for a full-scope reviewer and a team lead, including separate projects and mixed-worker batches. Approval before registration, full balances and terminal closure still require independent evidence. Reverting this read-only view requires no migration.

WOS-ENG-004 connects approved T&M work to billing registration through two counts from the valuation source list. The PostgreSQL journey follows a staged work approval, three valuations and the first billing registration, then checks a sibling project, worker scope and loss of valuation access. Work outside governed T&M sources, other models' pre-registration obligations, full balances and settlement remain open. This read-only inspection adds no migration.


## Own-work and role-security checkpoint — 2026-11-16

[PR71](https://github.com/APReddy-AutoBotz/WorkOS/pull/71) merged at `bcb48656e589c2520693a0cbf41eedb9c4956307`. Its exact candidate `4db36ec326ad91064d810a22ff35b3cae3a06580` passed all 68 application/migration/container and 5 full-history secret steps in [CI43794841837](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/43794841837), plus independent exact-head security review with no introduced findings. The own-worker period view connects canonical account identity, effective capacity, original-unit assignments and retained work history. No migration, grant, unit conversion, source writer or financial/approval authority was added. Resulting [main CI43796753871](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/43796753871) is tracked separately; merge alone is not evidence of its completion.

The next independent security increment is [current selected-role authority](../tasks/WOS-04-CURRENT-ROLE-AUTHORITY.md), ported from the later Draft stack without importing unrelated packages. It rejects removed roles and disabled accounts through shared identity guards while retaining legitimate direct roles and all verified group-mapping alternatives. Focused database/provider/migration regressions pass; final integrated checks and independent exact-head review remain prerequisites to acceptance. Other security findings, protected identity administration, session revocation, TLS, remaining commercial/reporting integration, buyer UAT and release acceptance remain open. No deployment is authorized by this checkpoint.


## Accepted current-role security checkpoint — 2026-11-16

Own-work PR71 post-merge [CI43796753871](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/43796753871) passed all 73 steps. [PR162](https://github.com/APReddy-AutoBotz/WorkOS/pull/162) then merged at `0ad02ab3611d9720eb226b481ae68e6cbbd68ec4` after exact-head [CI43797328102](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/43797328102) passed all 69 application/migration/container and 5 secret steps. Its [main CI43798387297](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/43798387297) also passed all 74 steps. This supersedes the earlier pending statements for these two candidates.

PR162's candidate `f41fab11e7af506116d4c7e161977b44573c8fbe` passed independent security review across all 17 changed paths. Bounded IAM-003/005/008/010 and NFR-SEC-003/004 evidence covers current role/account authority, cookie/bearer aliases and retained provider mapping alternatives. Local locked installation, type/lint/full aggregate, PostgreSQL negatives, canonical/compatibility browser journey, production build/identity, 54-entry migration acceptance and scans passed; an initial browser fixture timeout passed unchanged on an isolated retry. No migration or new grant. Older mapped-only sessions require fresh login; live provider membership and per-session logout revocation remain separate.

[Protected identity administration](../tasks/WOS-04-PROTECTED-IDENTITY-ADMINISTRATION.md) is the next bounded security candidate. It includes independently reproduced username-collision and mapped-only maintenance corrections alongside role, credential and binding guards. Its own final review and all applicable checks remain required. Broader security, commercial/reporting integration, buyer UAT and release acceptance remain open; no readiness percentage or deployment is claimed.


## Protected identity accepted; verified database transport in progress - 2026-11-16

[PR163](https://github.com/APReddy-AutoBotz/WorkOS/pull/163) merged at `134031bf43cf2b934759dcfec629f697bd82d203`. Corrected candidate `01ffda83fe501b95db5a300ebf40fba890c48a86` passed all 75 hosted steps in [CI43801592175](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/43801592175), local aggregate, 54-entry migration acceptance, production identity/startup and retained browser journeys. Independent corrected-head review found no remaining introduced findings. The original candidate was rejected after review exposed incomplete legacy unlink; explicit unlink now retains Disabled identity state and prevents concurrent callback recreation. Requirements: IAM-003/005/006/010, CORE-003/005 and NFR-SEC-002/004/005. No migration or dependency change. Post-merge [CI43802724124](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/43802724124) also passed all 75 steps, with no skipped or failed steps.

The next bounded repair is shared verified database TLS across API, migration and demo seed connections. Baseline actual-driver testing reproduced acceptance of an untrusted certificate. Candidate tests reject untrusted/wrong-host certificates before startup data, URL transport overrides, duplicate hosts and ambiguous encoded names. Trusted connections and explicit local plaintext remain supported. Full acceptance, exact-head review and hosted CI remain required. Broader security, dependent commercial/reporting integration, buyer UAT and production release gates remain open.


## Verified database TLS accepted; setup reads in review - 2026-11-16

[PR164](https://github.com/APReddy-AutoBotz/WorkOS/pull/164) merged at `a6b1cc249f5266ee41896245927cfe52f5f557cf`. Final candidate `fe8a5dca78de724b8e8dc622c862c6cd6266af27` passed all 76 steps in [CI43804406594](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/43804406594). Independent runtime review and final documentation-delta review passed. API, migration/startup and demo seed now share verified certificate trust/hostname policy; private CAs require matching read-only mounts in both application and migration services. No migration/dependency change. Local type/lint/full aggregate, 54-entry migrations, browser journeys, synthetic actual-driver TLS negatives/positive, disposable seed and signed production identity/startup passed. Post-merge [CI43805538159](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/43805538159) also passed all 76 steps, with no skips or failures.

The next bounded security increment protects organization-setup reads: administrative configuration requires settings.manage; runtime terminology remains available to signed-in users. Worker lifecycle history requires employees.view plus current row scope in the data query and exposes a minimal status/date projection. Exit-impact dependency details require employees.manage plus current worker scope. Invalid asOf values fail400 and async errors return safe500 responses without terminating the API. Broader security findings, dependent commercial/reporting work and buyer/release acceptance remain open.


## Setup read security accepted; bounded authentication next - 2026-11-16

[PR165](https://github.com/APReddy-AutoBotz/WorkOS/pull/165) merged at `0489b181b0f5c3fc3e4825a662cecbf3987b98d8`. Candidate `32e17f0a85a62de7af0d21715ff4b7cacd12ee11` passed all 77 steps in [CI43807321480](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/43807321480), independent review across all 18 changed paths, real PostgreSQL authorization negatives, administrative and retained browser journeys, production identity/startup and 54-entry migration acceptance. Administrative setup reads require settings.manage; history and lifecycle dependencies enforce worker visibility in their data queries. History excludes raw employee snapshots; malformed dates and async failures return safe responses. No migration or default-grant change. [Post-merge CI43809000917](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/43809000917) passed all 77 steps with no skips or failures.

The next bounded increment repairs login throttle retention, invalid numeric settings and untrusted forwarded-IP handling. It limits live process state and per-IP attempts while preserving production local-login denial. This is not persistent/distributed throttling acceptance. Remaining repository findings, dependent commercial/reporting integration, performance/recovery evidence and buyer/release gates remain open.


## Authentication integration and security evidence - 2026-11-16

PR166 adds bounded login/callback protection, validated limits, explicit proxy trust and authoritative audit IP. Runtime candidate `4d103df312a3a6bda92c2359d6ce0f9e9cd073fc` passed all applicable local checks and independent review of all 23 changed paths. A final documentation-only revision reconciles this checkpoint, README and the [security evidence ledger](SECURITY_ACCEPTANCE_LEDGER.md); runtime and tests are byte-identical to that candidate. Final exact-head hosted acceptance and merge are recorded in PR166. No production or complete-security acceptance is implied. Persistent throttling, durable session revocation, independent approvals, remaining relationship/commercial/export/diagnostic controls and release evidence remain open.


## Bounded authentication accepted; durable sessions in verification - 2026-11-16

[PR166](https://github.com/APReddy-AutoBotz/WorkOS/pull/166) merged at `06516367ec9f452032b3d1a65658a22011448147`. Final candidate `b9e82f8e256d5546d974e8fadd11a57d692c63f1` passed all 77 steps in [CI43810482651](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/43810482651), followed by all 77 steps in [main CI43811695312](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/43811695312), with no skips or failures. Independent runtime/test and final documentation reviews passed. Bounded authentication memory, strict limits, explicit proxy trust and authoritative audit IP are accepted; persistent/distributed throttling remains a separate requirement.

The next security increment makes session logout durable across API processes, refreshed tokens and role switches. Migration057a appends a user-owned revocation ledger after accepted057 without consuming later Draft migration058. Pre-upgrade credentials require a fresh sign-in because old sibling tokens cannot be grouped safely. Current-session logout preserves independent sessions; both presented bearer and cookie families are revoked. Final integrated tests, frozen-head review and hosted acceptance remain required. Broader security, commercial/reporting, operations and buyer/release gates remain open.


## Session security accepted; independent leave decisions in verification - 2026-11-16

Durable session revocation PR167 merged at `b1822ca9f9683c5eeaf40db6db1d6450ca214fb6`. All 79 exact-head steps in CI43814919022 and all 79 post-merge steps in CI43816509128 passed with no skips or failures. Independent frozen-head review covered all 48 changed paths.

This revision adds [independent leave decisions](../tasks/WOS-05-INDEPENDENT-LEAVE-DECISIONS.md): affected-worker and submitting-account separation, current canonical identity and qualified role-specific delegator scope checks, and a Teams source-workspace boundary. Migration057b adds only a scoped submission-evidence index. Missing or conflicting historical submitter evidence requires cancellation/resubmission; historical decisions are not rewritten. Final exact-head review and hosted acceptance are recorded in the PR. PR168 also refreshes canonical worker codes, worker IDs and qualified director scope on every bearer/cookie request, including identity-only routes. Null canonical links do not fall back to legacy codes. Other legacy delegation domains, commercial source eligibility, exports/diagnostics, persistent throttling and buyer/release evidence remain open.


## Independent leave/current identity accepted; operational CSV safety next — 2026-11-16

[PR168](https://github.com/APReddy-AutoBotz/WorkOS/pull/168) merged at `0d65ab6313d4a26bcc2d14702f7ce6d6e7ab88eb`. Final candidate `0e544a7623d5f349d71f8db1d4aab0570a3d66c9` passed all 82 steps in [CI43830710558](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/43830710558); [main CI43832282956](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/43832282956) also passed all 82, without skips or failures. Independent runtime and final cleanup reviews passed. Leave decisions now enforce submitting-account/affected-worker independence and qualified role-specific delegation; Teams cannot bypass the source transition. Authenticated requests refresh canonical workforce bindings, including null links and changed employee codes.

The next bounded package is [operational CSV literal-text safety](../tasks/WOS-07-OPERATIONAL-CSV-SAFETY.md), covering the shared exporter and Timesheet Approval Ops Export. This safely precedes the invoice-action source correction, whose commercial modules are absent from current main. Preserve existing scope, filters, audit and source records; no dependency or migration changes. Fresh local acceptance, independent exact-head review and hosted gates are required before merge. Other delegation domains, commercial source authorization, diagnostic disclosure, persistent throttling and buyer/release evidence remain open.

### Shared login throttling

Migration `057c_wos04_shared_auth_throttle` stores expiring login counters in the buyer database. API replicas share the per-IP and per-input limits, including the Entra callback limit. Apply migrations before switching traffic, drain old API processes, and configure identical limits and trusted proxy settings on all replicas. Counters start empty on first upgrade. Storage failure returns HTTP 503 before authentication. Reverting to the previous application restores process-local counters and its readiness check rejects the newer migration ledger. Prefer forward correction and retain the migration.


## Operational CSV safety accepted; notification diagnostics next — 2026-11-17

[PR169](https://github.com/APReddy-AutoBotz/WorkOS/pull/169) merged at `88262c87a260529c00a680b22d2f021ff7d8cba4`. Candidate `907f02bb897adb4ad962d62d09647b4c67b776c7` passed all 83 steps in [CI43856156210](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/43856156210); [main CI43857837218](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/43857837218) also passed all 83 with no skips or failures. Independent exact-head review covered all 18 paths with no findings. Shared and Timesheet Approval exports now use consistent literal-text cell encoding; spreadsheet interoperability limitations remain documented.

The next bounded security package is [scoped and sanitized notification diagnostics](../tasks/WOS-05-NOTIFICATION-DIAGNOSTIC-BOUNDARY.md). It restricts delivery attempts to current recipient organization/entity and worker visibility before the result limit, excludes orphan ownership, and sanitizes provider metadata in new writes and historical attempt/integration/audit readers. Preserve delivery outcome, legitimate operational fields and immutable history. Fresh local, browser, independent exact-head and hosted checks remain mandatory before merge. Commercial-source authorization prerequisites, other delegation domains, persistent throttling and buyer/release evidence remain open.

## PR170 acceptance blocked by upstream dependency advisory — 2026-11-17

Notification diagnostics runtime candidate `5ddb26a15970e34af1e2dbdb198ce21397d5ad9c` passed local typecheck, lint (266 modules), full aggregate, real PostgreSQL/API and NotificationCenter browser checks, 56 migration entries, production build/signed-identity/startup and bootstrap/adversarial scans. Independent immutable-head review `7484bf28-df01-47c9-bfe2-facc801e28d2` covered all 23 paths with zero findings.

[PR170 CI44132858216](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/44132858216) passed all preceding application/API/browser/production-identity/migration steps, then failed the full dependency audit. `GHSA-fc5q-39xc-vjpf` flags repeated-extglob ReDoS in picomatch through the latest published version 4.0.7, propagating through fdir/tinyglobby/Vite. The subsequent Compose/container checks were skipped, so this run is not acceptance. The full-history secret scan passed. A fresh production-only audit reported zero vulnerabilities; that does not waive the full audit gate.

The frontend toolchain correction merged in PR #176. The notification diagnostics journey now runs on the same compiled fixture server as the other database-backed browser checks.

## Legacy approval/delegation security integration - 2026-11-17

Accepted baseline: PR169 CSV safety merged at `88262c87a260529c00a680b22d2f021ff7d8cba4`; candidate CI43856156210 and main CI43857837218 passed all 83 steps. Earlier next-package references above are historical.

[PR170](https://github.com/APReddy-AutoBotz/WorkOS/pull/170) remains unmerged at documentation head `471234b12ee700657aec80a658195f887ccb3a06`: runtime candidate `5ddb26a15970e34af1e2dbdb198ce21397d5ad9c` passed local checks and a 23-path independent review, but CI44132858216 failed the full dependency audit on unpatched picomatch. Eighty steps passed, one failed and four were skipped. The suggested Vite downgrade was evaluated and rejected because it introduces other high-severity vulnerabilities. No audit waiver or production deployment occurred.

This independent revision implements [legacy approval/delegation ownership and selected-entity scope](../tasks/WOS-05-LEGACY-APPROVAL-SCOPE.md) on accepted main. Actual baseline API execution reproduced recipient ownership takeover and cross-entity approval disclosure; the corrected API and real browser regressions pass. New bounded modules preserve original-owner/scoped-administrator editing, revocation after lifecycle changes, On Leave compatibility and immutable audit evidence. Complete local/hosted gates and exact-head independent review remain required. The shared dependency audit blocker remains open; commercial source integration, remaining security reconciliation, persistent throttling and buyer/release evidence are separate work.

PR #170 merged after 88 passing post-merge checks. The legacy approval browser journey now uses the compiled fixture server and the release workflow includes its two PostgreSQL authorization suites. [Notification main verification](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/44199853159)

## Settings persistence outcomes integration - 2026-11-17

Accepted main remains PR169 merge `88262c87a260529c00a680b22d2f021ff7d8cba4`, with candidate/main CI both passing 83 steps. PR170 notification diagnostics and PR171 legacy delegation are independent drafts. PR171 runtime `16d9694fe6fb91d66161700d989b80c85b6d2edd` passed local functional/production checks and a 21-path independent security review with no reportable findings; hosted CI44139919944 completed with 81 passed, one failed dependency-audit step and four skipped steps (Compose, container build/startup and Node post-step). The shared full dependency audit flags four high entries in the unpatched picomatch chain. No waiver, unsafe downgrade, merge or production deployment is claimed for those drafts.

The next independent package is [settings persistence outcomes](../tasks/WOS-02-SETTINGS-SAVE-OUTCOMES.md). Baseline browser execution reproduced false success before server acknowledgement and missing failed-load recovery. Scope is truthful save status, retained edits, duplicate prevention, newer-edit distinction, unmount suppression and load retry. Current validation remains required before publication/acceptance. Commercial source authorization, remaining security reconciliation, persistent throttling and buyer/release evidence remain separate.

The settings recovery journey uses the compiled fixture server with the real PostgreSQL-backed API. CI checks acknowledged saves, failed loads and uncertain outcomes.

### Rate adoption evidence

WOS-COM-001–003. Finance can trace a resolved billing or cost rate to its effective version and inspect the retained adoption decision in the candidate history. The browser journey checks the saved receipt after recovery from an interrupted response.

### Diagnose competing adopted rates

WOS-COM-003 and WOS-COM-006 — Rate conflict diagnosis is available during source inspection and T&M valuation review. A tied resolution continues to block valuation.

### T&M billing review cancellation

T&M billing managers can cancel the pending stage they inspected. A concurrent reviewer advancing the stage invalidates an earlier cancellation draft.

### Rate approval cancellation

Billing and confidential cost rate review cancellations check the inspected stage under the same database lock used to append approval decisions.

### Milestone acceptance cancellation

Closure inspection shows authorized reviewers the number of milestones awaiting final acceptance. Pending requests stay in the count. [Merged milestone checks](https://github.com/APReddy-AutoBotz/WorkOS/pull/431) The remaining settlement and terminal-closure controls stay open. [Commercial specification](../03-specifications/COMMERCIALS_REVENUE_MARGIN_SPEC.md#source-specific-billing-eligibility)

Workforce coverage in closure inspection follows the service dates effective on the inspection day. The amendment suite tests an owner whose employment covers the original term and ends before the approved extension. [Owner coverage verification](../../tests/commercial-amendments-postgres-smoke.mjs)

The closure inspection uses the finance balance calculation to count released orders with outstanding net commitments across the contract. Remaining checks include consumed balances, approved-unbilled evidence and settlement. [Finance workflow test](../../tests/support/fixed-fee-approval-journey.mjs)

Milestone acceptance cancellations now check the inspected review stage while holding the review lock used for approvals.

### Inspect a T&M snapshot for billing

Billing preparers and reviewers can trace T&M snapshot amounts to approved work and contract versions using the existing billing-only evidence projection.

### Prepare a milestone billing request

Preparers can check milestone payment terms before requesting acceptance review. Acceptance evidence remains specific to the selected milestone throughout the draft.

### Retainer contract periods

Retainer contract terms support dated capacity and base fees. Approved hours are visible by service period, worker scope and retained contract version. Contract-wide balances now apply the selected consumption, rollover and expiry terms to approved hours and identify over-capacity hours. Versioned overage terms now support no-charge treatment and an exact preview using the adopted contract hourly rate at period end. Versioned monetary rounding supports separate base-fee and overage components and their sum. Closed-period statements now preserve the work, rate, capacity and monetary evidence for independent review. Independent statement approval and rejection now validate current work evidence and worker identity. An approved whole-period charge can now enter the approved-unbilled register once across contract versions. Retainer invoice drafts reserve whole approved-unbilled items, retain statement and review evidence, and release reservations on cancellation. Retainer invoices can now follow an effective engagement approval policy through independent named stages. Approved retainer batches now produce a versioned CSV with immutable statement and event lineage, checksum and exact totals. Finance can now attest downstream billing against the retained export checksum and amount. Retainer full-line reversal requests now retain the original artifact and billing reference and route to independent reviewers. An approved retainer reversal can now issue one full credit. A separate approved correction batch exports the signed amount and the original artifact, checksum and line reference. Finance can record downstream application of the credit while preserving the original billing attestation.

Release CI now rehearses recovery of a populated billed retainer and applied credit. It verifies financial artifacts and receipts through the recovered API, scoped denial, reservations, signed reconciliation and retry behavior. The workflow summary records measured synthetic recovery objectives. Buyer-environment recovery and release UAT remain open.

Historical archive recovery covers 082p custom-format backups without access to the original database. The release rehearsal verifies scoped commercial reads and writes, retained workforce data, ledger upgrade, and rollback when the supplied archive has a different migration history.

WOS-COM-010 now supports versioned managed-service quantity dimensions in Commercial drafting. Configure and inspect ticket, shift or buyer-defined units per contract version.

Managed-service quantity capture (WOS-COM-010) records dated, referenced delivery against active, independently adopted contract and engagement terms. Independent reviewers can now accept or reject an immutable delivery receipt with a reason. Contract versions can now retain an optional exact price in contract currency per configured unit. Engagement owners can now schedule an accepted-unit operational valuation profile. Authorized operators can record immutable values for approved units under the effective policy. Billing operators can now register accepted units using explicit contractual charging terms, independently of operational valuation. Managed-service invoice drafts reserve registered units with source evidence and release reservations on cancellation. Managed-service batch approval now verifies the reserved charges and independent reviewers under the effective engagement policy. Export and downstream confirmation remain open, alongside managed-service period charges, optional time/cost links and governed corrections.

## Managed-service invoice delivery

Approved service-unit batches support CSV export and manual downstream confirmation. A full-line service-unit correction now passes through named independent reviewers before finance can issue, reserve, approve, export and confirm a credit. Managed-service contract versions retain dated fixed charges in contract currency. An independent reviewer can approve or reject a closed period on the adopted contract version. Finance can retain a period-charge operational value against one engagement under its policy effective on the inclusive period end date. Finance can separately register an approved fixed-period charge at its contractual amount for a billable engagement. Finance can reserve whole registered period charges in dedicated drafts, inspect their eligibility lineage and cancel to release the items. Named independent reviewers can approve fixed-period batches under the effective engagement policy. Finance can export the approved fixed-period batch and record manual downstream confirmation against the original artifact. An independently approved full-line correction can be issued, reserved, exported and confirmed against the original fixed-period charge. The recorder can attach their own effort in hours to a delivered-unit receipt. Finance can retain exact supporting cost for accepted effort against an adopted hourly worker rate.

WOS-COM-010 now compares accepted service effort with approved work by reference, worker, date, engagement and contract version.

WOS-COM-011 now retains managed-service calendar-month versions for approved hours, net registered billable value, supporting worker cost, gross margin and margin percentage. Missing evidence remains visible. Each version retains its source membership and exact amounts. The managed-service portfolio report compares retained engagement percentages for the selected month. Other models’ remaining policy coverage and launch acceptance remain open.

WOS-COM-007 and WOS-INV-001/003 now require retained, distinct worker identities for fixed-fee installment registration, command retries and invoice reservations. The register exposes the identity status of historical charges.

Fixed-fee invoice batches now support named independent review under WOS-INV-002/003/006/008. Submission binds the exact reserved installment lines, amounts and effective policy. Each decision checks current identity, scope and original installment evidence.

WOS-INV-006/007/008 now covers fixed-fee CSV export and manual downstream billing confirmation. The exported artifact identifies each installment, contract version, register item and eligibility event version. The browser verifies the checksum and financial evidence before download. Migration 098 extends full-line corrections to fixed-fee installments, including independent approval, credit eligibility, correction drafts and credit export. Fixed-fee reporting and broader launch acceptance remain open.

Fixed-fee engagements now expose registered installment and credit balances by original currency and billing state. Billing reconciliation uses retained events, current reservations, exported artifacts and downstream confirmations. Remaining fixed-fee reporting work includes consumed effort and cost, margin risk, and effective-dated earned-management valuation.

Fixed-fee engagement reporting now includes monthly approved effort within the viewer’s worker scope. It separates billable and non-billable hours and flags approved entries with unresolved evidence. Retained worker costs, margin risk, and effective-dated earned-management policies remain open.

Fixed-fee worker costs now support adopted hourly source inspection and immutable cost retention per approved entry, with monthly retained totals by currency and visible coverage. Fixed-fee margin risk, forecasts and policy-governed earned-management valuation remain open.

Finance can now inspect fixed-fee labor-cost exposure against the engagement allocation effective through a selected work date. Amended allocations and retained cost evidence determine the result. Approved cost budgets, remaining-cost forecasts, configurable thresholds and earned-management valuation remain separate delivery items.

Fixed-fee engagement amendments now record approved labor-cost budgets separately from contract allocations. Finance can review budget variance and allocation exposure through the same work date. Initial budget entry uses the governed engagement amendment workflow. Budgeted hours, remaining-cost forecasts, configurable thresholds and earned-management valuation remain open.

Fixed-fee amendments now support approved effort budgets and work-date variance using verified billable and non-billable hours. Remaining commercial work includes cost-to-complete and hours forecasts, configurable thresholds and policy-governed earned-management valuation.

Fixed-fee forecasts retain reviewed estimates for hours, labor cost and total revenue. Finance can compare actual, remaining and projected labor margin with a separate margin permission. Hours and cost each require complete evidence.

For elapsed time, finance can retain daily values against the approved engagement allocation and service dates and reconcile them over a selected period. For delivery effort, finance can retain the cumulative value of verified billable and non-billable hours against the approved effort budget, capped at 100%. The forecast uses the approved policy and retained evidence for the selected date.

Approved effort and labor-cost warning percentages are supported. Delivery to named risk recipients remains open.

### Fixed-fee transition review

Finance can inspect and approve the residual schedule. The forecast reconciles the approved closing evidence and allocation into earned value and labor margin. Finance can also inspect dated gross margin including independently approved non-labor project costs.

### Period integrity for fixed-fee valuation

Database-enforced period controls now cover elapsed values, effort values and residual-schedule approvals. Finance can use the existing audited reopening workflow to permit a new version. Finance can sign a statement of verified opening and closing management values for a locked period. The statement retains its supporting source IDs and each correction requires an audited reopening and a new signed version. Negative movement requires a separate finance explanation retained with the signed version.

### Fixed-fee expense budgets

Commercial managers can adopt an expense budget with the engagement amendment. Finance can inspect its effective amount separately from the labor budget. Authorized finance users can record and independently approve actual project costs. The forecast includes those approved costs through the review date. Buyer reconciliation and commercial acceptance remain open.

### Fixed-fee project expense allocation

Approved project expense allocations now reconcile to the dated engagement budget. The cost-entry selector follows the approved project dates effective on the incurred day. The fixed-fee forecast retains approved actual expense evidence with the gross margin when the user has margin access.

### Buyer-configured fixed-fee budget warnings

Finance can inspect dated warning states for effort and labor-cost budgets. The [notification work package](../tasks/WOS-06-FIXED-FEE-RISK-NOTICES.md) tracks source identity, current recipient authority, atomic delivery and recovery. PR #341 added prospective recipient and template configuration, with current employment, held-role and entity checks. The merged workflow includes automatic breach checks, in-app delivery to the three required relationships, retry after incomplete delivery, and scoped delivery diagnostics. Recovery checks now cover deferred database rejection of a breach or receipt set. Buyer-required external channels and other commercial risk sources remain open.

### Purchase-order risk review

Finance can inspect released purchase orders across the selected legal entity for expiry, exhausted availability and the configured utilization threshold. The register reads current committed and gross consumed values. Explicit engagement assignments identify the current owners who receive notices for shared orders.

### Purchase-order alert assignments

Purchase-order alerts now cover unused released orders, shared orders, verified threshold crossings and exhaustion. The delivery work includes a finance register for assignment gaps, retriable in-app delivery, a dated opening observation for at-risk upgraded orders, and receipt access checks after reassignment. Retainer capacity notices now reach the current owners of explicitly assigned engagements.

### Retainer risk reporting

Finance can inspect capacity findings across governed retainer contract versions. The register uses approved work, effective capacity policies and UTC service dates. Retainer overconsumption and expiry now support mandatory in-app delivery to explicitly assigned engagement owners, a named commercial manager and a finance/billing owner.
