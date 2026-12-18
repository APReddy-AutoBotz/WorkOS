import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

// This record covers the integrated engineering reviews only. The Finance
// decision and its archive are pinned separately in engineering-candidate.json.
export const review = Object.freeze({
  commit: '03060e8543a08739d739d852a6113b10d95c3d7f',
  run: 50349661469,
  attempt: 1,
  jobs: 13,
  citations: 59,
  digest: '88f8d8b8914e5048e0e13dab9c12ded20027f5359937e83a7ba91e762c747b74',
});

export const repository = 'https://github.com/APReddy-AutoBotz/WorkOS';
export const securityReview = Object.freeze({
  documents: Object.freeze(['security']),
  commit: 'caf3d11399ac25ddd0b97455edbaba697f7e571c',
  run: 50370389638,
  attempt: 1,
  jobs: 13,
  citations: 35,
  digest: '873be2ce79ae468630805942750e55283ddd31de06ab327255a98e122c0af7dc',
});

function readReview(id) {
  if (id === 'security') {
    // Earlier entries refer to their own runs. Never count them as current evidence.
    const ledger = readFileSync(new URL('../docs/05-delivery/SECURITY_ACCEPTANCE_LEDGER.md', import.meta.url), 'utf8');
    const section = ledger.split(/^## Integrated security evidence\s*$/m);
    assert.equal(section.length, 2, 'Expected one integrated security section');
    return section[1].split(/^## /m)[0];
  }
  return readFileSync(new URL('../docs/04-quality/' + id + '_ACCEPTANCE_REVIEW.md', import.meta.url), 'utf8');
}

export function reviewLinks(read = readReview, record = review) {
  const run = repository + '/actions/runs/' + record.run;
  const links = new Set();
  for (const id of record.documents ?? ['WOS_03', 'WOS_04', 'WOS_05']) {
    const text = read(id);
    assert.ok(text.includes('](' + repository + '/commit/' + record.commit + ')'), id + ' revision');
    const urls = [...text.matchAll(/\]\(([^)]+\/actions\/runs\/[^)]+)\)/g)].map(match => match[1]);
    assert.ok(urls.includes(run), id + ' integrated run');
    assert.ok(urls.some(url => url.includes('#step:')), id + ' step evidence');
    for (const url of urls) {
      if (url === run) continue;
      assert.ok(url.startsWith(run + '/job/'), id + ' unexpected job link');
      links.add(url);
    }
  }
  assert.equal(links.size, record.citations, 'Incomplete set of job and step citations');
  return links;
}

// Keep the digest independent of pagination order, timestamps, runner details
// and expiring log URLs. Bind the exact step names, order and outcomes.
export function jobDigest(jobs) {
  const rows = jobs.map(job => [job.id, job.name,
    job.steps.map(step => [step.number, step.name, step.conclusion])]);
  rows.sort(([a], [b]) => a - b);
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

export function verifyJobs(response, record = review, read = readReview) {
  const {jobs, total_count: total} = response;
  assert.equal(total, record.jobs, 'Expected the full job count');
  assert.equal(jobs.length, total, 'Missing job results');
  const passed = new Set();
  for (const job of jobs) {
    assert.equal(job.run_id, record.run, 'Wrong run');
    assert.equal(job.run_attempt, record.attempt, 'Wrong attempt');
    assert.equal(job.head_sha, record.commit, 'Wrong revision');
    assert.equal(job.head_branch, 'main', 'Expected the integrated branch');
    assert.equal(job.workflow_name, 'WorkOS CI', 'Unexpected workflow');
    assert.equal(job.status, 'completed', 'Unfinished job');
    assert.equal(job.conclusion, 'success', 'Unsuccessful job');
    const url = repository + '/actions/runs/' + record.run + '/job/' + job.id;
    assert.equal(job.html_url, url, 'Unexpected repository or job URL');
    assert.ok(!passed.has(url), 'Duplicate job');
    passed.add(url);
    for (const step of job.steps) {
      assert.equal(step.status, 'completed', 'Unfinished step');
      if (step.conclusion === 'success') passed.add(url + '#step:' + step.number + ':1');
    }
  }
  const links = reviewLinks(read, record);
  for (const url of links) assert.ok(passed.has(url), 'Missing or unsuccessful evidence at ' + url);
  assert.equal(jobDigest(jobs), record.digest, 'Job steps differ from the reviewed results');
  return {commit: record.commit, run: record.run, jobs: total, citations: links.size};
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [file, mode, ...extra] = process.argv.slice(2);
  assert.ok(file && (mode === undefined || mode === '--security') && !extra.length,
    'Usage: node scripts/verify-acceptance-jobs.mjs <jobs.json> [--security]');
  const response = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  console.log(JSON.stringify(verifyJobs(response, mode ? securityReview : review)));
}
