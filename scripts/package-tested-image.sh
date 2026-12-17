#!/usr/bin/env bash
# Package the image tested by CI. The output directory must be new.
set -euo pipefail
if [[ $# != 3 ]]; then
  echo "Usage: $0 IMAGE CHECKED_OUT_COMMIT NEW_DIRECTORY" >&2
  exit 2
fi
image=$1
revision=$2
out=$3
[[ "$revision" =~ ^[[:xdigit:]]{40}$ && "$(git rev-parse HEAD)" == "$revision" ]] || { echo "Source revision mismatch" >&2; exit 1; }
image_id=$(docker image inspect --format '{{.Id}}' "$image")
label=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image_id")
[[ "$label" == "$revision" ]] || { echo "Container revision mismatch" >&2; exit 1; }
# Compare all application inputs copied into the runtime with the committed Git blobs.
verify_source=$(cat <<'NODE'
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { join, sep } from 'node:path';
import { getMigrationManifest } from './server/migration-runner.mjs';

const expected = new Map();
for (const entry of readFileSync(0, 'utf8').split('\0').filter(Boolean)) {
  const tab = entry.indexOf('\t');
  const [mode, type, sha] = entry.slice(0, tab).split(' ');
  assert.equal(type, 'blob', 'Expected a Git blob for each runtime source path');
  expected.set(entry.slice(tab + 1), {mode, sha});
}
const paths = ['package.json', 'package-lock.json'];
for (const directory of ['server', 'shared']) {
  for (const entry of readdirSync(directory, {recursive: true, withFileTypes: true})) {
    if (!entry.isDirectory()) paths.push(join(entry.parentPath, entry.name).split(sep).join('/'));
  }
}
assert.deepEqual(paths.sort(), [...expected.keys()].sort(),
  'Image application source paths differ from the committed source.');

for (const path of paths) {
  const source = expected.get(path);
  const stat = lstatSync(path);
  assert.ok(source.mode === '120000' ? stat.isSymbolicLink() : stat.isFile(),
    'Image application source type differs for ' + path);
  const data = stat.isSymbolicLink() ? readlinkSync(path, {encoding: 'buffer'}) : readFileSync(path);
  const blob = createHash('sha1').update('blob ' + data.length + '\0').update(data).digest('hex');
  assert.equal(blob, source.sha, 'Image application source bytes differ for ' + path);
}

const migrations = (await getMigrationManifest()).map(entry =>
  entry.baseline ? 'server/schema.sql' : 'server/migrations/' + entry.file).sort();
const expectedMigrations = paths.filter(path => /^server\/(schema\.sql|migrations\/[^/]+\.sql)$/.test(path));
assert.deepEqual(migrations, expectedMigrations, 'Image migration manifest differs from the committed source.');
console.log('Verified ' + paths.length + ' committed application files and ' + migrations.length + ' migration inputs.');
NODE
)
if ! git ls-tree -rz --full-tree "$revision" -- package.json package-lock.json server shared |
  docker run --rm -i --network none "$image_id" node --input-type=module -e "$verify_source"; then
  echo "Build from a Git archive of the exact revision with line-ending conversion disabled." >&2
  exit 1
fi
docker run --rm --network none "$image_id" sh -ec '
  for tool in npm npx corepack yarn yarnpkg; do
    if command -v "$tool" >/dev/null; then
      echo "Build tool found in runtime: $tool" >&2
      exit 1
    fi
  done'
mkdir -- "$out"
# Extract the build-stage SBOM and match it to the tested image's installed packages.
docker run --rm --network none "$image_id" cat /usr/local/share/workos/npm-runtime.cdx.json > "$out/npm-runtime.cdx.json"
docker run --rm -i --network none "$image_id" node --input-type=module - \
  < scripts/image-third-party-notices.mjs > "$out/npm-third-party-notices.json"
node --input-type=module - "$out/npm-runtime.cdx.json" "$out/npm-third-party-notices.json" <<'NODE'
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const bom=JSON.parse(readFileSync(process.argv[2],'utf8'));
const app=JSON.parse(readFileSync('package.json','utf8'));
assert.equal(bom.bomFormat,'CycloneDX');
const rootRef=app.name+'@'+app.version;
assert.equal(bom.metadata.component['bom-ref'],rootRef);
assert.ok(bom.dependencies.some(edge=>edge.ref===rootRef && edge.dependsOn.length>0));
assert.equal(bom.metadata.component.version,app.version);
assert.ok(bom.components.length>0 && bom.dependencies.length>0);
const installed=JSON.parse(readFileSync(process.argv[3],'utf8')).packages;
const byLocation=([left],[right])=>left.localeCompare(right);
const inventoried=bom.components.map(pkg=>[
  pkg.properties?.find(property=>property.name==='cdx:npm:package:path')?.value,
  pkg.name,
  pkg.version,
]);
assert.ok(inventoried.every(([path])=>typeof path==='string' && path.startsWith('node_modules/')));
assert.deepEqual(inventoried.sort(byLocation),installed.map(pkg=>[pkg.location,pkg.name,pkg.version]).sort(byLocation));
NODE
docker run --rm --network none "$image_id" apk info -v | LC_ALL=C sort > "$out/alpine-packages.txt"
docker run --rm --network none "$image_id" cat /app/dist/stylesheet-notices.txt > "$out/stylesheet-notices.txt"
test -s "$out/stylesheet-notices.txt"
test -s "$out/alpine-packages.txt"
docker save "$image_id" | gzip -1 > "$out/image.tar.gz"
node scripts/verify-tested-image.mjs "$out" "$revision" --prepare
