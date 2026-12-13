import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {publicFrontendEnvironment} from '../scripts/frontend-environment.mjs';

const publicSettings = {VITE_APP_MODE: 'production', VITE_ALLOW_TEST_FALLBACK: 'false'};
const reverseOrder = Object.fromEntries(Object.entries(publicSettings).reverse());
const serializedSettings = settings => JSON.stringify(publicFrontendEnvironment(settings, 'production', true));
assert.equal(serializedSettings(publicSettings), serializedSettings(reverseOrder),
  'public build settings must serialize identically in either host enumeration order');
assert.equal(serializedSettings(publicSettings), serializedSettings({
  VITE_ALLOW_TEST_FALLBACK: 'false', APP_MODE: 'production', PRIVATE_BUILD_INPUT: 'internal',
}), 'equivalent resolved settings must produce the same public bundle input');

const sourceDocument = readFileSync('index.html', 'utf8');
assert.doesNotMatch(sourceDocument, /import\.meta\.env\.VITE_PRODUCT_(?:NAME|LOGO_URL)/);
assert.match(sourceDocument, /<title>WorkOS<\/title>/);
assert.match(sourceDocument, /id="workos-favicon"[\s\S]*href="\/workos-mark\.svg"/);

const withoutBrandEnvironment = () => {
  const environment = {...process.env};
  delete environment.VITE_PRODUCT_NAME;
  delete environment.VITE_PRODUCT_LOGO_URL;
  return environment;
};

const walkText = root => {
  const result = [];
  for (const name of readdirSync(root).sort()) {
    const file = path.join(root, name);
    if (statSync(file).isDirectory()) result.push(walkText(file));
    else result.push(readFileSync(file, 'utf8'));
  }
  return result.join('\n');
};

// Build from real frontend inputs in a private directory. Dependencies resolve
// from the checkout, while the build script resolves public and dist locally.
const inputs = [
  'index.html', 'package.json', 'tsconfig.json', 'src', 'shared', 'public',
  'scripts/build-frontend.mjs', 'scripts/frontend-branding.mjs',
  'scripts/frontend-environment.mjs', 'scripts/frontend-styles.mjs',
];
const build = (cwd, env) => {
  execFileSync(process.execPath, ['scripts/build-frontend.mjs'], {cwd, env, stdio:'inherit'});
  return {
    document: readFileSync(path.join(cwd, 'dist/index.html'), 'utf8'),
    output: walkText(path.join(cwd, 'dist')),
  };
};

const assertDocumentMetadata = (document, title, logoUrl) => {
  assert.match(document, new RegExp(`<title>${title}<\\/title>`));
  assert.match(
    document,
    new RegExp(`id="workos-favicon"[\\s\\S]*href="${logoUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`),
  );
  assert.doesNotMatch(document, /%VITE_[A-Z0-9_]+%/);
  assert.doesNotMatch(document, /import\.meta\.env\.VITE_PRODUCT_(?:NAME|LOGO_URL)/);
};

const currentDocument = () => existsSync('dist/index.html') ? readFileSync('dist/index.html', 'utf8') : null;
const before = currentDocument();
mkdirSync('build', {recursive:true});
const buildRoot = path.join(realpathSync('.'), 'build');
assert.equal(realpathSync('build'), buildRoot, 'Expected a local build directory');
const workspace = mkdtempSync(path.join(buildRoot, 'metadata-'));
try {
  for (const source of inputs) cpSync(source, path.join(workspace, source), {recursive:true});
  const defaultBuild = build(workspace, withoutBrandEnvironment());
  assertDocumentMetadata(defaultBuild.document, 'WorkOS', '/workos-mark.svg');
  assert.doesNotMatch(defaultBuild.output, /%VITE_[A-Z0-9_]+%/);

  const configuredEnvironment = withoutBrandEnvironment();
  configuredEnvironment.VITE_PRODUCT_NAME = 'Synthetic Product';
  configuredEnvironment.SERVER_ONLY_BUILD_FIXTURE = 'private-build-environment-canary';
  configuredEnvironment.VITE_PRODUCT_LOGO_URL = '/synthetic-mark.svg';
  const configuredBuild = build(workspace, configuredEnvironment);
  assertDocumentMetadata(configuredBuild.document, 'Synthetic Product', '/synthetic-mark.svg');
  assert.doesNotMatch(configuredBuild.output, /%VITE_[A-Z0-9_]+%/);
  assert.match(configuredBuild.output, /Synthetic Product/);
  assert.doesNotMatch(configuredBuild.output, /private-build-environment-canary/);
  assert.match(configuredBuild.output, /\/synthetic-mark\.svg/);

  const fixture = mkdtempSync(path.join(workspace, 'public', 'branding-smoke-'));
  writeFileSync(path.join(fixture, 'old-logo.svg'), '<svg/>');
  const rejected = spawnSync(process.execPath, ['scripts/build-frontend.mjs'], {
    cwd: workspace, env: configuredEnvironment, encoding: 'utf8',
  });
  assert.equal(rejected.status, 1, rejected.stderr);
  assert.ok(rejected.stderr.includes('old logo or wordmark path: ' + path.basename(fixture) + '/old-logo.svg'), rejected.stderr);
  assert.equal(walkText(path.join(workspace, 'dist')), configuredBuild.output);
} finally {
  assert.equal(path.dirname(realpathSync(workspace)), buildRoot);
  rmSync(workspace, {recursive:true, force:true});
}
assert.equal(currentDocument(), before, 'Metadata checks must preserve the checkout build');

console.log(JSON.stringify({
  status: 'passed',
  modes: ['default-neutral-build', 'configured-white-label-build', 'rejected-legacy-asset-preserves-build'],
  emittedDocumentMetadataVerified: true,
  checkoutBuildPreserved: true,
}, null, 2));
