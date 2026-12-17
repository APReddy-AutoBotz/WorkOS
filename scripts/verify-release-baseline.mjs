import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url);
export const candidate = JSON.parse(readFileSync(new URL('docs/00-control/engineering-candidate.json', root), 'utf8'));

export function validateCandidate(record) {
  // Records written before the squash workflow always described a PR merge.
  assert.ok(record.integration === undefined || ['merge', 'squash'].includes(record.integration),
    'Unknown integration method');
  for (const key of ['base', 'head', 'testedMerge', 'tree']) {
    assert.match(record[key], /^[a-f0-9]{40}$/, key);
  }
  assert.equal(new Set([record.base, record.head, record.testedMerge]).size, 3, 'Expected distinct commit IDs');
  for (const key of ['pullRequest', 'workflowRun', 'artifactId', 'archiveBytes']) {
    assert(Number.isSafeInteger(record[key]) && record[key] > 0, key);
  }
  assert.match(record.archiveSha256, /^[a-f0-9]{64}$/, 'archiveSha256');
  assert.match(record.imageConfigDigest, /^sha256:[a-f0-9]{64}$/, 'imageConfigDigest');
}

function git(...args) {
  return execFileSync('git', ['--no-replace-objects', ...args], {
    cwd: fileURLToPath(root), encoding: 'utf8',
  }).trim();
}

// Read the object itself so a shallow checkout cannot hide a merge parent.
export function verifyMerge(record, readGit = git) {
  validateCandidate(record);
  const merge = readGit('rev-parse', '--verify', 'FETCH_HEAD^{commit}');
  assert.equal(merge, record.testedMerge, 'Fetch the pinned tested commit and check for changes');
  const headers = readGit('cat-file', 'commit', merge).split('\n\n')[0].split('\n');
  // A squash commit must have exactly the recorded base as its only parent.
  // Bind the separate reviewed commit by tree in both modes.
  const parents = record.integration === 'squash' ? [record.base] : [record.base, record.head];
  assert.deepEqual(headers.filter(line => line.startsWith('parent ')),
    parents.map(parent => 'parent ' + parent), 'Unexpected merge parents');
  assert.equal(headers[0], 'tree ' + record.tree, 'Unexpected merge tree');
  assert.equal(readGit('rev-parse', '--verify', record.head + '^{tree}'), record.tree, 'Unexpected head tree');
}

export async function verifyArchive(record, path) {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    bytes += chunk.length;
    hash.update(chunk);
  }
  assert.equal(bytes, record.archiveBytes, 'Unexpected ZIP size');
  assert.equal(hash.digest('hex'), record.archiveSha256, 'Unexpected ZIP SHA-256');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    assert.equal(process.argv.length, 3, 'Usage: node scripts/verify-release-baseline.mjs <artifact.zip>');
    verifyMerge(candidate);
    await verifyArchive(candidate, process.argv[2]);
    console.log(JSON.stringify({
      verified: ['merge', 'parents', 'head and merge trees', 'ZIP size and SHA-256'],
      testedMerge: candidate.testedMerge,
      expectedImageConfigDigest: candidate.imageConfigDigest,
    }, null, 2));
  } catch (error) {
    console.error('Release baseline verification failed:', error.message);
    process.exitCode = 1;
  }
}
