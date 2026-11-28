# Worklog import provider

## Outcome

An integration administrator can identify the active worklog import provider and determine whether an inbound file reached the scoped import ledger. A provider converts source records to the versioned import contract. The work-capture service retains authority over assignments, approval, duplicate detection and replacement of employee weeks.

This package covers WOS-INT-001, WOS-INT-003, WOS-INT-004 and WOS-INT-005 within PR-013. WOS-TIM-011 and WOS-TIM-012 govern evidence preservation and weekly imports.

## Existing entry points

The CSV workspace submits normalized rows to the versioned timesheet apply endpoint. The server authenticates the actor, scopes the command, validates the schema, hashes the request and stores the result for replay. Historical requests use the same import ledger. The integration health endpoint currently reports identity, collaboration and email state.

## Acceptance evidence

The [provider failure test](../../tests/worklog-provider-failure-smoke.mjs) sends requests through the HTTP router with an injected source reader. It checks that a denied request never reaches the reader, a reader failure returns a sanitized response before the database opens, and a recovered reader applies normal validation on retry. The [database suite](../../tests/work-source-identity-postgres-smoke.mjs) separately checks real receipt replay during intake shutdown.

- Exercise the CSV provider through the existing workspace with a real browser and PostgreSQL. Confirm dry-run, apply and retry return the expected scoped counts and a single persisted command for an apply key.
- Exercise the provider interface with synthetic input and an injected failure. An unavailable provider must produce a sanitized operational result with no partial work entries. A corrected retry must reach the same authoritative checks as a first attempt.
- Verify the established hash and response of an existing receipt across upgrade. A replay must remain retrievable when new intake is disabled. A changed request using the occupied key must still conflict.
- Verify protected roles, organization and legal-entity separation for both intake and health. Health must distinguish missing evidence from a successful zero-error batch and must omit source rows, filenames, credentials and free-text error details.
- Preserve source namespace and external worklog identity, first-row duplicate handling, and protection of an identified week containing an invalid business row. Verify a separate valid week can succeed in the same batch.
- Run the normal hosted gates, including fresh-install and populated-upgrade checks. Update the README, roadmap and traceability with exact verification evidence before marking the package complete.
