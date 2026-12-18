import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { candidate, validateCandidate, verifyArchive, verifyMerge } from '../scripts/verify-release-baseline.mjs';
import {jobDigest, repository as sourceRepository, reportingReview, review, reviewLinks, securityReview, verifyJobs} from '../scripts/verify-acceptance-jobs.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('platform, workforce and approval evidence names one integrated revision and run', () => {
  assert.match(review.digest, /^[0-9a-f]{64}$/);
  assert.equal(reviewLinks().size, 59);
});

test('security evidence is separate from historical runs and workstream decisions', () => {
  const links = reviewLinks(undefined, securityReview);
  assert.equal(links.size, 35);
  for (const link of links) assert.match(link, /\/job\/\d+#step:\d+:1$/);
  const ledger = read('docs/05-delivery/SECURITY_ACCEPTANCE_LEDGER.md');
  const evidence = ledger.split('## Integrated security evidence')[1].split('## Release disposition')[0];
  assert.throws(() => reviewLinks(() => evidence, review), /revision/);
  assert.throws(() => reviewLinks(() => evidence.replace([...links][0], 'removed'), securityReview),
    /Incomplete set/);
});

test('reporting evidence requires every event, class, signal and test pair even when steps repeat', () => {
  const links = reviewLinks(undefined, reportingReview);
  assert.equal(links.size, 26);
  const evidence = read('docs/04-quality/WOS_07_ACCEPTANCE_REVIEW.md');
  const check = text => reviewLinks(() => text, reportingReview);
  assert.throws(() => check(evidence.replace(/^\| .work_period\.submission_due.*$/m, '')), /Event and policy class/);
  assert.throws(() => check(evidence.replace('ACTION_REQUIRED', 'INFORMATIONAL')), /Event and policy class/);
  assert.throws(() => check(evidence.replace(/^\| Submitted but unapproved work.*$/m, '')), /Leakage signal/);
  assert.throws(() => check(evidence.replace('WOS-RPT-001/002', 'WOS-RPT-002')), /adapter groups/);
  assert.throws(() => check(evidence.replace('/blob/' + reportingReview.commit, '/blob/main')), /pinned test/);
  assert.throws(() => check(evidence.replace('work-period-notice-test.mjs', 'unrelated.mjs')), /pairings differ/);
  assert.throws(() => check(evidence.replace('[step]', '[missing]')), /pinned test/);
});

test('acceptance checks reject stale runs, missing jobs, skipped evidence and changed steps', () => {
  const run = sourceRepository + '/actions/runs/100';
  const url = run + '/job/123';
  const commit = 'c'.repeat(40);
  const job = {
    id: 123, run_id: 100, run_attempt: 1, html_url: url, name: 'Verify application',
    head_sha: commit, head_branch: 'main', workflow_name: 'WorkOS CI',
    status: 'completed', conclusion: 'success',
    steps: [
      {number: 1, name: 'PR scope', status: 'completed', conclusion: 'skipped'},
      {number: 2, name: 'Check contracts', status: 'completed', conclusion: 'success'},
    ],
  };
  const record = {commit, run: 100, jobs: 1, attempt: 1, citations: 1, digest: jobDigest([job])};
  const links = '[revision](' + sourceRepository + '/commit/' + commit + ') [run](' + run + ') [check](' + url + '#step:2:1)';
  const verify = (change = {}, text = links) =>
    verifyJobs({total_count: 1, jobs: [{...job, ...change}]}, record, () => text);
  assert.deepEqual(verify(), {commit, run: 100, jobs: 1, citations: 1});
  assert.throws(() => verifyJobs({total_count: 1, jobs: []}, record), /Missing job/);
  assert.throws(() => reviewLinks(() => links, {...record, citations: 2}), /Incomplete set/);
  assert.throws(() => verify({head_sha: 'b'.repeat(40)}), /revision/);
  assert.throws(() => verify({run_attempt: 2}), /attempt/);
  assert.throws(() => verify({run_id: 101}), /run/);
  assert.throws(() => verify({head_branch: 'candidate'}), /branch/);
  assert.throws(() => verify({conclusion: 'failure'}), /Unsuccessful/);
  assert.throws(() => verify({}, links.replace(commit, 'b'.repeat(40))), /revision/);
  assert.throws(() => verify({}, links.replace(url, url.replace('/100/', '/101/'))), /job link/);
  assert.throws(() => verify({}, links.replace('#step:2', '#step:1')), /unsuccessful evidence/);
  assert.throws(() => verify({}, links.replace('/job/123', '/job/456')), /unsuccessful evidence/);
  assert.throws(() => verify({steps: job.steps.map(step => ({...step, name: 'Other'}))}), /differ/);
});

test('release instructions point to the recorded PR, artifact and independent finance worksheet', () => {
  validateCandidate(candidate);
  const operations = read('docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md');
  const repository = '/APReddy-AutoBotz/WorkOS';
  assert(operations.includes(repository + '/pull/' + candidate.pullRequest + ')'));
  const squash = candidate.integration === 'squash';
  assert(operations.includes('refs/pull/' + candidate.pullRequest + (squash ? '/head' : '/merge')));
  if (squash) assert(operations.includes('git fetch --no-tags origin ' + candidate.testedMerge + '\n'));
  assert(operations.includes(repository + '/actions/runs/' + candidate.workflowRun + '/artifacts/' + candidate.artifactId + ')'));
  assert(operations.includes('../00-control/engineering-candidate.json'));
  assert(operations.includes('../04-quality/GATE_C_FINANCE_REVIEW.md'));
  assert(operations.includes('BUYER_HANDOVER_CHECKLIST.md'));
  const readme = read('README.md');
  assert(readme.includes('docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#release-evidence'));
  const worksheet = read('docs/04-quality/GATE_C_FINANCE_REVIEW.md');
  const historicalArchive = worksheet.match(/Identify the worksheet baseline[\s\S]*?\/artifacts\/(\d+)/)?.[1];
  assert(historicalArchive);
  assert(worksheet.includes(candidate.testedMerge));
  assert(worksheet.includes(repository + '/actions/runs/' + candidate.workflowRun + ')'));
  assert(read('docs/00-control/IMPLEMENTATION_STATUS.md').includes(candidate.testedMerge));
  assert(!readme.includes('/artifacts/' + historicalArchive));
});

test('a new merge, parent order change, changed tree or malformed pin stops verification', () => {
  const other = 'a'.repeat(40);
  const {base, head, testedMerge, tree} = candidate;
  const readGit = (...args) => {
    if (args[0] === 'cat-file') return `tree ${tree}\nparent ${base}\nparent ${head}\n\nsubject`;
    return args.at(-1) === 'FETCH_HEAD^{commit}' ? testedMerge : tree;
  };
  const merged = {...candidate, integration: 'merge'};
  verifyMerge(merged, readGit);
  const legacy = {...merged};
  delete legacy.integration;
  verifyMerge(legacy, readGit);
  for (const change of [
    {testedMerge: other}, {head: base, base: head}, {base: other}, {tree: other},
    {archiveBytes: 0}, {head: head.slice(0, 8)}, {archiveSha256: 'bad'}, {imageConfigDigest: ''},
  ]) assert.throws(() => verifyMerge({...merged, ...change}, readGit), assert.AssertionError);
  assert.throws(() => verifyMerge(merged, (...args) =>
    args.at(-1) === head + '^{tree}' ? other : readGit(...args)), /head tree/);
});

test('a squash requires the pinned commit, sole base parent and matching reviewed tree', () => {
  const record = {...candidate, integration: 'squash'};
  const {base, head, testedMerge, tree} = record;
  const other = 'b'.repeat(40);
  function verify({fetched = testedMerge, parents = [base], actual = tree, reviewed = tree, pin = record} = {}) {
    verifyMerge(pin, (...args) => {
      if (args[0] === 'cat-file') {
        assert.equal(args.at(-1), testedMerge);
        return ['tree ' + actual, ...parents.map(p => 'parent ' + p), '', 'parent ' + head].join('\n');
      }
      if (args.at(-1) === 'FETCH_HEAD^{commit}') return fetched;
      assert.equal(args.at(-1), head + '^{tree}');
      return reviewed;
    });
  }
  verify();
  for (const parents of [[], [head], [other], [base, head], [base, base]]) {
    assert.throws(() => verify({parents}), /parents/);
  }
  assert.throws(() => verify({fetched: other}), /pinned/);
  assert.throws(() => verify({actual: other}), /merge tree/);
  assert.throws(() => verify({reviewed: other}), /head tree/);
  for (const integration of ['merge', 'rebase', '', false, null, undefined]) {
    assert.throws(() => verify({pin: {...record, integration}}), /parents|integration method/);
  }
});

test('reject a truncated, same-size substituted or missing archive', async () => {
  const file = fileURLToPath(import.meta.url);
  const data = readFileSync(file);
  const archiveBytes = data.length;
  const archiveSha256 = createHash('sha256').update(data).digest('hex');
  await verifyArchive({archiveBytes, archiveSha256}, file);
  await assert.rejects(verifyArchive({archiveBytes: archiveBytes + 1, archiveSha256}, file), /size/);
  await assert.rejects(verifyArchive({archiveBytes, archiveSha256: '0'.repeat(64)}, file), /SHA-256/);
  await assert.rejects(verifyArchive(candidate, file + '.missing'), {code: 'ENOENT'});
});

test('the CLI requires an archive', () => {
  const cli = fileURLToPath(new URL('../scripts/verify-release-baseline.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli], {encoding: 'utf8'});
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Usage/);
});
