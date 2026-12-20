# Engagement and Contract Specification

**Governing requirements:** WOS-CORE-003 through WOS-CORE-005; WOS-CLI-001 through WOS-CLI-002; WOS-CTR-001 through WOS-CTR-003; WOS-ENG-001 through WOS-ENG-005.

## Outcome

Buyers model client and internal delivery through controlled contracts, engagements, projects/workstreams, POs and milestones across multiple commercial models.

## Domain model

- Client and optional parent/billing hierarchy.
- Contract/SOW owned by client and buyer legal entity.
- Purchase orders with value, currency, dates, status and thresholds.
- Engagement with commercial model, owner, dates, currency, budget and contract.
- Projects/workstreams and milestones under engagement.
- Internal/pre-sales engagement with business-unit/cost-centre ownership and non-billable policy.

## Supported engagement models

Time and materials, fixed fee, milestone, retainer, managed service, internal initiative and pre-sales/non-billable initiative. Shared entities do not assume approved hours are directly invoiceable.

## Lifecycle and versioning

Contracts and material terms use versions/effective dates. Engagement/project status transitions validate dates and dependencies. Closing checks assignments, draft/submitted work, approvals, approved-unbilled lines, milestones, POs, balances and ownership.

A [withdrawn timesheet review](APPROVAL_AND_POLICY_ENGINE_SPEC.md#withdraw-a-pending-timesheet-approval) remains in approval history. Closure checks exclude the instance with a committed withdrawal receipt from pending approvals. A later submission of the same timesheet has its own review. Draft and submitted work, other open approvals and commercial balances remain separate checks.

## Authorization and confidentiality

Client/engagement access is scoped by organization, legal entity and configured ownership/assignment relationships. Contract value, billing terms and POs require commercial permissions; cost/margin remains separately protected.

## API and audit

Commands use optimistic concurrency for high-risk terms. Audit captures before/after, effective date, reason and approval reference. Documents are metadata/controlled links in v1 unless object storage is enabled.

## Acceptance cases

Positive:

- Create a T&M engagement with contract, PO and two projects.
- Create fixed-fee/milestone and retainer engagements without converting every approved hour to an invoice line.
- Create internal and pre-sales engagements with non-billable cost attribution.

Negative:

- Cross-organization/client access is denied.
- Assignment/work dates outside active engagement terms are blocked unless policy exception is approved.
- A contract/project with open work or approved-unbilled value cannot be silently closed/deleted.
- Editing future terms does not change historical approved work/commercial snapshots.

Contract closure inspection includes approved managed-service fixed-period reviews without a retained billing registration. It totals their recorded amounts separately by currency. The reviewer needs current access to the contract and service-period registration in the selected legal entity. Registration may select any eligible engagement on the contract. The recorded approval and these totals are inspection evidence for the contract.

Contract and engagement closure inspection also includes accepted unit receipts that resolve to a current billable charge and have no billing registration. The same server-side source calculation supplies amounts for the registration preview and the closure totals. The reviewer needs current access to the contract and service-unit registration in the selected legal entity. Contract inspection covers the contract's engagements. Engagement inspection covers only the selected engagement. The count measures accepted receipts because each receipt can contain a fractional quantity.

Retainer contract closure inspection includes the latest approved statements with a positive retained charge and no covering billing registration. Superseded statement revisions and overlapping registered periods are excluded. Retainer billing access and contract-wide worker visibility are required. The view withholds totals when approved statements overlap and asks the reviewer to reconcile the dates. Registration separately verifies the current work, terms and responsible engagement.

For a fixed-fee, retainer or managed-service engagement or project, closure inspection displays the corresponding schedule, approved retainer statement or approved fixed-period review as parent-contract evidence. The same contract-level permissions apply. A managed-service project inspection also includes accepted unit receipts in its parent engagement under the service-unit registration permission. Labels identify the scope of each total.

## Migration and rollback

Existing clients/projects migrate to neutral default engagements with preserved IDs/mappings where practical. The migration reconciles counts and dates. Rollback retains compatibility views until migrated records are proven; destructive removal waits for a later release.

## Draft and lifecycle views

After a confirmed contract creation, direct version append or engagement creation, an idle lifecycle panel reads a new scoped snapshot. Activation and version choices must come from that response. A proposal awaiting approval leaves the lifecycle unchanged. Preserve an open editor, inspection, pending command or uncertain outcome and indicate when a refresh is due. Refreshing must never replay a write.
