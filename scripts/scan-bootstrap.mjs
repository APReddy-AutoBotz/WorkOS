import {containsRetiredExample, retiredRowCount} from './retired-import-examples.mjs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {brandingContentRules, brandingPathRules, decodeTextEscapes, verifyFrontendBranding} from './frontend-branding.mjs';
import assert from 'node:assert/strict';

if (process.argv.length > 3) throw new Error('Expected a source directory or --self-test');
const selfTest = process.argv[2] === '--self-test';
const root = path.resolve(selfTest ? process.cwd() : (process.argv[2] || process.cwd()));
const scanRoots = ['src', 'server', 'shared', 'templates', 'public', 'tests'];
const rootFiles = [
  '.env.example',
  '.gitignore',
  'index.html',
  'metadata.json',
  'package-lock.json',
  'package.json',
  'tsconfig.json', 'bunfig.toml',
  'scripts/dev-frontend.mjs', 'scripts/dev-bundler.mjs', 'scripts/development-assets.mjs',
  'scripts/frontend-environment.mjs', 'scripts/frontend-server.mjs', 'scripts/build-frontend.mjs',
  'scripts/frontend-styles.mjs', 'scripts/preview-frontend.mjs', 'scripts/dev-entry.html',
  'docs/03-specifications/WOS01A_RETAINED_REQUIREMENTS.md',
];
// A missing required input must fail the release check. Never follow links
// through an input directory, including the parents of named files.
const files = [];
const requireDirectory = async dir => {
  if (!(await lstat(dir)).isDirectory()) throw new Error('Expected scan directory: ' + path.relative(root, dir));
};
const walk = async dir => {
  await requireDirectory(dir);
  const before = files.length;
  for (const entry of await readdir(dir, {withFileTypes:true})) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(file);
    else if (entry.isFile()) files.push(file);
    else throw new Error('Unsupported scan entry: ' + path.relative(root, file));
  }
  if (files.length === before && scanRoots.includes(path.relative(root, dir))) {
    throw new Error('Empty scan directory: ' + path.relative(root, dir));
  }
};
await requireDirectory(root);
for (const item of scanRoots) await walk(path.join(root, item));
const manifest = 'docs/00-control/SOURCE_IMPORT_MANIFEST.md';
for (const item of [...rootFiles, manifest]) {
  const parts = item.split('/');
  let dir = root;
  for (const parent of parts.slice(0, -1)) {
    dir = path.join(dir, parent);
    await requireDirectory(dir);
  }
  const file = path.join(root, item);
  if (!(await lstat(file)).isFile()) throw new Error('Expected scan file: ' + item);
  if (item !== manifest) files.push(file);
}

// The historical manifest is evidence, not runtime content. Pin the exact
// approved record so removing or substituting a row cannot shrink the check.
const sha256 = data => createHash('sha256').update(data).digest('hex');
const manifestBytes = await readFile(path.join(root, manifest));
if (sha256(manifestBytes) !== '349b9b74dbf4ba407078308ce361c779c4453f08b7aa5d6f94e08adbb67b9143') {
  throw new Error('Unexpected source import manifest');
}
const excluded = manifestBytes.toString('utf8').split('\n')
  .filter(line => line.startsWith('| EXCLUDE |'))
  .map(line => line.split('|')[5].trim().slice(1, -1));
assert.equal(excluded.length, 93);
assert.ok(excluded.every(digest => /^[a-f0-9]{64}$/.test(digest)));
const excludedHashes = new Set(excluded);
const matchesExclusion = (bytes, hashes) => {
  if (hashes.has(sha256(bytes))) return true;
  // Git may convert LF text to CRLF in a Windows checkout.
  if (!bytes.includes('\r\n')) return false;
  const text = bytes.toString('utf8');
  return Buffer.from(text).equals(bytes) && hashes.has(sha256(text.replaceAll('\r\n', '\n')));
};

const forbiddenPathRules = [
  ...brandingPathRules,
  ['credential-bearing filename', /(^|[._/\-])(?:credentials?|secrets?|private[-_]?key)([._/\-]|$)/i],
  ['private key extension', /\.(?:pem|p12|pfx|key)$/i],
];
const contentRules = [
  ...brandingContentRules,
  ['shared demo password', /demo123/i],
  ['private key', /-----BEGIN (?:PGP PRIVATE KEY BLOCK|(?:[A-Z0-9][A-Z0-9 -]* )?PRIVATE KEY)-----/i],
  ['GitHub token', /(?:ghp_|github_pat_)[A-Za-z0-9_]{20,}/],
  ['OpenAI-style secret', /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Slack token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
];
// Deliberately exclude a bare `key`: it is a ubiquitous program/schema property. Compound
// credential names remain fail-closed, as do bare password/passphrase/secret/token fields.
const credentialName = String.raw`(?:password|passphrase|credential|secret|token|(?:api|access|client|private|signing|encryption)[_-]?key|[A-Za-z_$][\w$]*(?:Password|Passphrase|Credential|Secret|Token|ApiKey|AccessKey|ClientKey|PrivateKey|SigningKey|EncryptionKey)|[A-Za-z_$][\w$]*(?:_password|_passphrase|_credential|_secret|_token|_(?:api|access|client|private|signing|encryption)_?key))`;
const credentialAssignment = new RegExp(
  String.raw`(?:["']\s*)?\b(${credentialName})\b\s*(?:["']\s*)?[:=]\s*(['"\x60])([^'"\x60\r\n]+)\2`,
  'gi',
);
const unquotedConfigCredential = new RegExp(
  String.raw`^[ \t]*(?:["'][ \t]*)?(${credentialName})(?:[ \t]*["'])?[ \t]*[:=][ \t]*([^\s#'"\x60][^\r\n#]*?)[ \t]*(?:#.*)?$`,
  'gim',
);
const TEST_ONLY_PASSWORD = 'workos-test-only';
const normalizeRepoRelative = (relative) => {
  const normalized = path.posix.normalize(relative.replaceAll('\\', '/'));
  if (normalized === '..' || normalized.startsWith('../') || path.posix.isAbsolute(normalized)) {
    throw new Error(`Path escapes scan root: ${relative}`);
  }
  return normalized;
};
const isRetainedTestPath = (relative) => {
  const normalized = normalizeRepoRelative(relative);
  return normalized === 'tests' || normalized.startsWith('tests/');
};
const explicitPlaceholder = /^(?:<[^>]+>|\$\{[^}]+\}|\{\{[^}]+\}\}|(?:your|replace[-_ ]?with|example|placeholder)[-_ ].+)$/i;
const isSafeCredentialDeclaration = (value, relative) => {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (isRetainedTestPath(relative) && trimmed === TEST_ONLY_PASSWORD) return true;
  if (explicitPlaceholder.test(trimmed)) return true;
  // Schema/UI declarations frequently map a field to its type or display label. They are not
  // credential values; predictable operational values such as demo123 remain prohibited.
  const normalizedValue = trimmed.replace(/[^a-z0-9]/gi, '').toLowerCase();
  return ['string', 'text', 'field'].includes(normalizedValue);
};
const runtimeHosts = new Set([
  'localhost',
  '127.0.0.1',
  '[::1]',
  'login.microsoftonline.com',
  'login.microsoftonline.us',
  'login.partner.microsoftonline.cn',
  'graph.microsoft.com',
  'teams.microsoft.com',
  'outlook.office.com',
  'example.test',
  'example.invalid',
]);
const teamsHosts = new Set(['api.botframework.com','login.botframework.com','smba.trafficmanager.net']);
const isTeamsAdapterHost = (relative,hostname) =>
  ['server/modules/integrations/teams-connector.mjs','tests/support/personal-teams-fixture.mjs'].includes(relative)
  && teamsHosts.has(hostname);
const isAllowedHost = (hostname) =>
  runtimeHosts.has(hostname) || hostname.endsWith('.example.test') || hostname.endsWith('.example.invalid');
const packageProvenanceHosts = new Set([
  'registry.npmjs.org',
  'www.npmjs.com',
  'npmjs.com',
  'github.com',
  'api.github.com',
  'raw.githubusercontent.com',
  'opencollective.com',
  'funding.communitybridge.org',
  'tidelift.com',
  'dotenvx.com',
  'www.patreon.com',
  'feross.org',
]);
const isSvgNamespaceDeclaration = (relative, text, start, rawUrl) => {
  if (!relative.endsWith('.svg') || rawUrl !== 'http://www.w3.org/2000/svg') return false;
  const prefix = text.slice(Math.max(0, start - 16), start);
  return /xmlns\s*=\s*["']$/i.test(prefix);
};
const isKnownNonRuntimeUrl = (relative, parsed, context) =>
  (['package.json', 'package-lock.json'].includes(relative) && packageProvenanceHosts.has(parsed.hostname.toLowerCase())) ||
  isSvgNamespaceDeclaration(relative, context.text, context.start, context.rawUrl);
const normalizeLocalTemplateUrl = (rawUrl) => rawUrl.replace(
  /^(https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])):\$\{[^}]+\}/i,
  '$1:0',
);
const extractUrlCandidates = (relative, text) => {
  const candidates = [];
  const occupied = [];
  const add = (rawUrl, start, end) => {
    if (occupied.some(([left, right]) => start >= left && start < right)) return;
    candidates.push({ rawUrl, start });
    occupied.push([start, end]);
  };

  // Schemed URLs are authoritative for their entire occurrence. Recording their spans first
  // prevents the protocol-relative extractor from re-reading the `//` inside any scheme.
  for (const match of text.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"<>`]+/gi)) {
    add(match[0], match.index, match.index + match[0].length);
  }
  for (const match of text.matchAll(/(?:^|[='"`(])\s*(\/\/[A-Za-z0-9.\-\[\]:]+(?:\/[^\s'"<>`]*)?)/gm)) {
    const start = match.index + match[0].lastIndexOf(match[1]);
    add(match[1], start, start + match[1].length);
  }
  if (/(?:^|\/)(?:\.env(?:\.[^/]+)?|[^/]+\.ya?ml)$/i.test(relative)) {
    for (const match of text.matchAll(/^[ \t]*[A-Za-z_][\w.-]*[ \t]*:[ \t]*(\/\/[A-Za-z0-9.\-\[\]:]+(?:\/[^\s#'"<>`]*)?)/gm)) {
      const start = match.index + match[0].lastIndexOf(match[1]);
      add(match[1], start, start + match[1].length);
    }
  }
  return candidates;
};

const failures = [];
for (const file of [...new Set(files)].sort()) {
  const relative = normalizeRepoRelative(path.relative(root, file));
  for (const [name, pattern] of forbiddenPathRules) {
    if (pattern.test(relative)) failures.push(`${name}: ${relative}`);
  }

  const bytes = await readFile(file);
  if (matchesExclusion(bytes, excludedHashes)) failures.push(`excluded import content: ${relative}`);
  const text = bytes.toString('utf8');
  if (containsRetiredExample(text)) failures.push(`retired employee example: ${relative}`);
  const credentialText = decodeTextEscapes(text);
  if (!isRetainedTestPath(relative) && credentialText.includes(TEST_ONLY_PASSWORD)) {
    failures.push(`test-only plaintext outside retained tests: ${relative}`);
  }
  for (const [name, pattern] of contentRules) {
    if (pattern.test(text) || pattern.test(credentialText)) failures.push(`${name}: ${relative}`);
  }

  for (const match of credentialText.matchAll(credentialAssignment)) {
    if (!isSafeCredentialDeclaration(match[3], relative)) failures.push(`credential assignment (${match[1]}): ${relative}`);
  }
  if (/(?:^|\/)(?:\.env(?:\.[^/]+)?|[^/]+\.ya?ml)$/i.test(relative)) {
    for (const match of credentialText.matchAll(unquotedConfigCredential)) {
      const value = match[2].trim();
      if (!isSafeCredentialDeclaration(value, relative)) failures.push(`unquoted config credential (${match[1]}): ${relative}`);
    }
  }
  if (/^(?:src|server|shared|templates)\//.test(relative) &&
      relative !== 'src/config/productConfig.ts' && (/\bWorkOS\b/.test(text) || /\bWorkOS\b/.test(credentialText))) {
    failures.push(`hardcoded runtime product brand: ${relative}`);
  }

  // Retained tests may assert URL-shaped regular expressions. Remove only syntactically
  // delimited regex literals before decoding serialized string slashes; runtime strings,
  // templates, HTML/CSS URLs and configuration values remain subject to hostname policy.
  const urlSourceText = isRetainedTestPath(relative)
    ? text.replace(/\/https?:\\\/\\\/[^/\r\n]+\/[dgimsuvy]*/g, '')
    : text;
  const urlScanText = decodeTextEscapes(urlSourceText).replaceAll('\\/', '/').replace(
    /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):\$\{[^}\r\n]+\}/gi,
    rawUrl => normalizeLocalTemplateUrl(rawUrl),
  );
  const urlCandidates = extractUrlCandidates(relative, urlScanText);
  for (const candidate of urlCandidates) {
    const rawUrl = normalizeLocalTemplateUrl(candidate.rawUrl.replace(/[),.;]+$/, ''));
    try {
      const parsed = new URL(rawUrl.startsWith('//') ? `https:${rawUrl}` : rawUrl);
      if (parsed.username || parsed.password) {
        failures.push(`credential-bearing URL: ${relative}`);
        continue;
      }
      if (!['http:', 'https:'].includes(parsed.protocol)) continue;
      if (!isAllowedHost(parsed.hostname.toLowerCase()) && !isTeamsAdapterHost(relative,parsed.hostname) && !isKnownNonRuntimeUrl(relative, parsed, {
        text: urlScanText,
        start: candidate.start,
        rawUrl,
      })) {
        failures.push(`non-placeholder remote URL (${parsed.hostname}): ${relative}`);
      }
    } catch {
      failures.push(`unparseable remote URL: ${relative}`);
    }
  }
}

if (failures.length) {
  throw new Error(`Bootstrap scan failed (${failures.length} finding(s)):\n${[...new Set(failures)].join('\n')}`);
}


if (selfTest) {
  const fixtureRoot = await mkdtemp(path.join(os.tmpdir(), 'wos01a-scan-'));
  const scanner = fileURLToPath(import.meta.url);
  const runFixture = async (name, contents, shouldPass) => {
    const fixture = path.join(fixtureRoot, name);
    const defaults = Object.fromEntries([...rootFiles, ...scanRoots.map(dir => dir + '/sample.txt')].map(name => [name, 'neutral']));
    for (const [relative, text] of Object.entries({...defaults, [manifest]:manifestBytes, ...contents})) {
      const file = path.join(fixture, relative);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, text);
    }
    const result = spawnSync(process.execPath, [scanner, fixture], { encoding: 'utf8' });
    if (!shouldPass) assert.match(result.stderr, /Bootstrap scan failed/, name);
    if ((result.status === 0) !== shouldPass) {
      throw new Error(`Adversarial fixture ${name} unexpectedly ${result.status === 0 ? 'passed' : 'failed'}:\n${result.stdout}${result.stderr}`);
    }
  };
  try {
    for (const candidate of [
      'http://www.w3.org/2000/svg',
      'postgresql://db.example.invalid/workos',
    ]) {
      const extracted = extractUrlCandidates('src/example.ts', candidate);
      if (extracted.length !== 1 || extracted[0].rawUrl !== candidate) {
        throw new Error(`Scheme URL was not classified exactly once: ${candidate}`);
      }
    }
    await runFixture('approved-test-credential', { 'tests/auth.mjs': "const password = 'workos-test-only';\n" }, true);
    await runFixture('historical-shared-password', { 'tests/auth.mjs': "const password = 'demo123';\n" }, false);
    await runFixture('test-credential-runtime-innocuous-name', { 'src/leak.ts': "export const marker = 'workos-test-only';\n" }, false);
    await runFixture('test-credential-runtime-json', { 'public/config.json': '{"marker":"workos-test-only"}\n' }, false);
    await runFixture('test-credential-runtime-yaml', { 'server/config.yml': 'marker: workos-test-only\n' }, false);
    await runFixture('test-credential-runtime-env', { '.env.example': 'MARKER=workos-test-only\n' }, false);
    await runFixture('test-credential-runtime-template', { 'templates/leak.txt': 'credential={{ workos-test-only }}\n' }, false);
    await runFixture('test-credential-runtime-plain-text', { 'public/leak.txt': 'workos-test-only\n' }, false);
    await runFixture('test-credential-runtime-serialized', { 'src/leak.ts': String.raw`export const marker = '\u0077orkos-test-only';\n` }, false);
    await runFixture('test-credential-src-tests-lookalike', { 'src/tests/auth.mjs': "const marker = 'workos-test-only';\n" }, false);
    await runFixture('retained-test-real-looking-credential', { 'tests/auth.mjs': "const initialPassword = 'CompanyPass2026!';\n" }, false);
    await runFixture('historical-shared-password-runtime', { 'src/auth.ts': "const marker = 'demo123';\n" }, false);
    await runFixture('decoded-shared-password-unicode', { 'src/auth.ts': String.raw`const marker = 'd\u0065mo123';\n` }, false);
    await runFixture('decoded-shared-password-hex-test', { 'tests/auth.mjs': String.raw`const marker = 'd\x65mo123';\n` }, false);
    await runFixture('safe-identifiers', { 'src/safe.ts': `const key = schemaKey; const token = getToken(); const password = input.password;\nconst initialPassword = makePassword(); const sortKey = (row) => row.id; const dataKey: keyof Row = 'id'; const permissionKey = permission.key;\n`, '.env.example': 'PASSWORD=\nAPI_TOKEN=<replace-with-local-token>\nCLIENT_SECRET=${LOCAL_CLIENT_SECRET}\n' }, true);
    await runFixture('safe-regex', { 'tests/regex.mjs': String.raw`const graphScope = /https:\/\/graph\.microsoft\.com\/\.default/;\n` }, true);
    await runFixture('quoted-js-credential', { 'src/bad.ts': "const initialPassword = 'CompanyPass2026!';\n" }, false);
    await runFixture('template-js-credential', { 'server/bad.mjs': 'const refreshToken = `CompanyToken2026!`;\n' }, false);
    await runFixture('json-credential', { 'templates/import/bad.json': '{"apiKey":"CompanyKey2026!"}\n' }, false);
    await runFixture('env-credential', { '.env.example': 'API_TOKEN=CompanyToken2026!\n' }, false);
    await runFixture('yaml-credential', { 'server/config.yml': 'temporary_password: CompanyPass2026!\n' }, false);
    await runFixture('credential-uri', { 'src/bad.ts': "const endpoint = 'https://user:pass@example.test/api';\n" }, false);
    await runFixture('runtime-url', { 'src/bad.ts': "const endpoint = 'https://prod.customer.example.com/api';\n" }, false);
    await runFixture('escaped-runtime-url', { 'src/bad.ts': String.raw`const endpoint = 'https:\/\/prod.customer.example.com/api';\n` }, false);
    await runFixture('unicode-slash-runtime-url', { 'src/bad.ts': String.raw`const endpoint = 'https:\u002f\u002fprod.customer.example.com/api';\n` }, false);
    await runFixture('hex-slash-runtime-url', { 'src/bad.ts': String.raw`const endpoint = 'https:\x2f\x2fprod.customer.example.com/api';\n` }, false);
    await runFixture('protocol-relative-url', { 'src/bad.ts': "const endpoint = '//prod.customer.example.com/api';\n" }, false);
    await runFixture('yaml-protocol-relative-url', { 'server/config.yml': 'endpoint: //prod.customer.example.com/api\n' }, false);
    await runFixture('safe-comments-and-prose', { 'src/safe.ts': '// prod.customer.example.com is prose, not an endpoint\nconst ratio = total // divisor;\n', 'server/config.yml': '# //prod.customer.example.com is a comment\n' }, true);
    await runFixture('non-http-scheme-example', { 'docs/03-specifications/WOS01A_RETAINED_REQUIREMENTS.md': 'DATABASE_URL=postgresql://db.example.invalid/workos\n' }, true);
    await runFixture('non-http-scheme-userinfo', { 'docs/03-specifications/WOS01A_RETAINED_REQUIREMENTS.md': 'DATABASE_URL=postgresql://user:pass@db.example.invalid/workos\n' }, false);
    await runFixture('svg-namespace', { 'public/mark.svg': '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n' }, true);
    await runFixture('svg-w3c-runtime-url', { 'public/mark.svg': '<svg><a href="https://www.w3.org/2000/svg">bad</a></svg>\n' }, false);
    await runFixture('svg-w3c-http-non-namespace', { 'public/mark.svg': '<svg data-url="http://www.w3.org/2000/svg"></svg>\n' }, false);
    await runFixture('hostname-lookalike', { 'src/bad.ts': "const endpoint = 'https://graph.microsoft.com.evil.example/api';\n" }, false);
    await runFixture('runtime-provenance', { 'src/bad.ts': "const endpoint = 'https://github.com/customer/private-api';\n" }, false);
    await runFixture('private-key', { 'tests/key.txt': '-----BEGIN ENCRYPTED PRIVATE KEY-----\nnot-a-real-key\n' }, false);
    await runFixture('pgp-private-key', { 'src/key.txt': '-----BEGIN PGP PRIVATE KEY BLOCK-----\nnot-a-real-key\n' }, false);
    await runFixture('forbidden-path', { 'src/rut_session.ts': 'export const value = 1;\n' }, false);
    await runFixture('forbidden-brand', { 'src/bad.ts': "export const label = 'Boundaryless';\n" }, false);
    await runFixture('shared-legacy-copy', { 'shared/caption.mjs': "export const label = 'Authorized Internal Access';" }, false);
    await runFixture('shared-runtime-brand', { 'shared/caption.mjs': "export const label = 'WorkOS';" }, false);
    await runFixture('escaped-product-name', { 'server/label.mjs': String.raw`export const title = 'W\u006frkOS';` }, false);
    const row = 'synthetic,'.repeat(19) + 'retired';
    const withdrawn = new Set([sha256(row)]);
    for (const copy of [row, 'header\r\n' + row + '\r\n', '\uFEFF' + row, 'sample\n ' + row + ' \nother']) {
      assert.ok(containsRetiredExample(copy, withdrawn));
    }
    assert.ok(!containsRetiredExample(row + '-other', withdrawn));
    assert.equal(retiredRowCount, 3);
    const forbidden = new Set([sha256('synthetic exclusion\n'), sha256(Buffer.from([0xff, 0x00]))]);
    assert.ok(matchesExclusion(Buffer.from('synthetic exclusion\n'), forbidden));
    assert.ok(matchesExclusion(Buffer.from('synthetic exclusion\r\n'), forbidden));
    assert.ok(matchesExclusion(Buffer.from([0xff, 0x00]), forbidden));
    assert.ok(!matchesExclusion(Buffer.from('other content'), forbidden));
    const complete = path.join(fixtureRoot, 'safe-identifiers');
    const rejectedTree = (target, expected) => {
      const result = spawnSync(process.execPath, [scanner, target], {encoding:'utf8'});
      assert.equal(result.status, 1);
      assert.match(result.stderr, expected);
      assert.equal(result.stdout, '');
    };
    rejectedTree(path.join(fixtureRoot, 'missing'), /ENOENT/);
    await writeFile(path.join(complete, manifest), manifestBytes.subarray(1));
    rejectedTree(complete, /Unexpected source import manifest/);
    await writeFile(path.join(complete, manifest), manifestBytes);
    await rm(path.join(complete, 'public', 'sample.txt'));
    rejectedTree(complete, /Empty scan directory: public/);
    await writeFile(path.join(complete, 'public', 'sample.txt'), 'neutral');
    await rm(path.join(complete, 'package.json'));
    rejectedTree(complete, /ENOENT.*package\.json/);
    await writeFile(path.join(complete, 'package.json'), '{}');
    await symlink(path.join(complete, 'tests'), path.join(complete, 'src', 'link'), 'junction');
    rejectedTree(complete, /Unsupported scan entry/);
    const output = path.join(fixtureRoot, 'compiled');
    await mkdir(path.join(output, 'assets'), {recursive: true});
    const chunk = path.join(output, 'assets', 'caption.js');
    await writeFile(chunk, 'console.log("Buyer workspace")');
    assert.equal(await verifyFrontendBranding(output), 1);
    await writeFile(chunk, String.raw`console.log("Authorized Internal Acc\u0065ss")`);
    await assert.rejects(verifyFrontendBranding(output), /company-only access copy: assets\/caption\.js/);
    for (const lookalike of ['tests-old/auth.mjs', 'contest/auth.mjs', 'src/tests/auth.mjs']) {
      if (isRetainedTestPath(lookalike)) throw new Error(`Lookalike path entered retained-test boundary: ${lookalike}`);
    }
    try {
      isRetainedTestPath('../tests/auth.mjs');
      throw new Error('Traversal path did not fail closed');
    } catch (error) {
      if (!/Path escapes scan root/.test(error.message)) throw error;
    }
    if (!isRetainedTestPath('tests/auth.mjs')) throw new Error('Canonical retained-test path was rejected');
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
  console.log(JSON.stringify({ status: 'passed', check: 'adversarial-fixtures' }));
}
console.log(JSON.stringify({status:'passed', filesScanned:files.length, excludedRows:excluded.length,
  distinctExcludedHashes:excludedHashes.size, retiredEmployeeRows:retiredRowCount, roots:[...scanRoots, ...rootFiles]}, null, 2));
