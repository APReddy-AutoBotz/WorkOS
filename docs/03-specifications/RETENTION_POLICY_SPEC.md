# Record retention policy

**Governing requirements** WOS-GOV-001 through WOS-GOV-003, WOS-CORE-005 and WOS-NFR-PRV-003/004.

## Policy scope and authority

WorkOS records retention separately for work records, audit records, integration events, notifications and generated exports. The deployment baseline applies to deployment evidence and supplies the minimum for legal entities. Evidence without a reliable legal entity remains under the deployment baseline.

An active administrator with the deployment retention permission publishes buyer-wide rules. A holder of the legal entity retention permission publishes for their selected authorized legal entity. The API derives scope, actor, active role and operation from the authenticated request. The legal entity view exposes the effective review result and deployment revision while retaining deployment decision details in the deployment workspace.

## Effective review

Each category records a positive minimum number of UTC calendar days or indefinite retention, with an optional active legal hold reference. A legal entity can increase the minimum or retain indefinitely. When rules overlap, the longest minimum applies, indefinite retention takes priority over a finite duration and a hold from either scope suppresses the review cutoff. With a finite unheld rule, the server reports the UTC date before which records can be reviewed. Without a configured rule, the category remains unconfigured and yields no cutoff.

Retention review compares the governed record or artifact date with the cutoff. Buyer maintenance uses the effective rule together with the buyer’s record-level holds, provenance and financial obligations. Destructive maintenance requires protected authority, a separate approved operation and a retained record of that operation.

## Publication and evidence

Publishing requires the inspected revision and the reason or buyer decision reference. PostgreSQL retains each revision and requires matching before-and-after audit evidence in the same transaction. Exact replay returns the original receipt, and a competing revision requires a fresh inspection. The workspace shows the effective review and the most recent policy revisions. Migration 225 adds the version ledger and permissions. [Operations](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#configure-record-retention) · [Verification](../../tests/retention-policy-journey.mjs)
