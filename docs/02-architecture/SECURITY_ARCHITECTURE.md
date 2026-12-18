# WorkOS Security Architecture

## Trust boundaries

```mermaid
flowchart LR
    User[User Browser] -->|TLS| App[WorkOS Web/API]
    App --> DB[(Buyer PostgreSQL)]
    App --> IdP[OIDC Identity Provider]
    App --> Providers[Notification / Worklog / Finance Providers]
    App --> Secrets[Buyer Secret Store]
    App --> Logs[Monitoring / Logs]
```

The browser and all external providers are untrusted inputs. The API and database enforce authoritative policy.

## Authorization model

Every protected action combines identity, active role, permission, organization/legal entity, row/data relationship and current business policy. Delegation grants only the delegator's valid authority for the permitted entity/time range.

## Identity and sessions

- Every production deployment requires named accounts and configured OIDC. Missing, invalid or unavailable required OIDC configuration fails startup/readiness and authentication closed.
- WorkOS local authentication and shared/demo identities are limited to approved non-production/demo profiles, are disabled or absent in production and cannot be activated as a production fallback.
- Sessions are time limited, securely cookie/token managed and revocable in the target state.
- Disabled/leaver identities lose new access immediately and active sessions are revoked according to policy.
- Authentication and role-switch events are audited.

## Application protections

- Server-side schema validation and safe error contracts.
- Explicit CORS, CSRF and security-header posture.
- Persistent/distributed login throttling strategy for production.
- Parameterized database access and least-privilege database identities.
- Sensitive DTO/log filtering for personal, cost and margin data.
- Secure defaults and fail-closed production configuration.

## Production browser controls

Production CORS allows credentialed browser access from the canonical `APP_URL` origin. When a request that changes API state includes an Origin header, the server rejects an origin outside that allowlist before reading the body. The secure, HTTP-only application session cookie uses SameSite Lax. Requests from programmatic clients without an Origin header still use the existing session, permission and row-scope checks.

The application serves HTML and API responses with content-type sniffing disabled and prohibits framing. Its content security policy allows scripts and API connections from the application origin and allows inline styles for the existing React presentation. Images can use the application origin, HTTPS, data and blob URLs. The policy prohibits objects and keeps document base URLs and form submissions on the application origin.

## Data protection

Encryption in transit is mandatory. Managed database/storage encryption at rest is expected from the buyer platform. Secrets remain outside source and normal database configuration. Retention, anonymization and exports are governed and audited.

## Audit and monitoring

Security-relevant events include login failures, session/role changes, permission changes, denials, exports, commercial changes, integration failures and administrative configuration changes. Logs use correlation IDs and avoid secret/full-payload exposure.

Ordinary organization/legal-entity audit reads remain restricted to the exact server-resolved pair. Null-scope deployment records use a separate read-only view that requires an active account, an active role still assigned to that account, and an explicit per-user `audit.deployment.view` grant. Organization-owned rows have a separate view requiring an active account, an active assigned role, and an explicit per-organization `audit.organization.view` designation. Both permissions are protected, denied to every role by default, and cannot be enabled role-wide. Organization grants are managed only by an active permission manager with a verified scope in the same organization; self-grants are rejected. The deployment query selects only rows with both scope columns null; the organization query selects only the requested organization with a null legal-entity scope and revalidates the designation in its final data query. Both views apply shared audit-history redaction, and neither exposes rows from other scopes. No auditor grant is provisioned by the application or migration.

## Release threat model

This model covers one buyer’s browser, API, background workers, PostgreSQL database and external providers. It follows the [integrated revision](https://github.com/APReddy-AutoBotz/WorkOS/commit/caf3d11399ac25ddd0b97455edbaba697f7e571c) in the [security ledger](../05-delivery/SECURITY_ACCEPTANCE_LEDGER.md#integrated-security-evidence). The scenarios below describe potential failures. Their order reflects the reach of an incorrect identity or financial decision and the difficulty of reversing disclosure or delivery.

The browser supplies requests, including role and scope selections. The server must derive current authority. A signed-in worker can submit data and repeat requests but cannot grant permissions. A reviewer has a specific mandate. Finance and configuration rights need separate grants. Treat identity claims, uploaded rows, links and provider responses as inputs to verify. The [scheduled workers](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/index.mjs#L6635-L6645) run with application database access. They share the server trust boundary. A database administrator, secret custodian or build operator has separate infrastructure powers that application permissions cannot constrain.

### Priority scenarios and boundaries

| Starting capability and consequence if a control fails | Enforced boundary on the reviewed revision | Remaining verification |
| --- | --- | --- |
| A sign-in caller could acquire another person’s session if identity assertions were accepted for the wrong application. An outage could leave an unintended sign-in path. | [Production startup](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/start-production.mjs#L25-L46) requires Entra and probes discovery. The [callback](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/index.mjs#L1256-L1289) uses [signature, audience, issuer, nonce and expiry checks](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/index.mjs#L928-L945). The [local route](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/index.mjs#L1382) has a separate guard. [Shared authentication limits](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/modules/identity-access/persistent-login-rate-limit.mjs#L68-L81) refuse admission when the limiter is unavailable. | Identity owner verifies the named tenant, redirect origin, ingress headers, outage behavior and external emergency procedure. Demo and test configuration is excluded. |
| A former reviewer with an unexpired session could retain access to a different team or legal entity. A role change could leave stale authority. | The [identity guard](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/modules/identity-access/middleware.mjs#L36-L88) checks active account, current role, family and account generation. [Scoped requests](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/modules/identity-access/middleware.mjs#L92-L112) resolve the organization and entity before module permissions and row filters. [Browser origin checks](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/index.mjs#L201-L218) supplement identity checks. | Rehearse disabled accounts and revoked roles with the buyer directory. Check group refresh, independent sessions, origin policy and tested proxy behavior. |
| An employee or former delegate could decide their own work, act on a replaced submission or bypass a closed period. | The [work approval route](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/index.mjs#L6545) checks [permissions and request shape](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/modules/approvals/work-approval-router.mjs#L209). The [decision service](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/modules/approvals/work-approval-service.mjs#L190-L212) checks stage, reviewer, source and requester. The [period check](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/modules/work-capture/assignment-work-policy.mjs#L199-L201) applies the decision operation before persistence. | Verify buyer stage assignments, alternate reviewers, period calendar and revoked delegation with separate identities. |
| A contributor with work access could see cost or influence a protected calculation. A later rate edit could change prior management values. | The [valuation router](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/index.mjs#L6584) uses [permission and scope checks](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/modules/commercial-tm/router.mjs#L126-L148). The [retained valuation](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/modules/commercial-tm/router.mjs#L510-L563) records policy, adopted rates, source evidence and result. Valuation grants no invoice authority. | Finance reconciles dated rates, rounding and historical results. Check each non-T&M model against its approved policy separately. Operational values are management metrics. |
| A batch operator could send a changed invoice or repeat an external side effect after losing a receipt. | The [invoice interface](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/index.mjs#L6564) checks [approval, final decision and totals](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/modules/invoice-export/router.mjs#L482-L497) and compares the [reserved destination and lineage](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/modules/invoice-export/router.mjs#L548-L555). | Finance verifies actual destination, receipt recovery, reconciliation totals and replay handling. Hold an ambiguous send for reconciliation. |
| An importer could apply altered rows or disclose restricted fields through an export. A spreadsheet could interpret a downloaded value as a formula. | The [commercial import](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/index.mjs#L6547-L6548) checks the [schema, request hash and current scope](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/modules/imports/commercial-draft-import-router.mjs#L130-L169) and [records the applied batch](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/modules/imports/commercial-draft-import-router.mjs#L236-L240). The [approval export](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/index.mjs#L2846-L2851) requires report access and a scoped desk. Its [CSV renderer](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/shared/timesheet-approval-csv.mjs#L1-L11) uses [literal cells](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/shared/csv-cell.mjs#L4-L11). | Data owner checks source lineage, allowed fields, export readership and handling after download. An authorized local copy leaves application control. |
| A changed recipient or an ambiguous provider response could expose a notice or duplicate a send. | The [dispatch worker](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/modules/notifications/protected-approval-channel-worker.mjs#L85-L124) rechecks policy and recipient authority before sending. It distinguishes refusal from uncertainty. [Expired attempts](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/modules/notifications/protected-approval-channel-worker.mjs#L67-L81) require reconciliation. | Verify the full recipient roster, disabled users, provider refusal and recovery. Mock acceptance does not establish external delivery. |
| An operator with archive or log access could disclose personal and financial history. A wrong build or incomplete restore could corrupt recovery. | [Audit writes](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/modules/audit/audit-record.mjs#L4-L45) preserve actor and material changes. The [database client](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/server/database-connection.mjs#L19-L40) checks certificate trust and host identity when verified TLS is selected. The [Compose defaults](https://github.com/APReddy-AutoBotz/WorkOS/blob/caf3d11399ac25ddd0b97455edbaba697f7e571c/compose.yaml#L34-L65) permit disabled database TLS. Use verified transport for the buyer application and migrations. | Restrict readers, protect backups and secrets, verify the exact image, database transport, retention and logging redaction. Rehearse an isolated restore before switching traffic. Database administrators remain privileged. |

### Maintaining the model

Update the affected row and [verification evidence](../05-delivery/SECURITY_ACCEPTANCE_LEDGER.md#integrated-security-evidence) whenever an entry point, scope rule, provider, financial policy, file format, migration or deployment boundary changes. Record the reviewer, revision, positive and refusal cases, remaining owner and rollback constraints. An unverified change leaves the affected release decision open. Report suspected vulnerabilities under the [private reporting policy](../../SECURITY.md#reporting-a-vulnerability).

## Verification

For each protected module, require positive and negative authorization tests, cross-organization scope tests, direct API tests and browser journeys. Review the [integrated evidence](../05-delivery/SECURITY_ACCEPTANCE_LEDGER.md#integrated-security-evidence) against the proposed release. Buyer-specific identity configuration and penetration testing remain part of deployment acceptance.


## Historical process-local authentication protection

The earlier bounded implementation used fixed monotonic 15-minute windows, at most 10,000 live hashed entries, per-IP aggregate protection and per-input local-login or fixed callback buckets. Expired entries are reclaimed; capacity exhaustion fails closed without evicting active protections. Local login is rejected before limiter/database work when disabled or in production. Rate configuration must be a positive integer within the documented range.

Express trusts forwarded addresses only through explicitly configured IP/CIDR peers; default direct socket identity ignores forwarded headers. The same resolved address supplies throttle and audit context. Buyer ingress must sanitize forwarding headers and restrict direct access. Production authentication now uses expiring PostgreSQL counters shared by replicas. A restart preserves the current attempt budget. Counters retain hashed keys, attempt counts and expiry. If shared storage is unavailable, the authentication request remains unavailable. [Shared limiter](../../server/modules/identity-access/persistent-login-rate-limit.mjs) · [Replica and restart regression](../../tests/persistent-login-rate-limit-postgres-smoke.mjs)


## Account-wide revocation

Family logout covers the sessions presented to it. For an incident involving independent sessions, a separately authorized database operator can [advance the account generation](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#revoking-all-sessions-for-an-account). The [database function](../../server/migrations/082b_wos01_account_session_revocation.sql) requires the expected generation and an incident reference. The [shared guard](../../server/modules/identity-access/middleware.mjs) compares the session generation on subsequent authenticated requests. Drain older versions first. Test with [separate sessions](../../tests/session-revocation-postgres-smoke.mjs).

## Durable current-session revocation

New sign-ins receive an unpredictable server-generated family identifier. Refresh and role switching retain that family and its original absolute expiry; cookies carry only the remaining lifetime. Shared identity guards check the current account/role and PostgreSQL revocation ledger before authenticated handlers. Logout transactionally records each presented valid family and its audit event, including differing bearer and shared-cookie sessions. Records contain a hash and user ownership across organization scopes, never a reusable token. Missing authority fails closed.

Pre-upgrade tokens lack family provenance across historical refreshes and require fresh sign-in. Deriving a family from a legacy token would leave earlier copied siblings usable, so there is no legacy acceptance fallback. Independent sessions not presented to logout remain active. Already admitted requests may finish; this is not an administrator revoke-all or password-change invalidation interface.
