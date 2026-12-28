# Reporting and Analytics Specification

Data Quality flags a missing manager without deciding who should report to whom. Reviewers confirm the intended hierarchy before assigning a manager. A missing Teams link concerns delivery and does not establish a sign-in failure. A possible demo record requires verification before handover. Keep these findings in the counts and show the same suggested actions in the report and CSV.

Data Quality opens with 25 rows per page. Reviewers can choose 50, 100 or 200 rows. Changing the size keeps the first previously visible row on screen. First, previous, next and last navigate the filtered matches. A new filter or refresh returns to the first page. The range describes visible rows within the current matches. Headline counts and confidence stay scoped to the full report.

The interface uses only the current validated batch of up to 200 rows. It checks workspace identity before changing the view. Moving beyond that batch requires a new authorized report read. The server applies issue filters before pagination and independently authorizes and audits CSV exports of all current matches.

When organization labels arrive late in an unchanged session, Data Quality keeps its issue filter, focus and verified results. The label update alone must not trigger another report request. Existing access and scope invalidation still apply.

The overview reports the arithmetic mean of the measured worker percentages and discloses both measured and total eligible worker counts. Measurement requires a qualifying approved week and positive expected weekly hours. With no measured workers the average and current exception count are unavailable.

**Operations dashboard.** Weekly actual uses the compatibility report for the active scope. It averages the worker percentages for approved billable hours divided by configured weekly hours, with the UTC cutoff shown alongside coverage. Count a worker once across the portfolio and once in each distinct primary or mapped region. An unavailable plan does not erase measurable hours. The governed selected-period report uses its own effective capacity and inclusion rules. A missing report, a denied read and zero measured workers have distinct presentations.

Weekly actuals in the planning and utilization report APIs use the most recent currently approved timesheet with a week ending on or before the source date. Forecast allocation uses the horizon end independently. This cutoff compares work dates. Historical approval status at the time of the report is outside this calculation.

Employee self-service uses the latest currently approved week ending on or before the server's UTC date. For the seven dates through that week end, it uses the same approved category inclusion and effective eligible available capacity as the governed selected-period report. The summary shows the range and known hour totals. An absent approved week, incomplete evidence, zero eligible capacity and a measured zero are distinct outcomes.

Overview, Work & Utilization and the answer to “My utilization” use the same employee-bound result. When the approved week has incomplete records, show known totals and explain verified gaps in plain language. Include both missing categories and incomplete capacity coverage when both apply. Direct the employee to ask an administrator to review the dates. Suppress period details and guidance when the read fails or the employee or scope changes.

Show the server's approved total, hours included in utilization and hours excluded by category together. When approval evidence or classification is unresolved, label the included subtotal as confirmed and show hours needing verification separately. Leave the percentage unavailable. Omit the breakdown when the server supplies no reconciled totals. Show eligible capacity independently when known. A measured percentage uses included hours divided by eligible capacity. Billability is a separate decision.

In personal Teams chat, the verified employee can ask for their utilization or an explanation of the same approved week. Use the employee self-service result and gap guidance above. Return only the dates, verified totals, percentage or availability and plain-language explanation with the application link. Exclude project and client details, raw diagnostics and entry text. A request for someone else or a different period must never silently return this week.

The personal utilization change question uses the two consecutive Friday endings on or before today's UTC date. Both weeks must have approved, reconciled totals, verified inclusion rules and positive eligible capacity. Compare the original ratios before rounding the change to two decimal percentage points, half up. Report the direction of smaller nonzero changes. Never substitute a different week or infer a personal cause.

The compatibility forecast counts projects below 100% allocated using eligible workers and projects in term at the horizon end. Peak pressure requires positive workforce capacity.

Each worker’s active project count uses distinct project IDs on the reporting date or forecast horizon. Split assignments to one project contribute their individual loads and appear separately in planning detail.

Resource planning returns assignment details only for visible projects. If any applicable assignment falls outside the reviewer's project scope, whole-worker load, project count and roll-off are unavailable. The worker contributes no staffing band or command-center overload alert.

Compatibility utilization reports withhold worker planned load, project count and band when dated assignments require project visibility outside the reviewer’s scope. Forecast coverage includes the source date through horizon end. Portfolio planned averages require complete coverage. When group membership is incomplete, withhold breakdown charts that cannot distinguish a visible subset from a complete measurement. Visible rows, counts and exports remain scoped to measured workers. A missing plan cannot establish a zero group average or rule out overload. Independently scoped approved actuals remain measurable.

Forecast checkpoints and roll-offs use the UTC source date returned by the report. The chart labels individual checkpoint dates and the audited CSV includes the source and horizon end dates.

The compatibility utilization report distinguishes approved zero billable hours from unapproved work or unavailable weekly capacity. Its global CSV uses the same inclusion rule. Weekly plan gaps require matching worker coverage. The missing-worker list uses the scoped eligible roster and all timesheets in the selected period. Weekly submission coverage counts each eligible worker once, independently of the review filter.

**Governing requirements:** WOS-CORE-003, WOS-CORE-005, WOS-CORE-008; WOS-RPT-001 through WOS-RPT-007; WOS-INT-001 through WOS-INT-006; WOS-GOV-001 through WOS-GOV-005.

## Outcome

Scoped operational and commercial read models explain workforce, utilization, delivery, billable value, optional non-statutory operational earned-management revenue, margin, invoice readiness, data quality and leakage with control totals and auditable exports.

### Dashboard staffing gaps

The dashboard's `staffing` field measures active projects in term on the UTC source date with no visible active assignment covering that day. Both date bounds are inclusive. Proposed, completed and on-hold projects are excluded. This is a presence check. It does not measure unmet hours or capacity. A restricted scope can omit assignments that another role can see.

The count and first three projects ordered by name and ID come from one database statement. The portfolio follows the current legal entity and authorized project and assignment scopes. Selecting a workforce region does not reassign responsibility for unstaffed projects. Dashboard and project visibility, allocation viewing and the allocation directory read permission are required in addition to dashboard report access. A missing grant produces an unavailable view.

The pre-existing `projectStaffingRisks` field remains an undated compatibility count of active or proposed projects with no active assignment record. The dashboard uses only the dated result.

On the connected dashboard, planned load, worker eligibility and regional assignment counts use the UTC staffing date. If the staffing section is unavailable, use the weekly actuals source date, then the UTC date of the report generation timestamp. Missing sections remain unavailable. The global project link counts open records. Regional links count projects with eligible active assignments on the planning date. Those populations can legitimately differ.

## Report groups

- Operational dashboard: active workforce, capacity, staffing risk, pending work/approvals and data confidence.
- Planned, actual and forecast utilization with explicit denominators/inclusion/as-of date.
- Budget versus actual, billable value, operational earned-management revenue only where an authorized effective-dated policy is active, cost, gross margin, PO consumption, fixed-fee/retainer consumption and EAC.
- Billing-eligibility, approved-unbilled, unique current invoice-line occupancy and invoice-ready reconciliation for T&M, milestone, fixed-fee, retainer, managed-service and approved-adjustment sources.
- Data-quality and integration-health reports.

## Revenue-leakage controls

Deterministic signals include missing/late timesheets, unapproved work, source evidence that has not produced a required billing-eligibility event, eligible events missing an approved-unbilled item, approved-unbilled items not batched within policy, date-policy exceptions, missing/conflicting rates, PO risk, fixed-fee overrun, retainer expiry/overconsumption, low margin, duplicate/anomalous billing eligibility and any duplicate or inconsistent current invoice-line occupancy.

Each signal has entity, severity, reason, owner, suggested action, as-of date and source evidence. Signals do not autonomously create eligibility events, register items, invoice-ready lines, occupancy records or finance/approval state.

The Data Quality report and its audited CSV surface work-date exceptions for positive submitted or approved project entries within the viewer's worker and project scope. A retained submission uses its recorded assignment snapshots and pinned commercial terms. Historical work without a submission pin uses available dated assignment records and the terms effective for the work date. An incomplete pin remains an evidence exception. The output identifies the work entry and date, assigned owner and suggested action. Rates and contract values remain in their separately authorized views.

The Data Quality rate signals use current approved billable T&M work with retained work and contract evidence awaiting valuation. The adopted hourly rate resolver checks the work date in the engagement currency. A tie at the highest priority or the absence of a matching adoption is reported for each authorized billing or cost kind. Data Quality and the audited export include severity, work date, work reference, decision, binding, engagement, owner and action. The viewer needs the existing worker and project scope and current commercial authority for the rate kind. Rate values and candidate IDs remain in the governed rate workspace.

Data Quality identifies current submitted timesheets that still need approval. It requires the worker and the whole timesheet's current and retained projects to be visible in the active legal entity. Project managers must have a visible project on the sheet. The Dashboard pending count and audited CSV use the same population. The report follows the current retained submission and pending stage, includes eligible current owners and shows when the stage needs an approval administrator. Named owners and stage references require existing approval and worker access. Historical submissions retain the sheet reference and direct the viewer to confirm routing in the Approval Desk.

Data Quality identifies missing timesheet submissions for unambiguous open Weekly periods in the selected legal entity after the configured UTC deadline and grace have elapsed. The signal uses the same worker and submission evidence as the Dashboard’s weekly review. Draft-only work remains missing. A submitted or approved sheet, retained submission, or pending legacy approval provides submission evidence. The report and audited CSV identify the same worker, period, capture policy, deadline, and grace end. Worker-level access and timesheet permission are required. Project-only viewers retain their scoped project reports.

The Data Quality issue-type filter applies to authorized exceptions before pagination. The headline counts, issue mix and confidence score cover the full active scope. The page checks issue counts, category totals, expected page length, matching rows and required references before presentation. Failure offers retry without a score or export. With zero employees the page shows an unavailable score. The existing server score falls from 100% to zero at four exceptions per employee on average. It has no release authority.

Export CSV returns all current authorized rows of the selected type. A filtered file identifies the selection in `filterIssueType`. All issue types keeps the unfiltered file format. The API returns the SHA-256 digest recorded with the filter and UTC generation time after the audit transaction commits. The browser checks the digest and current workspace before releasing bytes. The audit records generation even if subsequent delivery fails.

## Read models and reconciliation

Billing portfolio dates include both endpoints and filter by the recorded eligibility date. Work can become eligible after its service week. Show the server eligibility date alongside each visible time and materials or milestone register item. A successful empty search should explain the period and source filters without implying that no work was approved. Keep reporting scope, control totals and export authority unchanged.

Reports Center and Data Exports share one CSV catalog. The displayed choices reflect both export and source permissions for the current role. The API rechecks access and scopes the rows. The panel runs one download at a time and displays verified server receipt details. Starting an organization switch invalidates delivery from the previous selection, including during scope validation. A server request can already have committed at that point. The user can check the original history before retrying.

The selected-scope Audit Trail exports the entries currently selected in its loaded history. The server requires both audit viewing and report export permissions. It resolves the selected audit row IDs in the active legal entity's latest 500 records, uses the audit reader's redaction rules, and records the exact selection, UTC generation time and file digest before returning the CSV. If any requested entry is unavailable, the command rejects the full selection. The client verifies the returned audit CSV against its SHA-256 checksum before download. Organization-wide and deployment-wide audit views have read-only controls.

Utilization Analysis in Reports Center and Import / Export uses the server's selected-date utilization roster. The file identifies the source date, latest approved week and compatibility hours denominator. An unknown actual percentage is blank and a measured zero is explicit. The server saves the export history and audit with the report version, date, row count and file checksum before returning the CSV.

In the Current overview, **Export weekly CSV** uses the same Utilization Analysis format for all eligible workers in the reviewed scope. The list filters are local. The server rechecks permissions and verifies the dated weekly report token against the actor, role, scope, thresholds, denominator and ordered worker evidence. A mismatch returns no file and writes no success receipt. The audit identifies the weekly basis and report token. The client verifies the date, row count and checksum before starting the download.

Planned Utilization displays the source date and thresholds from the report used for the export token. The average uses the eligible, visible roster and requires complete project visibility. The overload share divides plans above the high threshold by measured plans and also requires complete coverage. With partial coverage the visible group summaries and counts remain available. Both comparisons identify the visible subset, and the overload panel limits any conclusion to measured plans. If visibility excludes every plan, the report explains that it cannot assess load or overload. Group bars share a scale with a 100% marker and use whole percentages. An eligible plan contributes once to each distinct primary or mapped group. Groups without any eligible plans contribute no average.

Search, department, regional owner and load filters select detail rows. Paging displays up to 20 at a time. An ordinary refresh retains filters. Changing organization scope clears them. Both export actions include all matching pages.

The detailed Planned Utilization report exports the ordered worker selection from the filtered view. The server compares the displayed report token with a fresh scoped read, verifies every selected worker and commits the export history and checksum receipt before returning the CSV. A changed report or unavailable selection requires a refresh. If the current download receives HTTP 409, 401 or 403, remove the previous roster, measurements and filters. Offer a fresh scoped read. Do not retry the download automatically. A late response must leave a newer report alone.

The monthly view states the configured hours per approved log and the UTC date of the plan. The plan is a dated comparison, including when the selected log month is earlier. Weekly gaps require matching coverage and use percentage points. The submission rate counts submitted and approved logs among selected logs. Approval health counts approved logs among selected non-draft logs, including rejected logs in that denominator. A missing denominator has no rate. The missing-worker list remains independent of the status filter.

The log table displays 20 rows per page. Neither export is limited to that page. Changing period, status or name search returns to the first page. A scope change clears the prior selection.

The compatibility Actual Utilization Global Report uses the selected month and review status across all returned workers. Its Audit Trail also applies the worker search and includes the scoped work entry details. The server compares the requested report fingerprint against a fresh worklog and directory read. It preserves the original timestamp, exact entry-hours evidence and approved-only utilization calculation, and returns the CSV only after committing the history and checksum receipt.

Compatibility Forecast Utilization presents dated monthly checkpoints and the horizon load separately. The reported plan takes precedence, including zero. Only a successful omission falls back to the last checkpoint. Overload takes priority when the peak exceeds the high threshold. Otherwise zero horizon load indicates future bench, then the average of future checkpoints determines low demand against the low threshold. Bench watch shows up to five zero-load plans ordered by current plan, including any with an earlier overload. Roll-offs list the first five active allocations ending in the selected period independently of utilization eligibility.

Each eligible worker contributes 100 capacity points per checkpoint. Demand includes active allocations on in-term active and proposed projects. The 90% pressure flag prompts review only. Zero capacity has no percentage. Incomplete worker plan visibility suppresses the portfolio series. The visible checkpoint list supplies the chart values at narrow widths.

Both compatibility Forecast Utilization download controls export the same filtered ledger across all 20-row pages. The server regenerates the scoped worker rows at the selected UTC source date and monthly checkpoints. It applies the horizon, department and worker search to the current data. The displayed rows and CSV use the same source date for the current planned value. Workers with incomplete project visibility across the horizon contribute no export row. The server verifies the inspected fingerprint and commits the filter, checkpoint dates, worker selection and checksum with the export history before releasing the CSV.

Timesheet Approval Ops Export uses the current approval desk's ordered timesheet selection, week, status, consultant search and project or client search. The server rechecks the selected sheets within the active reviewer's approval scope and verifies the inspected CSV fingerprint. The export preserves the existing entry columns and spreadsheet-safe text. It records the UTC generation date, filters, selected sheets, row count and file checksum in the same transaction as export history. A changed or unavailable selection requires the reviewer to reload the desk.

Employee Master, Project Registry and Allocation Control retain their filtered selection, row order and CSV columns. Each server command requires report-export access and the underlying read permissions, rechecks its ordered worker, project or allocation selection, and verifies the displayed CSV fingerprint. Project staffing and planned worker metrics use the declared UTC date. Export history and the checksum receipt are committed together before the CSV is returned.

Worklog Audit Export in Reports Center and Import / Export requires report export, timesheet and employee viewing permissions. Personal work uses the linked worker and selected legal entity. Management reports apply both worker and project visibility before aggregating. A partial timesheet displays visible-entry totals and marks its coverage. Full-sheet decision details and retained submission references appear on complete sheets. The server commits the UTC source date and file checksum with export history before returning the file.

Employee Master, Project Master and Allocation Matrix in Reports Center and Import / Export use the same row scope as the employee, project and allocation directories. The Employee Master export requires employee viewing, project viewing and timesheet access. Project Master requires project viewing. Allocation Matrix requires project viewing and timesheet access. All three also require report export permission. Employee Master leaves planned utilization and project count blank when an applicable assignment or project is outside scope. It leaves actual utilization blank when the latest approved work crosses the viewer's project scope. The exports preserve operational columns and commit a dated SHA-256 receipt and history before delivery.

Client Master Export in Reports Center and Import / Export uses the current client directory for the active role and legal entity. The server requires both client viewing and report export permissions. It keeps the operational client columns and records the UTC source date, scope, count and file checksum in the export receipt before returning the CSV.

Full Traceability Audit in Reports Center and Import / Export uses the same server permissions and receipt. It exports the latest 500 records with audit provenance columns and commits the import/export history row in the same transaction.

Reports query authoritative records and versioned commercial evidence. Operational earned-management metrics identify the active policy/version and never claim statutory recognition or billing authority.

If a current reconciliation read or export returns HTTP 401, 403 or 404, clear the portfolio, engagement result, charge balances, engagement selection and both export reasons. Tell the user how to refresh access. Late replies from an earlier scope must leave the new view intact. A transport failure during export still requires checking audit history before another request.

Commercial reconciliation follows only this lineage:

```text
versioned source evidence
→ billing-eligibility-event version
→ approved-unbilled-item version
→ database-unique current line occupancy
→ invoice-ready line
→ active/final batch
→ accepted finance export/confirmation
```

Reports publish separate control totals and exception counts at every boundary. A raw source or calculation snapshot appearing in an invoice-ready total without an event and register item is a blocking data-quality/control failure. So is any approved-unbilled-item version with more than one current occupying line/membership, whether duplicated inside one batch or across batches.

The browser requests `amountEncoding: "signed-decimal-v1"` for audited engagement and portfolio CSVs. The server records this option on the receipt and audit event. In the `amount` and `base_amount` columns only, a negative decimal string with an ASCII minus, integer digits and optional fractional digits retains its sign and precision without the text prefix. Other fields and nonnumeric values keep the shared CSV escaping rules. Omission preserves the previous encoding and response shape. Unknown options fail validation. This presentation option leaves report tokens, approval decisions, immutable invoice files and historical audit evidence unchanged.

The approved-unbilled register report contains only approved-unbilled-item versions and includes source type/version, event version, organization/legal entity, approval or contractual-due evidence, eligible date, currency, amount, reversal/supersession state, current-occupancy identity and active/final batch state. It does not treat raw T&M snapshots, milestones, schedules, retainer/managed-service events or adjustments as alternative register rows.

The current-occupancy report is derived from the database-enforced occupancy control keyed by approved-unbilled-item ID/version. It identifies the current line and batch, acquisition operation/idempotency identity, occupying class and any valid cancellation release. Historical line/membership records remain separately visible to authorized audit users and are never mistaken for a second current line.

WorkOS v1 does not split one approved-unbilled-item version across multiple invoice-ready lines. Reports reject or flag any partial/presentation split that reuses the item version. Separately billable portions must be represented by distinct authorized/versioned eligibility events and approved-unbilled items and must reconcile to the original source/control totals.

Materialized views/jobs may improve performance but retain refresh time/version and cannot become an untraceable alternative source of truth.

On narrow screens, show engagement balances by state with the native currency, counts, gross charges, signed credits and net amount together. Show each control with its expected and observed counts, amount and exceptions. Each section offers a keyboard-accessible wide table. Both views use the same scoped results and preserve the server's precision.

The All billing sources portfolio runs T&M, accepted milestone, fixed-fee installment, retainer period, managed-service unit and managed-service period reconciliation in one scoped database snapshot. The viewer needs the existing report access for all six sources. Control totals and register states carry their billing source and currency, and the aging list pages the combined eligible records by date and register ID. The audited CSV uses the inspected report token, including the component report evidence. A control exception or lost permission prevents export.

Each aging warning shows the native amount with its original sign, eligibility date and age in UTC calendar days. Charges are positive. Full reversals and charge adjustments are negative. A valid credit remains visible alongside charges. A shared owner appears once above the warnings. When owners differ, each row names its owner. The viewer can expand a warning to read the reason and next action and check the exact engagement, register item and eligibility event with their retained references. A malformed warning invalidates the report for display and export.

Viewers with Settings management permission can compare the combined control totals and register states in the organization base currency. They select one rate date, decimal precision and rounding method. The report uses the organization profile effective on the selected date and the current directed rate revision for that exact date in the active legal entity. It uses a factor of one when the native and base currencies match. The comparison preserves the native rows and applies decimal rounding to each displayed total. Missing profile or rate coverage withholds all base amounts and blocks export of the comparison. The export audit retains the profile, selected inputs and rate revisions, and any revision change requires a fresh inspection.

Portfolio readers may request `summary=true` on the existing GET. Derive gross charges, signed credits, counts and net from visible register items in the same snapshot, once per item. Keep native currencies separate and use the report's source grouping, including separate rows for each source in All billing sources. The two-source combined selection retains its joint currency totals. A credit can be eligible in a different period from its charge. Never add control boundaries together. The summary changes neither report tokens nor audited CSV content.

Show confirmed item counts from the confirmation control independently of reservation. Suppress the summary and expand evidence when reconciliation has exceptions. Preserve compact and wide controls, register states, rate evidence, scope checks and the independent export permission. Show a single eligibility date once or both endpoints for a range. Label the snapshot time in UTC and retain its original value. Describe the minimum audit reason on both export fields.

## Scope and exports

Server-side permission and organization/entity scope apply before aggregation and drilldown. Report export uses the same scoped query, records filters/as-of/version, output hash/reference and audit event. Cost/margin columns require separate permissions.

Initial finance delivery originates only from an `Approved` invoice-ready batch and preserves approved-unbilled-item, database current-occupancy, billing-eligibility-event lineage and control totals. `Exported` and `Billed/Confirmed` support only authorized idempotent retrieval/redownload of the already accepted immutable artifact or downstream-status confirmation; they cannot initiate another delivery, create a second accepted export operation or transition again.

## Integration contracts

Versioned worklog-import and finance-export adapters use idempotency, mapping evidence and failure isolation. Health shows provider mode/readiness, mapping gaps, lineage/control-total failures, duplicate-occupancy conflicts and delivery failures without secrets. The Finance export setting distinguishes a configured HTTPS adapter from CSV-only deployment. The mode comes from the validated deployment configuration. For the current HTTPS destination, the Finance export card shows the latest recorded attempt outcome and time in the selected organization and legal entity. A refused standard or correction acquisition of an already occupied register item records one Integration Health conflict for the authorized request in the selected legal entity. Replaying the same request adds no conflict. The event contains the operation and correlation references for investigation, while the protected invoice workspace holds the line and financial evidence. When an authorized reconciliation report detects a lineage or control exception, Integration Health records one observation per selected report and UTC day in that legal entity. The event identifies the report kind, source type, operation and correlation. Financial values and report selectors stay in the scoped reporting workspace.

The versioned worklog importer and its compatibility route require worker and project references to map to one record in the active legal entity. A duplicate match refuses that row and protects affected worker-week replacements from partial work. Integration Health counts server-recorded worker and project mapping errors for the latest applied versioned batch. The counts exclude client preflight errors and expose no CSV values, filename, row details or candidate records.

Teams Mapping counts failed entries among the latest 25 integration events in the active organization and legal entity and labels the displayed sample size. Integration Health and the scoped event history order events by recorded time and then event ID. The existing API aggregate continues to count all retained failures in that scope.

## Acceptance cases

Positive cases include:

- Role-scoped dashboard and drilldown.
- Utilization denominator explanation.
- Source-type-specific billing-eligibility reporting.
- One approved-unbilled-item version mapping to exactly one current occupancy and line/membership.
- Same-key idempotent line retry reporting the existing result without a new line.
- Source → event → register → occupancy → batch line/batch/export control-total reconciliation.
- Valid pre-export cancellation release and controlled re-batching through a new line/membership version while history remains visible.
- Audited CSV/API initial delivery from `Approved` batch lines.
- Authorized idempotent final-state artifact retrieval/status confirmation without new delivery.
- Reversal/supersession reporting without rewriting prior totals.

Negative cases include:

- Employee cannot infer another worker/client/cost/margin via totals, filters, exports or error messages.
- A raw source/snapshot cannot appear directly in approved-unbilled or invoice-ready totals.
- Duplicate eligibility event/register item is flagged. An authorized issuance attempt against an already registered billing source leaves a scoped billing eligibility conflict. Exact replays continue to retrieve their existing receipts. The operational evidence contains only the source type and operation and correlation references.
- The same approved-unbilled-item version appearing twice in one batch is a blocking control failure.
- The same item version appearing in two occupying batches is a blocking control failure.
- Concurrent/different-key duplicate occupancy is rejected and reportable while same-key retry remains idempotent.
- A partial/presentation split that reuses the same item version is rejected.
- A reversed/superseded register item is excluded from current eligible totals while history remains visible to authorized roles.
- Final occupying evidence cannot be released or reused.
- Stale read-model totals fail reconciliation.
- If the server rejects a reconciliation export because its records changed, clear the portfolio and engagement results together, including export reasons. Keep the selection and dates, announce the change and return keyboard focus to the relevant load button. Require fresh totals and a new reason before an explicit export. An uncertain outcome or a previously recorded request still requires an audit check.
- Failed adapter delivery does not claim export confirmation.
- `Exported` or `Billed/Confirmed` cannot trigger a second finance delivery.

## Migration and rollback

Imported legacy reports remain compatibility views until control totals and role journeys match. Compatibility reports must not expose a direct raw-source-to-batch interpretation, duplicate current line occupancy or split one approved-unbilled item across lines. Report changes are versioned; rollback restores the prior read model without rewriting authoritative snapshots, eligibility events, register items, line/membership history, current occupancy or finalized batch evidence.

For WOS-RPT-001 and WOS-RES-004, the planning workspace shows server-calculated client hours at the resource report date. The planning browser journey checks the date and unavailable state.

For WOS-RPT-007 and WOS-IAM-005, buyers can explicitly grant executive readers access to fixed-fee, retainer, managed-service unit and managed-service period reconciliation by engagement and portfolio. Each model has its own opt-in read permission. The reports use the existing scoped invoice view prerequisites and expose signed totals for charges and credits. Report export requires the separate export permission. Finance users with existing charge issuance authority retain report access. Migration 232 registers the retainer and managed-service grants without assigning them to existing users or roles.
