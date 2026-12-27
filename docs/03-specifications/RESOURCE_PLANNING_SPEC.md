# Resource Planning Specification

**Governing requirements:** WOS-CORE-003 through WOS-CORE-005; WOS-WKF-001 through WOS-WKF-008; WOS-RES-001 through WOS-RES-009; WOS-TIM-010.

## Outcome

Authorized planners understand effective capacity, availability, demand, assignments, utilization, bench, overload and roll-off without rewriting historical work or financial results.

## Workforce and capacity

Workers include type/status, organization structure, manager, dates, utilization eligibility and effective capacity profiles. Working calendars, holidays and approved leave reduce availability exactly once; absence is not productive/billable work and is excluded from the actual-utilization numerator. Skills/certifications support deterministic filtering and demand matching.

## Demand and assignment

Demand records define engagement/project, role/skill, date range, required percentage/hours and status. Assignments link worker, demand/project, role, percentage/planned hours, dates, billability, treatment and status.

WOS-RES-004 uses available capacity after approved leave for converting percentages to hours and weighting fixed totals across dates. The live percentage forecast shows planned hours for each checkpoint. Its retained native-percentage exports preserve the original observations.

Assignment dates and overlap are server validated. Warning/block thresholds are configurable. Material changes may create approval records.

For WOS-RES-004, distribute a fixed hours total over the full assignment range using each day's available capacity after approved leave. Zero-capacity days receive zero. If capacity is unknown, or the whole range has zero capacity for a positive total, the distribution is unavailable. Round cumulative shares half-up to six decimal hours or the submitted total's precision, whichever is finer. Daily shares sum to the submitted total. Live forecast checkpoints recalculate those shares over the original assignment dates when capacity changes. Save the original unit and exact total in the assignment version. At save or approval, use the full range’s available hours to calculate the percentage used by existing overlap rules. Round this compatibility value upward to twelve decimal places.

## Utilization

In production planning, annual available hours sum daily capacity for the calendar year of the report date. Each worker percentage uses their scheduled hours for that year. The portfolio percentage averages worker percentages when every worker has complete evidence and a positive denominator. The workforce command center requires complete worker hours before displaying their sum.

- Planned: effective assignment load divided by effective capacity.
- Actual: approved included work divided by effective available capacity.
- Forecast: future approved/planned assignments over configured horizons.

Employee self-service shows current planned load for the UTC date from the server. It uses the same effective capacity, dated project authority and fixed-hours distribution as planning. If a required source is unavailable in the worker scope, the combined load is unavailable. Eligible capacity of zero has no utilization percentage. Assignment cards display the original unit.

Reports identify bench, underload, overload, unstaffed demand and roll-off using explicit thresholds and as-of dates.

A verified personal Teams conversation can show the worker's own remaining capacity for today or tomorrow in UTC. A question about adding hours compares the exact hypothetical planned total with eligible hours for that date. It shows the expected load and remaining or excess hours. Missing scoped inputs and nonpositive capacity prevent a fit decision. The answer grants no authority, checks no particular meeting slot and creates no booking or work entry.

For a private question about fitting a task into a plan, “this week” covers the server's UTC date through the current Friday. “The next seven days” includes today and the next six dates. Use the employee's scoped effective planned load and eligible capacity, preserving fixed-hour distribution over the whole assignment. Withhold the comparison if any required input is missing. Count only positive daily headroom. Prefer the earliest day that can absorb the request. Otherwise show a conditional split in date order or the exact shortfall. State that calendar slots were not checked. The reply creates no reservation or work entry.

For an employee extension preview resolve one current active assignment, using an exact project code when supplied. Model one to four additional weeks in memory using the original percentage or the fixed total distributed over the extended term. Check scoped assignments, project dates and capacity. Show the change on the added dates and flag daily overloads. Preserve every saved assignment, approval and historical record.

Authorized planners may request next week's availability for an exact skill and a positive amount up to 168 hours. Search active workers in the caller's organization, legal entity and relationship scope. Require current capability evidence and all seven scoped daily loads. Exclude overloads and unknown coverage. Suggest a chronological distribution, ordered by remaining hours on each bounded page. This does not decide proficiency, approvals or assignment eligibility.

An employee who enables the existing utilization alerts receives exact overload warnings through six days after today in UTC. Keep low-load checks to today and tomorrow. Suppress later warnings if the range is incomplete and keep the individual checks independent. Send at most one optional daily message and stay quiet on an ineligible day.

## Lifecycle and history

Worker exit, assignment end and project closure identify dependencies. Ending/editing an assignment does not rewrite approved work, utilization history or commercial snapshots.

## Authorization and confidentiality

Planners receive organization/legal-entity and relationship scope. Worker personal fields, cost rates and margin are excluded unless separately permitted. Employee self-service exposes only own authorized projections.

## Acceptance cases

Positive:

- Calculate part-time/leave-adjusted capacity and overlapping assignments while proving leave is not double counted or treated as productive work.
- Show future roll-off, bench and demand gaps for a scoped manager.
- Approve a material assignment change and preserve prior version.

Negative:

- Out-of-scope worker/project allocation is denied.
- Client-supplied load/capacity cannot override server calculation.
- Assignment outside project dates or over blocking threshold fails without approved exception.
- Governance/non-eligible workers are not silently included in utilization denominator.

## Migration and rollback

Existing workers/allocations migrate to effective capacity/assignment records with reconciled counts and utilization fixtures. Compatibility reports remain until planned/actual/forecast parity is proven.
For WOS-RES-004 the live worker forecast sums eligible planned hours across all dates in the selected period and divides by eligible capacity after approved leave. Fixed-hour totals use available capacity across the entire assignment date range. Missing authority or a zero denominator leaves the percentage unavailable.
