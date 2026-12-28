'use strict';

const {createHash} = require('node:crypto');

// These are the static, non-decision parts of the v1 templates. Pin the entire
// footer so extra Markdown, additional findings or a new format require review.
const SUMMARY_FOOTER = '7e277a5c63cdde7ab0cb13984addc23279cbf0ac0e8acb6e195b5a8c3c4ca7a9';
const RECEIPT_FOOTER = '6e42523215374ee4b3a62e2c36457d241c092b0613faf23d3c72c0676fa2f27c';
// The other observed v1 footer omits the optional follow-up help paragraph.
const COMPACT_RECEIPT_FOOTER = '6a014890f86b0c292d36c0982cd9adb075e75932a51d8a0053be90e5ef2bc604';
const endings = new Set([
  ':+1:', ':rocket:', 'Another round soon, please!', "Chef's kiss.", 'Delightful!', 'Swish!',
  'Bravo.', 'What shall we delve into next?', 'More of your lovely PRs please.', 'Nice work!',
  'Keep it up!', 'Keep them coming!', 'Hooray!', ':tada:', "You're on a roll.",
  "Can't wait for the next one!", 'Breezy!', 'Already looking forward to the next diff.',
]);

function matchesTemplate(lines, expected, footer) {
  return expected.every((line, index) => lines[index] === line)
    && createHash('sha256').update(lines.slice(expected.length).join('\n')).digest('hex') === footer;
}

function connectorComment(comment) {
  return comment.user?.login === 'chatgpt-codex-connector[bot]'
    && comment.user.type === 'Bot' && comment.user.id === 199175422
    && comment.performed_via_github_app?.id === 1144995
    && Number.isSafeInteger(comment.id) && comment.id > 0
    && typeof comment.body === 'string' && comment.body.length <= 2048
    && Date.parse(comment.created_at) <= Date.parse(comment.updated_at);
}

function matchesReceipt(lines, head) {
  const prefix = "Codex Review: Didn't find any major issues. ";
  const ending = lines[2]?.slice(prefix.length);
  if (!endings.has(ending)) return false;
  const expected = [
    '<!-- codex-review-receipt:v1 -->', '', prefix + ending, '',
    '**Reviewed commit:** `' + head.slice(0, 10) + '`',
  ];
  return matchesTemplate(lines, expected, RECEIPT_FOOTER)
    || matchesTemplate(lines, expected, COMPACT_RECEIPT_FOOTER);
}

function matchesSummary(lines, head, requested, updated, issued) {
  const timestamp = /datetime="(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z)"/.exec(lines[10])?.[1];
  const completed = Date.parse(timestamp);
  // GitHub REST timestamps have second precision. A summary can be edited
  // across multiple heads, but the manual completion and receipt must be fresh.
  if (!(completed > requested && Math.abs(completed - updated) <= 10000
    && Math.abs(completed - issued) <= 10000)) return false;

  // Compare the canonical serialization, including key order and types.
  // Parsing arbitrary JSON first could discard a duplicate or conflicting key.
  const state = {
    code_review: {commit_sha: head, has_any_findings: false, has_unresolved_findings: false, status: 'completed'},
    security_review: {commit_sha: null, has_any_findings: null, has_unresolved_findings: null, status: null},
  };
  return matchesTemplate(lines, [
    '<!-- codex-pull-request-review-summary -->',
    '<!-- codex-review-state:v1 ' + JSON.stringify(state) + ' -->',
    '', '<details>', '<summary><strong>Codex Review Summary</strong>: ✅ Completed</summary>', '',
    'This comment shows the latest Codex review activity on this pull request.', '',
    '| Review | Status | Commit | Review trigger |',
    '| --- | --- | --- | --- |',
    '| 📝 **Code Review** | ✅ **Completed** <relative-time datetime="' + timestamp + '">'
      + timestamp + '</relative-time> | `' + head.slice(0, 7) + '` | Manual request |',
  ], SUMMARY_FOOTER);
}

function isNativeCleanReview({responses, comments, head, requested}) {
  if (!/^[0-9a-f]{40}$/.test(head) || !(requested > 0) || responses.length !== 2
    || !responses.every(item => comments.includes(item) && connectorComment(item))) return false;
  const summary = responses.find(item => item.body.startsWith('<!-- codex-pull-request-review-summary -->'));
  const receipt = responses.find(item => item.body.startsWith('<!-- codex-review-receipt:v1 -->'));
  if (!summary || !receipt || summary.id === receipt.id || receipt.created_at !== receipt.updated_at) return false;
  const issued = Date.parse(receipt.created_at);
  const updated = Date.parse(summary.updated_at);
  return issued > requested && updated > requested
    && matchesReceipt(receipt.body.split('\n'), head)
    && matchesSummary(summary.body.split('\n'), head, requested, updated, issued);
}

module.exports = {isNativeCleanReview};
