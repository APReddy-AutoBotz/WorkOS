# Working in WorkOS

Choose a task below. Your active role, permissions and selected legal entity determine which records and actions are available. Your organization may use different labels for people, projects or worklogs.

Save your work before changing the organization or legal entity. If the initial selection fails, choose **Try again** to refresh your choices. If the switch in the header fails, **Reload workspace** checks your access again and can discard unsaved changes. Confirm the selected workspace and check the original history before repeating an approval, import or download.

| Task | Start here |
| --- | --- |
| Enter hours or review submissions | [Record work](#record-work-and-follow-up) · [Review a submission](#review-a-submission) · [Delegation](#delegate-decisions-and-track-deadlines) |
| Assign people or investigate utilization | [Capacity](#find-people-and-plan-capacity) · [Utilization](#compare-planned-and-approved-utilization) · [Data quality](#check-workforce-data) |
| Update a client or import assignments | [Client records](#manage-client-records-and-project-status) · [Imports](#import-assignments-and-timesheets) |
| Review terms and billing | [Commercial review](#commercial-review-and-invoicing) · [Purchase orders](#review-purchase-orders) · [Retainers](#track-retainer-capacity) · [Milestones](#review-milestone-charges) · [Time and materials](#trace-time-and-materials-from-work-to-billing) |
| Review fixed fees or managed services | [Fixed-fee engagements](#fixed-fee-engagements) · [Managed services](#managed-services) |
| Administer access and integrations | [Administration](#administration-and-service-operations) · [Delivery and API health](#monitor-deliveries-and-api-health) · [Recovery procedures](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md) |

**Reading the figures.** The dashboard separates active people from the workers eligible for utilization reporting. Weekly actuals use the latest eligible approved timesheet per person. Check the measured count and week-ending cutoff before comparing regions. The staffing list shows projects without a visible active assignment on the report date. It does not measure hours of unmet demand.

**Making decisions.** An approval records a decision about specific evidence. Operational earned value is a management measure. Billing eligibility, registration, invoice-ready export and billing confirmation each have their own controls. Statutory accounting stays with the buyer's financial systems.

[Product scope](V1_SCOPE_AND_RELEASE_PLAN.md) · [Requirements](../00-control/PRODUCT_REQUIREMENTS.md) · [Verification and acceptance](../00-control/IMPLEMENTATION_STATUS.md#launch-acceptance-checkpoint) · [Repository home](../../README.md)

## People, planning and approved work

[Find people and plan capacity](#find-people-and-plan-capacity) · [Record work and follow up](#record-work-and-follow-up) · [Review a submission](#review-a-submission) · [Delegate decisions and track deadlines](#delegate-decisions-and-track-deadlines) · [Compare planned and approved utilization](#compare-planned-and-approved-utilization) · [Check workforce data](#check-workforce-data) · [Manage client records and project status](#manage-client-records-and-project-status) · [Import assignments and timesheets](#import-assignments-and-timesheets)

### Find people and plan capacity

The workforce directory shows workers and reporting relationships within the signed-in role and legal entity. Search by the current buyer-defined worker type or select a worker to open their capacity or capability view. Workers without a current classification appear as unclassified. Entity administrators can retire locally owned catalog entries after dependency checks. Organization-wide entries remain available for shared use. With workforce management access, open a worker, load types for the effective date and record the assignment with a reason. Future assignments take effect on their UTC date. Earlier entries and the original profile are retained.

**Annual availability** uses each worker’s effective daily schedule for the calendar year of the report. A holiday that falls during approved leave reduces hours once. Leave across New Year contributes only its applicable days to each year. If a worker’s schedule or absence history cannot establish their annual hours, the report displays **Unavailable** and withholds the portfolio percentage.

In the planning workspace, select **Roll-offs in 45 days** to see workers whose next assignment ending falls between the report date and day 45, inclusive. Results show the nearest endings first. Use **Show more resources** to continue through the list.

The planning workspace uses its report date for client planned hours. On the dashboard, **Client Deployment** shows planned hours for the selected date, director and visible projects. Percentage assignments use eligible workers’ available hours after leave. Fixed-hour assignments distribute their total across the full assignment. The report shows each client’s billable planned hours and the share of hours assigned to the three largest clients.

The Planning Workspace lists only projects visible to the reviewer. When a worker’s full assignment load cannot be shown, the workspace retains available capacity information and marks their load and project count as unavailable. Bench and overload signals cover workers with complete assignment visibility.

The active project count in workforce and utilization reports counts each project once per worker. Two assignments to the same project contribute both loads and appear as two rows in the planning detail.

Allocation Control supports buyer-selected warning and blocking thresholds for overlapping active assignments. Thresholds use the declared assignment percentages and become effective on the adopted date. [Assignment overlap policy](../tasks/WOS-04-ASSIGNMENT-OVERLAP-POLICY.md)

When a buyer requires assignment creation approval, a future assignment enters the worker’s planned hours after the final approver accepts it. For example, a one-day 20% assignment adds 1.6 planned hours on a day with eight available hours.

Buyers can require approval for changes to selected assignment fields. A pending proposal keeps the current allocation in effect. Final approval rechecks the assignment version and overlap rules before applying the change. [Material assignment approvals](../tasks/WOS-05-MATERIAL-ASSIGNMENT-APPROVALS.md)

Planners can review assigned percentages at one-, two- and three-month checkpoints, inspect the underlying assignments and retain a dated forecast export. Capacity hours appear separately. [Forecast scope](../tasks/WOS-04-NATIVE-PERCENTAGE-FORECAST.md)

### Record work and follow up

Use [Ask about my week and Quick entry](../tasks/WOS-07-MY-WEEK.md) to check your latest approved utilization, see outstanding corrections or preview several work entries together. Review the added rows before saving.

If private Teams chat is enabled, ask about pending work or send a log command to open a private review. See [Teams commands and optional daily checks](../tasks/WOS-07-PERSONAL-TEAMS.md).

In the employee workspace, load a period to continue a saved draft or correct a rejected timesheet. Each action opens that worker’s saved week in work capture.

**Total hours** includes the entire week, even on days hidden from the current view. Each row shows its own weekly hours. The daily totals below the grid cover the visible rows. On smaller screens the weekly breakdown stacks and each row’s total appears below its fields.

Changing the day or switching between daily and weekly entry keeps your edits. If you choose **Previous week**, **Next week** or **Reload work** with changes pending, choose **Keep editing** or press Escape to stay. Discarding drops local edits across the whole week. It never saves or submits work. After an unconfirmed save, reload and check the stored week before trying again.

If you follow a link, use Back or Forward, or open a different saved week, **Leave this week?** shows the dates of the work you would lose. Choose **Keep editing** to stay. **Discard edits and leave** clears local changes for all seven days. You can reopen the saved version from your workspace. Wait for an active save to finish before leaving.

A label update preserves your unsaved client and hours in the current editor. Save before closing the tab or switching organizations.

Buyers can adopt effective-dated work categories for project, descriptive client and non-client work. Capture and CSV imports retain the selected catalog version with the submitted entry. [Work category specification](../tasks/WOS-04-WORK-CATEGORY-CONTEXT.md)

Authorized operators can evaluate weekly submission deadlines and issue in-app notices to the affected worker and configured overdue contact. A submitted timesheet suppresses the missing-submission notice. [Weekly deadline notices](../tasks/WOS-04-DEADLINE-INAPP-NOTICES.md)

On the dashboard, select a date to see workers missing a submission for the corresponding Weekly reporting period. The report observes worker and director scope. Authorized operators can inspect reminder eligibility and the retained evaluation history for a listed worker.

Full-day leave requests use the worker’s effective schedule and calendar once adopted. Each request retains the dates counted, so approvals, leave balances and utilization can use the same evidence. [Calendar leave intake](../tasks/WOS-04-CALENDAR-LEAVE-INTAKE.md)

### Review a submission

Work approvals can route a submitted timesheet through configured reviewers. Each stage checks the reviewer’s current role and worker relationship before issuing its inbox notice. Only final approval changes the work to Approved. [Staged work approvals](../tasks/WOS-05-STAGED-WORK-APPROVALS.md)

Team leads can open submitted timesheets and retained correction history for their current direct reports in the selected legal entity. Their personal timesheet history stays scoped to their own work.

Single and bulk decisions from the timesheet approval desk use the version displayed to the reviewer. If an employee resubmits before a decision arrives, reload and review the corrected work.

If the queue cannot refresh after bulk approval, choose **Check saved decisions**. Compare each current status with the original response. An approved status alone does not tell you who approved the work. Records outside your current scope show as unavailable. Use **Reload approvals** to return to a fresh queue before making another decision.

Use **Load more timesheets** to append the next 100 or fewer matching sheets. Bulk approval and CSV export apply only to the rows shown. Review the names and weeks in the preview before confirming. After each decision, check the refreshed status and acknowledgement. If the selection has changed, reload the desk and review the new set.

Timesheet approval closes the previous workspace when an operator switches organization scope. Reloading approvals fetches the current view. A decision already accepted by the server retains its original scope.

The desk prepares large files in batches. Switching scope cancels a download in progress. Check the recorded export history before retrying.

### Delegate decisions and track deadlines

In the Approvals workspace, a named approver can select a delegate, worker scope, approval types and UTC dates. The rule applies to new approval instances created during that window. The named approver can still act. Eligible delegates receive work-stage reminders and overdue notices. A delegate who also serves as escalation target receives one overdue notice with both reasons. Each delegated decision records the actual actor and the grant used. That history remains available after revocation. [Implementation and release checks](https://github.com/APReddy-AutoBotz/WorkOS/pull/413)

Assignment and leave approval policies can specify a stage duration in minutes. Reviewers can see the UTC deadline and whether the stage was overdue at the displayed check time. Each subsequent stage starts when the preceding decision is recorded. In each approval queue, reviewers can list overdue stages within their current scope. Deciding a stage removes it from that list, and a newly opened stage has its own deadline. A policy can also specify how many minutes before the deadline approvers should receive an in-app reminder. Reading the reminder leaves the original approval notice and the stage decision unchanged. When a stage becomes overdue, its approvers and the optional escalation recipient receive a separate in-app notice. A person holding both roles receives one notice. Reviewers can inspect delivery attempts in the approval history. Administrators can enter an overdue title and body in the policy locale. The notification retains the rendered wording and the policy version used.

Legacy approval and delegation checks enforce current delegator authority and retain ownership on edits. The browser journey verifies that operators see a refusal when a save is denied. [Approval scope and acceptance](../tasks/WOS-05-LEGACY-APPROVAL-SCOPE.md)

### Compare planned and approved utilization

Open **Planned Utilization** and check the UTC date and planning band. The marker on both charts shows 100% allocation. The overload rule uses the configured upper threshold, which can differ from that marker. A person may belong to several groups. Compare their averages separately.

**Filter by overload** selects plans above the band while keeping your other filters. The summary still shows the full scope. Both **Export Plan** and **CSV** include all matching rows in order, even when the table shows only 20. Clear the search and reset the three filters to include all measured plans.

On the dashboard, select **All Regions** and **Review weekly actuals**. In **Current**, compare the UTC cutoff with the actual week endings shown. **View workers** takes you to a searchable list. Select **Not measured** to follow up on missing coverage. Search and coverage filters affect the list only. Use **Open monthly report** for the period’s worklogs and exports. That report counts all approved logs in the period, so its average can differ.

In **Actual Utilization**, check the worklog period and the separate **Plan as of** date before interpreting a gap. **Global Report** includes every row for the period and review status. **Audit Trail** also uses the name search and includes the matching entries. Both export across pages. **Review workers without logs** looks at the whole period across statuses. **Use governed period** opens the separate eligible-capacity calculation.

The utilization overview shows how many workers contribute to average current utilization. A worker with approved zero billable hours contributes zero. A worker without a qualifying approved week stays in the population and is excluded from the average and current exceptions.

When you select a report date, planning and utilization reports use the latest currently approved timesheet week ending on or before that date. A longer forecast horizon does not bring later work into the actual utilization figure.

The compatibility utilization report distinguishes approved zero billable hours from unapproved work or unavailable weekly capacity. Its global CSV uses the same inclusion rule. Weekly plan gaps require matching worker coverage. The missing-worker list uses the scoped eligible roster and all timesheets in the selected period. Weekly submission coverage counts each eligible worker once, independently of the review filter.

Actual Utilization reconciles approved hours against eligible capacity for a selected worker and period. The report shows excluded hours, unresolved classifications and the sources behind its percentage. [Actual work reconciliation](../tasks/WOS-04-ACTUAL-WORK-RECONCILIATION.md)

Utilization reports apply project visibility to the selected date and across the forecast horizon. Planned and forecast detail exports include workers with complete plan coverage. In **Current**, **Export weekly CSV** includes the whole eligible population, even when the worker list is filtered. Compare the week endings and source date before using the file. If the report changed, refresh and review the new figures. The Utilization Analysis CSV leaves unavailable plan fields blank. Approved actuals remain separately available under workforce scope.

The compatibility forecast counts projects below 100% allocated using eligible workers and projects in term at the horizon end. Peak pressure requires positive workforce capacity. Utilization and resource planning reports honor a configured 0% threshold. With a 0% bench threshold, only workers with zero planned utilization count as bench.

Forecast checkpoints and roll-offs start on the UTC date shown beside the horizon. Compare demand and capacity at each date. The **Horizon load** column uses the reported plan, even when it is zero and the last checkpoint is higher. If a successful report omits a worker, the last checkpoint supplies that value. **Peak** is the highest checkpoint load. Open a name to inspect the worker profile.

Search by name or ID, then choose a department. **Forecast Report** and **Forecast** both download all matching pages with source and horizon dates. A refresh keeps the filters. If a department disappears, choose **All Departments** to see the new roster. Changing organization clears the filters.

### Check workforce data

In **Reports Center** or **Import / Export → Data Exports**, choose **Download CSV** beside the report name. Both views use the same access checks and file formats. A report requires export access and permission to read its source. The server determines which records you can see.

Wait for the file name, number of rows, source date when available and UTC generation time. If you change organization while waiting, check export history in the original organization before trying again. Ask an authorized administrator to check if you cannot view that history.

Data Quality shows up to 200 exceptions per page. Choose a frequent issue or use **Issue type** to narrow the list. Select the same frequent issue again to clear it. Expand an exception’s evidence for the underlying deadline, approval or rate reference where available. The score and headline counts cover the entire visible scope. A score requires at least one employee. Even a high score can include unresolved exceptions.

Data-quality timeline issues are visible for assignments where the viewer can see both the worker and the project. Dashboard counts, workforce warnings and CSV exports use the same visibility rules.

**Export CSV** generates a fresh file of all current matches across pages. It can differ from an earlier screen if the data changed. Production downloads require both Data Quality access and report export permission. The audit records the generation time, filter, counts and checksum. If verification fails, check the workspace and refresh before retrying.

Data Quality flags active employees who need a Teams link, including people with a pending or disabled link. Administrators can reconcile the finding with Integration Health before enabling Teams workflows.

### Manage client records and project status

Complete or reassign a client’s open projects before marking the client inactive. The client editor, deactivation command and Client Master import enforce the same dependency. CSV preview identifies blocked rows in the status column. Older projects linked by client name also count.

Client saves and Client Master imports record the regional owners before and after each change in the audit history. An empty list records that the client had no regional owners at that point.

If Client Master flags multiple matches for a CSV row, check that its ID and name refer to the same client. Preview the corrected file before applying it. Other valid rows can still be applied.

When you rename a client, projects linked to its ID receive the new name. Older projects with only the previous name gain the client ID. Projects linked to another client keep their existing ID and label.

When a client rename or a match by legacy name changes a project's client reference, the project's audit history records the previous and current client ID and display name. CSV changes carry the import batch ID. Saving an unchanged reference preserves the project's last-update time.

Completing a legacy project records the actor, active role and closure reason in each affected assignment’s history. Previously completed assignments retain their original history.

Reopening a completed project requires an active client in the project’s legal entity. Older projects with only a client name require an exact local match. Reopening preserves ended assignments and submitted work history.

### Import assignments and timesheets

A timesheet import replaces one employee week at a time. The first occurrence of a repeated work key is retained. If another row for an identified employee and week is invalid, correct that week and upload it again. Its saved entries stay intact, and unrelated valid weeks can still import.

Project, allocation and timesheet CSVs accept true/false, yes/no, y/n and 1/0 in the billable column, regardless of case. Leave it blank to use the existing import default. An unrecognized value blocks the file and identifies the row to correct.

[Back to tasks](#working-in-workos)

## Commercial review and invoicing

[Save commercial terms and review rates](#save-commercial-terms-and-review-rates) · [Check closure obligations](#check-closure-obligations) · [Review purchase orders](#review-purchase-orders) · [Track retainer capacity](#track-retainer-capacity) · [Review milestone charges](#review-milestone-charges) · [Trace time and materials from work to billing](#trace-time-and-materials-from-work-to-billing) · [Reconcile exports and notification failures](#reconcile-exports-and-notification-failures)

### Save commercial terms and review rates

In **Commercial drafting**, start a draft near the top of the page. Under **Loaded records**, select a count to go to that list, or choose **Go to contract history**. A partial list shows how many records loaded. Invoice shortcuts depend on your access. Choose **Return to draft** to continue editing. Moving between these sections keeps your entries in the current page without saving them.

If you start another draft, discard changes or choose **Reload workspace**, the editor asks before clearing your changes. Choose **Keep editing** or press Escape to return. A published revision leaves an open draft in place. Reload after finishing it to see current terms. When following a link or using Back or Forward, choose **Keep editing** to stay or **Discard edits and leave** to abandon the local copy. If a save is pending or needs review, **Stay here** keeps the form available. Leaving cannot cancel a request you already sent. Check the server records before trying again. Your browser may also warn you when you reload or close the tab. Save before switching roles or organizations. Unsaved entries stay in this tab only.

If a commercial draft save has an uncertain outcome, reload the workspace and inspect the server records before creating another draft. If that read fails, use **Retry workspace**.

Commercial drafting supports effective-dated billing-rate candidates for contracts and engagements. Select approved T&M work to see the valuation policy effective on its work date, then confirm that version before inspecting the adopted billing and cost rates. A buyer may set a maximum billable value per approved entry in engagement currency. The snapshot retains the full rate-times-hours amount, capped amount and full cost. A separate billing review uses the capped value. An authorized policy owner can also set an effective-dated non-chargeable phase. Approved work retains its hours, adopted rates and labor cost, with zero billable value and no billing eligibility. A subsequent policy restores charging prospectively. Finance can reconcile a retained period by currency, from value at adopted rates through ceiling reductions and non-chargeable work to final billable value. For contributing projects, finance can compare the whole-project commercial allocation referenced by the work with valued hours, billable value and labor cost for the retained period. Work approved under amended T&M terms can proceed through valuation and billing review when the project, engagement and contract evidence all identify the same applicable contract version. The retained valuation keeps each amendment ID. A separate commercial reviewer can release an in-force purchase order against the active contract version. Inspect release in the purchase order list shows the protected authorization reference. Open invoice reviews track the employee links of the requester, batch owner, preparer and every named reviewer. If a link changes, the requester can withdraw and resubmit for a fresh review. Restoring the old link still requires a fresh review. Commercial managers can capture dated installments on a fixed-fee contract version and inspect the schedule from its version history. PostgreSQL verifies that positive installment amounts in contract currency sum exactly to the version value. The schedule is planning evidence. Billing eligibility requires a separate decision. An independent reviewer with fixed-fee issuance access can select a due installment and its active billing engagement. Approval records one billing eligibility event and one approved-unbilled item for that installment across the contract. Inspect the installment register in contract version history to retrieve its receipt. In Invoice-ready draft batches, finance can reserve whole registered installments for one engagement and eligibility period, inspect their source evidence and release reservations by cancelling the draft. Finance can commit approved T&M and milestone invoice lines to a released purchase order in the same currency and contract version. Coverage uses the work date for T&M and the independent billing-eligibility date for accepted milestones. The order reserves the line amount until downstream billing confirmation moves it to gross consumed. The balance warns at the configured threshold and blocks an allocation above the available limit. In Invoice CSV export, reviewers with billing-rate access can inspect each T&M line to reconcile its amount to the retained hours, rate, ceiling and rounding. Billing review policy history lists each retained version, its effective date, change reason and ordered reviewers. Use Load older billing policies to review earlier versions. The workforce directory supports confidential cost-rate candidates for scoped workers. Preview a date, currency and unit to see the highest-priority match, a tie or a missing rate. Each capability requires an explicit permission grant. An authorized administrator can assign an owner to a candidate version. Billing and cost reviews use the candidate policy effective today in UTC, including when newer versions are scheduled. Approval and explicit adoption establish the rate source. For time-and-materials engagements, authorized users can retain a valuation snapshot and independently review billing eligibility. The calculation receipt shows approved hours, exact products, rounding policy and gross margin. A financial period lock prevents new T&M valuations for covered work dates while preserving historical receipts. Governance administrators can inspect, financially lock or permanently close a reporting period. Both close actions require the inspected revision and an audited reason. Reopening for financial valuation requires an explicit grant and an audited reason. Final T&M and milestone billing approvals check the reporting periods covering the UTC eligibility date before adding an approved-unbilled item. Finance can select an inclusive work-date range to see hours, billable value, cost and gross-margin percentage for visible T&M snapshots in each currency. Finance can retain the inspected period and reopen any numbered version after later valuations arrive. Open a retained version to page through its contributing entries and inspect the original billing and cost rate receipts. Inspect a retained T&M snapshot to see the original billing and cost rates, their effective periods, scope and selection priority. Finance can load older approved work and policy versions when valuing an engagement. Billing review uses the policy effective today in UTC, even when finance has scheduled newer versions. Eligibility does not issue an invoice. Authorized preparers can reserve approved-unbilled items in a named invoice-ready draft and inspect its native-currency total. Before cancelling a reviewed batch, inspect its current stage. A later decision requires a fresh inspection. Milestone reviews, milestones and approved-unbilled items can be loaded beyond the first 50 records. Finance can inspect each retained line’s supporting work approval and adopted billing rate, or open its recorded milestone acceptance references. Cancellation releases its reservations and preserves the original membership history. A preparer can submit a batch to the reviewers configured by the policy effective today in UTC, even when later versions are scheduled. Review pins the line versions and total, and each decision records the acting reviewer and stage. Reviewers can inspect and queue up to 20 invoices, choose a decision and reason for each, and check each receipt separately. Authorized operators can export an approved batch to CSV and verify the retained bytes, checksum and native-currency total. Configured notices report acceptance or generation failure, with recovery available for incomplete notification evidence. A separately authorized user can confirm downstream billing against that exact export. The confirmation retains the external reference, actor, timestamp, currency and total, and keeps the billed lines reserved. Finance users can reconcile visible T&M items, reservations and invoice states by engagement and native currency. Finance can reconcile visible T&M and milestone billing across engagements for an inclusive eligibility-date range. The portfolio report shows current register states and source, reservation, export and confirmation control totals by currency. Authorized finance users can download the inspected portfolio totals as a CSV with its filters and timestamp. The audit record includes the file checksum.

Finance users can browse older billing and confidential worker-cost candidates in pages of 100 for the selected source. Each page checks current access.

When adopted rates tie, finance can see the shared priority and two candidate version IDs in rate resolution and T&M valuation review.

Rate approval managers must reload a billing or cost rate review if a reviewer advances the stage before cancellation. Switching reviews clears the previous decision and reason.

Finance can reopen an adopted billing or cost rate to inspect its recorded reason, actor, role and approval references. Resolving a rate shows the selected version, binding, effective dates and priority.

### Check closure obligations

If **An invoice is awaiting approval** appears, open the invoice review and resolve the pending decision. A fixed-fee installment or managed-service period can appear here before export. **Billing confirmation is outstanding** is a separate check. For a credit, complete the review, register the approved adjustment and confirm the credit file. Run **Check closure** again after each outstanding item is resolved.

Use **Inspect closure dependencies** for a scoped review. If you manage the lifecycle, select **Check closure** on the specific record. Check its UTC date, lifecycle state and sequence. Resolve blocking dependencies and ask an authorized reviewer to verify missing evidence. **Back to record** returns you to the selected row.

A passing check lets you open the confirmation. Verify the record and sequence again, enter a reason and use **Confirm permanent closure** only when authorized to close it permanently. **Cancel lifecycle editor** returns to the check without submitting a decision. If the outcome is unclear, reload the workspace and inspect history first.

Closure inspection checks whether the engagement owner or project manager is active and their employment covers the service dates in effect on the inspection date. An approved extension can change this result when it takes effect.

**A zero count in a restricted view cannot establish that a project is ready to close.**

Closure review counts assignments and unfinished work within the viewer’s allocation and timesheet list scopes. Pending approvals follow the approval inbox scope. Each count requires access to its source. A viewer with restricted access can see zero while other workers still have open items (WOS-ENG-004, WOS-IAM-005). Assignment creation and change proposals count once while awaiting a decision, including between approval stages. The count follows the assignment reviewer’s worker and project visibility.

Contract closure review shows the count and value of unregistered fixed-fee installments due through the inspection date and those due later. Finance sees the adopted schedule in its own currency. Registration assigns an installment to an engagement and removes it from the outstanding schedule. Approval and invoice checks still apply.

Closure inspection also shows milestone charges and credits awaiting billing confirmation to users who can view milestone invoice reconciliation. Each registered item counts separately until its current invoice has a confirmation matching the exported artifact. Project inspections show this count for the parent engagement.

For fixed-fee installments, retainer periods, managed service units and managed service periods, closure inspection shows separate counts for the billing sources used by the engagement model. An exported charge or credit stays outstanding until its own invoice is confirmed. Each count requires the same access as its reconciliation report.

Time-and-materials closure counts follow the original work entry and its project. They cover only workers and invoice batches visible to the reviewer. A shared batch with an out-of-scope worker is excluded, including when it appears in an item's prior invoice history. A visible count of zero still requires a review of approved work awaiting registration.

Reviewers with T&M valuation and billing access can see two earlier stages in the same inspection. The first counts approved, billable work entries in the governed valuation source list that have no valuation. The second counts valued entries with no approved-unbilled register item. Counts follow the worker and project scope of the review. Billing eligibility still requires its own decision.

Finance can also see how many released purchase orders on the contract have a nonzero committed balance. The figure covers the whole contract even when inspecting one engagement or project. Confirmation moves an amount from committed to consumed.

### Review purchase orders

Authorized reviewers can inspect committed, consumed and remaining purchase order amounts for the whole contract from any closure screen. Each currency has its own total. Invoice confirmation moves a committed amount to consumed, preserving the remaining balance.

In the commercial workspace, use **Check purchase-order risks** to review released orders for the selected legal entity. Choose an inclusive expiry date. The register includes already expired orders, orders ending by that date, and orders whose committed plus gross consumed value reaches their configured warning threshold or exhausts their available value. The date controls the expiry window. Balances reflect current invoice commitments and confirmations. Each row retains its currency.

#### Purchase-order alert assignments

Once a purchase order is released, open **Review alert assignments** and select the engagements that use it. A shared order can have several engagement owners. Finance can filter the risk register for missing assignments or unavailable owners before the first commitment.

In **Review purchase-order risk recipients**, an authorized administrator selects the commercial manager, finance/billing owner and buyer notice template. The governed inbox alerts the current recipients when the order expires, crosses its warning threshold or runs out of available value. **Check order alert deliveries** shows pending retries and evidence of delivery.

### Track retainer capacity

Retainer contract versions can record service periods with included hours and a base fee in contract currency. Contract history shows approved billable and non-billable hours by service period for workers the viewer can access. Each entry follows its retained contract version. A buyer can waive excess-hour charges or select the adopted contract hourly rate at period end. Authorized users can preview the exact price and its approval source. A contract can also specify monetary rounding for its base fee and overage. The period preview shows both rounded components and their total. Authorized preparers can inspect the approved work behind each period and retain a versioned statement after its UTC end date. A separately authorized reviewer can approve or reject the latest statement after inspecting its saved evidence. The decision records the reviewer and reason. Authorized billing staff can register an approved service period against a covered engagement. Finance can reserve the whole registered charge in an invoice draft, inspect its statement and review, and release it by cancelling the draft. An engagement policy can route a retainer invoice draft through named independent reviewers who inspect its retained charges and control total. An approved retainer batch can be exported to a verified CSV that identifies its original register items, events, statements and reviews. Finance can record a downstream billing reference against that exact artifact and total in Invoice billing confirmation. From the verified CSV, finance can request a full-line reversal and submit the original line and billing reference for independent review. Once every reversal stage approves, finance can issue the full negative credit, reserve it in a correction batch, and export the separately approved credit with the original line ID and artifact checksum. Buyers can choose which approved hours consume capacity and whether unused hours expire or carry forward. Viewers with entity-wide worker scope can inspect the resulting contract balances and excess hours.

In Commercial drafting, select **Check governed retainer versions** to find service periods with excess approved hours or unused hours that expired. The register identifies the contract number, exact version, dates and hours. It also flags missing capacity policies. Use **Check next retainer versions** to continue across the portfolio. Access requires entity-wide worker visibility and utilization reporting permission.

#### Retainer alert ownership

In a retainer version’s history, open **Review alert assignments** and select the engagements whose current owners should receive capacity alerts. Finance can use **Show missing retainer assignments or owners** before anyone books time. A notice policy names the commercial manager and finance/billing owner and sets the buyer’s template. In **Check retainer alert deliveries**, finance can inspect attempts and recover missing assignments or grants.

### Review milestone charges

Milestone engagements can record acceptance evidence and route it to named independent reviewers. Final approval adds one item in the milestone’s currency to the approved-unbilled register. The reconciliation report follows an accepted milestone through its invoice history and shows the totals at each step. Finance can reserve an accepted item, review the batch, export its milestone CSV and attest to downstream billing against the retained artifact. [Invoice workflow](../tasks/WOS-06-MILESTONE-INVOICING.md) · [Milestone billing eligibility](../tasks/WOS-06-MILESTONE-ELIGIBILITY.md)

Milestone billing requests show the selected due date, amount and contract version. Changing milestones clears the previous acceptance references, review policy, owner and reason.

Milestone acceptance reviews can be cancelled at the stage a manager inspected. Finance can recover the cancellation receipt after a lost response. In closure inspection, milestone reviewers can see how many milestones still await final acceptance. For a project, this count covers the parent engagement. Final approval removes the milestone from the count even while billing is outstanding.

### Trace time and materials from work to billing

Finance can inspect a T&M snapshot’s billable amount, approved work entry, adopted billing rate and contract version before requesting billing review. Reviewers see the same retained evidence.

T&M billing cancellations apply to the inspected review stage. If another reviewer advances it, finance must reopen the current stage before cancelling.

A finance preparer can assess an empty T&M invoice draft and send an in-app notice to its recorded owner and preparer. When one person holds both roles, they receive one notice with both reasons. [Invoice action notices](../tasks/WOS-06-INVOICE-ACTION-REQUIRED.md)

#### Reserve or release billing credits

In **Invoice CSV export**, choose **View issued credits**. Select whole items from one original batch and currency, then enter the correction batch reason. Changing the selection clears that reason. Choose **Review credit reservation** and compare the original batch, item IDs, count and signed total. **Reserve selected credits** creates a draft and reserves the items for that draft.

To release credits, choose **Inspect correction draft** on a reserved item. Cancellation affects **every reserved credit in the batch**, including items outside the current page. Check the evidence and enter a separate cancellation reason. Choose **Review batch cancellation**. If the state is Under Review, cancellation also closes the pending review. Choose **Keep batch** to return without releasing anything or **Cancel correction batch** to release the entire batch. Reload issued credits after an interrupted response and verify the reservation state before acting again.

#### Reverse an exported line and register the credit

In **Invoice CSV export**, retrieve the retained file, select the original line and choose **Check reversal request**. Enter a reason and choose **Review full line reversal**. Check the amount, line, batch state and export artifact. **Request full line reversal** records the request. The line remains reserved. Check the reviewers and submit the request for independent review.

When a pending review needs a replacement, check its reviewers again. If replacement is available, enter a reason and choose **Review replacement**. Check the current review ID, new policy and first reviewer. **Replace pending review** closes the current review and starts another. Earlier decisions remain available in the review history.

After approval, choose **Inspect corrective billing eligibility**. If a credit already exists, use its receipt. Otherwise enter the reason and choose **Review credit issuance**. Compare the signed credit, UTC eligibility date, original event and approval with your records. **Issue approved-unbilled credit** creates the register item. Export requires an approved correction batch.

At each confirmation, **Cancel** or Escape keeps your reason for editing. After an interrupted submission, inspect the same line and check the current receipt before trying again.

#### Check a discount or write-off

Retrieve the retained invoice CSV, select the exported line and choose **Check reversal request**. Check the remaining balance and currency. Enter the adjustment type, amount and reason. Choose **Review adjustment** and compare the line ID, original charge, amount and reason with your evidence. **Edit adjustment** returns to the entered details without sending them.

**Request adjustment** records the request. Choose **Check adjustment reviewers** and submit it separately for independent review. The balance shown is from the last inspection. Final approval checks the current balance and consumes the approved amount. After an interrupted submission, inspect the original line for the recorded request before trying again.

#### Verify invoice export lineage

T&M invoice CSV generation and download check that each line, register item, eligibility event and valuation snapshot occurs once in the batch. Milestone invoices also require a distinct accepted milestone per line. Milestone identifiers preserve their original casing.

In **Invoice CSV export**, select a batch and choose **Inspect invoice export source**. Check the approval and total, choose the matching schema, confirm the inspection and enter a reason. A new inspection clears those choices. If an export response is lost, select **Read original invoice export receipt**. You can repeat that check without creating another export. For a completed export, use **Retrieve retained invoice CSV** and download only after verification.

Compare the full batch ID, date range and control total in **Batch review**. Open **Approval and lineage** to check the final approval, decision and lineage hash. Compare the register item and eligibility event for each line before confirming the inspection. If the file format is unfamiliar, expand **Export requirements** for decoding instructions.

For an exported or confirmed batch, choose **Retrieve retained invoice CSV**. The download appears after the file and approval details match. If verification fails, inspect the batch again. If the mismatch persists, ask Finance to compare the approval and retained artifact before using the file.

#### Request a full reversal of an exported line

A completed invoice batch review is final. Before export, use protected cancellation and prepare a replacement batch if a correction is needed. After export or downstream billing confirmation, use the correction workflow to retain the original invoice evidence.

In Invoice CSV export, inspect an exported or billed batch and retrieve its retained CSV. Finance preparers can select a line, check for an existing request and record the reason for a full reversal. Reopen the line to retrieve the receipt after an interrupted response. The request preserves the original export, control totals and occupancy. A policy administrator can explicitly enable named review stages for full-line reversals when recording an engagement policy. Check reversal reviewers on a recorded request to see the policy effective today in UTC. The check requires distinct reviewers with current access, independent of the requester and batch preparer. The original requester can submit the inspected request. WorkOS records the policy version and current downstream confirmation and delivers an action notice to the first named reviewer. Use Check reversal reviewers to recover the submission receipt. Reviewers can acknowledge the notice in their governed notifications inbox. Named reviewers can inspect the original line, amount, export checksum and current downstream confirmation in their inbox. Each stage records its decision and reason. Approval advances to the next named reviewer. Rejection ends the review and notifies the affected parties. The requester can retrieve the final outcome. After final approval, a finance preparer with the explicitly granted `commercial.reversal_eligibility.create` permission can inspect the original line and issue one approved-unbilled credit. The database uses the original currency and full line amount, checks the financial calendar for the UTC issue date, and retains the original export, final decision and credit receipt. In Invoice CSV export, select an engagement and choose **View issued credits** to find the signed amount, original batch and line, and register item. Finance preparers see credits only when they can view the entire original batch. Finance preparers with draft ownership permission can select up to 50 whole credits from the same original export, enter a reason, and reserve them in one correction draft. The register shows the occupying batch. Authorized preparers can cancel the draft to release every credit and retain its line history. Select **Inspect correction draft** to verify the owner, signed total, eligibility dates, original export checksum and versioned credit lines. A recorded owner access loss requires cancellation and a replacement draft before review. Under Invoice batch approvals, use **Find correction drafts** and inspect the signed total and credit lines before submitting. The effective engagement policy supplies the named stages. Each reviewer must be independent of the requester, owner and preparer and retain access to the original export. Final approval retains the credit reservations. Rejection returns the batch to Draft. In Invoice CSV export, use **Find credit exports** to accept or retrieve the approved correction CSV. Each signed credit line identifies its original artifact, checksum and line. Multiple approved partial credits can reference the same original charge. Each original eligibility event must identify the same original invoice line throughout the credit export. Select the original batch and choose **Check exported credits** to see which lines were credited. In Invoice billing confirmation, select the engagement and choose Find exported credits. A scoped confirmer inspects the retained artifact, checks its negative total and records the downstream credit reference. The receipt is a manual attestation. Recheck exported credits on the original invoice to see which credit lines have a downstream attestation. To suspend new attestations, revoke the confirmation permission and retain historical receipts and artifacts.

### Refresh an invoice review

In **Invoice batch approvals**, choose **Show overdue invoice reviews** to see stages past their deadline. Changing the filter or choosing **More invoice reviews** clears the current inspection and any unsent decision or withdrawal reason. Select the review again and choose **Inspect invoice review** to check the latest stage and amount.

If a list fails to load, use **Retry overdue invoice reviews** or **Retry all invoice reviews**. This starts at the first page. If access cannot be verified, check your account and scope before loading again. If you already submitted a decision and lost the response, use **Read original invoice approval receipt** to check that request.

### Reconcile exports and notification failures

Start with the last action you took. Check the engagement, batch ID, currency and total before continuing.

| Last action | What to check | If the result is uncertain |
| --- | --- | --- |
| Deliver an approved batch | In **Invoice CSV export**, compare the reservation, source period, approval and total. | Reopen the same batch. If delivery is unconfirmed, review the original reservation before confirming a retry. Never create a second reservation or send a replacement CSV to resolve a missing receipt. |
| Record a downstream invoice or credit | In **Invoice billing confirmation**, compare the export checksum and amount with the downstream record, then enter its reference and your reason. | Choose **Read original billing attestation receipt**. If unavailable, use **Check current billing record**. Both checks are read-only. A missing record can mean the request is still processing. |
| Check a missing notification | Inspect the confirmed batch in the account and role that recorded it. Choose **Check billing confirmation notification status**. | If notification delivery failed, recover the notice. Leave the billing record and export intact. |

After reloading, inspect the same batch and expand **Request and artifact details**. If another request confirmed it, compare request IDs and references with Finance. Switching batches or repeating the inspection clears unsent details. Editing either input requires a fresh attestation. A manual record does not verify payment.

If a reservation is uncertain, keep its batch and request IDs and choose **Check provider reservation**. This only reads the selected batch. Check the reservation and its status with Finance before delivery, especially if another operator may have reserved it. **Close inspection** clears the local check without cancelling anything. If the reservation is missing, reconcile the request with Finance before starting again.

For operational checks, see [provider delivery](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-finance-provider-delivery) and [attestation recovery](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#recover-a-manual-billing-attestation).

In **Commercial drafting → Billing reconciliation**, choose the level of detail you need.

- For a portfolio, set the eligibility dates and billing sources. Choose **Load portfolio reconciliation**. Review aging and compare the amounts by currency and boundary. On narrow screens, focus the control table and use the left and right arrow keys to reach the remaining columns.
- For one engagement, select **Reconciliation engagement** and choose **Load billing reconciliation**. Check balances or trace the register item through its eligibility event, line and retained export where available.

Resolve exceptions with the finance owner. For an authorized CSV download, enter a reason alongside the report you reviewed. Keep the export reference and checksum for audit.

Billing reconciliation exports use a single request ID across engagement and portfolio reports. If a retry reports that the export was already recorded, use the original request ID to check audit history. Uppercase and lowercase UUIDs identify the same request.

Finance can change the engagement selection and still export a loaded portfolio for its selected dates and billing source. Changing the active account, role or organization scope requires loading the reports again.

### Set up invoice notifications

In **Invoice notification configuration**, register an internal outbox or the configured HTTPS receiver. Check the saved route ID and status. Select the engagement and choose **Load invoice notification policies**. Verify the latest version, route, effective date and locale. Enter both user IDs and their held roles, review the two templates and record the reason. Changing engagements clears unsaved policy fields. If a save is interrupted, choose **Read original notification configuration receipt** before making another change.

### Recover an invoice or credit notice

1. Open **Invoice notification recovery** and choose the engagement. Use **Load invoice recovery batches** for an invoice, including a fixed-fee installment, or **Find credit recovery batches** for a credit. Match the batch ID and currency with the original record.
2. If you already tried recovery, open **Check a previous recovery** under the batch. Enter the original recovery request ID with the same account and role. Choose **Check recovery receipt**. A missing receipt can mean the request is still running. Check the batch and ID before taking any further action.
3. Choose **Load invoice recovery targets**. For an incomplete notice, compare its time, target and original policy. Record the reason and select **Attempt invoice notice recovery** once. Changing the engagement, batch or target clears your reason. If the list cannot be verified, load the targets again and check the original policy before reselecting the notice.
4. Keep the request ID. If the response is interrupted, choose **Read original invoice recovery receipt**. A receipt confirms the attempt. Reload the targets and verify delivery separately. The original CSV remains available throughout recovery.

The [commercial acceptance evidence](../00-control/REQUIREMENTS_TRACEABILITY.md#commercial-acceptance-evidence-for-independent-review) links the PostgreSQL and browser checks for invoice reservations, export and corrections.

[Back to tasks](#working-in-workos)

## Fixed-fee engagements

[Prepare and correct installment invoices](#prepare-and-correct-installment-invoices) · [Plan budgets and effort](#plan-budgets-and-effort) · [Approve and reconcile project costs](#approve-and-reconcile-project-costs) · [Forecast completion and margin](#forecast-completion-and-margin) · [Review management valuations and financial locks](#review-management-valuations-and-financial-locks)

### Prepare and correct installment invoices

The fixed-fee installment register shows whether the original schedule author and independent approver still resolve to the verified workers. An invoice preparer can reserve the charge while both identities are current. A historical charge stays visible if an identity can no longer be verified.

For fixed-fee batches, select the engagement under **Invoice batch approvals** and configure its named review stages. After reserving a due installment, submit the inspected batch for review. The reviewer sees each installment’s number, due date, contract version and amount. Final approval moves the batch to Approved. Rejection returns it to Draft and preserves its reservations.

After final approval of a fixed-fee batch, open **Invoice CSV export**, inspect its installments and total, and accept the fixed-fee CSV. Finance can download the verified artifact. Once the downstream system accepts it, use **Invoice billing confirmation** to record the reference against that exact file.

To correct an exported fixed-fee installment, inspect the original CSV line and request a full reversal. Independent reviewers approve the request before finance can issue the credit. Reserve the credit in a correction draft, obtain batch approval and confirm its export against the downstream credit reference.

In **Billing reconciliation**, select a fixed-fee engagement and choose **Load billing reconciliation**. For each currency, the report shows registered installments, credits and net amount in each billing state. A confirmed 12,000 charge and confirmed −12,000 credit therefore have a net confirmed balance of zero. Earned management value and costs are calculated separately.

### Plan budgets and effort

In Commercial drafting, open a fixed-fee engagement, select **Effort month** and choose **Inspect approved effort**. The report shows approved billable and non-billable hours for workers you can see. Unresolved entries are counted separately so you can investigate missing or inconsistent approval evidence.

In a fixed-fee engagement’s approved-effort report, **Inspect worker costs** shows the hourly worker rate adopted for each verified entry’s work date. **Retain worker cost** saves the calculation and its source. Equally ranked rates, a currency mismatch or missing adoption leave the cost unavailable. The report labels partial subtotals and shows a verified monthly cost once all work in the viewer’s scope is verified and costed.

Choose **Check allocation risk** on a fixed-fee engagement to compare its effective contract allocation with retained labor costs through a work date. The report covers the whole engagement, so it requires entity-wide worker and cost visibility. It shows the remaining allocation and flags missing cost evidence. A negative balance means retained labor alone already exceeds the allocation.

When adopting new terms for a fixed-fee engagement in **Commercial amendments**, enter its approved **Labor-cost budget** in the engagement currency. Preview and confirm the amendment with its approval reference. **Check allocation risk** shows the effective labor budget, retained labor cost and remaining labor budget alongside the contract allocation. Existing engagements show an unset budget until one is approved.

Use **Budgeted hours** when amending a fixed-fee engagement to approve an effort budget. **Check allocation risk** compares the effective hours budget with verified billable and non-billable work through your chosen date. Unresolved approved time is counted separately.

In Commercial amendments, enter the expense budget in the engagement currency. Preview and apply the amendment with its approval reference. Check allocation risk on the applicable date to see the approved amount and effective date. An explicit zero is supported.

#### Project expense allocations

After the engagement has adopted an expense budget, select a fixed-fee project in Commercial amendments and allocate part of that budget. Check allocation risk shows how many in-term projects have budgets, the total allocated and the amount still available.

#### Check in-app alert delivery

In the alert recipient area, choose the delivery check for the selected engagement, order or retainer version. Expand an alert to see the delivery or next retry time in UTC, total attempts and up to five recent outcomes. **Delivered** confirms the in-app notice. Check email and collaboration channels separately.

If evaluation failed, previously recorded alerts may still appear. Wait for a successful evaluation before drawing conclusions about current risk. If a refresh fails, repeat the check. This reads delivery history without sending a new alert.

#### Check a notice policy after an interrupted save

For fixed-fee budget, monthly margin, retainer or purchase-order alerts, select **Check latest notice policy** if the editor cannot confirm your change. Your entries stay visible and locked while you check. You can repeat the check without resending the change.

If the settings match, check the author in the audit history. Another person may have saved the same settings. If the settings differ, review the history before choosing **Discard draft and reload**. This removes your unsaved entries and loads the current policy for editing. If access changes, the editor clears the details. Verify your account and legal entity before reopening the policy.

#### Fixed-fee budget warnings

In Commercial amendments, set **Budget warning (% used)** to a whole percentage from 1 to 100. After approval, **Check allocation risk** shows whether verified delivery hours or retained labor costs have reached that share of their respective budgets. Clear the field in a later amendment to disable the warning. With the **Configure fixed-fee risk notices** permission, open **Review budget warning recipients** to version the commercial manager, finance or billing owner, and localized in-app title and body. The engagement supplies the third required recipient through its owner. Each named account must hold its selected role and have access to the engagement owner in the selected legal entity. WorkOS checks active warning terms in the background. Required recipients receive one in-app alert per metric and source approval, even if they have disabled optional notifications. If database validation fails after the receipts are written, the worker rolls them back and schedules a retry. Use **Check warning deliveries** to inspect recent attempts and **Load my governed notifications** to open an alert. The budget warning API identifies the approval that last changed the percentage or the corresponding budget separately for hours and cost.

### Approve and reconcile project costs

For a fixed-fee engagement, finance can enter a non-labor project cost and a second user can approve it. The live gross margin includes approved costs through the selected date. A previously saved forecast preserves the costs and margin recorded at the time.

In the fixed-fee forecast, open **Non-labor project costs** for the incurred date. Select the project, enter the cost reference and amount in the engagement currency, and submit it. The selector lists projects whose approved terms cover the incurred date. A second finance user with decision permission can approve or reject the entry with a reason. Approved costs through the forecast date reduce actual gross margin. Buyers grant preparation and decision permissions separately. [Project cost acceptance](https://github.com/APReddy-AutoBotz/WorkOS/pull/382)

### Forecast completion and margin

To forecast fixed-fee completion, choose a work-through date in **Check allocation risk** and select **Inspect completion forecast**. Enter remaining delivery hours, remaining labor cost in engagement currency, and the assumptions behind them. Recording a version preserves the budgets, actuals and estimates reviewed that day. Incomplete hours or cost evidence leaves its respective completion estimate unavailable.

Finance users can also enter expected total revenue at completion in the engagement currency. Leave it blank when the outlook is unknown. Each saved version preserves the assumption independently of earned revenue and invoicing.

The fixed-fee forecast also shows expected revenue less projected labor cost for the selected version. Both inputs must be available. A zero revenue forecast still shows the projected labor loss, with no percentage.

Each fixed-fee forecast shows how far its estimated hours and labor cost are over or under the budgets retained at review. An exact match shows “On budget”. A missing budget or incomplete estimate makes only that comparison unavailable.

In the fixed-fee completion forecast, inspect a work-through date to see reconciled operational earned-management revenue for the engagement through that date. Remaining revenue is the selected forecast version’s expected total less that earned amount. A negative balance means earned value exceeds the forecast. Missing or stale daily evidence withholds the balance.

Grant **View fixed-fee margins** to finance users who need actual, remaining and forecast margin after labor cost. Actual margin uses reconciled revenue under the effective fixed-fee policy and complete labor costs through the review date. Remaining margin uses the selected forecast’s remaining revenue and labor cost when its reviewed evidence is current. Percentages require positive revenue.

For effort-based fixed-fee engagements, select **Approved delivery hours** and the currency precision in the engagement amendment. Set a positive hours budget. In **Inspect approved delivery progress**, finance users can see billable and non-billable verified hours and the cumulative earned-management amount. Recording a version requires the separate progress recording permission.

The fixed-fee forecast follows the approved effort profile on its work-through date. Retain a matching cumulative progress version for that exact date to compare earned and remaining revenue. The forecast shows the retained version and whether its evidence still matches.

### Review management valuations and financial locks

For fixed-fee operational earned-management valuation, an authorized amendment owner selects **Elapsed service days** and the rounding precision when approving engagement terms. In the engagement’s finance view, choose a service date and select **Inspect elapsed service day**. Finance users with the recording permission can retain the daily amount and its approval evidence. The default is disabled.

To reconcile fixed-fee elapsed-time values, select the final service day, enter the period start, and choose **Reconcile period**. Daily evidence shows the latest retained version and the currently approved amount. A total appears only when at least one day matches and all applicable days reconcile.

#### Fixed-fee policy changes

On the closing effort day, finance can preview a scheduled switch to elapsed time. The forecast shows the verified closing value, the remaining allocation, and the proposed first-day total. A finance user with transition approval permission can sign off the schedule with a reason. The forecast uses the approved cumulative amount while the closing evidence, policy and service remain valid.

#### Fixed-fee financial locks

Before retaining a daily elapsed value or cumulative effort value, verify weekly coverage for its valuation date. Overlapping monthly and fiscal locks also apply. A transition approval checks its schedule from the switch date, including any future dates that finance has already locked. Retained versions remain readable.

#### Sign a fixed-fee period statement

Choose the end date of a weekly, monthly or fiscal reporting period in the fixed-fee engagement. In **Inspect period statement**, finance can compare the verified opening and closing management balances and inspect their source records. A designated signer can enter a reason and sign once the reporting period is financially locked or closed. If the closing balance is lower, enter a separate reduction explanation before signing the negative movement. After an audited reopening and a new lock, a new signed version preserves the original.

[Back to tasks](#working-in-workos)

## Managed services

[Configure and accept delivered units](#configure-and-accept-delivered-units) · [Bill accepted units](#bill-accepted-units) · [Review and invoice fixed periods](#review-and-invoice-fixed-periods) · [Reconcile effort and inspect margins](#reconcile-effort-and-inspect-margins)

### Configure and accept delivered units

Managed-service contracts support buyer-defined quantity dimensions. Commercial managers can set unit codes, display labels, and decimal precision for tickets, shifts, or another unit and inspect the terms on each contract version.

Managed-service engagements can record delivered quantities by service date and evidence reference against active contract and engagement terms. The service unit and decimal precision come from the adopted contract version.

Independent reviewers can accept or reject a delivered quantity from its engagement history. Each receipt shows the decision and reason. Acceptance alone creates no monetary entry.

Commercial managers can set a price per managed-service unit in contract currency. The version history shows the exact price, including explicit zero. A blank price leaves the unit unpriced.

Managed-service operators can retain an operational value for independently accepted units. Each valuation preserves the service-date policy, accepted quantity, versioned contract price and contract currency.

#### Schedule operational valuation

In **Service controls**, choose **Inspect valuation policy**. Check the engagement code and UTC date. **None** means no policy has taken effect. **Disabled** means an explicit policy stops valuation. A later scheduled profile takes effect on its displayed date.

Choose accepted units or approved fixed periods and a half-up precision from zero to four decimal places. To stop valuation, choose **Disabled**. Enter a reason and a date after the latest scheduled revision, then select **Schedule policy**. The date must be today or later in UTC. Scheduling leaves earlier valuations and billing decisions intact.

If the editor cannot verify the change, choose **Check saved schedule**. This reads the schedule without sending the change again. Verify who made the change in the audit history. If the settings differ, review them before choosing **Discard draft and load schedule**.

#### Check a recorded value

For an accepted unit, open its evidence and choose **Inspect operational valuation**. For an approved period, choose the engagement and **Inspect period valuation**. Check the effective date and precision, then choose **Record operational value** or **Record period value**. The display shows a management value. Billing has a separate review.

If the response is interrupted, choose **Check retained value**. This reads the existing record. If a value is on file, verify its author in the audit history. If the receipt differs, resolve the discrepancy before proceeding. If no record exists, check the review, price, policy and reporting period before recording again.

### Bill accepted units

Managed-service contract versions can authorize billing by accepted unit and specify the charge precision. Billing operators inspect an independently accepted receipt and record its contractual charge in the approved-unbilled register. The receipt retains the eligibility event and register item.

Invoice preparers can reserve a whole approved managed-service charge in a draft for its engagement, currency and eligibility period. The line shows the accepted quantity and unit price and retains its review, event and register item. Cancelling the draft releases the item for another batch.

Managed-service invoice batches can follow an engagement-specific approval policy. Reviewers inspect each reserved charge, its accepted quantity and unit price. The decision retains the reviewed line set and total.

#### Managed-service invoice export

In **Invoice CSV export**, select an approved service-unit batch, inspect its approval and control total, then accept and download the verified CSV. In **Invoice billing confirmation**, inspect the retained export and record the downstream invoice reference after matching the amount.

To correct an exported managed-service line, retrieve the original CSV, select the line and submit a full reversal under its engagement review policy. After independent approval, finance can issue a credit and track its separate draft, export and downstream confirmation.

### Review and invoice fixed periods

#### Managed-service fixed charges

In a managed-service contract or revision, choose **Add fixed-period charge** and enter the inclusive dates and exact amount in contract currency. Inspect the contract version to see its retained schedule. Each version keeps its original terms.

#### Review a fixed-period service charge

Inspect a managed-service contract version and select a period under **Fixed-period charge review**. Reviewers with period decision access can approve or reject the closed charge with a reason. The receipt records the contract currency and amount.

#### Value a managed-service period

Select the engagement in **Fixed-period operational valuation**. Choose **Open service controls** to move to that engagement. A policy owner can use **Inspect valuation policy** to schedule the approved fixed-period profile and rounding precision. After independent period approval, finance can inspect the period-end policy and record the operational management value.

#### Register an approved fixed-period charge

Inspect the decision on the contract version, select a billing engagement, and choose **Inspect billing eligibility**. Finance can register the whole contractual charge with a reason. The receipt identifies the approved-unbilled item, amount and UTC eligibility date.

#### Prepare a fixed-period invoice draft

In **Invoice-ready draft batches**, choose the engagement option labelled **fixed-period charges**, enter an eligibility-date range and select the draft owner. Reserve a whole approved-unbilled charge and inspect its original period decision, dates and contract version. Cancelling the draft releases the item for another draft.

#### Approve a fixed-period invoice batch

In **Invoice batch approvals**, select the engagement and inspect the draft. Submit its exact total and retained lines under the effective approval policy. Each named reviewer can inspect the contract version, period dates and original period decision before recording a decision.

#### Export and confirm an approved fixed-period batch

Select the approved batch in **Invoice CSV export** and choose **Fixed-period CSV v1**. The downloaded CSV includes the period decision, original contract version, eligibility date and exact native-currency amount. After the downstream system accepts it, use **Invoice billing confirmation** to record its reference against the retained artifact.

#### Correct a billed fixed-period charge

Inspect the retained export and select the original line. Request a full reversal with a reason. After the named reviewers approve it, finance can issue the negative amount, reserve it in a correction batch and submit that batch for approval. The credit export and downstream confirmation keep their own receipts and link back to the original charge.

### Reconcile effort and inspect margins

#### Record effort for delivered service units

In **Record delivered units**, enter **Your effort in hours (optional)** when the delivery has supporting time evidence. Enter actual hours for your own work on the service date, to four decimal places. The receipt and its review history retain the reported hours alongside the delivered quantity.

#### Retain worker cost for accepted service effort

Open an accepted unit receipt and choose **Inspect effort cost**. Finance can retain a cost when one adopted hourly rate has the highest priority for that worker, service date and engagement currency. The snapshot shows the hours, rate, effective dates, priority and exact cost. Viewing and recording require separate permissions and access to that worker.

Choose **Compare approved effort** on a service receipt to compare recorded hours with approved timesheet entries. Use the same work reference on both records. Reviewers need worker visibility and utilization reporting access.

#### Inspect a managed-service month

In Commercial drafting, expand **Service controls** on the managed-service engagement. Choose a reporting month and select **Inspect month**. Fixed-period services use this same view even when there are no delivered units. If you are recording units, select the engagement and choose **Open service controls** to jump to its settings. Check the displayed code before editing. Collapsing the panel keeps your entries until you reload or leave the workspace. The report uses all contract versions for that engagement. Registered billable value includes unit and fixed-period charges and their issued credits. The cost figure shows retained worker cost. Gross margin appears once accepted effort, approved timesheets and cost snapshots reconcile. **Retain month** saves the inspected evidence and amounts. **Previous retained version** opens the earlier record.

Managed-service reporting supports a read-only comparison of a retained monthly margin percentage with a user-entered threshold (WOS-RPT-004). Finance can also page through the latest visible engagement margins for a month, including engagements with no retained version. An unavailable percentage stays unavailable. If the next page fails to load, choose **Retry next engagements** to request that page again. Changing the month or threshold starts a new search. A buyer can adopt a standing managed-service margin threshold through a governed engagement amendment. After UTC month-end, a retained engagement margin below its approved closing threshold triggers an in-app alert for the engagement owner, scoped commercial manager and finance/billing owner. Finance can inspect delivery attempts and recover a pending notice. [Configure and troubleshoot margin notices](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#configure-managed-service-margin-notices)

[Back to tasks](#working-in-workos)

## Administration and service operations

[Manage settings and permissions](#manage-settings-and-permissions) · [Verify sign-in and end sessions](#verify-sign-in-and-end-sessions) · [Connect Teams and configure intake](#connect-teams-and-configure-intake) · [Monitor deliveries and API health](#monitor-deliveries-and-api-health) · [Verify the release and restore data](#verify-the-release-and-restore-data)

### Manage settings and permissions

In **Catalogs**, choose a list and search for a name, department or region. Changes to these shared values apply across the deployment. Job roles describe work assignments. Access permissions are managed separately. Check the name in the confirmation before retiring a value. Reassign dependent records before removing an owner. Mapping counts reflect what you can see.

If the confirmation is interrupted, use **Reload catalog**. Check the active list and audit history before trying again. Other administration sections remain available while a catalog is offline.

For financial periods, choose **Financial periods**, enter a date and inspect the available periods. Select a period and give a reason. Check the organization, legal entity, dates, revision and resulting status before confirming. **Cancel** or Escape returns to the form. Reopening requires separate permission and restores valuation of approved work only. Permanent closure cannot be reversed.

Leaving Administration with a transition reason, pending change or open comparison prompts you to review what you will leave behind. Choose **Keep editing** to stay. Leaving clears local edits and comparisons. A request already sent can still complete. If you also changed business rules, the same prompt covers both. Browser reload and close warnings depend on browser support.

If a lock, reopening or closure is interrupted or refused, select **Check current period**. Compare the inspected status and revision with the request and the current record. This check is read-only. A matching revision can come from another administrator. Verify the actor and reason in the audit history. An unchanged revision may mean the request is still processing.

Choose **Return to inspection** when you are ready to leave the comparison. Inspect the same reporting date again before taking further action. Reinspect after a page reload, role change or organization switch.

In **Administration**, review **Organization setup readiness** for the selected organization and legal entity. The section links move within the page without saving. Organization and legal entity profiles take effect by UTC date. Preview a future version with an explicit date and use the current scope for today's work.

#### Verify an organization profile change

In **Organization profile**, choose the date the change should take effect. A future change appears as scheduled. **Reload profile** shows the version in effect today.

If a save is interrupted, choose **Check submitted version**. The editor checks the selected date and keeps your submitted fields visible. Review any differences and check the audit history for the author. **Discard and load current profile** clears your local submission and opens today's version. It leaves any saved change in place.

The editor counts unsaved fields across the profile and exchange rate. **Reload profile** and links to another workspace ask you to review those changes. Choose **Keep editing** or press Escape to stay. If you leave during a save, check the effective version and audit history when you return. Closing the tab can also trigger a browser warning.

#### Set an exchange rate

In **Organization Profile**, choose the legal entity, enter a three-letter source currency and select the rate date. Choose **Inspect rate**. Check the currency pair and enter how many units of the base currency equal one unit of the source currency. Include the source reference and reason. Select **Save rate** or **Save rate revision**. Open **Rate history** to compare earlier entries.

The currency and date stay fixed while you edit. To start over, choose **Discard edits…** and confirm **Discard rate edits**. Your separate profile changes remain. If a preview reports a changed rate, check your entry before discarding it and inspecting again. Leaving the workspace or reloading the profile lets you review changes to both sections together.

If the save is uncertain, choose **Check saved rate**. Verify who recorded a matching rate in the audit history. Use **Retry original request** only when offered. If the pair or revision has changed, review the differences before discarding the submission. To preview a conversion, select decimal places and a rounding rule. Previewing leaves the saved rate unchanged.

#### Publish terminology

In **Governance Settings**, open **Edit terminology**. Use **People and roles**, **Organization** or **Work and delivery** to jump to a group. Each term has a fixed key, a singular label, a plural label and optional help text. **Draft preview** shows examples of how the wording will appear.

Choose **Publication** to review the effective date. Open **Compare changes** to check the loaded value and draft for each changed field, then select **Save terminology**. These labels apply across the organization. Saving on the same date replaces that version. A future version becomes visible after navigation or reload on or after its effective date.

If you reload or leave with edits in progress, review the changed fields. Select **Keep editing** or press Escape to stay. Discarding local edits does not cancel a submitted change.

If a save cannot be confirmed, select **Check saved terminology** to read the submitted date, even for a future change. Review any fields that differ. Check the audit history to confirm who published the version. **Discard and reload current terms** returns to the labels in effect today.

#### Save business rules

**Save Changes** and **Save business rules** submit the same deployment-wide settings. They affect every organization and legal entity.

Enter a value in every numeric field. Clearing a threshold leaves it blank. Type **0** to set it to zero. Expected weekly hours must be between 1 and 168. Fractional values are allowed. If a comparison shows **Not entered**, you can keep the blank in your draft and complete it before saving.

For the native percentage forecast, keep the balanced floor between the bench threshold and the over-allocation trigger. Equal limits are allowed. **Block Over-allocation** checks overlapping active assignments against 100% even if you change the reporting trigger.

- If another administrator saved first, compare both versions. Choose a value for each conflicting field. **Merge into draft** updates only the form. Review and save the merged draft separately.
- If a reply is interrupted, check the saved values. Choose **Reload current rules** if the read failed. When they match your proposal, **Use verified rules** accepts that read without a second write. Check the deployment audit entry to identify the writer.
- If you edited the form while saving, review and save the newer edits separately. Reopen Administration after changing account, role or scope.
- To check another section, use the links at the top of Administration. To stay after selecting another page, choose **Keep editing** or press Escape. **Discard edits and leave** removes the local draft and opens the selected page. A save already sent can still finish.
- Save before switching workspace or signing out. A browser may warn you when you reload or close a tab. Unsaved rules cannot be recovered after leaving.

#### Review access changes

Open **Permission Settings** with the active Admin role and permission-management access. On a phone, select **Role to review**. Compare the target and permission key with the current role and individual exceptions. A role default affects everyone using that role across the deployment. An individual grant supplements that user's role.

In **Access Preview**, compare the account, organization and legal entity, then choose the directly assigned role to inspect. **Refresh preview** reads the effective permissions again. A key can appear here even when the role matrix cannot edit it. If a check fails, choose **Retry preview**. A failed read does not mean the account has no permissions.

To enable a commercial action, choose **Commercial** in the role matrix and search by action or permission key. Review the affected role carefully. Enabling a role permission affects everyone using it across the deployment. For an individual exception, select the account and use **Extra permission to grant**. Read the action description and exact key before confirming. Check the result in **Access Preview**. Removing an extra grant leaves any permission supplied by the role in place. Workflow approvals and record access rules still apply.

Choose **Keep unchanged** or press Escape to cancel. Choose **Confirm change** once to apply the change. If the response is interrupted, read the current matrix or user exceptions and check the corresponding audit entry before acting again. Confirming an existing individual permission preserves its original grantor.

See [business rule recovery](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-deployment-business-rules), [permission changes](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-permission-changes) and [UTC profile checks](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-utc-profile-dates).

Switching roles records the previous and selected roles before the browser receives the new session. If the audit write fails, retry the switch once the audit database is available.

### Verify sign-in and end sessions

In production open your organization's workspace address and select **Continue with Microsoft Entra**. Use your named work account. If sign-in is unavailable, select **Try again**. Contact your administrator if it remains unavailable. The workspace does not ask you to enter a local password on this page.

Microsoft Entra sign-in issues the session cookie after the identity link, login event and audit record commit together. If persistence fails, start a fresh sign-in after service recovers.

Current-session logout and absolute expiry have PostgreSQL and browser coverage. When a named deployment operator changes the configured session lifetime, PostgreSQL records the operator and the previous and new durations. [Session policy checks](../../tests/session-policy-postgres-smoke.mjs) · [Operator procedure](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#configuring-session-lifetime)

Migration `057c_wos04_shared_auth_throttle` stores expiring login counters in the buyer database. API replicas share the per-IP and per-input limits, including the Entra callback limit. Apply migrations before switching traffic, drain old API processes, and configure identical limits and trusted proxy settings on all replicas. Counters start empty on first upgrade. Storage failure returns HTTP 503 before authentication. Reverting to the previous application restores process-local counters and its readiness check rejects the newer migration ledger. Prefer forward correction and retain the migration.

Production Compose accepts `API_SESSION_TTL_HOURS` in hours, including fractions. The default is eight hours. Production startup, readiness and sign-in require the configured duration to match the audited database value. On upgrade, a named database operator must record the current lifetime before starting the new API. [Operations runbook](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#configuring-session-lifetime)

A designated database incident responder can revoke all application sessions for one account. The next sign-in starts a new generation. See the [account revocation procedure](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#revoking-all-sessions-for-an-account).

The production identity rehearsal exercises Entra administration with a synthetic provider. It checks that a module suspension takes effect in an existing session and that an authorized administrator can restore access from the latest revision.

### Connect Teams and configure intake

Microsoft Graph Teams notifications use the employee’s current linked Teams account. Pending, disabled or missing links produce a failed Teams attempt in delivery history. When a link specifies a tenant, it must match the configured Graph tenant.

After creating and sending a Teams action link, the sender can see whether Graph accepted it, the attempt failed, or the mock provider simulated delivery. The integration event and audit record retain the outcome with the notification ID.

#### Configure CSV worklog intake

Integration administrators can see whether CSV worklog intake is available and the outcome, error count and time of the latest versioned apply receipt in their selected legal entity. Set `WORKLOG_IMPORT_PROVIDER=disabled` in the API environment and restart the API to stop new intake. Unset the variable or set it to `csv` and restart to resume. A retry with the original key and payload can retrieve a previously committed versioned receipt while intake is disabled.

For a Compose deployment, edit `.env.production` and run `docker compose --env-file .env.production up -d --no-deps app` to apply the new setting to the app container. Check the displayed provider state after it starts. An empty or unrecognized value keeps new intake closed.

### Monitor deliveries and API health

Buyer operations can run `npm run --silent ops:delivery-health` to check pending invoice alerts, their oldest age and recent delivery failures. [Delivery monitoring and database grants](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#delivery-monitoring)

Run `npm run --silent ops:commercial-risk-health` for pending, due and retrying fixed-fee, purchase-order, retainer and service-margin notices. [Commercial notice monitoring](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#commercial-notice-monitoring)

Production API replicas emit one JSON traffic summary per minute for monitoring request volume, failures and latency. See [API traffic monitoring](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#api-traffic-monitoring) for alert ownership and aggregation.

During a managed stop, the API finishes accepted requests and active worker runs before closing its database connections. [Stopping a replica](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#stopping-a-replica)

### Verify the release and restore data

The application build and runtime share an immutable Node image. CI and buyer Compose use the same pinned PostgreSQL image. CI retains the tested production image, its checksums and runtime package inventories for seven days. [Container verification and handover](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verifying-the-tested-container)

For a full verification run, GitHub starts the PostgreSQL/API checks and the browser journeys on independent runners. The release job builds and tests the container after the required jobs succeed. Use the final validation result and the full-history secret scan when reviewing a revision. [CI and release evidence](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#ci-for-progress-updates)

Run `npm run test:standard-profile` on a disposable loopback PostgreSQL instance to measure timesheet reads, draft saves, submissions, independent direct-manager approvals, two-stage approvals and utilization reports. Each measured wave issues 75 concurrent authenticated requests. The [performance runbook](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#standard-profile-api-performance) explains the dataset, thresholds and deployment evidence.

Run `npm run test:restore` with a disposable loopback PostgreSQL database and matching PostgreSQL client tools to exercise archive recovery, commercial data integrity and scoped API access. See the [backup and restore procedure](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#backup-and-restore).

Release CI restores a populated retainer invoice and its applied credit into a fresh database, verifies both signed amounts and receipts, and records recovery timings in the workflow summary. See the [recovery runbook](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#backup-and-restore). An 082p backup can also be recovered when its source database is unavailable. The [recovery runbook](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#backup-and-restore) includes the transactional restore command and verification steps.

[Back to tasks](#working-in-workos)
