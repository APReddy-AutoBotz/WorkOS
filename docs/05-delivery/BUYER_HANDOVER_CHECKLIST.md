# WorkOS Buyer Handover Checklist

A handover is complete only when product evidence and buyer-owned environment decisions are both accepted.

## 1. Commercial and source package

- [ ] Exact release tag, source commit, artifact checksums and verified local image ID recorded for both migration and app.
- [ ] Match the candidate archive to the CI run that served the compiled app and verified production readiness, build revision, identity outage and recovery from that image.
- [ ] Licence/assignment scope and excluded third-party components documented separately from technical evidence.
- [ ] Provenance, dependency inventory, third-party notices and SBOM supplied, including the shipped Node.js license and installed Alpine package declarations. Retain the [handover verifier receipt](RELEASE_AND_OPERATIONS_RUNBOOK.md#verifying-the-tested-container) with both inventory checks passing.
- [ ] Changelog, release notes, known limitations and deferred scope supplied.

## 2. Deployment and credentials

- [ ] Buyer-owned hosting, database, domain/TLS and optional object storage identified. Retain separate [PostgreSQL transport checks](RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-postgresql-transport-for-handover) for application and migration settings.
- [ ] Environment variables and secret inventory assigned to owners.
- [ ] Database, session/OIDC, email/collaboration and integration credentials configured without sharing in source.
- [ ] Rotation, revocation and break-glass procedures agreed.
- [ ] Production demo data, shortcuts, fallback and shared accounts disabled.
- [ ] Record the [pilot deployment checks](RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-a-pilot-deployment) against the verified local image, migration and app container IDs. Confirm the named operator recorded the session policy before startup. Retain each approved inventory digest, replica and proxy observation, routing and monitoring decision, and any hold in restricted storage.

## 3. Organization, identity and access

- [ ] Organization/legal entities, currencies, locale, terminology and brand approved.
- [ ] Calendars, periods and feature release settings approved.
- [ ] OIDC/Entra configuration and named production users tested.
- [ ] Role templates, exceptions, protected permissions and effective access reviewed.
- [ ] Joiner/mover/leaver and session-revocation ownership agreed.

## 4. Data and reconciliation

- [ ] Workforce, clients, contracts, engagements/projects and assignments imported through controlled batches.
- [ ] Rejected/duplicate rows resolved and source/batch evidence retained.
- [ ] Record counts, relationships, utilization and data-quality reports reconciled.
- [ ] Commercial terms, rates, costs, budgets and POs approved by authorized owners.
- [ ] Golden vectors and representative revenue/margin/invoice-ready totals reconciled.

Use [Commercial Drafts CSV](../03-specifications/IMPORT_MIGRATION_ONBOARDING_SPEC.md#commercial-drafts-csv) to stage contract terms and engagements. Reconcile saved drafts against the source and record the separate lifecycle decisions and project bindings.

For each legal entity, record the source control totals, batch IDs, schema versions, accepted and rejected counts, and operation IDs. Resolve mapping errors with the source owner. Resubmit a corrected timesheet as a complete worker/week under a new import key. If the outcome of an unchanged apply is uncertain, replay it with the original key. Compare worker, client, project and assignment relationships, approved worklog hours, and the utilization and Data Quality reports for the selected entity. Include the dated source and report totals in the handover evidence.

The WorkOS CI buyer reconciliation journey exercises this sequence with synthetic worker, client, project, assignment and worklog rows in disposable PostgreSQL. It checks a mapping correction, retained batch receipts, utilization and the Data Quality page in Chromium. Record the actual buyer reconciliation results on the candidate selected for pilot use.

## 5. Role UAT

- [ ] Organization administrator.
- [ ] People operations.
- [ ] Resource/delivery manager.
- [ ] Engagement/project manager.
- [ ] Commercial manager.
- [ ] Finance/billing analyst.
- [ ] Approver/team lead.
- [ ] Worker/contractor.
- [ ] Executive reader and auditor.
- [ ] Protected deep links and negative cross-scope cases. Compare the [engineering rehearsal](RELEASE_AND_OPERATIONS_RUNBOOK.md#rehearse-production-role-changes) with actual buyer roles and record each outcome separately. Record named operators and task outcomes independently of the six synthetic role checks.

For the portfolio walkthrough, grant the executive reader the billing reconciliation view permission for each applicable source. The Commercial permission catalog has separate entries for fixed-fee, retainer, managed-service units and managed-service periods. The reader also needs scoped commercial, T&M billing, invoice draft, invoice CSV, employee and notifications view permissions. Compare confirmed charge and credit totals with Finance for each selected source. Grant report export separately when the walkthrough calls for a downloaded report.

For [commercial read access](RELEASE_AND_OPERATIONS_RUNBOOK.md#rehearse-commercial-read-access), compare the active role with the approved direct assignment and explicit grants. Verify denied writes, foreign scope rejection and revocation on the selected build. The synthetic Admin rehearsal leaves the named commercial, finance and auditor sign-offs open.

Run the [non-administrator walkthrough](RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-pilot-invoice-read-access) with the buyer's directly assigned, read-only reviewer. Record the approved access matrix, attempts before and after withdrawal, and the separate Finance and commercial owners. Do not reuse the synthetic grants in a buyer environment.

## 6. Security and privacy

- [ ] Security architecture and threat model reviewed.
- [ ] Findings are resolved, accepted or tracked with owner/date.
- [ ] Approve and publish buyer retention periods and category holds, record the policy revisions, confirm record-level holds, and name the operator for any anonymization, audit export or maintenance. [Retention settings](RELEASE_AND_OPERATIONS_RUNBOOK.md#configure-record-retention)
- [ ] Logging and exports reviewed for personal, cost, margin and secret exposure.
- [ ] Buyer-specific penetration/infrastructure testing completed where required.

## 7. Operations and recovery

- [ ] Monitoring, dashboards, alert routes and operational owner configured.
- [ ] Compare each entity's approved source list with the [stored routing inventory](RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-the-approved-commercial-source-list). Keep the list digest, candidate revision, operator, sample time and both discrepancy counts in restricted storage. Resolve missing, substituted or unlisted sources before relying on a policy result.
- [ ] The operator and buyer reconciled every scoped [commercial routing batch](RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-mandatory-commercial-routing) with the approved roster and retained the revision, sample time and totals in restricted storage. Record any exclusions and the responsible owner.
- [ ] Verified recipient loss, restoration, retry and provider receipts in the approved environment. Record the support and recovery owners, alert escalation route and the last successful exercise.
- [ ] Backup schedule, retention, encryption, restore owner and RPO/RTO approved.
- [ ] Before starting the recovered API, retain the [channel ledger comparison](RELEASE_AND_OPERATIONS_RUNBOOK.md#compare-restored-channel-deliveries), independent provider receipts and the recovery owner’s decision on outstanding work.
- [ ] Restore rehearsal completed against the accepted release. Retain the [connection plan and database settings](RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-postgresql-connection-capacity) for the target topology and rolling replacement.
- [ ] Compare [delivery and queue monitoring after restore](RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-restored-delivery-monitoring) with known failures, the sample window and the intended monitoring account. Confirm a filtered read produces an unavailable alert.
- [ ] Migration, rollback/roll-forward and incident procedures rehearsed.
- [ ] Provider/integration health, retries and failure ownership verified.

## 8. Support and acceptance

- [ ] Support contacts, hours, severity model and warranty/maintenance boundaries documented.
- [ ] Administrator and operations knowledge transfer completed.
- [ ] Final engineering evidence references the exact release head/artifact.
- [ ] Buyer acceptance, residual risks and open environment gates signed off.
- [ ] Product-owner Gate D approval recorded before `v1.0.0` release declaration.
