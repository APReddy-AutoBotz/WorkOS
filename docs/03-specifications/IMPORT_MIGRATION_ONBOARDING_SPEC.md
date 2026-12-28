# Import, Migration and Onboarding Specification

**Governing requirements:** WOS-CORE-001, WOS-CORE-002, WOS-CORE-005, WOS-CORE-007; WOS-ORG-010; WOS-INT-003 through WOS-INT-005; WOS-GOV-003 through WOS-GOV-005; WOS-OPS-001 through WOS-OPS-010.

## Outcome

A buyer installs WorkOS reproducibly, completes guided setup, imports validated data, proves migrations and assumes controlled ownership of credentials, operations and acceptance.

## Source bootstrap

WOS-01 imports only approved files from the pinned commit, excludes history/branded/confidential artifacts, creates a manifest and runs forbidden-term/secret scans plus inherited build/regression checks.

## Buyer onboarding sequence

1. Deploy isolated non-production environment and database.
2. Run controlled migrations and readiness checks.
3. Configure organization, legal entities, locale/currency, terminology and brand.
4. Configure calendars/periods, roles/permissions, identity and named users.
5. Import workforce, clients, contracts, engagements/projects and assignments.
6. Reconcile counts, relationships, utilization and data-quality issues.
7. Configure commercial defaults, providers and release gates.
8. Complete role UAT, operations, backup/restore, security and acceptance.

## Import model

Every import has batch ID, file/source, schema version, idempotency key, dry-run result, row status/error, actor and audit. Validation covers required headers, formats, scoped identifiers, references, duplicates, dates/effective overlaps and policy constraints. Apply is transactional by defined unit and reports partial outcomes explicitly.

Project, allocation and timesheet imports validate explicit billability before applying any rows. The CSV preview and both API versions accept the same case-insensitive true/false, yes/no, y/n and 1/0 values. Blank cells retain the channel default. An invalid value identifies its row and leaves the batch unapplied. An exact replay of a previously committed versioned import retains its original receipt.

The replacement unit for a timesheet import is one resolved employee and week ending. A row rejected for a business validation error prevents replacement of that entire identified week. Repeated work keys retain the established first-row result and a duplicate-row diagnostic. Preview and apply can still accept complete weeks for other employees. Error results identify each withheld row so the operator can correct and resubmit the complete week.

### Operational CSV structure

Employee, client, project, allocation and timesheet uploads require distinct nonempty column names. Every logical record must match the header width. Keep a delimiter for each empty cell. The browser accepts quoted commas, line breaks and doubled quotation marks. It preserves spaces in quoted values and the exact category code, source namespace and external worklog ID.

Malformed quoting or ambiguous structure stops the whole file before preview. Format diagnostics omit the cell contents. Valid structure proceeds to the existing row and server checks. Commercial Drafts retains its own required columns, row limit and whitespace rules.

### Commercial Drafts CSV

In Import / Export, download the Commercial Drafts template. The selected role needs `imports.manage`, `commercial.contracts.view` and `commercial.contracts.manage`. Use one selected legal entity per file. Put a contract row before any engagement in the same file that needs its terms. Existing scoped contracts are resolved by contract number and the engagement start date. The owner column accepts an unambiguous WorkOS worker ID or employee code. Contract value and engagement budget use the amount column and the stated currency. Enter decimal amounts without grouping separators.

Contract rows require client, effective date and billing terms. Use the optional terms cell for a quoted JSON object containing the same documents, installment, retainer or managed-service fields accepted by Commercial Drafting. Engagement rows use the contract number for client work or a scoped attribution ID for internal and pre-sales work. The CSV supports 1–200 data records and a file size below 1 MB. Review the server's row diagnostics before applying. Apply uses the saved preview and unchanged rows. Rows rejected in the preview remain excluded, and WorkOS revalidates the accepted rows against current data before saving.

Apply creates initial contract terms and engagement drafts. Continue review, activation and project binding in the commercial lifecycle workspace. Resolve rejected rows and submit a corrected file under a new key. If the original apply outcome is uncertain, retry with the original key and unchanged rows. The receipt retains row counts and diagnostic row numbers. Contract numbers, codes and material snapshots are held in protected commercial evidence, linked to the batch and operation. General import history uses a fixed filename.

Migration 230 adds scoped batch references to protected commercial audit events. If rolling back the application, retain the migration, import history and draft evidence. Suspend this channel until the compatible application is restored. Verify the last received batch and its preview before retrying any uncertain apply.

## Migration policy

Migrations are ordered, versioned and ledgered. CI proves fresh install and supported upgrade. Data conversions define preconditions, backup, counts/control totals, postchecks and roll-forward/rollback. Startup is not the only production migration mechanism.

Production readiness compares the live migration IDs and checksums with the packaged SQL throughout the life of the process. Verification mode requires a checksum for every entry. Migration mode permits a null checksum only for a legacy entry already unverified at startup. A mismatch makes the service unready without changing the ledger or exposing migration details.

## Production readiness

Readiness covers required configuration, safe secrets, database/schema, identity, named admin, demo-disabled state, provider status, backup ownership, monitoring/alerts, support contacts and release version.

## Acceptance cases

Positive: clean install, upgrade from supported prior release, dry-run/apply with valid/invalid rows, idempotent repeat, restore rehearsal and role UAT.

Negative: wrong source SHA, prohibited artifact, unsafe secret, cross-organization identifier, duplicate/conflicting row, impossible date, missing dependency, stale schema or production demo fallback blocks acceptance.

## Rollback and evidence

Each onboarding/import/migration operation retains logs and reconciliation. Failed apply rolls back its defined transaction boundary. Production recovery follows the release runbook and preserves audit/provenance.

Client Master matches records within the selected organization and legal entity. If the supplied ID and case-insensitive name identify multiple clients, preview and apply return a row error. Unrelated valid rows retain the existing partial-batch behavior.
