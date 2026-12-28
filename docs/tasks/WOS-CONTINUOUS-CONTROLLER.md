# WOS Continuous Implementation Controller

**Status:** proposed controller policy
**Scope:** GitHub-native monitoring, bounded continuation and exact-head merge control

## Objective

Replace the legacy hourly heartbeat with one guarded controller that checks WorkOS at least every ten minutes, avoids duplicate writers, continues a stalled active workstream, and merges only an explicitly authorized exact PR head after all executable and independent-review gates are clean.

## Cadence and concurrency

- Schedule: every ten minutes.
- Manual `workflow_dispatch` is retained.
- Push-to-main execution proves the merged controller immediately.
- One main controller run at a time; pull-request validation is isolated by PR number.

## Continuation policy

- Re-fetch live main, open pull requests, exact heads/bases, workflow runs, issue comments and submitted pull-request reviews on every run.
- Select only one unambiguous Draft product-implementation PR whose explicit PR authority metadata matches a product task document on the current main. Never continue controller, acceptance, evidence or other non-product lanes.
- A candidate PR body must begin with exactly one each of `WORKOS-CONTINUATION-LANE: product-implementation`, `WORKOS-GOVERNING-TASK: docs/tasks/WOS-<workstream>-<task>.md` and `WORKOS-GOVERNING-ISSUE: <issue-number>`, followed by a blank line. The referenced task document is read from live `main`, never from the candidate head, and must have exactly one `Authority` section with matching Workstream and Issue, the same target branch as the PR head branch, and `Controller continuation lane: product-implementation`. Missing, malformed, duplicated or mismatched metadata, task-document lookup failure, cross-repository heads/bases, or a non-main base makes the candidate ineligible.
- If more than one Draft passes the complete product-task authority check, select none and do not post a continuation. Missing or ambiguous authority fails closed instead of falling back to PR title, update time or free-form prose.
- Order runs for each workflow by run_number, then run_attempt; use updated_at only to select the freshest representation of the same run attempt and to calculate activity freshness. If run identity is missing or invalid, fail closed without rerunning or posting a continuation.
- Treat queued, in_progress, waiting, requested and pending workflow statuses as active leases. If the latest run has an unrecognized or missing status, fail closed without rerunning or posting a continuation.
- Do not post a new Codex continuation while a task, review or workflow is fresh or likely running.
- A completed exact-head workflow retains a twenty-minute freshness lease, including successful and ordinary failed runs, so the existing lifecycle can finish reporting before another writer is started.
- A submitted pull-request review retains a forty-five-minute continuation freshness lease.
- Comment freshness and ordering use the maximum valid created_at/updated_at timestamp, so edits refresh the lease and an edited request cannot be treated as older than an earlier response.
- Read comment/review freshness, revalidate the live product-task lane and exact PR head/base, then re-read comments/reviews, paginate every exact-head workflow-run page, and revalidate the lane/head again. Immediately before creating a continuation, read comments/reviews one last time. If a new task, bot response, autopick, review, active/recent/unknown workflow or unreadable response is observed, fail closed and do not post.
- GitHub exposes these resources through separate API reads, not an atomic snapshot. The final activity read narrows but cannot eliminate the interleaving window after lane/head revalidation or after that final activity read returns. Every continuation names the exact candidate/head and instructs the recipient to re-fetch live PR/head/base/check/review state before any write.
- After all bounded freshness windows expire, post one exact-head continuation using the WorkOS Implementation environment and strongest appropriate Sol reasoning model.
- Every generated continuation must say to keep the PR Draft unconditionally, not mark Ready, and not merge. A Ready transition requires a separate explicit owner action outside the autonomous controller; merge decisions remain inside the controller's exact-lease gates.
- Rerun a workflow automatically at most once, and only when the latest attempt is classified as cancelled, timed_out or startup_failure. Ordinary failures remain visible and are never automatically retried as transient.

## Merge policy

The controller never marks a Draft Ready. A body marker is only a candidate hint; it is not merge authorization. A non-Draft PR is merge-eligible only when its body contains the exact current head/base marker:

```text
[WORKOS-AUTO-MERGE head=<40-character-head-sha> base=<40-character-base-sha>]
```

The repository owner must also post a separate authenticated issue comment whose entire body is exactly:

```text
@codex merge
[WORKOS-AUTO-MERGE head=<40-character-head-sha> base=<40-character-base-sha>]
```

GitHub's comment author login must match the repository owner, and the command must be posted strictly after the exact head commit. The command is bound to that exact head and base; a PR author or collaborator cannot authorize automatic merge by adding or editing the PR-body marker. The controller re-reads the owner-authored command during final merge-gate revalidation and fails closed if it is missing, edited, stale or mismatched.

Independent review requires an exact owner invocation and an independently authenticated result for the same head. After the reviewed head is published, the repository owner must post a distinct review invocation whose entire body is exactly:

```text
@codex review
[WORKOS-INDEPENDENT-REVIEW-REQUEST head=<40-character-head-sha>]
```

The single-line protocol accepts a subsequent Codex response or submitted review whose entire body is exactly this line for the same canonical lower-case SHA.

```text
[WORKOS-INDEPENDENT-REVIEW-RESULT head=<40-character-head-sha> result=clean p0=0 p1=0 p2=0]
```

For the owner request and single-line result, parsing normalizes CRLF to LF and accepts at most one final newline. It does not trim other whitespace or search within the body. Any prefix, suffix, duplicate record, malformed or noncanonical field, non-ASCII character, control character, Markdown/HTML container, hidden or encoded text, wrong SHA, nonzero priority, negation, question, contradiction or finding-bearing text makes the body non-authoritative. Natural-language self-reports, implementation completion comments and results before the distinct post-commit owner request do not satisfy the review gate.

### Native connector protocol v1

The [recognized closings](../../.github/scripts/codex-review-evidence.cjs) include the exact string `Nice work!` on either pinned receipt template. Case, punctuation and whitespace must match. The closing carries no approval authority on its own.

The alternative native format requires exactly two connector responses after the latest exact owner request. Both must be issue comments from GitHub bot ID `199175422`, login `chatgpt-codex-connector[bot]`, type `Bot`, posted through app ID `1144995`. The controller verifies both complete templates in [the v1 parser](../../.github/scripts/codex-review-evidence.cjs).

- The manual review summary can be updated in place. Its canonical machine record must name the full current commit, show completed code review with both findings flags explicitly false and contain the inactive security section. This supplies no security clearance. Its visible status, timestamp and seven-character revision must agree.
- The separate unedited receipt must be created after the owner request and identify the same ten-character prefix. The receipt phrase alone carries no authority. Completion must follow the request and be within ten seconds of both the receipt and the summary update. The connector can publish either item last.
- The receipt must match one of two pinned v1 footers in full. The compact form omits the optional follow-up help paragraph. Both forms require the same decision, actor, revision, timing and summary checks. An unrecognized footer, unknown success phrase, mixed result formats in the native pair, extra response, missing identity field, stale evidence, submitted review in place of a comment or contradictory findings block this path. A fresh exact request starts a new review window. The single-line protocol retains its latest-response and timestamp-tie rules.
- Read-only validation runs in its own pull request workflow. The scheduled, manual and default-branch controller runs never check out a proposed controller. Neither protocol changes Ready, owner authorization, CI, thread, scope or final revalidation requirements.

Before squash merge, the controller must prove all of the following against the live PR:

1. the body marker matches the live head and base, and a separate exact owner-authored merge command is present strictly after the head commit;
2. GitHub reports mergeable=true and mergeable_state=clean;
3. at least one exact-head check run exists, every check run/status is completed successfully, and GitHub's aggregate commit-status state is exactly success, with no pending, neutral, skipped, cancelled, omitted or unexecuted result accepted;
4. no unresolved review thread remains;
5. neither GitHub's aggregate review decision nor any reviewer's latest decisive review is CHANGES_REQUESTED; a later COMMENTED review cannot hide an earlier change request;
6. an exact whole-body owner-authored independent-review request exists strictly after the head commit;
7. the native pair above is valid, or the latest allowed Codex response after the request is the exact single-line clean result for the same SHA. For the latter, order responses by the maximum created, updated or submitted timestamp. Every response tied for latest must qualify. A later invalid response blocks integration;
8. a final live re-fetch proves that Draft/state/head/base/body marker and mergeability did not move during check/review revalidation;
9. immediately before the exact-SHA merge call, the controller re-reads owner merge authorization, all mutable checks, aggregate status, review/thread and PR metadata gates and fails closed if any changed;
10. the merge API receives the exact expected head SHA.

Only one eligible PR is merged per controller run so stacked dependencies re-evaluate on the next run.

## State reporting

One canonical issue #3 heartbeat is migrated from the legacy marker and updated only when its substantive state changes. It records current `main`, the active Draft, any exact auto-merge candidate, the last classified action and the open WorkOS/controller PR chain. Routine runs also write GitHub Actions job-summary evidence without adding comment spam.

## Retired legacy surface

The obsolete `.github/workflows/pr18-recovery-runner.yml` is deleted in this controller change. It is pinned to a completed historical recovery and must not continue producing stale-head runs.

## Safety boundary

The controller does not deploy, mutate hosted infrastructure, use paid actions, access real identity providers, secrets or customer data, write to `APReddy-AutoBotz/Boundaryless-WorkOS`, weaken product gates, or start a dependency-blocked later workstream.
