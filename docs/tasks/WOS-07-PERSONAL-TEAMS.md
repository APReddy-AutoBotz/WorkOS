# Private Teams assistant

This optional WOS-07 integration is for one buyer, one Microsoft public-cloud tenant and one single-tenant bot. It runs inside the API and uses PostgreSQL. It adds no model calls, Graph read permissions, separate worker service or message broker. Existing hosting, Microsoft services, administration, database and network costs still apply. The existing Graph activity-feed adapter and mandatory notices operate independently.

## Employee guide

Install the approved app in personal scope. Open a private chat and send one message at a time.

| Send | Result |
| --- | --- |
| `my utilization`, `Explain my utilization` or `How is my utilisation calculated?` | See the dates, approved hours, hours included or excluded by category, any hours awaiting verification and eligible capacity for the latest completed approved week. |
| `my plan today` or `my plan tomorrow` | UTC date, planned and eligible hours, planned percentage and the exact hours remaining or over capacity. |
| `How many hours do I have left today?` | Your unallocated daily capacity after existing assignments. |
| `When can I fit six hours this week?` | The earliest date with enough room, a possible split across days or the exact shortfall through Friday. |
| `Show my capacity over the next seven days` | The dates with remaining hours, starting today. |
| `Can I take on 2.5 hours tomorrow?` or `What if I add two hours today?` | See whether the additional hours fit, your projected planned load and any shortfall. This question never books time. |
| `what’s pending?` | Current Friday-ending week status, saved hours and number of returned weeks. |
| `my daily check` or `What needs my attention today?` | Preview both optional checks now and see which ones are on. Your preferences and next scheduled check stay unchanged. |
| `log Mon 4h on AT1 #AT-42` or `log Tue 2h internal` | A link to review one line for the current week. Open within 15 minutes. Check the day, choose required categories and complete evidence. Add to the editor, then save or submit explicitly. |
| `I worked 90 minutes on AT1 today #AT-42` or `log yesterday 1.5h internal` | Review a dated line using the server's UTC work week. The reply confirms the date and hours. Nothing is booked automatically. |
| `follow ups on` or `follow ups off` | Change the optional reminder for unfinished work. |
| `alerts on` or `alerts off` | Change the optional planned utilization warnings. |
| `stop` | Turn off both optional checks and clear the saved delivery address. Mandatory notifications continue. |

Use a project code when possible. Send no client details, notes or secrets. The assistant accepts bounded English commands in personal chats only. An unsupported message displays help. A review link carries an opaque ID. It confers no access. Choose the linked Employee account and scope when prompted. If the week changes, access is revoked, or the link expires, send a new message. A repeated review still requires the editor's duplicate, assignment, approval and lock checks.

### Preview an assignment extension

Ask `What if I extend AT1 by two weeks?` using your exact project code. With only one current assignment, try `What happens if this assignment is extended by two weeks?`. Use one to four weeks. If several assignments share that code, review them in Planning. No change is submitted or saved.

The comparison covers the added dates starting the day after the current end date. A percentage continues against available capacity. A fixed total stays constant and the preview redistributes it across the full extended term. The message shows projected utilization, the number of overloaded dates, newly overloaded dates and the first conflict. This is a capacity check. Project admission, overlap policy and any approvals still apply to a real change.

Test a percentage with a future conflict, a fixed total, restricted project data, ambiguous choices and an extension beyond project dates. Compare assignment records before and after. To withdraw the preview restore the earlier API.

### Explain a change in utilization

Ask `Why did my utilization drop compared with last week?` or `Compare my utilization week over week`. The reply checks the two most recent Friday endings through today in UTC. It shows the actual direction, even if the question assumed a drop. Missing approvals, incomplete evidence and zero capacity prevent a comparison. Use `Explain my utilization` for the latest approved week alone.

Test 14 included hours against 28 then 56 eligible hours. That is a change from 50% to 25%, down 25 percentage points with unchanged work. Check that a missing approval prevents comparison and that no week is skipped. Restore the previous API to withdraw this command.

### Reconcile missing time

Ask `Show my missing hours today`, `How many hours haven't I logged this week?` or `Show my missing hours last week`. This week runs from Saturday through today in UTC, including the full day. Last week is the previous Saturday through Friday. Saved draft, returned, submitted and approved lines all count here. Unsaved changes and Teams previews do not. A gap is a prompt to review recorded work. It creates no obligation to enter hours.

Test 1.5 saved hours against 4 eligible hours for a 2.5-hour gap. Check a full day of leave and an inconsistent saved total. A restricted project must suppress figures. Use the worklog link to check the dates. Saving still requires the existing controls. Restore the previous API to withdraw this question.

### Find someone for next week

Ask `Who can accommodate 16 hours of Testing next week?` or open Planning. The personal bot returns a link with the proposed hours and skill in its fragment. Never include personal or confidential information in a skill label. An authorized planner reviews the exact, case-sensitive label and presses **Check availability**. The link grants no rights. Names and results stay in Planning.

The next work week runs Saturday through Friday UTC. Each page checks up to eight current profiles. **Check next group** continues even when no one qualifies on the current page. The proposed split assumes divisible work. Check the dates and confirm eligibility separately. No assignments are saved.

Verify a permitted planner with employee, project, allocation and utilization-report access, an unauthorized employee, an exact skill mismatch and a scope change during review. Roll back the web and API builds together.

### Spot upcoming overloads

Send `alerts on` to include the next seven UTC dates in the daily utilization check. Ask `my daily check` to preview it without subscribing. For example, 5 planned hours on a 4-hour day three days from now adds a dated 1-hour excess to the same message. Review the plan with the assignment owner. No assignment changes automatically. Existing subscribers receive the longer outlook. `alerts off` disables it.

Verify a day exactly at capacity, a later overload and an unavailable plan. A missing range suppresses the extended outlook. Existing checks for today and tomorrow still run when authorized. No second delivery is scheduled. Restore the preceding API to roll back.

### Understanding your approved week

Ask `Explain my utilization` in your personal chat. For example, if you have 16.25 approved hours and the saved work categories exclude 2.25 hours, 14 hours count. With 56 eligible hours, utilization is 25%. Billability is a separate decision. For a daily planning question use `my plan today`.

The assistant uses the most recent currently approved week ending on or before today's UTC date. Check the dates in the reply. A measured 0% means there were no included hours against positive eligible capacity. With no eligible hours the percentage does not apply. If evidence is incomplete, check the confirmed totals and ask your administrator to review the dates. If there is no approved week, the reply shows the cutoff date.

### Preparing a work entry in your own words

Start with `log`, `add`, `I worked` or `I spent`. Include **today** or **yesterday** exactly once, the duration, and either `internal` or `on` followed by a single project code. Optionally finish with a short reference such as `#AT-42`. Use the existing weekday form for assignment names with spaces. Enter one line per message.

- Use a positive duration up to 24 hours. Decimal hours allow up to four fractional digits. Whole minutes must convert exactly to decimal hours, so 90 minutes becomes 1.5 hours and 10 minutes prompts a review instead of rounding.
- The server resolves the UTC date at receipt. If the activity crossed midnight UTC, send a fresh request after checking the date. On Saturday, yesterday belongs to the previous Friday-ending week. Open that week in the application. The bot cannot move the entry to a different week.
- Only the converted weekday, hours, work target and optional reference go into the short-lived review. The link expires after 15 minutes. The editor checks the worker, visible day, dated assignment and duplicate entries. Complete any required evidence before choosing whether to save.

To verify, replay the same activity and confirm there is one preview and no new hours. Try an unassigned code and a duplicate entry in the editor. Check that a previous-week request does not produce a link. Reverting the parser and optional menu update needs no migration. Existing normalized previews remain readable until expiry.

### Reviewing a date outside the current view

A Teams link may open when the editor is showing another day. Use **Show** followed by the date in Quick entry to open the requested day. The editor checks the link again. Review the hours, assignment and required category before adding anything. Switching dates keeps your worklog rows and leaves saving to you.

The button appears only for an unedited Teams line when daily entry is enabled. If only the detailed weekly grid is enabled, it shows Monday to Friday. For weekend work, ask your administrator about daily entry. Keep the work on its original date. If the link has expired or access has changed, the editor clears the suggestion.

To verify with a test account, send `log Sat 1.5h internal` in the current work week. In the detailed weekly grid use the keyboard to open Saturday. Verify the date and unchanged hours, then check that a disabled daily mode, an edited line and an expired link cannot open a fresh suggestion through that shortcut. No work should be saved. Roll back by restoring the previous web build. The previous date picker, server rules, preview links and stored records remain compatible.

### Finding room across days

Ask `When can I fit 6 hours this week?` for today through the current Friday in UTC. On Friday this covers today only. Use `When can I fit 6 hours in the next 7 days?` to include today and the following six dates, even across a work-week boundary. For a list of dates with room, ask `my capacity this week`.

The assistant looks for the earliest day with enough unused capacity. If no single day fits, it shows how to distribute the work in date order, assuming it can be split. For example, 2 hours left today and 4 tomorrow can cover a 6-hour request. If the two dates offer only 5 hours combined and every other date is full, the reply reports a 1-hour shortfall.

A day already above capacity contributes no spare hours. Leave, holidays and other zero-capacity dates cannot take new work. The answer uses whole-day totals, including today's full plan. It cannot tell when meetings end or whether you have a continuous block of time. Check your calendar before committing. No assignment, time entry or calendar event is created.

If any required input is unavailable, including a project outside your view, the assistant withholds the comparison for the entire range. Try a single known date or ask your administrator to check coverage. It never names a restricted project or gives a leave reason.

### Checking an extra request

Ask about **today** or **tomorrow** in UTC. Use a positive amount up to 24 hours with up to four decimal places, or spell out one through twelve. For example, with 6 hours planned out of 8 eligible, another 2.5 hours would bring the plan to 106.25%, half an hour over capacity. The comparison uses exact hours before rounding the displayed percentage. Daily capacity cannot tell you whether a specific calendar slot is free.

The answer uses the signed-in worker's dated assignments, calendar and approved leave. Unavailable inputs or zero eligible hours prevent a fit decision. Questions about another person, an unsupported period or an additional action return help. A what-if question records only the usual plan delivery receipt. It cannot change allocations, timesheets, subscriptions or the next daily check.

## Buyer setup

1. Apply migration `243_wos07_personal_teams` using normal deployment tooling. Keep `WORKOS_TEAMS_CHAT=false` until the buyer approves activation. The API returns 404 to chat when disabled.
2. Register a dedicated single-tenant Azure Bot with the Teams channel in the buyer tenant. Set its HTTPS messaging endpoint to the public application origin followed by `/api/integrations/teams/messages`. Preserve the Authorization header and activity body. Do not log credentials or bodies at the ingress. Apply ingress rate and request-size limits. Use Microsoft's [Bot Connector authentication](https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-authentication?view=azure-bot-service-4.0) and [personal proactive messaging](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/send-proactive-messages) guidance.
3. Set the server environment below. Keep secrets in the buyer's secret manager. Restart the API after changes. The server checks configuration at startup when enabled. Keep outbound TLS restricted to Microsoft login, Bot Framework discovery and the public Teams connector. The authenticated service address must be on `smba.trafficmanager.net`. Sovereign clouds and other endpoints are excluded.
4. In the deployment's module releases, enable Teams for the approved organization. Enable Notifications for optional daily checks. Link each pilot employee to exactly one active account, assigned Employee role, current organization and legal entity. The Entra subject and Teams user ID must both be the employee's Entra object ID. The Teams mapping also needs an explicit tenant ID. Do not use an email or the Teams conversation ID. Group-only role grants do not qualify. Verify `employee_workspace.view`, `employees.view`, `projects.view`, `timesheets.submit` and, for subscriptions, `notifications.view`.
5. Build the package below with the buyer's icons, app metadata and legal URLs. Publish through the buyer's approved Teams app process and install for the pilot user. No broad chat history access is requested. Confirm identity with two distinct pilot accounts before wider distribution.

| Server setting | Value |
| --- | --- |
| `APP_URL` | Existing HTTPS application origin |
| `WORKOS_TEAMS_CHAT` | Explicitly set to `true` to enable |
| `TEAMS_TENANT_ID` | Tenant GUID matching the buyer's Entra configuration |
| `TEAMS_BOT_APP_ID` | Bot Microsoft app ID, separate from the Graph activity feed app setting |
| `TEAMS_BOT_SECRET` | Bot credential injected only at runtime |
| `WORKOS_TEAMS_BRIEF_UTC` | Empty for replies only. A value from 0 through 23 is the earliest daily check hour in UTC. Only subscribers are evaluated. |
| `WORKOS_TEAMS_LOW_PERCENT` | Empty disables spare capacity alerts. An integer from 1 through 100 enables a strict below-threshold comparison. Above 100% always qualifies for subscribers. |

### Package for Teams

Use PowerShell 7.2 or newer, a stable Teams package GUID, the bot GUID and buyer-provided PNGs. The outline must be white on transparency. The script uses [manifest v1.20](https://developer.microsoft.com/json-schemas/teams/v1.20/MicrosoftTeams.schema.json), includes personal scope only and refuses to overwrite an existing ZIP. Keep buyer assets and packages outside source control.

```powershell
$package = @{
  PackageId = $packageId
  BotAppId = $botAppId
  Name = $displayName
  Publisher = $publisher
  Website = $publicOrigin
  Privacy = $privacyUrl
  Terms = $termsUrl
  ColorIcon = $color192Path
  OutlineIcon = $outline32Path
  OutputFile = $newZipPath
}
./scripts/New-PersonalTeamsPackage.ps1 @package
```

## Daily operation and limits

### Previewing both checks

A verified employee can send `my daily check` even before opting in or after sending `stop`. The reply shows what both checks would find now, including a link to the highest-priority unfinished week if one qualifies. It also shows which checks are currently enabled for the same account binding. Only enabled checks can send scheduled messages. The preview is available when the daily hour is configured, Notifications is released and the worker has `notifications.view`.

If today's capacity is unknown or zero, the reply explains why checks are suppressed. If only tomorrow lacks usable data, the reply identifies that date separately. A quiet preview covers these optional checks only. It makes no claim about other obligations, protected notices or approvals.

A preview uses a normal inbound `actions` receipt. It never saves a conversation destination, changes subscriptions, claims a scheduled delivery or affects mandatory notices. It reuses the daily rules in the current request without a model, new job or additional provider. To verify, ask before opting in, then after enabling a single option, and again after `stop`. Confirm that the daily receipt count, stored destination, last check date and preference audit do not change when previewing. Revert the preview change and optional menu update to remove it. No migration is required.

### Scheduled delivery

Every minute while enabled the API purges expired previews. With a configured hour, it selects at most 30 due subscriptions per pass. Row locks coordinate replicas. Each worker is checked at most once per UTC day. New subscriptions and changes after a completed check take effect at the next check. Choose an early enough hour to handle the enrolled population. A missed day is skipped. There is no historical catch-up flood.

Checks are quiet without known positive eligible capacity today, including on full leave. For utilization, planned hours for the next seven dates including today come from the same scoped calculation as the employee workspace. Thresholds use exact quantities before rounding. A date with missing, out-of-scope or zero capacity cannot trigger a percentage alert. An alert is a planning signal. It cannot adjust actual utilization, billability or financial evidence.

The digest selects one unfinished week in the last 35 days, including today. It prioritizes returned work, then the oldest qualifying draft or missing week. Only open Friday-ending weekly periods qualify. Missing work requires existing notice evidence. A pending approval, a submitted or approved week, or today's canonical submission notice suppresses a personal follow-up for that week. Enable the existing [submission scheduler](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md) with a governed worker policy and `WORKOS_WORK_PERIOD_NOTICE_AUTOMATION_FROM` for missing-work detection. Existing approval reminders, overdue routing and escalations retain their own policies. No parallel approval decision or control event is created.

## Diagnostics, privacy and rollback

- Integration health shows configuration and scoped delivery issues over the last 24 hours. Inspect receipt state by operation ID and scope. Accepted means the connector accepted the message. It does not establish that the employee read it. Rejected means an explicit client error. Unconfirmed includes ambiguous provider responses. A reservation older than two minutes may indicate an interrupted process. Check credentials, linkage, app installation and outbound connectivity. Never replay an uncertain send automatically. Resolve the issue and ask for a fresh command or allow the next daily evaluation.
- The ledger stores scoped account, employee, binding fingerprint, operation, intent, signal types, delivery state and timestamps. It excludes chat text, provider tokens and reply content. A recognized work line alone is kept separately for up to 15 minutes of access. Physical cleanup resumes when the optional worker runs. Microsoft chat and backups follow buyer retention. Only subscribed users have a saved connector address. Preference changes record before and after flags. Apply buyer retention and access controls to these tables and backups.
- For a pilot, verify a rejected group message, revoked mapping, sign-in, preview, explicit save, duplicate delivery, no alert on full leave, and a single combined message for an eligible worker. Confirm `stop` takes effect before the next check. Rotate the bot secret and verify again. Do not count a mock delivery as tenant acceptance.
- Disable the deployment flag and restart, or revoke the Teams module release for the organization. For a full rollback redeploy the prior build under the normal schema compatibility procedure. Keep the three additive tables and receipts. No saved work requires conversion. Remove the package and revoke the dedicated credential when decommissioning. Clear obsolete preview text and conversation references under the buyer's retention procedure.

### Verify and roll back approved utilization answers

Compare `my utilization` and `Explain my utilization` with the same employee's approved week in the workspace. Verify a week with excluded hours and one with missing category and capacity records. Confirm no percentage appears for the incomplete week. A request for another employee or a particular month should return help. A revoked link should deliver nothing. A repeated activity must yield just one accepted `actual` receipt. No approval, export, subscription or entry should change.

The explanation uses the existing employee query, permissions and receipt. It requires no new model, grant, setting or migration. Existing installations can type either question. To roll back, restore the previous API and web build and the previous menu if updated. The saved work stays unchanged.

### Verify and roll back date suggestions

Compare `my capacity this week` with the employee's known daily plan using an approved synthetic account. Check an exact fit and an amount just above it. Include a fixed-hours assignment extending beyond the last requested day, a day of full leave and a restricted assignment. Verify that only the current account's inbound plan receipt is created. Replay the same activity and confirm no second reply. Subscriptions, scheduling, approvals and time records must remain unchanged.

To withdraw this feature, restore the prior API build and optional command menu. Existing personal installations can type the questions directly. No new credential, permission, model, schedule or migration is needed.

### Rehearse and roll back capacity answers

Use an approved pilot employee with known capacity. Compare `my plan today` with the employee workspace, then try an amount that exactly fills the day and an amount 0.0001 hours larger. Check that only a plan receipt appears for each question and that replay of an activity produces no second response. Verify that a day of full leave yields no percentage or fit recommendation. The current package adds a suggested question. Existing installations can type it directly. Revert the API change and restore the previous package if needed. No new setting, grant, model service or migration is involved.

## Verification

Run `test:personal-teams`, `test:personal-teams-postgres`, `test:work-capture-role-journey`, `test:work-capture-grid`, `test:work-period-notices-postgres`, `test:work-period-notices-journey`, `test:audit-governance` and `test:migrations` through npm alongside standard build, identity and hygiene checks. The channel tests generate ephemeral signing keys and use a synthetic connector. No live Microsoft messages are sent.
