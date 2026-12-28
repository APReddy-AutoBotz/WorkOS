# Changelog

## Enterprise pilot through PR #972

These changes are integrated since the [#931 checkpoint](#enterprise-pilot-through-pr-931). Check the [tested revision and acceptance limits](docs/00-control/IMPLEMENTATION_STATUS.md#enterprise-pilot-through-pr-972) before using them in a pilot.

### Sign-in and administration

- A link to a supported workspace can return you there after Microsoft sign-in. The tab remembers the workspace for up to 15 minutes and discards filters and record details. If session confirmation fails, start the retry yourself. Open the original link again for a Teams review.
- A refusal from either required startup check ends the wait. Administration offers another attempt after an outage. After confirmed sign-out, other tabs check their own sessions and close expired workspaces.

### Worklogs and review

- Day and Week views separate notes from removal. Check the saved draft confirmation beside the week controls. For a stalled week, check the latest saved entries before entering time again.
- A returned week links feedback to the work date. Submitted and approved hours open as a read-only record. Reviewers can see when an entry has no recorded category.
- After an interrupted decision, inspect decision history before retrying. After a reviewer transfer with no confirmation, check who currently holds the review.

### Commercial work and reporting

- Search beyond the first 200 clients or owners in commercial drafts. Find permitted batch owners by name or employee code. Continue from the saved invoice draft after reserving items.
- Match work dates, eligibility dates and retained references before approval. After competing exports, reconcile the batch and export history before sending another file.
- Portfolio reconciliation separates charges, credits and net billing. The approved-unbilled register has a different scope from engagement review. Reload a changed report before exporting. A failed read can clear prior balances. An unavailable amount does not mean zero.
- Managed-service margins support paging and narrow screens. A period reopening preview shows restrictions that still apply. A refused workforce download can require a fresh plan.

### Operations

- Migration progress reports applied changes only after PostgreSQL confirms the commit. This checkpoint adds no migration files.
- Before restoring service, compare access, delivery and invoice records against trusted evidence. Check delivery backlog and uncertain outcomes separately. The [pilot checks](docs/04-quality/WOS_07_ACCEPTANCE_REVIEW.md#checks-for-the-972-checkpoint) link to each procedure.

## Enterprise pilot through PR #931

Changes since the [previous checkpoint](#enterprise-pilot-through-pr-921) are in the integrated source. Verify the deployed revision before using these recovery steps in a pilot.

### Sign-in and workspace access

- After Microsoft sign-in, the health and session checks share a 12-second deadline. If the app cannot confirm the session, return to sign-in. A timeout does not confirm logout.
- If the workspace list or selection stalls, use **Try again**. Access must be confirmed before the workspace opens.

### Worklogs and approvals

- When another tab has saved the week, review the entries still visible in this tab before choosing whether to reload. Reloading discards local edits.
- If the approval route refuses a submission, save a draft while the administrator checks reviewer access and coverage.
- Reviewers can inspect dates, notes and references in narrow panels. Policy editors can filter loaded workers and check selected workers without losing earlier choices when more pages arrive.

### Finance

- Milestone invoice inspection avoids repeated permission checks across lines. Migration 244 lets PostgreSQL reuse the query plan. Each read still evaluates current access and supporting evidence.
- If the invoice CSV response is interrupted, use **Read original invoice export receipt**. Keep the batch and request IDs for Finance if the receipt remains unavailable. Hold further submissions until Finance reconciles the request.

See the [release checks](docs/04-quality/WOS_07_ACCEPTANCE_REVIEW.md#recovery-checks-for-the-integrated-pilot) before handover.

## Enterprise pilot through PR #921

### Recording and approving work

- Search for an assignment and record a day or review the week. Client activities, internal work and requests for billing treatment remain separate choices. The active catalog determines the available categories. A billing request still requires the appropriate commercial decision.
- Weekly hours stay beside their dates on small screens. Submitted and approved weeks explain why hours are read-only.
- Administrators can review category changes, approval coverage and stage order before saving a policy. Reviewers see which work is in scope and can retry a failed inbox read.

### Sign-in and access

- Microsoft sign-in retries slow readiness checks within a bounded window. When the provider callback is unavailable, the user can return to sign-in. Late session replies no longer replace a newer result.
- The account menu can refresh current permissions. A saved worker type confirmation survives a failed directory refresh. An unavailable page offers a keyboard-accessible reload.

### Reporting and commercial controls

- Utilization reports explain missing capacity and distinguish approved hours from excluded work. Dashboard planning uses the UTC report date.
- Data Quality supports smaller pages while the authorized CSV covers all matching records. The suggested actions ask reviewers to verify reporting lines, Teams delivery needs and possible demo records before making changes.
- Billing reconciliation and invoice receipts retain currency precision. Contract views refresh after a confirmed change. Rate proposals identify the source and eligible owner, and let reviewers recover when ownership changes or a confirmation is lost.

See the [workforce acceptance checks](docs/04-quality/WOS_07_ACCEPTANCE_REVIEW.md#workforce-checks-for-the-enterprise-pilot) for the remaining deployment evidence.

## Late organization labels

Work capture modes and Data Quality keep the current choice and keyboard focus if organization labels arrive after the page is usable. Updating labels no longer repeats the settings or report read.

## Returned worklogs

Employees can jump from reviewer feedback to a visible hours field by day, assignment and entry number. The shortcuts follow the current view and preserve unsaved edits.

## Data Quality review

Slow reads now show a stop option. Reviewers can reload the same selection after cancellation or a timeout. The report withholds results and CSV export until a fresh response is verified.

## Worklog setup

Administration shows whether employees can enter hours, with a link to enable daily or weekly entry. The editor explains how both views share one weekly approval and preserves previous versions.

## Sign-in recovery

When a gateway times out during startup, the production sign-in screen explains the delay and retries the readiness checks up to three times. Microsoft sign-in remains a user action.

## Portfolio review

The dashboard shows zero staffing gaps alongside data confidence and expands project exceptions for review. The portfolio summary separates the regional plan from the global figure. Desktop navigation leaves account details in the header and keeps sign-out available when collapsed.

## Workspace accents

Record retention groups each category with its days, hold reference and review outcome. Notification controls fit narrow displays.

Dashboard labels, summary cards and selected controls follow the organization's primary accent. Figures remain in the heading color. Project view buttons now announce their names and selected state. See [visual verification](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-workspace-accents).

## Client deployment report

The dashboard now reads capacity for up to 100 people together when their assignments use percentages. Fixed hours still use the full assignment window. See [report verification](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-client-deployment).

## Hosted API privacy

Production API responses now tell browsers and proxies not to store sign-in redirects, session data or protected responses. See [verification and recovery](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#check-the-api-cache-policy).

For formal decisions and evidence, see the [launch acceptance checkpoint](docs/00-control/IMPLEMENTATION_STATUS.md#launch-acceptance-checkpoint).

## Hosted database startup

After a separate migration job, a [hosted API](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-a-managed-database-at-startup) can verify the complete packaged migration ledger without schema changes. Existing installations retain automatic migration by default.

## Production sign-in

The default [product mark](public/workos-mark.svg) uses a white backing for contrast on dark browser tabs. Administrators can still supply separate marks. [Verify the deployed identity](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-production-sign-in) after updating.

[Production sign-in](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-production-sign-in) uses the configured work identity and offers a retry when unavailable. Local credentials remain available only in the separate non-production flow.

## Pilot deployment checks

The [pilot sequence](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-a-pilot-deployment) separates migration, audited session setup and startup. Operators can verify the packaged migration checksums before launch and compare the running app and HTTPS origin with the approved revision, routing inventory and delivery signals.

## CSV upload checks

Import / Export stops before preview when column names repeat or are missing, a record has the wrong number of fields, or quotes are malformed. [Correcting a CSV](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#resolve-csv-format-errors-before-preview) explains how to count fields when a note spans several lines.

## Reporting and integration evidence

Operators can [check the reviewed steps](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-reporting-and-integration-evidence) for every notification event and leakage signal. Missing rows now fail verification even when two checks share the same test.

## Pilot source reconciliation

The source scan rejects the three retired employee example rows even under another filename. An offline operator check accounts for the original import results and seven additional files without reintroducing any sample data. [Verify historical import results](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-historical-import-results).

## Employee import examples

The [onboarding examples](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#check-the-onboarding-csv-examples) now align the employee fields with all 22 columns. Both examples use reserved addresses and the basic Employee role.

## Organization profile editing

Closing the [exchange-rate discard review](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#configure-dated-exchange-rates) no longer pulls the cursor away from the next profile field. Unsaved profile changes stay protected.

## Integrated candidate verification

Operators can compare a reviewed candidate record and local ZIP with the merged source, live GitHub jobs, integrated status and retained artifact before handover. [Verify an integrated candidate](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-an-integrated-candidate).

## Handover image verification

The [handover command](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verifying-the-tested-container) reconciles the dependency inventory, npm notices and stylesheet notices with the saved image. Historical verification remains available for older archives.

## Pilot routing reconciliation

The commercial preflight can compare the complete approved source list with the selected entity and check effective routing in a single read-only snapshot. Discrepancies are reported by count without exposing source or recipient identifiers. [Verify the approved commercial source list](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-the-approved-commercial-source-list).

## Commercial access checks

The [production rehearsal](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#rehearse-commercial-read-access) now checks direct role assignment and read-only access to contracts and invoice drafts. It compares Audit Trail with the role switch records and checks that removed permissions take effect in the same session.

## PostgreSQL connection sizing

Operators can [compare peak connection demand](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-postgresql-connection-capacity) with the cluster, database and login limits. The check accounts for overlapping processes during replacement. Existing pool sizes are unchanged.

## Project manager workspace

The [workspace](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#project-manager-workspace) stops repeating the same requests while open. If a required source fails, the page explains how to retry and keeps partial results hidden.

## Organization setup checks

Administration and Organization Profile show the same twelve prerequisites. Missing items appear first with a suggested check. Retry a failed profile check without reloading the draft. [Verify organization setup checks](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-organization-setup-checks).

## Protected delivery history

The notification center shows the [current retry and individual attempts](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#review-protected-delivery-history) together. Administrators can distinguish simulations, provider acceptance, unconfirmed sends and unavailable history.

## Non-administrator pilot access

The production-mode browser rehearsal now checks contract and invoice permissions separately under the directly assigned Project Manager role, including denied preparation, denied cross-scope reads and revocation. [Verify pilot invoice read access](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-pilot-invoice-read-access).

## Active role selection

The [account menu](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#account-role-selection) shows the selected role using configured labels. If a switch cannot be confirmed, it clears the selection and explains how to restore a verified session.

## Workspace search

[Page shortcuts](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#workspace-header-search) now follow the same permissions as their destination pages. Users with custom access can find the directory, client portfolio, utilization views, imports and settings permitted by their active session.

## Commercial notice coverage

Operators can [check the full stored inventory](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#compare-the-full-stored-inventory) for missing policies and unavailable recipients. The command returns counts without disclosing identities or commercial values. Existing selected checks remain available.

## Recovered delivery signals

Delivery monitoring rejects incomplete row visibility across all ten input tables. The restore rehearsal now checks both integration and notification failures, the observation window and queue state. [Verify restored delivery monitoring](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-restored-delivery-monitoring).

## Database transport check

Operators can [verify PostgreSQL transport](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-postgresql-transport-for-handover) with the connection plan. The handover check requires a verified client connection and an encrypted session at PostgreSQL.

## Engineering evidence

The platform, workforce and approval reviews now point to the same integrated application. Operators can [check the cited jobs and steps](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-workstream-evidence) against the original GitHub response. The commercial decision remains tied to `21c729c5`.

## Integrated security review

The [release threat model](docs/02-architecture/SECURITY_ARCHITECTURE.md#release-threat-model) now links risks to code and open buyer decisions. Operators can [verify the security ledger](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-integrated-security-evidence) independently of commercial acceptance.

## Audit change values

Audit Trail preserves zero, false and empty strings in new change records. The [review panel and CSV exports](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-production-mutation-and-audit-evidence) distinguish a saved empty string from an absent snapshot. Existing audit records remain unchanged.

## Report discovery

Search the Reports Center or the export tab by name, description or category. The latest export result stays visible when the list changes. [Verify scoped report discovery](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-scoped-report-discovery).

## Source verification

The [source check](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-source-scan-coverage) now stops packaging checks on incomplete source inputs, linked entries, changed import evidence or matches to excluded content in the declared scan. The [provenance record](PROVENANCE.md#6-import-evidence) identifies the import, review and integrated revisions.

## Commercial notice handover

The owner accepted Gate C for `21c729c5` with [recorded limits](https://github.com/APReddy-AutoBotz/WorkOS/issues/8). Operators can now [check mandatory commercial recipients](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-mandatory-commercial-routing) before an alert occurs. The command reads an approved list and reports missing policies or unresolved recipients by position. It sends no notifications.

## Commercial release verification

Operators can verify the squash-merged application against the reviewed source and the retained ZIP. The [invoice reservation check](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#reconcile-invoice-reservations) flags duplicate, missing and unexpected reservations on a restored database without changing financial history.

## Production role rehearsal

The [packaged identity journey](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#rehearse-production-role-changes) rehearses six active roles and records seven audited switches. It checks dashboard, team approval and project workspace access while release management stays restricted.

## Administration workspace

Administrators can jump from server-reported setup checks to rules, financial periods, permissions and catalogs. The page shows each available tool once. Administrators can compare concurrent rule edits, recover a save from verified values and review the impact of a permission change. Current organization and legal entity profiles now follow the UTC effective date.

## Financial period review

Before locking, reopening or permanently closing a period, review the organization, legal entity, reporting dates, reason, revision and resulting status. Cancel keeps the current edits. A scope change clears the review.

## Correction batch review

Finance can review the selected credit items and signed total before reserving them. Cancellation moves from individual credit rows to the inspected batch, where the operator can verify every affected item and enter a separate reason.

## Contract version comparison

Commercial drafting shows saved and effective terms together with the workspace date. Reviewers can find a loaded contract by either name or number and return from its history by keyboard. [Verify the contract directory](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-the-contract-directory).

## Invoice corrections

Finance can verify the original line and reason before requesting a full reversal, replacing a pending review or issuing a credit. Cancel or press Escape to keep editing. Credit review shows the signed amount and eligibility date returned by the server.

## Original charge adjustments

Finance can check a discount or write-off against its original exported line, edit the reason and confirm the request separately from submitting it for independent review.

## Invoice attestation

Changing an invoice batch or inspecting an export again clears unsent references and reasons. Editing the details requires a fresh attestation. Finance can inspect a provider reservation before sending or retrying it. An interrupted attestation can be checked against its original receipt or the retained batch without submitting another write. Reopening the batch restores notification status checks for the original account and role.

## Billing reconciliation

Portfolio filters and engagement evidence now have separate sections. Wide tables scroll within the report and accept keyboard focus. Long references wrap, and reversed dates show a correction beside the filters.

## Brand build isolation

- The metadata test now builds synthetic brands in a disposable copy. It leaves the checkout’s production bundle and public assets in place.

## Release checkpoint navigation

- Find acceptance decisions, open work and verification procedures at the top of the status document. Historical receipts remain available by topic. The [verification index](docs/00-control/IMPLEMENTATION_STATUS.md#changes-under-review) links the procedures for each task. Documentation checks cover these links and reconcile the reported weights against the programme charter.

## Approval queue

- Reviewers can filter by person, project, week and status on narrow screens. Each entry shows its billability. The detail view no longer assumes a 40-hour week or treats all logged work as client work.

## Weekly work entry

- Employees can save drafts on narrow screens and review the status and weekly hours by work type. Add remarks to individual days. The previous overall notes field did not persist its contents.

## Dashboard staffing

- Staffing gaps now show the UTC reporting date, current count and up to three linked projects in the same authorized portfolio. Users with limited visibility see only evidence available in their scope.

## Portfolio review

- Show portfolio totals, freshness, data quality and scoped weekly coverage separately. Use consistent regional headcounts, readable follow-ups and narrow-screen controls.

## Bounded approval history

- Filter the approval queue on the server. Load at most 100 detailed sheets per request, retain the ordered CSV selection and limit bulk preview to visible submissions.

## Preserve work during label refreshes

- Preserve unsaved work entry, approval searches, regional selections and focus when the current session receives its labels. Keep the reset on identity or scope change.

## Delivery command verification

- Restore browser and operations checks, expose the synthetic buyer reconciliation journey and check script references in the default test suite. Retire three unavailable commands and document the buyer checks they cannot establish.

## Workflow documentation

- Replace the long repository overview with a short setup and navigation page. Group planning, approvals, commercial, invoicing and administration instructions in one workflow guide. Check links and encoding with the release evidence tests.

## Weekly actuals drilldown

- Review the workers and approved week endings behind portfolio weekly actuals. Keep monthly and governed reports separate.

## Weekly utilization export

- Export the reviewed weekly roster with its cutoff and approval evidence. Reject changed reports and verify the CSV checksum before downloading utilization analysis and selected plans.

## Commercial closure checks

- Show dated evidence, unresolved checks and blocking dependencies before permanent closure. Keep the target visible, support keyboard review and discard stale results after access changes.

## Accessible brand accents

- Show contrast and color previews before saving a brand. Reject unreadable overrides and keep primary actions legible with the default and buyer palettes.

## Responsive page headings and report summaries

- Wrap header actions, improve breadcrumb navigation, scale report summaries to their container and increase status label contrast.

## Dated planned utilization

- Replace the fixed quarter, target and staffing claims with the dated planning band and measured group comparisons. Make each roster control visible on small screens and keep exports complete across pages.

## Monthly actual utilization review

- Show the plan date and hours basis beside monthly logs, replace fixed approval language with measured counts and keep the worklog table usable on narrow screens.

## Forecast horizons and capacity

- Forecast Utilization separates checkpoint loads from the reported horizon plan, shows pressure at each UTC date and pages the ledger without limiting either download.

## Scoped report downloads

- Reports Center and Data Exports share permission-aware CSV actions and display the actual file name, record count and UTC generation time. Removed the inactive format selector. The client now verifies the audit CSV checksum before releasing a file.

## Workspace selection recovery

- Workspace selection now reports a failed check, offers recovery and ignores responses belonging to a replaced session, role or scope.

## Data Quality review

- Review exceptions by frequency or type on small and large screens. Inconsistent data now prompts a retry and every server CSV from Data Quality is checked against its returned SHA-256 digest.

## Workspace navigation

- Smaller screens now have a navigation drawer. Desktop users can collapse the sidebar and keep named links. The header fits search, account actions and organization selection on narrow screens. Navigation stays open when terminology loads.

## Dashboard reporting

- Weekly actuals now show how many workers have approved hours in the portfolio and each region. An approved zero counts. Missing weeks stay unmeasured. Failed dashboard requests offer a retry and clear old figures.

## Release verification

- Operators can check the engineering ZIP against its exact GitHub merge and distinguish it from Finance and buyer evidence. See the [runbook](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#release-evidence).

## Permission review

- Permission Settings applies committed values and recovers current permissions after an interrupted save.

- Access Preview shows the effective permission keys for one assigned active role and legal entity.

## [Unreleased]

- Hosted CI distributes approval, buyer import and milestone tests across existing jobs to shorten the full verification run.

- Tested release bundles include verified Alpine package declarations and the shipped Node.js license with its SHA-256.

- Data Quality and its audited CSV flag missing and conflicting adopted billing and cost rates for approved billable T&M work awaiting valuation. Each issue retains the work date, commercial owner and approved source evidence.

- Production responses set content-type and frame protections and a content security policy. Browser state changes require the configured application origin when an Origin header is present.

- Adopted weekly submission policies can now issue scheduled due and overdue notices from an explicitly configured UTC start date. Scheduled evaluations retain a system audit and use the existing inbox and channel policies.

- Approvals can display shared records for budget amendments, purchase-order releases, contract terms and T&M valuation policy reviews. The records link existing sources, show stages and retained history, and follow the current commercial permissions.

- Assignment creation and material-change proposals show when the named reviewer loses decision authority. The original requester can withdraw the proposal and submit under the replacement policy while keeping the earlier decisions in history.

- Approvals administrators can reassign a pending timesheet stage after its named reviewer loses authority. The replacement keeps the original stage deadline, and the earlier approval decisions stay in history.

- Legal entities can opt in to reopening eligible approved timesheets. An independent administrator can return verified internal or unvalued T&M work to a draft while preserving the approval and its audit history.

- Approved-work correction inspection traces retained period valuations and billing evidence through invoice reservation, export, and confirmation. It distinguishes released reservations from retained draft history.

- New fixed-fee completion forecasts retain their work and labor-cost references. Approval administrators can identify a forecast that used the selected approved submission.

- Approval administrators can inspect reporting periods and retained commercial dependencies for current approved timesheets. The view distinguishes exact references from overlapping aggregates.

- Commercial candidate reviews show when the named reviewer loses authority. A scoped manager can recover the cancellation receipt, inspect earlier decisions and submit a fresh review under an effective policy.

- Governance Settings can publish deployment and legal entity retention rules. Review cutoffs reflect the longest configured minimum and active legal holds. Each publication retains its policy and audit history.

- Named independent budget reviewers can resolve an approved proposal after a newer source revision prevents its application. The proposal keeps its approval history and a separate resolution receipt.

- Closure preflight flags budget reviews that need revalidation after their amendment, lifecycle or contract version changes. Unapplied reviews remain closure blockers.

- My Leave checks the displayed status before cancelling a request and refreshes the list after an interrupted response. Configured leave history shows the retained cancellation receipt alongside earlier stage decisions.

- Budget, purchase order release, contract term and T&M valuation policy workspaces can load older commercial proposals and recover a withdrawal receipt from the same review page.

- Commercial requesters can withdraw pending budget amendments, purchase order releases, contract term changes and time-and-materials valuation policy proposals. The workspaces retain the reason and earlier stage history, and closure preflight drops the retired review.

- Invoice correction requesters can replace a pending reversal or charge-adjustment review under the effective policy and inspect its earlier decisions.

- Timesheet requesters can withdraw a pending governed approval from My Timesheet, read the withdrawal receipt and resubmit the preserved work for review under the effective policy.

- Assignment requesters can withdraw a pending creation or material-change proposal before submitting a fresh review. Both workspaces retain the withdrawal receipt.

- Invoice batch approvals identifies a stale review and lets the original requester re-inspect the same draft after withdrawal before submitting a fresh review.

- The Employee Master, Project Master and Allocation Matrix catalogue downloads return server-scoped CSVs after the audit receipt and export history commit.

- Worklog Audit downloads use a server-generated CSV with an audit receipt and show totals for the entries the active role can view.

- Client Master exports use the server directory scope and save the export history and checksum audit before delivering the CSV.

- The Employee Hub keeps the profile visible when assignments or recent timesheets are unavailable. Workers can retry those work lists from the workspace.

- Revising an event-specific notification channel policy retains the event key in the prior audit snapshot as well as the saved snapshot.

- Allocation CSV previews use the same assignment dates as apply when a batch moves work between days. Manual, imported and approved changes preserve the business dates in their history.

- Organization setup preserves effective dates in catalog, calendar and holiday history. Closing a reporting period with its original boundaries now works on API instances east of UTC.

- Leave approvals and cancellations preserve the requested calendar dates in their receipts and audit history. Workers can submit a holiday-aware leave quote to another application instance with a different time zone.

- Leave balance saves return and audit the balance after approved and pending absences have been counted. This also covers the first balance created for a worker who has already requested unpaid leave.

- Concurrent changes to a shared leave type, leave policy or holiday calendar retain the preceding saved version in audit history. Calendar history includes the holiday rows replaced by each save.

- Legacy approval and allocation notices reach Email and Teams after the source transaction commits. Operators can inspect a refused delivery’s next scheduled retry. An uncertain delivery stays on hold for reconciliation.
- Submitted paid-leave amendments use the entitlement for the requested year and leave type.
- The source scan checks shared modules for prohibited branding, and the production build checks compiled frontend assets.
- Production builds serialize resolved public settings in a stable order so host environment ordering cannot change asset hashes.
- Utilization reports and CSV exports withhold whole-worker planned totals when project visibility is incomplete. The planning workspace uses the report date for client deployment hours.

- Updated React Router DOM and React Router to 7.18.7 for the upstream security fixes.

- Named-stage approvers can delegate work, assignment creation, assignment changes and leave within a selected UTC window. Decisions retain their actual actor. Work-stage reminders and overdue notices include eligible delegates. [PR #413](https://github.com/APReddy-AutoBotz/WorkOS/pull/413)
- Concurrent first-time edits to a role permission retain the committed predecessor. Confirming an existing individual grant preserves its original grantor and records the confirming administrator. [PR #414](https://github.com/APReddy-AutoBotz/WorkOS/pull/414) and [PR #415](https://github.com/APReddy-AutoBotz/WorkOS/pull/415)

- Buyers can route leave requests through ordered named approvers before balances and availability change.

- Buyers can require named-stage approval before a worker assignment is created.

- Finance can approve discounts and write-offs against a named original charge, export the resulting credits and record their downstream application. Each approval consumes the remaining balance on that charge.

- Allow prose-only progress PRs to complete CI with whitespace validation and a secret scan of all fetched Git history.

- Added governed month-end managed-service margin alerts, buyer recipient configuration, delivery history and inbox acknowledgement.

- Corrected forecast pressure and project allocation indicators for out-of-term projects and missing capacity.

- Anchored forecast charts, roll-off dates and exports to the report source date.

- Added a scoped missing-worker drilldown and corrected weekly submission coverage under status filters.

- Corrected actual utilization displays and CSVs when approval or capacity evidence is missing.

- Pinned the tested Node and PostgreSQL image indexes for reproducible container inputs.

- Managed-service engagements can adopt an effective-dated standing margin threshold through the commercial amendment workflow.

- CI retains the tested container with its source revision, image ID, checksums and runtime inventories for buyer verification.

- Finance can compare retained managed-service margins across engagements for a selected month and distinguish missing evidence from margins below an entered threshold.

### Added

- WOS-00 programme charter, authoritative requirements and architecture baseline.
- Repository governance and AI-agent operating controls.
- Product, architecture, specification, quality and delivery documentation pack.
- Source-provenance and commercial-repository separation rules.

### Not yet included

- Application source.
- Runtime branding/configuration implementation.
- Database migrations.
- Production deployment artifacts.

## [0.1.0] — Planned

The `v0.1.0` milestone will represent the accepted governing blueprint and controlled commercial repository baseline. It will not represent a runnable product.

## Unreleased — WOS-00F corrective hold

### Fixed

- Corrected invoice-batch approval finality and the protected replacement and post-export correction paths.
- Corrected rejection/correction notification ownership so mandatory source owners are resolved by the server.

### Security

- Reopen, recipient redirection and stale relationship inputs now fail closed in the governing contracts. The merged WOS-00 baseline remains under corrective hold and WOS-01A remains blocked until this correction is independently reviewed and merged.

## Changelog rules

- Use `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed` and `Security` headings as applicable.
- Reference governing requirement IDs and PRs in release notes.
- Include migration and rollback implications.
- Do not claim a capability is released until its acceptance evidence is merged.
