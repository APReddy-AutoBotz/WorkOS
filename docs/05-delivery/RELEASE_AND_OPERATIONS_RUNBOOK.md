# WorkOS Release and Operations Runbook

## Check draft client and owner search

Run `npm run test:commercial-drafting-service` and `npm run test:commercial-drafting-journey` with the isolated PostgreSQL and Chromium test configuration. With over 200 clients and workers, use **Find client** and the owner search on a new engagement. Page through duplicate names, check the code or record reference, and reload the saved drafts to confirm both links. Check that removing workforce viewing access prevents searching by employee code. Removing contract management access must deny the search.

If search fails, retry from the first page. Check the active role and legal entity before attempting another save. Release the API before the client. Revert the frontend first to return to the initial dropdowns. No schema changes or data rollback are required. Existing drafts retain their recorded links.

## Recover an unconfirmed reviewer transfer

In Approvals Inbox, reload the current work approval and read its reassignment history. If the transfer is already recorded or the stage has ended, stop. Otherwise select **Inspect pending stage reviewer**. A reviewer who has regained authority needs no replacement. Only choose a replacement and enter a new reason if the fresh inspection still permits it.

During acceptance, restore the original reviewer’s scope between inspection and save. Verify a conflict, no stale assessment or selection and a fresh inspection by keyboard. Reverting the UI change restores the prior recovery message and stale form. Server decisions and history are unchanged.

## Check a returned work week

Return a week containing work on multiple days. As the employee, open that week in daily mode. Confirm the feedback appears before history. In **Choose a day to review**, use the arrow keys to select a different date. The counts refer to entries with hour shortcuts. Select a shortcut and check focus on the matching hours. Check that **Work date** follows the selection in both directions.

Leave invalid hours on one day and switch dates. Confirm submission stays disabled and returning to that day restores the text. Check that switching dates records no save or decision. Correct the values, resubmit and check both submissions in history. Reverting the frontend restores the previous date picker without changing records, policy or approvals.

## Check a draft work approval route

Load the policy, then use the saved version as a draft when changing coverage. Search by worker name or code. Search covers loaded workers only. Load further pages to reconcile any outstanding selections. Clear the search and choose **Selected only** to inspect the draft. Review additions, retained workers and removals before recording the version. Investigate unavailable workers before explicitly removing them. Confirm the empty selection only when intentionally disabling staged coverage for future submissions.

Verify both a project week and an internal week for each proposed reviewer route. Reverting the client restores the previous picker. It cannot undo an adopted policy. Use a later effective version for any correction.

## Check an interrupted work decision

In Approvals Inbox, choose **Check decision history** after an unconfirmed work decision. If the read fails, repeat the check. A recorded result identifies the saved stage and decision. If no match appears, inspect the current reviewer, pending stage and history before acting. After navigation or a scope change, reopen the approval and inspect its history manually.

Verify a lost acknowledgement with one recorded transition, then verify a stale attempt against another reviewer's decision. Neither check should send another decision. Restoring the prior client keeps the audit trail and manual history lookup.

## Check retained work on small screens

Inspect a pending week in the approvals inbox and in batch review. Check that each date stays intact and the note and references belong to the same entry at phone width. Widen the panel and compare the table against the same submission. If any evidence is unreadable, pause the decision and verify it on a wider screen. Restore the previous client if needed. This display change requires no database rollback.

## Review submitted and approved hours

For work saved without a category, verify “No category recorded” in Week details, the approval view and retained submissions. A saved code without a matching snapshot should show its code without asking the reader to save. A recorded snapshot keeps its label and classification. Do not backfill old work to change the display. Restore the previous frontend to roll back the wording.

In an isolated employee session, submit a week with a reference and a safe evidence link. Open Week details with Enter. Check the seven totals, exact hours, notes and evidence against the saved work. Collapse with Space. Repeat after approval and verify that changing views sends no timesheet writes. Check at 320 pixels and desktop width. No save, delete or edit controls should appear for either status. A returned week must still allow correction. If a regression hides evidence, restore the previous web build and verify the same saved week without resubmitting it. On the weekly closing date, run `npm run test:actual-work-journey` against a disposable database. After approval the employee should see the corrected 1.5h entry and a 6.5h total in both views. On other dates this journey edits a separate open draft.

## Recover a refused work approval route

Ask the employee to choose **Save Draft** and check for confirmation. Before retrying submission, verify each reviewer's active account, held role, inbox access and scope for the worker. A project manager stage requires a project that reviewer manages in the submitted week. Include an internal-only week in the pilot. If the route cannot cover that week, have the policy owner review the routing. Keep the actual work unchanged.

Run `npm run test:work-approval-journey` in the disposable browser database. Check a missing second reviewer and missing reviewer permissions, a manual draft save and a successful submission after recovery. A service failure must still require a reload. To roll back, restore the previous client after employees have saved drafts. No schema or permission change is required.

## Verify an assignment across a project hold

In a disposable database, run `npm run test:work-assignment-policy`, `npm run test:work-assignment-postgres` and `npm run test:work-assignment-journey`. If the check spans midnight UTC, compare the original work date with the hold event's UTC date. The earlier work keeps its original references. A direct assignment on the hold date must return HTTP 422 with `WORK_LIFECYCLE_INACTIVE`. The import preview must have zero valid rows and the browser must display the refusal. A successful write on the hold date is a failure even if the work was submitted on a different day.

Reverting the test and guidance requires no migration or change to existing assignments.

## Verify a portfolio export across midnight

For a portfolio with aging enabled, preview the report before midnight UTC and request the CSV after the date changes. Expect a stale report warning and no file. Reload the same scope, dates and sources. Compare control totals by currency and check whether another day has brought any items past the threshold. Review changes before requesting a new export.

In a disposable database, run `node tests/billing-reconciliation-postgres-smoke.mjs`. The simulated audit failure must still return HTTP 503 with no CSV or export audit record. A same-day conflict or a second stale response fails this check. Reverting this test and guidance requires no database changes.

## Recover an open workspace after a release

Before switching builds, keep a signed-in dashboard tab open. After switching, follow **Review data quality** in that tab and open the report in a fresh tab. Repeat in the rollback direction. Serve the target build's entry document and retain the previous build's immutable scripts and styles while older tabs are active. Check that a missing script returns a failure instead of the application document.

If the browser cannot load a page module, check connectivity and choose **Reload page**. This fetches the current page again and can discard unsaved input. Check the saved status of any recent submission before attempting it again. If the problem persists, return to the dashboard and report the affected workspace and time without copying sign-in links or private parameters. Check the deployed asset inventory and restore the previous web build with its matching assets if necessary. No database rollback is required for this UI change.

## Review Data Quality exceptions

For a possible demo record, confirm its purpose and review access and ownership before handover. Retain audit history. An exception alone does not authorize replacing an account. Use the filtered report and an authorized CSV to verify that the guidance matches. During a staged upgrade the hosted report and CSV use the server revision. Reverting this guidance changes only the suggested actions and requires no data migration.

Open **Review data quality** on the dashboard and compare open exceptions, employee count and confidence. A worker can have multiple issues. Check the impact and owner of each type. A missing Teams link concerns Teams delivery. Verify sign-in separately. Confirm whether a missing manager is an intentional reporting root before editing hierarchy.

With more than 25 matches, use **Rows per page** and the page buttons. Check the displayed range after resizing. Use **Back to filters and pages** after a long list. A filter or refresh restarts the review at page one. A later read can reflect a changed population. If records have disappeared, return to the first page and refresh. If the workspace changes, reload in the intended scope.

For an authorized export, reconcile the CSV against all current matches for the selected issue type across pages. Account for changes since the displayed snapshot. Reverting the frontend restores the prior page size without changing report data, scope or export records.

## Portfolio controls on narrow screens

Deploy the API before the frontend. Older readers omit the optional summary parameter. Roll back the frontend first if necessary. No migration or grant is required.

Check gross charges, signed credits and net by source and currency. An equal credit and charge should remain visible even when the net is zero. A reservation does not imply confirmation. Manual confirmation does not establish payment. Open **Control totals and register states** to inspect the evidence. Exceptions open the controls automatically and suppress the balance summary.

Check a single day and a period spanning two years. Confirm the heading reflects the eligibility dates and the snapshot time shows UTC. Both export fields must explain the reason requirement. With valid controls and permission, two characters surrounded by spaces keep the download disabled. Three characters enable it. Clearing the field disables it again.

In **Billing reconciliation**, load the portfolio for the eligible dates and sources. In a narrow panel, read each control with its native amount and observed count. For combined reports, match the source and currency before comparing counts. Expected counts, exceptions and base equivalents appear where supplied. The same lines can appear at multiple stages. Do not sum the control rows.

Select **Use wide table** to compare columns. With a keyboard, press Space on the checkbox, then Tab to the table and use the arrow keys to scroll. Changing the view keeps the inspected data and requires no new export. Review effective report export permissions, including role defaults, before assigning commercial views. Rolling back the frontend restores the scrolling table without changing stored evidence or permissions.

## Routing review

In **Approvals Inbox**, load the approval policy configuration. Choose a UTC date on or after today and strictly after the latest saved version, including a scheduled version. The submission date determines the route. Existing submissions keep their original route.

Check **Routing review** before recording. Compare added, retained and removed workers against the latest saved version, even when starting from an older draft. Expand the lists to check names and codes. Load additional workers and accounts if needed. An empty selection explicitly confirmed for the new version stops new submissions from entering staged review under that version. Check ordinary worklog approvals separately.

Verify the order, roles, time allowed and actual reviewer relationships. The preview cannot establish that a reviewer can sign in or decide a particular submission. Confirm independent access before activation. After saving, reload and inspect the retained version. To correct routing, record a later version. Rolling back the UI leaves saved policies and existing decisions intact.

## Approval result checks

In **Approvals Inbox**, confirm the active role and legal entity. Choose **Load approval policy configuration** to check saved routing before drafting. Reloading clears unsaved configuration edits. Counts cover loaded pages only. Review each effective date and worker selection. Listing a stage account grants no decision rights.

Choose **Load governed work approvals** to read routed submissions, including retained history. An empty result applies only to this scope. Check ordinary worklog approvals separately. Opening one reference replaces the list with the current record. Reload the list to return.

If access or a source cannot be confirmed, check the account and scope and repeat the read. After an uncertain write, inspect the saved versions or reload the instance and verify its history before considering another action. Rolling back the frontend leaves policies, decisions and audit history intact.

## Catalog review and recovery

In **Work capture policy**, confirm the selected legal entity and read **Saved catalogs**. A scheduled version may start after the current week. Under **New catalog version**, choose an action and an open weekly start. Copy the latest enabled definitions or enter the complete replacement. Check each code, work context, eligibility rule and utilization choice. Supply a reason and choose **Review catalog**. Check the date and the full list, including inactive definitions. Turning categories off saves an empty catalog. **Edit draft** returns without writing. Reloading or paging history clears the draft.

Choose **Save catalog** once. Reload categories to confirm the new date, reason and definitions. If the response was interrupted or scope changed, verify the intended entity and reload before considering another save. Check the audit trail. A correction requires a new version at a later open weekly start. Preserve catalog history and recorded work. The previous frontend can read these versions against the same API and migration 059.

## Forecast capacity reads

Compare one-, two- and three-month governed worker forecasts with the same data and actor. For a percentage assignment and complete capacity sources, expect one profile query per calculation. No inputs are reused between requests. Compare checkpoint source tokens and the period load with the previous version, including a profile change, holiday and approved absence. The original full assignment ranges still apply for fixed hours. A source cap on the period requires separate checkpoint reads.

Measure initial report time separately under the Standard workload. SQL counts alone cannot establish the five-second target. Roll back by restoring the previous server image. No schema or grant change is required.

## Capacity coverage in actual utilization

In Actual Utilization, choose **Use governed period**, load workers and select a worker and a completed period. Open **Daily work and capacity**. For dates marked **No capacity profile**, compare the dates with the retained profile versions under the worker’s capacity in the scoped directory. Standard weekly hours on a resource do not establish historical capacity.

An uncovered date makes utilization unavailable for the period. If coverage starts on the second of two dates, expect one uncovered day. Repeat with a fully covered period and check calendars, leave and any unresolved work. Preserve the original effective dates. A resolved period with zero eligible hours is **Not applicable**. With positive capacity and zero included hours, the result can be 0%.

Use **Calculation and source details** to compare a retained calculation with its original evidence. Reopening a retained result does not recompute it. Changing the selected dates must clear the current result. This presentation change needs no migration or permission changes. Restore the previous frontend bundle to roll back.

## Employee utilization guidance

In employee self-service, compare “My utilization” with Overview and Work & Utilization. Verify the week, known hours and any explanation. A failed read or change of organization must clear the old figures and guidance. Refresh after confirming the current scope.

Compare the same employee and seven dates in the governed actual work report. Included, excluded and unverified hours should account for all approved hours. With 40 eligible hours, 16 hours of included training and 24 hours of excluded client work, expect 40% employee utilization. If all 40 hours are non-billable and the employee has positive expected hours, their billable share is 0%. Check the individual row before comparing a portfolio average. Unverified hours must stay separate from category exclusions. If the source limit prevents reconciliation, expect no approved breakdown.

If a week is unavailable, check the category retained with each approved entry, its approval evidence and the capacity profile and calendar covering all seven dates. Operations uses approved billable hours and expected weekly hours. Employee self-service uses approved hours included by category and eligible available capacity. The two percentages can legitimately differ.

Keep existing approvals intact. Confirm the buyer’s inclusion rules before adopting a catalog on an open weekly boundary. Verify capacity coverage from the start of that week, then repeat the check after approval and the UTC week end. This display change needs no new grants or migration. Restore the previous frontend bundle to roll it back.

## Billing reconciliation display

If a time and materials portfolio search returns no items for the service week, load the same engagement under **Engagement reconciliation**. Find the item under **Item lineage** and use its **Eligibility date** for both portfolio dates. Select **Time and materials** and reload. Compare the control totals for all visible items eligible that day. A work date and a billing eligibility date can fall in different weeks. Changing these filters never reserves an item or changes an approval.

Follow the same invoice from draft through independent review, export and manual billing confirmation. Compare its lines and total against reconciliation, then reopen the receipt on a phone. Check that a one-decimal USD total such as 125.1 reads USD 125.10 throughout. For a correction, also verify the sign and currency against the original charge. Compare the downloaded bytes with the retained artifact digest. Use the server amounts for verification and leave the original CSV, rates and calculation evidence intact. A manual confirmation does not verify payment.

If a download reports that billing records changed, both reports have been cleared. Use the focused load button to fetch the latest figures for the selected filters. Check the original charge, any credits and the confirmed total before entering a new reason. The rejected request produces no file. For an uncertain or previously recorded export, check report audit history before requesting another download. Restoring the prior client leaves server checks intact but requires operators to discard both old reports manually.

In Commercial Drafting, load billing reconciliation for an authorized engagement. Compare the visible control totals, boundary amounts and item lineage in the same currency. Native amounts use the currency's usual decimal places and keep every additional significant digit. For example, USD 250.3 displays as USD 250.30 and GBP 100.025 stays GBP 100.025. Organization base equivalents retain the selected conversion precision. Check the source records and report date if amounts differ after accounting for trailing zeros.

In an isolated session, load both billing reports and fill both export reasons. Withdraw invoice export view access and request either report again. Confirm both results and download controls disappear. Use **Refresh my access** from the account menu to update navigation. Repeat with each CSV action. After authorized access returns, load both reports again and check that the reasons are blank. For an interrupted export, check the audit history before retrying.

Verify the controls at desktop and phone widths. Confirm that the audited CSV retains the server values and remains available only to authorized reviewers. This presentation change requires no grants or migrations. Restore the preceding frontend bundle to roll it back.

Load an authorized fixed-fee, retainer or managed-service engagement at 320 and 375 pixels. Compare currency, state, charge and credit counts, signed amounts and exceptions with the desktop view. Use Space on each wide-table checkbox. Check that it changes only that section. Verify the earlier frontend bundle restores the table layout without changing records.

## Commercial policy setup failures

When a policy editor reports that validation is unavailable, record the operation ID and ask the deployment administrator to check the database configuration. The HTTP 503 code `POLICY_VALIDATION_UNAVAILABLE` identifies a refusal before publication. Keep the entered terms and reload the policy after the configuration is verified. For reviewed valuations, reload the proposal and verify its current approval and effective policy before publishing.

Find the corresponding `POLICY_VALIDATION_DENIED_` entry in the protected server log. Compare the named validator's signature, owner, definition and execution rights with the installed migration and the approved runtime role. Check the application database and legal entity. A missing function or ledger mismatch requires deployment investigation. Keep changes to database access separately authorized. Do not grant broad function access or elevate the end user.

An interrupted request or any other HTTP 503 can have an unknown outcome. Read the original receipt or review history before trying again. A stale policy conflict still requires a fresh read of the latest revision. To roll back, restore the previous application build. This change adds no migration or database grant. The earlier build may describe a validator permission failure as a conflict.

## Verify milestone invoice eligibility

Before migration 244, capture a consistent backup and the definition, owner and grants of `public.milestone_invoice_item_current(invoice_draft_batches,uuid,uuid,text)`. Apply the release with `npm run api:migrate` in the approved migration window. Confirm the same signature, owner and grants, stable volatility and caller rights. Existing invoices and approval records require no rewrite.

Use disposable PostgreSQL and Chromium for `node tests/milestone-amended-billing-postgres-smoke.mjs` and `node tests/milestone-invoice-postgres-smoke.mjs`. Verify original and amended evidence through export, concurrent permission withdrawal and recovery. For performance comparisons use the same number of lines, review stages and notice recipients. Compare export and confirmation times separately. Retain every visibility check.

If validation fails, pause affected invoice actions and reconcile existing artifacts before retrying. Reverting the application alone leaves the new function installed. Use a reviewed forward migration restoring the captured SQL definition, verify permissions and rerun the checks. Keep the migration ledger intact. Use full backup recovery only with reconciliation of intervening writes.

## Verify milestone draft access

Run `node tests/milestone-invoice-source-smoke.mjs` to check the same single milestone permission lookup at 0, 1 and 101 retained lines. Run `node tests/milestone-invoice-postgres-smoke.mjs` with disposable PostgreSQL and the locked browser. Removing a separate reader's milestone view access must deny inspection of both empty and populated drafts. Keep the owner's authority intact. Restoring a lost permission does not erase a recorded ownership loss.

When diagnosing slow reservations, compare authority query counts separately from end-to-end response times. The incoming item still requires its own check. Roll back by restoring the preceding server build. No database changes or new grants are needed.

## Invoice draft read recovery

Use **Load drafts and available items** after a failed register read. An empty draft list describes what the current account can see. It says nothing about the number of unbilled items. If inspection loses the draft, reload before choosing again. If access changes, verify the active role, legal entity, permissions and worker scope before reloading. Avoid expanding the reviewer’s role to make a draft visible.

After a lost write response, keep the request ID and use **Read original invoice draft receipt**. If that read fails, check the same receipt again. Do not submit another creation, reservation or cancellation while the first result is uncertain.

Run `node tests/invoice-draft-journey-browser-smoke.mjs` with a disposable test database and the locked Chromium build. Verify a failed register read offers reload, an unavailable inspection removes the old selection, and failed receipt lookup retains recovery without a second write. To roll back the guidance, revert the UI change through review and rebuild. Preserve all batches and receipts.

## Late organization labels

Run `npm run test:standard-profile-browser` with a disposable PostgreSQL database and the locked browser. Hold the organization terminology response while selecting daily entry without saving or filtering Data Quality. Release the labels and verify the navigation text changes while the choice and focus remain. Expect one settings read and only the initial and filtered report requests. Confirm a real scope switch still clears prior state in the capture and report journeys.

To roll back, revert this frontend change and rebuild. The previous layout can discard in-progress selections on a late label refresh. There is no database change.

## Returned work navigation

1. Submit a synthetic week with hours on multiple days. Have a separate reviewer send it back with a reason. Reload as the employee and verify the reason and day, project, entry number and hours for each populated cell in view.
2. At 320, 768 and 1440 pixels, use Enter and pointer activation to focus the matching hours field. Enter 25 hours and check that the shortcut flags the invalid value and submission stays blocked. Change views and verify the draft survives, visible numbers match the grid and navigation issues no write.
3. Correct the draft and resubmit. Check that the shortcuts disappear and both the original decision and the corrected submission remain in history.

To roll back, revert this UI change and rebuild the frontend. Preserve all work and approval records. No migration, permission change or data repair is needed.

## Data Quality read recovery

Run `node tests/data-quality-export-browser-smoke.mjs` with a disposable test database and the locked browser installed. With an issue type selected, delay the report read. Verify **Stop waiting** appears after five seconds, the page ends the wait after one minute and **Reload report** restores the filter. A late response must never replace newer results. Switching workspace clears the previous selection. No score, rows or download should be available before verification.

Stopping the browser read does not guarantee that a running database query has ended. Investigate repeated delays using service readiness and request timings. Never retry an audited export automatically. Revert the report change through review and rebuild the frontend if needed. No database rollback is required.

## Verify draft feedback

Use a synthetic employee in an open reporting week. In compact Day at phone width, edit hours and save. Confirm one status beside Save Draft without scrolling. Change an hour to an invalid quantity and verify that the saved message disappears and saving is disabled. Correct the value and repeat in Week. Dismiss the status by keyboard and reopen the week to check the stored amount.

If a save is refused or the result is uncertain, follow the displayed recovery instructions. Confirm the stored week before attempting another write. To roll back this presentation change, restore the previous frontend. No schema or data conversion is needed.

## Worklog setup

1. As a settings manager, select the intended legal entity and open Administration. Under Organization setup readiness, check Worklog entry separately from the checklist count. If verification fails, retry the read or check access and scope. Do not infer that modes are missing.
2. In a disposable entity with no version, follow **Set up worklog entry**. Choose the approved views, save once and reload to verify the new version. Following the link alone must never create a version. Daily and weekly entry share a weekly submission.
3. Reopen Administration and confirm the saved views. Test a separate employee submission and reviewer decision before acceptance. After an uncertain save, inspect the retained version and audit before any further action.

To roll back the UI, revert and rebuild the frontend. No schema or permission changes are involved. To restore previously enabled views, an authorized operator can append the prior selection. Preserve the history. An installation with no prior version cannot return to that state through the editor.

### Two tabs editing the same week

If **Saved week changed** appears, the server rejected that save. Check the hours, notes, references and billing selections in the local week. Choose **Reload work** and then **Stay on this week** to keep reviewing. **Discard and reload** replaces local edits for the entire week with the latest server version. Check which entries are already present before re-entering any missing work. No entries are merged or retried automatically.

An uncertain save or loss of access requires a fresh authorized read. Verify the saved week before retrying. To roll back the conflict view, restore the previous frontend. The server version check remains in force.

## Sign-in callback recovery

If the app cannot confirm the session within 12 seconds of opening the completion page, it returns to sign-in. The health check and session read share one deadline. A health check that takes eight seconds leaves about four seconds for the session read. Other backend checks retain their three-second limit. Leaving the completion page cancels the active request. A disconnected database or denied session still ends the attempt immediately.

Wait for the Microsoft sign-in link and start again. A timeout does not confirm server logout. For repeated timeouts compare the duration and status of `/api/health` and `/api/auth/me` with gateway timings. Distinguish these requests from the anonymous readiness and provider checks before sign-in. Never record cookies, callback parameters or response bodies.

Run `node tests/production-frontend-browser.mjs` against a local build. Confirm that timeout and navigation cancel either request, that a denied session shows the ordinary sign-in error and that a late response cannot populate the tab. The browser must neither restart Microsoft sign-in automatically nor offer local credentials. Roll back through a reviewed frontend release with the previous working API connection. No server, provider or database change is needed.

When a browser returns from Microsoft, HTTP 429 means the shared sign-in limit was reached. The page shows the wait from `Retry-After`. HTTP 503 from the login limiter means the security check could not complete. Wait for the indicated interval, choose **Back to sign-in** and start a fresh sign-in. Never refresh, copy or share the callback URL. Do not capture it in support screenshots or logs.

For a shared office network, check the effective login budgets and trusted proxy configuration before group testing. Multiple people can share one callback budget. Repeated attempts and server restarts do not release it early. For repeated 503 responses, check authentication pool capacity and PostgreSQL availability. Keep production fallback disabled.

The HTML page requires a top-level navigation with `Sec-Fetch-Mode: navigate`, `Sec-Fetch-Dest: document` and an HTML preference. Preserve these headers at ingress, the original status, `Retry-After`, `Cache-Control: no-store` and the response security headers. Other requests keep the JSON error. The page uses built-in colors without loading the organization profile. The return link goes to `/login` on the same origin.

Use `npm run test:persistent-auth-throttle` with disposable PostgreSQL. Run the packaged production identity journey with Chromium to check keyboard access, absence of a session cookie and the return link without a referrer. For rollback, restore the preceding server image on the same schema. No migration, grant, budget or provider change is required.

## Sign-in recovery

If one check reports a definitive refusal such as pending migrations or a disabled provider, the browser cancels the other pending check and offers **Try again** immediately. A cancelled request beside a refusal is expected. Investigate the refusal first. Once the service is ready, use **Try again** to run both checks again. Verify that the Microsoft link appears only after both succeed.

Run `node tests/production-frontend-browser.mjs` with the locked Playwright browser installed. The production sign-in page checks readiness and Microsoft configuration together. Each pair has an eight-second deadline. HTTP 502, HTTP 504 or a deadline expiry can trigger retries. The first two waits are three and eight seconds. The third wait is at most 16 seconds. If earlier checks were slow, the page shortens that wait to target a fourth pair 36 seconds from the start, always leaving at least three seconds after the third pair finishes.

For example, an immediate gateway refusal and two timeouts put the fourth check near 36 seconds. Three timeouts put it near 38 seconds. If the fourth pair still encounters a transient failure, the page schedules one last pair at the one-minute mark from the start of the sequence, allowing at least three seconds after the previous response. Browser scheduling may delay these checks.

Use **Check now** to run that last pair early. Confirm the timer cannot send another request afterwards. After five unsuccessful pairs the browser waits for **Try again**. A definitive refusal from either check ends the sequence immediately. Leaving the page cancels outstanding checks. The browser does not keep the host awake between visits.

Check that the status announces the retry count, that an invalid callback or explicit unready response stops automatic retries, and that keyboard activation of **Try again** starts a fresh sequence. A working pair should offer Microsoft sign-in without starting authentication. If failures recur, compare the proxy and direct readiness results, database connectivity, migration state and provider availability. Never enable local sign-in to recover production access.

For rollback, revert the sign-in change through review and publish the tested frontend at the next appropriate release. No migration, permission or provider configuration change is needed.

## Portfolio review

Use the buyer reconciliation and workspace search journeys in an isolated database. Check that zero staffing gaps show the portfolio scope and UTC date beside data confidence. A positive count must expose the scoped project links. Removing access must hide project names and show unavailable staffing. Select a region, verify the regional plan and directory links, then return to all regions. The global plan stays in the totals row. Check that weekly coverage and the source date still accompany the measured result.

At phone width open navigation and verify the signed-in name and sign-out action. On desktop check the header identity and sign-out with navigation expanded and collapsed. Keep the role recovery prompt available if a switch fails.

Review routine UI changes locally and group verified changes for a planned hosted UAT round. Check usage, source revision, backend compatibility and recovery evidence before publishing. If the layout regresses, revert the presentation change through review and rebuild. No data migration or access change is required.

## Verify workspace accents

In Record retention, check all five categories at phone and desktop widths. The minimum days, legal hold reference and effective review must stay together and remain readable without horizontal scrolling. No policy publication is needed.

When Notifications is enabled, check that the external delivery event selector and preference controls fit at 320 pixels. Use the notification diagnostics browser journey for synthetic delivery tests. Do not send live messages during a visual check.

### Check work approval notices

Use an isolated test deployment with the intended runtime permissions. Verify the notification module release separately from the account's inbox access. Keep outbound channels inactive. Submit, return, correct and resubmit a worklog, then complete both review stages. Compare the two reviewer notices for the first stage, the second reviewer's request and the worker's correction and completion notices with the retained transitions. Check an unrelated account at each step. The governed inbox reads multiple domains together, so a missing view or visibility helper can make the entire request fail. Treat a failed read as unavailable and investigate the denied dependency before changing any privileges.

At 320 pixels, open **Notice details** with Enter and match the original subject, source, recipient reasons and timestamp. Use **Mark as read**, reload and check for exactly one read audit, including after a repeated acknowledgement. No work decision should change. A full reload clears prior results. A failed reload must offer another read without claiming that no notices exist. Reverting the frontend restores the prior layout and leaves recorded acknowledgements intact.

In an isolated test deployment run the buyer reconciliation and workspace search browser journeys. At 320, 768 and 1440 pixels check all four portfolio labels against the primary accent and the figures against the heading accent. With a different validated primary color, confirm that the labels and icons follow it. Inspect selected navigation and focus with keyboard input, then collapse and reopen navigation. Keep approval, warning and failure states distinguishable by text.

Spot-check project and client totals, planning and allocation summaries, the weekly hours strip, audit tabs, administration links, report lenses, commercial navigation and invoice totals. Verify that labels wrap without hiding values. A narrow card may omit its decorative icon. Compare the same scope and period before and after deployment. If styling or navigation regresses, restore the previous verified frontend and matching service revision using the existing release procedure. No branding records, access rules or schema changes are required.

At 320 pixels, verify the employee actions wrap, the allocation worker selector stays in its panel and the approvals list precedes policy configuration. Long assignment tables scroll within the card. Verify each form still exposes the same actions for the same role.

## Verify client deployment

Use a working date covered by the legal entity calendar and adopted capacity profiles. Compare client hours with eligible daily capacity multiplied by the active assignment percentages. Check a smaller authorized scope and a fixed-hour assignment spanning approved leave. Record response time separately from query count. The PostgreSQL forecast test limits the percentage-only 100-person example to 16 report queries.

An unavailable result can indicate a missing effective capacity profile even when the organization checklist is complete. Check profile dates, calendars and assignment revisions before retrying. Preserve unknown hours as unavailable. If totals or scope differ after deployment, restore the previous server image and repeat the same date and scope checks. This change requires no data conversion.

## Check the API cache policy

Keep caching disabled for the entire production `/api` route at each proxy. Preserve the origin's `Cache-Control: no-store` header on successful, redirected and failed requests. Leave the separate caching rules for versioned static files intact.

Before enabling the pilot, compare headers at the origin and the public URL for sign-in configuration, a sign-in redirect without following it, an anonymous employee request and a signed-in profile. Repeat the profile request after logout without the cookie and require denial. Retain only route names, status codes and cache directives. Never record callback parameters, cookies or authorization URLs. On a mismatch, close the public API route, purge affected caches and check for exposure before reopening. Keep the proxy rule in place if rolling back the application.

## Verify a managed database at startup

For a dedicated PostgreSQL database, run the reviewed image's `node server/migrate.mjs` separately using the migration role during a write freeze. Protect the backup and validate the restore first. Complete the [pilot deployment checks](#verify-a-pilot-deployment), including the audited session lifetime. Use a session connection, verified TLS, a trusted CA and the expected database name. Confirm that `public` is the current application schema. Do not use the migration owner as the application login.

Set `WORKOS_STARTUP_SCHEMA=verify` on the hosted API. The running role needs read access to the migration ledger and the usual application permissions. This setting does not grant permissions, validate every table definition or disable the separate migration job. Compose still starts its migration service with the configured database URL. Use separate jobs and role-specific configuration for split credentials.

The API waits on the shared migration lock in a read-only transaction and verifies the exact packaged IDs and checksums. A missing, unknown, changed or unverified entry, wrong schema or lock timeout stops startup. Check the image digest, database target and migration job before retrying. Do not backfill historical checksums. Test a successful start with `node tests/production-identity-smoke.mjs --verify-hosted-schema` on disposable local PostgreSQL. Verify readiness and access denials again on the deployed URL.

Omitting the variable retains the existing `migrate` behavior. An explicit blank or unknown value is rejected. For rollback, suspend traffic and restore the last verified image and compatible database together. Keep the restricted role in place and resolve drift before resuming.

## Verify production sign-in

In a fresh tab without an opener, follow a link to Commercial Drafting, My Worklog, Worklog Approval, Approvals Inbox, Report Center or Data Quality. Sign in explicitly. Check that a permitted user reaches that workspace and an employee without commercial access is refused at Commercial Drafting. A user without an organization must see the scope gate. Verify the original tab independently. Do not copy credentials or role state between tabs.

Only a fixed workspace name is remembered for up to 15 minutes in the requesting tab. Filters, fragments and individual records are discarded. The existing Teams preview ID takes precedence on worklog links. A missing, expired or unrecognized hint falls back to the normal home route. If session confirmation fails or times out, choose Continue with Microsoft Entra again in the same tab. Check that no second sign-in starts automatically. The original 15-minute deadline still applies. A retry carries no Teams review ID. Reopen the original link after expiry or to resume a Teams review. Roll back the frontend as a unit to restore the previous home landing. No identity-provider, database or permission change is required.

On an unbranded deployment, check the default mark in a fresh tab, on the sign-in screen and in both navigation widths. Check light and dark browser chrome. Verify that a configured logo, compact mark and favicon each take precedence on their intended surface. Confirm the configured name fits a phone screen and is announced only once beside the image. If needed, restore the prior frontend bundle and refresh cached icons. No brand configuration or database changes are needed.

Build with `VITE_APP_MODE=production` as in the release image. If set, `APP_MODE` takes precedence during the frontend build and must agree. Use the registered HTTPS origin on desktop and mobile. The production page shows the configured brand and no username, password, role selector or test shortcuts. Only a ready database, current migrations, available identity discovery and an enabled Entra configuration with the exact callback origin permit the sign-in link. The link opens the fixed same-origin start route. The server remains responsible for authentication.

Run `node tests/production-frontend-browser.mjs` with Chromium in the test checkout. Check a mismatched callback, unexpected start route, unavailable provider, a successful retry, keyboard focus and a failed callback. Confirm `node tests/development-frontend-browser.mjs` still exercises local development access. On the deployed system verify the named-user redirect and callback separately. If the retry keeps failing, check [deployment readiness](#verify-a-pilot-deployment), public origin, Entra configuration, module release state and proxy behavior. Suspend access until resolved. Roll back the complete image and keep local login disabled.

When checking a cold start, record the sign-in link time separately from the result of `GET /api/organization-setup/login-brand`. If the first branding read returns HTTP 502 or 504, expect one additional read once readiness and Entra configuration have both passed. The link must remain usable while branding loads. Check that the configured name appears on recovery and the deployment defaults remain after a second failure. A denied branding read must not trigger another request. Do not change provider settings to address a branding timeout.

## Verify a pilot deployment

Use this sequence for a dedicated Compose project and database before admitting pilot users. Keep traffic and outbound delivery suspended. The commands below use Bash, the two release Compose files and a protected environment file. Use the same project name and environment throughout. Keep credentials, scope identifiers, responses and logs in restricted storage.

1. Complete the [pre-deployment checklist](#pre-deployment-checklist). Confirm the approved origin, target database, restore point, named database operator, ingress policy and maintenance window. Stop if the target is ambiguous. Use production runtime settings with local login disabled. Set `WORKOS_RELEASE_ENVIRONMENT` to the agreed `pilot`, `uat` or `staging` namespace. Changing this value on an existing deployment changes the module release scope.
2. Verify [source lineage](#verify-historical-import-results), [current source coverage](#verify-source-scan-coverage), the [integrated revision](#verify-an-integrated-candidate) and the [installed image](#verifying-the-tested-container). Set `WORKOS_RELEASE_IMAGE` to the verified local Docker image ID. Independently set `REVISION` to the full tested Git SHA, `SCOPE` to the expected namespace and `ORIGIN` to the exact HTTPS origin without a trailing slash. The command compares these values with the container configuration. It cannot establish image provenance by itself.
3. Start the database and run the controlled migration. Check the migration container's image ID and exit code before continuing.

```bash
set -eu
release() { docker compose --project-name "${PROJECT:?}" --env-file .env.production -f compose.yaml -f compose.release.yaml "$@"; }
release config --quiet
release up -d --wait db
release up --no-build --no-deps --exit-code-from migrate migrate
test "$(docker inspect --format '{{.Image}} {{.State.ExitCode}}' "$(release ps --all --quiet migrate)")" = "${WORKOS_RELEASE_IMAGE:?} 0"
```

4. A fresh database has **no session lifetime** after migration. The named operator must [register the agreed duration](#configuring-session-lifetime) once and verify the audit entry. On upgrade, compare the existing value. Never replace it automatically. Run the app image once without starting the listener. The read-only check requires the exact migration set, file checksums and configured session policy. Unknown, missing, changed or historically unverified checksums require investigation. Never manufacture checksums. Keep older deployments with unverified rows on hold for independent review.

```bash
release run --rm --no-deps -T app node server/pilot-check.mjs --before-start "${REVISION:?}" "${SCOPE:?}" "${ORIGIN:?}"
release up --no-build --no-deps --wait --wait-timeout 120 app
test "$(docker inspect --format '{{.Image}}' "$(release ps --quiet app)")" = "$WORKOS_RELEASE_IMAGE"
```

5. For each entity obtain the [protected approved inventory](#verify-the-approved-commercial-source-list) and its independently approved lowercase SHA-256 digest. Supply the exact bytes on stdin, including original line endings. Use a separate file and digest per scope. The replica must be able to reach its HTTPS origin through the managed proxy with normal certificate verification. Repeat for every replica if running more than one. Keep a separate external vantage point for client access and identity testing.

```bash
release exec -T app node server/pilot-check.mjs --running "$REVISION" "$SCOPE" "$ORIGIN" "${APPROVED_SHA256:?}" < "${INVENTORY_FILE:?}"
```

Exit 1 means unavailable evidence. The reported stage identifies where to investigate. Exit 2 means routing discrepancies and a hold. Exit 0 in running mode records a sample. It does not approve delivery or release. Verify the receipt's commit, scope, digest, counts and times against the change record. The routing, delivery and queue reads share a read-only repeatable snapshot. The listener and HTTPS origin must return uncached liveness, readiness and matching build and schema details, available identity discovery and HTTP 401 for anonymous employee access. No login or message is sent.

Compare the [monitoring sample](#delivery-monitoring) with agreed failure and queue thresholds and obtain delivery, named-user and [role evidence](#verify-pilot-invoice-read-access). Discovery alone cannot validate credentials. Retain the operator, UTC time, image IDs and decision separately. On any failed check keep sign-in and dispatch suspended, preserve evidence and follow [rollback guidance](#rollback-and-roll-forward). Removing this check requires equivalent manual evidence. There is no schema change.

## Verify an integrated candidate

Use this check for a squash on main while the GitHub evidence is available. Keep the [Gate C record](../00-control/engineering-candidate.json) unchanged. The release engineer prepares a separate JSON file in restricted storage with the same fields, `integration` set to `squash`, the numeric CI `attempt` and the reviewed `jobDigest`. Record the main push as `testedMerge`. Pin the downloaded ZIP, its artifact ID, length, SHA-256, expected image configuration digest and the record checksum in the independent handover log. Check that checksum before use.

For the digest, review the complete jobs response for the chosen main attempt. Confirm the two documentation scope steps skip on pushes and every other step succeeds. Use a trusted checkout, Node.js, Git and GitHub CLI with read access. Supply the reviewed numbers in place of the placeholders.

```sh
gh api --hostname github.com 'repos/APReddy-AutoBotz/WorkOS/actions/runs/<run>/attempts/<attempt>/jobs?per_page=100' > "../jobs.json"
node --input-type=module -e "import {readFileSync} from 'node:fs'; import {jobDigest} from './scripts/verify-acceptance-jobs.mjs'; console.log(jobDigest(JSON.parse(readFileSync('../jobs.json','utf8')).jobs))"
git fetch --no-tags origin 'refs/pull/<number>/head'
git fetch --no-tags origin '<testedMerge>'
node scripts/verify-integrated-candidate.mjs "<record.json>" "<artifact.zip>"
```

Use UTF-8 for the jobs file and keep it outside source control. Stop on any command failure. Check the returned revision, run, attempt and artifact ID against the log. The verifier reads the live pull, push workflow, thirteen jobs, integrated status and artifact metadata. It checks Git parents and trees and streams the local ZIP without extracting or running it. Compare the expected image configuration digest separately during [container verification](#verifying-the-tested-container).

If evidence expires or changes, hold promotion, retain the discrepancy and repeat verification with fully reviewed evidence. Reverting the tool leaves the hold in place. There is no schema change. Record real routing, monitoring, restore, identity, role UAT and Gate D decisions separately in the [buyer checklist](BUYER_HANDOVER_CHECKLIST.md).

## Verify workstream evidence

The [platform](../04-quality/WOS_03_ACCEPTANCE_REVIEW.md), [workforce](../04-quality/WOS_04_ACCEPTANCE_REVIEW.md) and [approval](../04-quality/WOS_05_ACCEPTANCE_REVIEW.md) reviews use one [main revision](https://github.com/APReddy-AutoBotz/WorkOS/commit/03060e8543a08739d739d852a6113b10d95c3d7f). Keep the [Finance archive](#check-the-engineering-archive) separate.

From a trusted checkout, fetch attempt one of the [integrated run](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/50349661469) using a read-only GitHub session. The example uses a POSIX shell. Keep the original result with the release evidence outside the repository.

```sh
EVIDENCE_DIRECTORY=$(mktemp -d) &&
printf '%s\n' "$EVIDENCE_DIRECTORY" &&
gh api 'repos/APReddy-AutoBotz/WorkOS/actions/runs/50349661469/attempts/1/jobs?per_page=100' > "$EVIDENCE_DIRECTORY/jobs.json" &&
node scripts/verify-acceptance-jobs.mjs "$EVIDENCE_DIRECTORY/jobs.json"
```

Require the pinned commit, all 13 jobs, the reviewed step names and outcomes and a successful result for each job or step cited in the three reviews. The two pull request scope steps are inapplicable on main. A failure, missing page or mismatched revision stops reconciliation. Inspect the affected assertions and the local browser measurements separately. This check cannot establish a buyer result or authorize a release.

For a new engineering decision, review the changed tests and job steps before replacing the references and digest together. If the check or evidence is wrong, withdraw the affected decision and revert the evidence update through review. Preserve earlier results for comparison. There is no database rollback.

## Verify integrated security evidence

Read the [release threat model](../02-architecture/SECURITY_ARCHITECTURE.md#release-threat-model) and [integrated security evidence](SECURITY_ACCEPTANCE_LEDGER.md#integrated-security-evidence) together. With authenticated read access to the private repository, use Bash to verify the retained run.

```bash
EVIDENCE_DIRECTORY=$(mktemp -d) &&
printf '%s\n' "$EVIDENCE_DIRECTORY" &&
gh api 'repos/APReddy-AutoBotz/WorkOS/actions/runs/50370389638/attempts/1/jobs?per_page=100' > "$EVIDENCE_DIRECTORY/security-jobs.json" &&
node scripts/verify-acceptance-jobs.mjs "$EVIDENCE_DIRECTORY/security-jobs.json" --security
```

Require commit `caf3d11399ac25ddd0b97455edbaba697f7e571c`, attempt one, all 13 jobs, the reviewed step digest and 35 successful step references. Keep this receipt separate from earlier workstream reviews. Inspect the actual assertions and deployment decisions before applying the evidence to a later build. If the record or test is wrong, withdraw the affected evidence and correct it through review. Preserve previous job responses and revocation records. No schema rollback is needed.

## Verify reporting and integration evidence

Review the [notification, reporting and leakage tables](../04-quality/WOS_07_ACCEPTANCE_REVIEW.md#reviewed-revision) against the source and results for `90ee20fc974183b92aa313d56368f120b128006b`. Use a read-only GitHub session and a POSIX shell. Save the original response outside the checkout.

```sh
EVIDENCE_DIRECTORY=$(mktemp -d) &&
gh api 'repos/APReddy-AutoBotz/WorkOS/actions/runs/50386267222/attempts/1/jobs?per_page=100' > "$EVIDENCE_DIRECTORY/reporting-jobs.json" &&
node scripts/verify-acceptance-jobs.mjs "$EVIDENCE_DIRECTORY/reporting-jobs.json" --reporting
```

Require 13 successful jobs, the reviewed step digest, 26 distinct successful steps, all 13 event and policy pairs, five reporting and integration groups and ten leakage signals. Check that each linked test ran under the cited parent step. The verifier checks the reviewed pairings and step results. It cannot infer which assertions ran inside a step. Repeat the review if any source, step or scope changes. If a citation is incorrect, withdraw the affected evidence and correct the record through review. Retain the original receipt. No database rollback is required.

## Verify historical import results

Use a restricted WorkOS clone containing the retained objects for [the original import](https://github.com/APReddy-AutoBotz/WorkOS/commit/590bc6a6d28ac185e4c4a0dd486649f3a8c9cc60). From the current checkout run `node scripts/verify-source-import.mjs`. The command reads local commercial Git objects only. Missing objects or a mismatch stop verification. Do not check out historical examples into a pilot. The original PR branch is outside the squash ancestry.

Confirm 125 additions, including 118 matching manifest results and seven named files beyond the manifest targets. Of the 118, 62 result hashes differ from their recorded source hashes. None of the additions match the 82 distinct excluded payloads. The three withdrawn employee rows must match the blocked fingerprints. Changed manifest, missing file, substitute result and extra path checks run in memory.

Run `npm run test:bootstrap-scan -- --self-test` and `node tests/import-template-smoke.mjs` on the proposed build. Withhold the package on a match or scan failure. Replace stale handover copies with the validated templates and repeat the checks. The retired-row check covers intact lines, including line-ending changes and surrounding whitespace, within the scanner roots. Edited or re-encoded records still require review.

Keep the historical content decision and reference write history open in [#3](https://github.com/APReddy-AutoBotz/WorkOS/issues/3). Neither matching bytes nor a read-only checkout proves both claims. A rollback must retain the distribution hold until equivalent manual checks pass. No data conversion is involved.

## Verify source scan coverage

From a complete, stable checkout, run `node scripts/scan-bootstrap.mjs --self-test` before `npm run build`. Retain the revision, exit status, file count, exclusion counts and frontend build result. The source check needs no reference repository or credentials. It reads the six declared trees plus named configuration, build and specification files. Each required tree must contain a regular file. Missing, unreadable, linked or unsupported inputs fail the check.

The scanner verifies the [import manifest](../00-control/SOURCE_IMPORT_MANIFEST.md) against its pinned SHA-256 and compares each scanned file with 93 exclusions covering 82 distinct hashes. It also compares Windows text after CRLF conversion to LF. Exact matches fail regardless of filename. Edited material, files outside the declared scope and historical access still need separate review. Retain the full-history secret scan and the built-asset checks.

On failure, restore missing inputs from the reviewed source, remove unexpected links from the proposed change or resolve the flagged content through review. Investigate any manifest change against [provenance](../../PROVENANCE.md) before changing a pin. A previous scanner can miss files. If a tooling rollback is necessary, hold release until coverage is verified. No database or runtime rollback is required.

## Verify scoped report discovery

Open Reports Center or Import / Export → Data Exports. Check the displayed organization and legal entity before downloading. Search and category choices narrow the list of authorized reports. They do not filter rows inside the CSV. Use the arrow keys to change category or Reset filters to return focus to search.

Run `npm run test:project-import-ui-browser` with the browser fixture server. Verify the category list omits inaccessible reports, the controls pause during a download, and an export receipt remains visible after filtering. Changing scope clears the filters and receipt. On an uncertain outcome check the original scope's export history before retrying. Reverting the catalog UI leaves export authorization, audit records and schema unchanged.

## Verify a native controller review

The controller recognizes two exact v1 receipt footers. The compact form ends without the follow-up help paragraph. Both require a fresh authenticated summary and receipt for the same revision. If a footer differs from both fixtures, hold the draft and follow step 3. To withdraw compact support, revert the compact template change through a reviewed PR. Existing compact receipts will then fail validation.

1. Run `node .github/scripts/test-workos-continuous-controller.cjs` from the reviewed checkout. Require a clean read-only controller validation run for changes to the controller, its policy or workflows.
2. Check the current head and base and the exact owner invocation in the [controller policy](../tasks/WOS-CONTINUOUS-CONTROLLER.md#merge-policy). Inspect the raw GitHub issue comments, including authenticated bot and app IDs, creation and edit times, full commit, both findings flags and the fresh receipt. Review unresolved threads and submitted reviews separately.
3. If the connector format changes, keep the draft blocked. Compare the raw trusted app output with the synthetic fixtures. Review and test any format change separately. Never replace a missing review with a copied receipt or a comment posted by the implementer.
4. Check all required jobs and aggregate status again. A valid code review conveys no Finance, production, Ready or merge permission. The controller rechecks the current head and base, exact owner command, review and checks before merging.
5. To roll back, revert the controller code, tests and workflow split together through a reviewed PR. Preserve GitHub evidence. The earlier controller will again refuse native review pairs. No application or database rollback is needed.

## Release evidence

The release record identifies the tested application from 17 December 2026. Preserve this revision even if later documentation or tooling changes land on main.

| Decision | Evidence | Open work |
| --- | --- | --- |
| Engineering integration | [Merged #839](https://github.com/APReddy-AutoBotz/WorkOS/pull/839), [source and archive identifiers](../00-control/engineering-candidate.json), [main CI archive](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/50108237914/artifacts/17142918344) | Repeat verification for any replacement build. |
| Commercial acceptance | [Gate C approved with limits](https://github.com/APReddy-AutoBotz/WorkOS/issues/8) on 18 December 2026 for `21c729c5` following the [Finance review](../04-quality/GATE_C_FINANCE_REVIEW.md#verify-the-selected-release) | Recheck affected controls after changes. Verify target locks, connections, restore and invoice reconciliation with a named recovery owner. |
| Buyer handover | Record a named buyer, environment, approved release tag, commit and digest in [#11](https://github.com/APReddy-AutoBotz/WorkOS/issues/11). | Assign the pilot and UAT owner. Complete the [buyer checklist](BUYER_HANDOVER_CHECKLIST.md) including role walkthroughs, restore and operational acceptance. |

### Check the engineering archive

[All 13 main jobs](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/50108237914) passed. GitHub scheduled archive expiration for 24 December 2026 at 17:14 UTC. Retain the ZIP and Actions receipt with restricted access. Compare the receipt to the pinned digest before using any copy. The [previous record](https://github.com/APReddy-AutoBotz/WorkOS/blob/21c729c5319557b68adf2c581559b3351ed1fbdd/docs/00-control/engineering-candidate.json) describes the earlier #833 proposal.

Use a trusted checkout. The first fetch makes the reviewed source available even after a squash. The second sets `FETCH_HEAD` to the tested main revision. Stop on any error or mismatch. Do not fetch again between that step and verification.

```sh
git fetch --no-tags origin refs/pull/839/head
git fetch --no-tags origin 21c729c5319557b68adf2c581559b3351ed1fbdd
node scripts/verify-release-baseline.mjs "<path-to-downloaded.zip>"
```

The verifier checks the pinned commit, raw parent list, common source tree, ZIP length and SHA-256. For a squash, the integrated commit has one parent, the exact base. For a conventional merge, both base and reviewed head must be parents in order. Unknown methods fail. The archive check reads the ZIP without extraction. Follow [container verification](#verifying-the-tested-container) for the separate image ID check.

The commercial build adds migrations 142–242. Rehearse a restore and upgrade with the target lock settings. A local PostgreSQL 16 replay with 20 connections and 400 KB shared buffers ran out of lock memory (53200). The replay used 100 connections and 128 MB with 64 locks per transaction after that failure. Check capacity on the target. Stop writes after failures, inspect the ledger and reconcile receipts before retrying. Restore a matching backup and compatible image for an incompatible schema. Never run an older migrator on an upgraded database. See [connection sizing and rehearsal settings](#verify-postgresql-connection-capacity).

### Reconcile a migration after an interruption

The runner reports each new `Applied migration` only after PostgreSQL confirms the whole transaction. An `already applied` line describes an existing ledger entry. A stopped process or lost connection can leave the outcome unknown even if no success lines appeared.

Keep writes paused and compare the installed migration IDs and checksums with the intended build using its verification mode. If the ledger still matches the previous release, investigate the failure before retrying the approved migration command. If it matches the new build, verify readiness, permissions and business totals before reopening access. For any other result, keep the service offline and investigate the discrepancy. Do not edit the ledger or start an older server against the upgraded schema.

### Reconcile invoice reservations

Run [the aggregate check](../../scripts/reconcile-invoice-occupancy.sql) against an isolated, fully migrated restore under a read-only operations account with visibility over every invoice record. Use a trusted search path. The check is for the deployment operator and has no application endpoint.

```sh
psql -X -v ON_ERROR_STOP=1 -f scripts/reconcile-invoice-occupancy.sql
```

Require exactly one result row with `consistent = t` and all five counts zero. Stop acceptance on a query error, incomplete visibility or any discrepancy. The query counts item versions repeated within one batch or across batches, missing or unexpected reservations and duplicate current reservations. It excludes retained lines only for a matching cancellation in the same organization and legal entity. Exported and confirmed lines remain occupied.

Preserve the original backup and ledger. Have Finance compare the affected memberships with register, approval, provider and CSV evidence in restricted review. Never select a winning duplicate automatically, delete history or retry an accepted export. Rehearse any approved correction on another restore, rerun the query and check signed totals by currency. This read-only diagnostic needs no database rollback. Revert the verifier, record, tests and linked release instructions together to recover the earlier verification procedure.

### Commercial tests at midnight UTC

The budget approval test retains a preview token tied to its UTC date. The retainer test checks a one-day period. The T&M billing test publishes a replacement policy for the same day. Each commercial drafting browser scenario uses a single open reporting day. Near midnight these suites can wait before seeding date-sensitive data in disposable PostgreSQL. The normal window is two minutes. The delegated timing variant and full browser scenarios reserve two additional minutes for the live deadline or browser interactions. The tests read PostgreSQL time again after waiting. All original checks still run.

Run `node --test tests/commercial-utc-window-smoke.mjs` for the boundary cases. With an isolated `WORKOS_TEST_DATABASE_URL`, run `node tests/budget-approval-postgres-smoke.mjs` and `npm run test:commercial-drafting-postgres`. Run `node tests/tm-billing-eligibility-postgres-smoke.mjs` and `npm run test:commercial-drafting-journey -- --restore-credit` with the matching PostgreSQL tools and Chromium. Check the policy conflict and retainer audit rollback assertions. If the database clock fails to advance, inspect the test database and runner clocks before repeating the check. To roll back the expanded coverage, revert the two new setup calls, the browser option and its boundary test together. Application clocks and data are unaffected.

## Verify the approval queue

Interrupt the refresh after a synthetic bulk decision. The previous queue should disappear. Use Check saved decisions twice in quick succession. Confirm a single scoped GET per group of up to 25 original IDs, with no new decision, export or audit mutation. The current status and original response should appear separately. A removed direct report must have no visible name or date. A conflicting or duplicate result should withhold the entire check. A scope change during a read must close the review.

For an interrupted check, verify the record and audit history before retrying. Reload approvals to start a fresh review. If the recovery panel needs rollback, restore the preceding queue and its tests together. Keep receipt validation and retained decisions in place.

Run `npm run test:timesheet-export-browser` and `npm run test:work-capture-role-journey` with Chromium and a disposable local PostgreSQL database in `WORKOS_TEST_DATABASE_URL`. At 320, 390, 768 and 1440 CSS pixels, open a submission with Enter. Check logged and billable hours against its entries. Escape closes the correction dialog without sending a decision. A correction needs a reason.

Before a bulk approval, check the count and expand the list of selected submissions. Inspect individual outcomes before retrying any failures. If a submission changed or a decision could not be confirmed, reload the queue and verify its status first. Revert the queue UI and its tests together if necessary. Existing approvals and audit history stay in place.

## Verify pilot invoice read access

Use a disposable environment for the automated rehearsal. Run the packaged production identity CI journey or build the frontend and run `npm run test:production-identity -- --rehearse-module-releases` with the isolated identity test prerequisites. The synthetic operator uses an active Project Manager assignment in the same browser session. The test fixture temporarily adds user grants and removes them before the next role switch.

For a buyer exercise, agree the expected access with Finance and the commercial owner first. Use named test accounts and authorized administration workflows. Keep authorization to prepare or export invoices separate from review.

1. Confirm protected reads are denied without commercial access. Verify that contract read and invoice draft view without T&M billing view do not open the invoice desk.
2. With all approved read permissions, check the returned actor, role and organization scope. Confirm both foreign organization and foreign entity reads fail. Attempted preparation must be denied and release administration must stay inaccessible.
3. After the approved withdrawal of invoice access, verify the server denies the next invoice read before refreshing permissions. After sign-in refresh, confirm contract review remains available and only the access-required message remains in the invoice section. Withdraw contract access and verify the protected deep link is denied.

Keep only operation references and outcomes in the restricted record. On divergence, stop the pilot, revoke temporary access and investigate the effective grants. Reverting the test cannot establish acceptance. No production permissions or schema change is required.

## Rehearse commercial read access

The production role rehearsal also opens Audit Trail and compares role changes with the recorded operation IDs. In the disposable database the account has a provider-mapped Admin role. Even with explicit commercial read permissions, that mapping alone cannot open the commercial workspace or invoice batches. Both paths check a current direct assignment to the active role.

For buyer onboarding, verify the approved person's actual role, direct assignment, organization and legal entity. The contract workspace needs commercial contract view access. The invoice draft register also checks T&M billing, invoice draft, employee and notification view permissions. Review direct assignments separately when removing provider access. A direct assignment can survive a group change.

Use the approved read-only profile to load drafts. Verify both creation actions are unavailable and retained access ends after revocation. A permission preview alone cannot establish this. The [test](../../tests/support/production-review-access.mjs) uses disposable data and removes its temporary grants. Never reproduce its database setup on buyer systems. Retain the previous evidence if reverting the test and rerun this check before handover.

## Verify approval delegation review

In the approval workspace, load delegation configuration. Choose the account and existing role, select the source records, and enter a future UTC interval and reason. Review delegation lists the exact targets. Check every ID, especially when the source uses billing, cost or invoice records. Cancel or press Escape to correct the form. Only Confirm delegation sends the grant. Recheck the window if the start has passed during review.

To revoke a grant, supply the reason on its history row, choose Review revocation and verify the original ID. Confirm revocation ends future use. Previous decisions stay in history. If the response is interrupted, read the exact operation before retrying. An account or scope change requires a fresh load.

Use `npm run test:named-delegation-journey` with disposable PostgreSQL and Chromium. Also verify budget, commercial and invoice approval journeys. Roll back the frontend bundle to restore the previous submission flow. Preserve recorded grants, revocations and receipts.

## Verify organization setup checks

Under Administration or Organization Profile, confirm the organization and legal entity. Use Show required only to focus on missing prerequisites. The progress bar always counts all twelve checks. Each recommendation describes what to inspect. Confirm the actual cause before changing permissions, periods or configuration. Passing these checks alone does not authorize deployment.

If a report is incomplete, inconsistent or from a different scope, the checklist stays hidden. Use Retry setup checks to read it again without saving an edit. For denied access, confirm the active role and settings permission first. After a scope change, reopen the intended entity.

Run `npm run test:organization-profile`, the profile browser fixture and the PostgreSQL settings journey. Confirm malformed results stay hidden, a retry preserves the draft and filtering does not save. No migration. If the presentation needs rollback, retain both service checks and withhold setup confirmation until validation passes.

## Verify rejection review

Use a scoped reviewer and synthetic pending record in the approval inbox or a submitted direct request in the team leave calendar. Choose Reject and check the employee, record and leave dates when shown. Cancel or press Escape before confirming. The source must remain pending or submitted. Confirm a nonblank reason and check the trimmed text in history.

If access changes, reload the intended workspace. If the decision cannot be confirmed, inspect the current record and history before taking another action. Closing the view cannot undo a request already sent. Configured leave decisions continue through the assigned stage.

Run `npm run test:legacy-approval-browser` and `npm run test:calendar-leave-journey` with Chromium and a disposable PostgreSQL database. Restore the prior frontend bundle to roll back. Keep all decisions, reasons and audit records.

## Rehearse production role changes

Run the packaged identity job on the proposed revision. For a local rehearsal, use a disposable PostgreSQL cluster, OpenSSL, Chromium and a fresh frontend build. Disable test fallback, keep the database connection in the test environment and run `npm run test:production-identity -- --rehearse-module-releases`. This creates a synthetic account and temporary direct roles in an isolated database. The signed identity provider and HTTPS ingress run locally.

Require the `production-role-boundaries` result. The administrator switches to Employee, opens the linked self-service profile and cannot select an unassigned role or administer releases. A protected deep link leads to Access denied. Another organization or legal entity is refused under both roles. On returning to Admin, the original decisions must remain unchanged.

Next, the fixture adds four assigned roles to the same synthetic account and refreshes the browser session. Verify the dashboard for people operations and the regional reader, the approval desk for the team lead and the project workspace for the manager. For each, check the page data response, active role and permission, refusal of both foreign scopes and rejection of release management by API and direct link. Return to the administrator and compare the release decisions again.

The receipt must contain seven distinct operation IDs. Match each to a scoped Switch Role audit row, including the previous and next role. Confirm the temporary assignments were removed. These checks cover navigation and access boundaries. Use separate named accounts to sign off the actual business tasks, independent decisions, data scope and enabled buyer roles.

Keep synthetic results separate from the buyer’s named role tests. If this rehearsal fails, retain the test log privately and withhold the affected evidence until corrected. Reverting the test requires no product migration or permission change.

## Verify weekly work entry

At 320, 375, 768 and 1280 pixels, check an editable project entry in Day and Week. Open the note with the speech bubble. In Day, the separate bin button must ask for confirmation before removing hours. Both Day buttons and the note in the stacked Week layout have at least 44 by 44 CSS pixels. The wide weekly grid keeps a narrower note button to leave room for decimal hours. Confirm that switching views preserves the entry.

Run `node tests/work-entry-browser-smoke.mjs` with Chromium and disposable PostgreSQL. In Day view, resize the editor with a saved decimal entry. Compare the seven totals at 320, 360 and 375 pixels and again on desktop. Each weekday must have the same date layout and each total must start on the same line. Confirm the selected date and hours survive resizing. Log two rows for the same project and activity with opposite billing requests. Check that assistive technology can distinguish their hours, details and removal controls without relying on the amount. Repeat an internal activity twice. Check that the two lines have visible numbers in Day and Week. Remove the new entry and confirm that the original hours remain and the numbering disappears. Restore the prior frontend to revert the layout and labels.

In a draft, enter invalid hours and move to another day. Try both week arrows and Reload work. Escape or Keep editing should preserve the original text. Discard and switch week should load only the selected week. After a save conflict, Discard and reload should restore the stored exact hours. Neither action may send a write. Verify that a successful save removes the prompt and a scope change clears a rejected week and its open confirmation.

Run `npm run test:work-capture-modes-journey` with Chromium and a disposable PostgreSQL database. Edit a draft and refresh the browser. Cancel the browser warning and check that the value remains. Try closing a second tab after a save conflict. Cancelling should keep the local value without retrying the save. After a successful save, discarding the conflict or losing access, expect no browser warning.

Run `npm run test:own-work-planning-journey` with the same setup. Change a rejected Friday week and open the current week. Cancel, check the entered hours and try Back and Forward. Discard and return immediately. Check that the saved hours and original submission evidence remain intact. In the capture modes journey, verify that an outstanding save of edited work disables in-app discard. Losing access must dismiss the review and clear the editor.

Save before leaving the editor. The browser controls refresh and tab-close warnings and can suppress them, especially on mobile. No draft is copied to browser storage.

For rollback, restore the previous compatible timesheet frontend and shared departure dialog together. Existing timesheets and submission evidence need no migration. Remind employees to save before changing weeks or reloading.

With Chromium and a disposable local `WORKOS_TEST_DATABASE_URL`, run `npm run test:work-capture-role-journey`, `npm run test:work-capture-modes-journey` and `npm run test:work-reference-journey`. Verify draft actions from 320 through 1440 CSS pixels. The employee journey checks weekly, row and day totals with 17 fractional digits at eleven widths in daily mode and three widths after submission. Confirm the digits and unit fit on one line at these sizes, the buttons are at least 44 pixels high and the work grid has no horizontal overflow. Restore the prior stylesheet and timesheet bundle together for a layout rollback. A daily edit belongs to the same week as the weekly grid. The weekly total includes retained entries and dates outside the current view. The daily totals below the grid summarize visible rows.

Use the button beside a day to enter its remark, reference and evidence. Closing the editor keeps the edit in the page until the week is saved. A remark alone cannot create an entry. If a warning names another date, return to that day and add hours or remove the remark. For a changed scope or an unconfirmed save, reload work and verify the saved version before retrying. Revert this UI and its tests together if necessary. No data conversion or access changes are required.

## Verify employee period review

Use a synthetic linked employee with self-service, employee, project and timesheet submission access. In Capacity and work, select a period spanning a saved Friday draft or rejection and choose Load my period. Confirm the link opens that week. Expand View history to check retained decisions separately. A submitted or approved week must have no edit link.

Expand Daily capacity with the keyboard. Change the date group and confirm the period totals stay fixed. A missing schedule must show unavailable values. Check the dated capacity profile and calendar before interpreting utilization. An access change must clear the period, including open details. Reload only in the intended scope.

Run `npm run test:own-work-planning-journey` and `npm run test:actual-work-journey` with the disposable PostgreSQL test database and Chromium. To roll back, restore the previous frontend build. No schema, grants or stored work change.

## Verify dashboard staffing

In the buyer journey, move only the browser date 45 days earlier and later. The imported 60% assignment and the 10% assignment covering only the report date must still yield 70.0% and two projects in the region. Repeat with staffing omitted, then with weekly actuals also omitted. The plan must persist while the staffing sample stays unavailable. For older clients, check device time before comparing regional links with a dated report.

Run `npm run test:utilization-overview` and `node tests/buyer-data-reconciliation-journey-browser-smoke.mjs` against a disposable `WORKOS_TEST_DATABASE_URL` with Chromium. Compare the UTC date, count and up to three links in Staffing gaps. The same visible portfolio applies across regional selections. A project must be active on the displayed date. A future, completed or expired assignment does not cover it.

An unavailable section can mean missing dashboard, project or assignment permissions, or an older reporting API. Check the current role, selected legal entity and service version. A failed query requires a dashboard retry. Keep the dated view separate from the compatibility count. Revert the component and service together to roll back. There is no schema or stored data change.

### Project manager workspace

Sign in with project workspace access and open `/pm-workspace`. Confirm that a single load requests projects, assignments, people, weekly work and settings once each. Opening and closing navigation or receiving new terminology must leave the existing read in place. Block a required response and check that the workspace distinguishes restricted access from service failure. No empty staffing result may appear until all five sources have loaded. Restore access and activate **Try again** with the keyboard.

Run `node tests/workspace-search-journey-browser-smoke.mjs` against disposable PostgreSQL with Chromium. The [manager regression](../../tests/support/project-manager-read.mjs) also changes the selected legal entity while a successful response is pending. Confirm the previous project stays hidden. This check bounds request count. The existing list endpoints still need a separate volume assessment for large portfolios. Restore the previous page, layout and service together if needed. No migration is involved.

## Verify portfolio review

Use the disposable PostgreSQL and browser fixture. Run `node tests/buyer-data-reconciliation-journey-browser-smoke.mjs`, `node tests/workspace-search-journey-browser-smoke.mjs`, `node tests/data-quality-export-browser-smoke.mjs` and `npm run test:standard-profile-browser`. Keep browser artifacts outside the checkout.

1. Select a region with Enter. Both active people links should have the same headcount and open the directory with Active and the selected region applied. With one eligible worker and one active governance user the count is two. Weekly coverage can be one of one.
2. Check planned load, weekly coverage, overloaded count, missing submissions and client deployment in the chosen scope. Portfolio totals and dated staffing remain global to the viewer. Restore All Regions with Space.
3. At 320 px, check date controls and the regional links. The deployment table can scroll independently. On report failure, verify that old totals disappear and Try again reloads the report.

Roll back by reverting the dashboard, search placeholder, scoped CSS and browser assertions together and rebuilding the client. No migration or record conversion is required.

## Verify bounded approval history

Use a disposable PostgreSQL instance and Chromium. Run `npm run test:timesheet-export-browser`, `npm run test:work-capture-role-journey`, `npm run test:current-role-postgres` and `npm run test:standard-profile-browser`.

1. Select Approved and All Weeks on the Standard profile. Expect one filtered request and 100 rows. Load more with Enter and confirm 200 rows after two requests.
2. Search for a worker or project. Filters cover the authorized history. The visible count determines the bulk preview and CSV selection. Load further pages before exporting a larger selection.
3. If access or matching records change between pages, reload the desk and review the new selection. Check export history before repeating an interrupted export. Reconcile each partial decision from its recorded outcome.

Deploy the server before the web bundle. The POST page reader has no write side effects. Keep the GET reader for compatibility. To roll back, restore the prior client first and then revert the page endpoint. No database change is required. Monitor query latency on larger portfolios because the revision still reads matching headers.

## Verify label refreshes during work

Run `npm run test:standard-profile-browser` with disposable fixtures. Delay the terminology response, select a region, type a client name into a new entry or search the approval queue. Release the response. Expect the updated label with the same selection, input and focus. Check that the dashboard report and initial approval page each load once.

Changing the actor, active role, token or organization scope must invalidate prior work. Confirm with `npm run test:timesheet-ownership-browser` and `npm run test:timesheet-export-browser`. The terminology settings editor still reloads after adopting configuration. These workspaces keep edits in memory only. A browser reload can still discard unsaved work. Revert the shell, page subscriptions and profile checks together to restore the earlier full page reload on label updates.

## Verify the approved commercial source list

For each legal entity, prepare the full approved inventory using the [mandatory routing input](#verify-mandatory-commercial-routing). Include every fixed-fee and managed-service engagement, purchase order and retainer version, including unused and historical sources. Obtain it independently of the database being tested. Store its digest and approval separately. Protect both the input and the output.

```sh
node server/delivery-health.mjs --commercial-reconcile < protected-inventory.json
```

Use the authorized routing operator and a single UTF-8 file per scope. Reconciliation accepts 1 to 10,000 distinct kind and source pairs within 1 MiB. Do not split a scope into partial lists. Larger inventories require an independent full comparison. The existing per-source diagnostic keeps its 100-row and 64 KiB limits.

Exit 0 requires exact membership and all three duties for every stored source. Exit 2 means hold the pilot. For each kind, `missingFromScope` counts approved entries absent from storage, while `missingFromRoster` counts stored entries absent from the approved list. Equal totals can conceal both. Review policy and recipient counts independently. Exit 1 means no usable sample, including restricted access, timeout or invalid input. The command cannot verify named people, role separation, provider delivery or completeness of the approved list.

Preserve the revision and sampled counts, correct the discrepancy through authorized workflows and repeat before release. If rolling back the command, retain the hold until a separate full comparison and routing check succeed. No message is sent and no data migration is needed.

## Verify delivery commands

Use the Node version selected by CI and install locked dependencies with `npm ci` in a clean commercial checkout. Run `npm run test:package-commands` to check local Node files, chained commands and alias cycles without executing the commands. `npm test` runs this check first. Unsupported shell constructs and system tools are outside this check. Run the maintained suites below to exercise behavior.

The browser and operations suites need a disposable local PostgreSQL instance. Set `WORKOS_TEST_DATABASE_URL` to a loopback administrator connection that can create disposable databases. Browser journeys need the Playwright Chromium binary. Keep passwords in a private environment. Never point a rehearsal at a buyer service.

| Historical command | Current command and coverage | Separate acceptance evidence |
| --- | --- | --- |
| `test:browser-ux` | `npm run test:browser-ux` checks navigation, search, entry, approvals and dashboard behavior on the production profile and synthetic fixtures. | Complete [role UAT](BUYER_HANDOVER_CHECKLIST.md#5-role-uat) on the target browsers. |
| `test:operations-readiness` | `npm run test:operations-readiness` checks runtime settings, health, metrics, shutdown, delivery monitoring and the release baseline. | Record a [restore rehearsal](#backup-and-restore), alert routing and recovery ownership. |
| `test:real-data-cutover` (retired) | `npm run test:buyer-reconciliation` checks synthetic imports, relationships, approval, reporting and scoped receipts. | Reconcile the [buyer conversion](BUYER_HANDOVER_CHECKLIST.md#4-data-and-reconciliation) and agree on rollback before cutover. |
| `test:credential-handover` (retired) | `npm run test:environment` checks configuration. `npm run test:bootstrap-scan` checks repository hygiene. | The owner must verify [credential custody](BUYER_HANDOVER_CHECKLIST.md#2-deployment-and-credentials), rotation and emergency access. Record references only. |
| `test:microsoft-live` (retired) | `npm run test:identity-discovery` and `npm run test:integrations` cover identity discovery and adapter contracts with test inputs. | [Provider sign-in](BUYER_HANDOVER_CHECKLIST.md#3-organization-identity-and-access) and delivery require an authorized buyer rehearsal. No live provider is contacted by these replacements. |

The retained product baseline describes historical commands. Use this table for the commercial checkout. A missing dependency or failing command leaves its evidence open. When replacing commands, update this table, the package manifest and CI together. To roll back, revert these files and the package-command test. The prior five paths will again be unavailable. No database or application rollback is involved.

## Maintain workflow documentation

Use the [README](../../README.md) for setup and orientation, the [workflow guide](../01-product/WORKFLOW_GUIDE.md) for user tasks, and this runbook for deployment, verification and recovery. Record accepted scope in the [programme checkpoint](../00-control/IMPLEMENTATION_STATUS.md#launch-acceptance-checkpoint) and record changes in the [changelog](../../CHANGELOG.md). Keep historical product briefs intact.

Use the [verification index](../00-control/IMPLEMENTATION_STATUS.md#changes-under-review) to find checks by task. Link a procedure from the relevant row when a draft changes behavior. Keep feature descriptions in the changelog. Update the acceptance table and headline only on a recorded decision. Preserve each historical receipt with its original scope and revision.

Run `npm run test:release-baseline` to check the release evidence pointers and navigation. The check reconciles the headline and grouped workstream weights against the charter. It checks UTF-8 decoding, local inline links and plain Markdown headings in the README, changelog and six current programme folders. It does not contact external systems or certify hosted artifacts. Review external receipts at the pinned revision. To roll back the reorganization, restore the affected navigation documents, links and tests together. Preserve any later acceptance decisions. No application or database changes are needed.

## Verify weekly actuals drilldown

Run `npm run test:utilization-overview`, the `utilization-reports` fixture through `npm run test:utilization-overview-browser` and `npm run test:buyer-reconciliation` on an isolated database. With all regions selected on the dashboard, use **Review weekly actuals**. Compare the Current average, measured count, eligible population and UTC source date on an unchanged scope. Check the actual week endings separately. A new approval, access change or UTC rollover can change this fresh read. Refresh both views before investigating discrepancies.

**View workers** focuses the list. Filtering and moving between pages leave the snapshot unchanged. The monthly report uses a different population and must be reconciled separately. The list renders up to 20 at a time from the existing authorized report response. For CSV verification, see [weekly utilization export](#verify-weekly-utilization-export). To roll back the drilldown, restore the dashboard link, overview, layout subscription and their tests together after reverting dependent changes. No database action is needed.

## Verify weekly utilization export

Use **Current → Export weekly CSV** with utilization and export rights. Compare the UTC date, weekly denominator and total rows with the reviewed snapshot. The list search, coverage filter and current page do not constrain the file. Average only nonblank actual percentages, including measured zeroes. Each measured worker contributes one latest qualifying week. Compare the file’s SHA-256 with the **Export Utilization Analysis** audit receipt and match its history reference. A stale report requires a fresh read. After a transport or checksum failure, inspect history before retrying because the server may have committed the receipt.

Run `npm run test:project-import-ui`, `npm run test:buyer-reconciliation`, `npm run test:native-forecast-postgres` and `npm run test:standard-profile` against synthetic data. Confirm the original Reports Center and selected-plan downloads as well. Roll back the web client and API together. Existing file versions, history and receipts remain readable. No migration or correction to past exports is required.

## Verify administration workspace

After building the frontend, run `node tests/permission-preview-journey-browser-smoke.mjs` against a disposable database. Hold the terminology response while opening Administration. Refuse the first permission configuration read and edit a threshold. When the catalog label updates, verify the edit remains and the failed read waits for **Reload Permission Settings**. A session or scope change still invalidates access. Rolling back the shell restores the prior remount behavior, so save drafts before reloading.

If setup checks are unavailable, keep the current draft open and use **Retry setup checks**. This reads the selected organization and legal entity again without reloading other panels or saving business rules. A missing result gives no assurance of readiness. If access is restricted, check the active role and settings management permission. After a scope change request, reload Administration to inspect the selected scope.

For verification, simulate a failed setup response, a different legal entity, incomplete checks and an inconsistent readiness status. Confirm that no badge or progress value appears. Edit a rule and retry with the keyboard. Verify that the restored count matches the server and the edit survives without a save. Delay a response across a scope switch and confirm it stays hidden. Restore the previous frontend bundle for rollback. No database changes are required.

In the settings browser journey, interrupt a department load. Verify that business rules still open and that a catalog reload preserves unsaved rules. Test search at 320, 375, 768 and 1280 pixels. Check that operators without settings management can inspect the list without seeing mutation controls. Confirm the configured owner name and plural appear in the owner list and actions.

Use synthetic entries to add and retire a job role, department, country and industry. Remove a synthetic regional owner without dependencies. Check that a department referenced by a job role stays active after a refusal. Interrupt a save response and the first refresh. Reload the list without another write. An unexpected receipt or a late reply after a scope change must never report success.

Deploy the API before the client. Administrators use the versioned list and removal routes under `/api/v1/catalogs`, `/api/v1/role-definitions` and `/api/v1/country-directors`. Preserve JSON request bodies for DELETE at the reverse proxy. Review versions come from the active list and apply to one record. A missing or invalid version fails the request. Read-only directory lookups and creation keep their existing routes.

Run `npm run test:settings-save-outcomes-browser` with disposable PostgreSQL. Open a removal dialog and change the name, department or region from another session. Confirm the old dialog. Expect `409 CATALOG_REVIEW_STALE`, a refreshed list and no removal. Inspect the current values before making a new decision. Check that restoring a previous name still invalidates the old review. The API test also checks denied access, concurrent submissions and transaction rollback on audit failure.

For catalog rollback, suspend removal actions before reverting the Administration client. The previous client uses the unversioned endpoints and lacks the concurrent-edit check. Rebuild and verify the active lists. Keep accepted records, retained references and audit entries. A rollback cannot undo a removal.

Run `node tests/settings-save-outcomes-browser-smoke.mjs` with Chromium and disposable PostgreSQL via `WORKOS_TEST_DATABASE_URL`. Compare the configured count with the server response. Check keyboard navigation, switch state and horizontal containment at 375, 768 and 1280 pixels. Verify both save buttons wait for acknowledgement, including after a refused request and edits during a save.

Roll back by reverting the client change and rebuilding. Saved settings and permission assignments remain in place.

### Check the writer after an interrupted change

Inspect the saved values and the audit record together. For concurrent edits to a catalog item or country director, distinguish the creator from a later editor. For role permissions, check the preceding value and administrator in permission history and the audit log. Confirming an existing individual grant records the confirming administrator and preserves the original grantor. For Microsoft Entra group mappings, verify one creation and the committed predecessor of each update. A refused audit write must roll back both the mapping and its integration event. [Original settings acceptance](../tasks/WOS-02-SETTINGS-SAVE-OUTCOMES.md)

## Verify permission changes

1. Open **Permission Settings** as an authorized administrator. Search the role matrix by label or key. On a phone choose **Role to review**. Compare the account, active role preview and extra grants before editing.
2. Check the target, key, impact, acting role, organization and legal entity. Role defaults affect everyone using the role across the deployment. Individual grants supplement the role. Deployment audit access covers records with no organization or entity. Organization auditor access applies to organization records only. **Keep unchanged** or Escape cancels the review.
3. Choose **Confirm change** once. If the response is interrupted, check the reloaded matrix, user exceptions or auditor list and the relevant audit history before any further action. A failed read offers a reload. If the session or scope changes, reopen settings in the intended scope and verify the previous outcome there. An expired administrator session returns to sign-in. A delayed response for an earlier session leaves the replacement session intact. Refresh the affected account's session to check effective access.

Restore the previous frontend bundle to roll back the interface. Keep grant records and audit history intact. Correct unintended changes through a separately authorized permission change.

## Verify deployment business rules

When Administration cannot load governance settings, choose **Retry loading settings** after service recovery. The app checks availability again and reads the current rules. If that read also fails, retry after the settings service recovers. Confirm the saved thresholds before editing. A session or scope change requires reopening Administration. This recovery applies to the initial load only. For an interrupted save, verify current values and the audit history before making another change.

Reverting the retry change can leave the first failed availability check cached. Reload the page after recovery in that version. No data rollback is needed.

Use a disposable PostgreSQL database and Chromium. Run `node tests/settings-save-outcomes-browser-smoke.mjs`, `node tests/settings-audit-postgres-smoke.mjs` and `npm run test:native-forecast-postgres`. Clear each number and check the field message and both disabled save controls. Enter zero for a threshold and check that it persists. Check the forecast warning with an inverted range. Interrupt the response to a valid save after clearing the same field. Choose **Your draft · Not entered** and merge. The blank must remain unsaved and the server must retain the submitted value. To revert the form, restore Administration and both business rule components together. Inspect the deployment audit before correcting any previously saved value.

After editing a rule in Chromium, reload and cancel the browser warning. Check that the edit remains and no save was sent. Revert the edit or verify the saved values and confirm a clean reload. Browsers control when they display this warning.

For in-app navigation, choose **Keep editing** or press Escape to stay on the form. **Discard edits and leave** continues to the original destination. If a save was already sent, verify the current settings and audit history before retrying. Section links stay within Administration. Save before switching scope or signing out. Confirm a return through Back or Forward reloads saved rules after a discard.

While a sign-out request is pending, verify the workspace is hidden. If the server does not acknowledge sign-out, the login page must report that server revocation is unconfirmed even when a draft was open.

The frontend uses one React Router data router for the existing routes. Deploy and roll back the entire frontend bundle together. The previous bundle protects browser exits but lacks the in-app departure review. No migration or change to saved rules or audit history is required.

1. Open **Administration → Business rules** with settings management access. Confirm the acting role and deployment. Saving affects every organization and legal entity. Test in an isolated deployment with two authorized sessions.
2. Open the form in both sessions. Save a bench threshold in one session. Change the over-allocation trigger in the other. The second save must display a comparison and preserve the first change. If both sessions changed the same field, choose a value before merging. **Merge into draft** leaves the database unchanged. Review the form and save separately.
3. For an interrupted reply, inspect the saved values. Use **Reload current rules** after a failed read. **Use verified rules** accepts a matching read without another write. If another version appears, compare again. Verify the deployment audit entry for the actual writer before attributing a change. A scope or session change requires reopening administration.
4. Install the API before the frontend. The legacy flat settings request remains unconditional and cannot detect another editor. Refresh open tabs and move integrations to the reviewed format described in the [setup specification](../03-specifications/ORGANIZATION_AND_SETUP_SPEC.md#deployment-business-rules).

Prefer a forward fix. For rollback, suspend editing and restore the preceding frontend before the preceding API. Historical binaries can overwrite concurrent edits. Keep settings and audit history intact. Correct values through a new authorized save.

## Verify UTC profile dates

Run `node tests/settings-audit-postgres-smoke.mjs` with a disposable local PostgreSQL service. The test changes the time zone of the synthetic API connection only. Verify that current scope discovery and the stored organization and legal entity names agree with today's UTC profile after scheduling tomorrow's version. Check that a dated preview returns the successor and a same-day correction is visible immediately.

This change does not rewrite previous publications. If a name or status changed early, compare the effective versions with the publication audit before making an authorized correction. For rollback, suspend profile changes, restore the previous API and keep database sessions in UTC until the fix is reinstated. Preserve version and audit history.

## Verify financial period review

Inspect a date with a weekly period and overlapping monthly and fiscal locks. Check both codes, then review reopening the month. The fiscal lock should remain in the warning. Cancel and confirm the revisions are unchanged. Repeat with no weekly coverage. After a confirmed reopening, inspect again to refresh other periods before investigating a blocked valuation. Approval Closed still prevents work entry and approval decisions. Reverting this advisory display leaves all server checks and period revisions intact.

Run `node tests/governed-tm-journey-browser-smoke.mjs` with Chromium and disposable PostgreSQL via `WORKOS_TEST_DATABASE_URL`. Check that cancel and Escape leave the period untouched, a scope change clears the review and each confirmation sends one transition. Verify locked valuation rejection and the final Closed state using synthetic records only.

Enter a transition reason and dismiss a browser reload. Follow a link to another tool, first with only the reason and then with unsaved business rules as well. Check that one dialog explains both when applicable. Staying preserves the inputs. Confirm departure and return with Back. The reason must be empty and the request count unchanged. Hold a lock request open and verify the warning explains that leaving cannot cancel it. A verified change releases the warning. An interrupted comparison stays protected until dismissed, including after a cancelled scope switch.

The same suite checks the [period comparison](../../src/components/admin/FinancialPeriodOutcome.tsx) at 375 pixels. Interrupt the closure response and the first read. A later check must use the original scope, owner, period identity and dates. Verify that an unchanged revision, a matching revision and a later change produce distinct results. Repeat from two tabs. A 409 remains a refusal even when the other tab reached the requested status. Switching scope while a read is pending must clear the comparison.

Reverting the client removes the review step. It cannot undo a financial transition. If the outcome is uncertain, inspect the period and audit history before considering a new action. Closed periods cannot reopen.

## Select a batch owner

Select the invoice engagement. Choose **Find owners** to browse, or enter part of a name or employee code before searching. Each page lists up to 25 visible accounts. Check the employee code and select the intended role. Use **Change owner** to start again. Owners are checked again when the draft is created.

An empty page is distinct from an unavailable search. Check workforce visibility, the active account and role, legal entity, ownership and source permissions before changing access. **Enter a known owner** preserves the existing path for an approved account ID and role outside the visible list. Do not expand workforce access to populate this list. For rollback, restore the previous frontend before the previous server. No database changes are required.

## Prepare another invoice draft

For time and materials, check the work date, amount and eligibility date in **Available item**. If the loaded page has no matches, use **More available items** until the remaining pages are checked. For similar entries, open **Item references** and compare the work entry and event with the register. The row number is local to the loaded list. Use the item ID and version for reconciliation.

In a narrow panel, open **Choose an item** and compare both dates before selecting a row. Press Escape to close the list without changing the selection. Check that widening the panel preserves the selection and reason. Open the selected row and use **Clear selection** to clear both. At 320 and 375 pixels verify the full amount and dates are readable before and after selection.

In **Invoice-ready draft batches**, choose the engagement before filling the period, basis, owner and reason. Switching engagements resets those inputs. Check the displayed client, contract and currency. The form identifies missing or invalid inputs before creation.

After creation, check the selected draft and retained total. The creation form starts empty. When reserving a whole item, enter a fresh reason for each selection. The draft and available items refresh after each save. Check that the retained count advances and the reserved item disappears. A separate unfinished draft keeps its text and needs fresh confirmation.

Expand **Owner and draft references** for the account, role and contract identifiers. Use **Supporting evidence** on each line for item, event and source details.

If the save reply is lost, use **Read original invoice draft receipt**. Once a save is confirmed, **Retry draft refresh** reads the latest data without resubmitting. If access changes, check the account, role and entity before reloading. After cancellation, reload to verify released items.

To roll back, restore the previous frontend bundle and preserve all batch, occupancy, audit and receipt records. No migration is required.

## Verify invoice review actions

In the confirmation dialog, compare the acting account and role with the named reviewer. An exact match without delegation shows the account once. For a delegate, verify both accounts and the binding. Open **Inspect batch lines** and check the amounts first. Open **Batch references** below the lines to verify the full batch identifier and retained lineage. Close it with Enter and check focus. Verify the review identifier and sequence before confirming.

Inspect a time-based draft containing equal amounts on different days. Check the original work dates and line numbers against the retained source. Use Enter on each line's references to check the item version, event, snapshot and work entry. Repeat in the individual and bulk review screens. At phone width, open the confirmation dialog, expand **Inspect batch lines**, verify the same amounts and dates and dismiss with Escape. No decision should be recorded until confirmation.

Use Chromium and a disposable PostgreSQL database. Run `node --import tsx tests/invoice-approval-service-smoke.mjs`, `node tests/invoice-batch-approval-smoke.mjs` and `node tests/invoice-batch-approval-journey-browser-smoke.mjs`. Exercise the same confirmation in commercial drafting, invoice billing confirmation, both export notification journeys and billing reconciliation.

Before submitting a draft, inspect the lines and signed total. Compare the selected policy version, effective date and ordered reviewers. The list shows configured stages. The server checks current authority and any eligible delegation. Submission starts review without exporting the invoice.

If inspection fails, retry **Inspect invoice Draft source** for the same draft. The reason stays in the form. Check the refreshed evidence before confirming again. Changing the draft clears the reason, policy selection and confirmation. If a submission response is interrupted, use **Read original invoice approval receipt** before considering another request.

1. Inspect a pending invoice as the named reviewer or eligible delegate. Check the stage, acting role, binding where applicable, retained currency and signed total. Expand the batch lines to compare each amount, item, event and source. A mismatch in a current review blocks inspection. Reload and investigate the retained evidence before proceeding.
2. Select a decision and enter a reason. Cancel or press Escape. Verify focus returns and no write occurs. Reinspect and verify the fields are empty. A previous reviewer without current stage authority must see a read-only message.
3. Only the original requester in the retained role with submission access may confirm withdrawal, including for a stale review. Inspect the returned Draft before resubmitting. If acknowledgement is lost, use **Read original invoice approval receipt** and reconcile the original request before considering another action.

Restore the previous frontend bundle to roll back. Keep all decisions, withdrawals, receipts and audit records. No schema change or release acceptance is involved.

## Verify invoice cancellation

Use Chromium and an isolated PostgreSQL fixture. Run `node --import tsx tests/invoice-draft-service-smoke.mjs`, `node --import tsx tests/milestone-invoice-client-smoke.mjs`, `node tests/invoice-draft-postgres-smoke.mjs`, `node tests/invoice-draft-journey-browser-smoke.mjs` and `node tests/milestone-invoice-postgres-smoke.mjs`.

1. With scoped cancellation access, inspect a batch and choose **Review cancellation** after entering a reason. Match state, entity, client, engagement, account, batch ID, currency, total and reserved items. **Keep batch** or Escape dismisses the dialog without a request. Switching scope or inspecting again clears the reason.
2. For a batch under review, cancellation also ends its pending review. An approved batch requires a new approval for any replacement. Final approval during confirmation makes the pending review token stale. On conflict, inspect again and reconsider the new state. Reconcile outstanding provider delivery before attempting another cancellation.
3. **Confirm cancellation** requests permanent cancellation. If acknowledgement is interrupted, use **Read original invoice draft receipt**. Check the original request and batch history before considering another action. Only items still eligible can return to the available register. Preserve every historical line. Exported or confirmed batches require forward corrections.

Restore the previous frontend bundle to roll back the interface. Keep recorded cancellations, original approval history, audit records and current reservations intact. Never reactivate a cancelled batch.

## Verify correction batches

Use the [invoice correction journeys](#verify-invoice-corrections) with a one-item draft and two credits against a single original charge. Confirm that changing the selection clears the reason. Match every reviewed item and the signed total with the reservation receipt. Inspect the complete batch before cancellation. If the list and inspected state differ, refresh issued credits and inspect again. Confirm that cancellation of an active review invalidates it and releases the reserved items while preserving the original export and historical lines.

If the operation cannot be confirmed, reload issued credits. Inspect any existing batch and reconcile the server receipt and audit history before retrying. For rollback revert the batch action components, shared dialog changes and matching browser assertions together and rebuild. Retain the database occupancy, approval and audit controls.

## Verify invoice corrections

On disposable PostgreSQL run `node tests/billing-reconciliation-journey-browser-smoke.mjs`, repeat with `--reject-reversal`, then run `npm run test:commercial-drafting-journey`. Test both exported and confirmed originals. Compare the line, artifact and reason before requesting a reversal. Verify Cancel and Escape produce no invoice write, restore access to the form and keep the reason. Check the signed amount, decision and UTC date against the inspected eligibility response before issuing a credit.

Verify the replacement path below after a lost response. Check that the original line remains reserved and that rejected reviews cannot issue credit. If evidence differs, stop issuance and inspect the original receipt. Roll back the presentation and browser journey changes together and rebuild. Preserve all server approval, occupancy and audit controls, issued items and historical decisions.

## Verify charge adjustments

After recording a request, check the reviewers and open **Review reversal routing** or **Review adjustment routing**. Check the request, batch and original line against the retained invoice. Compare the currency, amount and recorded reason, then verify the effective policy and reviewer order. Escape or Cancel leaves the request unchanged. Submission starts independent review. The original line remains reserved.

If the reply is lost, check the reviewers for the same request again. Compare the returned review identifier, status and policy before taking further action. If a review was superseded, inspect its replacement. Keep conflicting evidence for investigation. Never submit again just to retrieve a receipt.

Run `node tests/billing-reconciliation-journey-browser-smoke.mjs` both normally and with `--reject-reversal`. Verify that opening or cancelling the review sends no write. In the commercial journey, interrupt the response after an adjustment submission commits and verify a read recovers the same review without another write.

Run `npm run test:commercial-drafting-journey` on a disposable PostgreSQL database. Inspect the retainer charge, preview a write-off and edit it to a discount. Verify invalid amounts cannot reach review. Preview and edit must issue zero adjustment POSTs. Confirmation sends one request for the displayed line, type, amount and reason. Check the separate review route, concurrent approval cap, signed credits and retained application history.

On a mismatch stop submission and inspect the original line and recorded requests. To roll back, revert the adjustment presentation, styles and browser assertions together and rebuild. Preserve existing requests, reviews, artifacts and the server balance checks.

## Verify finance provider delivery

Before delivery, reserve an approved batch with the synthetic provider. Check that the immediate batch read confirms the reservation ID, decision, approved lines and totals. Simulate a missing reply, a substituted ID or an unavailable read. Both delivery and CSV acceptance must remain unavailable. **Check provider reservation** must read only the original batch. Confirm one reservation in the database and no provider contact. If the status is unclear, compare the original request, actor and role with the reservation audit record before proceeding. Closing the inspection or reloading leaves the server reservation intact.

1. Use the synthetic provider in an isolated test environment. Inspect a reserved, approved batch. Compare the amount, currency, line count, period, client, engagement, reservation and acting scope. Expand **Approval and export details** to check the retained decision and lineage.
2. Dismiss with Escape or **Go back**. Verify no delivery request. Change scope or session and inspect again before confirming. A single confirmation should target only the reviewed reservation.
3. Simulate a lost response. Inspect the batch first. If accepted, verify the retained artifact and receipt. If still pending or unconfirmed, review and retry only the same reservation. The provider may have received the original request. For an unavailable destination, restore the original configuration before reconciliation. For a permanent rejection, follow the authorized cancellation process.
4. Verify the audit trail and reconcile downstream status separately. Never substitute a CSV delivery or create a second reservation to clear an uncertain outcome.

For rollback, suspend provider actions and restore the preceding frontend. Independently compare each reservation to its approved batch before resuming because the previous version trusts the write response. Preserve reservations, receipts, artifacts and audit history. No schema or API change is required.

Provider receipt bodies must fit within 64 KiB. During an upgrade, verify that existing batches remain readable before installing the provider delivery schema. [Original delivery evidence](https://github.com/APReddy-AutoBotz/WorkOS/pull/384)

## Verify invoice notification settings

Run `node --import tsx tests/invoice-notice-config-service-smoke.mjs` and `node tests/invoice-export-notification-ui-browser-smoke.mjs` against isolated fixtures. Verify that a substituted HTTPS route response cannot supply the policy route ID until the original receipt is checked. Refresh the same engagement during an edit and interrupt the read. Confirm a successful read restores the draft and switching engagements clears it. Check mobile and keyboard access, then compare recorded versions and the original route type. Use synthetic recipients and a test receiver.

If rolling back, suspend configuration changes, reconcile outstanding request IDs and restore the previous frontend together. Preserve policy versions, route IDs and delivery evidence. Reverting the frontend does not reverse a recorded change.

## Verify invoice notice recovery

Roll out and roll back the API and browser together. The new list includes `batchId` and `after`. Mixed versions can reject a list. Suspend new attempts during the switch and retain original request IDs for lookup. Updated clients include `expectedPolicyId` on each new attempt. Earlier requests remain replayable with their original payload. Never replace or edit the retained policy to force recovery.

Run `node tests/invoice-export-notification-ui-browser-smoke.mjs` and `node tests/invoice-export-event-recovery-postgres-smoke.mjs`. Check that a wrong batch or overlapping continuation clears the selection and reason. A changed policy must return a conflict with no new recovery row. Confirm a single attempt after reloading and read the original receipt after an interrupted acknowledgement.

Use Chromium and an isolated PostgreSQL database in `WORKOS_TEST_DATABASE_URL`. Run `node tests/billing-reconciliation-journey-browser-smoke.mjs`. After the synthetic credit export fails to create a notice, verify that switching between invoice and credit batches clears the target and reason. Confirm one recovery write, keyboard access at 375 pixels and a read-only lookup after reload. The same actor's receipt for the original invoice must fail the credit check. Verify the retained CSV and reconciliation totals.

Run `node --import tsx tests/invoice-csv-service-smoke.mjs` for request, actor, role, session and batch checks. An unavailable receipt alone does not justify another write. Check the original request and reload the remaining targets before deciding whether another attempt is necessary. Follow the [operator steps](../01-product/WORKFLOW_GUIDE.md#recover-an-invoice-or-credit-notice).

For rollback, restore the preceding client bundle. Keep notice events, policy versions, recovery records, retained exports and audit history. Reconcile pending requests by ID before allowing another attempt.

## Verify invoice attestation

Run `node tests/invoice-billing-confirmation-journey-browser-smoke.mjs` with Chromium and an isolated PostgreSQL URL in `WORKOS_TEST_DATABASE_URL`. Switch batches after entering a reference and check that the next inspection starts blank. Editing either field must clear the attestation checkbox. Interrupt the save reply and the original receipt reply. Verify one confirmation write and a read-only recovery at 375 pixels. On reinspection, verify that notification status is offered only to the recording actor in the same role.

### Recover a manual billing attestation

1. If the save response is lost, use **Read original billing attestation receipt**. If unavailable, select **Check current billing record**. Both actions read the existing record without repeating the submission. A missing receipt can mean the first request is still processing.
2. If a different request confirmed the batch, compare both request IDs and the downstream reference before taking further action. Verify the original batch, amount, currency, actor, reason and artifact digest in **Request and artifact details**. A retained attestation does not demonstrate payment or delivery.
3. After reloading, select the original engagement and invoice or exported credit, then inspect the batch. An authorized user can see the retained record. The original actor in the same role can check its notification status. If the event cannot be verified, recheck the status without submitting the attestation again.
4. For rollback, restore the preceding frontend and check each reference against the selected batch, preserve all confirmations and audit records, and reconcile any pending requests through the original receipt endpoint. No API or schema rollback is required.

## Verify billing reconciliation

Run `node tests/billing-reconciliation-journey-browser-smoke.mjs` with Chromium and a disposable local PostgreSQL administrator URL in `WORKOS_TEST_DATABASE_URL`. The journey loads the production stylesheet, reconciles a synthetic confirmed item, compares portfolio totals with the engagement response and checks the exception export block and denied scopes.

At 1280, 768 and 375 CSS pixels, check that the report contains its controls and long identifiers. At 375 pixels, tab to the portfolio control table and scroll with the arrow keys. Verify a reversed date range explains why loading is unavailable. Check the [workflow](../01-product/WORKFLOW_GUIDE.md#reconcile-exports-and-notification-failures) against the selected release before sign-off.

For a presentation regression, revert this UI change and rebuild the client. Leave financial evidence and recorded downloads intact. No schema or policy rollback is needed.

## Verify commercial closure checks

For staged project work, run `npm run test:work-approval-postgres` on a disposable database. After the first decision, verify that a refused withdrawal leaves the project review pending. A committed requester withdrawal returns the sheet to correction and clears only that review. Closure checks use the retained cancellation decision for the exact submission. Run `npm run test:commercial-lifecycle-postgres` to confirm that preflight still reports blocking dependencies on schemas that predate the withdrawal table. Resubmission on the same sheet must block closure again. Check the retained receipt and earlier decisions. Inspect other dependencies independently before attempting closure.

To roll back this query change, restore the previous server revision. Withdrawn reviews can then block closure again. Preserve the withdrawal and decision history and defer affected closures until the corrected query is restored.

Use an isolated synthetic database. Run `npm run test:commercial-lifecycle-contract`, `npm run test:commercial-lifecycle-service`, `npm run test:commercial-lifecycle-postgres` and `npm run test:commercial-lifecycle-journey`. Reviewers can inspect scoped dependencies. A lifecycle manager also needs the required entity-wide access to run the closure check. Confirm the UTC date, state and sequence. Missing evidence and blocked dependencies both prevent confirmation. The browser removes prior evidence after an unsuccessful check. Confirm that the final action remains absent for read-only users.

For a passing synthetic case, open the confirmation, verify the record and cancel before testing a new check. A submission uses the expected sequence and a request ID. The server rechecks access and dependencies before committing a terminal event. If a response is uncertain, reload and inspect the exact record’s history before taking any further action.

Roll back the presentation and service normalizer together. This does not undo any accepted closure. Preserve the lifecycle and audit records. Do not change a closed project through the legacy editor.

## Verify brand accents

Use a synthetic settings administrator. Open Organization profile and set the primary accent to `#777777`. Expect 4.47:1 against white and a blocked save. Change to `#767676` and clear the secondary accent. The primary override should pass and the secondary preview should use the packaged default. Confirm that drafts leave the surrounding theme unchanged. Check the current effective profile after a reload. Future versions take effect on their scheduled date.

Run `npm run test:organization-setup`, `npm run test:organization-profile-dates` and the hosted organization profile and terminology configuration browser journeys. Verify a second scope never inherits a rejected override. A missing or invalid accent falls back to the default for that role. Correct persisted settings through a governed profile save. To roll back the UI and validator, restore the previous client, server and shared module together. Preserve profile versions and audit records.

## Verify shared report summaries

In the hosted Planned, Actual and Forecast browser journeys, verify that keyboard users can reach the parent report link and refresh the report. Check labels and values in the summary, including an unavailable value. Narrow the content panel independently of the viewport. At 280, 320, 710 and 1,080 pixels the six metrics should occupy one, two, three and six columns respectively. Inspect a status badge and check that the meaning remains clear without the color.

Review approval and entry screens at phone and desktop widths after changing shared headings. For rollback, restore the previous frontend bundle. No server or data changes are required.

## Verify dated planned utilization

Run `npm run test:planned-utilization-read`, the hosted Planned Utilization browser journey and `npm run test:native-forecast-postgres` against an isolated synthetic database. Verify that the UTC date comes from the report. Configure a high threshold different from the 100% chart marker and check the overload filter. Check duplicate group memberships, visibility gaps, keyboard paging and mobile profile links. Compare a later-page CSV with every matching plan in the same order.

With incomplete project visibility, verify that Average planned and Overload share are unavailable. Both comparison panels should say **Visible plans only**. Keep a band filter selected while refreshing into a partial view. Compare the exported IDs and CSV rows with the visible workers in that band across all pages. The export must use the refreshed report token. Compare the averages and counts with the visible eligible workers and check that a group with no eligible plans has no percentage. If everyone visible is below the threshold, verify that the overload panel says **No overload among visible plans.** With all plans hidden, verify that there are no measurements. Restore full visibility and refresh to clear the labels.

A changed report requires a refresh. Check history before retrying an unconfirmed export. Roll back the frontend as one bundle. The existing API, authorization and export receipts remain unchanged.

## Verify monthly actual utilization

Run `npm run test:actual-utilization-read`, the hosted Actual and Planned browser fixtures, `npm run test:actual-work-journey` and `npm run test:native-forecast-postgres` in a synthetic environment. Compare the monthly selection with the plan date. Check empty, submitted-only and mixed reviews, zero billable hours and missing capacity. A 44-log selection with 43 matching names must export 44 in Global Report and 43 in Audit Trail from any page. Verify CSV order and scope. Confirm the governed report still opens separately.

If restoring the prior frontend, restore shared report styles and both report pages together. Keep approved records and export history. Check history before retrying an interrupted export.

## Verify forecast horizons

Run `npm run test:forecast-utilization-read` and `npm run test:forecast-utilization-browser` with the compiled fixtures. Use the isolated PostgreSQL harness for `npm run test:native-forecast-journey` and `npm run test:native-forecast-postgres`. At desktop and 320px, check that the UTC dates and checkpoint demand remain legible. Compare a reported zero with a nonzero last checkpoint. Confirm both export controls include every filtered page. A change of scope must clear the search and department and suppress any late download. Missing project coverage must suppress portfolio pressure.

To roll back, restore the previous report bundle and its matching styles. Keep recorded exports and history. The server contract and database are unchanged.

## Verify scoped report downloads

Run `npm run test:project-import-ui`, `npm run test:terminology-runtime` and `npm run test:project-import-ui-browser` with compiled fixtures. On an isolated PostgreSQL instance run `npm run test:import-audit-journey`, `node tests/data-quality-export-browser-smoke.mjs` and `npm run test:timesheet-export-browser`. Compare the choices in Reports Center and Data Exports for the same user. Try a report with and without source access. Verify a delayed download cannot start a second report, survives a tab change and withholds the file on organization change. The audit CSV checksum must match the bytes. Check original-scope history before repeating an uncertain export.

Rollback restores the previous frontend bundle without changing records. Preserve all issued receipts. A previous client may omit checksum verification for audit CSV files, so verify those files against the server receipt before use.

## Check expired tabs

On an isolated deployment, open a second tab from a signed-in workspace. Leave a form unsaved there. Sign out in the first tab and wait for the server acknowledgment. The second tab should return to sign-in without manual reload, saving the form or prompting to keep editing. Check only for the presence of the token, profile and workspace selection. All three must be absent. For this single shared session, expect one logout audit entry. A later notice must leave an independently signed-in tab and its edits intact.

Run `npm run test:session-logout-browser` against disposable PostgreSQL and `npm run test:terminology-runtime` for delayed responses, restored-page events, superseded checks and unavailable service. To verify actual memory restoration separately, check the browser's persisted page event on Back. A full navigation does not exercise this case.

The notice is best effort. An idle screen can retain its last response if browser storage is unavailable, the tab misses the event, the check times out or access is revoked administratively. A failed logout delivery leaves server revocation unconfirmed. Close all tabs before handing over the device and verify revocation separately. After rollback to the earlier frontend, reload other tabs to check their access.

## Verify workspace selection recovery

Run `npm run test:organization-setup`, `npm run test:identity-access`, `npm run test:terminology-runtime` and the compiled `npm run test:project-import-ui-browser` fixture. Run `node tests/workspace-search-journey-browser-smoke.mjs`, `node tests/current-role-authority-postgres-smoke.mjs`, `node tests/session-revocation-postgres-smoke.mjs` and `npm run test:notification-diagnostics-browser` with isolated PostgreSQL.

On a test client, delay the workspace list for more than 12 seconds at sign-in and again when confirming a choice. Both checks must stop and offer **Try again** without opening a workspace. Make the first retry return HTTP 503. Check that the pending state replaces the previous alert and that no workspace opens. Restore the connection and use Enter on the new retry button. Verify a fresh HTTP 200 response and the workspace choices. Delay a header switch the same way and confirm the previous selection stays in place and any invalidated download stays disabled.

Confirm a failed initial choice keeps scoped content closed and offers a fresh access check. After a failed header switch, use **Reload workspace** to revalidate the stored selection. Verify the organization and legal entity before acting. Check prior receipts before repeating any operation. A replacement session must ignore late responses, including unauthorized responses. A current unauthorized response must still trigger sign-in.

Rollback restores the last compatible frontend. It does not restore access grants, unsaved edits or expired sessions. Keep the existing API controls and session revocation checks in force.

## Verify Data Quality review

Run `node tests/data-quality-export-browser-smoke.mjs` with a disposable local PostgreSQL service and Chromium. Verify that filters apply before paging, totals stay scope-wide and the score is unavailable for an empty workforce. Test a failed refresh and retry. Check that an invalid receipt or workspace change prevents file delivery. For a successful filtered export, compare issue IDs, filter, UTC generation time and SHA-256 of the downloaded bytes against the audit record. Audit shows generation, which can precede a cancelled or failed download.

Release the API before the browser because older responses omit `sha256`. Roll back the browser first, then the additive API field if necessary. Retain audit records. No database conversion is required.

## Verify workspace navigation

Run `node tests/workspace-search-journey-browser-smoke.mjs` with Chromium and a disposable local PostgreSQL URL in `WORKOS_TEST_DATABASE_URL`. Verify an employee and an administrator at 320, 390 and 768 CSS pixels. Open navigation, press Escape and check focus returns to the opener. Switching to desktop closes an open drawer. In compact navigation, every link keeps its name. A late label update should leave the drawer open. A change in authenticated context resets the shell.

Work entry and approval links follow the current permissions and configured worklog label. The notification link needs both module release and permission. Verify these conditions before diagnosing a missing link. Revert the shell and terminology provider together if needed. No buyer settings or schema changes are required.

## Check dashboard weekly coverage

Use **All Regions** on the operations dashboard. Record the UTC cutoff, organization, entity and role. Compare the percentage and measured count with the actual utilization overview for the same scope and date. In the global weekly export, include approved zeroes and exclude blanks. Average the measured worker percentages to one decimal place. A worker can appear in multiple regions, so use the global roster for reconciliation.

If coverage is missing, check dashboard, data quality, employee, timesheet and utilization permissions, the approved week and positive expected weekly hours. A restricted or unavailable dashboard clears prior figures. Retry after restoring access or service. Do not replace missing values with zero. Older servers omit coverage and require the matching API build.

Run `npm run test:utilization-overview`. With disposable local PostgreSQL in `WORKOS_TEST_DATABASE_URL` and Chromium installed, run `node tests/buyer-data-reconciliation-journey-browser-smoke.mjs` and `npm run test:native-forecast-postgres`. Roll back the application and API together. No migration or stored financial value changes.

## Reconcile a catalogue export

Download Employee Master, Project Master or Allocation Matrix in Reports Center or the Data Exports tab of Import / Export. Match the filename, scope, UTC source date, row count and SHA-256 to the corresponding history entry and audit receipt. A blank Employee Master total can indicate incomplete row scope. If a scope switch interrupts delivery, check the original scope for its history before retrying. An audit failure rolls back export history. The catalogue routes require no migration.

## Reconcile a Worklog Audit export

Download **Worklog Audit Export** in Reports Center or the **Data Exports** tab of Import / Export. The export requires report export, timesheet and employee viewing permissions. Check the coverage column before reconciling weekly figures. A complete timesheet carries its saved week totals and available approval evidence. A partial row reports the totals for the visible entries.

Find the Worklog Audit history row and its linked checksum receipt in the selected legal entity. If the server refuses the export, inspect that history before retrying. An audit refusal rolls back the history entry. This change requires no migration.

## Reconcile a Client Master export

Download **Client Master Export** from Reports Center or the **Data Exports** tab of Import / Export. Access requires client viewing and report export permissions. Use Import History in the selected legal entity to find the export. The linked audit entry records its UTC source date, row count and SHA-256.

If the export fails to return a file, inspect that scope's history before retrying. A refused audit transaction leaves no successful export receipt. This change requires no migration.

## Recover employee workspace work records

If the Employee Hub reports that some work records could not be loaded, check the selected organization and legal entity and use **Retry employee workspace**. The profile remains available when only assignments or timesheet history fail. Check the **Work & Utilization** tab for the affected list. If retrying after access is restored still fails, use the corresponding scoped API response to investigate.

This change requires no migration.

## Reconcile a notification channel policy change

Use the operation ID to find the Notifications audit receipt for the selected organization and legal entity. The receipt identifies the acting account, active role, channel, reason and saved policy ID. For an event-specific policy, compare the event key and the previous and saved revision IDs with the scoped policy ledger. Initial adoption has an empty prior snapshot. A concurrent save against an older revision returns a conflict. Reload the current policy before submitting a further change.

After an audit write refusal, the previously committed policy remains in force. If a historical prior snapshot omits its event key, look up its retained policy ID in the same family and scope. This correction needs no migration. On application rollback, preserve the policy and audit ledgers and use that lookup for changes recorded by the older writer.

## Reconcile an allocation change

Find the allocation ID in the scoped assignment version history. Compare the effective start and end dates of consecutive versions with the audit event for the operation. An allocation approval receipt records the previous and saved allocation. A configured final-stage decision links the change to the deciding user and operation. For a CSV change, use the import batch ID and source row identifier to locate its audit event.

When a file moves an assignment, preview the entire batch before applying it. A later row can reuse capacity on the day the earlier row vacated. An adjacent day retains its own assignments. For a historical audit that contains a timestamp in a date field, use the retained assignment version for the corresponding change when available. Preserve the original receipt.

This change needs no migration. If reverting the application, pause the affected allocation writes, imports and final-stage decisions or keep them on a compatible writer. Before resuming, verify a move off an occupied day, an over-limit row on the adjacent day, and the resulting dated audit. Keep earlier assignment versions, audit events, approval records and work evidence.

## Approval and allocation channel preferences

In Notification Center, open **Notification Preferences** for the scoped employee. `ApprovalRequested`, `ApprovalDecided` and `AllocationChangeApproved` each have a required inbox receipt and separate Email and Teams choices. The allocation choice is available before an administrator adds a template. The dispatch worker checks current preferences, releases and the recipient’s destination before sending.

The preference API reports required in-app delivery even when an older row stored `false`. Reading the preference preserves that row. An authorized channel save records its actual prior values and the new settings. Canonical informational completion and invoice-success events retain their own in-app and digest choices.

For application rollback, retain preference records and audit history. On an older build, the allocation controls may be absent and a displayed in-app opt-out can disagree with the committed inbox receipt. Verify delivery against the receipt and attempt history.

## Operational alert preferences

For an invoice export failure or degraded integration, check the designated recipients, configured alert route and delivery history. Notification Center shows the mandatory in-app policy for `invoice_batch.export_failed` and `integration.delivery_failed_or_degraded`. An authorized personal preference write for either event returns HTTP 409 with `OPERATIONAL_ALERT_POLICY_MANAGED`. An existing preference row reports `in_app: true` and `external_delivery_policy: ConfiguredAlertRoute`. Its historical Email and Teams flags describe prior personal choices. The configured operational route governs external delivery.

Application rollback requires no migration. Preserve preference rows, audit history and alert receipts. Older applications can display or save a personal opt-out for these alerts. Verify their actual delivery through the operational route and receipt history.

## Trace a corrected timesheet approval

Run `node tests/work-approval-postgres-smoke.mjs` only against disposable synthetic PostgreSQL. The approval history check expects SQLSTATE `55000` from `reject_commercial_draft_rewrite()` on every attempted update and deletion. Investigate any other error or missing fixture before accepting retention evidence. Keep the original receipts intact and record corrections through the application.

Find the timesheet in the approval desk for its legal entity. A corrected submission returns to **Pending**. The reviewer, decision time and rejection reason from the previous review remain available in its retained history. The original approval ID and its creation time stay stable. Use the submission sequence to distinguish reviews.

For new corrections, find **Resubmit Timesheet Approval** in the scoped audit trail using the approval ID. Its old and new values show the previous decision and the pending state. The operation ID links the receipt to the source submission. A CSV correction also records the import batch ID. A failed receipt write rolls back the correction. For historical pending rows saved by an older application, the approval desk and SLA report omit stale decision fields while preserving the stored row.

To roll back, deploy the previous application and keep the approval records, audit trail and submission history. No migration is required. On the previous build, check the latest submission and its decision history before interpreting a reviewer or decision time on a pending row.

## Trace a timesheet entry replacement

For a saved governed CSV apply, find **Record Import Batch Outcome** by the import batch ID in the scoped Audit Trail. It records the actor, active role, source, operation, correlation, status and counts for successful, partial and rejected-only batches. Use Import / Export for authorized row diagnostics. After an unconfirmed versioned apply, resend the original request with its original key to retrieve the retained result. An audit write failure rolls back the batch and all accepted rows. Rollback to an earlier application preserves existing receipts. Earlier applications omit this batch-level event on new imports.

In the selected legal entity, use an account with `audit.view` to read `GET /api/audit-logs`. Find the `Timesheet` record for the timesheet ID and operation ID. Web saves record **Create Timesheet** or **Update Timesheet**. Timesheet Import records **Import Create Timesheet** or **Import Update Timesheet** and includes the import batch ID.

Compare the two `entryEvidence` lists by date, project or client, work type and category. Each row carries its physical entry ID, exact saved hours and billability. Replacing a week assigns new physical IDs. A change can move work between dates or projects even when the totals match. The general audit retains the existing evidence and source references. Authorized work reviewers can consult the submission history for submitted remarks.

To roll back, redeploy the preceding application and retain the audit and work records. This change requires no schema migration. Earlier audit rows and new writes made on the older build may contain only entry IDs and evidence references. Use contemporaneous submission evidence where available. Treat missing historical entry detail as unknown.

## Trace a timesheet decision

Use an account with `audit.view` in the selected legal entity to read `GET /api/audit-logs`. Find the **Timesheet** entry for the source ID and decision operation ID. The old and new header values show the status, who approved or rejected the timesheet, the decision time and any rejection reason. The approval desk records an **ApprovalRecord** entry for the same operation. A configured stage records a **WorkApprovalInstance** entry. An intermediate stage leaves the timesheet submitted. A legacy approval desk cancellation records the approval as cancelled and the timesheet as rejected.

If an audit write fails, check the request and approval history before resubmitting. Retry a configured decision with its original request ID. To roll back the application, deploy the previous tested revision and retain existing audit rows. This change requires no migration.

## Trace a leave decision from the approval workspace

Use an account with `audit.view` in the selected legal entity to read `GET /api/audit-logs`. Find the **LeaveRequest** entry by leave request ID. Its operation ID links the saved leave status to the approval record or configured stage that decided it. Check the prior and new status, approver reference, decision time and recorded decision reason. An intermediate stage that leaves the request submitted has a stage entry only.

If the transaction fails, inspect the request status and approval history before retrying. For a configured stage, retry the original decision identity. To roll back, revert the application revision and retain the audit log. Earlier decisions keep their original evidence, and this change requires no database migration.

## Legacy approval and allocation notices

If the organization selector cannot confirm access after an outage, use **Try again** once the API is available. In Notification Center, **Retry notification reads** reloads the current inbox and settings. A delivery-history error leaves the failed-attempt count unavailable. A preference read error hides its edit controls. The retry issues reads only. Resume any separate delivery investigation from its existing receipt.

In Notification Center, open **Delivery Monitoring** for the selected legal entity. A legacy Email or Teams attempt marked **Held for reconciliation** shows its provider request ID. Match that ID against provider history to resolve an uncertain send or an expired claim. WorkOS holds that delivery during investigation. A plain **Pending** row has no verified hold displayed.

A **Failed** attempt with **Automatic retry scheduled** records a confirmed refusal. The time shown is the earliest time the worker can try that channel again. Refresh Delivery Monitoring to see whether the next attempt has run. A later attempt keeps its own receipt, and the previous attempt keeps its original outcome. Rolling back this display change restores the previous history view. Retain migration 192 and the queued retries.

Apply migration 192 before enabling the updated producers. Historical inbox items retain their original delivery history. New approval requests, decisions and allocation changes commit an inbox receipt and the selected external channels in the source transaction. The notification worker uses the committed message and checks current source ownership, employee and account scope, preferences, releases and destination before dispatch.

For a scoped notification, match its ID to `legacy_notification_channel_deliveries.notification_id` and its delivery ID to `legacy_notification_channel_attempts.delivery_id`. The attempt ID is the provider request correlation ID. An accepted send is terminal. Confirmed refusals retry after one minute with exponential backoff, up to eight attempts, honoring longer provider delays. A revoked preference, release, account or destination suppresses that delivery. Investigate an unconfirmed or expired attempt against the provider history using its attempt ID. Preserve the receipt and leave it out of automatic replay.

For rollback, suspend affected source writes and stop the dispatch workers before switching application versions. Account for pending, sending and unconfirmed deliveries and retain migration 192 and both ledgers. Resume processing with a compatible worker. If the rollback build sends inline, disable the notifications module release for the affected organizations before resuming writes and keep optional delivery disabled until the compatible producer and worker are restored. Coordinate the wider notification-release impact with the deployment owner.

## Tracing a Teams mapping change

Use the `teams-link-ref-` value to match a Teams mapping audit entry to its integration event in the selected legal entity. The audit entry shows the prior and resulting status. The three change indicators show whether the provider identifier, account address or tenant changed. Authorized operators can inspect current values in Teams Mapping.

Apply migration 142 before starting the updated application. It assigns references to existing mappings and preserves their current values and historical evidence. When rolling back the application, use a revision compatible with the migrated ledger and retain the additive database change. Preserve existing history under the buyer's retention policy.

## Tracing a Teams action

Find the action's non-bearer reference in Teams creation, delivery and execution history for the selected legal entity. Match each integration event to its audit by operation ID. The delivery audit records the recipient, notification and channel result. The recipient's message carries the action link. The execution audit shows when the action was consumed and, for a decision, links the pending and resulting approval states. The decision stores the same credential-redacted reason in approval history and the audit. If execution audit persistence fails, the token stays unused and any affected approval stays pending. Retry the original action after the audit store recovers.

Apply migration 191 before enabling manual Teams action sends. WorkOS commits the notification, send intent and reservation audit before contacting the provider. If the selected scope, operator authority or Teams release no longer allows delivery after reservation, WorkOS records a failed attempt and retains the notification. Once authority is restored, use that attempt to retry the original notification. Use **Recover original send** to check the retained receipt after a lost response. A confirmed refusal allows **Retry Teams delivery** against that specific attempt. The original notification stays linked and successful companion channels are preserved. An unconfirmed result stays available for reconciliation with provider history. Historical sends with matching scoped audit receipts are recovered from those receipts. Audit and integration history and audit CSV exports mask old action links and standalone action credentials identified from a link in the same record.

Run `node tests/manual-teams-action-send-postgres-smoke.mjs` and `npm run test:notification-diagnostics-browser` against disposable PostgreSQL and Chromium for the send, recovery and replay checks. Use a rollback build that understands the retained send intent and attempt records. If the rollback build predates migration 191, suspend Teams sending until a compatible build is available. Retain migration 191, existing tokens and delivery audit history.

## Checking commercial evidence awaiting billing registration

Open the managed-service contract's closure inspection with commercial view and service-period registration access. Check the count and retained amount for each currency. After issuing a review through the governed billing workflow, reopen closure inspection and follow the charge in the billing-confirmation counts. Separate eligibility and terminal-closure decisions continue to use their own controls. Application rollback restores the prior closure view without a database migration.

For accepted unit receipts, open closure inspection for the contract or a single engagement with commercial view and service-unit registration access. Compare the currency total with the registration preview. The receipt count reflects charge records. Inspect the original receipts for delivered quantities.

For an approved retainer statement, open the contract's closure inspection with commercial view, retainer registration, billing-rate and utilization access, and contract-wide worker visibility. Compare the retained amount with the latest approved statement. If the view reports overlapping periods, reconcile the approved statements before using a total. Open retainer billing registration to verify current work and the responsible engagement before issuing.

### Rejecting a request

In the shared approval inbox or team leave calendar, select Reject and enter the reason for the requester. Cancel the prompt to leave the request pending. The recorded reason appears alongside the rejected status in Approval History and on the worker’s leave request. For generic approvals opened through a Teams link, enter a decision comment before selecting Execute Action. A missing reason leaves the link available for retry.

## Review protected delivery history

In Notifications, select the external delivery event and choose **Refresh protected delivery status**. Check the current organization and legal entity before editing a policy. A saved revision applies to new notices. When switching events, refresh again. An access or service error leaves history unavailable. Verify your role and scope or restore the service before retrying. Only a successful read can show an empty result.

The panel groups up to 100 recent records by delivery. Expand a delivery for its attempt times and outcomes. A retry time belongs to the delivery. An unconfirmed result requires the restricted attempt ID and provider reconciliation before any resend. A simulation gives no evidence of external delivery. Even provider acceptance leaves recipient receipt unverified. Keep reconciliation details in restricted operations records.

Run `npm run test:notification-diagnostics-browser` and `node tests/protected-approval-channel-postgres-smoke.mjs` against disposable PostgreSQL. To roll back the display, restore the preceding frontend through review and preserve policies, queue entries and attempt history.

## Reconciling notification setting changes

Use deployment audit history for notification templates and the selected legal entity's audit history for worker preferences. Match the saved row ID and compare the before and after values. A repeated save against the same event and channel can update a template even when the request omitted the row ID. If a save fails, reload the setting before retrying. Reverting this application change requires no migration and preserves retained audit history.

Run `npm run test:notification-diagnostics-browser` against disposable PostgreSQL and Chromium for release verification. The journey checks the diagnostics request for each selected legal entity after navigation, then verifies its returned rows, redaction and corresponding table display.

## Interpreting forecast allocation pressure

For each checkpoint, count the eligible workers and multiply by 100 to obtain capacity in allocation percentage points. Compare this with active allocations for those workers on active or proposed projects in term that day. The project indicator counts in-term projects below 100 allocated points at the final checkpoint. Diagnosing an actual staffing shortage requires the project's demand evidence. A zero eligible roster leaves pressure unavailable. Reverting the reporting change requires no migration.

## Reconciling a forecast period

Use the source and horizon end dates displayed on the compatibility forecast or retained in the CSV. The existing UTC month-overflow rule applies each offset to the original source date. For example, one and two months from 31 January 2026 give 3 March and 31 March. The exact checkpoint labels distinguish those observations. Refresh the report if its period could not be confirmed. Reverting this presentation change requires no data migration.

## Checking missing utilization logs

Select the reporting month, then open **Review workers without logs**. Each listed worker is eligible in the scoped report roster and has no timesheet of any status in that period. For a displayed week, coverage counts distinct eligible workers with a non-draft log divided by the eligible roster. Historical results use the compatibility report roster. A reporting period with a different historical workforce requires dated workforce evidence. Reverting this presentation change requires no data migration.

## Interpreting compatibility actual utilization

For an approved timesheet, compare billable hours with the configured expected weekly hours. A measured zero is valid. For an unavailable result, check approval status and weekly capacity before using the value in a comparison. The global CSV preserves the same distinction. Weekly reconciliation requires a comparable plan for every approved worker before displaying a gap. Use the governed report when effective available capacity is required. Reverting the presentation change requires no data migration.

## Configure record retention

Apply migration 225. Open **Governance Settings → Manage record retention**. The deployment administrator sets the minimum for each record category. A legal entity operator may extend the minimum in the selected entity. A blank duration represents indefinite retention. Enter a hold reference when a hold applies and include the approved decision reference or reason when publishing. A hold in either scope suppresses review. The selected entity shows the effective cutoff, which uses the server’s UTC date.

For an interrupted response, choose **Retry the same publication** or reload the policy and inspect its latest revision. Review candidate records using the published cutoff, recorded holds and buyer approvals. Use the archive or maintenance procedure approved for those records. Retain audit, contract, invoice and financial evidence required by policy. A release rollback retains migration 225 and the policy ledger. Record policy approval and the operational owner in buyer handover. [Policy specification](../03-specifications/RETENTION_POLICY_SPEC.md) · [Buyer checklist](BUYER_HANDOVER_CHECKLIST.md)

## Verify production mutation and audit evidence

Run `npm run test:audit-governance` against a disposable local PostgreSQL 16 instance configured through `WORKOS_TEST_DATABASE_URL`. The command creates and removes its own randomized database. It captures the test-mode application's mounted write routes before the listener starts and compares them with the production mutation review. Add a cited regression case when a new write route changes the inventory. Use the same candidate's packaged readiness and restore receipts for the release checkpoint. [Production mutation review](../04-quality/PRODUCTION_MUTATION_REVIEW.md) · [WOS-03 acceptance evidence](../04-quality/WOS_03_ACCEPTANCE_REVIEW.md)

For WOS-CORE-005, run `npm run test:audit-record` and the [browser journey](../../tests/import-audit-journey-browser-smoke.mjs) with a disposable local database. In Audit Trail, open an entry with the keyboard and compare **Previous value** and **New value** against the selected-row report and full traceability download. A recorded `false` or `0` must remain visible. A present empty string appears as `""` after CSV parsing. Missing snapshots retain the existing fallback.

An older null snapshot cannot establish which value was originally supplied. Never backfill a guess or mutate audit history. Preserve the operation reference, verify independent source evidence and record any authorized correction as a new event. A rollback to the older writer risks dropping new scalar values. Suspend affected writes until the fix is restored. No database migration is needed.

## Exporting selected audit history

In Audit Trail, select the legal entity and filter its history. **Export Logs** exports the visible selection, and **Report** exports the open entry. Both actions require audit and report export access. If the export could not be confirmed, look for an **Export Audit History** entry before retrying. The receipt records UTC generation time, selected row IDs, file bytes and SHA-256. Reload if any entry has aged out of the latest 500 records. Application rollback requires no migration and preserves the export receipts.

Use **Full Traceability Audit** in Reports Center or Import / Export for the latest 500 records in that legal entity, including their provenance columns. The downloadable file name appears on the retained import/export history row.

## Updating deployment image pins

The Dockerfile selects one Node/Alpine image index for both build and runtime. The Compose database and CI service select the same PostgreSQL image index. Record the official multi-platform digest and supported buyer architectures when refreshing a pin. Apply a PostgreSQL digest update to both files in one PR and retain the successful migration, restore, startup and container checks. For a major PostgreSQL upgrade, follow a separate data conversion and recovery plan. Reverting a Git pin alone does not downgrade an existing database.

## Retrying approval browser checks

In WorkOS CI, use **Verify approval and delegation browser journeys** for staged work approvals in PostgreSQL, UTC deadline notices, delegated approvals, calendar and configured leave, reviewed approval batches, and material assignment approvals. The buyer import, audit and client-profile browser tests run in **Run application and deployment checks** before packaging. The milestone invoice lifecycle and billing PostgreSQL tests run in **Verify commercial policy and profiles in PostgreSQL**. **Verify invoice batch approval and billing reconciliation** runs the invoice batch approval, upgrade and browser checks alongside scoped T&M control-total and CSV checks. Retry that job for a transient failure in either group. Each job uses its own PostgreSQL service. The final gate requires every job result before it publishes the tested image.

For a transient failure, rerun failed jobs on the same workflow run. Successful jobs and the staged deployment artifact can be reused. Confirm the final gate publishes the image for the same tested revision. To restore the previous scheduling, revert the workflow change and run the required checks again. Scheduling changes require no database action.

## Verifying the tested container

Download the `tested-image-<commit>-<attempt>` artifact from a successful WorkOS CI run, compare the ZIP SHA-256 with the digest published by GitHub Actions, and unpack it in an empty directory. For buyer handover select the accepted main or release commit. For a pull request select the tested merge revision recorded by Actions, which can differ from the branch head.

From a trusted WorkOS checkout containing the verifier and matching notice collector, use Node.js, Docker and tar. Keep the extracted directory unchanged during verification. Supply the full tested revision from Actions. Use the following command for buyer handover in Bash or PowerShell.

```bash
node scripts/verify-tested-image.mjs "<extracted-directory>" "<expected-tested-commit>" --handover
```

The verifier checks all payload checksums, the saved image configuration and the revision label before loading the archive. It then checks the imported revision, platform and ordered layer digests. Stop if it exits unsuccessfully. Record the JSON receipt with the artifact digest. New bundles record the configuration digest in `image-id.txt`. Docker may use a different local image ID, depending on the image store. Use the reported `dockerImageId` for commands against the loaded image.

New bundles include the checksummed base-runtime-inventory.json. It records the installed Alpine package origins, versions and declared licenses from the image’s package database, and preserves the shipped Node.js license text with its SHA-256. The verifier regenerates this file from the imported image with networking disabled.

Handover requires exactly eight regular payload files and `SHA256SUMS`. Keep operator notes outside that directory. The verifier checks the saved configuration digest and compares the CycloneDX dependency inventory and stylesheet notices with the loaded image. It also regenerates the npm notices inside the image. These comparisons use read-only containers without network access. Require both `baseRuntimeInventoryVerified` and `applicationEvidenceVerified` to be true.

For historical verification only, omit `--handover`. Older seven-payload bundles report the missing base inventory and cannot pass the handover check. If a check fails, stop handover, preserve the evidence and obtain a verified copy of the accepted artifact. Never repair a mismatch by regenerating the manifest. If the verifier needs rollback, revert the tooling change through review and hold handover until equivalent comparisons are available.

The bundle includes the installed application's production npm dependency graph in CycloneDX format and an Alpine package inventory. The checksummed npm-third-party-notices.json preserves installed npm notice files, including vendored notices and root README licence sections. Review any packagesWithoutRootNotice entries and separately reconcile frontend assets, base-image components and source-distribution terms before buyer handover. Keep the accepted bundle and its Actions artifact digest in buyer-owned storage before the seven-day CI retention window ends. Use the image ID reported after verifying the previously accepted bundle for application rollback, following the release-specific database compatibility plan. Image checksums verify file integrity. Buyer approval and release signing remain separate gates.

For an integration PR, record the base SHA, head SHA and GitHub test merge from the successful run. Match the archive’s `source-commit.txt` to that merge. When reporting that the PR head itself was tested, compare the Git trees of the merge and head. If they differ, identify the tested tree explicitly. Retain the ZIP with its SHA-256 and image ID so that the same package can be checked after Actions retention expires.

Build locally labeled release images from the exact Git tree. In Bash, pipe `git -c core.autocrlf=false -c core.eol=lf archive "$revision"` into `docker build --build-arg "BUILD_SHA=$revision" -t "workos-release:$revision" -` from the repository. The packager compares the paths and exact bytes for `server`, `shared`, `package.json` and `package-lock.json` and checks the migration runner’s manifest before it creates the bundle. If verification reports a difference, rebuild from the committed tree with line-ending conversion disabled.

To reproduce the packaged frontend independently, use the pinned source with its original Git line endings, install the pinned dependencies in that source tree and supply the same public build settings as the Docker build. Compare the paths and SHA-256 digests of all files in `dist` with the image’s `/app/dist`. A Windows checkout that converts static assets to CRLF changes their bytes.

The frontend build records the installed Tailwind versions and their licence texts in `dist/stylesheet-notices.txt`. Release packaging extracts that file from the tested image and includes it in `SHA256SUMS` alongside the runtime npm notices. The build stage creates the CycloneDX inventory offline from the installed production dependencies. Packaging extracts it from the tested image and matches every listed package path, name and version against the live notice inventory. The runtime ships Node for service startup and migrations. Build-stage npm, Corepack and Yarn are absent from the shipped image layers. The archive verifier accepts a single runnable image either directly or in an OCI index with its associated BuildKit attestations.

Run `node tests/production-frontend-browser.mjs` with Chromium available to exercise the compiled preview. The test also stops its synthetic upstream and checks for HTTP 502 over a new client connection.

## Maintaining a standing margin threshold

In Commercial Amendments select the managed-service engagement and a newer contract version adopted by its parent. Enter the threshold, effective date, reason and approval reference. Review the before and after terms, confirm, and verify the saved version in protected history. Clear an existing threshold to disable it through a subsequent amendment. Roll back the setting with a later effective amendment so the prior approval remains auditable. No schema migration is required.

## Reviewing managed-service margins

Select **Service controls** on the managed-service engagement. Confirm the engagement code, legal entity and role. If an option is missing, check commercial contract visibility and the corresponding grants. Margin inspection needs service margin, service cost, cost candidate, employee and utilization visibility with engagement-wide worker access. Recording requires the separate margin recording grant. Policy scheduling uses `commercial.service_units.policy` even on fixed periods. Recipient configuration uses `commercial.service_margin_risk.configure`. Do not grant unit capture or add placeholder dimensions to reach these tools.

To roll back the controls, restore the previous frontend bundle. Earlier versions expose the policy editor through period valuation but may hide individual margin and alert settings without unit dimensions. Preserve existing policies, retained amounts and alert history.

In Commercial Drafting, open the engagement list and select the portfolio month and threshold. Review all pages. A missing retained version requires the authorized reviewer to inspect and retain the individual engagement month. A missing percentage requires checking its revenue denominator and source coverage. After correcting evidence, retain a new version and rerun the report. Verify the report with the buyer's intended financial role and legal entity. A change in role or worker visibility can remove engagements from the result.

This read-only report adds no migration. Reverting its application release preserves the individual engagement snapshots.

## Cached browser performance

Run `npm run test:standard-profile-browser` with the locked Chromium available and `WORKOS_TEST_DATABASE_URL` pointing at a disposable local PostgreSQL service. The command builds the release frontend and uses the API's existing static serving and cache rules. The database starts with 250 synthetic worker accounts and 10,000 work entries. Choose an isolated checkout for the build and run the measurement while the host is otherwise idle.

The rehearsal uses a 1440 × 900 viewport, 40 ms configured network latency, 50 Mbps download, 10 Mbps upload and Chromium CPU throttling at twice the host's normal execution time. Each page loads once in a new context, then reloads five times with the same authenticated session and browser cache. The dashboard must show the report from the server, and the timesheet workspaces must have Save Draft or Ops Export available. Each warm load must finish in 3,000 ms. The command returns a failure when a required timing, cache or page check fails. The result reports each load, cached production assets and decoded bytes from the legacy timesheet and Approval Desk routes. Keep the timing output with the exact source revision, hardware and deployment conditions when recording evidence.

The Approval Desk opens on Pending Review. Status and week selection scope the server read, and the week selector uses the complete set of weeks the active role can see. Each work page includes at most 100 timesheets. The browser gathers pages within the selected status and week to preserve consultant and project filtering, bulk selection and CSV totals. Broad history selections can take longer than opening the desk. Reconciliation after a bulk decision reads only the selected records under current server permissions. If rollback is needed, restore the previous application image. This change has no database migration.

Buyer acceptance uses the chosen buyer infrastructure, laptop and access configuration. The local rehearsal uses an emulated connection and synthetic sessions.

## WOS03 integration verification

The WorkOS CI job **Verify commercial drafting, lifecycle and notices** runs the drafting, governed lifecycle and notification checks on its own PostgreSQL service, alongside the remaining commercial, browser and database jobs. **Validate application, migrations, and container** requires every verification job to pass before publishing the tested image on code changes. On prose-only changes, the final job checks that every application verification job was skipped and the full-history secret scan passed. Run `node tests/container-inputs-smoke.mjs` with Bash available to verify these outcomes and the artifact handoff. Reverting the scheduling change restores the previous serial placement of the same checks.

The job **Verify commercial policy and profiles in PostgreSQL** runs seven checks alongside the application contract job. It covers governed amendments, budget stages and thresholds, purchase order release, contract terms, T&M valuation policy and scoped client profiles. The job uses the shared locked install and build on a separate PostgreSQL service. On code changes, a failure, cancellation or skip blocks final image publication. On prose-only changes the job must skip. To roll back this schedule, revert the workflow change to return the same commands to the application contract job.

Run `node scripts/scan-bootstrap.mjs --self-test` as a required gate. It scans the candidate and checks adversarial fixtures; passing dependency audit alone does not satisfy it. Test credentials must remain ephemeral or explicitly approved placeholders. Keep the validation runner on Ubuntu24.04 while using the current Playwright lock; Ubuntu26.04 browser installation failed before tests in run43557067008. Changing the runner or browser version requires fresh browser acceptance.

When a setup operator publishes a new organization catalog version that ends its predecessor, check **Close Superseded Catalog Version** and **Create Catalog Item** in the selected legal entity's audit history. Both rows share one operation ID. The closure record retains the old and new end dates. An audit failure rolls back both catalog writes. Application rollback requires no migration and preserves the catalog history and recorded audit.

When a working calendar or holiday revision ends its predecessor, check **Close Superseded Calendar Version** or **Close Superseded Calendar Holiday Version** in the selected legal entity's audit history. Match its operation ID to the new version's audit record and verify that the preceding version ends the day before the successor takes effect. An audit failure rolls back both versions and their audit writes. Application rollback requires no migration and preserves the retained versions and audit.

Use designated organization audit access to inspect **Close Superseded Organization Profile** and **Close Superseded Terminology Version**. The publication and predecessor closure share an operation ID. In the profile publication payload, `name` identifies the profile version and `organizationName` shows the live organization name at that point in the transaction. An audit failure rolls back publication and its associated writes. Reverting the application preserves the versions and audit records already stored.

Use the selected legal entity's audit history to inspect **Close Superseded Legal Entity Profile** and **Update Legal Entity**. Match the shared operation ID. Compare the predecessor ID and its inclusive end date in the closure receipt with the successor's first effective date. An audit failure rolls back the version changes. Application rollback preserves the retained profiles and audit records.

In the selected legal entity, match **Close Superseded Worker History** and **Worker Lifecycle Transition** by operation ID. Compare the predecessor ID, status and inclusive end date with the successor history record. The setup transition and its replay require the active role's worker relationship. A failed audit write rolls back both history and status changes. Preserve the history and written audit when reverting the application.

For worker exits and reactivations through employee save, deactivation or Employee Master import, match **Close Superseded Worker History** to the employee mutation by operation ID and employee ID. For imports, match the batch and source record as well. An audit failure rolls back the history and related worker and identity changes. Preserve retained history and audit records when reverting the application.

In the selected legal entity's Audit Trail, use **Synchronize Worker Account Access** for employee save, Employee Master import, deactivation and governed worker transitions. Match the operation ID to the worker change and, for imports, the batch and source employee code. A new account has an empty prior value. For an existing account, a prior `scope_active` of `null` means it had no membership row in that legal entity. Compare the new account status and membership flag to see the access granted. Unchanged access produces no additional entry.

If the account audit fails, the worker, account and membership changes roll back together. Retry a versioned import with its original idempotency key. To roll back the application, redeploy the prior tested revision and preserve audit rows. This change requires no migration and adds evidence prospectively.

For employee save and Employee Master import, use the employee audit entry to compare `mapped_country_director_ids` before and after a change. These IDs are the mapping rows saved for the worker, including the primary director. Import entries retain the batch and source record references. A failed audit write rolls back the mapping with the employee transaction. An application revert requires no migration. Preserve existing audit entries.

Before accepting PR41 against updated main, run its existing browser, migration, identity and API checks plus `npm run test:import-audit-journey` with a disposable local PostgreSQL service and installed Chromium. The journey uses two synthetic named accounts and the actual UI/API/database; it must not reach external providers. See [integration acceptance](../tasks/WOS-03-INTEGRATION-ACCEPTANCE.md). This increment adds no migration. A code rollback must preserve existing audit/import evidence and migration history; do not erase evidence to restore an older UI. Passing this journey does not establish retention-policy or buyer OIDC acceptance.

## Purpose

Provide a repeatable buyer-owned release, deployment, verification, rollback and operating process. Provider-specific commands will be added with implementation artifacts; this document defines mandatory control flow.

## Chart dependency audit

[GHSA-mc5p-3gj7-h877](https://github.com/advisories/GHSA-mc5p-3gj7-h877) affects es-toolkit 1.46.0 in the earlier Recharts tree. The updated lockfile resolves 1.54.0 within the existing dependency range. Require a stable 1.x version at or above 1.53.1 for every instance.

Run `npm ci`, `npm run test:dependency-security`, `npm audit --audit-level=high`, `npm run test:forecast-utilization-read` and `npm run build`. With the browser fixture server running, use `npm run test:forecast-utilization-browser` to check the chart, limited visibility and export behavior. Refresh any pending merge evidence against the repaired lockfile. If the upgrade regresses, hold the release and test another patched version instead of reinstating 1.46.0.

## Release preparation

The [main dependency repair](../tasks/WOS-03-MAIN-DEPENDENCY-REPAIR.md) documents the locked versions and negative regression checks required after the 2026-11-14 audit failure. Install with `npm ci`, run `npm run test:dependency-security` and the existing application/production/migration gates, and retain a current `npm audit` result. Do not disable the high/critical audit gate to merge documentation or reuse passing checks from an unmerged feature branch. Reverting the repaired lockfile reintroduces known advisory exposure; prefer a tested forward repair.

- Freeze the exact candidate SHA and version.
- Confirm changelog, requirements traceability, known limitations and migration notes.
- Run the complete CI/release matrix.
- Build immutable container/artifact and capture checksum/SBOM.
- Verify secret/dependency scan and security finding disposition.
- Validate fresh install and supported upgrade.
- Approve backup, migration and rollback/roll-forward plan.

## Pre-deployment checklist

- Buyer-owned target environment and database identified.
- Required configuration schema passes without exposing secret values.
- Domain/TLS, identity redirect URIs and provider allowlists are correct.
- Current backup and restore access are confirmed.
- Operations owner, alert channel and maintenance window are assigned.
- Production demo seed/fallback/shared accounts are disabled.

## Deployment sequence

```text
maintenance/readiness gate
→ backup and record current version/schema
→ run controlled migration command
→ validate migration ledger/control totals
→ deploy application and job process
→ liveness/readiness
→ authentication and protected-route smoke
→ critical role and financial reconciliation smoke
→ monitor and accept
```

## Post-deployment verification

- Version/build and schema match the release manifest.
- Database, optional storage and providers report safe readiness.
- Named identity, active role and permission/data-scope behavior work.
- Representative work/approval/utilization/report flows pass.
- Commercial snapshots and invoice-ready control totals reconcile when affected.
- No secret or sensitive-value leakage appears in logs/errors.

## Verify employee current planned load

Open the Employee Workspace as the named worker in the selected legal entity. Refresh Planned Load and compare the server UTC date, planned hours and eligible capacity with the planning calculation for the same date. Check that a fixed assignment shows total hours on its card. A capacity or project source that the role cannot confirm leaves the combined load unavailable. Refresh after approved leave or a capacity correction. Application rollback uses a compatible binary and keeps assignment, capacity and leave history.

### Production browser policy

Use the configured HTTPS `APP_URL` for the browser and forward its Origin header unchanged through the ingress. Verify the content security, content-type and frame protections on both static and API responses after packaging and through buyer ingress. Confirm Entra sign-in and a same-origin authenticated operation on the selected browser. [Browser policy](../02-architecture/SECURITY_ARCHITECTURE.md#production-browser-controls)

## Rollback and roll-forward

Prefer roll-forward for migrations that have accepted production data. Application rollback must declare compatible schema versions. If database restore is required, isolate writes, restore buyer-approved backup, verify ledger/control totals and record the incident/change evidence.

## Operations

Monitor startup/readiness, authentication failures, authorization denials, database health, background jobs, integrations, imports/exports, approvals, commercial jobs, batch exports and storage. Define thresholds, owners and response time before production.

## Standard-profile API performance

Set `WORKOS_TEST_DATABASE_URL` to a disposable loopback PostgreSQL service with database creation rights and run `npm run test:standard-profile`. The test creates and removes its own database. It seeds 250 workforce accounts, 25 clients, 50 projects, 250 assignments, eight weeks of approved work (10,000 entries), 2,000 submission audit rows and 50 commercial milestones.

Each of the four direct-manager phases runs six rounds of 75 simultaneous requests. Throughout, 55 employees read their own histories and five administrators read the planned utilization report. In the first phase 15 employees save drafts. The same employees submit those drafts with their retained write tokens in the second phase. In the third, 15 team leads retrieve their current direct reports’ submitted versions under the 2,000 ms read target. In the fourth, they approve using the exact tokens returned to their own reviewer sessions. The fixture checks that employees cannot open the review list, team leads cannot see draft work there, and revoking approval access closes that route. The test verifies the 90 hours and 90 timesheets at each transition, then checks retained submitter and reviewer identities. Times include local HTTP transport, authorization, database access and response decoding. The first round counts. The nearest-rank 95th percentile must stay within 2,000 ms for reads and 3,000 ms for each mutation type. Each report must complete within 5,000 ms. The job summary records sample counts, p95 and maximum durations. Six separate waves each include five project contribution reports and 70 ordinary history reads. The report covers an eight-week period on upgraded historical data and verifies that unresolved approved work stays distinguishable from an authoritative percentage. Migration 082c indexes entry lookups by timesheet and work date. The rehearsal checks the PostgreSQL execution plan after analyzing the populated database. Schedule the index build in the migration window because PostgreSQL can block entry writes while building it. For application rollback, retain the index and migration ledger. Repeat on buyer-equivalent infrastructure and record the machine, PostgreSQL version and release commit for deployment sign-off.

### Dashboard startup

Operations Dashboard loads `/api/v1/timesheets/overview`, which returns the scoped submitted count and at most one latest approved billable-hours row per visible worker. The endpoint uses the timesheet permission and row scope. When the dashboard report is unavailable, the overview count supplies **Pending Logs**. Check the dashboard with a cached production frontend, confirm the overview request succeeds, and measure until the server-backed report is visible. The startup trace should contain no full timesheet history request. During a terminology refresh, overlapping dashboard report reads from the same authenticated user, role and organization scope share the pending response. A subsequent refresh starts a fresh scoped read. The work-date checks read the latest submission evidence once per scoped sheet and reuse those entries for reporting and export. Rehearse with representative buyer hardware and network conditions for final acceptance. No migration is required. Roll back by deploying the previous application image.

### Account role selection

Open the account menu. Compare the marked role with the current session and the available roles with the approved assignments. Check keyboard focus and the configured worker, team lead, regional owner, project and manager terms. When two assigned labels coincide, the menu uses distinct standard labels for the list. Authorization still uses the role keys.

Run `node tests/workspace-search-journey-browser-smoke.mjs` with PostgreSQL and Chromium. During a pending switch, a second choice must send no request. If the switch result is uncertain, the menu clears its active mark and announces the issue. Sign out and sign back in to verify the current role before continuing. A network failure alone cannot establish whether the server committed a switch. Check switch audit operations separately. Revert the header, role list and matching test selectors together if needed. No database rollback is required.

### Workspace header search

Compare the page shortcuts with the current account's effective permissions after sign-in or a role change. Check the directory, client portfolio, all three utilization views, imports and settings with both a removed permission and an explicit grant. A role name alone cannot confirm access. After a permission change, refresh the session before comparing local navigation. Check the API separately because the server evaluates current permissions and scope on each request.

Open the search control for permitted page shortcuts. When a search term is entered, `GET /api/v1/workspace-search` resolves the active role, legal entity, permissions and relevant worker, project and client relationships. Each response contains at most eight records with display fields and identifiers. Worker email can match an authorized record, while its address stays out of the response. An unavailable request keeps page shortcuts usable and shows the search error. The frontend cancels stale searches when the query changes or the role or legal entity switches.

Run `node tests/workspace-search-journey-browser-smoke.mjs` with the disposable PostgreSQL test service and pinned Chromium. Check the idle header request trace, entity scope, permission revocation, result cap and late responses. The schema requires no migration. Roll back by deploying the previous application image.

### Report export isolation

Audit, Data Quality and project contribution CSV transactions share a dedicated pool of up to two PostgreSQL connections per application process. Include those connections in deployment sizing. The pool uses the application's validated database transport and closes during application shutdown. Additional exports wait for an export connection while interactive queries use the regular pool. Audit receipts must commit before a CSV is returned. Run `npm run test:standard-profile` against disposable PostgreSQL to check mixed exports during an audit-write lock and match every file digest to its receipt. Measure representative buyer export volumes separately. Application rollback requires no migration. Preserve completed receipts and allow in-flight exports to finish during a planned cutover.

The staged workload then adopts a two-stage policy through the API for 90 additional workers. It measures submission, first-stage approval and final approval separately. Each wave issues 15 commands alongside 55 personal-history reads and five utilization reports. Decision traffic is concentrated on the named reviewer for each stage. Reviewer source reads happen before the timed decision. The first stage must leave every sheet submitted with no final decision. The final stage must retain the approved state, both independent reviewers’ decisions and all three in-app handoffs. The same latency thresholds apply.

## Retrieving older rate candidates

Open the contract, engagement or worker and select **Load candidates**. Use **Older candidates** to continue from the last version on the page. **Newer candidates** returns toward the latest records. Reloading the first page includes newly recorded candidates. Each page requires the current billing or confidential cost permission for the selected source.

## Reviewing corrected work

For direct timesheet status integrations, retain the `write_token` from the reviewed timesheet and send it as `expected_write_token` with the approval or rejection. A 409 with `WORK_REVIEW_VERSION_CHANGED` requires reading the revised entries and making a fresh decision. Never fetch a new token solely to retry an old decision. The web desk supplies the token for every connected decision. The legacy API continues to accept calls that omit it.

## Bulk timesheet approval recovery

Review the selected employees and weeks before confirming. Expand **View individual outcomes** to see the current recorded status and whether each command was acknowledged. A missing acknowledgement can accompany a committed approval. Review any timesheet still submitted, including its pending approval stage, before retrying. If the status refresh fails, use **Reload approvals** to retrieve current records before another decision.

## Direct-report review access

The team-lead approval desk requires timesheet submission and approval permissions plus a current direct reporting relationship in the selected legal entity. A reassignment removes the former manager’s access on the next list or history request. Draft work stays in the employee’s personal workspace. If expected submissions are missing, verify the employee’s manager, legal entity, status and the reviewer’s active role and permissions.

## Approval scope changes

Switching the organization scope closes the approval workspace, including any unsent correction reason. If the application did not reload automatically, select **Reload approvals**. If a switch interrupted a submitted decision, reopen its original scope to verify the recorded status before retrying.

## Timesheet approval CSV performance

Run `npm run test:timesheet-export-browser` with the locked Chromium version and the disposable PostgreSQL service. The test exercises the approval page and verifies focus, row order, formula escaping, audit and cancellation. Its large-file check expands a scoped API response to 10,000 entries in the browser fixture. For buyer acceptance, repeat an export on representative devices and measure time to download with the buyer’s actual volume.

## Reconcile recovered access

An archive can match every financial record and still contain a grant withdrawn after backup. During [recovery](#backup-and-restore), keep inbound traffic, scheduled workers and outbound delivery off the target. Use a separate recovery operator and keep the runtime login disabled during comparison.

1. Record the restore point and the latest independently retained access decisions through the incident cutoff. Compare account status, identity mappings, role and scope assignments, delegations, personal grants, permission history and session revocations. Match the affected subjects, permissions and decisions. Equal counts alone cannot establish a match.
2. Compare the effective privileges of the application and worker roles with the approved deployment configuration. Include role memberships, table and view access, row security and function execution. Restored database grants and separately provisioned cluster roles both affect access.
3. Hold cutover if evidence is incomplete or differs. Obtain a later verified recovery point or reconcile the missing decisions through the buyer’s authorized process. Preserve audit history and repeat the comparison. If a prior session could regain access, rotate the session signing secret across all application instances before restarting. This signs everyone out. Never restore the retired secret during rollback.
4. Enable only the verified runtime accounts on the isolated target. Check rejection of invalidated sessions. Verify fresh sign-in for an authorized user and an active user whose grant was removed. Confirm permitted work and denied protected reads using the API and browser. Record status codes, audit references and the decision to reopen or hold. Keep credentials and session values out of the evidence.

The current-schema path of `npm run test:restore` exercises an earlier contract archive, a later grant withdrawal and logout, then a fresh archive. The older copy stays offline. The test compares access records before checking the recovered API. Only the disposable test services share a temporary signing key in memory. The exact signed-out session must return HTTP 401 with SESSION_REVOKED on both source and restore. A fresh session for that reader must return HTTP 403 on the restored workspace. Never reuse the test key or retain session credentials as evidence. Buyer evidence still needs the external decision record, actual roles and signing-key procedure.

## Backup and restore

Before starting the API in step 4, [compare restored channel deliveries](#compare-restored-channel-deliveries). The API starts workers. An older archive can put messages already delivered back in the queue.

1. Record the application commit, database version, migration ledger, backup timestamp and approved reconciliation totals. Configure buyer-controlled encrypted storage, access, retention and an off-site copy. Provision cluster roles, extension binaries, deployment secrets and external document storage through their respective recovery procedures.
2. Use the matching PostgreSQL client tools. Supply connection details via a protected service file and password file. Run `pg_dump --format=custom --no-password --file=workos.dump --dbname=service=workos_backup` into a restricted directory. Verify the stored archive checksum against the digest recorded at backup time. Retain a separate [access reference](#compare-restored-access-records) and compare it before starting the restored service.
3. Provision a fresh isolated recovery database with the expected owners. Verify the target service points to it, then run `pg_restore --single-transaction --exit-on-error --no-password --dbname=service=workos_recovery workos.dump`. Keep outbound integrations disabled. If restoration fails, investigate before retrying in a new recovery database.
4. [Reconcile recovered access](#reconcile-recovered-access) before enabling the application login. Start the matching release in isolation. Check the ledger, audit continuity, financial totals, authorized and denied role journeys, and an audited write. Record elapsed recovery time and the latest recovered transaction against the buyer’s RTO and RPO before authorizing cutover.
5. For synthetic release evidence, point `WORKOS_TEST_DATABASE_URL` at a disposable loopback PostgreSQL instance with database creation rights and run `npm run test:restore`. The test uses disposable source and recovery databases and compares row counts and fingerprints for every public table before starting the recovered API. It checks the original audit rows and verifies that an audited write after recovery retains the actor, scope, operation and protected snapshot. The same rehearsal checks scoped history and CSV export after restoring both the current and historical 082p archives.

**Before step 4**, [compare recovered invoice records](#compare-recovered-invoice-records) against an independent capture taken at the last verified source cutoff.

### Compare recovered invoice records

Keep the application, workers and outbound delivery stopped. Run this comparison before starting a recovered release. A complete backup can predate an accepted export or confirmation. Access checks, empty notification queues and equal totals alone cannot establish the latest billing state.

1. Freeze source writes and wait for in-flight work to finish. Use the matching release, verified database connection and approved migration configuration. Run `node server/invoice-recovery.mjs --capture` on the authoritative source. Require exit 0 and retain the single JSON line unchanged in independently protected storage. Record buyer, database, release, UTC cutoff and archive identity separately. Renew the capture after later activity. The fingerprint is sensitive and cannot authenticate its own origin.
2. Verify the evidence and the target connection. In a shell with byte-preserving input redirection, run `node server/invoice-recovery.mjs --compare < protected-invoices.json` on the isolated recovery database. Use an authorized reader with full visibility. Both operations read the migration ledger and invoice records in a consistent read-only transaction. Allow time and resources for a full scan including payloads.
3. Require exit 0, `matches: true` and zero unresolved provider reservations. Exit 2 indicates a difference or a reservation lacking a terminal result, even if the copies agree. Exit 1 indicates unavailable evidence, such as a failed read, incompatible migration ledger or malformed reference. Hold on any other output, interruption, untrusted evidence or missing source. Never substitute a capture made from the target.
4. On hold, preserve both histories and reconcile with Finance against the original batch, request IDs, immutable CSV bytes, signed totals, confirmations and downstream receipts. Check rejected and uncertain deliveries with the provider. Recover a newer copy or complete authorized reconciliation before repeating the check. Never resubmit an export or confirmation to fill a gap.

The comparison covers the register and eligibility events, reservations and cancellations, batch reviews, CSV requests and results, provider attempts, manual confirmations, reversal decisions and audit records with invoice entity types. A match describes this inventory at the recorded cutoff. Separately verify source completeness, later activity, upstream work and contracts, independent downstream records, access, notifications and audit continuity. This is an operator step. The server does not enforce it on startup. If rolling back the tool, retain protected evidence and keep billing paused until those checks are complete.

### Archive compatibility

Migration 082q sets a fixed function lookup path for the CHECK validators that call other WorkOS functions. This lets PostgreSQL validate populated policies during archive restoration with its empty session search path. Apply 082q before taking the release backup, then rehearse that archive on a fresh database. Archives made before 082q retain their original validator definitions. Where the source is still available, migrate it and take a new verified archive. Retain the validator settings on application rollback.

**Recovering an 082p archive when the source is unavailable.** Use a trusted PostgreSQL custom-format dump from a database whose last migration was `082p_wos06_retainer_credit`. Provision a fresh isolated database from `template0` with the expected owner roles and extensions available. Keep application traffic and external integrations disabled. Configure a libpq service for this destination and an owner-only temporary directory on an encrypted volume with room for the expanded SQL. From the release checkout, run:

```sh
PGSERVICE=workos_recovery TMPDIR=/secure/recovery-tmp node scripts/restore-082p-archive.mjs /secure/backups/workos.dump
```

The command uses PostgreSQL client tools on PATH and standard noninteractive libpq authentication. It loads the schema, applies the 082q function settings, loads data with CHECK constraints enforced, verifies the historical migration IDs, and restores indexes and triggers in a single transaction. It refuses a populated destination and removes temporary SQL on normal exit. After an interrupted process, remove any abandoned private SQL directory once the process has stopped. Preserve the source archive.

Run the release migrator against the recovered database through the normal deployment configuration. Verify the ledger, financial control totals, scoped reads and an audited write before cutover. A failed transaction leaves the destination at its prior state. If the deployed application is rolled back, retain accepted migration history and validator settings.

Run `npm run test:commercial-drafting-journey -- --restore-credit` with Chromium, PostgreSQL 16 client tools on PATH, and the disposable database connection used by CI. After the approved-credit journey stops its source API, the rehearsal takes a custom-format archive and restores it transactionally into a separate database. The recovered API must return the exact invoice and credit bytes, enforce the original role boundary, recover both original confirmation receipts on retry, and preserve their occupied register items. The database check traces the credit to the original and reconciles the signed amounts in their native currency.

The CI step summary records the public table count, migration count, archive snapshot age at the simulated incident, and elapsed time from that incident through recovered application verification. The standard-profile targets are 24 hours for RPO and 8 hours for RTO. The synthetic incident occurs immediately after backup. Buyer acceptance also requires evidence of the deployed backup cadence, retention, archive access, data volume, and operator cutover time.

Buyer policy defines frequency, retention, encryption and RPO/RTO. Restore rehearsal verifies application version, schema, organization/configuration, users/roles, critical counts, audit continuity, commercial control totals and representative role journeys.

## Compare restored access records

Use the matching release and dedicated recovery operator on both sides. Keep the target isolated with traffic, workers and delivery stopped. Use the protected database configuration for the migration command, including verified TLS. The tool needs unfiltered reads of the migration ledger and the access inventory in the source code. Do not grant additional rights to the runtime or disable row security to obtain a result.

1. At a verified source cutoff with writes frozen, run `node server/access-recovery.mjs --capture`. Require exit 0. Retain the single JSON line unchanged in independent, protected storage. Record its provenance, buyer, database, release, UTC cutoff and archive reference separately. Keep the capture out of logs and source control. The fingerprints contain sensitive evidence and do not authenticate the source.
2. Confirm that the baseline covers the latest decisions through the incident cutoff. A capture taken with an older backup can miss later withdrawals. If the baseline is unavailable or outdated, hold reopening and reconcile independently. Never generate a replacement reference from the restored copy.
3. Verify the target connection. From a shell supporting byte-preserving standard input redirection run `node server/access-recovery.mjs --compare < protected-access.json`. The comparison reads a consistent snapshot and rolls it back. Exit 2 names changed areas. Exit 1 means comparison was unavailable, including an incompatible migration level, missing table, filtered read or invalid reference. Hold for either result, unexpected output or interruption. Investigate against approved records and audit history. Recover a newer copy or reconcile with the authorized operator before repeating the check.
4. Exit 0 with `matches` true covers only the six inventoried areas below. Record the result. Separately verify database roles, privileges and policies, external identity state, project and financial authority, deployment configuration and access changes since capture. If a previous session could regain access, rotate the signing secret across replicas before starting. Recheck fresh and revoked sessions in isolation before cutover.

| Area | Records compared |
|---|---|
| Accounts | Account and worker identifiers, status, worker binding, password-change flag, reporting manager, director qualification fields (designation and department), primary director, employment dates, entity, identity provider links, Teams bindings (employee, tenant, user, status and provenance) and reviewer link generations. Passwords, Teams sign-in names and employee notes are excluded. |
| Roles | Roles, account assignments and Entra group mappings |
| Scopes | Organizations, legal entities, user scopes, directors, worker mappings and audit grants |
| Permissions | Definitions, role permissions, personal grants, change history and module release decisions |
| Delegations | Approval and canonical delegations, withdrawals, stage bindings and recorded decision links |
| Sessions | Session policy and revocation records, including account-wide revocations |

The tool checks data only. It does not update the target, validate the authenticity of the capture or start the service. A metadata change in an inventoried row can require review even when effective access is unchanged. Preserve both evidence sets during rollback. Use a matching build to repeat the check and keep the target offline if currency or compatibility is uncertain.

## Review account permissions

Deploy the API before the new frontend. The configuration response adds `previewPermissionKeys` from PostgreSQL. The preview response includes `organizationId` and `legalEntityId`. Older responses without these fields cannot verify access. Compare a registered commercial permission outside the matrix with its effective session. Interrupt **Refresh preview** and check that the old keys disappear. **Retry preview** must read only the selected account and role. On repeated failures, verify the deployed versions, assignment and scope, then reload Permission Settings. During rollback, suspend reliance on previews until both versions match again. Preserve role defaults, individual grants and audit evidence.

For commercial permissions, confirm the expected action appears in the role matrix and individual grant selector. A missing opt-in may indicate a version mismatch or a protected or unregistered definition. Recheck the server list and the migration state before retrying. Never insert grants directly. Test with synthetic identities in an isolated database. Compare effective access for each assigned role before and after a change and verify permission history. For rollback, review and reverse any intended access changes through the current settings first. Reverting application code alone preserves database grants, role defaults and history and can remove the controls needed to edit them.

In Permission Settings, select the legal entity, the account and an active role under **Access Preview**. Compare the listed permission keys with the role template and extra grants. For an account whose roles come solely from Entra groups, review its configured group-role mappings and confirm the active role in a named sign-in. After an account or role change, refresh Permission Settings and review the updated keys. Application rollback requires no migration.

#### Verify a dated worker type

In **Scoped workforce directory**, load the authorized workers and select a worker. The count now covers visible direct reports. A worker with none can still have a manager. Check the worker code and the directory observation date in UTC. The effective date defaults to that day. Load types and assignments and review the latest entry. Use a reviewed classification and reason. A legacy contract label alone does not authorize an assignment.

After a confirmed save, verify the effective date in the confirmation and reload the assignment history. A future decision leaves the current type in place until its effective date. If the directory refresh fails after confirmation, reload the directory and inspect history before making another change. Use **Retry original assignment** only for an uncertain outcome. Record corrections as later decisions to preserve history. Reverting the UI leaves recorded decisions in place.

Run `npm run test:workforce-directory-journey` against disposable PostgreSQL. Check the date with the editor clock offset, then verify that switching scope clears the confirmation.

#### Refresh my access

After a permission change, save unfinished work and choose **Refresh my access** from the affected account’s menu. The workspace returns home. Check navigation and try an allowed and a denied record in the intended legal entity. Repeat after revocation, accounting for any role defaults that still apply. Use a fresh sign-in after an identity or group change.

If the read fails, choose **Try again**. Never repeat a grant to fix outdated navigation. If the session changed, sign out and sign in again. Run `node tests/permission-preview-journey-browser-smoke.mjs` on a built client against a disposable database to verify the read, revocation and stale-response checks. The previous account button can remain visible as navigation begins. Check the completed identity response, saved permission and reopened navigation in that order. Keep session contents and tokens out of logs. Reverting the client restores the sign-in workaround and preserves saved grants and their history.

Before adding a billing view, check **T&M reconciliation** for each directly assigned role. Expand **Missing view permissions** and compare the missing keys with the proposed change. If **Report export** is included, completing the six views could enable scoped CSV downloads. If downloads are outside the approved duties, cancel the change and review the combination with the access owner. Removing one grant can leave the same key available through the role. Refresh and verify the result, then test allowed and denied records with the intended identity. Reverting the frontend removes this guidance and leaves any saved access unchanged.

If the permission change response is interrupted, use the refreshed role matrix and account preview to review the current state. If Permission Settings cannot load current access, use **Reload Permission Settings** before making changes.

## Compare restored channel deliveries

Keep the API, scheduled jobs and outbound connections off. Quiesce writers on the source for the final capture. Use the same release, PostgreSQL version and schema at both ends. Use a protected database configuration for an authorized operator with full read visibility on the 11 public channel delivery tables, 11 attempt tables and `informational_digest_members`. The command uses the migration connection settings and a read-only snapshot. It scans each ledger in ID order. Allow time for a full scan and rehearse it at deployment scale.

1. At the latest verified source cutoff, run `node server/delivery-recovery.mjs --capture`. Save the single JSON line unchanged in independent, access-controlled storage. Record deployment, database, release, time and recovery point separately. Protect the integrity of both records. Repeat after later activity. A capture can include unresolved work.
2. Verify the target database and the provenance and currency of the source capture. Run `node server/delivery-recovery.mjs --compare < protected-capture.json` from a shell with byte-preserving input redirection. Never regenerate the reference from the recovery target.
3. Exit 2 means different records or outstanding work. Investigate pending, sending, failed and unconfirmed deliveries and open or uncertain attempts. Exit 1 means unavailable evidence. Hold recovery on any error, missing or stale evidence, or incomplete output. Obtain a later verified restore point or reconcile through the authorized incident procedure. Preserve receipts and audit history. Repeat before startup.
4. Exit 0 from comparison means matching records with no outstanding channel states. Even two empty inventories can match. Independently reconcile provider receipts, activity since capture, upstream queues, access decisions and other integrations before authorizing any replay. Duplicate delivery remains possible if the last provider action was never recorded. This command cannot authorize cutover, send messages or change startup. If the tooling is rolled back, keep workers offline and perform the comparison manually.

A daily approval or invoice notification can remain pending with an infinite retry date. It counts as settled only when linked to an accepted or suppressed digest. Missing links and unresolved bundles keep the comparison on hold. Counts cover both the original rows and the bundles. A membership change also invalidates the comparison.

Run `npm run test:delivery-health` and `node tests/invoice-export-notification-journey-postgres-smoke.mjs --digest` against disposable local PostgreSQL for comparison and failure cases.

## Verify restored delivery monitoring

Run `npm run test:delivery-health` and `npm run test:restore` against disposable synthetic infrastructure. The rehearsal preserves a recent failure, an expired failure and a success for both integrations and notifications through current and historical archive recovery. Check results against the database sample time. Failures older than 15 minutes leave the live counters but remain in history.

After an authorized isolated restore, keep outbound workers disabled. Run `node server/delivery-health.mjs` and `node server/delivery-health.mjs --commercial-risk` with the intended monitoring account. Reconcile failure counts with the retained events and all four queues with the verified recovery point. Never infer successful delivery from empty queues.

Active row filtering on any input to a sample makes the command return exit 1 and withhold the report. Alert on that outcome and missing samples. Confirm the approved monitoring connection and column grants with the database owner. Do not disable policies or grant broad privileges to clear an alert. If rolling back, keep operations on hold until an independent reconciliation confirms visibility. Preserve attempt history and separately record the buyer's recovery objectives.

## Delivery monitoring

Use **Test Send** in Notification Center to check the chosen recipient. Read the result for each attempted channel, including channels enabled by the recipient's preferences. A Graph acceptance confirms the provider accepted the request. Mock delivery is simulated. If the request is refused, check the current scope and module releases. If the reply is lost, inspect delivery history and provider evidence before sending again. The application submits each test once.

For rollback, redeploy the preceding application image and preserve delivery attempts. On an older image, use the channel rows in delivery history to verify the result of Test Send. This receipt change requires no database migration.

For Email and Teams, Integration Health reports `mock` for simulated delivery, `graph` for Microsoft Graph, and `unknown` for unsupported configuration. Graph readiness checks the configured tenant and client credentials, plus a sender mailbox for Email or an app ID for Teams. Verify the route with an authorized test notification before activation. The token and delivery requests each have a ten-second timeout. When delivery cannot be confirmed, check the provider and the persisted attempt before retrying. `NOTIFICATION_DELIVERY_FAILED` is the safe receipt for an external failure. The retained in-app notice remains available. Application rollback uses the prior compatible image and preserves delivery history.

The integration event log counts invoice reservation conflicts for the selected legal entity. A conflict means the register item already had a current invoice line. Use the operation and correlation references to investigate. Inspect the current reservation in the authorized invoice workspace before retrying.

For a worklog mapping failure, use the worker and project counts under **Latest versioned import** in Integration Health. Open Import / Export with import access to review the affected file rows and resolve each worker or project reference in the selected legal entity. A refused ambiguous worker row also blocks replacement of any workweek it could belong to. Apply the corrected CSV as a new import. Replaying the original request returns its retained result. Earlier batches may have no mapping counts. Keep recorded import history when rolling back the application.

If Integration Health is unavailable, retry it from the identity or Teams mapping page. The status distinguishes a failed read from unconfirmed access. Check the selected legal entity and your integration permissions if access cannot be confirmed. Teams event history has its own retry. Use counts and credential readiness after the health read succeeds.

Run `npm run --silent ops:delivery-health` once per buyer database from the application runtime with its normal database TLS settings. Use a dedicated monitoring identity with CONNECT on the buyer database, USAGE on schema public and only these column grants (substitute the buyer's role name).

```sql
GRANT SELECT (id, status, created_at) ON public.invoice_export_alert_outbox TO delivery_monitor;
GRANT SELECT (outbox_id, result) ON public.invoice_export_operational_alert_attempts TO delivery_monitor;
GRANT SELECT (status, created_at) ON public.integration_event_logs TO delivery_monitor;
GRANT SELECT (status, attempted_at) ON public.notification_delivery_attempts TO delivery_monitor;
GRANT SELECT (created_at) ON public.invoice_export_notice_producer_failures TO delivery_monitor;
GRANT SELECT (created_at) ON public.invoice_export_notice_failures TO delivery_monitor;
```

Each invocation returns one JSON sample. `sampledAt` uses database time. `pendingInvoiceAlerts` counts outbox entries awaiting a receiver acceptance, including routes configured for the internal outbox. `oldestPendingSeconds` measures the oldest one's age and is null for an empty queue. The four failure counts cover occurrences in the preceding 15 minutes, including failures subsequently recovered. Some signals can describe the same incident. Compare consecutive samples individually because their windows overlap.

The Finance export card on the integration mapping pages shows whether the deployment has a configured HTTPS adapter or offers CSV export only. For the configured HTTPS destination, the card shows the latest recorded attempt and its time for the selected legal entity. Use the invoice workspace to inspect the invoice and recover a missing receipt. Changing destinations starts the view with the selected destination history. Migration 219 adds an index for this read and preserves recorded delivery evidence.

Utilization Analysis exports the scoped report roster from Reports Center and Import / Export. The audit names the source date, expected weekly hours, format version and SHA-256. Use its history reference to locate the matching export, and compare the checksum to the downloaded file. Unknown actual percentages and unavailable planned totals are blank.

Export Plan and CSV in the detailed Planned Utilization report download the same selected worker rows. Test a reporting transfer with a previously loaded plan. Try Export Plan or CSV. A conflict or access refusal must remove the previous roster and measurements and disable downloads. Choose **Reload report**, check the visible people and reapply filters before exporting. For an uncertain network outcome, check export history before retrying. To roll back, restore the previous frontend and require a refresh after each refusal. Keep server checks and history intact. The audit records the selected date, worker IDs, report token, file format version and file checksum.

Actual Utilization Global Report takes the selected month and review status. Audit Trail adds the current worker search and work entry details. If a stale-report message appears, refresh the report and check the selections before downloading. The scoped audit records the matching import/export history, timesheet IDs, report date, expected weekly hours and file checksum.

Forecast Report and Forecast download the same compatibility ledger selection. The audit records the source and horizon dates, intermediate checkpoints, threshold values, department, search, worker IDs and CSV checksum. Incomplete project visibility excludes the affected workers. When the report changed, refresh it and check the selections before trying again. For an unconfirmed export, check export history first. This change requires no database rollback.

Timesheet Approval Ops Export records the selected week, status, consultant and project or client searches, timesheet IDs and the exact CSV checksum. The date in the filename is the UTC date of generation. If the selection changed, reload approvals and confirm the filters. If the connection or scope changed while exporting, check Import History in the original scope before retrying. No database rollback is required.

Employee Master, Project Registry and Allocation Control export the filtered rows in their displayed order. The export receipt records the selected UTC date, filters, ordered IDs and file checksum. If the register changed, reload the page and check the selection. If an export could not be confirmed, look for its receipt in Import History under the original organization and legal entity before retrying. Roll back by restoring the prior application build and retaining audit and export history.

In Teams Mapping, Recent failures counts the failed entries in the displayed health sample of up to 25 events for the active organization and legal entity. Use Integration event history to investigate earlier retained failures. Refresh Health to reload the sample.

Integration Health reports billing eligibility conflicts separately from invoice reservation conflicts. A billing eligibility conflict means the source already has an eligibility event. Use the retained operation and correlation references to identify the attempted issuance, then check the source in the authorized billing workspace. Billing reconciliation control failures record the first observed exception per selected engagement or portfolio source and date range each UTC day. The event retains the report kind, source type, operation and correlation. Finance can use those references to investigate the protected report.

### Invoice export operational alerts

For invoice export failures, deploy the release migrations through 218 and configure the deployment HTTPS receiver. An authorized invoice alert route manager chooses **Configured HTTPS receiver** and publishes the route version. The invoice notification policy must select that exact route. Previously queued entries retain their original route version and destination binding.

The receiver accepts `workos-invoice-export-alert/1` with the event key, policy class, scope, observation time, operation ID and correlation ID. It must durably deduplicate by `Idempotency-Key` and acknowledge the same operation ID using the operational alert receipt format below. The worker retries uncertain responses with bounded backoff and reports acceptance through the original export's notification status. The worker checks the legal-entity profile effective today in UTC. An inactive profile holds the existing alert as `route_unavailable` until a scheduled retry has active scope and the original route is valid. Replacing the receiver or deactivating the route prevents automatic rerouting of existing alerts. Retain the original routes, outbox entries and attempt evidence during application rollback.

### Private Teams assistance

Use the [buyer setup and rollback guide](../tasks/WOS-07-PERSONAL-TEAMS.md) for migration 243, the single-tenant bot, private work previews and daily checks. The integration defaults to disabled. Existing canonical notice policies remain in effect.

### Scheduled work-period notices

Apply migration 229 to enable system-attributed weekly submission notices. Leave `WORKOS_WORK_PERIOD_NOTICE_AUTOMATION_FROM` empty to use operator evaluation. After all application replicas run the compatible release, set an explicit UTC date in `YYYY-MM-DD` format and restart to evaluate open Weekly reporting periods starting on or after that date. Each period uses its already adopted notice policy, selected workers and applicable capture deadline. The worker records due and overdue notices once in the existing inbox and queues channels according to their existing legal-entity settings.

An absent worker account, unavailable escalation owner or refused persistence produces a scoped `work-period-notice-scheduling-unavailable` log with the operation ID and leaves the notice uncommitted. The worker revisits candidates after the source or recipient issue is corrected. Look up the immutable **System** evaluation in deadline history. Clear the setting and restart to stop scheduled evaluation. Keep migration 229 and retained history for application recovery.

### Review adopted rate exceptions

Open Data Quality or download its audited CSV to see missing or conflicting adopted hourly rates for approved billable T&M work awaiting valuation. Review the exact work date and retained submission, decision and project binding with the owner shown. For a missing rate, adopt an applicable reviewed source. For a conflict, resolve the overlapping top-priority sources through the governed rate workflow, then refresh the report. Billing and cost exceptions use their own current permissions and both require visible worker and project records. The CSV appends rate evidence columns after the existing fields.

### Filter Data Quality exceptions

Under Open Exceptions, choose the issue type to investigate. The row count and page controls reflect that type. The headline issue count and confidence score still describe the full active scope. Select All issue types to clear the filter.

Export CSV reads all current matches in the active organization and legal entity. Compare `filterIssueType` and `generatedAt` in a filtered file with the Export Data Quality audit receipt. The receipt records the filter, exported row count and SHA-256 digest.

### Review overdue missing timesheets

In Data Quality, find Missing timesheet submission and open Submission deadline evidence. Check the reporting week, configured UTC deadline and grace end. The report and audited CSV use the same scoped worker and period evidence. Follow up with the worker from Dashboard’s Weekly missing timesheets review. Scheduler and recipient configuration govern reminder delivery. Resolve work in the authorized capture or correction route.

### Review submitted work awaiting approval

Compare the Dashboard count with **Submitted work awaiting approval** in Data Quality. Expand **Approval evidence** or use the audited CSV for the timesheet, available submission and authorized stage reference. Follow up with the current reviewer in the Approval Desk. If the reviewer is unavailable, inspect the stage and use the governed reassignment process. For legacy routing, use the timesheet reference to confirm the approval route. The report keeps the scope to visible workers and whole timesheets. An application rollback restores the earlier report and dashboard queries and preserves existing export and approval history.

### External work-period notices

Apply migration 162 before enabling external work-period notices. In Notifications, select **Work-period submission due** or **Work-period submission overdue** under **External delivery event**. An authorized settings operator can publish an independent Email or Teams policy for each event and legal entity. Enter plain subject and message text that directs recipients to the signed-in workspace. The operator's existing deadline evaluation records the in-app notice for the required relationships and queues the configured external channels in the same transaction.

Recipients manage optional Email and Teams delivery under Notification Preferences. In-app delivery stays required for both work-period events. The worker verifies the current recipient role, linked account, entity, release and originally pinned destination. Confirmed provider refusals retry with bounded backoff. Indeterminate or expired attempts remain held for provider reconciliation. Switch to the affected event and refresh delivery status to inspect scoped attempts. For rollback, disable the affected channels and retain the migration, channel policies, queue and attempts with the canonical in-app evidence.

### External approval stage notices

Apply migration 163. In Notifications, select **Current-stage approval requested** or **Approval overdue or escalated** under **External delivery event**. Authorized settings operators publish independent Email and Teams versions for each event in the selected legal entity. Use plain external text directing recipients to the signed-in workspace. The canonical in-app receipt remains required. Optional channels use recipient preferences and required channels use the buyer policy.

The stage opening uses the current named or eligible delegated approver. The overdue notice uses the recorded approver and escalation relationships and may retain read authority after the stage closes. Dispatch rechecks the scoped inbox receipt, account link, channel version and destination. The event selector exposes sanitized attempt history. To roll back, disable the affected channels and retain the canonical notices, policies and attempts. Reconcile indeterminate provider acceptance against the retained attempt before resending.

Buyer operations owns the sampling schedule and thresholds. Route growing queue age or invoice-notice failures to the billing integration owner and other integration failures to the relevant provider owner. A nonzero exit with `DELIVERY_HEALTH_UNAVAILABLE` means the reading failed. Alert operations on a missing reading. To roll back monitoring, stop the scheduled command and revoke the reader grants.

### Effective assignment notices

Apply migrations 164 and 165. The scheduler records new active assignments at the effective business date, or immediately for a version already effective. It uses the organization time zone for the start date. Final approved material changes use the saved assignment version and final decision. A prospective creation or change that is superseded before it takes effect is evaluated against the later saved version. Versions written before migration 165 do not create a schedule.

The affected worker and the distinct scoped project manager can read and acknowledge the mandatory in-app notice in Notifications. The in-app template uses the versioned English copy. In **External delivery event**, select **Assignment or approved change takes effect**. Authorized settings operators can publish localized plain-text Email and Teams copy for the selected legal entity. Required channels override recipient preferences, and optional channels follow them. The worker rechecks the recipient, project scope, release, channel policy and pinned destination before dispatch.

For a pending source, an authorized operations reader can join `assignment_notice_schedule.version_id` to `assignment_versions.id` and filter on organization and legal entity. A `RECIPIENT_UNAVAILABLE` issue calls for checking the existing worker or manager account link, active role and scoped permissions. The scheduler retries a due source after five minutes. Inspect external attempts through the event selector. Disable the affected external channel policies for rollback and retain source, schedule, in-app and attempt evidence. Reconcile uncertain provider acceptance before taking another delivery action.

### Commercial pre-submission notices

Apply migration 166. Under **External delivery event**, select **Commercial draft requires approval submission**. An authorized settings operator can independently publish localized plain-text Email and Teams policies for the selected legal entity. An optional channel follows recipient preference. A required channel overrides the channel preference. Both use the same scoped requester and change-owner receipts as the mandatory in-app notice.

The dispatcher uses the retained rate or cost candidate prompt, budget draft, purchase-order release draft, contract-term draft, or T&M valuation-policy draft. It rechecks the exact effective policy, ownership and draft action before dispatch. A generic submission, supersession, changed owner or lost access can suppress a queued pre-submission attempt while its in-app history remains available to the authorized account. The generic stage continues to use its own canonical approval event.

Inspect sanitized attempts in the same event selector. Disable the affected channels for rollback. Preserve the migration, policy versions, canonical receipts and delivery attempts. Reconcile an indeterminate provider result against its retained attempt before sending again.

### External commercial risk notices

Apply migration 167. Under **External delivery event**, select **Commercial threshold breached**. Authorized settings operators can publish localized plain-text Email and Teams policies for the selected legal entity. The applicable risk source must first record its complete mandatory in-app receipts for the engagement owner, scoped commercial manager and finance or billing owner. One account retains all of its recipient reasons. The event uses the external policy effective when the in-app receipts were recorded.

The worker rechecks the current receipt access, linked account, channel preference where applicable, release, policy and destination. Review sanitized attempts in the event selector. Confirmed provider refusals retry with bounded backoff. Reconcile indeterminate attempts before sending again. For rollback, disable the external channel policies and retain the in-app receipts and all delivery attempts.

Check the required Email receipts in the purchase-order, retainer expiry and overconsumption, and month-end margin journeys before recording transport acceptance. Compare the retained threshold and zero-balance exhaustion evidence from the same verified purchase-order commitment. For an unused order, verify expiry starts on the next UTC day and references the released order. For retainer overconsumption, compare the retained approved hours and exact excess with the original event before and after recipient configuration. The source, scope and operation must match the in-app event. For purchase-order threshold and exhaustion and retainer expiry notices, remove one engagement assignment after queueing and verify the worker records suppression for the former owner. [Synthetic acceptance commands](../tasks/WOS-07-COMMERCIAL-RISK-DISPATCH-ACCEPTANCE.md)

### Pre-submission invoice remediation

Apply migration 168 before starting the application. In the commercial workspace, a scoped preparer can inspect a retained invoice Draft for missing lines or a current billing evidence, reconciliation, reservation validation or CSV preparation blocker. Current review state and the exact retained source determine eligibility. Generic pending and rejection decisions retain their own approval notices. Invoice remediation records the effective in-app template and sends the required in-app receipt to the retained owner and finance preparer. One account that holds both relationships receives one receipt with both reasons.

Under **External delivery event**, select **Invoice draft needs remediation**. A settings operator can publish localized plain-text Email and Teams policies for the selected legal entity. Required channels override the recipient's channel preference. Optional channels follow it. Use generic external copy that directs recipients to the signed-in workspace. The dispatcher rechecks the same Draft blocker, lineage, template, recipient scope, policy, release and destination. An assessment that has been resolved, cancelled or moved into review is suppressed before dispatch.

Inspect sanitized attempts in the event selector. Confirmed provider refusal follows bounded retry rules. Reconcile unconfirmed acceptance against the retained attempt before sending again. Disable the affected policies to stop external delivery. Keep the migration, assessments, required in-app receipts and attempt records. If an application rollback is needed, compare the image's migration manifest with the applied ledger and use a compatible image or a forward correction.

### Monitor external notification queues

Run `node server/delivery-health.mjs --channels` separately for each buyer database. The default command's `notificationFailures15m` covers only `notification_delivery_attempts`. A zero there can coincide with refused approval emails or an uncertain Teams send. The channel sample covers queued external deliveries across legal entities, including assembled digests. It excludes in-app receipts, policies, items awaiting digest assembly and failures before enqueue. Check the scoped **Approval completed** recovery counts separately.

Use a dedicated monitoring identity with database CONNECT and schema USAGE. Have the buyer's database administrator approve and apply these column reads for the new command only, substituting the monitoring role. Keep the existing monitor unchanged until the new sample succeeds.

```sql
GRANT SELECT (status, next_attempt_at, attempt_count) ON
  public.protected_approval_channel_deliveries,
  public.work_period_channel_deliveries,
  public.approval_stage_channel_deliveries,
  public.assignment_notice_channel_deliveries,
  public.commercial_prompt_channel_deliveries,
  public.commercial_risk_channel_deliveries,
  public.invoice_action_channel_deliveries,
  public.approval_completion_channel_deliveries,
  public.invoice_success_channel_deliveries,
  public.legacy_notification_channel_deliveries,
  public.informational_digest_deliveries
TO delivery_monitor;
GRANT SELECT (outcome, settled_at) ON
  public.protected_approval_channel_attempts,
  public.work_period_channel_attempts,
  public.approval_stage_channel_attempts,
  public.assignment_notice_channel_attempts,
  public.commercial_prompt_channel_attempts,
  public.commercial_risk_channel_attempts,
  public.invoice_action_channel_attempts,
  public.approval_completion_channel_attempts,
  public.invoice_success_channel_attempts,
  public.legacy_notification_channel_attempts,
  public.informational_digest_attempts
TO delivery_monitor;
```

Operations owns sampling and alerting. Record the database's `sampledAt` and compare each queue across consecutive samples, including after an isolated restore with workers stopped.

- `pending` includes scheduled work. In approval completions and invoice successes, the scheduler reserves `next_attempt_at = 'infinity'` for daily digest items. Those source rows stay in place after delivery and are excluded from the backlog. Count the assembled delivery once under `digests`. Do not resend the source items.
- `retrying` counts pending notices with previous attempts. `due` counts pending notices ready to send. These sets can overlap. If `oldestDueSeconds` rises or `sending` persists, check worker availability. Age is null when nothing is due.
- `attempts15m.refused` and `attempts15m.unconfirmed` count attempts settled in the last 15 minutes, including refusals followed by successful retries. Windows overlap. A refusal can be a mock result. Check provider configuration and scoped history before escalating.
- `failed` and `unconfirmed` count retained deliveries in those states. Alert on increases and reconcile the initial baseline with the notification operator. Check provider receipts before any resend. Acknowledging an incident does not clear history.
- Treat exit 1 with `DELIVERY_HEALTH_UNAVAILABLE` as a missing sample. Check connectivity, statement timeouts, schema, column access and row filtering. Preserve row security. To roll back, stop this schedule and revoke only its added column reads. Keep approval records and attempts intact.

### External approval completion notices

For final work approval, verify that the scoped operation, approval instance and recipient identify the same completion receipt. A missing match records a queue failure for recovery. Preserve the original decision and use its operation to reconcile every recipient before considering a resend. Check `npm run test:standard-profile` on a disposable database after changing the lookup. Inspect the final-stage 95th percentile and confirm that the receipt query constrains the instance before reading transitions. Rolling back the API requires no schema or policy changes for this lookup.

Apply migration 169 before starting the application. Under **External delivery event**, select **Approval completed**. A settings operator can publish localized plain-text Email and Teams policies for the current legal entity. Select Optional to send only to recipients who selected the channel. Each recipient can turn In-app, Email and Teams on or off independently. To turn off an external channel for new completion notices and suppress its outstanding attempts, publish a Disabled version. Policies apply prospectively.

The completion notification uses the retained final approval and its canonical recipient reasons. Eligible sources include work, assignments, leave, rate and cost candidates, budgets, purchase-order release, contract terms, T&M valuation policy, T&M and milestone eligibility, invoice batches and line reversal reviews. The worker checks current scope, channel preference, policy, release and destination before each attempt. Use external copy that directs recipients to the signed-in workspace.

Inspect sanitized attempts and the scoped enqueue-failure count in the event selector. A queue failure preserves the recorded decision and its canonical recipient history. Confirmed provider refusals retry with bounded backoff. Reconcile an unconfirmed attempt before sending again. Disable the external policies for rollback and retain the migration, scope-specific policy versions, recipient records and attempt history. Use a rollback image that supports the applied migration ledger.

Migration 172 enables automatic recovery of recorded queue failures. The worker uses the original final receipt and its effective channel policy. Each failed recovery waits at least 60 seconds, doubling the delay before the next attempt, up to eight recovery attempts. **Approval completed** settings reports pending, recovered and exhausted counts for the selected legal entity. A recovered projection can result in a suppressed channel if the recipient withdrew the preference or lost authority. Investigate exhausted entries using the retained operation and scoped failure evidence. On rollback, keep the original failure and recovery receipts and apply the usual channel disablement instructions.

### Invoice export and billing success notices

Apply migration 170. Under **External delivery event**, select **Invoice exported or billing confirmed**. Publish Optional Email and Teams policies for the selected legal entity. Each channel follows the recipient's preference independently of In-app. The retained batch owner and the finance/billing owner are the recipients. One account that holds both relationships retains both reasons.

An accepted CSV artifact, an accepted finance-provider receipt with its exact artifact, or a downstream billing confirmation can queue the success notice. Reservation, pending delivery and rejection leave the success queue empty. The worker checks the retained result, current recipient role and scope, linked destination, release, policy and preference. Use external copy that directs the recipient to the signed-in workspace.

Inspect sanitized attempts and the scoped enqueue-failure count in the event selector. If a queue write failed, an authorized invoice notice operator can use **Invoice notification recovery** on the original batch. Recovery uses the policy effective when the original result was accepted. Recheck the target list after recovery and inspect the external attempt history. Confirmed transport refusals retry with backoff. Reconcile unconfirmed acceptance against the original provider attempt before sending again.

Disable the channel policies to stop new sends and retain the original invoice, notification and delivery evidence. Use an application rollback image compatible with the applied migration ledger.

### Informational notification digests

Apply migration 171 before starting the application. A recipient can enable Email or Teams and select **Daily digest (UTC)** for approval completion or invoice success in Notification Center. The choice applies prospectively to each channel. In-app delivery remains independent. The scope's Optional channel policy and verified destination are required.

At 00:00 UTC the previous day's items become eligible for delivery. Items recovered after their original window join the next eligible UTC window using the preference effective at their original event. Each message holds up to 12 items from one recipient, legal entity, channel and locale. It contains approved notification titles and the signed-in Notification Center link. The worker validates each item again before sending. A changed channel choice, policy, destination or recipient authority can remove an item from a scheduled digest.

Use the selected event's attempt history to find the digest attempt and the status of its individual items. Confirmed refusals retry with backoff. Reconcile ambiguous acceptance by the retained attempt ID. The worker keeps the included-item count and payload checksum, and records only sanitized status and reason codes in diagnostics.

For rollback, publish Disabled external policies for the affected event and channel, then use an application image compatible with the migration ledger. Retain the preference versions, source receipts, digests and attempts. Older immediate workers cannot claim the scheduled items.

### Provider degradation alerts

Set `OPS_ALERT_ENDPOINT` to the buyer's fixed HTTPS receiver and inject `OPS_ALERT_TOKEN` from its secret store. Deploy migration 149 before starting the updated app. The route uses HTTPS with a ten-second timeout. It posts `workos-integration-alert/1` with the legal entity, provider, policy class, correlation ID, operation ID, failure count and sample window. The receiver must durably deduplicate by `Idempotency-Key` before acknowledging and return HTTP success with JSON `{"status":"accepted","operationId":"<same operation ID>"}`. Reconcile an unconfirmed delivery against the same key and receiver.

In the selected legal entity, an administrator with `integrations.identity` and `settings.manage` uses `PUT /api/v1/integration-alerts/policies/{provider}`. Supported providers are `graph_email`, `graph_teams` and `finance_https`. Supply a new `requestId`, the `expectedPolicyId` from `GET /api/v1/integration-alerts/policies` (or null for first adoption), `enabled: true`, `failureLimit`, `windowMinutes`, `integrationAdministrator` and `operationsOwner` as named `{userId, role}` assignments, `locale`, `subject`, `message`, and `reason`. Both recipients need `notifications.view`, and the integration administrator also needs `integrations.identity`. Message templates accept `{{provider}}`, `{{failureCount}}` and `{{windowMinutes}}`. Approval of an explicit configuration is a buyer operation. No policies, recipients, or routes are seeded.

The worker samples committed failed attempts from the rolling window. Graph transport errors qualify, while missing local recipient links, mock results and historic logs without provider evidence stay outside the threshold. HTTPS finance uses unconfirmed and permanently rejected attempts at the currently configured destination. Worklog CSV is local intake, and pre-authentication OIDC faults remain deployment readiness and monitoring signals. A continuing breach keeps its original event and recipients. A later sample below the threshold records recovery and allows a new incident on the next breach. An unavailable mandatory recipient blocks the whole new event until both roles and scope are current. Named recipients can read and acknowledge the in-app alert in Notifications.

Inspect `GET /api/v1/integration-alerts/policies` for current sampling, recipient failures and route state. Use `GET /api/v1/integration-alerts/incidents` to inspect the latest 50 incidents, their recovery, and the last route result. For route status `route_unavailable`, check the active organization and the legal-entity profile effective today in UTC. Confirm that the original receiver is configured. Migration 218 applies the same profile authority to named recipients and alert acknowledgement. A queued alert keeps its operation ID and waits for an authorized scope and the original route. Reconcile the existing operation before rotating destinations. The worker retries unconfirmed operations with the same identity and caps its backoff at 15 minutes. Disabling a policy records a new version using `enabled: false`, the current `expectedPolicyId`, a new `requestId` and a reason. This stops sampling for that policy while previously queued alerts retain their pinned route. To isolate a route, remove both route variables together and restart the worker. For application rollback, use an image that recognizes migration 218. If the previous image requires the earlier ledger, restore the pre-upgrade backup in isolation and reconcile incident, acknowledgement and outbox evidence before returning it to service.

### Verify mandatory commercial routing

An empty queue gives no evidence that a future alert has recipients. Before handover, have an authorized operator check each organization and legal entity on a protected, current restored copy. Use the release containing this command and record its revision separately from the Gate C application. Use approved database settings and a read identity with full visibility of the intended policies and the inputs to the dispatch resolvers. Keep the queue monitor's restricted grants unchanged. Never put credentials, real inventories or recipient rosters in the repository or CI logs.

1. Reconcile the source list with the buyer's approved inventory. Include each fixed-fee engagement (`fixedFee`), managed-service engagement (`serviceMargin`), purchase order (`purchaseOrder`) and retainer version (`retainer`). Use the corresponding engagement, order or version ID. Supply 1–100 distinct kind and ID pairs per file, with nonblank IDs up to 256 characters. Split larger inventories into numbered batches. The input must be UTF-8 JSON of at most 64 KiB. This example uses synthetic records.

   ```json
   {
     "organizationId": "example-org",
     "legalEntityId": "example-entity",
     "sources": [
       {"kind": "fixedFee", "sourceId": "engagement-a"},
       {"kind": "serviceMargin", "sourceId": "engagement-b"},
       {"kind": "purchaseOrder", "sourceId": "order-c"},
       {"kind": "retainer", "sourceId": "version-d"}
     ]
   }
   ```

2. From the application root, run the following in a POSIX shell. Capture stdout and the exit code separately. The command uses a single read-only snapshot and the highest policy version effective on the database's current UTC date. It creates no event and contacts no provider.

   ```sh
   node server/delivery-health.mjs --commercial-routing < protected-inventory.json
   ```

3. Match the one-based positions to the protected file. Exit 0 means all listed sources resolved the engagement owner, commercial manager and finance/billing owner duties. One account can hold multiple duties. Verify the actual roster and any required separation independently. Exit 2 blocks handover. For `POLICY_UNAVAILABLE`, check scope and effective dates. For `RECIPIENTS_UNAVAILABLE`, check source type, assignments, active roles, scope and inbox access. Exit 1 means the sample is unavailable. Check input, schema, access and connectivity. Accept no partial result.
4. Correct configuration through the authorized workflows and repeat on a refreshed copy. Retain the batch digest, counts, sample time, revision, outcome and reviewer in the restricted handover record. Compare totals against the inventory, then verify provider delivery, suppression and retry in the approved environment. A pass says nothing about omitted sources, future policies or downstream delivery. To roll back the check, withdraw the command and revert the tooling PR through review. No data conversion or queue replay is necessary.

#### Compare the full stored inventory

Use the same protected copy and authorized operator. The additional check needs read access to the scoped source tables. Keep the delivery monitor’s narrow grants unchanged. For each buyer-approved organization and entity, supply only those two identifiers in a protected UTF-8 JSON file. Do not include a source list.

```json
{"organizationId":"example-org","legalEntityId":"example-entity"}
```

```sh
node server/delivery-health.mjs --commercial-coverage < protected-scope.json
```

The command reads one repeatable, read-only snapshot. It considers every stored fixed-fee and managed-service engagement, purchase order and retainer contract version in scope, including draft, historical and unused records. It starts from the source tables so a missing policy, event or queue entry cannot hide a source. For each kind, reconcile `total` with `resolved`, `missingPolicy` and `unavailableRecipients`. All four counts are aggregate values. A missing current UTC policy counts separately from a policy with incomplete recipient duties.

- Exit 0 requires a nonempty inventory and full resolution across the stored scope. Compare counts and the approved source list independently. A green stored inventory cannot detect a missing import, an omitted legal entity, an incorrect named person or a provider outage.
- Exit 2 indicates an empty inventory or an unresolved source. Check entity selection and investigate gaps using the protected per-source procedure above. Document any inapplicable historical sources for review. Leave the result unchanged.
- Exit 1 means no usable sample. Check access, schema, connection and timeouts. The command refuses a snapshot that PostgreSQL would filter through row-level security. Never expand the queue reader’s permissions to obtain a pass.

Retain the sample time, scoped counts, exit status and revision with the operator decision. Verify provider receipt and retry separately. To roll back, withdraw this mode and revert the tooling change through review. Keep the earlier per-source verification and manual inventory reconciliation.

### Commercial notice monitoring

Run `npm run --silent ops:commercial-risk-health` against the buyer database to sample its four commercial notice queues. Give the monitoring identity database CONNECT, schema USAGE and the following column access.

```sql
GRANT SELECT (next_attempt, failure, delivered_at) ON public.fixed_fee_risk_dispatch TO delivery_monitor;
GRANT SELECT (next_attempt, failure, delivered_at) ON public.po_risk_dispatch TO delivery_monitor;
GRANT SELECT (next_attempt, failure, delivered_at) ON public.retainer_risk_dispatch TO delivery_monitor;
GRANT SELECT (next_attempt, failure, delivered_at) ON public.service_margin_risk_dispatch TO delivery_monitor;
```

Each queue reports undelivered notices (`pending`), the subset eligible to run at the sample time (`due`), and the subset whose last attempt failed (`retrying`). A retry may be due or scheduled for later. `oldestDueSeconds` measures time since the earliest due attempt and is null when none is due. A delivery clears the notice from all four measures. Samples aggregate the buyer deployment and contain no financial amounts or recipients.

If due age grows, check the corresponding worker. If retries persist, finance can inspect that notice's policy, engagement assignments and delivery history. Treat a nonzero exit with `DELIVERY_HEALTH_UNAVAILABLE` as a missing sample. To retire the monitor, stop its schedule and revoke its four column grants.

## Verify PostgreSQL connection capacity

Use the application image on an authorized rehearsal system with the intended direct PostgreSQL endpoint, application login, database and TLS settings. A migration account can have different limits. Keep credentials in the approved environment. This command opens one connection, runs a read-only transaction and returns settings and counts without database, host or login names.

Plan for the maximum simultaneous application processes. Include additional old or incoming processes during rolling replacement. Enter the peak number of **other** connections for the cluster, the selected database and the application login. Include migration, monitoring, backup, recovery, administrative work and any required spare capacity. Count each session against every limit it uses. The cluster figure must include the other two populations and can include additional services.

```json
{"processes":4,"overlap":1,"otherCluster":15,"otherDatabase":4,"otherLogin":2}
```

Save the five required integer counts as a protected UTF-8 JSON file of at most 2 KiB. Run the command from the application directory.

```sh
node server/database-capacity.mjs < connection-plan.json
```

Each process can hold 10 application connections, two for report exports and four for authentication throttling. The example budgets 80 connections at peak. The check subtracts PostgreSQL's superuser and reserved slots before comparing ordinary capacity. It also checks the database and login connection limits separately. A null remaining count means that PostgreSQL sets no separate ceiling at that level.

- Exit 0 means the submitted peak fits the three reported limits. Zero remaining means there is no spare capacity beyond the plan.
- Exit 2 means at least one limit is exceeded. Reconcile competing workloads, overlap and approved capacity with the database owner before proceeding.
- Exit 1 means the plan or measurement is unavailable. Check input, login, connection, trust and settings. Retain no partial result.

Retain the restricted output, deployment topology, revision and operator decision. Check proxy or pooler limits separately. The output includes PostgreSQL version, shared buffers, prepared transaction and lock settings for comparison with the restore rehearsal. It cannot predict lock use, traffic, failover or recovery time. Rehearse restore and upgrade with the intended limits and measure the real workload. To roll back, revert the check and pool constants together through review. The preceding application used the same pool sizes. No migration or database setting change is required.

## Verify PostgreSQL transport for handover

Run the [connection plan](#verify-postgresql-connection-capacity) from the intended application image with `PGSSLMODE=require` or `verify-full` and the trusted CA configuration. Check the migration environment separately with its own credentials and limits. Keep the two receipts with the build revision, topology, operator and test time. Do not store credentials with the receipts.

```sh
node server/database-capacity.mjs --require-tls < connection-plan.json
```

Require exit 0, `fits: true`, `transport.clientVerified: true` and `transport.backendEncrypted: true`. The command checks the verified TLS socket and the current backend row in `pg_catalog.pg_stat_ssl` within the read-only transaction. Disabled TLS is refused before connecting. A trust failure, missing evidence or an unencrypted session returns exit 1 without a partial receipt. Exit 2 still means insufficient capacity.

The plain sizing command omits transport evidence. The private Compose default disables PostgreSQL TLS. Configure verified connections for handover and verify intermediate proxies and each additional hop separately. A single sample cannot prove the topology or protect later connections. If the check needs rollback, restore the preceding tooling through review and hold transport acceptance pending equivalent evidence. Keep certificate checks enabled.

## Stopping a replica

Send SIGTERM for a rolling replacement or managed stop. The replica closes its HTTP listener, rejects new requests on existing connections and stops scheduling background work. Requests already admitted and worker runs already in progress can finish using the database. The runtime then closes the application, report export and authentication throttle pools. SIGINT follows the same sequence.

The supplied Compose application service allows 60 seconds before forced termination. For a buyer installation, set the orchestrator's termination grace period to cover measured request and worker durations. An exit code of 137 during shutdown can indicate a forced stop. Check the orchestrator event and transaction or receipt history before replaying an interrupted operation.

## API traffic monitoring

Collect JSON stdout from each production API replica and select records with `operation=http.traffic`. Each process emits a window about every 60 seconds, including idle windows. Identify replicas using the log collector’s deployment labels. Records contain aggregate counts only. Use existing failure events and their correlation IDs for individual incident investigation.

- **Error rate.** Sum all replicas’ `responses["5xx"]` over the alert period and divide by the sum of all completed response counts. Track 4xx and `interrupted` (connection closed before response completion) separately. A zero denominator means no completed traffic. Probe traffic contributes to the totals.
- **Latency.** Sum `latencyCounts` by index across windows and replicas. The first seven bins have inclusive upper bounds of 100, 250, 500, 1,000, 2,000, 3,000 and 5,000 ms. The last bin counts slower requests. Use the first bin whose cumulative count reaches 95% to bound p95. Durations run from API middleware admission until the server finishes writing the response. Interrupted requests have no latency sample.
- **Traffic and saturation.** Divide completed responses by the measured window duration in seconds per replica, then sum those rates. `inFlight` is a gauge at the window boundary. A long request contributes to the window in which it finishes. An abruptly stopped replica can lose its last partial window.
- **Ownership.** Before cutover the buyer operations lead assigns an on-call responder, alert destination, thresholds and escalation interval. Page the responder for sustained 5xx or latency increases and missing summaries from a serving replica. Check readiness, database and identity-provider health, then examine correlated failure logs. Exercise alert delivery and recovery on the buyer installation.

## Incident and support evidence

Record release/incident ID, exact version, environment, timestamps, impact, detection, mitigation, data/audit effect, root cause, corrective actions and owner. Never attach raw credentials or unrestricted personal/financial payloads.

## WorkOS production-like container profile

The repository provides a Node 22 production image and a PostgreSQL Compose profile. Start from `.env.production.example`, copy it to the ignored `.env.production` file, and replace every placeholder. Generate a unique session secret of at least 32 characters. URL-encode any special characters in the database password inside `DATABASE_URL`. Configure the Entra tenant, client, HTTPS application origin and exact callback URL before starting the application.

### Production environment reference

The production profile reads the following values from `.env.production`. Secret values stay in the deployment environment and must never be copied into logs or support tickets. The guided setup production check uses the startup validator and requires local login to be disabled. Values marked required are enforced by the production startup validator or Compose interpolation. The Entra fields are mandatory for production and must identify a real configured application; format validation cannot prove that the provider will accept its credentials.

| Variable | Purpose | Sensitivity | Required | Allowed values |
|---|---|---|---|---|
| `NODE_ENV` | Selects the Node runtime profile | Public | Yes | `production` |
| `APP_MODE` | Selects the WorkOS application profile | Public | Yes | `production` |
| `APP_URL` | Canonical externally served origin | Public | Yes | Public HTTPS origin with no path, query or fragment; must not be loopback |
| `APP_BIND_ADDRESS` | Host interface published by Compose | Public | No; default `127.0.0.1` | IPv4 bind address; expose beyond loopback only behind a managed HTTPS proxy/firewall |
| `APP_BIND_PORT` | Host port for the API | Public | No; default `4000` | Integer from 1 through 65535 |
| `PORT` / `API_PORT` | Container API listener port and legacy alias | Public | No; default `4000` | Integer from 1 through 65535; if both are set they must match |
| `DATABASE_URL` | PostgreSQL connection for app and migration runner | Secret | Yes | `postgresql://user:password@host:port/database`; URL-encode credentials and replace sample values |
| `POSTGRES_DB` | Database initialized by the local Compose PostgreSQL service | Confidential | Yes for Compose | Non-empty PostgreSQL database name |
| `POSTGRES_USER` | Role initialized by the local Compose PostgreSQL service | Confidential | Yes for Compose | Non-empty PostgreSQL role name |
| `POSTGRES_PASSWORD` | Password initialized for the local Compose role | Secret | Yes for Compose | Unique non-placeholder password; keep it out of source and logs |
| `POSTGRES_BIND_ADDRESS` | Host interface published for PostgreSQL | Public | No; default `127.0.0.1` | IPv4 bind address; keep loopback unless access is explicitly controlled |
| `POSTGRES_BIND_PORT` | Host port for PostgreSQL | Public | No; default `5432` | Integer from 1 through 65535 |
| `PGSSLMODE` | PostgreSQL connection transport mode | Public | No; Compose default `disable` for its private service network | `disable` or `require`; use `require` when the selected PostgreSQL endpoint supports TLS |
| `API_SESSION_SECRET` | Signs production sessions | Secret | Yes | Unique non-placeholder value with at least 32 characters |
| `IDENTITY_PROVIDER` | Selects the production identity provider | Public | Yes | `entra` |
| `ENTRA_TENANT_ID` | Entra tenant identifier | Confidential | Yes | Tenant GUID |
| `ENTRA_CLIENT_ID` | Entra application identifier | Confidential | Yes | Application GUID |
| `ENTRA_CLIENT_SECRET` | Entra application credential | Secret | Yes | Configured non-placeholder value with at least 16 characters |
| `ENTRA_REDIRECT_URI` | Registered Entra sign-in callback | Public | Yes | HTTPS URL at the `APP_URL` origin with path `/api/auth/entra/callback` |
| `AUTO_SEED_DEMO` | Controls automatic demo-data creation | Public | No; defaults to `false` | Must be `false` in production |
| `RESET_DEMO_DATA` | Controls demo-data reset behavior | Public | No; defaults to `false` | Must be `false` in production |
| `ALLOW_TEST_FALLBACK` | Controls server-side test identity fallback | Public | No; defaults to `false` | Must be `false` in production |
| `VITE_ALLOW_TEST_FALLBACK` | Controls build-time browser test fallback | Public | No; defaults to `false` | Must be `false` in production |
| `LOCAL_LOGIN_ENABLED` | Controls local credential login | Public | No; production forces `false` and rejects `true` | Omit or set `false`; `true` is prohibited in production |
| `VITE_APP_MODE` | Selects browser build mode | Public | No; Docker build defaults to `production` | `production` for this image |
| `APP_VERSION` | Safe application version in health metadata | Public | No; defaults to package version | Semantic version; invalid values report as `unknown` |
| `BUILD_SHA` | Safe source commit in health metadata | Public | No; defaults to `GITHUB_SHA` or `unknown` | 7–40 hexadecimal commit characters; invalid values report as `unknown` |
| `WORKOS_RELEASE_IMAGE` | Verified local image used by both release services | Public | Yes with `compose.release.yaml` | Use `dockerImageId` from the tested-image verification receipt |

Verify and load the selected CI release archive as described in [Verifying the tested container](#verifying-the-tested-container). Set `WORKOS_RELEASE_IMAGE` to `dockerImageId` from the successful JSON receipt on the deployment host. Use both Compose files for the approved release. The release overlay uses that image for the migration and app services and leaves the PostgreSQL image pinned. The local image must be available before deployment. [Compose merge rules](https://docs.docker.com/reference/compose-file/merge/) · [Image pull policy](https://docs.docker.com/reference/compose-file/services/#pull_policy)

```sh
docker compose --env-file .env.production -f compose.yaml -f compose.release.yaml config --quiet
```

For a first install or schema upgrade, take and verify the buyer-owned backup. Start the database and migration service separately and check the migration exit code and image. Before starting the app, [register or confirm the audited session lifetime](#configuring-session-lifetime). For staging, UAT and pilot deployments follow the [full pilot sequence](#verify-a-pilot-deployment). In production retain the production namespace and verify the migration ledger, lifetime and identity configuration with the authorized operator before starting the app. The pilot command intentionally rejects the production namespace.

For the production namespace use the release Compose files with the appropriate project name. Run the first block in the [deployment sequence](#verify-a-pilot-deployment) to start the database and migration service. The migration command waits on the advisory lock and records checksums. After successful migration, policy verification and the deployment owner's approval, use the same shell function to start the app. Startup repeats its idempotent migration check.

```sh
release up --no-build --no-deps --wait --wait-timeout 120 app
release ps --all
```

Record the app and migration container image IDs alongside the verifier receipt. Inspect each service container with `docker container inspect --format '{{.Image}}' <container-id>` and compare its result with `WORKOS_RELEASE_IMAGE`. Confirm the migration service exited successfully, then check app readiness and the tested revision.

The default application and PostgreSQL host bindings use loopback. Put a buyer-managed HTTPS reverse proxy in front of the application when external access is required. Check process and schema status without exposing configuration values:

```sh
curl --fail http://127.0.0.1:4000/api/health/live
curl --fail http://127.0.0.1:4000/api/health/ready
curl --fail http://127.0.0.1:4000/api/health/build
```

`/api/health/live` reports whether the API process is serving. `/api/health/ready` returns 503 when PostgreSQL is unavailable, migrations are pending, the ledger contains a migration ID this application does not support, or the latest production OIDC discovery probe failed. OIDC readiness returns to available after a later successful probe; liveness remains healthy while the API process is serving. `/api/health/build` reports the safe application version, validated commit SHA and current migration level. The legacy `/api/health` route keeps its existing response contract.

The migration ledger adds a nullable checksum column. Rows from installations created by the earlier runner have no recorded checksum and remain explicitly unverifiable; the upgrade does not fabricate a historical digest. New migrations store SHA-256 digests, and a changed file with a recorded digest stops the transaction. This PR makes only an additive metadata change. If an upgrade fails, keep the application in maintenance, retain the backup, inspect the named migration ID, and use the approved recovery plan instead of editing the ledger by hand.

`docker compose down` stops the services and keeps the named database volume. `docker compose down --volumes` deletes that volume and its database; reserve it for disposable environments only. The full production backup/restore rehearsal and alert-ownership runbook remain assigned to the later operations/recovery package.

## Utilization overview read recovery

The overview distinguishes loading, successful empty data, access-unconfirmed, unavailable and failed reads. A failure hides measurements and exception conclusions until all three reports load successfully. Use Refresh or the keyboard-accessible Retry utilization reports action to read again; retry rechecks frontend availability after a previous cached health failure. For access-unconfirmed guidance, verify the current sign-in and assigned report access. For other failures, check connectivity and retry; contact the administrator if the problem persists. No raw service error or invented zero/no-exceptions result should appear.

The [bounded recovery task](../tasks/UTILIZATION-OVERVIEW-READ-RECOVERY.md) documents the dependent Draft, exact-head verification and limitations. Roll back by reverting this isolated frontend increment; there is no migration, data conversion, grant or credential change. This does not complete broader reporting or WOS-03B/release acceptance.

## Planned Utilization detail read recovery

**Percentage-only charts.** On builds with the department bar chart and regional pie chart, compare the planned report for a reviewer with partial project visibility against a fully authorized view. The partial view should announce the unavailable plan count, omit department and regional breakdowns and qualify any overload conclusion. Check that the table and audited export contain only visible workers. A filter must never restore missing coverage. With every plan unavailable, verify that the report distinguishes missing visibility from an empty roster. Refresh with complete coverage and confirm both charts return.

The [browser journey](../../tests/planned-utilization-browser-smoke.mjs) covers these transitions. To roll back the display change, revert the report component and matching tests and documentation together. Keep the dependency update, access checks and export history intact. Withhold partial breakdowns from operational decisions until a corrected build is available.

The planned detail page treats report, director and settings reads as one current snapshot. Loading, genuine empty, filter-empty, access-unconfirmed, unavailable and error presentation must remain distinct. On failure, measurements, charts, no-overload conclusions and exports stay unavailable. Check sign-in/report access for access guidance; otherwise check connectivity and use Retry planned utilization. Refresh/retry rechecks frontend availability after a cached health failure. Escalate persistent failure to the administrator.

Export Plan and CSV require current successfully loaded evidence; a refresh invalidates it immediately. Existing successful output/audit behavior is unchanged. The [bounded task](../tasks/PLANNED-UTILIZATION-READ-RECOVERY.md) records exact-head verification and limitations. Revert the isolated frontend increment for rollback; no database, grant or credential action is required. Broader reporting/export and release acceptance remain open.

## Actual Utilization detail read recovery

The actual detail page loads actual report, timesheets and settings as one current snapshot; timesheet loading includes its existing nested employee lookup. Loading, genuine empty, filter-empty, access-unconfirmed, unavailable and error states remain distinct. Failed reads hide measurements, successful-empty/approval-health conclusions and export availability. Check sign-in/report access for access guidance; otherwise check connectivity, then use Retry actual utilization. Retry rechecks cached frontend availability; escalate persistent failures to the administrator.

Global Report and Audit Trail require current-ready evidence, invalidated immediately by refresh. Existing output and scoped history/audit behavior remain unchanged: Global Report applies month/status scope, while Audit Trail also applies search. Successfully loaded timesheet logs remain usable even if actual report employee rows are empty. The [bounded task](../tasks/ACTUAL-UTILIZATION-READ-RECOVERY.md) records verification and limits. Rollback reverts the isolated frontend increment; no migration, grant or credential action is needed. Broader reporting/export and release acceptance remain open.

## Forecast Utilization detail read recovery

The Forecast detail page requires a complete current employee/project/allocation/settings and selected-horizon report snapshot before presenting measurements, risk conclusions or exports. Loading, access-unconfirmed, unavailable and safe generic error remain distinct from genuine composite and section/filter-empty success. Check sign-in/report access for access guidance; otherwise check connectivity, then use Retry forecast utilization. Retry/refresh rechecks cached frontend health. Persistent failure should be escalated to the administrator.

Horizon changes invalidate old evidence immediately, including retained export callbacks; responses from an older generation or unmounted page cannot restore it. Forecast Report and Forecast preserve the existing current-ready filtered CSV and scoped history/audit behavior. Successful omitted report employees still use the existing nullish allocation-derived fallback; genuine report zero stays zero. Report failure never activates that fallback. Independent roll-offs/charts remain available when successful ledger rows are empty. The [bounded task](../tasks/FORECAST-UTILIZATION-READ-RECOVERY.md) records verification, native horizon/date semantics and limits. Revert this isolated frontend increment for rollback; no migration, grant or credential action is needed. Broader reporting/export and release acceptance remain open.

Retain failed [CI39356847712](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/39356847712) as failed evidence. Its global zero-text browser oracle also counted the chart library's offscreen, aria-hidden body sizing helper after chart unmount. The bounded test correction exempts only that verified numeric probe and adds negative mutation witnesses, without changing product results or suppressing ordinary report text. A replacement exact-head full CI pass is required; skipped identity, migration, audit or container stages never count as successful acceptance.

## Organization profile metadata editor

Use Organization Profile in Admin navigation, or Edit organization profile from Governance Settings/readiness. The isolated editor is available without waiting for unrelated governance catalog reads. Settings-management access and a selected organization/legal entity are required. Organization ID/code are read-only; all editable fields are ordinary organization metadata shared across the organization's legal entities. Product display name does not replace environment-configured runtime branding.

Reload profile reads the currently effective server version and separately refreshes authoritative setup readiness. Readiness failure does not block profile editing and saving a profile does not mark other setup areas complete. Same-date saves update that version; an earlier effective date can conflict with the latest saved version. A future-effective save is labelled scheduled, and ordinary Reload continues to show the currently effective profile. No optimistic edit lock, ETag or immutable same-date history is promised.

Changing actor, role, effective permission, organization or legal entity clears draft ownership. Reload in the intended context. An in-flight save can finish in the original scope. Repeated submission is locked while saving or checking an uncertain response.

Use **Check submitted version** after an interrupted update or mismatched response. Verify the organization and effective date on the scoped `GET /api/organization-setup/profile?asOf=YYYY-MM-DD`. The editor lists fields that differ and keeps the submission locked until a matching read or explicit discard. A failed check can be repeated. A matching read proves the values at inspection time. Verify the writer and publication date through the organization audit. **Discard and load current profile** clears local details without reversing an update. A denied read requires renewed access. Keep profile history and audits intact when reverting the client.

To verify profile exit protection, change a name and remove a saved brand override. Review both field labels on **Reload profile**, then cancel and check that the values remain. Repeat with Back and a browser reload after interaction. Restore the original values and check that a clean exit proceeds. An in-flight request can still complete after leaving. Inspect the version for its submitted date and verify the actor in the audit before retrying. The browser controls native prompts and can suppress them. No browser storage is used for recovery.

The [bounded task](../tasks/ORGANIZATION-PROFILE-EDITOR.md) records exact-tree review/CI evidence and remaining formal gates. Revert this isolated frontend/service/test/docs increment for rollback. No migrations, guard/grant changes, credentials, bank/tax data, legal-entity lifecycle, production identity or deployment action is involved.

Profile effective dates are transported as PostgreSQL date text so server-process timezone cannot shift them. The existing date predicates/transaction are unchanged; three-timezone PostgreSQL profile route acceptance is additive. Legacy non-midnight ISO effective dates are rejected, not silently truncated. The narrow profile SELECT transport correction is included in the same revert; unrelated date handling remains outside this increment.

Retain failed profile [CI39361511572](https://github.com/APReddy-AutoBotz/WorkOS/actions/runs/39361511572): all prior nine browser suites and actual three-timezone profile-date routes passed, but the new editor's week-start select lacked its exact accessible name because the implicit label included option text. The correction uses explicit label-for/id association without weakening the browser check. Downstream skipped gates require a new full exact-head pass.


## Terminology administration

Use Terminology in Admin navigation or Edit terminology in Governance Settings. The separate page requires settings.manage and selected organization/legal entity, independently of unrelated governance catalogs. Changes apply organization-wide. Edit singular/plural/help text for the nine read-only canonical keys; representative previews stay local until Save terminology. Existing canonical permissions, routes and CSV filenames do not change. Empty successful configuration starts from centralized environment defaults; failed or malformed reads do not create an editable fallback.

**Reload terminology** reads the version in effect today. A same-date save replaces that version. An earlier date may conflict with a later scheduled version. Future versions appear after navigation or reload on or after the effective date. There is no midnight refresh. Before announcing success or refreshing runtime labels, the editor checks the returned organization, date and all 27 submitted fields.

Before rollout, verify the section controls, previews, unsaved count and publication date at desktop and narrow widths. Cancel a reload and a workspace change, then confirm the field values are intact. Browsers can suppress native exit warnings. No draft is stored between sessions. Sign-out and loss of scope invalidate local drafts immediately. Revert the workspace and departure review with their editor, comparison helper and tests. No database changes are needed.

If the response is missing or inconsistent, select **Check saved terminology**. The request uses `asOf` and `view=inspection` with the current scoped settings permission. Verify the audit actor and version before attributing a matching publication. If the stored values differ, review the named fields and audit history before choosing **Discard and reload current terms**. Never resubmit automatically. A change of actor, role, permission, token or scope invalidates the draft. A dispatched save may still complete in its original scope.

Deploy or revert the editor, service and inspection route together. Keep the existing versions and audit history. No migration is required. Run `npm run test:terminology-configuration`, `npm run test:terminology-runtime`, `npm run test:terminology-dates` with disposable PostgreSQL and the compiled terminology browser journey. The [original editor task](../tasks/TERMINOLOGY-CONFIGURATION-EDITOR.md) records the baseline scope.


## Resolve CSV format errors before preview

If Import / Export reports a duplicate or missing column name, start from a fresh template. For a field-count error, inspect the reported logical CSV row. The header is row 1. Count empty fields, including any trailing blanks. Quote cells that contain commas or line breaks and double any quotation marks inside them. Check the entire file before selecting it again.

A format error clears any pending preview and prevents a new server request. Fix the source file and run the dry run again. If you already applied a previous file, reconcile the prior batch before resubmitting. Never paste rows containing credentials into tickets or logs.

Verify with `npm run test:import-templates`, the [browser fixture](../../tests/project-import-ui-browser-smoke.mjs) and the PostgreSQL import journeys. On rollback keep malformed files out of ingestion and retain earlier batches. No database change.

## Reconcile organization setup dates

Use the stored calendar dates when reviewing catalog versions, working calendars, holidays and reporting periods. Each setup API returns effective dates, holiday dates and period boundaries as `YYYY-MM-DD`. Audit creation times and other timestamps still identify instants. Compare the effective dates in a new audit entry with the setup receipt. Older entries can show a timestamp for a date field. Reconcile those with the source record or corresponding version and preserve the original entry.

To close approvals after submissions have closed, submit the period’s original name, start and end dates with the new status. A protected change of dates is refused. Financial locking continues through the separately authorized financial-period review. If an older instance refuses the original boundaries, retry on a corrected writer after checking the saved state.

This is an application-only change. During rollback, keep setup writes for these catalogs, calendars, holidays and periods on a compatible version, or pause them across instances. Retain definitions, version history, period state and audit rows. Verify both setup API aliases read the stored dates before resuming writes.

## Working calendar inspector (bounded Draft increment)

With settings-management access and an authorized selected organization/legal entity, use Admin → Working Calendars or Governance Settings → Inspect working calendars. These entry points do not wait for unrelated catalog loads. The inspector captures the current UTC calendar date once per reload and passes it to both existing GET readers. It shows effective saved calendar versions and lazily loads selected-calendar holiday versions. Active/inactive flags are persisted metadata. A holiday's saved date can be outside the current year; the effective bounds govern inclusion. Worker groups are displayed only as saved version-row IDs. No winning worker calendar, assignment, capacity or legacy utilization integration is implied.

List and holiday failures are independent. Retry resets cached backend availability; holiday retry retains confirmed calendar details and the same snapshot. Reload clears selection and captures a new snapshot. A change of actor/employee/role/effective permissions/token/scope, a pending scope switch, retry, selection replacement or unmount invalidates obsolete callbacks/responses. Raw provider details never appear. Malformed/mismatched data fails closed, without local/test-record fallback in production. A response at 200 rows can omit additional matches and is explicitly labeled non-exhaustive; empty means no records returned, not proven complete absence.

Reproduce with locked `npm ci`; `npm run typecheck`; `npm run lint`; `npm run build`; `npm run test:working-calendar-inspector`; `npm run test:working-calendar-dates`; and the aggregate `npm test` in the documented supported test environment. Hosted acceptance adds `npm run test:working-calendar-browser` as the twelfth browser, preserving all eleven prior suites and all existing gates. `WORKOS_TEST_DATABASE_URL` must point only to disposable local CI PostgreSQL for actual date route tests in UTC, Asia/Kolkata and America/Los_Angeles. Without it, local date checks report driver/SQL witnesses only and actual routes NOT RUN; CI refuses to skip. Local browser/socket restrictions are not bypassed. No skipped/unexecuted gate counts as success.

Rollback is a code-only revert of the viewer/service/navigation/two GET projections/tests/docs. No migration, data conversion, audit or mutation behavior changes. Catalog mutation, calendar edit/retire/import/export/assignment, historical/future exploration, readiness updates, blocked role-removal security repair, grants, credentials and formal review/release acceptance remain outside this increment. Keep the dependent PR Draft and unmerged; successful engineering verification is not Ready/merge/deployment authority.

## Check the onboarding CSV examples

Run `npm run test:import-templates` before handing over the [five sample files](../../templates/import). It checks the column order and width of every example. The employee sheet uses reserved addresses, the basic Employee role and empty credential and identity fields. Discard older copies with shifted columns. A project manager job title grants no access.

Use the examples to prepare a separate file. Replace sample identifiers with references in the selected organization and legal entity. Confirm the manager and director records first. New accounts require an initial password through the controlled onboarding process. Keep live files out of Git and the release bundle. Review the server dry run before applying any rows.

If verification fails, withhold the examples and regenerate the package from a corrected revision. Replacing a sample has no effect on saved batches. Reconcile any earlier apply against its original audit trail.

## Synthetic integrated import-to-audit acceptance

For job role definition changes, an authorized deployment auditor can inspect the creation, edit or deactivation under `RoleDefinition` in deployment audit history. Application rollback preserves recorded events.

Manual import/export history and its audit record commit together. Look up the returned history ID under `ImportExportLog` in the selected entity's audit history. A failed history acknowledgement after a CSV download means the recording outcome needs checking before retry. Roll back the server and frontend together to restore the previous two-request flow.

With locked dependencies and Playwright Chromium installed in the hosted test environment, set WORKOS_TEST_DATABASE_URL to disposable local PostgreSQL and run `npm run test:import-audit-journey`. The command owns actual API/Vite listeners, randomized migrated database, synthetic reference records and two short-lived named test sessions, then tears them down. It explicitly configures the loopback API proxy and disables demo seed/reset/fallback and live providers. Never point it at a shared, customer or production database; nonlocal destinations/options fail closed. No credentials or session material should be retained in evidence.

The [bounded journey](../tasks/IMPORT-AUDIT-ACCEPTANCE-JOURNEY.md) covers actual Project Master CSV dry-run/apply, PostgreSQL project/batch/audit/idempotency witnesses, retained history after reload, independent named reviewer saved provenance and other-legal/denied-scope exclusion. Inspection performs no business/audit mutation or export. Both accounts use canonical migrated Admin permissions, with no new role or grants. This is not production OIDC, owner UAT, full WOS-03B or release acceptance. Product defects require separate disposition and are not repaired by this tests-only increment.

`npm run test:import-audit-harness` runs guard/session-format unit checks without database/browser and is part of the aggregate suite. The hosted dedicated journey is additive to the twelve retained browser suites and all existing gates. The original October local browser/database execution was NOT RUN; preserve that historical receipt. The journey was subsequently forwardported into accepted PR41 and passed real PostgreSQL/browser hosted execution. Current CI continues to run it; require exact-head evidence for each integration. PR50 now changes documentation only and preserves the newer accepted harness unchanged. Reverting this documentation reconciliation does not remove the accepted journey or require data conversion.

## Commercial drafting foundation (PR-007A)

Check the first screen at 1100 and 390 pixels. Start an authorized draft, type a name, open a record section from **Loaded records** and choose **Return to draft**. The name and exit warning must remain. Check focus, browser history and network activity. Compare the visible invoice shortcuts with each operator's permissions, including missing notification access. A partial list counts only the rows shown. To roll back, restore the index, workspace, invoice panels and shared grant check together and rebuild. Finish or reconcile open drafts first.

Run `npm run test:commercial-drafting-browser` against the development fixture and `node tests/contract-term-review-browser-smoke.mjs` with isolated PostgreSQL and Chromium. Edit a commercial draft, start another and press Escape. Verify focus returns, values remain and no request fires. Confirm reload once and check for a single workspace read. Publish a reviewed revision with a purchase order open and confirm the order stays editable. Verify a scope switch clears the form and dialog. If a save is uncertain, compare the reloaded server records before retrying.

With a production build and isolated database, run `node tests/permission-preview-journey-browser-smoke.mjs`, `npm run test:settings-save-outcomes-browser`, `npm run test:session-logout-browser` and `npm run test:rate-candidate-journey`. Check a changed purchase order, switch to Administration and return through browser history. Check the same sequence with edited business rules. Cancellation must keep the current form and confirmation must prevent discarded values from reappearing. Neither action submits a save. A changed session must retire the previous form. If the user left while a save was pending, check server records before repeating the operation.

For frontend rollback, restore both Commercial Drafting and Administration from a compatible build preceding the affected change. Finish edits before reloading or switching drafts. Retain all commercial records, review events and migrations.

The Commercial Drafting workspace is separately protected by opt-in `commercial.contracts.view` and `commercial.contracts.manage`. No role or user receives these permissions by default; the buyer administrator must decide their intended commercial operators through existing permission administration. Write access also requires view access. This task makes no live grant or account change. Current scoped clients/owners/attribution are server-validated. Contract/PO/budget/milestone amounts remain decimal strings with no cost, margin, consumption, accounting-recognition or invoice authority. All saved objects are drafts.

Create a contract/SOW with terms, then create an engagement against the version applicable at its start. Internal/pre-sales drafts require active scoped business-unit/cost-centre attribution, no contract and enforced nonbillability. Record draft POs and milestones separately. Inspect contract history and append future terms using the returned expected version. Revisions must be later than both the latest term date and today in UTC; model/currency changes require a separate contract. New versions do not modify prior pinned drafts or approved historical work. All capped lists disclose truncation. A failed/unknown save must be reconciled by reload before any repeat, never silently resent.

Detailed commercial event history is append-only and separated from ordinary audit readers. The general audit projection retains actor/role/context and opaque before/after references, never commercial values, entered reasons or document URLs. Controlled document links are HTTPS metadata only and are not fetched by the service.

Migration040 only adds tables, constraints, opt-in permission definitions and neutral snapshots mapping existing projects to `legacy_unclassified` engagements without changing original project/work IDs or values. Later legacy project creation is reported as unmapped rather than silently assigned commercial meaning. Legacy project update paths are not newly governed by this mapping. Preserve this distinction during buyer handover; full PR-007 hierarchy/lifecycle convergence remains open. Roll forward is preferred. A pre-040 binary is not supported for rollback because its manifest correctly rejects unknown migrations. Any validated forward-compatible rollback build must retain migration040 and commercial tables/events/mappings while disabling the route/UI. Never drop evidence, revert the040 manifest or erase its ledger as a rollback shortcut. Backup restoration needs separate approved recovery.

Reproduce locked installation, full aggregate tests/type/lint/build and retained controller/baseline gates. Dedicated `test:commercial-drafting-postgres` requires randomized disposable local PostgreSQL only, while `test:commercial-drafting-browser` covers fixture interactions and `test:commercial-drafting-journey` runs real React/API/PostgreSQL. Existing twelve browser suites and all identity/migration/scan/container gates remain intact. Missing local PostgreSQL/browser execution is NOT RUN, not a pass; require exact-head hosted acceptance. The [task](../tasks/WOS-04-COMMERCIAL-DRAFTING-FOUNDATION.md) records the development sequencing exception. It waives no denied operation, blocked diagnostic, merge, release or production gate.

## Governed commercial lifecycle and project bindings (PR-007B)

The Commercial Drafting workspace includes a separate lifecycle panel. Commercial view access permits scoped history/dependency inspection; opt-in `commercial.lifecycle.manage` additionally permits exact-version activation, Active/On Hold transitions and governed project creation/promotion. Draft-management permission alone does not grant lifecycle authority. No default or live grants are installed.

Activate the contract on its currently effective immutable term version, then the matching engagement. Internal/pre-sales engagements require active scoped attribution and remain non-billable. Create immediately active projects/workstreams within the engagement dates and bounded planned budget. Existing Proposed project promotion is explicit and exact; projects with assignment/work history are not silently converted. Source project IDs and neutral mapping snapshots survive. Lifecycle transitions use returned expected sequences and the server's current UTC date, not user-entered dates. Hold children before parents; resume parents before children. The original PR-007B increment excluded repinning, future scheduling, amendments and terminal closure. For the current terminal workflow, follow [commercial closure checks](#verify-commercial-closure-checks).

Legacy project save/status/import and indirect client cascade/import operations return stable409 for governed rows; do not route around this guard through old APIs, CSV or demo seed/reset. Mixed attempted imports roll back atomically, including batch/idempotency/audit effects. Neutral-only/unmapped legacy rows retain existing behavior. Commercial lifecycle state is not full assignment/work-date policy convergence, a billing decision or an instruction to rewrite existing allocation/work evidence.

Explicit Proposed promotion additionally requires one scoped creation event from a transactional project writer and exclusively Proposed status history. Resetting an Active/On Hold/Completed project to Proposed does not make it eligible. Retained pre-scope history, missing/malformed/ambiguous creation evidence or a non-Proposed neutral migration snapshot require separately governed conversion. Client-reported audit events cannot establish creation provenance. Do not fabricate history to enable promotion; ordinary legacy operation remains available for ungoverned records.

Inspect closure dependencies for actual existing assignment/work/pending-approval/milestone/PO/owner evidence. Missing approved-unbilled/balance/PO-consumption/acceptance modules are labelled unavailable, never zero; closure stays unavailable even when existing counts are zero. Reconcile unknown network outcomes by reload and history before any repeat. Changing identity/role/permission/token/scope clears confidential view/draft ownership; an in-flight old-scope command may finish there but must not restore stale UI state.

Migration041 adds immutable lifecycle/bindings/guards and retains040 untouched. Roll forward preferred; any rollback binary must be validated with040/041 manifest and all evidence/guards retained. Never drop bindings/ledger, erase migration history or re-enable unrestricted legacy writes as rollback. All prior unit/browser/PostgreSQL/identity/scan/container gates remain required, with new lifecycle strict-service, real PostgreSQL and real React/API/PostgreSQL tests additive. Local browser/DB absence is NOT RUN; require exact-head hosted evidence. No credentials, providers, production/customer data, denied repair/diagnostic, Ready/merge/deploy or formal release acceptance is involved.

## Review work-date exceptions

Open Data Quality in the selected legal entity. Find the project and work date in each work-entry issue. Verify the original submission's assignment or commercial term evidence before correcting any source. A historical entry without a pin uses available dated records and may require finding the original supporting evidence. The audited CSV uses the same scope as the report. The report reads existing work and invoice states. Application rollback restores the earlier report query and leaves completed export receipts intact.

Data Quality also lists late timesheets by worker and week end. Review the latest retained submission timing to see which configured deadline and grace period elapsed. Drafts, rejected submissions, and historical sheets without saved timing do not produce this signal. Project access must cover the whole sheet because any project entry may have affected the saved timing. The scoped dashboard continues to list missing submissions. The same late rows appear in the audited CSV.

## Assignment and work-date authority (PR-008A)

Allocation and work writers validate the worker timeline, selected scope, assignment policy and each governed hierarchy member's active state and independently adopted terms on the relevant dates. Parent amendments do not authorize a child implicitly. Non-billable policy cannot be overridden by an incoming billability value. Legacy unpinned work remains visibly unpinned; do not manufacture historical commercial evidence.

New submissions retain immutable work/policy evidence under migration044. Correct only editable Draft/Rejected periods through the authorized workflow, preserving earlier submissions and decisions. On a period, history or lifecycle conflict, reload the source before correcting it. Source-aware approval controls remain authoritative; a Teams evidence-only action cannot decide a timesheet. For an uncertain import, reconcile the retained batch/history or reuse its existing operation key; do not create a second apply with a new key.

Submission assurance describes retained operational evidence, not billing eligibility or invoice readiness. Do not bypass a locked period or inactive hierarchy through imports, demo reseeding or direct data edits. Rollback requires a forward-compatible binary retaining migration044, submission/decision ledgers and database immutability guards. A pre044 writer is unsupported. Configurable work capture, richer capacity policy and later financial controls remain separate work packages.

MyTimesheet displays assurance only after the selected worker/week loads. Changing week or identity abandons the old view's presentation; an already-dispatched save can still complete on its original period. Return to that period and reload to reconcile its history before repeating an uncertain submission. A failed load keeps submission disabled; reload the current view to recover.

## Recover a stalled Worklog

If the week takes more than 12 seconds to load, the employee sees an alert and can choose **Reload work**. Confirm the week and assignments before editing. If the problem persists, check server readiness and timings for the employee’s work history, assignments, capture modes and activity choices. Record the time and operation identifiers without session data. The alert concerns a read. For an uncertain save, check the stored version before repeating any action.

Run `node tests/work-entry-browser-smoke.mjs` with disposable PostgreSQL and Chromium. It holds the history and category reads separately, checks that editing stays unavailable, retries by keyboard and releases the late response. No automatic write should occur. Roll back using the prior web bundle. No database change is involved.

## Daily and weekly work capture (PR-008C)

An authorized scoped settings manager must explicitly enable weekly grid, daily entry or both; no default mode or permission is installed. Both presentations save the same complete weekly header. Daily entry reaches all seven Saturday-Friday dates and does not create daily approval. Hidden dates, distinct contexts and preserved entries remain part of the complete save.

Check the week status before changing entry settings. Submitted and approved weeks are read-only even when entry modes are enabled. Both editors explain the week status. An employee reviewing a closed submission does not need an administrator to enable a mode. For a draft or a returned week with no mode, confirm the employee's legal entity and review its entry settings. Run `npm run test:work-category-journey` with Chromium and disposable PostgreSQL to check these messages and controls.

A stale work revision or changed mode policy rejects the command. Reload authoritative work before reconciling another edit; never manufacture a write token or retry an uncertain save as an unconditional legacy command. If scope changes during an in-flight operation, wait for settlement before using Reload work. Existing period locks, capture rules, approval and retained evidence still govern the whole header.

Retain migration046 and immutable mode history on rollback, with the documented legacy API compatibility contract. This package does not add categories, evidence, overtime, deadline or reopen policy. Buyer configuration and full release acceptance remain separate.

## Effective-dated capture policy (PR-008B)

Authorized scoped settings managers append capture rules at a configured current or future UTC Weekly reporting-period boundary. Select an actual available boundary; do not infer a start date, backdate a policy or install a default. Rules govern exact time increments, optional daily/weekly totals and positive-entry comments across all of a worker's work headers in the period. Existing work and submission evidence are not silently rewritten.

After an uncertain policy append or an expected-version conflict, reload current policy history before making another decision. Do not manufacture a replacement expected version or bypass old/new period protections through imports or direct data edits. Correct invalid quantities/comments only in editable work. The compatibility grid retains distinct contexts, comments, billability, weekends and off-grid entries; preserved read-only entries still count toward authoritative limits.

If an organization switch fails while a timesheet save is pending, wait for the operation to settle, then select Reload work. Earlier replacement reads cannot establish its final outcome; editing stays disabled until this explicit reload succeeds. Do not repeat an uncertain command before reconciliation.

Migration045 and its immutable policies, capture references and database guards must remain on rollback. Use a forward-compatible binary honoring both assignment and capture authority. Capture rules do not confer billing eligibility or approval authority. Daily-entry modes, full categories, evidence requirements, overtime exceptions, deadlines and protected reopen workflows remain separate packages.

## Governed commercial amendments (PR-007D)

Amendment operators need explicit `commercial.amendments.manage` enrollment through Permission Settings, plus commercial view and lifecycle management permissions and the applicable organization/legal-entity scope. Permission managers may grant or revoke amendment authority for eligible roles or individual accounts. No role, including Admin, receives this permission by default. Retain permission-change history; granting authority or requesting a preview does not adopt terms.

Preview and explicitly adopt a selected immutable contract version for each governed entity separately. Parent adoption does not cascade to children. Reconcile uncertain command outcomes against current state and amendment history before resubmitting. Current terms are operational evidence, not authority to reprice historical work or determine billing eligibility. Migration043 and its append-only amendment ledger must survive rollback; use a forward-compatible binary and do not erase audit, historical pins or amendments.

## Scoped client profiles (PR-007C)

Migration042 adds customer profile and billing-unit histories without changing operational client identity, contractual pins or existing work. Buyer organization/legal-entity ownership is separate from customer billing entities. Missing legacy legal/display names, codes and currency defaults remain explicitly incomplete; enter verified commercial profile values rather than inferring them from operational labels.

An authorized permission manager can explicitly grant `commercial.clients.view` and `commercial.clients.manage` to eligible roles or individual accounts through Permission Settings. These permissions have no default grants, including for Admin. They are not Admin-only recipient capabilities. Managing profiles also requires view access; ordinary client, contract or lifecycle permissions do not substitute. Existing organization/legal-entity scope enforcement still applies. Revoke grants through the same controls; recorded permission changes and audit evidence must be retained.

Inspect current/as-of history before appending a version with a reason. New defaults do not rewrite earlier contracts, work or financial evidence. After an uncertain save, reload to reconcile before retrying; Cancel does not remove that requirement. Malformed response data must remain unavailable rather than being displayed as another customer-unit kind. No invoice routing, billing eligibility, tax/payment identifiers, retirement or cross-legal consolidation is supplied by this package.

Rollback requires a validated forward-compatible binary retaining migration042 and immutable profile/version evidence. Disable affected UI/routes if needed; do not delete evidence or migration ledger entries. A pre042 binary is unsupported. Production OIDC, buyer-scale performance, role UAT and formal release acceptance remain separate gates.

## PR-008D evidence-link migration and rollback

Migration047 adds nullable work-entry URLs without rewriting accepted work, grants or immutable histories. Run the feature unit, PostgreSQL upgrade/replay and real browser journey gates described in [PR-008D](../tasks/WOS-04-WORK-ENTRY-EVIDENCE.md). Independent exact-head review and executable acceptance are required; the dependent Draft is not release acceptance. URLs are references only and are never automatically fetched. Preserve migration047/history on rollback. Pre047 binaries cannot preserve evidence during entry replacement: if restoring one, keep work writes disabled operationally and roll forward to an evidence-aware binary before resuming. No destructive down migration, running-environment change or deployment is authorized.

## PR-008E work-reference migration and rollback

Migration048 adds nullable work-reference text without rewriting old entries, URLs, grants or immutable history. Validate the fresh/047-upgrade/replay and real API/browser gates in [PR-008E](../tasks/WOS-04-WORK-ENTRY-REFERENCE.md). Text is displayed as escaped content and is never looked up or interpreted as financial/source authority. Retain migration048/history on rollback. Pre048 binaries do not understand reference preservation; if restoring one, keep work writes operationally disabled until an aware binary is restored. This guidance grants no deployment/running-system change. Independent exact-head code/security review and executable acceptance remain required; Draft engineering evidence is not release acceptance.

## PR-008F required-evidence policy migration and rollback

Migration049 adds nullable policy evidence configuration and extends existing append/deferred work guards. Existing policies remain optional; new omitted appends inherit the latest setting. No history, work, grant or default adoption is rewritten. Run [PR-008F's](../tasks/WOS-04-REQUIRED-EVIDENCE-POLICY.md) fresh/048 upgrade/replay, policy inheritance and real API/browser gates. Preserve migration049 and its guards/history on rollback. Pre049 binaries cannot project or prevalidate this option; use a forward-compatible binary before resuming work/policy writes. This grants no deployment or running-system change. Independent exact-head review and executable acceptance remain required; Draft engineering evidence is not release acceptance.

## PR-008G identical-entry diagnostic migration and rollback

Migration050 adds only nullable `work_submission_evidence.duplicate_entry_check` with a version/object/array shape constraint. Existing append-only submission guards protect the metadata. It does not backfill, rewrite work/history, change duplicate rejection rules, adopt policy or add grants. Run [PR-008G's](../tasks/WOS-04-IDENTICAL-ENTRY-FLAGS.md) fresh/049 upgrade/replay, legacy-decision neutrality, manual/import and real worker/approver browser gates. Keep the additive column and retained metadata on rollback; older code ignores these optional checks, so it cannot claim they were displayed or recorded for later submissions. A missing historical check is unchecked, never a clean result. Intentional splits may share content: advisories must not be interpreted as authorization to delete entries or exclude hours/billability. No deployment, destructive down migration or release acceptance is included. Independent exact-head review remains required.

Current owner authorization supersedes the historical review/merge deferral above. Fresh local acceptance, independent exact-head review and hosted gates are required before integration; release and buyer acceptance remain open.

## PR-008H retained work history inspector

The [PR-008H reader](../tasks/WOS-04-WORK-SUBMISSION-HISTORY.md) needs existing submission/decision tables through migration050 and adds no migration/backfill or grant. Open history explicitly for the current authorized work period; use Older/Latest versions to navigate bounded pages. Empty history may mean work predates retained tracking and is not proof that work was never submitted/approved. A history failure must remain an unavailable/error state; retry for the current header/scope rather than treating it as empty. Snapshot content and recorded decisions remain distinct from current Draft/Rejected edits. Evidence links are references opened by the user, never fetched/previewed by the server. Rollback hides the read-only inspector while preserving all immutable ledgers/guards, work and approval state. No cleanup, down migration, running deployment or release acceptance is included; optional formal reviews remain outstanding.

Current owner authorization supersedes PR-008H historical development-only review/merge deferrals. Integration uses accepted PR61 correction `e7439e3f8e57e39b925c10e316c5b7ce18fb2d40`; fresh local evidence, independent exact-head review and hosted checks remain required. Full TIM008/PR008 and release acceptance remain open.

## PR-008J explicit standard-threshold policy migration and rollback

Migration051 adds nullable policy overtime configuration, nullable saved import-warning arrays, strict shape validation and additive deferred SQL guards/bulk reader. It installs no policy, threshold, grant or history/work backfill. Existing nullable rules mean off; older omitted policy writes inherit the latest explicit setting, while explicit off disables prospectively at the existing Weekly boundary. The first buyer must explicitly select values/treatment; this engineering slice does not supply defaults or legal/payroll authority. Current warnings differ from immutable prior approval decisions. Saved batch diagnostics remain stable on replay, even after later work changes. Run [PR-008J's](../tasks/WOS-04-OVERTIME-CAPTURE-POLICY.md) unit/transport, fresh/050 upgrade/replay, concurrent/manual/both imports/direct-SQL and real browser gates with the retained suite. Keep migration051, history, batch diagnostics and guards on rollback. Use a forward-compatible binary that understands block rules before resuming writes; do not drop controls to run an old binary. No down migration, deployment/running-system change or release acceptance is authorized. Optional formal reviews remain outstanding.

### PR-008J reviewed integration checkpoint — 2026-11-15

The owner's subsequent authorization supersedes this package's historical review/scan/merge deferral and original fixed-Draft dependency. Current integration includes accepted PR63/main `68d292a77730194ef428b42695aaefe33d429b72`. Bounded WOS-TIM-005 and WOS-CORE-003–005 evidence, response-validation corrections, exact executed gates and pending review/browser/hosted gates are recorded in [the package task](../tasks/WOS-04-OVERTIME-CAPTURE-POLICY.md#integration-evidence--2026-11-15-in-progress). Keep Draft until those gates pass. Retain migration051 and all history/guards on rollback; no deployment, whole PR008 acceptance or earlier security-finding closure is implied.

## PR-008K submission deadline/grace migration and rollback

Migration052 adds nullable explicit deadline configuration, nullable immutable submission/import timing arrays, shape checks, legacy omitted-setting inheritance and an additive deferred Submitted-transition guard. It rewrites no old work, rule, grant or history. No deadline or value is installed by default. Select the supported UTC Weekly end-date profile and enter all offset/time/grace/treatment values explicitly; regional/DST/group precedence is not inferred. Current previews are checked-at diagnostics; new submission timing remains immutable and replay retains the original batch instant/results. Old history without timing is unchecked, not inferred timely. Run the [PR-008K](../tasks/WOS-04-SUBMISSION-DEADLINE-POLICY.md) fresh/051 upgrade/replay, exact boundary/grace/year, manual/both imports/SQL, scope/history and real UI gates with retained regression/production/CI. Keep migration052, guards and immutable timing on rollback; resume writes only with a compatible binary that understands enabled block rules. No destructive down migration or live deployment is included. Canonical overdue notification recipient resolution/delivery remains the later specified work package; this feature sends no notification and schedules no monitor. Optional independent/formal reviews remain outstanding; full R3/PR008/integrated/UAT/release acceptance is not claimed.

### PR-008K reviewed integration checkpoint — 2026-11-15

The owner's subsequent authorization supersedes this package's original fixed-Draft and review/scan/merge restrictions. Current integration includes accepted PR64/main `99bb7249d1f8ff4d2a223b293d2e72699afc4f79`. Bounded WOS-TIM-007 and retained CORE003–005/TIM008/011 evidence, response-validation corrections and pending gates are recorded in [the package task](../tasks/WOS-04-SUBMISSION-DEADLINE-POLICY.md#integration-evidence--2026-11-15-in-progress). Keep Draft until fresh local acceptance, independent exact-head review and hosted gates pass. Retain migration052 and immutable history/guards on rollback; notification delivery, full R3/PR008, buyer UAT and deployment remain separate.

## PR-008L source identity migration and rollback

Migration053 adds nullable work-entry identity, immutable nullable import source-check evidence, strict shapes and an append-only scoped claim ledger with registration/final-state guards. It installs no identities, source matches, grants, defaults or work/history backfill. Explicitly entered keys select the create/conflict contract: recorded linked content cannot be edited, cleared, deleted or moved through ordinary replacement. Namespace/ID is a self-asserted producer key, not verified provider provenance or actor authority. Preserve original Web/import batch/audit identity separately. Invalid/conflicting source rows must be reviewed; no automatic matching/relinking or claim deletion repairs them. Changed-source amendments require a later explicit versioned contract.

Run [PR-008L's](../tasks/WOS-04-WORK-SOURCE-IDENTITY.md) exact key/Unicode/decimal, fresh/052 upgrade/replay, both imports/CSV/preview/concurrency/SQL, immutable history, real Employee/import/approver and owner/CAS gates plus retained suites. A missing source capture acknowledgement or recorded import check is uncertain, not success: reload authorized work/check Import History before retrying; never assume an older server captured unknown fields. Optional formal reviews remain outstanding. Keep migration053, claims/guards and immutable histories/checks on rollback. Pre053 binaries cannot preserve this metadata; attempted source-linked replacement must remain denied, and compatible code is required before such writes resume. No destructive down migration, live rollout, provider connection, scan/review retry, grant/spend or monitoring/protection change is included. R3 remains explicitly UTC-only with notification/integration delivery outstanding.

### PR-008L reviewed integration checkpoint — 2026-11-15

Current owner authorization supersedes this package's historical fixed-Draft and review/scan/merge restrictions. Integration includes accepted PR65/main `956eb09cc88869a17793b3e862c4d45d596e8786`; bounded WOS-TIM-003/011/012 and retained CORE004/005/TIM008 evidence, lockfile reconciliation and remaining gates are recorded in [the package task](../tasks/WOS-04-WORK-SOURCE-IDENTITY.md#integration-evidence--2026-11-15-in-progress). Keep Draft until fresh local acceptance, independent exact-head review and hosted gates pass. Retain migration053, immutable claims/history/checks and guards on rollback. No provider verification, inferred links, changed-source amendment, financial authority, full milestone or deployment acceptance is implied.

### Workforce capability versions (PR-008M)

Migration054 installs an initially empty scoped immutable capability-version store; existing workers, work/source claims, assignments, approvals, catalogs, commercial terms and permissions are unchanged. Buyer-entered skill/proficiency/certification labels are exact and not externally verified; explicit inclusive dates/no-expiry are planning information. Notes do not calculate available capacity. Read-back after uncertain save before any retry; stale409 requires current version reload. Clear records an empty version and retains history. On rollback retain the table, FK/validation/immutability guards and audit, and use a compatible binary to edit capabilities. No destructive down migration, history deletion, live rollout or default/grant activation is included.

### PR-008M reviewed integration checkpoint — 2026-11-15

Current owner authorization supersedes the package's historical fixed-Draft and review/scan/merge restrictions. Integration includes accepted PR66/main `2a8828f9b0762cef514ab670882d12e6dffd2c0f`. Bounded WOS-WKF-004/008, WOS-CORE-004/005 and WOS-NFR-DAT-005 evidence and remaining gates are recorded in [the package task](../tasks/WOS-04-WORKFORCE-CAPABILITIES.md#reviewed-integration-checkpoint--2026-11-15). Keep Draft until local acceptance, independent exact-head review and hosted gates pass. Retain migration054, capability versions and audit on rollback; a compatible binary is required for edits. No new grants, verified certification, inferred rank/capacity, full R8 or enterprise release acceptance is implied.

### Resource demand versions (PR-008N)

Migration055 installs initially empty scoped demand roots/versions and exact assignment/capability snapshots. It adds no buyer unit/status/quantity defaults, role grants or inferred legacy demand, and leaves prior tables/evidence unchanged. Planning statuses are explicit records, not approval or measured fulfilment. References are documentary/nonexclusive: do not aggregate them as allocation reservations or available capacity. Stale409 requires source refresh/current demand reload; uncertain writes require read-back using the retained client demand UUID before any retry. Scope-limited readers receive withheld worker references and cannot silently drop them through replacement. No reference command edits/ends allocations or protected work. On rollback preserve roots, versions, snapshots, validation/immutability guards and audit; use a compatible binary for edits. No destructive down migration, live rollout or default/grant activation is included.

### PR-008N reviewed integration checkpoint — 2026-11-15

Current owner authorization supersedes this package's historical fixed-Draft and review/scan/merge restrictions. Integration includes accepted PR67/main `3d83653f54200ba7394c8cf7ea6fa00ec33c5f6b`; local acceptance, independent exact-head review and hosted gates remain required before merge. See [the package evidence](../tasks/WOS-04-RESOURCE-DEMAND.md#reviewed-integration-checkpoint--2026-11-15) for WOS-RES-007 and retained RES-001/006/009, WKF-004/008 and CORE-004/005. Preserve migration055 roots/versions/source snapshots/guards/audit on rollback. No inferred capacity, fulfilment, approval or full R8/release acceptance is implied.

## Effective worker capacity migration and evidence (PR-008O)

Migration056 adds empty immutable worker_capacity_versions and worker_capacity_evidence plus scoped validation/sequence guards. No existing calendar/worker/leave/work/assignment/approval/financial rows, buyer defaults or grants are rewritten. Read/compute with existing workforce scope; configure with employees.manage/settings.manage and retain operational evidence with reports.export. Explicitly enter baseline, part-time percentage, every weekday quantity, eligibility, nullable group/override reference, prospective date and reason. First-week patterns must fit existing dated calendar authority. The editor never repairs/creates catalogs or silently follows a retired reference. Missing organization-default storage or ambiguous authority produces a precise unavailable result.

Calculate a chosen inclusive period of at most366 business dates, then retain the source-bound server result explicitly. Later source changes require recalculation; stale409 and uncertain writes require read-back before retry. Retained results and prior profile periods remain unchanged. Unknown legacy multiday leave allocation and overlapping partial records stay unavailable; do not spread amounts across dates or add overlaps. Full holidays/full absences reduce scheduled capacity once. Worker On Leave status is not another deduction. Explicit noneligible profiles have zero eligible denominator independent of available hours. No productive numerator or financial amount is calculated. Demand candidates show these totals without ranking/reservation/quantity conversion. Older annual/utilization reports remain labeled compatibility paths pending R9.

Run worker-capacity unit/transport, PostgreSQL fresh/055 upgrade/replay and real React/API/PostgreSQL journey tests with all retained gates. Rollback hides the new reader/editor while preserving migration056, immutable profiles/results/proof, guards and audit. Use a compatible binary before resuming capacity writes; no destructive down migration, data cleanup, rollout or release acceptance is authorized. Optional formal review remains deferred/outstanding.

### PR-008O reviewed integration checkpoint — 2026-11-15

Current owner authorization supersedes this package's historical fixed-Draft and review/scan/merge restrictions. Integration includes accepted PR68/main `b4beea218d5bd46c0396f5149dd05531420523ac`; local acceptance, independent exact-head review and hosted gates remain required. See [the package evidence](../tasks/WOS-04-EFFECTIVE-WORKER-CAPACITY.md#reviewed-integration-checkpoint--2026-11-15) for bounded WKF-003/005/007/008, ORG-008, RES-003/004/005, TIM-010 and CORE-004/005. Preserve migration056 profiles, result/source evidence, guards and audit on rollback. Unavailable legacy authority, broader reconciliation and buyer/release acceptance remain open.


### Capacity integration corrections — 2026-11-15

Independent review of frozen candidate `a7a8c40e58df2d8352b67b28930be3e03e49ee69` found three correctness gaps despite its passing hosted checks. The correction preserves that reviewed tree and migration056 unchanged. Additive migration056a replaces numeric division with exact multiplication by 0.01 in the capacity-profile consistency constraint. PostgreSQL regression first reproduced rejection of a valid 20-decimal schedule; exact-positive and rounded-negative cases now pass on fresh, 055-upgrade and original056-upgrade/replay paths. No existing profile, evidence or audit row is rewritten.

Profile-save and evidence-retention uncertainty now have separate recovery states. Loading profiles or recalculating cannot unlock an uncertain evidence save; an owned latest evidence-history read is required and clears the reason so any subsequent write is deliberate. Status and calendar-tier DTOs require literal strings instead of coercing arrays. Regression coverage includes malformed enumeration values and a real committed evidence write whose acknowledgement is replaced with an invalid response, followed by unrelated reads and explicit evidence read-back. Broader corrected-head acceptance and independent review remain pending until recorded in the PR.

Rollback must retain migrations056/056a, exact validation, immutable profiles/results/source proof and audit. Do not restore the rounding constraint or drop historical records. Buyer UAT, remaining utilization reconciliation and prior full-repository security findings remain open.

## Assignment version tracking and rollback (PR-008P)

Run `npm run test:assignment-versions-postgres` with disposable PostgreSQL to verify project completion evidence. Inspect the Project status audit for the actor, scope, reason and before and after values. Match its operation and correlation IDs to the resulting assignment versions. The test forces an audit failure to verify that the project and assignments stay in their previous state.

Migration057 adds an empty immutable assignment_versions ledger and a source trigger; no allocation/worker/work/demand/financial row, setting or grant is backfilled. Future actual Web/manual/CSV/soft-end writes capture the stored exact percentage snapshot/revision with server writer/source/batch metadata. Direct SQL has explicit Database/session-user provenance. An older source's first change retains an ObservedBaseline at observation time; original writer/decision/treatment history stays unknown. This is not an approved effective-date conversion. Both import aliases retain old validation/coercion/partial outcomes; dry run and exact replay append no versions.

Use Allocation Control's Versions / exact edit to load current source/history. Guarded updates require exact percentage fields, full source+ledger CAS and reason. Read back after409/uncertainty; no automatic retry or overwrite. Current/older worker/project scope applies independently; withheld history is not missing history. Chosen-period R6 hours remain separate from percentages, with unavailable authority preserved. New submitted work pins the current assignment version; later source edits/end do not rewrite it. Observed binding/model and old allocation-change approval records do not establish effective rates or configurable assignment approval. No buyer values, conversion, exception or protected reopen is installed.

Run assignment-versions unit/production-transport, fresh/056 upgrade/replay/API/SQL/import parity and real React/Employee journeys plus retained gates. Rollback preserves migration057, immutable ledger, pins, guards and audit. A pre057 binary cannot attribute Web/import writes; the trigger records Database provenance when context is absent. Use a compatible binary before resuming attributed writes, never remove history/triggers to conceal the gap. No destructive down migration, deployment or release acceptance. Optional formal reviews remain outstanding.


### PR-008P reviewed integration checkpoint — 2026-11-15

Current owner authorization supersedes historical fixed-Draft and review/scan/merge restrictions. Integration retains accepted capacity/main `f68d605d364941893836060f541ae021c70d654f`, including exact056a validation and owned evidence recovery. See [the assignment package evidence](../tasks/WOS-04-ASSIGNMENT-VERSION-AUTHORITY.md#reviewed-integration-checkpoint--2026-11-15) for bounded WOS-RES-001/002/003/009 and CORE-004/005. Local acceptance, independent exact-head review and hosted gates remain required. Preserve057 versions/pins/guards/audit on rollback; no inferred conversion, approval or full R7/release acceptance.


PR-008P correction for WOS-RES-003/009 and CORE-004/005: allocation approval/audit writers exclude private commercial query enrichment, and work capture reads the ledger after obtaining source locks so concurrent SQL updates cannot mismatch quantity and version. Real scoped API disclosure negatives and blocked-writer work-submission regression pass. See the assignment task's correction checkpoint for retained evidence and pending acceptance. Preserve migration057 and historical ledger/work/audit records on rollback; no new migration, conversion or broader release acceptance.

## Own-worker period view (PR-008Q)

In canonical ESS overview/work and compatibility Employee Workspace's work section, explicitly choose start/end dates of at most366 days. This section uses the authenticated account's server-linked worker record independently of legacy ESS profile lookup. Missing/out-of-scope binding requires the normal account-linking/scope process; it must not substitute another visible employee. No binding migration, catalog repair, access grant or buyer default is installed. Dates/owner/scope changes clear the view; reload explicitly after unavailable/conflict responses. Legacy overview calculations are labeled compatibility output.

Available/eligible hours use existing R6 authority; approved absence/holidays are counted once. Unknown capacity stays unavailable while assignments/current-work facts remain independently visible. Each assignment/work list is at most20 rows with explicit next/older/first-page actions. Exact source percentages are not added or converted into hours. Read-only assignment versions and retained work history are checked against the canonical worker. Current Draft/Submitted/Approved/Rejected state is distinct from retained submission/decision history. Open ordinary work capture and explicitly select the work period there for changes; this view adds no approval/reopen/edit action.

Run own-work-planning production transport, real PostgreSQL/API and Employee Workspace React/API/PostgreSQL tests plus retained gates. Local test sessions/disposable databases are synthetic harnesses, not production OIDC/UAT. No migration is needed; rollback hides this view/route while preserving all source/history tables and existing writers/routes. No data cleanup, deployment or release acceptance. Optional independent/formal reviews remain outstanding.


### PR-008Q reviewed integration checkpoint — 2026-11-16

Current owner authorization supersedes historical fixed-Draft/review/merge deferrals. Own-work planning integrates accepted main019aa52cb0e7e1ff35c0a8984672edd1c9bb6d58 and retains the corrected assignment/capacity controls. See the own-work planning task for WOS-WKF-007 and CORE-003/004/005 scope, literal-state regression and acceptance receipts. Final independent/hosted acceptance remains required. No new migration, grants, source writes, unit conversion or financial/approval authority. Rollback preserves all prior ledgers and hides the new view; broader reconciliation, security and buyer/release acceptance remain open.

## Current role validation operations — 2026-11-16

See [current selected-role authority](../tasks/WOS-04-CURRENT-ROLE-AUTHORITY.md). Every authenticated request checks an active account and current selected-role assignment/mapping. A removed role returns 403 SESSION_ROLE_REVOKED; authority storage failure returns 503 IDENTITY_AUTHORITY_UNAVAILABLE without fallback. Older mapped-only provider sessions require fresh authentication. Multiple verified groups mapping to one role remain valid until no granting mapping remains; directory membership itself remains the authenticated provider snapshot. No migration or new grant is required. Reverting the guard reopens stale-role access, so use a tested forward correction or keep affected access unavailable. This does not implement per-session logout revocation or close release acceptance.

## Protected identity administration operations

**Profile changes during identity maintenance.** Quick Edit and the profile editor omit Microsoft Entra and Teams identifiers. After deploying the API and frontend together, reload older tabs before editing staff. Verify a manager change on a synthetic profile after another administrator updates its links. Confirm the manager changed and both links retained the latest values. A rollback to an older API can clear an omitted Teams identifier. Older tabs can resend earlier identifiers. Suspend profile edits during a rollback until both versions match and operators have reloaded.

Clearing a Microsoft link blocks new sign-ins through that link. If the person must lose existing access, also [revoke all sessions for the account](#revoking-all-sessions-for-an-account). Verify the revocation audit and check that a prior session is refused. Review recent identity changes for unexpected link updates before allowing sign-in again.

**Older profile tabs.** During a coordinated upgrade, start with the guarded API and keep profile editing paused until every replica and the frontend are current. On a synthetic profile, open an older editor, unlink Microsoft independently and change the Teams identifier. The old editor must return HTTP 409 `EMPLOYEE_PROFILE_RELOAD_REQUIRED` without changing the manager or either identifier. Record any pending edits before reloading. Reopen the profile and enter the manager change again. Verify the saved manager, blocked sign-in and preserved Teams identifier.

Existing API clients that send both identifiers on updates must omit them for ordinary edits. Only a security administrator deliberately managing both links should send `provider_link_intent` set to `manage` after reviewing the current values. Never add it automatically on retry. A rollback removes the server check. Keep profile edits unavailable until the guarded API and matching frontend are restored.

**Reporting transfers during editing.** Pause profile editing during mixed deployments and rollback. Verify every API replica supports `POST /api/employees/profile` and the directory returns profile revisions before opening the new forms. Older clients can still send unconditional writes to the general endpoint. Refresh open tabs.

In an isolated browser, interrupt the employee directory request after opening Quick Edit on a worker with a manager. Confirm that reporting choices and saving are disabled. Edit the name, restore connectivity and choose Retry loading options. Check the original manager and typed name before saving. If the current manager remains unavailable, verify directory scope and employment status before changing the assignment. For rollback, restore the previous compatible frontend bundle and refresh tabs after copying any unsaved edits. No database change is required.

During an isolated rollback rehearsal, keep an edited profile open while restoring the older API. Saving must leave the stored manager, name and audit history intact. A missing route (404/405) must show that editing is unavailable and keep the draft. A newly opened form with no revision must send no update. Copy pending edits before closing. Restore the matching frontend and API together, verify the manager and report scope, and reopen the profile before resuming work. Never redirect the conditional route to the general employee endpoint.

Open a synthetic profile as HR and change the name without saving. Separately move the worker to another manager. The first HR save must return HTTP 409 `EMPLOYEE_PROFILE_CHANGED`. Verify the former manager loses the worker from direct reports and, when no other relationship applies, from utilization exports. Choose **Review latest** and check that the pending name and current manager appear together. Only **Save Changes** should update the name. Confirm the new reporting line and scope still hold. When edits overlap, copy the draft before choosing **Discard and reload**. Do not retry an older payload with a newer revision.

See [protected identity administration](../tasks/WOS-04-PROTECTED-IDENTITY-ADMINISTRATION.md). Workforce operators retain ordinary profile maintenance and unbound Employee resets. Current Admin plus permissions.manage is required for protected role/credential operations; identity bindings/mappings also require integrations.identity. Existing-account initial passwords are rejected. Login-name collisions return 409 LOGIN_BINDING_CONFLICT with transactional rollback: resolve the conflicting account mapping through authorized administration; do not retry using credential replacement. Explicit Disabled/Pending Entra links cannot bootstrap through legacy subjects. No migration; rollback reopens the security boundaries, so prefer a tested forward correction or unavailable affected administration.

Legacy identity unlink correction: clearing an explicitly supplied binding revokes employee/user fallback subjects and persists a Disabled link, with safe audit state. Omitting the field preserves identity. A callback revalidates current legacy state after its worker lock. Preserve Disabled records on rollback/recovery; do not delete them as cleanup, because their absence can restore legacy bootstrap semantics. The initial protected-identity candidate was blocked by review despite passing CI; require the separately corrected exact head.

### Employee Master role assignment audit

For an imported role change, find `Assign User Roles` in the selected legal entity's Audit Trail. Match its batch ID, employee code and operation ID to the accepted Employee Master import. The entry identifies the affected account, acting user and active role, and shows the previous and saved role lists. A new worker's default Employee grant also appears in the batch. A preview, a rejected change and a repeat of an existing assignment add no role entry.

If audit persistence fails, the transaction rolls back the assignment. After restoring audit writes, retry a versioned import with the same key. To roll back the application, deploy the preceding worker identity-link build and retain audit, role, import-batch and replay records. The schema is compatible. During rollback, use the recorded operation ID to correlate new role changes with their employee import.

### Employee save and import binding audit

Use the operation ID to match `Set Worker Identity Binding` to the employee save or import in Audit Trail. The identity entry identifies the acting user, role, selected legal entity and opaque identity-link reference. It records link status, presence of the worker and account identifiers, and whether the provider identifier changed. Employee Master imports also record the batch ID and employee code. Employee profile snapshots from save, import and deactivation retain the presence of an Entra identifier. Existing history stays intact.

If the identity audit write fails, the transaction rolls back the worker, account and link changes. Restore database writes before retrying. Use the same idempotency key for a versioned import. To roll back this application change, redeploy the preceding worker-access build and retain identity links, disabled revocation records and audit rows. The schema is compatible. Pause employee binding edits and imports containing Entra identifiers while the older build is active if continuous binding audit evidence is required.

### Entra sign-in binding audit

Match `Synchronize Entra Login Binding` to the `Entra Login` audit using the operation ID. The binding record shows the authenticated actor, active role and legal-entity scope, along with the opaque link reference, status and account or identifier change indicators. Repeated sign-in with the same binding still records its sign-in outcome. When the binding audit fails, PostgreSQL rolls back the binding change and integration outcome, and the callback returns without a session cookie. Start a fresh sign-in after restoring database writes because the original OAuth state was already consumed.

The change requires no migration. Application rollback keeps the stored binding and audit history and stops recording the dedicated binding event for new sign-ins. Rehearse the callback with `npm run test:production-identity` and a disposable PostgreSQL database. The fixture uses a signed synthetic OIDC provider.


## Verified PostgreSQL transport

Set PGSSLMODE=require or verify-full for verified TLS. Both validate trust and hostname; neither accepts arbitrary certificates. Remove all ssl-prefixed or uselibpqcompat query parameters from DATABASE_URL and configure PGSSLMODE/PGSSLROOTCERT separately. Duplicate host parameters and ambiguous encoded/socket TLS hosts are rejected. Use the certificate's DNS name or IP SAN as the database hostname.

For a private CA, set PGSSLROOTCERT to the **container** path of the public CA bundle. Compose forwards it to app and migrate; add a buyer-owned Compose override mounting the bundle read-only at the same path in **both** services. For example, each service can mount `./certificates/database-ca.pem:/run/certs/database-ca.pem:ro` and use PGSSLROOTCERT=/run/certs/database-ca.pem. Keep private keys outside the app; never commit buyer certificates or credentials. Runtime/system trust is used if PGSSLROOTCERT is omitted. Empty or unreadable bundles fail closed.

Rotate trust by mounting a bundle containing the current and replacement issuer, restart migration/application processes to reload it, rotate the server certificate, verify connectivity and only then remove the retired issuer. Test in the buyer's staging deployment. The bundled local PostgreSQL/Compose profile defaults to disable; it is a local compatibility profile, not evidence that a plaintext buyer deployment satisfies production encryption. A configured TLS endpoint is required for verified operation. Rollback to previous code reopens certificate impersonation; prefer correcting the CA/name configuration or keeping service unavailable.


## Setup read security operations

Setup configuration inspection now requires settings.manage; do not broadly grant it to restore ordinary runtime terminology (which remains independently readable). Worker lifecycle history uses employees.view plus current worker scope and returns minimal status/date evidence; private legacy snapshots remain retained in storage. Exit-impact identifiers require employees.manage and worker scope. Unexpected database failures return ORGANIZATION_SETUP_FAILED without internal details; investigate infrastructure through protected operations logs. Invalid explicit asOf values return400. No migration is required. Rollback restores disclosure and unhandled-failure risks; prefer forward correction.


## Authentication limits and trusted proxies

`LOGIN_RATE_LIMIT` defaults to 8 attempts per normalized local-login input and trusted client IP per fixed 15-minute window; callbacks use one fixed bucket per IP, ignoring GET bodies. `LOGIN_IP_RATE_LIMIT` defaults to 64 attempts across both flows per IP/window. Both settings accept integers from 1 through 1,000,000; invalid settings fail startup. Compose forwards both. The process holds at most 10,000 live hashed entries and returns 429 with a positive Retry-After when a bucket or capacity is exhausted. Active buckets are never evicted to admit another caller. Different login aliases remain separate inputs but share the IP budget. A full map can temporarily deny new clients; do not restart repeatedly to evade limits. Tune limits for buyer NAT usage only after testing expected concurrent sign-in and abuse resistance.

`TRUSTED_PROXY_CIDRS` defaults empty (no proxy trust). Set a comma-separated list of the actual immediate reverse-proxy IPs or CIDRs only when deploying behind a proxy. At most 64 entries and 4096 characters are accepted. Host aliases, boolean/hop-count shortcuts, universal /0 ranges, scoped IPv6 and malformed prefixes fail startup. The proxy must strip/replace untrusted forwarding headers; firewall application access so only approved proxies connect. Express walks the chain from the socket to the first untrusted hop. Throttling and audit records use this same resolved IP, not a raw forwarded-header value. An omitted proxy configuration groups proxied users by the proxy's socket address; verify the buyer topology before enabling external traffic. Compose forwards this setting to the application.

From migration 057c onward, login counters are shared across replicas. See Shared login throttling below for rollout and rollback.


### Authentication environment reference

| Setting | Purpose | Sensitivity | Required / default | Allowed values |
|---|---|---|---|---|
| `LOGIN_RATE_LIMIT` | Per-input local-login and per-IP callback attempt budget | Public configuration | Optional; 8 | Integer 1 through 1,000,000 |
| `LOGIN_IP_RATE_LIMIT` | Shared client-IP budget across authentication flows | Public configuration | Optional; 64 | Integer 1 through 1,000,000 |
| `TRUSTED_PROXY_CIDRS` | Explicit ingress peers trusted to supply forwarding addresses | Public configuration; topology-sensitive operational access | Optional; empty means direct peer only | Up to 64 comma-separated IP/CIDR entries, 4096 characters; no /0, aliases or hop counts |

Changing these settings requires application restart. Test proxy-chain resolution and NAT sign-in behavior before buyer rollout. Roll out matching limits to every replica.


## Durable session rollout and recovery

Apply ordered migration `057a_wos04_session_revocations.sql` before serving the new API. It appends after accepted057 and retains the later Draft migration058 number. All pre-upgrade sessions must sign in again; announce this intentional reauthentication boundary. New sign-ins keep a single unpredictable family through refresh and role switching. `API_SESSION_TTL_HOURS` remains the configured lifetime, but refresh no longer extends that lifetime indefinitely. This package does not add an audited configuration-change interface.

Successful logout records durable revocation and audit atomically. Presented bearer and cookie credentials can differ across tabs, so both are revoked; independent sessions not presented remain active. Missing storage returns SESSION_AUTHORITY_UNAVAILABLE for protected reads; failed logout persistence/audit returns SESSION_REVOCATION_UNCONFIRMED. The browser immediately clears local credentials/scope, suppresses late responses and warns when server sign-out cannot be confirmed. A delivery failure may leave the server session active until expiry. Monitor these failures; preserve the revocation and audit ledgers in backups.

Do not delete or rewrite the ledger during rollback. An older binary can ignore revocation and may reject the newer migration ledger at startup. Prefer forward correction or keep the service unavailable. Any controlled older-code recovery requires compatible migration handling and signing-secret rotation to expire all credentials, while preserving revocation/audit evidence and required production OIDC. No such production recovery or deployment is authorized by this package.


## Independent leave decision rollout

Apply ordered migration057b before rollout; its partial audit index changes no historical rows or grants. Decisions require current worker/account identity and one attributable scoped Submit Leave actor. Historical missing/conflicting provenance fails closed with LEAVE_SUBMITTER_UNCONFIRMED; use authorized cancellation and a new submission, preserving original evidence. Approved/Rejected decisions cannot be made by the affected worker or submitting account. Valid in-date same-entity delegation requires current role, permission and role-specific delegator worker authority; a submitting delegator cannot pass that authority onward. Teams approve/reject actions for leave return LEAVE_SOURCE_DECISION_REQUIRED and retain unused tokens; use the scoped leave workspace.

Cancellation is separate from independence and retains authorized owner/manager workflows. Preserve audit records and the additive index on rollback; older code restores the self-decision and Teams defects, so prefer forward correction. No destructive conversion, historical recalculation, production deployment or buyer acceptance is included.

PR168 also refreshes canonical workforce bindings on each authenticated request. An account with no `users.employee_record_id` no longer receives workforce access from a legacy employee code or signed historical claim; repair its binding through authorized identity administration. Unlinked Admin/HR organization authority remains available. Director scope requires the existing qualifying designation or department; a primary-director reference alone is insufficient, including delegated leave decisions. Requests already admitted before a concurrent identity change may finish; transactional leave decisions additionally recheck and lock current authority. Preserve canonical identity links and audit evidence; reverting the guard restores stale-session access.

## Operational CSV format compatibility

Shared and Timesheet Approval exports quote every field and apply the existing apostrophe literal-text marker to dangerous control/whitespace/formula prefixes. Headers receive the same encoding. Source records, field order, filters, empty header-only Ops exports and audit behavior remain unchanged. Machine consumers must account for literal markers; spreadsheet saving/reopening and external transformations can alter interpretation. No universal spreadsheet execution guarantee is claimed. No migration is required; reverting the serializer reopens unsafe-prefix paths, so prefer forward correction.
## Revoking all sessions for an account

Apply migration 082b and drain API versions predating it before relying on account-wide revocation. All current replicas verify the account generation on authenticated requests. Active sessions created before this upgrade start at generation zero. Existing logout revocations continue to apply.

The action covers the target account across every organization and legal entity. Use a named buyer incident-response database login. A database owner grants that role EXECUTE on `public.revoke_account_sessions(uuid,integer,text)`; responders who look up targets also need SELECT on the ID and username columns of public.users and access to the account’s generation. Count committed rows for its UUID in public.session_revocations where reason = 'AccountRevocation'. An account without events is at zero. Keep those grants restricted to deployment-wide incident responders.

1. Confirm the target account’s immutable UUID and current generation using the buyer’s identity directory and database. Record an incident or change reference.
2. Bind that UUID, the observed generation and the reference as parameters to `select public.revoke_account_sessions($1,$2,$3)`. Commit the transaction. A stale generation fails. Inspect the deployment audit event before retrying so a retry cannot revoke a later sign-in unintentionally.
3. Verify the deployment audit event `RevokeAccountSessions` identifies the expected account, actor, previous and new generations and reference. Existing bearer and cookie sessions are refused on their next authenticated request, including after account reactivation. Requests already admitted may finish. Fresh sign-in remains possible for an active account; disable the account and address identity-provider access separately if the incident requires blocking new sign-ins.

Retain the migration, generation and audit history during recovery. Reverting to a server that ignores account generations can make revoked credentials usable again. Restore access by fresh authentication on a generation-aware release.

## Configuring session lifetime

Set `API_SESSION_TTL_HOURS` in the production Compose environment before recreating the API replicas. For example, `0.25` configures a 15-minute lifetime. Omission uses eight hours. Startup checks that the duration resolves to at least one millisecond and a representable expiry. A configuration error names the setting. Correct the value and recreate the API services. Existing signed sessions retain their original expiry.

Apply migrations with `npm run api:migrate` before starting the new API. Using a named PostgreSQL login, record the actual deployed duration in milliseconds. For an existing eight-hour deployment the baseline is:

```sql
insert into deployment_session_policy (lifetime_ms) values (28800000);
```

For a scheduled change, drain sign-in traffic and use a conditional update. For example, changing eight hours to fifteen minutes requires the following statement to return exactly one row:

```sql
update deployment_session_policy set lifetime_ms = 900000
where singleton and lifetime_ms = 28800000 returning lifetime_ms;
```

Set `API_SESSION_TTL_HOURS=0.25`, recreate all replicas and verify readiness before restoring sign-in traffic. A stale replica refuses new production logins. To roll back the duration, reverse the conditional update and the environment change together. Preserve migration 082a and its audit history. Initial registration has a null previous value because pre-upgrade changes cannot be reconstructed.

Keep policy write grants with named deployment operators. A delegated operator needs SELECT and column INSERT/UPDATE on `lifetime_ms`. The database records the authenticated login, active role, timestamp and previous/new milliseconds in the deployment audit log; the operator does not need direct audit-table write access. Protect database owner credentials under the buyer’s deployment controls.

### Shared login throttling candidate

Migration `057c_wos04_shared_auth_throttle` stores expiring login counters in the buyer database. API replicas share the per-IP and per-input limits, including the Entra callback limit. Apply migrations before switching traffic, drain old API processes, and configure identical limits and trusted proxy settings on all replicas. Counters start empty on first upgrade. Storage failure returns HTTP 503 before authentication. Reverting to the previous application restores process-local counters and its readiness check rejects the newer migration ledger. Prefer forward correction and retain the migration.


## Notification diagnostic visibility

Delivery history uses current recipient organization/entity and worker visibility; events without a recipient cannot establish scoped ownership and remain hidden. Metadata is an allowlist of typed mode, deterministic flag, valid HTTP status code and fixed failure code. Provider response bodies, arbitrary nested errors and recipient addresses are not public diagnostic fields. Historical notification integration/audit copies are projected safely without rewriting evidence. Use NOTIFICATION_DELIVERY_FAILED plus channel/provider/time/status for triage. No migration is required. Preserve history and prefer forward correction; older readers can disclose retained raw metadata.

## Legacy notification acknowledgements

In Notification Center, **Mark read** records the first read timestamp and a `Mark Notification Read` audit entry together. Use the response operation ID to locate the actor, active role, legal entity and before/after read timestamps. Concurrent and repeated acknowledgements return the stored timestamp. If audit persistence fails, the notification stays unread and the operator can retry after recovery. Existing read timestamps remain valid. Rollback requires only the application version. Preserve the audit history and recognize that an older build can record new read timestamps without audit entries.

## Canonical delegation revocation audit

Use the revocation operation ID to find the grant snapshot before and after revocation. Protected commercial grant snapshots contain the source count, actor identifiers, role, window, and revocation timestamp. Exact candidate and policy identifiers and free-text reasons stay in protected grant history. Audit failure rolls back the revocation. Exact replay returns the retained revocation without a second audit entry. Application rollback preserves grants and receipts. Restore the fixed build to resume before snapshots for new revocations.

## Invoice correction decision audit

Apply migration 193 before enabling review snapshots for invoice correction decisions. Use the decision operation ID to locate the full-line reversal or charge-adjustment audit entry. Compare the review, policy, confirmation, stage count and the review status before and after the decision with the retained review and decision. An intermediate approval leaves the review pending. A duplicate request keeps the original decision and audit entry. If the audit write fails, the decision and its notices roll back together. Keep migration 193 during application rollback. The previous application revision can still save its original reference receipt. Existing decisions and audits are retained. Restore the fixed build to resume complete snapshots.

## Approval policy effective dates in audit history

When reviewing a replacement for a work, leave, assignment or submission-deadline policy, compare both audit snapshots with the corresponding saved calendar dates. Use the publication operation ID to locate the authorized actor and scope. Existing audit entries are retained. Application rollback requires no schema change. Older builds can render the previous date as a timestamp in new audit records, so verify historical dates against the retained policy versions.

## Governed inbox acknowledgements

In the governed work inbox, **Mark read** records the first read timestamp with the scoped audit entry. Look up the response operation ID in audit history and compare the recipient, event ID and saved read time with the acknowledgement. Repeated and concurrent requests retain the original timestamp and one audit entry. If the audit write fails, the notice remains unread and the recipient can retry after recovery. An application rollback keeps existing receipts and audit history. Apply a corrected build to restore before and after timestamps for future acknowledgements.

## Legacy approval delegation boundary

Legacy delegation IDs cannot transfer ownership, including under administrative edits. Both retained and submitted participants must belong to the selected entity. Active delegation requires current participant account/assigned-role/membership/approval authority; reads revalidate the delegator's current relationship. On Leave remains supported; scoped revocation is permitted after authority or lifecycle loss. Historical orphan/cross-entity rows remain stored and unavailable. Malformed calendar dates return400, unauthorized ownership403, invalid activation/overlap422; failed audit leaves no mutation. No migration is required. Prefer a forward fix because older code restores the disclosure/takeover path.

## Settings save acknowledgement

A save success refers only to the submitted settings snapshot acknowledged by the service. Newer edits remain unsaved. After a refused or uncertain save, retain input and review/retry; do not assume that a network error proves the server did not commit. Failed initialization offers retry. The alternate utilization action saves configuration and does not claim a server recalculation. Preserve server permissions/audit and prefer forward correction of misleading outcomes; no migration is required.

## Adopted native percentage overlap policy (PR-008R)

In Allocation Control, use existing settings/manage authority to load current overlap policy, then explicitly enter enabled/off, prospective date, nullable exact warning/block percentages and reason. No values are installed on upgrade and fields are not silently inherited. Only simultaneous Active declared percentages count. Warning≤block when both are selected; equality passes. An incompatible blocking adoption is rejected without source/history edits; remediate through ordinary authorized source commands or enter a compatible explicit threshold. Do not grandfather records, disable existing controls or infer an exception. Explicit off is a later immutable version; the independent legacy guard still applies.

Normal create/edit, guarded exact edit, both CSV apply aliases and SQL enforce the policy in the same lifecycle-lock transaction. Manual accepted warnings, import row diagnostics and retained assignment-version assessments identify exact source quantities and governing policy. Versioned preview stages accepted rows sequentially; blocked rows do not contribute later. Legacy import is apply-only. v1 UI applies validated rows and carries rejected errors; retain the preview batch for full blocked-row assessments and the apply batch for actual accepted writes/replay. Uncertain outcomes require read-back, never blind retry. No percentages are converted into hours or financial/approval authority. Earlier versions with no assessment remain not recorded; unconfigured/off decisions and prior work stay immutable.

Run assignment-overlap unit/production transport, real PostgreSQL fresh/057 upgrade/replay/contention/import and real Allocation Control/import/history journeys plus retained gates. Synthetic test sessions/databases are not production OIDC/owner UAT. Rollback hides the new surface while retaining migration058/policies/evidence/guards and requires a compatible binary before resuming policy-aware writes. No destructive down migration, trigger removal, deployment or release acceptance. Optional independent/formal reviews remain outstanding.

Migration 058a serializes source and policy writes per organization and legal entity. A repeatable-read writer with an outdated snapshot receives PostgreSQL serialization failure 40001. Retry the complete transaction against fresh data. Preserve migrations 058 and 058a and their evidence on rollback.

Apply migration 059 before enabling the work category editor. Existing entries retain their original classification. Adopt a catalog explicitly for each participating legal entity. Preserve the catalog versions and retained entry references on rollback. Resume category-aware writes with a compatible application.

Apply migration 060 before exposing actual work evidence exports. Preserve the immutable evidence rows, request identities and artifact checksums on rollback. Use a compatible reader to retrieve existing evidence. A missing capacity or classification source leaves the percentage unavailable.

Apply migration 061 before serving calendar-backed full-day leave. Retain the immutable request evidence and its date allocations on rollback. Use a compatible application for subsequent edits and decisions. If the schedule changes before approval, review the dates and submit an updated request.

## Native percentage forecasts

Run migration 062 before enabling the updated Forecast page. The migration creates an empty forecast evidence table. To recover from an application regression, keep the migration and retained exports and roll forward with a corrected application. Older applications can reject the newer migration ledger.

## Recover a configured leave request

Publish a prospective leave policy with the eligible replacement reviewer and confirm its effective UTC date. In **My Leave**, the affected worker selects **Cancel** on the submitted request. If the status changed, inspect the current request before trying again. The self-service command checks ownership and active-role worker scope.

After an interrupted response, check the refreshed request list for **Cancelled**. Use **Configured leave approvals** to inspect the earlier review and read its cancellation receipt and retained decisions. Submit a fresh request once the replacement policy is effective. Confirm that the new request shows the replacement policy and that used days change only after final approval.

Application rollback can restore the previous leave frontend and API against the existing configured leave migrations. Keep the retained cancellation and decision records with the source requests.

## Withdraw a pending commercial review

Apply migration 223 through the standard database upgrade. From closure preflight, identify the pending budget, release, term or valuation policy review that needs revalidation. Open the source workspace in the original requester's role, select the retained proposal, enter a reason and choose **Withdraw commercial proposal**. The same account and role must still have proposal authority in the legal entity. An approved proposal follows its existing application workflow.

Use **Load older reviews** in the source workspace to find a proposal outside the latest page. After an interrupted response on an older page, use the page's **Reload this page** control and reopen the proposal if needed. Use the full source review list to find a withdrawn proposal that has left the overdue queue. Read the withdrawal receipt and earlier stage history. Rerun closure preflight. When the change is still required, inspect the current source and prepare a fresh proposal under the effective policy before requesting another decision.

Keep migration 223 and the backend that recognizes its receipts during recovery so closure and overdue notices continue to account for the disposition. Verify that the withdrawn review is available in history and that other pending and approved obligations still appear in closure preflight.

## Replace a pending invoice correction review

Apply migration 222 through the regular database upgrade. In **Invoice CSV export**, open the original retained invoice, select its line and load the reversal or adjustment. Choose **Check reversal reviewers** or **Check adjustment reviewers**. Enter a reason and select **Review replacement**. Verify the current review, effective policy and new first reviewer before selecting **Replace pending review**. The account and role that requested the correction must retain submission authority for the entire invoice.

If the response is interrupted, check the reviewers again. The new review shows the prior review reference and replacement reason. Use **Inspect earlier correction review** to retrieve its retained stage decisions. Compare the confirmation and invoice line before issuing a corrective eligibility item from the final approved review.

Keep migration 222 and a backend that selects the current review during a rollback. Earlier applications assume one review per request. Use a frontend rollback only with the compatible history reader and confirm the original export, occupancy and correction balance during the rehearsal.

## Withdraw a pending timesheet approval

Apply migration 221 through the standard database upgrade. In **My Timesheet**, use **Check timesheet approval** on the submitted period. Enter a reason and choose **Withdraw timesheet approval**. Select **Reload timesheet to edit** after the receipt appears. A requester with access to the governed approvals workspace can also inspect the pending review and withdraw it there. The same account, active role and legal entity used for submission must still have access, and all applicable reporting periods must permit content changes.

After an uncertain response, use **Check timesheet approval** again before retrying. Review the cancellation in **Submission and correction history**. Resubmission loads the effective policy and keeps the earlier events and receipt. Record the previous review reference, cancellation receipt and replacement submission reference when supporting a reviewer change.

Keep migration 221, its immutable receipt table and all retained evidence. A frontend rollback can remove the withdrawal control. Keep the backend release that understands withdrawn reviews so the overdue worker can continue processing other stages. Verify the old review refuses further decisions before restoring traffic. Use the standard reporting-period controls for closed periods.

## Staged timesheet approvals

Apply migration 063 before deploying the application. Existing submissions keep their original decision path. To retire a staged policy prospectively, publish an empty worker selection. Finish pending instances against their retained policy and preserve the migration, event records and read acknowledgements during recovery.

## Weekly submission notices

Apply migration 064 before adopting a notice policy. Configure the weekly deadline, worker selection, reminder timing, escalation owner and templates. Evaluate the worker and period explicitly. Check the recorded evaluation before retrying an uncertain result. For recovery, retain the notice ledger and use a forward correction.

## Material assignment approvals

Apply migration 065 before configuring material fields and approvers. Leave the policy unconfigured until the buyer selects the fields, workers and eligible reviewers. Keep pending proposals and the decision ledger on recovery. Publish a prospective policy change to retire routing and reconcile pending proposals against their original source versions.

## Commercial draft reconciliation

After a commercial save returns an uncertain outcome, discarding the local draft leaves creation locked. Reload the workspace. If that read fails, retry the workspace read, inspect the records for the original submission, then decide whether a new draft is necessary.

## Scoped workforce directory

Open Workforce directory with the employee viewing permission. Search and paging return workers in the current role and legal entity. Reload the directory after a roster change before paging or opening another relationship. This read-only feature has no migration or commercial permission grant.

## Commercial rate candidates

### Check proposal ownership

Select **Change owner** for the intended version, then **Inspect change owner**. Search loaded results by name, employee code or role. Use **Load more owners** if available. Confirm the worker code and role before recording a reason. Avoid temporary accounts for continuing responsibilities. Inspect the saved version again to verify eligibility.

Search requires workforce visibility and permission to change this proposal's owner. The server lists only eligible pairs in scope. On an older server, or without workforce viewing access, an authorized editor can still enter a known account ID and role. Do not broaden permissions to populate the list.

After a refusal, select **Reload owner**. For `OWNER_STALE`, review the latest assignment and decide whether a change is still needed. For `OWNER_UNAVAILABLE`, choose a different eligible account or role. If access was denied, check the active role and scope first. Verify that reloading clears the old reason and leaves no selection or new owner event. If the outcome is uncertain, use **Read original owner receipt** before trying another change.

Roll back the client and API to their previous tested versions if necessary. No schema change is required. Preserve recorded events and correct an assignment with a new authorized owner version.

### Check rate versions

Before recording a rate, match the contract number, engagement name or worker code beside the confirmation checkbox to the intended source. Switching sources must remove the previous confirmation. Reload the history and check the version, dates, amount and reason. Stop if the source is missing or differs from the selection. Recording a proposal does not approve or adopt the rate.

Load the authorized contract or worker history and choose **Append after version**. Check the proposed start against the previous inclusive end and the current UTC date. Supply a new end date and review the amount, currency, unit, priority and reason before confirming. An earlier start or reversed interval must prevent confirmation. **Start a separate candidate** creates a different stream and can introduce competing priorities.

If the date changes during editing or another version is recorded, reload the candidate list after a definitive refusal. If the outcome is uncertain, use **Read original candidate receipt** before making another request. Verify with `npm run test:rate-candidate-journey` against a disposable database. Reverting the client leaves stored versions and review history intact.

Apply migration 065a after 065. It creates an empty, append-only candidate table and defines four opt-in permissions. Grant billing and confidential cost access separately. After an uncertain write, read its original receipt before attempting another save. Retain the ledger on recovery. Authoritative rate adoption and invoice workflows still require separate release gates.

### Verify a rate adoption

Open the candidate version, select **Inspect approved reviews**, then expand **Adoption receipt**. Compare its candidate and approval references with the resolved source. The actor and role identify who adopted the source. Use the retained owner event, policy version and final approval transition to trace the preceding approval.

### Diagnose competing adopted rates

For an adopted rate conflict, inspect the two candidate version IDs shown at the shared priority. These are examples if more than two versions tie. Review the effective dates and approval evidence before adopting a corrected higher-priority version through the normal approval process.

### Recover the T&M approved-unbilled register

Select **Load approved-unbilled register** again after a failed read, including a failure on a later page. This starts at the first page. Discard any earlier amounts or partial lists. Only a successful response can establish that there are no visible items. If billing access changed, verify the active account, role, organization and legal entity before reloading. Recheck current access with an administrator if the denial persists.

An access denial on the register also clears the engagement and portfolio reconciliation results. If a report is denied first, the register clears as a precaution. Reload the register separately. You may still have register access if only your reporting permissions changed. After access is restored, select the engagement again and reload the reports. Register reads issue no billing decisions. If a separate write is still awaiting confirmation, use **Read original billing receipt** before taking further action. Never resubmit a billing decision to refresh the register.

### T&M billing review cancellation

In T&M billing eligibility, inspect a pending review marked **Needs attention**. Check the snapshot, current policy and owner access. Restoring a lost owner scope does not revive the old review. A billing manager can cancel with a reason, reload and request a separate review if the source is eligible. Verify the original shows Cancelled, the new review has zero decisions and the register stays unchanged until final approval. To roll back this guidance alone, restore the previous frontend. Retain all review and cancellation history.

After a billing stage changes, reload the engagement, inspect the current review and enter a new reason if cancellation is still intended. API clients send the inspected expectedSequence. Older callers omitting it can cancel at sequence zero or replay their original accepted command. Deploy the API before the web client and roll both back together if needed.

### Recover a commercial candidate review

In the billing-rate or confidential-cost candidate workspace, load approval and owner and select the pending review. When the named reviewer loses authority, inspect the earlier decisions. A candidate manager with current source access can record a cancellation reason. After an interrupted save, choose **Read original approval receipt** with the original account, role and legal entity. Reload and select the cancelled review to see its reason and earlier decisions.

An authorized manager publishes a policy with eligible named reviewers. When it is effective, select that policy and submit a fresh request for the same eligible candidate and owner. The new review starts at stage one so each decision refers to its own policy version.

API clients can opt into the stage availability field on the request list or single review inspection with `includeStageAvailability=true`. Cancellation clients send `expectedSequence` from the inspected review. Older clients can initiate cancellations at sequence zero and replay prior accepted commands. Deploy the API ahead of the web client and roll back both together if required. Existing policies and receipts remain readable after rollback.

### Milestone acceptance cancellation

After a stage-change refusal, reload the milestone review and inspect the completed decisions before cancelling. API clients send the inspected expectedSequence. A new command without it applies only at sequence zero. Use the original cancellation receipt after a lost response. Deploy the API before the web client. Roll both back together if required.

### Check the two T&M billing views

Select a billing engagement. Use **Load billing evidence and reviews** for that engagement’s calculations and review decisions. Use **Load approved-unbilled register** to see available items across accessible engagements in the active organization and legal entity. The engagement selector does not filter this register. Verify both controls with Tab and Enter at phone and desktop widths.

### Inspect a T&M snapshot for billing

Select the retained snapshot and expand **Snapshot evidence**. Check the work date and billable amount, the work approval decision, adopted billing rate and contract version. Select the billing review policy and enter the change owner and request reason for this snapshot. Changing the snapshot clears those inputs. The reviewer can open the same evidence when inspecting the request.

### Prepare a milestone billing request

Select the milestone and check its code, due date, amount and contract version. Choose the review policy, enter the owner and reason, and supply the evidence required by that policy. Selecting a different milestone or reloading requires a fresh draft.

### Retainer contract periods

Apply migration 082d before deploying the retainer editor. Existing contract versions receive an empty period list. In Commercial Drafting, select Retainer, add service periods and inspect the saved version history. Older clients that omit periods on revision inherit the previous list. An explicit empty list clears the new version. For application rollback, retain migration 082d in the manifest and keep the column and constraint. Suspend retainer contract revisions until the serving API can preserve the recorded periods.

To inspect approved retainer hours, open the saved contract version and select **Inspect approved retainer hours**. The active role needs contract view, employee view and utilization-report access. Totals cover visible workers only. A zero can reflect scope, pending approval, a different retained version, or an empty period. This read-only report requires no new migration. Reverting the application change removes the report and preserves all work and contract evidence.

Apply migration 082e before deploying capacity balances. Existing versions have an unspecified policy and keep their approved-hours report. Select a capacity policy when creating a retainer or appending a prospective version. Inspect the saved version with entity-wide worker access to review remaining, carried, expired and excess hours. Scoped users retain their approved-hours breakdown. Reverting the application requires suspending retainer revisions until the policy-aware server is restored. Keep migration 082e and its values intact.

Apply migration 082f before serving retainer overage previews. Existing contract versions retain unspecified pricing. Configure excess-hour pricing when drafting or revising capacity terms. Inspect approved hours and then preview pricing with entity-wide worker access and billing-rate view. A missing source requires a matching adopted contract rate. A priority tie requires rate governance review. The preview creates no billing record. For application rollback retain 082f and suspend retainer revisions until the serving API can preserve the selected terms.

Apply migration 082g before enabling period price rounding. Existing versions retain unspecified rounding and their exact overage preview. When drafting or revising terms, choose excess-hour pricing and a rounding mode and precision. Compare the base fee and overage in the period price preview. A partial period crossing the effective date requires explicit contract terms covering the applicable dates. To roll back the application, retain the migration and suspend retainer revisions until the serving API can preserve monetary terms.

Apply migration 082h before enabling retainer statements. Grant commercial.retainer_statements.prepare explicitly to preparers who already have contract management, contract and billing-rate view, utilization-report access and entity-wide worker visibility. Review period evidence, enter a reason and prepare after the UTC service-period end. If evidence changes, reload before saving. A subsequent version preserves the earlier statement. Work references are displayed in pages of 100; the stored statement retains every contributing entry. To roll back the application, keep the table, permission definition and migration history. No eligibility event or invoice is created by preparation.

Apply migration 082i before granting commercial.retainer_statements.decide in Permission Settings. Reviewers need contract view, utilization reporting, billing-rate view, employee view and entity-wide worker visibility. They can inspect and decide without contract management or preparation rights. Select the latest saved statement, review its evidence and enter a decision reason. Re-prepare rejected or stale statements under an active linked worker. If the reviewer’s employee link changed while a decision was pending, use **Renew statement for review** and record a new reason. Historical preparations with unverifiable employee-link history require fresh preparation. Keep identity receipts, link observations, review receipts and migration history on rollback. Suspend statement writes while running a version that cannot display review decisions.

For migration 082j, grant commercial.retainer_eligibility.issue to authorized billing operators with contract, billing-rate and entity-wide utilization visibility. Open the service period and inspect its billing register. Select the covered engagement, enter the reason and register the approved charge. After a lost response, reload the register before retrying. Withdraw the issuance permission to stop new charges. Retain migration 082j, events, register items and audit receipts during an application rollback.

Migration 082k enables retainer invoice drafts. In Invoice-ready draft batches select the retainer engagement and eligibility dates, assign the owner, then reserve the approved-unbilled item. Inspect supporting evidence to reconcile contract version, statement, review and fee components. Cancel an open draft to release its items. For an application rollback, suspend retainer draft operations and preserve the migration, historical lines and occupancy rows.

Migration 082l enables retainer invoice approval policies. In Invoice batch approvals choose the retainer engagement, configure independent named stages and inspect the draft and total before submission. For a stale reviewer identity, the requester can withdraw and resubmit after checking the current policy. To suspend reviews, withdraw approval authority and retain all policies, instances, decisions, notifications and occupied items during rollback.

For migration 082m configure an internal export notice route and effective policy, select the approved retainer batch in Invoice CSV export and confirm its retained evidence and total. Choose Retainer CSV v1. Recover an uncertain operation with its original request ID. To suspend new exports, withdraw export creation authority. Keep the migration, accepted payloads, checksums, audit records and item reservations through rollback.

For a downstream-billed retainer, open Invoice billing confirmation and inspect the exported batch. Match the checksum, currency and exact total against downstream evidence, then record its reference and the reason. After an interrupted request, read the original receipt before retrying. Revoke confirmation authority to suspend new attestations and retain migration 082n, historical receipts, notices and reservations.

To request a retainer reversal, retrieve the verified invoice CSV and choose the original line. Check the request, enter the reason and inspect the effective reviewers before submission. Checking the request shows the remaining charge in its original currency. An approved full reversal reduces it to zero immediately, including while the credit awaits issuance. A change to a pinned account’s worker link blocks further decisions, including when that account is later relinked to its former worker. Retain affected requests for investigation. During rollback keep migration 082o and its identity evidence. Disable new reversal reviews through the effective approval policy.

For a discount or write-off (WOS-INV-004), enable its named review stages on an effective invoice approval policy. Inspect the exported line, choose the adjustment type, and enter the amount in the displayed currency and a reason. Submit the recorded request to its reviewers. After final approval, finance can issue the signed approved-unbilled credit. Check the original line again to see the remaining amount. An issuance retry returns the original register item. In Invoice CSV export, view issued credits, select the items from the same original batch, enter a reason and reserve them. Submit the correction batch for approval, export the credit CSV and confirm the signed total against the downstream reference. Migration 125 computes the eligibility source for existing invoice lines and rebuilds their event foreign key. Schedule that table rewrite during the buyer maintenance window. Keep migrations 123 through 125, requests, decisions, register items and artifacts when suspending the feature. Disable new review submissions through the effective policy and revoke issuance authority if issuance must stop. Before reverting to an application that assumes one request per line, take its invoice correction endpoints offline.


For an approved retainer reversal, inspect corrective billing eligibility and match the currency and negative amount to the original line. Issue the credit, reserve the whole item in a correction batch, and submit that batch for independent approval. In Invoice CSV export, find the approved credit and verify the original artifact checksum and line ID. For rollback, suspend new credit issuance and export through their permissions and retain migration 082p, existing artifacts, audit receipts and both reservations.

For managed-service contracts, add service units in Commercial drafting. Use a unique uppercase code beginning with a letter, enter the buyer-facing label and select the decimal places for quantities. Inspect the saved version before adopting the terms. Change dimensions through a future effective revision. On application rollback, retain migration 082r, the original contract versions and their audit records.

Grant commercial.service_units.capture together with commercial.contracts.view to authorized service recorders with an active worker identity in the selected entity. The receipt retains the worker and account-link generation observed at capture. Inspect the applicable version in Commercial drafting, select an engagement and enter the service date, configured unit, exact quantity and reference. If acknowledgement is lost, retry the identical values with the same identity and role. To suspend capture revoke the grant. Application rollback can retain migration 082s and its evidence.

Grant commercial.service_units.decide and commercial.contracts.view to independent service reviewers. In the contract version history, select the engagement, open its receipt and record a decision and reason. A recorder or reviewer account relink after capture prevents a new decision by that pair. Revoke the decision grant to suspend review and retain migration 082t during an application rollback.

Enter an optional decimal price beside each managed-service unit in Commercial drafting. Check the contract currency and effective date before adoption. Older clients cannot display priced dimensions. Suspend commercial drafting for affected contracts during an application rollback and retain migration 082u and its data.

### Verify a service valuation schedule

Grant `commercial.service_units.policy` to policy owners and `commercial.service_units.value` to authorized unit valuation operators. Both require `commercial.contracts.view`. Under **Service controls**, inspect the valuation policy for the selected engagement. Confirm the server UTC date, the current profile and any later scheduled revision. Verify half-up precision even when it is zero. For a disputed change, compare the engagement, policy ID, author, effective date, profile and precision with the scoped audit. The reason remains on the policy record.

After a lost or inconsistent reply, use **Check saved schedule**. A failed check can be repeated without writing. A conflict requires a new inspection. If the settings differ, resolve the discrepancy before discarding the local draft. Verify access before reopening a denied schedule. Deploy the client, API and shared validator together. Roll back those files together and retain migrations 082v and 086, schedule history and snapshots. Older clients require manual comparison with the saved revision.

### Verify a managed-service valuation receipt

Use contract visibility and the separate `commercial.service_units.value` or `commercial.service_periods.value` grant. Confirm the accepted unit or approved period, the engagement and legal entity, contract version and currency. Check the service-date price or period-end charge, policy revision and precision. Verify current linked identities and the open financial period before recording.

Use **Check retained value** after an interrupted response. This runs a read only. Compare the retained valuation ID with the scoped audit event and its actor and role. Investigate any mismatch before another write. A later policy does not replace a historical receipt. Revoke the affected valuation grant to suspend inspection and recording. Billing grants remain separate.

Deploy or roll back both valuation endpoints, service client and valuation panels together. Keep migrations 082v and 086, historic policies, immutable approvals, values and audit records. Older clients need manual receipt reconciliation.

Configure accepted-unit billing and charge precision on a priced service dimension, then adopt that contract version for the billable engagement. Grant commercial.service_units.issue together with commercial.contracts.view to billing operators. From the accepted receipt inspect billing eligibility, enter the decision reason and register the charge. After an uncertain save inspect the same receipt again. Revoke the issuer grant to suspend registration. Retain migration 082w, eligibility rows and register items on rollback. Suspend drafting affected contract versions in older clients that cannot display their billing terms.

For managed-service drafts, grant the preparer and owner commercial.service_units.issue as well as their invoice permissions. Select the billable engagement, eligibility-date range and owner, inspect available service charges, then reserve a whole approved item. After an uncertain save inspect the draft. Use authorized cancellation to release reservations. During application rollback preserve migration 082x, draft history and occupancy rows.

For managed-service batch approval, give the policy manager and each participant commercial.service_units.issue alongside the appropriate invoice permissions. Select independent named reviewers. Inspect the retained source and total before submitting or deciding. Withdraw and resubmit when the reviewed identity or source changes. Revoke approval permissions to suspend decisions. Preserve migration 082y and historical decisions during rollback.

## Suspend managed-service invoice delivery

To suspend new exports or confirmations, revoke the applicable invoice export or confirmation grants from affected roles. These grants cover multiple invoice sources. Preserve the migration, signed CSV bytes, register lineage and confirmation receipts for retrieval and reconciliation. A downstream reference records a manual attestation by the confirmer.

To suspend new credits, revoke `commercial.reversal_eligibility.create` from issuing roles. To suspend new reversal reviews, revise the applicable engagement policy. Preserve all issued credits, original exports and downstream confirmations for reconciliation. Existing reviews retain their pinned policy.

## Managed-service fixed-period terms

Existing versions start with an empty fixed-charge schedule when migration 084 is installed. Correct terms prospectively through a contract revision. Preserve the column and earlier versions during application rollback. Before reverting to an application version that cannot carry these terms forward, suspend contract revisions for affected contracts.

## Suspend fixed-period decisions

Revoke `commercial.service_periods.decide` to suspend new decisions. Retain migration 085, decisions and audit records. Commercial viewers can still inspect receipts. A rejected charge remains recorded against its immutable version and period.

## Suspend approved-period valuation

Revoke `commercial.service_periods.value` to suspend recording and access through the valuation endpoint. Schedule the disabled profile to stop valuing periods with an end date on or after its effective date. Preserve migration 086, policy versions and past snapshots during rollback.

## Suspend fixed-period charge issuance

Revoke `commercial.service_periods.issue` to suspend period-charge registration. The permission also governs access to protected receipts. Preserve the migration, eligibility events, register items and audit records on rollback. Reconcile the receipt against its contract version and approved period before downstream billing.

## Recover a fixed-period invoice draft

Inspect its reservation and use authorized cancellation to release the register item for rebatching. If rolling back the application, reconcile occupied period items before removing access to cancellation. Preserve migration 088, draft lines, cancellation and audit receipts.

## Inspect overdue invoice reviews

In Commercial Drafting, choose the engagement in **Invoice batch approvals**. On a prospective policy version, set **Invoice review stage duration in minutes** to a positive whole number, or leave it empty to omit the deadline. Use **Show overdue invoice reviews** to list current stages past the server-observed due time. Inspect a review to see its stage number, UTC deadline and observation time. Existing reviews use the policy version pinned at submission. Migration 144 lets an administrator add a reminder lead, a scoped escalation account and an optional overdue title and body. The configured due time is a reporting clock. The reminder repeats the original in-app action before the deadline. Overdue messages use the policy locale when a title and body are supplied and English otherwise. Use `{{sourceRef}}` and `{{stageNumber}}` in the custom text.

Run the [invoice review checks](#verify-invoice-review-actions). Hold a filter refresh open and verify that the prior review and withdrawal or decision controls disappear. Fail the read and verify that the screen offers a retry without reporting an empty queue. Supply an invalid continuation on a subsequent page and verify that retry starts at the first page with the same filter. A denied read must clear approval inputs and evidence. Confirm that only reads occur during recovery. If necessary, restore the previous invoice approval client and workspace together. No database rollback is required.

Inspect **Invoice stage delivery history** when an alert is missing. If it reports **Recipient unavailable**, check the named reviewer's authority and the escalation account's access to the source and every applicable worker in the batch. Correct the role or scope through the normal administration path. The worker keeps the failed attempt and retries after an increasing delay, up to 64 minutes. The event's recipients can acknowledge only their own receipt. An unread escalation is separate from the review decision.

When rolling back, retain migrations 143 and 144, policy versions, transitions, attempts, receipts and audit evidence. Use a compatible binary for engagements with timed policies. A prospective untimed policy omits deadlines and notifications for new reviews.

## Recover a fixed-period invoice review

Inspect the latest batch state and review receipt before retrying a decision. If an identity or source permission changes, inspect the policy and use the authorized withdrawal or cancellation workflow. A rollback requires a compatible application that preserves migration 089, approval history, occupancy and audit evidence.

## Recover a fixed-period export

After an interrupted export, inspect the batch and retrieve its accepted CSV by artifact ID. Verify its SHA-256 and exact native total before recording the downstream reference. An authorized finance user can recover accepted evidence after a source author changes identity. A rollback requires a compatible reader for migration 090, retained bytes, receipt, audit and item occupancy.

## Recover a fixed-period credit

Locate the original line, artifact checksum and reversal review before retrying issuance. Retrieve an existing credit or correction batch by its recorded identifiers. A compatible rollback must preserve migration 091, identity generations, the original and correction occupancies, and both sets of export and confirmation receipts.

## Recover service-unit effort evidence

Inspect the recorded service reference before retrying. Reuse its date, unit, quantity and original effort. Receipts created before migration 092 have no recorded effort. On rollback preserve the column, the scoped audit record and the recorder identity. Existing quantities and financial receipts keep their historical values.

## Recover managed-service effort cost

Use **Inspect effort cost** on the accepted receipt. Verify the adoption ID, effective dates, currency, hours and original cost before retrying a write. Finance needs current worker scope, cost-rate visibility and effort-cost viewing permission. Recording requires the additional recording grant. The audit log references the protected snapshot without disclosing its monetary values. Retain migration 093, the snapshot, its rate adoption and its audit entry on rollback.

For a discrepancy in **Compare approved effort**, verify the service review, worker, service date and work reference against the approved timesheet and its pinned contract version. Check other service receipts for the same reference. Restrict the report using worker scope and service review and utilization grants. Reverting the application change removes the report. No data migration is required.

## Inspect and recover a managed-service period

Grant authorized finance readers commercial contract visibility, employee visibility, utilization reporting, worker cost-candidate visibility, service effort cost visibility and managed-service margin visibility. The report requires entity-wide worker access. Retention adds the managed-service margin recording permission. Inspect the month after new approvals, retained costs or issued credits. Compare the coverage counts and retain a new version when evidence changes. Recover a lost acknowledgement by inspecting the same month. Use **Previous retained version** to inspect earlier totals. Audit receipts record the version and engagement. Financial values stay in the protected snapshot.

Migration 094 adds permissions, the calculation function and an append-only period table. Application rollback can hide the view and disable the new grants. Preserve the migration and historical versions.

## Verify fixed-fee installment approval identities

Use **Inspect installment register** to check the original item’s identity status. For an unavailable item, inspect the contract-version author, reviewer, current worker scope and recorded account-link generations. Link changes invalidate the previous proof even after restoring the same worker. Preserve the register event, identity receipt, invoice line and audit history. Route unresolved historical approvals to finance for documented disposition. Editing account links or retrying an issuance does not create replacement approval evidence.

Migration 095 preserves the original charges and records verifiable historical identity continuity. If an application rollback is necessary, retain the database guards and receipt table and suspend fixed-fee issuance and new reservations until the compatible application is restored.

## Recover a fixed-fee batch review

Inspect the named reviewer, engagement, reserved installments, expected total and current review state under **Invoice batch approvals**. If a review is stale, check each original installment’s identity status and the current worker links and grants for all participants. Inspect the existing decision after a lost acknowledgement before retrying. Rejection leaves the lines reserved for revision. During application rollback, suspend new fixed-fee review requests and decisions and preserve migration 096, the policy, review history and occupancy records.

## Recover a fixed-fee export or confirmation

Inspect the approved batch, verify its installment dates and amounts, and confirm the export notice policy for the engagement. Download the retained artifact after a lost acknowledgement. For downstream billing confirmation, use the reference from the billing system and check the retained file’s checksum, version, currency and total. An unavailable historical file requires verification of current fixed-fee and artifact-read permissions. Preserve financial history and reservations during recovery.

Migration 097 adds fixed-fee export and confirmation support. On application rollback, suspend new fixed-fee exports and confirmations until a compatible version is restored. Preserve the migration, artifact bytes, checksums and confirmation receipts.

### Fixed-fee installment credits

Apply migration 098 after 097. Reconcile the credit against the original installment line, file checksum, currency, amount and any downstream confirmation. Verify that the original reservation remains occupied and the negative line is reserved once. If a mismatch occurs, suspend correction writes and retain both artifacts, approval history and migration 098 for investigation and forward repair.

For a fixed-fee reconciliation variance, select the engagement and currency and compare the installment and credit counts by billing state. An issued credit stays available until reserved. Export and downstream confirmation move it into the corresponding totals. Reconcile each charge and credit to its own artifact and confirmation. The report is read-only and requires no data conversion on rollback.

For an unresolved fixed-fee effort entry, inspect the approved timesheet, latest submission and decision, and work-date project and contract references. Verify the viewer’s worker scope when comparing totals. The report reads existing records and requires no database migration or rollback conversion.

After migration 099, assign the opt-in fixed-fee cost view and record permissions to scoped cost operators who already have worker, utilization, contract and cost-candidate visibility. Inspect missing or tied work-date rates before retention. A financial lock prevents new costs in its period. For rollback, withdraw recording access, retain migration 099 and preserve immutable costs and audit evidence. Historical reads do not recalculate a saved rate.

When a fixed-fee engagement shows allocation risk, check the through date, engagement amendment and cost coverage. The report uses all currently retained costs for work through the selected date. A later cost capture can update a historical query. Resolve missing work costs before relying on a positive balance. The read-only report requires no migration or rollback conversion.

Before confirming a fixed-fee labor-cost budget, verify the engagement currency, effective date, approval reference, and before/after amounts in the amendment preview. A pending amendment takes effect on its UTC date. The optional field uses existing append-only amendment records. For application rollback, suspend new fixed-fee engagement amendments until the restored writer preserves this field and retain the approved history.

Check the budget approval reference, effective amendment and selected through date when reconciling fixed-fee effort variance. Investigate unresolved work in the approved effort report. For application rollback, suspend affected engagement amendments until the writer preserves both hours and labor-cost budgets.

Apply migration 100 and assign the opt-in fixed-fee forecast recording permission to authorized finance operators with engagement-wide worker and cost visibility. Investigate missing approval or cost evidence when a completion estimate is unavailable. Inspect again if the actuals or latest version changed. On rollback, withdraw recording access and retain the forecast table, versions and audit records.

### Fixed-fee forecast source evidence

Apply migration 226 with the updated forecast writer. New forecast versions retain their observed work and cost references. Their existing save audit contains a fingerprint of those references. If a save returns a source or version conflict, inspect the forecast again and reconcile the approval and cost evidence before retrying.

In correction evidence, trace an exact fixed-fee forecast reference to its retained version. For an overlapping aggregate, check its engagement and through date and reconcile contributing work. Historical forecast reports remain available with their original evidence. During an application rollback, withdraw forecast recording access until the migration-compatible writer is restored and preserve the forecast and audit rows.

To suspend fixed-fee revenue outlook recording, withdraw the forecast recording grant. Retain the updated forecast reader when reverting the writing path so operators can inspect versions containing the optional revenue amount. Preserve the immutable forecast reports and their audit records.

The optional labor_margin view of the fixed-fee forecast API derives its values from the requested immutable version under the existing financial permissions and worker-scope checks. To roll back, deploy the previous forecast UI and API together. Forecast records require no conversion.

The budget_comparison forecast view adds signed hours and labor-cost variances to the scoped financial report. Reverting the UI and API together preserves all recorded versions. No data migration is required.

To suspend daily valuation recording, withdraw commercial.fixed_fee_elapsed.record. To end the active elapsed-time profile, approve a fixed-fee engagement amendment selecting Disabled and an effective date. Preserve migration 101, commercial amendment history, daily values and matching audit records. Replacing the UI and API with older builds disables policy controls. Restore the policy-aware amendment handler before accepting edits to engagements with active elapsed-time policies.

A missing elapsed-time day requires review of the applicable service date. For a stale day, inspect the latest approval and retained version before retaining a replacement where permitted. A held or disabled day with historical value stays flagged for review. Reverting the period API and UI requires no data conversion.

When the forecast revenue comparison is unavailable, check the applicable, missing and stale day counts. Inspect affected dates in the period reconciliation view. For a missing forecast amount, inspect the selected forecast version. Roll back the comparison UI and API together. The operation reads the existing valuation and forecast ledgers.

Migration 102 registers commercial.fixed_fee_margin.view without assigning it to any role. Review finance access before granting it. Withdrawing the grant suspends calculated margin reporting across all fixed-fee forecast views. Preserve migration 102 and the margin permission check when reverting the comparison UI or API.

To suspend effort valuation recording, withdraw commercial.fixed_fee_progress.record. End the policy with an approved engagement amendment selecting Disabled or another authorized profile. Preserve migration 103, retained sources, snapshots and audit references. Keep the policy-aware amendment handler when rolling back the reporting UI.

For an unavailable effort-based forecast, inspect the progress evidence for the same work-through date. Resolve outstanding work approvals or retain a replacement after reviewing a source change. Historical cumulative values remain available. Reverting the policy-aware forecast API and UI together requires no data conversion.

### Inspect a fixed-fee valuation switch

Inspect the completion forecast on the final effort day after retaining the verified closing progress snapshot. Check the carry-forward and the residual against the approved engagement allocation. Grant commercial.fixed_fee_transition.approve to the designated finance reviewer. Enter the approval reason and choose Approve residual schedule. Review again if the closing snapshot changes. Historical daily elapsed versions remain available for inspection. To suspend new approvals, revoke the grant. Preserve migration 104 and its records during rollback to keep full-allocation daily postings disabled after a switch.

### Resolve a fixed-fee valuation period conflict

Check the affected entity’s weekly, monthly and fiscal reporting periods. Supply missing weekly coverage through the review date or use the authorized financial reopening workflow with a reason. Reinspect the value before retrying. Keep migration 105 in place when rolling back application changes so period protections remain effective.

### Retrieve or correct a signed management statement

Grant commercial.fixed_fee_statement.sign to designated finance signers. Inspect the reporting period ending on the selected date and resolve any unavailable boundary evidence before signing. When the closing value has decreased, explain the reduction separately from the sign-off reason. Use Previous signed statement to retrieve earlier versions. Correct a signed result through the audited reporting-period reopening, reinspection and a new lock and signature. Withdraw the signing grant to suspend new statements and retain migration 106 and the statement ledger during application rollback.

### Review fixed-fee expense budgets

Use the scoped engagement amendment to enter the expense budget and review its approval reference and effective date. To revise a budget, adopt later terms and retain the preceding amendment. The allocation report uses the approved terms effective on the selected work date.

### Review unallocated project expense budget

Inspect the engagement expense budget, then the count of projects with an allocation and the remaining amount. Use a project amendment to assign an amount. Before reducing an engagement budget, verify the remaining project allocations and any scheduled changes.

### Verify in-app commercial alerts

Use the scoped delivery check for the engagement, retainer version or purchase order. If the history fails to load, check the selected source, active role and legal entity, then repeat the read. If the failure persists, compare the dispatch outcome with the newest attempt in the authorized records. Check queue health with `npm run --silent ops:commercial-risk-health`. Investigate evaluation errors separately from delivery retries. Do not resend or alter the retained history to resolve a display error.

Fixed-fee dispatches can predate migration 109. The total may exceed the number of retained attempts even within the latest five. Preserve those totals. Verify provider outcomes separately. To roll back, restore the previous frontend bundle and verify any conflicting outcomes against the retained source records. No migration or worker restart is needed.

### Review a fixed-fee budget warning

Inspect the engagement’s effective amendment and work-through date. Investigate retained labor costs and verified hours separately. Reconcile incomplete work evidence before treating a below-threshold comparison as complete. To retire a setting, clear the warning field, then preview and approve a later amendment.

### Reviewing released purchase orders

In Commercial drafting, check released orders through the selected expiry date. For assignment gaps, switch to the alert assignments view and check again. The UTC date and loaded count describe the pages already received. Continue while more results are available. Recheck from the start after balance or assignment changes because each page reads current records.

An interrupted, inconsistent or cross-date review clears the results. Check the expiry date and start again. After an access denial verify the active role, selected entity and contract management and purchase-order release permissions, then reload the workspace. These checks create no releases, commitments or notifications. To roll back, restore the previous frontend bundle and reload the workspace after any failed continuation to clear earlier balances. No data conversion is required.

### Purchase-order risk notifications

Apply migrations 110–112 in order. Give an authorized commercial reviewer the purchase-order release and contract management permissions for engagement assignments. Give the policy administrator `commercial.po_risk.configure` and access to the commercial workspace. In the released order, review the assigned engagements, then configure the effective notice policy with two named recipients, their held roles and the buyer's template.

The API worker polls every 30 seconds, collects up to 100 verified risk events and processes up to ten due deliveries per pass. An expiry becomes due on the UTC day after the inclusive end date. After a failed delivery, inspect **Check order alert deliveries**, correct the assignments, policy or inbox grants, and verify the next attempt. Delivery retries use bounded exponential backoff. The finance register includes released orders missing engagement assignments even if they have no commitments.

For application rollback, stop the new worker by reverting the application release and retain the additive schema, recorded sources, delivery attempts, receipts and read acknowledgements. Reinstating the worker resumes pending deliveries. Commitments created before migration 110 can be inspected in the current balance register. Migration 112 records any uncovered opening warning or exhaustion condition and labels it as an upgrade observation. Its date identifies when the balance was observed.

### Retainer capacity alerts

In **Commercial drafting → Contracts / SOWs**, check governed versions to review expired hours, overuse and incomplete terms. Select **Show missing retainer assignments or owners** to inspect the alert routing of saved versions. A page without findings only covers the displayed check and page. Continue while more versions are available. Returning to a previous page reads it again. Confirm assignments by repeating the check after corrections.

Restart after a UTC date change or an interrupted review. For an access denial, verify contract viewing, worker viewing, utilization reporting and entity-wide worker access before reloading the workspace. To roll back this review interface, restore the preceding frontend and confirm the selected check before interpreting an empty page. The review creates no notices or financial changes.

Apply migration 113 and grant commercial.retainer_risk.configure to authorized commercial administrators. In contract version history, assign the intended engagements, then set the effective notice policy. Finance can find unconfigured versions and unavailable engagement owners using the routing filter. Review the named roles, template and inbox permissions before treating delivery as operational.

The API worker polls every 30 seconds and schedules each governed retainer version for reassessment after five minutes. An observation records the exact capacity inputs and hours at detection. A later observation can resolve an episode. Unverified coverage does not establish recovery. Pending notices retain their observed event and retry with bounded backoff. External delivery and point-in-time reconstruction between scans are outside this gate. For an application rollback, retain migration 113 and its evidence. Restoring the worker resumes pending deliveries.

## Configure managed-service margin notices

Assign the managed-service margin notice configuration permission to the authorized commercial operator. Under **Service controls** on the managed-service engagement, choose **Review monthly margin alert recipients**, select the effective date, named commercial manager and finance owner with their held roles, and save the buyer template and change reason. The engagement owner comes from the engagement record. Check membership, scope and governed inbox access for each named role if configuration is refused or a delivery is waiting for recipients. Restore the intended access or select an authorized replacement in a new policy revision. The worker retries pending deliveries. For earlier deliveries, inspect the retained recipients and restore authorized read access as appropriate. Keep migration 130 on application rollback. Reverting the application leaves saved policy revisions and the historical month-end assessment available to a compatible version.

After UTC month-end, the worker evaluates the last version retained during the month and subsequent revisions against the closing threshold. An uninterrupted breach produces one event. A verified recovery followed by a new breach produces another. Use **Check warning deliveries** to inspect the 20 most recent engagement alerts. Pending alerts show the next scheduled retry. **Recent delivery attempts** shows the total attempt count and expands to show the latest five outcomes when available. If there is no alert, check that the UTC month has closed, a retained margin percentage is available and the threshold effective on the final service-month day is enabled. A percentage equal to the threshold does not trigger delivery. Restore the missing policy or recipient access to resume pending delivery. A failed attempt leaves all recipients without a partial receipt. Earlier binaries can ignore the additive event and receipt tables. Retain their data on rollback so delivery can resume without duplicating receipts.

For an approved fixed-fee installment, inspect the line in the invoice CSV workspace and enter its released purchase-order number and allocation reason. Check the displayed committed and available values. To suspend new allocations, revoke purchase-order release access for the affected preparers. Retain existing commitments, balance evidence and migration history during application rollback.

## Buyer branding (WOS-ORG-005)

Run `npm run test:document-metadata` after `npm run build` and before the production identity rehearsal. The test runs the real builder in an isolated directory under `build/` using the checkout dependencies. It checks the default and synthetic brand and confirms that a rejected asset preserves the last valid test output. It must leave the checkout’s `public/` and `dist/` intact. When the frontend gains a new source directory or build helper, include it in the test’s input list. If reverting to a revision with the older test, run tests before the final build and rebuild before starting production.

Run `node scripts/scan-bootstrap.mjs --self-test` and `npm run build` before packaging a buyer release. The build reports how many frontend files it checked. On a branding failure, use the reported rule and relative filename to locate the source, public asset or deployment branding value. Correct the input and rebuild. A rejected branding check preserves the previous local `dist`. For deployment rollback, redeploy the last verified image by digest with its matching configuration. This build check requires no database migration.

Open **Governance Settings → Customize Branding** with settings-management authority. Supply image paths served by the buyer's frontend, review the preview, select the effective date and save the organization profile. Both accent colors need at least 4.5:1 contrast against white. Empty asset and color fields use deployment defaults. The report label prefixes report export filenames and the email label prefixes Graph notification subjects.

To publish the effective product name, login logo, favicon and accents before authentication, set `PUBLIC_BRANDING_ORGANIZATION_ID` to the deployment's buyer organization. An unset selector leaves the deployment login brand in use. A profile without a favicon uses the deployment logo configured by `VITE_PRODUCT_LOGO_URL`. The login endpoint takes no organization selector from the browser. For rollback, restore the prior values through the profile editor and retain the profile versions and audit records.

### Inspect dependencies before correcting approved work

### Inspect approved-work correction evidence

In **Governed submitted-work approvals**, load the current approved submission and select **Inspect correction evidence**. Use the Admin role in the selected legal entity with settings, employee, timesheet, approval and commercial contract permissions. Inspect the reporting period result, the exact retained reference categories and any overlapping aggregates. A financial period reopened to Approval Closed still closes the timesheet correction window.

An exact reference means a retained commercial record links to that submission, directly or through retained source records. Open the relevant valuation, statement or billing workspace under the appropriate Finance permissions to reconcile the source. Invoice draft line history remains visible in the inspection after cancellation releases the current reservation. An export or confirmation names the stage reached by a linked invoice batch. For a listed aggregate, reconcile the contributing work before considering source changes. The inspection reports current evidence and the adopted policy where the actor can reopen. Historical or mismatched submissions require a fresh inspection of the current source. Application rollback restores the prior inspection screen and API.

### Reassign a pending timesheet reviewer

Apply migration 228 with the approvals API and client. In **Governed submitted-work approvals**, load the pending instance and select **Inspect pending stage reviewer**. If the named reviewer has lost authority, a scoped Admin with permission-management authority selects an eligible replacement in the same role and records a reason. The replacement receives a required in-app notice, reads the current stage, and decides against the inspected assignment. Review **Work stage reassignment history** for the prior reviewer and operation ID. An interrupted response can be reconciled by loading the current approval and reading its retained reassignment. Keep the assigned reviewer checks and migration in place when preparing an application rollback for instances with recorded reassignment.

### Reopen an approved timesheet

Apply migration 227 with the approval API and client. An administrator with permission-management authority can record the legal entity policy in **Approved timesheet reopen policy**. Grant `timesheets.reopen_approved` explicitly to authorized Admin accounts. An independent administrator opens the current approved instance, selects **Inspect correction evidence**, supplies a reason and selects **Reopen approved timesheet**. The eligible source becomes an editable Draft, with its original decisions and separate reopen receipt in Approvals. The first policy covers verified internal work and governed T&M work with exact terms and resolved downstream evidence.

If the response is interrupted, select **Read timesheet reopen receipt** on the original approval. If the receipt is absent, retry the same request after checking the current policy and periods. For application rollback, disable the legal entity policy before restoring the previous API and client. Preserve the policy versions, approvals and receipts.

### Governed work approval deadlines

For governed timesheets, set the optional time allowed per stage in the approval policy editor. Each pending stage gets its own UTC deadline. Leaving the field blank keeps the stage untimed. Migration 119 accepts the optional field on work policies. Preserve the migration and retained policies during rollback. An older application cannot read a policy containing this field, so verify reader compatibility before reverting after adoption.

For material assignment, assignment creation and leave reminders, open **My governed work notifications** under the assigned account and legal entity. Acknowledging the reminder records the read on that receipt. Inspect the original action separately. For an isolated rollout check with Chromium available, run `npm run test:assignment-leave-deadlines -- --browser` against disposable PostgreSQL.

The same check follows an eligible delegate through both assignment deadlines. Match each reminder to the original action and compare the overdue event shown to the named approver and the delegate. When the delegate is also the escalation account, confirm one overdue receipt retains both reasons and one required Email attempt preserves the event identity. The test uses the mock adapter. Record live provider evidence in the buyer pilot.

### Scoped bulk timesheet approval

Timesheet bulk approval uses the same scoped decision API as individual review. Admins, Country Directors, Project Managers and Team Leads with approval permission can preview submitted rows. If a reporting relationship changes before confirmation, inspect the per-item outcomes. A denied row that has left the reviewer’s scope appears without its worker name. Reload current records before retrying an unacknowledged decision.

## Purchase order release reviews

In the purchase order list, inspect an unreleased order and load its release reviews. A scoped operator with `commercial.purchase_order_reviews.configure` can select the effective date, active change owner and independent reviewers. The order creator needs commercial management and notification access. Reviewers need purchase-order release, approval and notification access. The final release uses the existing independent release permission and commercial management check.

When a policy is active, the creator saves and submits the exact order proposal. Verify its retained contract version, amount, currency and dates before deciding. If the contract or owner changes, inspect the source and start a current proposal. Rejected proposals remain in review history. A correctable notification failure rolls back the decision so the reviewer can retry after the cause is cleared.

For rollback, retain migration 152 and the linked reviews. If a preceding release path is required, use a compatible application to disable the affected policies before switching versions. Verify readiness and the legacy release path against a populated upgrade while retaining the release and review receipts.

## CI for progress updates

On a full run, application contracts, calendar leave and delegation, general browser journeys, commercial journeys, invoice approval and delivery, and deployment verification can start in parallel. Each job uses its own checkout, locked Node dependencies and PostgreSQL service. The deployment job builds and tests the container, migrations and recovery, then uploads `ci-container-handoff-<commit>-<attempt>` for transfer within the workflow. Runner availability determines actual start times.

The final validation job waits for all six verification jobs and the full-history secret scan. It downloads the exact handoff by its artifact ID, verifies the tested revision and all eight payload checksums, then uploads `tested-image-<commit>-<attempt>`. Use this artifact from a successful workflow for release evidence. A failed, cancelled or skipped prerequisite on a full run prevents that publication. A partial rerun can reuse the successful deployment job's handoff. Rerun the deployment job if the handoff has expired. Documentation-only runs require the scope check and full-history secret scan, with all six verification jobs skipped.

Revert the leave and invoice scheduling change and its verification checks together to return those commands to the database and commercial jobs. The image format, checkout revision and migration procedure are shared across both schedules.

PRs targeting main that only modify existing text in the changelog, implementation status, or enterprise delivery roadmap run a whitespace check and the full-history secret scan. Other PR changes, main pushes and manual runs select the application and deployment suite. The secret job checks for a complete clone and runs the checksum-pinned Gitleaks release against all fetched refs, including merge changes. Earlier green PR scans from the Gitleaks action covered the PR commit range. Use a manual run to obtain full evidence for a release revision. Revert the workflow change to restore full application validation on every eligible progress PR.

The full suite installs the lockfile-selected Chromium build and attempts a headless launch on the pinned Ubuntu runner. A failed launch triggers Playwright's OS dependency installer before the role journeys run. The 14 browser scripts that share the compiled fixture server run two at a time. A script failure fails the step.

In T&M and milestone billing reconciliation, a released, reserved, exported or confirmed credit contributes its signed amount at the applicable boundary. The portfolio date filter uses the eligibility date of each charge or credit. A selected period may contain a credit for an earlier charge. A zero net total can include multiple records. Use the count and item-level lineage to inspect them.

For timed timesheet approvals, set **Remind approver before deadline** to a positive whole number of minutes shorter than the stage duration. A blank value disables reminders for that policy version. The worker delivers the existing localized action request once during the reminder window to the original in-app approver if their permission and worker scope still apply. It skips completed or overdue stages. Inspect the reminder in the approver inbox. The reminder and original request have independent read receipts. Inspect the scoped approval instance for delivery and read times by stage. On rollback, retain migration 126 and finish instances pinned to reminder-enabled policies before serving an older application that cannot read that definition. Removing the value on a new policy version affects future instances.

### Assignment creation approval

Enable creation approval in the scoped assignment policy and select the workers and named stages. Request an assignment in Allocation Control. A pending request reserves no capacity. Final approval rechecks current authority and overlap limits before writing the assignment and its first version together. To return to direct creation, adopt a new effective policy with creation approval disabled. Preserve decision history and keep migration 127 installed.

### Configured leave approval

In Approvals, adopt an effective leave policy for the selected workers and name the stage reviewers. Reviewers open the current request revision. Only the final approval changes the leave balance and availability. An edit restarts review on a new revision. For rollback, retain migration 128 and the application version capable of resolving pending stages. Disable prospective routing using a new policy with an empty worker selection.

When a submitted paid-leave amendment reports insufficient balance, check the employee’s opening, accrued and adjusted days for the requested type and year. Deduct approved leave and other submitted requests in that balance. A move into another year or type needs enough entitlement there. If an entitlement reduction left an existing reservation underfunded, the employee can shorten the request to the funded amount, or the leave administrator can verify and correct the entitlement through the normal adjustment process.

This balance check has no migration. Before rolling the application back to a version with the earlier amendment behavior, suspend leave submissions and edits using the organization’s leave release control. Retain reservations and audit history. Verify an unfunded cross-year edit is refused on the replacement version before re-enabling writes.

### Reconcile leave dates across application instances

Use the request’s start and end dates to reconcile an approval or cancellation. The decision timestamp identifies when the action took place. Older decision receipts and audit entries can contain a timestamp for a date field, which can display the preceding day. Compare those entries with the locked request’s dates recorded in the same event, or its retained calendar revision. Preserve the original audit entries.

During rollout, a previously issued legacy quote that includes a holiday can ask the worker to recalculate. Refresh the quote through **Calculate leave dates**, review it, then submit. A move of a holiday can require a fresh quote even when the number of leave days is unchanged.

This change has no migration. Before reverting, route legacy leave quotes and submissions to a consistent application version and keep direct approval, rejection and cancellation on writers that return business dates. If those writers are unavailable, pause the affected actions until a compatible version is restored. Retain all leave, balance and audit records.

### Check a leave balance adjustment

From the employee’s organization and legal entity, compare the saved `LeaveBalance` audit event with the adjustment response. Both report the entitlement, approved usage, pending reservations and resulting availability for the employee, leave type and year. A later leave decision can change the current balance. When reconciling an older audit entry, use the requests and decisions in effect at the time of that save. In older releases the receipt could omit existing absences when it showed a newly created balance.

This change has no migration. Before reverting to an older build, pause administrator balance saves across application instances and retain balances, leave requests and audit history. Resume those saves on a compatible build after checking that the response and audit entry match the recalculated balance.

### Trace shared leave configuration changes

Use a deployment audit reviewer and filter Leave events by the definition ID and entity type (`LeaveType`, `LeavePolicy` or `HolidayCalendar`). Each save records the acting administrator, active role, operation ID and the previous and saved definitions. These definitions are shared across the deployment, so their organization and legal-entity fields are empty. For a policy, compare its allowance and linked type IDs. For a calendar, compare the holiday IDs, names, dates and types under `holidays`. Earlier calendar events can lack the details of replaced holidays. Preserve those events as recorded.

This change has no migration. During a rolling upgrade, route all three configuration writes to upgraded instances or pause the writes across replicas. Before reverting to an older application, pause these three administrator saves and retain the definition, holiday and audit rows. Resume writes when all writers can retain the committed predecessor and the stored holiday details.

### Optional module release history

For an engineering rehearsal, use the hosted deployment job's packaged identity and module release check. Its `production-module-release-browser` result lists the two accepted revisions for each module. In an isolated local test environment with Chromium, a production frontend build and a disposable PostgreSQL database, run `npm run test:production-identity -- --rehearse-module-releases` to exercise the same journey.

During buyer acceptance, record the tested image digest, selected organization and environment, module, initial state and decision revision. After activation, open the module's workspace with an authorized user. To restore the prior state, enter the rollback evidence and save a new decision from the latest revision. Check the workspace and its API again and retain both decisions and their audits. The designated buyer reviewer records the outcome against that deployment.

In Governance Settings, open **Manage module releases**. Select Teams, Entra administration, Planning workspace, Notification center or Leave, check the organization, environment and latest decision, enter the evidence, and enable or disable the module. The server records the acting administrator and activation time. Migration 129 assigns the protected `releases.manage` permission to Admin. Set `WORKOS_RELEASE_ENVIRONMENT` to a stable lowercase name when staging and production share the same `APP_MODE`.

Disabling Teams closes mapping and action APIs and optional Teams delivery. Required in-app notices retain their routing. Disabling Entra administration closes the identity-mapping workspace and its identity-link and group-role mapping APIs. Employee edits and imports that change an Entra binding also require activation. Existing bindings, sign-in, role resolution and shared integration health remain available. Disabling Planning workspace closes the dedicated planning report and its workspace. Allocation Control remains available at `/allocations` for resource demand and assignment work. The operational dashboard continues to report scoped workforce metrics. Disabling Notification center closes delivery diagnostics, test delivery, preference and template administration. Preference-driven channels and templates stop applying. Approvals, required in-app notices, scoped inbox reads and explicit workflow delivery remain available. Disabling Leave suspends new requests, edits, policy changes and approval decisions. Pending requests can resume after reactivation. Previously approved leave continues to count in capacity reports. Authorized calendar evidence, shared holiday calendars and mandatory receipts remain readable. A group-role mapping still requires the deployment's security administrator. Preserve decision and audit rows on rollback. When reverting to an older binary, restrict affected administration routes and Teams delivery until enforcement is restored.

## Commercial candidate review deadlines

After migration `145_wos05_commercial_candidate_stage_deadlines.sql`, a policy manager can enter **Minutes allowed per stage** when recording a candidate approval policy. A blank duration leaves the new policy version untimed. Reviewers can select **Load overdue approvals** on the candidate. The list includes current pending stages for that candidate whose pinned UTC deadline has elapsed. Billing and confidential-cost source permissions still apply. The audit record retains the policy version and before/after duration. Rate, cost and decision details remain in their protected records.

Keep migration 145 and the immutable policy, event, decision and audit history during rollback. Use a candidate-approval build that can decode timed policies. Adopt an untimed version prospectively to end the timing requirement for future reviews.

Migration `146_wos05_commercial_candidate_stage_notices.sql` uses the approval worker and governed inbox for timed commercial reviews. A policy manager can enter a reminder lead, an escalation account that already has source access and a title and body in the policy locale. The built-in overdue message is English. In the candidate workspace, review **Stage delivery history** to find delivery attempts and recipient access failures. Correct the underlying scope to allow a retry. During rollback, retain migrations 145 and 146, policy audit and delivery receipts. Use a compatible worker and inbox for existing timed policies.

## Invoice batch delegation

Open **Prospective canonical approval delegation**, select **Invoice batches**, enter the scoped batch IDs, and choose an existing account with your held review role. Enter the prospective UTC window and reason. A grant binds when a new review opens on a selected batch. An older request keeps its original reviewer authority. The invoice review shows the retained delegation, held role and actual deciding account. Revoke the grant to end future delegated decisions.

For a timed delegated stage, check the overdue event in the review's delivery history. Confirm the named approver, eligible delegate and configured escalation account received the applicable in-app receipt and channel decision under the original event and operation. After revocation, verify the recorded delegated decision identifies the original binding. Historical acknowledgements require the held role and current invoice source scope. [Invoice acceptance procedure](../tasks/WOS-06-INVOICE-BATCH-APPROVAL.md#delegated-invoice-stage-deadline-acceptance)

For a delegated rejection, match the retained decision and binding to the correction operation. Verify the requester and affected worker receipts where applicable. One receipt carries both owner and finance preparer reasons when the same account fills both roles. With required Email configured, match the transport attempt to each original recipient and event. Run `node tests/invoice-batch-approval-postgres-smoke.mjs` against disposable PostgreSQL to rehearse this flow with the mock adapter.

Retain migration 147 and all grants, bindings, decisions and audit history on rollback. Use an application that can validate delegated receipts for retained reviews.

### Commercial candidate delegation

In **Prospective canonical delegation**, select **Billing rate candidates** or **Confidential cost candidates** and enter the exact candidate version IDs from the candidate workspace. Choose the delegate, shared role, future UTC window and reason. Only reviews opened in that window can retain the grant. The two accounts must already have commercial decision and source access for every selected candidate.

Inspect the named reviewer, delegate and binding on the retained candidate review. The server revalidates both accounts and the current source at each delegated decision. When an account leaves the role or loses source scope, new decisions and applicable delegated notices are unavailable. Revoking a grant stops further delegated decisions and preserves earlier reviewer receipts. Review or adopt a new candidate through its existing commercial controls.

For a confidential-cost deadline rehearsal, check the named reviewer and delegate in the governed inbox under the shared role. Match their reminder and overdue event references and check that no cost amount appears in either message. Compare the required overdue Email intent when required Email is configured. After removing the delegate's shared role on a separate disposable review, check that the named review and escalation receipts still arrive and that timing creates no receipt or intent for the former delegate.

During rollback, retain migration 148 and the original grants, bindings, audit and candidate decision receipts. Use a compatible application to inspect retained delegated decisions. Revoke active grants to stop new delegated work during the rollback.

### Reviewed commercial decisions

In Commercial drafting, open **Reviewed commercial decisions**. Choose the candidate type and paste the approval request reference from the candidate review. Inspect the retained amount, binding, effective dates and current stage. Choose and confirm a decision and reason for each item. The page holds up to twenty distinct selections.

The decision API checks each item independently. A definite denial requires a new inspection before choosing a new decision. After an uncertain response, return to the original account, role and scope and use **Read original commercial decision receipt** before resuming. The queue is held on the current page. If the page has closed, inspect the candidate's retained approval history before sending another decision.

Application rollback removes the reviewed queue. The single-review workflow and retained decisions stay available. This change adds no migration.

### Reviewed invoice decisions across billing models

In Commercial drafting, use **Reviewed invoice bulk decisions** to choose a scoped engagement and inspect the review reference. Read the source evidence and signed total, then confirm a separate decision and reason for each review. Fixed-fee, retainer and managed-service sources require their existing billing permission. Correction batches require access to the original invoice lines.

A permission or stage refusal leaves that item unchanged. Reload and inspect the source before adding a fresh decision. After an uncertain write, read the original receipt in the original account, role and entity before resuming. Application rollback can restore the prior queue source coverage while retaining the original decisions and data. This change adds no migration.

### Inspect a shared commercial approval record

In **Approvals**, select the commercial review source and enter the reference from the relevant budget, purchase order, contract or T&M engagement workspace. Load the approval records. Use **Approval history** to inspect the submitted and decided stages, and use **Older commercial approval records** to read the next page. Reviewers and proposers see the records allowed by their active role and source relationship. Open the original commercial workspace to decide, withdraw, release, apply or publish a review.

### Withdraw a pending assignment proposal

Open the retained creation or material-change proposal from the original requester account and role. The inspection warns if the current named reviewer has lost decision authority. Ask the policy manager to publish an effective replacement policy. Inspect the current stage, enter a reason and select **Withdraw assignment proposal**. Reload the same proposal after an uncertain response. A committed withdrawal displays a Cancelled state and a retained receipt. The corresponding **Withdraw Assignment Proposal** audit shows the before and after stage and source token. Load the effective policy before making a new proposal. The original allocation and planning history remain available.

Deploy migration 220 before enabling the withdrawal command. If reverting the application, leave the migration installed. Its database guard continues to refuse decisions on withdrawn proposals. Restore the current application to display their receipt and Cancelled state.

### Recover a stale invoice review

In **Invoice batch approvals**, inspect the pending review. The original requester uses their original role, enters a reason and selects **Withdraw invoice review**. If the acknowledgement is lost, read the original receipt from the workspace. A confirmed withdrawal unlocks **Inspect withdrawn invoice draft**. Inspect the reserved lines and total, select the currently effective approval policy, confirm the retained lineage and submit the Draft for review. The fresh review starts at its first stage. Check the original review and its withdrawal receipt in retained history.

### Recover an interrupted invoice export inspection

Run `node tests/invoice-export-notification-ui-browser-smoke.mjs` on an isolated PostgreSQL database. Inspect the synthetic batch at 375 and 1280 pixels. Check the full selected ID, approval disclosure, period, line evidence and verified file details. Use Enter to open and close the disclosure. Confirm that neither action submits the export. If the layout obstructs review, restore the preceding workspace, evidence components and stylesheet together, rebuild and repeat the journey. Preserve server operations and accepted files.

In a disposable test, change only the approval, final decision or lineage in the artifact reply. Keep its payload and checksum intact. Verify **Download verified invoice CSV** and reversal actions are unavailable. Restore the response and confirm retrieval without another export. Repeat with an inactive historical source and no live control total. A matching retained artifact must still download. On a real mismatch, stop distribution and compare the retained approval, artifact and audit history. If reverting the frontend, suspend downloads until those checks can be made independently.

In **Invoice CSV export**, verify the selected batch, approval, line evidence, schema and total. Reloading batches or inspecting again clears prior inputs and download access immediately. After a failed inspection, inspect again before confirming an export.

If the batch or approval changed, choose **Load invoice export batches**, select the same batch and **Inspect invoice export source**. Use **Retrieve retained invoice CSV** if available. For a billing conflict, use **Load invoice confirmation batches** and **Inspect exported invoice artifact** to check the retained attestation. If the evidence is missing or differs, pause and reconcile with Finance. A conflict alone does not prove success.

In isolation, run `node tests/invoice-billing-confirmation-postgres-smoke.mjs` and `node tests/commercial-drafting-journey-browser-smoke.mjs --stale-reviewer-only`. Check for one accepted export, an exact replay and a distinct request rejected with 409. Verify that recovery makes no further writes. To roll back, restore the previous API and Finance workspace together. Earlier versions can report 403 after a concurrent export. Check retained records before changing access. Preserve all artifacts, confirmations and audit records.

If the export response is interrupted, keep the original account, role and legal entity selected. Use **Read original invoice export receipt**. This reads the original request without submitting an export. If the lookup fails, record **Batch ID** and **Request ID** from **Check the export receipt** before leaving the page. Ask Finance to match both IDs against the protected export and audit records. A missing receipt alone cannot establish that the export failed. Keep new submissions on hold until Finance resolves the request.

For an exported or billed batch, retrieve the retained artifact. If verification fails, investigate the stored checksum and access scope. Do not recreate the export. Exercise `tests/invoice-export-notification-ui-browser-smoke.mjs` with disposable data. Revert the workspace and browser tests together if necessary. Retain immutable artifacts, audit events and batch occupancy.

### Invoice review cancellation audit

On migration 173, inspect the **Cancel Review** event in the authorized legal entity after a requester withdraws a review or an operator cancels a batch under review. The entry records the review moving from Pending to Cancelled, the linked batch and invalidation IDs, the acting account and role, and the operation and correlation IDs. The original reason remains in the protected review receipt. The general event uses a fixed reason and limits the before and after values to status and identifiers.

Withdrawal returns the batch to Draft and keeps its occupied items. Cancelling a batch under review releases its occupancy and retains its prior line history. The review invalidation and its audit must commit together on either path. Apply migration 173 before activating this application revision. Application rollback can use the previous writer against the migrated database. Earlier receipts and their original audit format are preserved.

### Commercial review cancellation audits

After migration 174, inspect **Cancel Request** for a rate or cost approval and **Cancel Review** for T&M billing eligibility in the selected legal entity's audit history. Both record the Pending to Cancelled transition, the review and cancellation IDs, the actor, the active role and the operation. The general audit uses fixed explanatory text and limits the before and after values to status and identifiers. Read the protected cancellation receipt for the original reason.

The review invalidation, compatibility state and audit commit together. If the audit is rejected, inspect the pending review before retrying. Apply migration 174 to enable state capture. Older schemas and the previous application writer use the reference receipt format. Application rollback preserves migration 174 and both formats of historical evidence.

### Milestone billing review cancellation audit

Apply migration 175 before activating status capture for milestone billing eligibility. In the authorized legal entity's audit history, find **Cancel Review** using the review or milestone identifier. The audit records Pending and Cancelled values, the linked cancellation, the actor and active role, and the operation and correlation IDs. The reason provided by the actor remains in the protected cancellation receipt. The general audit uses fixed explanatory text and limits the before and after values to status and identifiers.

The cancellation, the compatibility approval and the audit commit together. After an uncertain response, read the original scoped receipt before retrying. A cancelled review leaves the milestone awaiting acceptance. Application rollback can use the previous writer with migration 175 installed. Preserve the migration and existing audit rows in either format.

### Commercial review opening and decision audits

Apply migration 176 before activating state capture for rate and cost candidate review, T&M or milestone eligibility review, and invoice batch review. In the authorized legal entity's audit history, follow the review identifier from its request through its decisions. The request records Pending at the opening stage. A decision records the prior and resulting status and stage, including a Pending-to-Pending move to the next stage. Invoice records also capture the underlying batch moving among Draft, Under Review and Approved.

The audit retains the acting account, active role and request identifiers. Financial values and the reason entered by the reviewer remain in the protected records. An incomplete current audit rolls back the review or decision and its effects. After an uncertain response, read the original scoped receipt before retrying. Roll back the application with migration 176 installed and retain the existing audit rows. Earlier writers continue to use their original receipt format.

### Commercial policy publication audits

Apply migration 177 before activating policy publication audit snapshots for rate and cost candidate approval, T&M and milestone eligibility, and invoice batch approval. In the authorized legal entity's audit history, find **Configure Candidate Approval** or **Configure Policy** using the published policy identifier. Compare the previous and published sequence, predecessor, effective date, and redacted review rules. The changed-rule list identifies reviewer assignment or template changes without including account identifiers or template text. Existing timing and notification audit details remain available, and the publication reason is retained with its protected policy.

An incomplete current audit rolls back the policy publication. If a response was lost, resend the same request identifier and fields to recover the retained result. Application rollback can use the previous writer with migration 177 installed. Preserve the migration and existing audit rows in either format.

### Commercial source lineage audits

Apply migration 178 before activating expanded commercial source evidence. Look for **Adopt Approved Source** to find the approved candidate version, effective period, policy, owner event and final decision. Look for **Calculate Work** to find the resulting snapshot's source work date, decision, policy version and billing adoption. The general valuation audit records whether it used a protected cost source. Open the scoped valuation to inspect that source or any calculation amounts.

Incomplete current evidence rolls back the adoption or calculation. Use the original scoped receipt to reconcile an uncertain request. Earlier application versions can continue to write their reference receipts with migration 178 installed. Retain the migration and both audit formats on application rollback.

### Non-T&M billing issuance audits

Apply migration 179 before activating expanded audit evidence for fixed-fee installments, retainer periods, managed-service units and managed-service periods. In the authorized legal entity's **Commercial Drafting** audit, find **Approve Installment**, **Issue Retainer Charge**, **Issue Service Unit Charge** or **Issue Service Period Charge** using the billing eligibility event identifier. The audit records the source, contract version and approved-unbilled item. Open the scoped billing receipt to inspect financial values and the decision reason.

The billing event, approved-unbilled item and audit commit together. If the response is uncertain, inspect the register under the original legal entity and replay the original command with the same actor, active role and source if needed. An earlier application version can write its original ID-only receipt with migration 179 installed. Keep the migration and audit history on application rollback.

### Commercial risk-notice policy audits

Apply migration 180 before activating expanded audit history for fixed-fee risk, managed-service margin, purchase-order risk and retainer risk notice policies. Look for the corresponding **Configure** action under **Commercial Notifications** in the authorized legal entity. Compare the source, policy revision, effective date and locale. The audit marks changes to the commercial manager, finance owner and template. The policy editor shows the latest assignments and template. The server retains the reason on the scoped revision and omits it from the settings response.

An incomplete current audit rolls back the policy revision. After an uncertain save, use **Check latest notice policy** in the original scope. Compare the version, effective date, accounts, roles, locale and template. Verify the author in the audit history even when the settings match. If the check fails, repeat the read. If the settings differ, reconcile the audit before discarding the local draft. A version conflict remains a refusal even when another change produced the same settings. If access is denied, verify scope and permissions before reopening the policy.

To roll back the editor, restore the previous client, server and shared validation module together. Keep migration 180, all policy versions and audit receipts. With the prior client, check each save against the retained revision before reporting success.

### Commercial risk-routing assignment audits

Apply migration 181 before activating expanded assignment audit history. In the authorized legal entity's **Commercial Notifications** audit, find **Assign PO Risk Engagements** for the released purchase order or **Assign Retainer Risk Engagements** for the retainer contract version. The before and after values show the source, assignment revision and engagement identifiers. An empty engagement list records an explicit clearing. The authorized assignment ledger retains the buyer's reason, and delivery history shows each recipient outcome.

An incomplete current audit rolls back the assignment revision. After an uncertain response, inspect the current assignment and retry the original command in the same scope with the original actor and active role. Keep migration 181 and existing receipts on application rollback. The earlier application can continue to record assignment revisions with its original audit format.

### Approved credits awaiting registration

In Commercial Lifecycle, inspect the closure dependencies for the contract, engagement or project. With invoice reversal preview access, **Visible approved credits awaiting registration** totals final full-line reversals and partial adjustments by currency. The original invoice must be visible in full. A project inspection includes its retained T&M project source and the other credit sources in its parent engagement. Amounts are signed credits. After registration, reconcile the resulting register item in **Registered charges and credits awaiting billing confirmation**. Terminal closure still requires reconciliation of outstanding dependencies, balances and settlement.

Earlier database revisions can report their supported full-line reversals. Application rollback restores the earlier closure view. This read-only change requires no migration and preserves the correction, register and billing receipts.

### Pending invoice and credit reviews

In Commercial Lifecycle, the closure view counts visible invoice batches in **Under Review** and credit requests with pending reviews. The reader must have access to the complete invoice. Credit reviews also require reversal preview access. Project inspection uses the retained T&M project and shows other sources in their engagement context. A zero counts the reviews visible in that scope. Missing access displays an access message. A review stays open through intermediate decisions and leaves the count at its terminal state. Inspect individual reviews in their approval workspace. This read-only change requires no migration. Application rollback restores the previous closure view.

### Registered charges and credits awaiting billing confirmation

In Commercial Lifecycle, compare **Registered charges and credits awaiting billing confirmation** with the invoice reconciliation report for the same source and engagement. Each currency shows the number of registered items, gross charges, signed credits, and net using the retained register amounts. Available, reserved and exported items stay in the balance until definitive downstream confirmation matches the current invoice artifact. An offsetting credit can bring the net to zero while both items remain outstanding.

Invoice reconciliation access and the source-specific permission govern each row. In a project inspection, T&M follows retained project attribution and its worker and invoice scope. Other sources cover the parent engagement. A source with no visible outstanding items displays an empty result. A source the reader cannot review displays an access message. Terminal closure continues to require complete registration, commercial balance and milestone settlement evidence. Application rollback restores the previous view and requires no database migration.

### T&M valuations before billing registration

In Commercial Lifecycle, **Visible unregistered T&M valuations** reports the count and retained billable amount by currency for the current approved work. It uses the rounding, cap and exclusions already applied to each snapshot. Review work without a current valuation using the separate count. A zero-value valuation remains visible as retained evidence. The inspection uses current valuation and billing access plus retained worker, project and legal-entity scope.

After the matching eligibility event and register item commit, follow the item under **Registered charges and credits awaiting billing confirmation**. An intermediate or rolled-back decision leaves the valuation visible. Use billing eligibility review to approve registration. Application rollback restores the previous closure view and requires no migration.

### Milestone billing settlement

In Commercial Lifecycle, open **Milestone billing settlement** to reconcile accepted milestones in the selected contract or engagement. Project inspection shows the parent engagement. The table shows the accepted charge, signed registered credits and net amount confirmed downstream. It lists missing register items, unconfirmed items, open correction requests and approved corrections awaiting registration. A milestone reconciles after every current retained line has a matching invoice confirmation and every open correction has been resolved.

Current milestone, invoice and correction-preview access is required. When the reader lacks access to a linked invoice, its milestone shows unavailable billing evidence. Use the underlying invoice workspace to inspect detailed receipts. The table reports billing confirmation and supports closure inspection. Terminal closure remains subject to complete registration and commercial balance evidence. Application rollback restores the previous view without a database migration.

### Registration evidence in engagement and project closure inspection

Open closure dependencies for a fixed-fee, retainer or managed-service engagement or project. The associated installment schedule, approved retainer statements or approved fixed-period reviews appear as parent-contract evidence. For managed-service projects, accepted unit receipts use the parent engagement. Compare each count and currency total with its corresponding registration workspace. Source permissions still govern the read, including contract-wide worker visibility for retainer statements. An unavailable scope has no reported amount. Application rollback restores the prior inspection view without a database migration.

### Confirmed billing and register exceptions

When **Billing reconciliation** shows **Retained billing source unavailable**, use the displayed eligibility event and approval to find the independently retained source. The report retains the scoped item and its recorded amount but excludes the unavailable amount from the source boundary total. Audited export stays blocked until the evidence reconciles. Refresh the report after recovery. This presentation change requires no migration.

Open **Confirmed billing and register exceptions** in closure inspection to compare confirmed gross charges, signed credits and net by source and recorded currency. The retained confirmation must match the current occupancy, invoice line, artifact version, checksum, currency and total. A confirmation mismatch stays in the outstanding population until the underlying records reconcile.

When a visible eligibility event lacks its exact source-scoped register item, the inspection shows the retained event amount under **Missing register item**. Use the source register and invoice evidence to investigate before relying on the balance. The same billing source permissions and retained T&M worker, invoice and project scope govern all populations. Application rollback restores the previous view without a database migration.

In Billing Reconciliation, select the engagement and load the report. Read the failed checks beside each affected item. Compare the named source, invoice line, prior release, export or confirmation evidence with the finance owner. Refresh after reconciling the evidence. Export becomes available when the report checks pass and an authorized user supplies a reason. For fixed-fee installments, retainers and managed-service portfolio reports, refresh the report if its source evidence changed before export. This includes changes that leave the currency totals unchanged.

### Follow-up before billing registration

Open **Closure dependencies** for the contract, engagement or project. Use the record heading, UTC check date and billing source when following up. A warning identifies visible approved work awaiting valuation, due installments or approved evidence awaiting registration. Follow the action beside its count. Route missing T&M valuations to the commercial valuation team and registration checks to Finance / billing. Future installments remain visible in the schedule with their separate due-later total.

Finance / billing should investigate exceptions against the retained source and register before relying on the total. Start with the named source for overlapping approved periods, unavailable matching registration evidence or an eligibility event missing its register item. Contract period counts and installments follow the parent contract, so review a shared contract only once when inspecting several engagements. Source permissions determine which checks are visible. Refresh closure dependencies after resolving evidence. This inspection is read-only. Application rollback requires no database migration.

### Aging of approved-unbilled items

After Finance approves an allowed age, set WORKOS_UNBATCHED_MAX_AGE_DAYS to that whole number of UTC calendar days in the buyer environment. An empty setting leaves aging unconfigured. Load Portfolio reconciliation using the applicable sources and eligibility date range. A warning appears once the difference between the observation date and the item's retained eligibility date is greater than the allowed age. Current invoice occupancy excludes an item from the check. Released items are measured from their original eligibility date. The report identifies the retained register item and eligibility event and assigns follow-up to Finance / billing.

The report and audited CSV include the current page of up to 100 warnings in eligibility-date and register-ID order. Select Next aging page to continue, including when more than 100 items share an eligibility date. Reopen the report if the policy, observation date or scoped evidence changes before export. The signal requires inspection and does not write to the billing register or invoice state.

Check the sign and source before preparing a batch. A negative reversal or adjustment is a credit. Expand a warning to read the reason and next action. Compare the full item and event IDs and versions with the audited CSV. The short item suffix only helps scan the list. The engagement ID appears when the current workspace has no unambiguous label. If the report cannot be confirmed, reload it and check source, sign, eligibility date and page order before retrying export.

### Billing eligibility reviews

In closure inspection, the **Billing eligibility reviews** section distinguishes pending decisions from reviews whose retained source, policy, owner or named reviewer needs revalidation. Use the milestone acceptance or T&M billing workspace to inspect the review history and follow its cancellation or reissue controls. The latest review for each visible milestone or valuation contributes at most once. Final approvals, rejections and explicit cancellations clear the review count. Project inspection uses the project retained on T&M valuations and the parent engagement's milestones. Review counts require the corresponding source permissions. Application rollback restores the prior inspection view without a database migration.

### Released purchase order confirmation

In closure inspection, compare **Committed**, **Consumed** and **Remaining** for the released contract orders. Consumption requires the commitment's exact retained invoice line, register version, current occupancy and matching artifact receipt. **Confirmation mismatch** shows how many affected commitments are still held and their amount in the order currency. Investigate the retained occupancy and receipt in the invoice workflow before relying on the consumption figure. Amounts stay held during reconciliation. The balanced view requires the existing contract management and purchase-order release permissions. Application rollback restores the prior closure view.

### Billing by retained contract version

Open **Billing by retained contract version** in closure inspection to trace visible amounts and their settlement state to the revision on the original charge. A later version leaves earlier billing and signed corrections on their retained revision. **Version unavailable** keeps the amount visible and calls for a review of the original billing event and contract history. Use the existing billing-source and worker scopes to inspect the underlying records. Application rollback restores the previous view.

### Commercial reviews in closure inspection

**Visible commercial reviews** shows submitted reviews pending a decision and approved reviews awaiting publication, release or adoption. Use the contract workspace for term and order reviews, the applicable engagement or project budget workspace for amendments, and the T&M valuation workspace for policy reviews. Contract and engagement inspection include their governed project budgets. A project inspection uses its own budget, its linked engagement and its linked contract and orders.

Review visibility follows the source workflow's proposer, owner, named reviewer, delegated stage and purchase-order release rules. Check the retained source terms and current policy before applying an approved change. Rejection and recorded application remove the review from the outstanding counts. Application rollback restores the prior closure view.

### Reconcile the billing portfolio across models

In Billing reconciliation, choose All billing sources and enter the eligible date range. The option requires the existing report access for all six sources. Review each source and currency in the control totals and register states. The aging list pages the same sources using the current buyer aging policy.

Resolve any control exception using its source-specific report, then reload the combined report. The audited portfolio CSV identifies each billing source and retains the filters, observed time and digest in the export audit. Export requires the separate report export permission.

For a base-currency comparison, use a role with Settings management permission. Choose Compare in organization base currency, enter the FX rate date, and select decimal places and rounding. The report shows the native amounts alongside the comparison and lists the directed rates, revisions and sources. If coverage is incomplete, configure the effective organization profile and required rates for the exact selected date, then reload. Reload again if a rate changes before export. The CSV and audit retain the selected date, rounding and rate evidence. The comparison applies to the control totals and register states. Existing billing evidence and unbatched aging retain native currency.

### Approved periods needing registration reconciliation

Open closure inspection to see approved retainer and managed-service fixed periods that overlap a different registration or lack a matching responsible engagement and terms. The table shows the retained amounts for affected records. Use the existing billing workspace to reconcile terms, evidence and any overlap before registration. Registration still checks current source evidence and the issue period. If approved retainer statements overlap one another, inspect that date conflict before using an aggregate. Application rollback restores the prior closure view.

### Workforce preflight for commercial closure

`GET /api/v1/commercial-drafting/lifecycle/{type}/{id}/preflight` checks assignments, draft and submitted timesheet work, pending timesheet approvals and pending assignment proposals. Select a specific organization and legal entity through the normal scope headers. The caller needs contract view and lifecycle management permissions, entity-wide worker and project scope, and the existing employee, project, allocation, timesheet and approval permissions. The response lists blocker categories without counts or worker data. Consult the source workflows for record details.

The API takes the legal entity's lifecycle lock before opening its read snapshot. Existing allocation, timesheet and work-approval paths use that lock through their transactions. Releasing the preflight lets queued writers proceed. The close command starts a fresh snapshot under the same lock and holds it until the decision and audit commit.

Check both the retained staged review and the timesheet approval list when a project reports pending timesheet approvals. Preflight uses the retained work and named-stage decisions even when the compatibility list entry is unavailable. Ordinary allocation, work submission, imports and decisions are checked on committed evidence. Preserve the retained work and decision history during recovery.

`descendantLifecycleBlockers` shows draft engagements awaiting disposition and active or held governed children awaiting closure. Inspect the child history or reconcile missing project evidence from the scope reported by the preflight. Holding a child pauses that lifecycle and leaves it open for closure purposes.

### Closing a governed commercial record

Apply migrations 189 and 190. Open **Commercial lifecycle** and select **Check closure** on the governed record. The operator needs `commercial.contracts.view`, `commercial.lifecycle.manage`, legal-entity-wide worker and project coverage, and the source permissions needed to verify the checks for that scope. Resolve the listed dependencies in their source workflows. Close projects before their engagement and engagements before their contract. Draft children, scheduled amendments, open service obligations and missing evidence keep the affected scope open. Unused released purchase-order authority and unused or carried retainer capacity also keep it open until authorized treatment is defined and retained.

After the check passes, enter the reason and select **Confirm permanent closure**. The API accepts the current sequence, a request UUID and the reason. It reruns the preflight and records `Closed`, the protected dependency decision and an audit pointer together. A closed project's operational status is `Completed` and its original terms, work and allocation history remain available. Work entries and assignments are refused for the closed scope, including entries dated before the closure. The transaction guards also refuse new contract terms, purchase orders, milestones, staged commercial source proposals and scoped billing-rate writes. If the result is uncertain, reload the lifecycle history. An API caller may replay the original request with the same actor, active role, scope, sequence, reason and request UUID to retrieve the committed event.

Before rolling back after any closure, verify the rollback build can read `Closed` lifecycle records and include migrations 189 and 190 unchanged in that build's migration directory. Keep the terminal writer guards, decision history and audit pointers in place. Use a compatible forward build if an earlier build cannot read terminal events. Escalate any incorrectly closed record through controlled recovery with the retained decision and audit identifiers.

### Billing register writes and the lifecycle lock

Apply migration `182_wos06_billing_register_lifecycle_lock.sql` with the application revision. The T&M decision and invoice correction issuance paths take the existing organization and legal-entity lifecycle lock before narrower billing review and batch locks. The register trigger covers all billing sources. A caller that reaches the trigger while a lifecycle check owns the lock receives a retryable conflict. Reinspect current evidence and use the original request details for a retry. The guard leaves invoice ownership, amount, reporting-period and approval rules in force.

For application rollback, retain migration 182 and all existing register evidence. The trigger keeps the same lock for an older writer that reaches the register. Under contention the older writer can return a retryable conflict and leave its transaction uncommitted. Application rollback and migration replay leave the existing register rows and grants intact.

### Registered billing in the closure preflight

The preflight field `billingRegisterBlockers` reports a missing register item, an item awaiting billing confirmation, a mismatched confirmation or an unverified retained source. Invoice view access and every billing source permission applicable to the scoped engagements are required. If any permission is unavailable, the field is `null` and `registeredBilling` appears in `unresolvedChecks`. An empty array means every event in this register check has its exact registered item and confirmation. Work and charges awaiting eligibility, other commercial dependencies and ownership still require separate checks.

Recover a lost finance-provider receipt using its original reservation. A send or provider receipt lookup waits for any in-flight change to the organization or legal-entity authority. If the scope becomes inactive, WorkOS denies provider contact and retains the reservation. Once the scope and operator are authorized again, resume using the original reservation. The register stays outstanding while the operation is in flight and after recovery of an accepted export. Match the existing artifact and its control totals when recording downstream billing confirmation. A permanent provider rejection allows governed cancellation and releases the occupancy, while the source item continues to await billing.

Check each reported category in the billing register and invoice workflows. A charge and its credit each need their own confirmed line, even when their amounts offset. T&M uses the project retained on the original valuation. A project check includes non-T&M charges in its parent engagement and reports unverified attribution if a T&M source cannot be reliably assigned. Application rollback restores the workforce-only preflight and requires no schema change.

### Approved T&M work before billing registration

`approvedTmWorkBlockers` lists approved billable work awaiting valuation, valued work awaiting an exact register item, and work whose latest submission, decision or retained line cannot be verified. An empty array clears this check for the selected projects. A missing required valuation or billing permission returns `null` and adds `approvedTmWorkBeforeRegistration` to `unresolvedChecks`. Use the work approval record, valuation and register to resolve a blocker. Follow the ordinary correction workflow for missing or conflicting approval evidence. The registered billing check separately verifies subsequent confirmation.

The endpoint reports categories without exposing hours, amounts or worker details. Milestone settlement, approved credits and additional commercial dependencies require separate checks. Application rollback removes the T&M pre-registration field without a migration.

### Contract charges before registration

`contractRegistrationBlockers` checks due and future fixed-fee installments, approved retainer and service periods, and accepted service units with a current charge. Project and engagement preflight use the parent contract for installments and periods. Project preflight uses the parent engagement for units. The endpoint uses the original source workflows' billing permissions. Missing permissions and unusable retained schedules appear in `unresolvedChecks` even when the blocker array is empty.

Use the billing workflow to inspect an outstanding category. A period with overlapping evidence or an unavailable responsible billing source needs reconciliation before it can be registered. The register and confirmation checks apply after issuance. Application rollback removes this preflight field and requires no schema change.

### Milestone settlement and approved credits in closure preflight

`milestoneBlockers` reports milestones awaiting acceptance, settlement or a correction decision or registration. Accepted milestones require the retained final approval and exact billing confirmation. The preflight covers every milestone in the selected scope. Use the milestone and invoice workflows to inspect the individual evidence.

`approvedCreditBlockers` checks final approved credits independently of the current invoice balance. An issued credit clears this check when it has the exact retained register item. A missing original line, approval source or reliable T&M project attribution requires reconciliation. Project T&M credits use the original valuation's project, while milestone and other credits use the parent engagement. Missing permissions return `null` and add the corresponding unresolved check. Application rollback removes these preflight fields with zero migrations.

### Purchase orders and ownership in closure preflight

`purchaseOrderDependencies` uses the parent contract for all three lifecycle levels. Contract management and purchase-order release access are required. The check identifies unreleased orders, commitments awaiting billing confirmation, mismatched confirmations and unverified commitment evidence. It excludes properly cancelled batches. The separate `hasUnusedAuthority` finding indicates a verified released order with remaining authority. Inspect the order and invoice workflows before making a disposition decision.

`ownershipBlockers` verifies the contract customer and current scoped responsibility for the selected engagement and governed projects. The retained manager must match the project record. Effective amendments supply the applicable dates for an owner or manager, and internal and pre-sales ownership uses a scoped business unit or cost centre covering those dates. Correct a discrepancy in the source workspace. The API returns categories without names, owner IDs or order amounts. Application rollback removes these fields with zero migrations.

### Invoice settlement writes and the lifecycle lock

Apply migration `183_wos06_invoice_settlement_lifecycle_lock.sql` with the application revision. Purchase-order commitments and manual invoice confirmation take the legal entity's lifecycle lock before invoice or order row locks. The database guard makes a contending older or direct writer retry the entire transaction. Reinspect the current source before retrying and reuse the original request details when applicable. The lock covers database writes and audit evidence. Downstream delivery uses its existing workflow.

For application rollback, retain migration 183 and settlement history. Under contention an older writer can return a retryable conflict and roll back. Migration replay preserves existing confirmations and order commitments. Terminal closure and the remaining writer protections require additional checks.

### Pending finance approvals in closure preflight

`financeApprovalBlockers` reports invoice batches under review and unresolved correction requests. It checks complete invoice source coverage. `billingEligibilityApprovalBlockers` reports outstanding milestone and T&M decisions or reviews requiring revalidation. They use the latest retained review, policy and source. Ambiguous T&M attribution stays visible as a source problem for project closure. Use the relevant invoice or billing approval workflow to review the details.

The API returns categories without counts, worker records or amounts. Missing invoice or source permissions return `null` for the affected check and add its key to `unresolvedChecks`. Application rollback removes these fields without a migration.

### Pending commercial changes in closure preflight

`commercialChangeApprovalBlockers` reports submitted contract term revisions, purchase-order releases, engagement and project budgets, and T&M valuation policies across the selected scope. The parent contract supplies contract and PO reviews. The parent engagement supplies its own budget and valuation reviews. Each selected project supplies its own budget reviews. An exact retained version, release or amendment clears the related approval. Rejected and unsubmitted proposals are excluded.

Use the source workflow to inspect each open stage or approved change. `needsRevalidation` identifies an unapplied review whose effective policy, ownership or retained source pin has changed. Retain the review and follow the existing authorized commercial workflow for disposition. For budget reviews, preflight checks the latest amendment sequence, lifecycle sequence and parent contract version against the proposal’s retained pins. The original requester can withdraw a pending review under the existing scoped workflow. An approved stale review remains a closure blocker until a named independent budget reviewer records its resolution. The route verifies the final approval and current source revisions before committing the receipt and audit. [Resolve an approved stale budget review](#resolve-an-approved-stale-budget-review) The API returns categories without proposal IDs, participant identities, terms or amounts. An applicable source without current access returns `null` and adds `commercialChangeApprovals` to `unresolvedChecks`. Application rollback removes this field without a migration.

### Resolve an approved stale budget review

Apply migration 224. Open the budget approval workspace in the active role of a named reviewer on the retained or effective source policy. Select the approved proposal after the source revision advances. Review the current amendment, lifecycle and contract revisions, enter the reason, and choose **Resolve stale budget approval**. The proposal shows Superseded with the reason and the earlier approval history. Reload the proposal if the response was interrupted. Closure still checks each other dependency.

A requester or source owner cannot resolve their own proposal. If all retained reviewers are unavailable, an independent reviewer named on a new effective budget policy can act with current scoped authority. Prepare any revised budget through the normal preview and review workflow. Keep migration 224 and the retained receipts on application rollback. The preceding application reports the stale obligation in closure again until the resolution-aware version is restored.

### Retainer capacity balances in closure preflight

`retainerCapacityFindings` reports unused, carried and expired capacity and distinguishes hourly, waived and unspecified overage using each activated or adopted retainer version. Contract, engagement and project preflight inspect the full parent-contract pool. Commercial view, workforce and utilization access are required. Missing permissions return `null` and add `retainerCapacity` to `unresolvedChecks`.

Inspect `capacityNeedsReconciliation` in the retainer capacity and approval workflows. Interrupted terms and incomplete retained work can withhold balance categories. Review monetary overage and any invoice obligation through the separate statement, registration and invoice workflows. Capacity observations identify remaining hours under the adopted policy. Application rollback removes the field without a migration.

### Retainer and managed-service decisions in closure preflight

`serviceDecisionBlockers` identifies retained retainer statements and captured managed-service units awaiting a decision. It also identifies closed, adopted fixed-period charges awaiting review and closed retainer periods with a positive base fee awaiting preparation. Contract and child preflight use the parent contract for pooled periods. Unit decisions use the selected engagement or the contract's engagements. A future period remains outside the review queue.

Follow the category in its source workflow. A superseded or invalid preparer or recorder identity needs revalidation. An interruption within the applicable terms needs reconciliation. Approved source decisions proceed through the existing separate charge registration and settlement checks. Each category requires the corresponding review permission. Retainer statements also require workforce, utilization and rate visibility. An unavailable category returns `null` and adds `serviceDecisions` to `unresolvedChecks`.

Apply migration `184_wos06_service_decision_lifecycle_lock.sql` with the application revision. Retainer statement and review writes and managed-service period and unit writes acquire the legal entity's lifecycle lock. Under contention a direct or older writer must retry the complete transaction and recheck the source. Application rollback retains migration 184 and the recorded decisions.

### Fixed-fee project costs and expense balances in closure preflight

`fixedFeeExpenses` identifies undecided project costs and reports unused or exceeded expense budgets and approved spend against an unset budget. It uses only independently approved non-labor costs in the retained currency and expense budgets effective on the checked UTC day. Project preflight covers that project's expenses. Engagement and contract preflight include their scoped fixed-fee projects and engagement budgets. Finance source access is required. Missing permissions leave the relevant check unresolved.

Review pending entries in the project cost workspace. Investigate an expense balance that needs reconciliation before relying on its amount. The preflight exposes categories without exact amounts or worker details. Its budget observations identify residuals for disposition. Apply migration `185_wos06_project_cost_lifecycle_lock.sql` with the application. Direct and older project cost writers under contention must retry the complete transaction. Application rollback retains migration 185, cost entries and decisions.

### Invoice reservation and approval writes during closure

Apply migration `186_wos06_invoice_review_lifecycle_lock.sql` with the application. Normal invoice draft reservation, cancellation, approval and charge-adjustment review commands acquire the legal entity's lifecycle lock before taking narrower batch or stage locks. Reservation and review child records use their retained parent to resolve the lock's legal entity. Corrections and reversals retain their existing independent authorization and transactional audit.

A contending direct or older writer returns a retryable conflict. Reload the current receipt and retry the complete operation with its original request identity where the workflow supports replay. Application rollback retains migration 186, reservations and review history.

### Work approval snapshots during closure

Apply migration `187_wos05_work_approval_lifecycle_lock.sql` with the application. Governed work approval commands acquire the lifecycle lock before establishing the repeatable-read snapshot, so queued reviewers see source and identity changes committed during the wait. The same legal-entity lock covers work submission and assignment approval evidence, named-stage decisions and timesheet approval compatibility writes.

A contending older or direct writer receives a retryable conflict. Read the current scoped receipt before retrying the full transaction. Application rollback retains migration 187 and the existing immutable work and decision history.

### Rate approval and adoption during closure

Apply migration `188_wos06_rate_review_lifecycle_lock.sql` with the application. Inspect scoped rate approvals that are pending, ready for adoption or in need of revalidation before closing their contract, engagement or project. Resolve the billing review or adoption in its governed workspace. The preflight exposes only the categories under the existing billing rate and approval read permissions.

Candidate, ownership, review, decision, cancellation and adoption writes coordinate with the legal-entity lifecycle lock. Older writers that encounter a conflict must retry the complete transaction using the original request identity where supported. An owner losing authority can require revalidation of an already outstanding review. That change preserves the outstanding blocker and does not delay revocation. Application rollback retains migration 188 and all recorded rates, reviews and adoptions.

### Credential change audit

Use deployment audit history for **Change Password** and the worker's legal-entity audit history for **Reset Password**. The before and after values show whether a password change was required. Each receipt shares the credential update's transaction. If audit persistence fails, the existing credential and flag remain in force. Application rollback requires no migration and preserves receipts and credentials already written.

In an approved environment with local authentication, the password-change form submits the values currently in the fields, including a current password supplied by autofill. The API verifies that credential and applies the existing password policy before committing the change.

Run `npm run test:session-logout-browser` to verify the mandatory change and durable sign-out. The browser fixture closes its warmup page before opening the foreground test tab. It models password-manager entry and sends Space to the submit control. It checks native form submission, the committed audit receipt, sign-in with the revised credential and both confirmed and unconfirmed logout outcomes. Its failure diagnostics record only event and response metadata.

### Personal timesheet actions

Open **Personal Actions** on the employee hub to resume the current Friday draft or correct a rejected saved Friday week. Select **Older timesheet corrections** to find earlier work. An unavailable list invites an explicit reload in the current scope. Earlier non-Friday records remain in work history. Work capture continues to enforce the current period and submission policy. Reverting the application restores the prior hub links and preserves all work and decisions. This change requires zero migrations.

### Employee actual utilization

The employee overview and **Work & Utilization** show the latest approved week's date range, approved included hours and effective eligible available hours. Choose **Refresh actual utilization** after an approval or capacity correction. Use the selected-period panel to inspect another range. An unavailable result needs complete dated capacity and approved category evidence. A code revert restores the previous employee display and preserves all source, approval and retained report evidence. This change requires zero migrations.

### Project contribution and retained exports

Open **Project contribution** on Project Detail and select a reporting period. The percentage divides approved, included work for the selected project by the eligible capacity of each visible worker across the period. Each worker counts once. Use the work controls to inspect excluded and unresolved approval evidence. An unavailable result needs complete source and capacity evidence.

View access uses the current project and employee scope. Export access also requires the report export permission. Enter a reason to retain the report and download its CSV. If the save result is uncertain, check the original request from the same account, role and legal entity. Obtain a fresh report if its source token has changed. History and artifact retrieval recheck the current project and each retained worker before returning evidence.

Apply migration 197 before starting the new application. A rollback to the previous application removes access to the new screens and endpoints. Keep migration 197, retained CSV artifacts, and the related audit records when rolling back.

### Commercial approval prompts before submission

In a billing-rate or confidential-cost candidate, open **Review approval for version**, load approval and owner, and select the effective policy. The proposer or assigned change owner with current management access can select **Send pre-submission approval prompt**. Resolve any stale owner, version or policy by reloading. If the write could have committed, use **Read original approval receipt** from the same account, role and legal entity.

For a worker-linked proposer or change owner, verify the prompt from the signed-in account holding the management role. In a delegated rejection, compare the original operation across the scoped decision, redacted in-app receipt and required Email attempt. Rate and cost amounts stay in the protected review. Use `node tests/commercial-approval-journey-browser-smoke.mjs` with Chromium and disposable PostgreSQL to rehearse both sources.

The scoped governed inbox delivers one mandatory in-app item per recipient and retains both reasons when the proposer and owner share an account. Version 1 resolves English, Spanish and French copy by policy language and falls back to English. The notice contains the proposal reference and generic copy. An acknowledgement affects only its recipient. After review starts, check the current approval record for the pending stage or decision. This path delivers in-app only.

For rollback, retain migration `150_wos07_commercial_approval_prompts.sql` and all prompt, delivery and read evidence. Build the prior application with the exact migration 150 file present so its migration manifest recognizes the upgraded database. Verify readiness and the existing approval journey before switching traffic. The reverted application no longer exposes the prompt action or inbox item.

### Engagement and project budget amendment review

To set a deadline on a new budget, purchase-order release, contract-term or T&M valuation review policy, enter **Time allowed per stage** when saving the version. Leave the field blank for an untimed version. Open a submitted review for its server-calculated deadline and observation time. Use the workspace's overdue load action to inspect overdue stages for that source before paging. A changed policy can supersede an open review under the existing review rules.

Migration 156 adds an optional duration to each immutable commercial review policy version. To enable in-app notifications under migration 157, set a duration and select **Send overdue notifications to the work inbox** when saving a prospective policy. The reminder lead must be shorter than the duration. If escalation is required, enter the account ID and held role and confirm that the account has current source access in the selected legal entity. Fill the overdue title and body together to use custom text in the policy locale. Leave both blank for the standard English message.

Inspect **Stage notification history** on the review when delivery is uncertain. A failed recipient check produces zero receipts for that attempt. Restore authorized source access in the correct account and role. The first retry is after one minute, with later intervals up to 64 minutes. If a reminder window closes, the reminder expires. Each accepted receipt has an independent read acknowledgement in the work inbox.

To end notifications for future reviews, adopt a prospective policy with the notification option cleared. To end timing as well, leave the duration blank for that version. For rollback, retain the exact migration 156 and 157 files, policy versions, attempts and receipts. Keep a compatible worker and reader available for outstanding deliveries and acknowledgements. Before switching application traffic, verify readiness and rehearse a pending review, an overdue delivery and a scoped acknowledgement.

To delegate a stage after applying migration 158, copy the current **Review policy ID** from the applicable source. In **Prospective canonical approval delegation**, select **Commercial review policies**, the existing delegate and your held role. Reviewers without directory access enter the known delegate account ID. Enter the exact policy IDs and UTC start and end. A named reviewer can delegate only the stage assigned on each selected policy. The delegate must already have decision and source access. Confirm eligibility in the saved review and inspect the actual actor and binding after the decision.

For purchase-order release, contract-term publication and T&M valuation policy publication, compare the named reviewer and delegate's governed inbox receipts while the grant and source access are current. Each person has a separate receipt under the same reminder and the same overdue operation. Check one accepted in-app attempt per operation and the required overdue Email intent when Email is configured. If the stage has an escalation account, match its overdue receipt and escalation reason to the original overdue event.

Run `node tests/budget-approval-postgres-smoke.mjs` against disposable PostgreSQL to verify engagement-budget timing, required overdue Email intents and retained delegated decisions after revocation. Check the named approver's single overdue receipt for both the approval and escalation reasons when those roles overlap. Add `--delegated-timing` to exercise the project budget's actual reminder window and deadline and confirm the two reviewer receipts.

For delegated commercial review corrections, reconcile the deciding account and binding with the original operation. Confirm a required in-app receipt for each distinct requester and change owner, then match the configured Email attempts to the same operation. The budget, purchase-order release, contract-term and T&M valuation PostgreSQL suites exercise the real review routes and the mock Email adapter.

When rehearsing the integrated delegation candidate, record the migration 158 and delegated approval evidence against its exact tested image. Include `npm run test:session-logout-browser` for the mandatory temporary-password change and sign-out used by a newly provisioned reviewer. The verified integration draft provides that workflow and the inherited password form. [Integration draft](https://github.com/APReddy-AutoBotz/WorkOS/pull/510)

For application rollback, retain migration 158 with the grant, binding and decision records. Revoke active grants through a compatible application when ending delegation coverage. Keep a compatible reader for protected history and check named approval and pending notice delivery before switching traffic.

#### Protected approval correction channels

After applying migration 159, enable Notifications for the deployment environment. Enable the Teams module before enabling collaboration delivery. Open **Notifications** and refresh **External delivery for approval corrections**. A user with `notifications.manage` and `settings.manage` may publish a policy for the selected legal entity. Set the channel mode, locale, approved plain-text subject and message, and change reason. Ask recipients to open the signed-in workspace for the actual decision. Keep the external text free of protected work and financial details.

Optional mode follows the recipient's preference at creation and dispatch. Required mode overrides channel opt-out. The worker verifies the retained in-app receipt and current recipient scope, account identity and destination. Apply migrations through 218 for external dispatch. The worker suppresses any queued Email or Teams send whose organization or effective legal-entity profile is inactive or expired. The required in-app history remains available under its existing access controls. Pending intents are also suppressed when their channel policy is replaced. A Teams Graph delivery requires a current tenant-matched link. Production requires a real provider for external delivery.

Inspect channel, provider, outcome, retry time and failure code in the delivery status. A provider acceptance is the transport receipt. After a confirmed refusal, automatic retries begin at one minute, double to 64 minutes and finish after eight attempts. A longer Graph Retry-After delay applies when supplied. An unconfirmed send or expired claim is held for reconciliation with the provider using the attempt ID. Keep the mandatory in-app receipt available throughout recovery.

Run `node tests/protected-approval-channel-postgres-smoke.mjs` with disposable PostgreSQL to prove policy scope, atomic in-app and intent rollback, exact replay, real worker retries and unconfirmed-send containment. For rollback, publish a Disabled revision and retain migration 159, policy versions, channel intents and attempt records. Use a compatible worker and admin reader to reconcile outstanding attempts.

For a delegated submitted-work correction, match the recorded actor and binding to the rejection's operation. Confirm one required in-app receipt for the requester and one for the affected worker under the same event. For configured channels, follow the original operation through the worker attempts. The test uses provider fixtures for Email retry and Teams reconciliation.

For assignment and leave corrections, use `node tests/canonical-delegation-postgres-smoke.mjs` with disposable PostgreSQL. Compare the decision, in-app receipts and required Email attempts under the original operation. Assignment creation and material changes exercise separate requester and worker receipts. The self-service leave case exercises one receipt with both reasons. The test uses the mock Email adapter.

Migration 160 makes the Email and Teams degradation policies sample observed Graph failures from these attempts. Counts combine the protected and existing provider ledgers in the selected legal entity and time window. Scope or destination refusals, missing local configuration, mock sends and expired worker claims are excluded. For application rollback, retain migrations 159 and 160 and their attempt evidence. An earlier monitor uses its existing provider ledger until the compatible observer resumes.

In the commercial amendment workspace, select an engagement or project and load **Budget amendment approvals**. Grant `commercial.budget_approvals.configure` to the scoped policy operator and `commercial.budget_approvals.decide` to the named reviewers, along with the corresponding commercial, approval and notification access. Migration 151 adds the permission definitions and starts with no configured policy. An effective policy covers budget, budget hours, expense budget and labor-cost budget changes supported by the selected source.

For budget, purchase-order, contract-term and T&M valuation review configuration, use the general audit record to compare the previous and saved policy versions, effective dates, enablement and stage counts. Use the protected policy ID to inspect the exact assigned reviewers and operator reason under the existing source permissions. If saving fails while the audit is unavailable, reload the policy before retrying. Application rollback requires no schema change. Keep the existing audit records available for reconciliation.

Migration 155 lets an operator enter a **Minimum resulting total budget for review** in the source currency. For a total-budget-only change, the preview routes the amendment to staged review at or above that amount. Below the threshold, enter the direct approval reference and confirm a fresh preview. Changes to hours, expenses or labor cost still use staged review. Leave the threshold blank to review every budget change under the policy.

When rolling back to an application that predates threshold routing, use the compatible build to make a policy without a threshold effective before reverting. Preserve migration 155, the policy versions and the review receipts. Rehearse a pending proposal, a direct amendment and a reviewed adoption on the rollback candidate.

Save the exact server preview as a proposal, then submit it. Saving prompts the proposer and the assigned source owner or project manager. Submission alerts the first assigned reviewer. The proposer and owner receive any rejection with its protected decision reference. The notice receipt retains the event identity, transition sequence and message template version. Recipients of the same event share its identity. The proposer separately adopts the approved amendment from the same workspace. Scope, current ownership, policy version and source checks run before decisions and adoption. A revised source or policy requires a new preview and proposal.

For rollback, retain migration `151_wos06_budget_amendment_approvals.sql`, its policy, draft, decision and notification evidence, and the amendment approval links. Before returning to an earlier application, use a compatible version to record an authorized disabling policy for each affected source. Include the exact migration file in the older build, verify readiness and rehearse direct amendment behavior for opted-out sources. Keep a compatible reader available for protected approval evidence during the rollback window.

## Verify the contract directory

Use a synthetic contract with an effective version and append a future version with a new name and amount. In Commercial drafting compare both values and start dates against the scoped workspace response for the displayed date. An absent current version must stay empty. Never substitute the latest amount. The directory shows contract values, not an invoice or earned amount.

Find the contract by its earlier name, inspect it by keyboard and return to the selected row. With a filter hiding that row, return should reach the search box. Clear the search to see all loaded records. Confirm search adds no requests or changes to draft fields. Run `test:commercial-drafting-browser` in browser CI and `test:commercial-drafting-journey` against disposable PostgreSQL. If values differ, suspend review, preserve the scoped evidence and restore the previously verified UI. No database rollback is needed.

## Contract term publication reviews

Apply migration 153 with the usual backup and migration gates. Open **Commercial drafting**, inspect the contract, then choose **Load contract term reviews**. Grant `commercial.contract_term_reviews.configure` explicitly to a scoped policy operator. Grant `commercial.contract_term_reviews.decide`, approval view, commercial view and notification access to each named reviewer. Choose a current, worker-linked change owner in the legal entity. Publishing requires the proposing account and role to retain commercial manage, commercial view and notifications access. Existing contracts start with direct publication unless a policy is configured. Policies use UTC dates.

Use the proposal and notice IDs to investigate delivery or replay. Ask proposers to reload after a conflict, role change or uncertain response. A source revision, an expired proposed effective date or a superseded policy requires a fresh proposal. Check the published version ID before starting the separate lifecycle adoption.

For application rollback, keep migration 153, its guard and all history. A previous build cannot publish revisions governed by an active policy. Use the compatible build to resume reviews. If the authorized policy owner approves resuming direct publication, record an effective disabled policy through that build before reverting. Escalate a scheduled policy whose effective date prevents immediate disablement. Preserve pending proposals, decisions, notices, acknowledgement records and published-version links.

## T&M valuation policy publication reviews

Apply migration 154 and open **Load valuation policy reviews** for the governed T&M engagement. A scoped policy operator needs `commercial.tm_policy_reviews.configure`. The configured change owner must hold a current role on an account linked to the engagement's worker owner. Each named reviewer needs existing valuation read access, approvals, notifications and `commercial.tm_policy_reviews.decide`. A proposer keeps the existing publication permissions and notification access.

Compare the proposed currency, rounding, exclusions, ceiling and effective date with the review receipt and prior policy. Check the policy ID selected for the affected work date after publication. Historical valuation records retain their original policy IDs. Resolve uncertain commands by reading the proposal and decision history.

For application rollback, keep migration 154, its guard and review history. Use the compatible build to finish pending approvals. With authorization, record a disabled policy that takes effect before reverting to resume direct publication. The database blocks direct changes while the policy is active. Retain versions, links, notices and read receipts for reconciliation.

### Configure dated exchange rates

Open Organization Profile, select the legal entity and inspect the source currency and rate date. Check the directed pair against the effective organization profile. Record units per source unit, the source reference and reason. Rate history may include earlier base currencies. Only preview a current pair, with explicit decimal places and rounding.

Release the API, shared schemas and editor together. The editor requests `view=inspection` and sends `expectedBaseCurrency`. Legacy callers omitting the expectation still use the server’s effective base but lack the stale-base check. Upgrade those callers before relying on that check.

After a lost reply, use **Check saved rate**. This reads history without writing. Check the audit actor and revision before attributing a matching entry. Only use **Retry original request** when offered. It reuses the request ID and inputs. If the base or revision differs, reconcile against the audit trail, then choose **Discard and inspect latest rate**. Confirm the effective pair and source before entering another change. If access is denied, verify the active role and legal entity before returning.

Check that profile reload and workspace departure include changed rate fields and that a stale conversion preview leaves those edits visible with saving disabled. A rate-only discard preserves profile edits. Scope changes clear local entries. Before reverting the editor, finish pending saves and reconcile uncertain submissions. Restore the rate panel and profile departure components together. No local draft store or migration is required.

Check keyboard focus in Organization Profile. With an unsaved rate, open the discard review. Escape must return to **Discard edits**. Confirming must return to **Source currency**. Immediately edit the organization name after confirming. The next keystroke must stay in that field. Restoring every changed field to its saved value removes the exit warning. Leaving any profile edits must keep the warning active. Run `npm run test:organization-profile-browser` against the compiled browser fixtures.

Migration 233 adds exchange-rate history and requires no data backfill. To roll back the application, keep the table and its audit records. Restore the previous application using its matching package and database recovery procedure if its migration manifest cannot accept a later ledger.


### Retain an organization-base T&M valuation

Inspect a retained T&M calculation, select Inspect base currency, then review the rate effective on its work date. Select decimal places and rounding and record the reason. WorkOS rounds billable value and cost independently after translation and subtracts the two rounded results to obtain margin. Each revision retains its source valuation and the exchange-rate revision. If rate settings or the valuation history change before save, inspect again. After a save with an unconfirmed outcome, Retry original save retrieves the original receipt when the save committed.

A new revision requires the financial periods covering the work date to allow valuation. Previously retained evidence remains available to users with current access. Migration 234 adds the linked reporting history. To roll back, use the previous compatible application and database recovery procedure. Preserve existing snapshots and their audit records.

To retain period totals in organization base currency, open a retained T&M period and select Inspect base-currency period. Add any missing entry conversions in the valuation workspace, then inspect again. Retain base-currency period saves the complete version. Show retained conversion sources lists each member and its applicable rate. Open previous base-currency report retrieves the preceding revision of that same period. Migration 235 adds a separate period history and requires no backfill.


### Retain a base-currency fixed-fee forecast

Inspect the fixed-fee completion forecast and open Inspect base-currency forecast on the selected version. Check the directed rate for the retained work-through date, choose decimal places and rounding, then record the conversion reason. Both expected revenue and a complete labor cost estimate are required. After an uncertain outcome, retry the original conversion. After a conflict, inspect the dated rate and latest revision again. Migration 236 adds append-only reporting history. Preserve this history along with the original forecast and audit records during application recovery.

If the retained forecast includes approved non-labor costs, the saved base-currency revision shows those costs separately and the margin after estimated labor and retained project costs. Use the work-through date to interpret the approved cost total. The measure excludes future and unapproved costs. Inspect the prior revision to read its original figures. Migration 242 adds this detail to new conversions when the native source has retained approved-cost evidence, with no backfill of existing conversions.

### Retain a base-currency retainer statement

Open the retained statement with retainer review access and inspect its independent approval. Select Inspect base-currency statement to view the rate for the inclusive service-period end. Select decimal places and rounding and record the reporting reason. Recover an uncertain save by retrying the original command. Reopen earlier revisions from the same statement. Migration 237 adds the reporting history and requires no backfill. Keep the statements, approvals, rate revisions and audit records together when restoring from backup.

### Milestone earned value

In **Commercial drafting**, open **Milestone earned value** and select the engagement. Grant **View milestone earned value** to authorized commercial readers. The policy publisher and preparer also need commercial contract management, and the named reviewer needs **Decide milestone earned value** and an active linked worker. Publish a dated policy with currency, evidence and rounding rules. Use a separate worker to submit the acceptance and have the assigned reviewer record a decision. Base-currency policy needs the selected legal entity's exact organization exchange rate for the UTC approval date when currencies differ.

If a pending request has incorrect evidence, reject it with a reason and submit a replacement. If terms or the active policy changed, reload the current policy and submit against the new evidence. A changed worker link also requires a fresh submission. If a lock or missing rate blocks approval, verify the financial period and rate for the decision date before retrying. Confirm the retained decision or reload valuation after an interrupted response. The same request returns its existing receipt.

To correct approved value, select **Reverse valuation** to withdraw the milestone from current totals or **Replace valuation** to calculate it again under the effective policy. Enter a correction reason and evidence reference. The assigned reviewer checks the prior amount and date in **Correction reference** before deciding. If another correction already took effect, reload and submit against the current receipt. A rejected request leaves the current amount available. A duplicate retry retrieves its original receipt.

To suspend new valuations, publish a disabled policy for the appropriate effective date or withdraw the opt-in grants. Retain migrations 238 and 239 and their policy, submission, decision and audit ledgers for historical inspection. Billing eligibility and invoice records follow their existing workflows.


### Billing milestones under amended terms

Apply migration 240. Open milestone billing and select the delivery milestone. The workspace shows the contract version and applicable contract and engagement amendments for that milestone's due date. If the source is unavailable, check that both entities have active lifecycles and that their approved terms for that date agree on the contract version and currency.

If the applicable terms change while a review is pending, cancel that review and submit again against the displayed terms. After approval, inspect the retained review or the invoice line to confirm the original version, amendment references, native amount and decision. For invoice period selection use the eligibility date in the event. For rollback, suspend new milestone billing requests and keep a source-aware application and migration 240 available for existing amended invoice evidence.

### Managed-service base-currency margin

In **Commercial drafting**, select a managed-service engagement, inspect the reporting month and retain the native evidence. Open **Managed-service base-currency margin** on that retained version. The inspection shows the native retention day, rate date, base profile and configured rate. For a month retained after month-end, the rate date is the last calendar day of the month. Otherwise it is the UTC day the native evidence was retained.

Select precision and rounding, enter a reason and retain the base-currency margin. Current engagement-wide worker visibility and managed-service margin recording authority are required. Incomplete native coverage leaves the translated margin and percentage unavailable. A stale rate or revision requires another inspection. Recover an interrupted request with the original command or inspect the latest saved revision before submitting again.

To suspend new conversion writes while preserving reading access, withdraw the managed-service margin recording grant from the affected role. Retain migration 241, the native month versions, the dated rate settings, and the conversion and audit ledgers for historical inspection.

### Review managed-service margin pages

In the managed-service margin portfolio, select the month and choose Show organization-base currency. Inspect the retained conversion and rate revision beside each engagement. The coverage figures span every visible engagement, including rows on later pages. Resolve missing native months, missing conversions or incomplete source evidence to see totals. Each retained base currency has its own total, and thresholds continue to use native margins.

Use a protected copy with over 100 visible engagements. Verify the same coverage on all three pages with the data held constant. Revoke margin access before returning from the third page. Verify the figures disappear and focus moves to Retry previous engagements. Restore access, press Enter without moving focus and compare the second page with the original records. Repeat the refusal in the forward direction and check Retry next engagements. If you move focus outside the report during a request, it should stay there on refusal. A change to any filter must clear the retry and page history. On narrow screens use Space to switch between compact rows and tables. Roll back by restoring the earlier frontend and restarting the inspection from page one.

## Refreshing lifecycle records after drafting

After saving a contract, version or engagement, check its status in the lifecycle panel. Activation still requires separate permission, valid dates and the correct parent version. Term proposals await a decision. Bounded lists may omit records.

If the panel reports changed records, finish or cancel the open edit first. Reloading clears unsaved input and the current inspection. If a command outcome is uncertain, check server history before taking any further action. If a confirmed save is followed by a read failure, use **Reload lifecycle workspace** without resubmitting. For a rollback, restore the previous client and reload this panel manually after each save. Server records and permissions remain in place.

## Check worklog activity choices

At 320, 375, 768 and 1280 CSS pixels, open Week with more than one recorded activity. Check each recorded day and its hours without scrolling sideways. Confirm that editable days still offer their existing actions and that the seven daily totals and week total match after switching views. Check an approved week for read-only values.

Run npm run test:work-category-journey with the disposable local PostgreSQL and Chromium test setup. Verify both permitted capture modes and the saved activity, hours and billing choice after reload. With no capture policy, confirm saved hours remain visible across the week, the detailed view is reachable and new entry and save actions are unavailable.

For a buyer who needs both paid and courtesy support, use the existing work category settings. Choose a buyer-defined activity with the buyer's own label, project context and project-bound billability. Confirm the assignment and contract permit billing. Permit internal delivery or other buyer activities in project context for assigned internal projects, or in the no-client context for unassigned work. Adopt catalog changes only through the authorized effective-dated process. A missing activity may reflect scope, assignment dates or the effective catalog. Do not change historical records to fill the list.

For UI rollback, use Detailed editor or restore the preceding frontend bundle. No database change is required. Unsaved additions are local to the editor until the employee saves or submits the week.
