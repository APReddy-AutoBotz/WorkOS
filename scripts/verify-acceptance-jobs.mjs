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

export const reportingReview = Object.freeze({
  documents: Object.freeze(['WOS_07']),
  commit: '90ee20fc974183b92aa313d56368f120b128006b',
  run: 50386267222,
  attempt: 1,
  jobs: 13,
  citations: 26,
  pairDigest: 'b2c12f7abd9b8cb0e7d3a991d2884f72a37df0e2f5f5cb54bd048561f36110f6',
  digest: '485cf30c76bcfd71e414b3301bbfcb40ed79b345404a817319216e4cd607708a',
});

// Match each evidence row with the governing list. Checks based only on
// distinct URLs miss deletions when two signals share the same CI step.
function verifyReportingRows(text, requirements) {
  const rows = section => section.split('\n').filter(line => line.startsWith('|'))
    .slice(2).map(line => line.split('|').slice(1, -1).map(cell => cell.trim()));
  const events = rows(requirements.split('### WOS-INT-002')[1].split('Every notification created')[0]);
  const signals = requirements.split('### WOS-RPT-004')[1].split('### WOS-RPT-005')[0]
    .split(/\r?\n/).filter(line => line.startsWith('- ')).map(line => line.slice(2, -1));
  assert.equal(events.length, 13, 'Review notification matrix changes');
  assert.equal(signals.length, 10, 'Review leakage signal changes');
  const notices = rows(text.split('## Notification evidence')[1].split('## Reporting and adapter evidence')[0]);
  const groups = rows(text.split('## Reporting and adapter evidence')[1].split('## Leakage signals')[0]);
  const risks = rows(text.split('## Leakage signals')[1].split('## Remaining acceptance')[0]);
  assert.deepEqual(notices.map(row => row.slice(0, 2)), events.map(row => [row[0], row[3]]), 'Event and policy class');
  assert.deepEqual(risks.map(row => row[0]), signals, 'Leakage signal');
  assert.deepEqual(groups.map(row => row[0]), [
    'WOS-RPT-001/002', 'WOS-RPT-003/007', 'WOS-RPT-004/005/006', 'WOS-INT-001/002/003/004', 'WOS-INT-005/006',
  ], 'Reporting and adapter groups');
  const source = repository + '/blob/' + reportingReview.commit + '/tests/';
  const step = repository + '/actions/runs/' + reportingReview.run + '/job/';
  const pairs = [...notices, ...groups, ...risks].map(row => [row[0], row.at(-1)]);
  for (const [label, evidence] of pairs) {
    for (const pair of evidence.split(' · ')) {
      const match = pair.match(/^\[[^\]]+\]\(([^)]+)\) \[step\]\(([^)]+)\)$/);
      assert.ok(match && match[1].startsWith(source) && /^[\w/-]+\.mjs$/.test(match[1].slice(source.length))
        && match[2].startsWith(step) && /^\d+#step:\d+:1$/.test(match[2].slice(step.length)),
        'Expected a pinned test and step for ' + label);
    }
  }
  const digest = createHash('sha256').update(JSON.stringify(pairs)).digest('hex');
  assert.equal(digest, reportingReview.pairDigest, 'Test and step pairings differ from the review');
}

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
    if (id === 'WOS_07') {
      const requirements = readFileSync(new URL('../docs/00-control/PRODUCT_REQUIREMENTS.md', import.meta.url), 'utf8');
      verifyReportingRows(text, requirements);
    }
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
  const selected = mode === undefined ? review
    : mode === '--security' ? securityReview
    : mode === '--reporting' ? reportingReview : null;
  assert.ok(file && selected && !extra.length,
    'Usage: node scripts/verify-acceptance-jobs.mjs <jobs.json> [--security|--reporting]');
  const response = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  console.log(JSON.stringify(verifyJobs(response, selected)));
}
