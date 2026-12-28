# Work Capture and Timesheet Specification

When submission returns HTTP 409 with `WORK_APPROVAL_ACTOR_UNAVAILABLE` or `WORK_APPROVAL_RELATIONSHIP_UNAVAILABLE`, the server has rolled back the attempt. Keep the employee’s entries, current revision and editing controls available in the same authorized workspace. Show how to save a draft and request a routing check. Never save automatically or suggest entering unrelated project hours. A later save still requires server validation. Access changes, stale revisions and uncertain responses retain their existing protections.

Employee self-service links editable saved Friday weeks to work capture. The editor resolves the selected week against the current worker’s scoped timesheets. An unavailable saved week cannot initialize a new draft through that action.

In Capacity and work, employees select 1 to 366 dates inclusive. The summary always shows the server totals for that period. Daily capacity opens in groups of up to seven consecutive dates starting on the selected start date. Changing the group leaves the totals and saved work untouched. A date change clears the previous results. Saved weeks show their own history and any available draft or correction action alongside the current status.

Personal Actions uses the server's Saturday-through-Friday UTC work week. An unsaved current week opens regular work capture. A saved current draft or rejected Friday week links to that exact saved week. Older corrections are paged in descending week order and can show the retained reason to the linked worker. The editor rechecks permission, source state and period rules before accepting a write.

**Governing requirements:** WOS-CORE-003 through WOS-CORE-005; WOS-IAM-003, WOS-IAM-005, WOS-IAM-010; WOS-TIM-001 through WOS-TIM-012; WOS-WKF-005, WOS-WKF-007.

## Outcome

Workers record reviewable daily or weekly work evidence under buyer-configurable assignment, category, timing, comment and evidence policies.

## Reading hours

In Day view, align all seven daily totals across the week. When space is tight, place the date below the weekday for every day. Preserve the full hours and the selected day when the editor resizes. In both views, name controls using the visible assignment or activity, category and applicable billing request. When lines still share a label, show their position in the current view and include it in the control name. Keep notes, evidence and internal identifiers out of the accessible name.

Use the full decimal quantity for weekly, row and visible daily totals. Keep units attached to the value. Let the summary use the space available inside the editor, including when a sidebar is open. At narrow widths, put the row total below the entry fields and keep save and submission controls reachable. Very long quantities may wrap when a single value exceeds the entire available line. Do not round, truncate or hide digits to fit.

## Confirming a draft

A single private Teams request may describe today or yesterday in UTC. Resolve the date once on the server. Decline a relative request that crossed midnight in transit or falls outside the current Saturday-to-Friday week. Preserve exact hours and reject a minute duration that would require rounding. The employee must open the existing short-lived preview, check the dated assignment, category and evidence, and explicitly save or submit through the authorized editor. A chat receipt alone records no work.

For personal missing-time questions compare saved hours on each date with that date’s eligible hours. All saved statuses count once, independently of approved utilization. Extra hours on another day cannot cancel a gap. Do not report gaps from incomplete capacity, restricted projects or a saved total that disagrees with its lines.

If the original Teams line refers to a hidden day, offer to show that date in daily entry only when enabled for this worker. Preserve existing worklog edits and recheck the preview after switching. Keep the detailed weekly grid on Monday through Friday. A hidden, future or inaccessible day must never receive an entry through this shortcut. The employee still chooses whether to add the reviewed line and save.

After the server confirms a whole-week draft, show a single dismissible status beside Save Draft in compact Day and Week views. Keep the total visible. Do not announce success while a write is pending or after a refusal. Retire the confirmation on the next change, including invalid hour text. Switching to the detailed editor keeps its existing notice location. Saving a draft does not submit it for review.

## Leaving an unfinished week

Before following a link, going Back or Forward, or opening another saved week, review unsaved changes on a draft or rejected week. Check the entire Saturday through Friday period, including invalid text on a hidden day. A jump within the same editor preserves edits. Cancellation keeps the local values. Explicit discard retires the editor even on an immediate return. Reopen the week from the server without submitting, resubmitting or altering retained history.

When the server rejects a stale week with `WORK_CAPTURE_WRITE_CONFLICT` (409), the compact editor shows the current worker their local entries across the week as read-only. Distinguish the local total from saved work. Allow review of notes, references and billing choices before discarding. Keep the existing navigation safeguards. Do not retry, merge, persist a new local copy or show this review after an access change, a different error or an uncertain response.

During a save of edited work, keep in-app discard unavailable. If the save needs reconciliation, explain how to check the stored version before retrying. Session invalidation and scope changes clear the editor and any confirmation. Never write private work entries to browser storage for navigation recovery.

## Opening a week

Daily and weekly entry require both the current worker’s week and the applicable activity choices. If these reads remain incomplete after 12 seconds, cancel the outstanding requests, announce the delay and keep editing disabled. **Reload work** starts a fresh check in the current scope. Ignore late results from earlier loads. The deadline applies only to opening the editor. Never retry a save or submission automatically.

## Records and states

A work entry contains worker, date, engagement/project, optional task/ticket/milestone, category, quantity/hours, billability, comment, evidence link, source and provenance. Entries group into a work period/timesheet with Draft, Submitted, Approved, Rejected/Correction Required, Reopened and Locked states.

## Modes and policy

- Weekly grid and daily entry are v1 modes.
- Configurable increments, daily/weekly limits, overtime, deadlines and grace periods.
- Categories distinguish billable client, non-billable client, internal, pre-sales, training, administration and buyer-defined work. Leave/absence may appear as read-only availability/calendar context but is not a productive work entry, is never billable and needs no client engagement/project.
- Future dates, assignment/contract dates and period states are server validated.
- Imported and manual entries use deterministic duplicate/source keys.

A timer is optional and may only create Draft reviewable entries.

## Submission and correction

When opening a returned week directly in the compact editor, prefer Week if enabled. Reloading the same returned week preserves an allowed view and the selected day in Day. Always recheck the server's enabled modes.

Returning a week keeps the employee's chosen editor. In the compact editor, show the feedback above Day or Week. Day shows the entry count on each date. **Jump to hours in this view** groups shortcuts by the visible assignment or activity and links each date to the corresponding input. Grouping must preserve individual entries, including separate notes, categories, sources and billing choices. Source-linked hours stay read-only. The employee can switch to the detailed editor without losing unsaved changes. **Review week** includes every day before resubmission.

Show the return reason before submission history. In daily mode, show all seven dates and the number of entries with hour shortcuts for each date. Keep the chosen day in sync with Work date. Selecting another date must never save, submit, discard hidden edits or change the enabled modes. Never infer a target day from the reviewer's free text.

When a week is returned with feedback, show the reason alongside shortcuts to populated hours in the current view. Identify each by day, date, work context and visible entry number. Moving focus must preserve unsubmitted edits, read-only fields, hidden entries and the selected mode. The reviewer returns the week as a whole. A shortcut does not imply a finding against that individual entry.

Submission validates all entries atomically and creates the required approval. Rejection reasons are visible. Correction preserves prior submissions/decisions; locked-period changes require protected reopen policy and audit.

## Reviewing a saved week

For a submitted or approved week, Day and Week show hours as text. The current capture policy still determines which views are available. Without a mode, the employee can review the weekly summary. Week details shows all seven daily totals and dated entries, even from Day. Keep distinct notes, references, evidence links, sources, recorded classifications and billing requests separate. Include preserved entries in totals and identify them separately. Viewing these records does not start an edit or submit work. Retained submission history remains a separate explicit request.

## Utilization

Actual utilization uses approved productive work and configured inclusion rules divided by effective available capacity. Approved leave/holidays reduce availability exactly once and never enter the numerator; Draft, rejected, absence-reference or otherwise excluded categories do not silently count.

## Authorization and audit

Workers edit only authorized own Draft/Correction records. Managers/approvers view/decide scoped periods through permissions and relationships. Imports identify source/batch. All state, correction and exception transitions are audited.

## Acceptance cases

Positive:

- Enter weekly and daily work across assigned projects and permitted categories.
- Submit, reject with reason, correct and approve while preserving history.
- Import external worklogs idempotently with row results.

Negative:

- Out-of-scope worker/project, future/locked date, invalid increment, excess limit and missing required evidence are rejected.
- A user cannot approve their own work where separation policy forbids it.
- Client-supplied billability/status/organization cannot bypass server policy.
- Duplicate imported or manual/source-linked work is blocked or deterministically flagged.

## Migration and rollback

Historical timesheets remain readable and map to neutral work periods/entries. State and approval evidence are reconciled. Compatibility paths remain until role journeys and utilization totals match; rollback does not delete migrated history.

## Assignment and activity selection

On a narrow screen, Week groups dated hours under the assignment or activity. It shows the subtotal for each group and the seven daily totals without horizontal scrolling. The same fields and permissions apply in the wide grid.

Day and Week share one draft. Add time lists assignments by their actual names and codes. The employee chooses an activity separately from the active catalog for the dates, work context and assignment. An assignment name never determines the activity or billing request. An internal project can use any permitted activity. Client support may be requested as billable or left unbilled when a buyer-defined project activity permits that choice. Work without an assignment cannot request billing.

Weekly additions preview the affected days and hours before changing the draft. Incompatible dates must be entered separately. Different notes, references, categories and billing choices stay distinct. The detailed editor remains available for source identity, evidence, reassignment and correction. The server rechecks dates, eligibility, category and billing constraints on save.
