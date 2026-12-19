# Personal weekly questions and quick entry

This WOS-07 self-service increment uses the existing WOS-04 editor and reports. It can be reviewed separately from the hosted pilot. It changes no migration, API, identity, release gate, approval decision, notification route or commercial rule.

## Employee workflow

In the employee workspace, **Ask about my week** offers three shortcuts. Type the question or choose a button.

| Question | Answer source and limits |
| --- | --- |
| What's my utilization? | The latest qualifying approved week from the personal actuals report. Read the dates, included hours and eligible capacity. Missing approval, an unavailable result and an approved zero are distinct. |
| My plan today | The current planned load for the displayed date, using the same source as the workspace summary. An offline example is labeled as a demo. |
| What's pending? | The current Friday-ending period and the loaded page of returned weeks. Follow a link to the saved version. Use Personal Actions on the overview to page or refresh. |

Answers use the same loaded data as the rest of the workspace. Refresh the source or reload the workspace for a new reading. The question box recognizes a small English vocabulary. It cannot edit data or infer which period you meant. Use **Capacity and work** for a specific date range.

In the work editor, expand **Quick entry** and type or paste up to ten lines. For example, in an open week with the relevant assignment, enter

```text
Mon 4h on AT1 #AT-42
Mon 2h internal
Tue 1.25 hours on Atlas Delivery
```

Use a full weekday or three-letter abbreviation, a decimal duration with a period, then **internal** or **on** and the exact assignment name or code. An optional single-word reference follows #. Only days visible in the selected mode qualify. Use daily entry for a weekend when enabled. Only one match active on that date qualifies. For additional entries on the same day for the same assignment, use the regular editor.

Review the dates and total. Choose required categories for each line. Internal work always requires an eligible category on that date. Changing the text clears category choices. **Add to editor** adds unsaved rows. Complete required comments and evidence and use the existing save or submit action. A bad line prevents the entire preview from being applied. Changing the date, mode or scope, or saving the editor, discards preview text.

## Operating cost and data handling

* This increment adds zero model requests, provider accounts, scheduled jobs, storage services, API routes or dependencies. The normal cost of loading the workspace, validating entries and saving records still applies.
* Parsing is local. The controls do not send, log or store the original text. An applied entry becomes ordinary work data only through the existing save path. Server scope checks, policy, locks, audit and duplicate checks still apply. A preview cannot establish utilization, billing eligibility or an approval.
* When an underlying read fails, use the existing source refresh. Do not interpret missing evidence as zero. If the shortcut cannot resolve a name, use the existing editor. If a save response is uncertain, reload and verify the stored week before retrying.
* Roll back by deploying the prior application revision. There are no data conversions or keys to reverse. Retain recorded work and use governed correction for any already saved records.

## Later options for a buyer-operated installation

These are proposals outside this change. The [charter](../00-control/PROGRAM_CHARTER.md#72-explicitly-deferred) defers advanced generative assistance. Keep basic operation independent of any model.

1. **Validate the workflow first.** Measure time to complete a week, corrections per submitted week and manual follow-ups per 100 eligible weeks. Compare buttons and short commands before trialing a paid model. Collect counts rather than raw questions.
2. **Add a private Teams channel separately.** Reuse the bounded intents against fresh authenticated reports. Validate tenant, account, role and scope on every action. Keep early messages read-only with application links. A later write requires a reviewed version, explicit confirmation, replay protection and revalidation. Outbound notification links alone do not support inbound chat.
3. **Only then consider bring your own key (BYOK).** Start with one approved provider per buyer deployment and one supported adapter chosen with the pilot buyer. Prefer a workload identity where supported, otherwise resolve a buyer-managed credential from a server-side secret reference. Employees keep using their normal identity. No key in a browser, prompt, chat, repository, database field, diagnostics or exported settings. Verify rotation and revocation with a mock before rollout.
4. **Keep spending optional and bounded.** Default off. Offer explicit language assistance only after deterministic matching fails. Do not silently send failed commands externally. Minimize data and obtain buyer approval for processing and retention. Return a proposed intent for schema validation and confirmation. Never grant the model database or write access. Check per-user limits and atomically reserve the maximum request cost against a deployment budget before dispatch. Refuse when rates, quota or authority are unknown. Cap input and output, use a timeout, and fall back to buttons on refusal or outage. Count requests, cost and outcomes without retaining prompt content. No automatic provider switching.

## Verification

Run the locked installation, type checking, lint, production build, hygiene scan and the work capture grid, own work planning, actual work and capture service checks. With an isolated local PostgreSQL service and the pinned browser, run `test:own-work-planning-journey` and `test:work-capture-journey`. Check that unsupported questions never imply edits, ambiguous or partial inputs cannot add rows, no preview sends a save, an explicit save retains work references and existing off-grid records, and a scope change retires the previous view.
