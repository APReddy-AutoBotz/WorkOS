# Organization and Setup Specification

After the server acknowledges sign-out, send an account-free notice to other tabs on the same origin. Each listening tab with a bearer checks its own identity without the browser cookie. A page restored from browser memory repeats that check. Only a current 401 can retire that tab through this path. Preserve independent sessions, ignore stale refusals and do not send a second logout or save a draft. A notice cannot grant access or choose a workspace.

On a current session expiry (HTTP 401), clear the tab’s stored profile, access token and workspace selection before returning to sign-in. A delayed refusal from an earlier session or workspace must leave its replacement intact. A denied workspace choice (HTTP 403) keeps the requested workspace closed and permits a fresh access check.

In the scoped workforce directory, selecting a worker changes the list and count to visible direct reports. A zero count describes the authorized view only. A dated worker type starts with the UTC day of the server observation. The administrator can choose another effective date. The server validates the date, authority and assignment history. A verified write receipt survives the follow-up directory read, including a failed read. Clear the confirmation when leaving the selection or changing access context.

Deployment settings saves record the values in effect immediately before the change. A successful save returns its own committed values, including when another authorized request updates the settings concurrently.

**Governing requirements:** WOS-CORE-001, WOS-CORE-002, WOS-CORE-005 through WOS-CORE-007; WOS-ORG-001 through WOS-ORG-010; WOS-IAM-004 through WOS-IAM-007; WOS-GOV-005.

## Outcome

A new buyer configures organizational ownership, structure, brand, terminology, calendars, periods, roles and readiness without changing feature code.

## Domain records

- Organization profile and effective configuration version.
- Legal entities with currency, optional legal identifiers, address, dates and status.
- Business units, departments, cost centres, practices, locations and regions.
- Reporting and operational ownership relationships independent of user-facing titles.
- Brand assets/tokens and terminology registry.
- Working calendars and reporting periods.
- Feature release configuration and setup-readiness checklist.

All primary records are organization owned. Dependency-safe retirement replaces destructive deletion.

## Configuration behavior

An organization label refresh within the current session must preserve the unsaved work capture mode selection and keyboard focus. Changing identity or scope still invalidates the previous workspace.

Organization and legal entity profiles use UTC calendar dates for publication, scope selection and readiness. Publishing a future version preserves the current name and authority. A correction effective today updates current authority, even when the database session and API host are on different local dates. An explicit as-of read can preview a scheduled version without changing current access.

- Canonical keys remain stable; display labels and help text are configurable.
- Brand/terminology changes are previewed, validated, versioned and audited.
- Calendar precedence is explicit: worker override/group, legal entity, country, organization default.
- Period state supports Open, Submission Closed, Approval Closed and Financially Locked.
- Feature activation records environment, owner, evidence and timestamp.

### Organization profile save and verification

A successful profile response must match the selected organization, immutable code, editable metadata, submitted branding and effective date. The editor compares each field after the same whitespace trimming as the server. Week start zero means Sunday. Omitting all brand overrides and returning an empty set are equivalent. Calendar dates can use the legacy UTC-midnight representation, provided the day exists.

After an uncertain write, keep the submitted values read-only in the current session. A settings administrator can check the submitted effective date using a scoped profile read. A different result lists changed field names and leaves the submission locked. A matching result can refresh independent setup readiness, but only the audit history identifies the writer. Never repeat the update automatically. Discarding opens the profile effective today. An access denial or a scope change retires the submitted details.

The editor tracks exact changes to profile fields and brand overrides against the most recent verified profile. Restoring all values clears the warning. A reload of the current profile requires confirmation while changes or an unresolved submission remain. The confirmation lists affected fields without displaying the submitted values. Cancelling preserves the draft.

Application navigation, including Back, requires a decision for unsaved profile changes, a pending save or a submission awaiting verification. Leaving retires the editor and prevents late responses from restoring its state. A browser reload or tab close requests the native warning when supported after interaction. Sign-out and scope or access loss always take priority. Nothing is submitted or persisted locally on exit.

## Guided setup

After verifying organization setup access, Administration reads the saved worklog entry modes for the same legal entity. Show an explicit setup action if no version exists. A failed or denied read must never be treated as an empty configuration. Keep entry modes separate from the server checklist count. Only an explicit save in the mode editor may change the configuration.

Readiness is server-derived from completed records and validated provider/configuration state, not client checkboxes. Sections include organization, legal entity, calendars/periods, roles/initial users, identity, imports, commercial defaults, notifications and production controls.

## Authorization and audit

If Administration cannot load governance settings, **Retry loading settings** checks service availability again for the current session and scope. Keep business rules unavailable until both the service check and the settings read succeed. Retrying the initial load must never submit settings.

The initial chooser and header verify the organization and legal entity together against a current server response. Only the active selection for the initiating session can replace the stored pair. Each workspace list request has a 12-second deadline, including the response body. Show selection instructions only when choices are available. A failed or timed-out choice at sign-in offers a new access check. A failed header switch offers an explicit reload, preserving the earlier stored selection for revalidation unless the session has expired. Neither path replays a write or resumes an invalidated export. Separately designated audit readers retain their existing scope-free read path.

Organization configuration, legal entities, permission templates and release settings use separate protected permissions. Reads/writes are organization scoped. Audit captures actor, active role, prior/new version and reason for high-risk changes.

Deployment notification templates use the event type and channel as their record key. Scoped notification preferences use the resolved worker and event type. Saves record the persisted row immediately before and after the change in the same transaction as the setting. An update through the record key records an update even when the caller omits the row ID. A failed audit write rolls back the setting.

### Deployment catalog removals

WOS-CORE-003/005 and WOS-NFR-DAT-005. In Administration, removing a shared department, country, industry, job role or regional owner requires the same active record shown for review. The versioned list and removal endpoints require `settings.manage`. The server checks the record version, name and any displayed department or region while holding the row lock. A change requires another review, even if the name has since been restored. Dependency checks, audit ownership and deployment scope stay in force.

An interrupted response requires a read of the active list and a check of the audit history. The client never resubmits a removal automatically. The unversioned compatibility routes retain their existing contracts. These shared lists are separate from effective-dated organization setup nodes.

### Deployment business rules

The administration form edits the standard week, three utilization thresholds, over-allocation blocking and demo submission mode. These rules apply across the deployment. A form save never sends currency or the separate timesheet limit. The actor, active role and selected organization and legal entity must stay current throughout the edit.

A blank numeric field remains empty through editing and comparison. Both save controls require valid values. An explicit zero is valid for a threshold. The over-allocation trigger and balanced floor accept 0–300%, the bench threshold accepts 0–100% and expected weekly hours accept 1–168. Fractions are allowed. A blank that replaces a submitted value while a save is in flight appears as **Not entered** during recovery. Keeping that draft requires entering a value before the next save.

The native percentage forecast requires the bench threshold to be at or below the balanced floor and the floor to be at or below the over-allocation trigger. A warning explains the effect of an inverted range without changing the settings contract. The separate over-allocation switch checks overlapping active assignments against 100%.

The form sends the original six values as `expected` and the proposed six as `changes` to `POST /api/settings`. After obtaining the writer lock the server verifies identity, scope and permission again and compares the effective values. Unset switches read as off. A changed baseline returns 409 without changing settings or recording a successful mutation. The existing flat request format remains available for compatibility and has no comparison against a previously read version.

Success requires a complete response matching the submitted values. On conflict or uncertain outcome, read current rules without replaying the write. Keep newer edits, compare changed values and require a choice when both parties changed the same field differently. Merging only updates the draft. A further save uses the reviewed baseline.

While the same administrator and scope own the form, a browser reload or tab close requests the native exit warning for changed values, an in-flight save or an unresolved comparison. Cancelling an exit keeps the live form. A verified baseline with no remaining edits releases the warning. The form stores no local copy and never sends a save on exit. Browser support and prior user interaction determine whether a prompt appears.

An in-app route change while the business rules form has unsaved edits, a pending save or an unresolved comparison requires a departure decision. This includes tools, sidebar links, workspace search and Back or Forward between app routes. The administrator can keep editing or discard the local draft and continue. Changing sections on the same page preserves the draft. Leaving never submits a save and cannot cancel a request already sent. Confirmed departure retires the draft even if the administrator immediately returns. Sign-out, session expiry, access denial and scope invalidation take priority.

A scope switch request immediately pauses business rule editing. If the active scope stays the same, the separate financial period controls can inspect it again after clearing any open transition review. A completed switch invalidates the old administration view.

### Overlapping reporting periods

Inspection explains valuation restrictions for the selected date. A weekly period must cover that date. Any covering weekly, monthly or fiscal period in Planned, Financially Locked or Closed blocks valuation. The reopening review identifies restrictions that would remain after changing only the selected period to Approval Closed. Work entry and approval decisions stay closed in that period. The preview uses inspected data and confirmed changes. It cannot authorize valuation or predict coverage for other dates.

### Financial period departure

Administration uses one departure decision for business rules and financial periods. An unsent transition reason, pending lock, reopening or closure, and an unresolved period comparison request a native browser exit warning and an in-app review before leaving the page. The period confirmation remains the only dialog during transition review. Section links stay on the same page. Choosing to stay keeps the reason or comparison. Leaving clears local information without submitting, cancelling or retrying a transition.

A verified transition or an explicit return from comparison releases period protection. A scope change retires the old period. If the switch is abandoned and the administrator inspects again, new period changes have their own protection even while business rules are paused. Session invalidation, sign-out and denial take priority.

### Employee profile edits

Quick Edit and the employee profile form submit only profile data. They omit Entra and Teams identifiers even when the directory returned them. An omitted identifier in an employee save preserves the current stored value, including a change made after the form opened. Explicit link management retains its own authorization and audit requirements. Clearing a sign-in link and revoking existing sessions are separate operations.

Older browsers sent both hidden identifiers on every profile save. For an existing employee, `POST /api/employees` refuses a request containing both `entra_object_id` and `teams_user_id`, including nulls, with HTTP 409 `EMPLOYEE_PROFILE_RELOAD_REQUIRED` unless the caller explicitly sets `provider_link_intent` to `manage`. A combined update requires current security administrator authority. The intent grants no permissions. Entra changes still require identity integration authority and module release. New employees, single-provider updates and imports retain their existing contracts. This check detects the old request format and does not compare revisions of other profile fields.

**Concurrent profile edits.** Quick Edit and the detail editor keep the employee code fixed and send the directory's `profile_revision` as `expected_profile_revision` to `POST /api/employees/profile`. This update requires employee management permission and a valid revision (400 if missing or malformed). It cannot create a worker. The API checks the current scoped employee and director assignments under the employee lock before writing. A mismatch or unavailable record returns HTTP 409 `EMPLOYEE_PROFILE_CHANGED` without changing the record. The revision excludes independently managed provider links, timestamps and calculated metrics. It grants no access.

If the directory has no revision or the API lacks the conditional route, the form retains the draft and explains that editing is unavailable. It never retries on `POST /api/employees`. That endpoint retains existing creation, integration and legacy update behavior.

Review latest reloads the directory. Separate edits carry forward for review. Changes to the same field or related controls require an explicit choice to discard the draft and reload, or cancel. A changed employee code or employment status always requires that choice. Reviewing or discarding never saves. A subsequent save checks the latest revision again.

Reporting choices come from the scoped directory and profile catalogs. While these load, reporting controls and saving are disabled. A failed lookup keeps the draft available for retry. Retry refreshes choices only and never advances the profile revision. An unavailable current assignment must be distinguishable from an unassigned worker.

### Access review

Permission Settings previews one directly assigned role for an active account in the selected legal entity. The server resolves that role and individual grants using the session permission resolver. An organization audit grant appears only in the organization that holds it. Entra group roles are resolved at sign-in. The preview describes effective permission keys. Data relationships and workflow rules still govern individual records.

Access Preview verifies the account, selected role, organization and legal entity in each response. The server returns a separate list of registered keys for preview, including commercial permissions outside the editable role matrix. Only distinct, registered keys can be displayed. Refreshing or changing selection hides the previous list until verification completes. A failed or inconsistent read offers a read-only retry. The preview cannot grant permissions or substitute for authorization on a record.

For time and materials reconciliation, the verified preview counts the six required view permissions and shows report export separately. It identifies missing views and explains when adding them could enable CSV downloads. Changes to any of these seven permissions prompt a reminder to check both role defaults and individual grants. The summary covers the selected role and account only. It does not establish scope, other engagement model access, invoice delivery rights or approval authority.

The role matrix supports module and text filters. On narrow screens the administrator selects one role to keep the permission and its switch together. Review the selected role or account, permission key, impact, acting administrator and current scope before confirming a change. Role defaults affect the deployment. Individual grants are additive. Organization audit designations apply only to the selected organization. Closing the review or pressing Escape submits nothing.

For WOS-IAM-003/004/005/006/007 the commercial matrix and individual grant selector use the API's editable list. Additional commercial permissions require explicit inclusion in the server list and an unprotected Commercial registration in PostgreSQL. A new database entry alone grants nothing. The server checks the registration under lock on each edit. Effective access can include registered keys outside the editable list. These remain visible in Access Preview. A permission does not satisfy any separate approval, separation of duties or record scope check.

Permission Settings binds the review and requests to the original session, active role and scope. A change of context invalidates the review. The server remains responsible for authorization and audit. If acknowledgement is interrupted, reload current settings or organization auditors without repeating the write. When that read fails, the affected controls stay unavailable until a successful reload.

Signed-in users with an API session can choose **Refresh my access** from the account menu. Normal workspace departure checks run first. The application checks the current account and active role with the server, updates only the permission list for that role and returns home. It retains the original credentials, expiry and selected scope. A changed context or an inconsistent identity cannot replace the session. An unavailable read offers a retry. The server enforces authorization independently of menu visibility. Changes to Entra group membership require a new sign-in.

## API/data rules

- IDs in commands are verified against session organization.
- Scoped unique constraints apply to codes/names where required.
- Effective configuration used by historical snapshots remains resolvable.
- Assets are size/type validated and never execute active content.

## Acceptance cases

Positive:

- Create a buyer organization with two legal entities and distinct calendars/currencies.
- Rename user-facing worker/project/worklog terms and update covered UI/report/email surfaces.
- Retire an unused catalog node and preserve history.

Negative:

- Cross-organization read/write and request-supplied organization override are denied.
- A catalog with active dependencies cannot be retired without controlled reassignment.
- Invalid color contrast/asset or unknown canonical terminology key is rejected.
- A financially locked period cannot be reopened without protected authority and reason.

## Migration and rollback

WOS-02 migrates imported records to a deterministic default organization/legal entity and reconciles counts/relationships. Rollback before data use may remove the foundation; after dependent data exists, use forward migrations and preserve ownership history.

## Protected setup read contract

Administrative context, organization/legal profiles, catalogs, calendars/holidays, periods and readiness require settings.manage. Organization-scoped runtime terminology remains available to authenticated roles. Lifecycle history requires employees.view and current worker relationship scope at data retrieval; return only lifecycle identifiers/ownership/dates/status and a status-only snapshot, not raw employee snapshots, actor identity or free-text reasons. Exit-impact dependency inspection is a lifecycle operator capability requiring employees.manage and worker scope. Neither endpoint changes source records or grants financial/approval authority.

Explicit asOf query input must be one valid ISO date; this applies even when supplied to a mutation. Unexpected asynchronous failures use sanitized errors and preserve the API process and versioned correlation contract.
