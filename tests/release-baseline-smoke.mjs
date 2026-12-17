import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { candidate, validateCandidate, verifyArchive, verifyMerge } from '../scripts/verify-release-baseline.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('release instructions point to the recorded PR, artifact and independent finance worksheet', () => {
  validateCandidate(candidate);
  const operations = read('docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md');
  const repository = '/APReddy-AutoBotz/WorkOS';
  assert(operations.includes(repository + '/pull/' + candidate.pullRequest + ')'));
  assert(operations.includes('refs/pull/' + candidate.pullRequest + '/merge'));
  assert(operations.includes(repository + '/actions/runs/' + candidate.workflowRun + '/artifacts/' + candidate.artifactId + ')'));
  assert(operations.includes('../00-control/engineering-candidate.json'));
  assert(operations.includes('../04-quality/GATE_C_FINANCE_REVIEW.md'));
  assert(operations.includes('BUYER_HANDOVER_CHECKLIST.md'));
  const readme = read('README.md');
  assert(readme.includes('docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#release-evidence'));
  const worksheet = read('docs/04-quality/GATE_C_FINANCE_REVIEW.md');
  const historicalArchive = worksheet.match(/Identify the worksheet baseline[\s\S]*?\/artifacts\/(\d+)/)?.[1];
  assert(historicalArchive);
  assert(!readme.includes('/artifacts/' + historicalArchive));
});

test('a new merge, parent order change, changed tree or malformed pin stops verification', () => {
  const other = 'a'.repeat(40);
  const {base, head, testedMerge, tree} = candidate;
  const readGit = (...args) => {
    if (args[0] === 'cat-file') return `tree ${tree}\nparent ${base}\nparent ${head}\n\nsubject`;
    return args.at(-1) === 'FETCH_HEAD^{commit}' ? testedMerge : tree;
  };
  verifyMerge(candidate, readGit);
  for (const change of [
    {testedMerge: other}, {head: base, base: head}, {base: other}, {tree: other},
    {archiveBytes: 0}, {head: head.slice(0, 8)}, {archiveSha256: 'bad'}, {imageConfigDigest: ''},
  ]) assert.throws(() => verifyMerge({...candidate, ...change}, readGit), assert.AssertionError);
  assert.throws(() => verifyMerge(candidate, (...args) =>
    args.at(-1) === head + '^{tree}' ? other : readGit(...args)), /head tree/);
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
