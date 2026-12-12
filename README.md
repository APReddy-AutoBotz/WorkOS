# WorkOS

WorkOS helps service teams plan staffing, approve work and trace invoice-ready charges to the work and commercial terms that support them. Each buyer operates an isolated application and PostgreSQL database. The web client uses React and TypeScript. The API runs as a Node.js and Express modular monolith.

## Start here

| I want to | Open |
| --- | --- |
| Use the product | [Workflow guide](docs/01-product/WORKFLOW_GUIDE.md) for planning, timesheets, reviews, billing and administration |
| Check what is accepted | [Programme checkpoint](docs/00-control/IMPLEMENTATION_STATUS.md#launch-acceptance-checkpoint) and [remaining work by owner](docs/05-delivery/ENTERPRISE_DELIVERY_ROADMAP.md#launch-work-by-accountable-role) |
| Verify a candidate build | [Release evidence](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#release-evidence), [Finance review](docs/04-quality/GATE_C_FINANCE_REVIEW.md) and [release criteria](docs/04-quality/RELEASE_ACCEPTANCE_CRITERIA.md) |
| Operate a deployment | [Deployment architecture](docs/02-architecture/DEPLOYMENT_ARCHITECTURE.md), [operations runbook](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md) and [buyer handover](docs/05-delivery/BUYER_HANDOVER_CHECKLIST.md) |

## Current programme state

The [acceptance checkpoint](docs/00-control/IMPLEMENTATION_STATUS.md#launch-acceptance-checkpoint) records formal acceptance separately from implementation and CI. Follow [commercial evidence](docs/00-control/REQUIREMENTS_TRACEABILITY.md#commercial-acceptance-evidence-for-independent-review) and the [security ledger](docs/05-delivery/SECURITY_ACCEPTANCE_LEDGER.md) for open decisions. The [earlier engineering checkpoints](https://github.com/APReddy-AutoBotz/WorkOS/blob/c892707ae4ed85bbc64ecbd0d1d8fecc2936cd08/README.md#L161-L169) are historical records.

## Development and operations

Use Node.js 22 and PostgreSQL 16 to match [CI](.github/workflows/workos-ci.yml). Work from a clean checkout. Configure private development settings using the [environment template](.env.example) and a disposable database. Keep credentials outside version control.

```sh
npm ci
npm run test:package-commands
npm run typecheck
npm run build
```

Start the local API with `npm run api:dev` after configuring the database. In another terminal, `npm run dev` starts the web server on port 3000 and the bundled Bun compiler on loopback. For a production asset preview, run `npm run preview` after building. The preview listens on localhost port 4173. Both servers forward `/api` to `API_PORT`, then `PORT`, defaulting to 4000.

Consult the [delivery command guide](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#verify-delivery-commands) for database and browser prerequisites. The [package scripts](package.json) define the available checks. Test the exact revision under review. A local preview cannot establish deployment readiness or buyer acceptance.

For operating procedures, see [CSV worklog intake](docs/01-product/WORKFLOW_GUIDE.md#configure-csv-worklog-intake), [session management and shared login throttling](docs/01-product/WORKFLOW_GUIDE.md#verify-sign-in-and-end-sessions) and [recovery](docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#backup-and-restore).

## Product boundaries

See the [product vision](docs/01-product/PRODUCT_VISION_AND_POSITIONING.md) and [feature catalog](docs/01-product/FEATURE_CATALOG.md) for scope and requirements. The application supports daily and weekly work capture, effective-dated planning and commercial terms, multiple engagement models and invoice-ready exports. The server enforces permissions, approvals, financial rules and audit. Management valuations and billing eligibility are separate decisions. Statutory invoices, accounting, payroll and general-ledger posting remain outside the product boundary. AI can assist with explanations and suggestions. It has no approval or calculation authority.

WorkOS is the working product name. Keep buyer names, branding and configurable terminology in the [central configuration](docs/01-product/TERMINOLOGY_AND_WHITE_LABEL_SPEC.md).

## Governing documents

1. [Product requirements](docs/00-control/PRODUCT_REQUIREMENTS.md) and [programme charter](docs/00-control/PROGRAM_CHARTER.md)
2. [Architecture](docs/02-architecture/ARCHITECTURE_OVERVIEW.md) and [non-functional requirements](docs/04-quality/NON_FUNCTIONAL_REQUIREMENTS.md)
3. [Implementation backlog](docs/05-delivery/IMPLEMENTATION_BACKLOG.md) and [feature specifications](docs/03-specifications/)
4. [Traceability](docs/00-control/REQUIREMENTS_TRACEABILITY.md), [change history](CHANGELOG.md) and [source provenance](PROVENANCE.md)

## Contributing

Read [AGENTS.md](AGENTS.md), [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md). Use one outcome branch and Draft PR per package. Include executable evidence, traceability, release notes and rollback guidance. Follow the [review and merge policy](docs/05-delivery/PR_REVIEW_AND_MERGE_POLICY.md) and verify the resulting main revision.
