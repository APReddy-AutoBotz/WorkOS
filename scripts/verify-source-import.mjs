import assert from 'node:assert/strict';
import {containsRetiredExample, retiredRowCount} from './retired-import-examples.mjs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath, pathToFileURL} from 'node:url';

// The original import is on the reviewed PR branch, outside main's squash ancestry.
const revision = '590bc6a6d28ac185e4c4a0dd486649f3a8c9cc60';
const parent = '7e4b5fad6e0d0d95ddd6c58015a787fb201d8661';
const manifest = 'docs/00-control/SOURCE_IMPORT_MANIFEST.md';
const additions = [
  manifest,
  'docs/evidence/v0.2.0/DOC-WOS-01-001-SOURCE-BOOTSTRAP.md',
  'public/login-workspace-bg.svg', 'public/workos-mark.svg',
  'scripts/scan-bootstrap.mjs', 'scripts/verify-baseline.mjs', 'src/config/productConfig.ts',
];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function git(args, input) {
  return execFileSync('git', ['--no-replace-objects', ...args], {
    cwd:fileURLToPath(new URL('../', import.meta.url)), input, maxBuffer:32*1024*1024,
    stdio:['pipe','pipe','pipe'], env:{...process.env, GIT_NO_LAZY_FETCH:'1'},
  });
}

function readImport() {
  const headers = git(['cat-file','commit',revision]).toString().split('\n\n')[0].split('\n');
  assert.deepEqual(headers.filter(row => row.startsWith('parent ')), ['parent '+parent]);
  const paths = git(['diff-tree','--no-commit-id','--no-renames','--name-status','-r','-z',parent,revision]).toString().split('\0');
  assert.equal(paths.pop(), '');
  const files = new Map();
  for (let i=0; i<paths.length; i+=2) {
    assert.equal(paths[i], 'A');
    files.set(paths[i+1], null);
  }
  const names = [...files.keys()];
  const bytes = git(['cat-file','--batch'], names.map(name => revision+':'+name+'\n').join(''));
  let offset = 0;
  for (const name of names) {
    const end = bytes.indexOf(10,offset);
    assert(end >= offset);
    const header = bytes.toString('ascii',offset,end);
    assert.match(header,/^[a-f0-9]{40} blob [0-9]+$/);
    const next = end+1+Number(header.split(' ')[2]);
    assert.equal(bytes[next],10);
    files.set(name,bytes.subarray(end+1,next));
    offset = next+1;
  }
  assert.equal(offset,bytes.length);
  return files;
}

export function verifyImport(files) {
  const bytes = files.get(manifest);
  assert.equal(digest(bytes),'349b9b74dbf4ba407078308ce361c779c4453f08b7aa5d6f94e08adbb67b9143','Unexpected import manifest');
  const included = new Set();
  const excluded = new Set();
  let transformed = 0;
  for (const row of bytes.toString().split('\n')) {
    if (!/^\| (INCLUDE|EXCLUDE) \|/.test(row)) continue;
    const [, decision,, target,, source, result] = row.split('|').map(value => value.trim().replaceAll('`',''));
    if (decision === 'EXCLUDE') {
      excluded.add(source);
      continue;
    }
    assert(!included.has(target) && files.has(target), 'Missing or duplicated import target');
    assert.equal(digest(files.get(target)),result,'Unexpected import result');
    if (result !== source) transformed++;
    included.add(target);
  }
  assert.equal(included.size,118);
  assert.equal(excluded.size,82);
  const [, ...rows] = files.get('templates/import/employees-template.csv').toString().trimEnd().split(/\r?\n/);
  assert.equal(rows.length,retiredRowCount);
  assert(rows.every(row => containsRetiredExample(row)), 'Uncovered historical example');
  assert.deepEqual([...files.keys()].filter(name => !included.has(name)).sort(), [...additions].sort());
  for (const value of files.values()) assert(!excluded.has(digest(value)), 'Excluded payload in import');
  return {revision, parent, additions:files.size, matchedResults:included.size, transformed,
    additionalFiles:additions.length, distinctExcludedPayloads:excluded.size,
    historicalContentReview:'open', referenceWriteHistory:'unverified'};
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    assert.equal(process.argv.length,2);
    const files = readImport();
    const report = verifyImport(files);
    // Exercise failure paths in memory without writing any withdrawn data.
    const changed = new Map(files);
    changed.set(manifest,Buffer.from('changed'));
    assert.throws(() => verifyImport(changed), /Unexpected import manifest/);
    const missing = new Map(files);
    missing.delete('package.json');
    assert.throws(() => verifyImport(missing), /Missing or duplicated import target/);
    const substituted = new Map(files);
    substituted.set('package.json',Buffer.from('{}'));
    assert.throws(() => verifyImport(substituted), /Unexpected import result/);
    const extra = new Map(files);
    extra.set('extra',Buffer.alloc(0));
    assert.throws(() => verifyImport(extra), assert.AssertionError);
    console.log(JSON.stringify(report,null,2));
  } catch {
    console.error('Import verification failed. Check the retained WorkOS PR objects and manifest before proceeding.');
    process.exitCode = 1;
  }
}
