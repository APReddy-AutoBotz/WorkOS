import assert from 'node:assert/strict';
import {readdirSync, readFileSync, statSync} from 'node:fs';
import {dirname, isAbsolute, relative, resolve} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const decoder = new TextDecoder('utf-8', {fatal:true});
const read = file => decoder.decode(readFileSync(resolve(root, file)));

const checkpoint = 'docs/00-control/IMPLEMENTATION_STATUS.md';
const entryPoints = ['README.md','CHANGELOG.md','docs/01-product/WORKFLOW_GUIDE.md',checkpoint];
const folders = readdirSync(resolve(root,'docs')).filter(name => /^0[0-5]-/.test(name));
const files = ['README.md', 'CHANGELOG.md', ...folders.flatMap(folder =>
  readdirSync(resolve(root,'docs',folder), {recursive:true})
    .filter(file => file.endsWith('.md')).map(file => 'docs/' + folder + '/' + file.replaceAll('\\','/')))];

test('current programme Markdown decodes as UTF-8 with no replacement characters', () => {
  assert.equal(folders.length,6);
  for (const file of files) {
    assert.doesNotThrow(() => assert.ok(!read(file).includes('\uFFFD')), file);
  }
});

// The guide and control documents use inline links and plain heading anchors.
test('local documentation links resolve inside the repository', t => {
  const headings = new Map();
  let count = 0;
  let anchors = 0;
  for (const source of files) {
    const markdown = read(source).replace(/^```[\s\S]*?^```/gm,'');
    const links = [...markdown.matchAll(/\]\(([^)]+)\)/g)]
      .map(match => match[1]).filter(url => !/^https?:\/\//i.test(url));
    if (entryPoints.includes(source)) assert.ok(links.length > 0, source);
    count += links.length;
    for (const url of new Set(links)) {
      const [path, fragment] = url.split('#');
      const target = path ? resolve(root,dirname(source),decodeURIComponent(path)) : resolve(root,source);
      const local = relative(root,target);
      const message = source + ' links to ' + url;
      assert.ok(!isAbsolute(local) && !local.startsWith('..'), message);
      assert.ok(statSync(target, {throwIfNoEntry:false}), message);
      if (!fragment) continue;
      anchors++;
      if (!headings.has(target)) {
        headings.set(target, [...read(target).matchAll(/^#{1,6} +(.+)$/gm)].map(match =>
          match[1].trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu,'').replaceAll(' ','-')));
      }
      assert.ok(headings.get(target).includes(decodeURIComponent(fragment)), message);
    }
  }
  t.diagnostic(files.length + ' files, ' + count + ' local links, ' + anchors + ' heading checks');
});

test('acceptance rows account for every charter workstream exactly once', () => {
  const charter = read('docs/00-control/PROGRAM_CHARTER.md');
  const weights = new Map([...charter.matchAll(/^\| (WOS-\d{2}) \| [^|]+ \| (\d+)% \|/gm)]
    .map(([, id, percent]) => [id, Number(percent)]));
  assert.equal([...weights.values()].reduce((sum, value) => sum + value, 0), 100);
  const summary = read(checkpoint).split('### Release decisions')[0];
  let accepted = 0;
  for (const [, decision, group, percent] of summary.matchAll(/^\| (Accepted|Open) \| ([^|]+) \| (\d+)% \|/gm)) {
    let total = 0;
    for (const id of group.split(', ')) {
      assert.ok(weights.has(id), 'Unknown or repeated workstream ' + id);
      total += weights.get(id);
      weights.delete(id);
    }
    assert.equal(total, Number(percent), group);
    if (decision === 'Accepted') accepted += total;
  }
  assert.deepEqual([...weights.keys()], [], 'Missing workstreams');
  const headline = summary.split('| Decision |')[0];
  assert.equal(headline.match(/(\d+)%/)?.[1], String(accepted), 'Headline acceptance weight');
});

test('the change index points to each runbook verification procedure', t => {
  const index = read(checkpoint).split('## Changes under review')[1]?.split(/^## /m)[0];
  assert.ok(index, 'Missing changes under review');
  const areas = [...index.matchAll(/^\| ([^|]+) \| \[/gm)].map(([,name]) => name);
  assert.equal(new Set(areas).size, areas.length, 'Each area has one index row');
  const runbook = read('docs/05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md').replace(/^```[\s\S]*?^```/gm,'');
  const procedures = [...runbook.matchAll(/^## (Verify .+)$/gm)].map(([,title]) => title.trim());
  assert.ok(procedures.length > 0);
  for (const title of procedures) {
    const anchor = title.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu,'').replaceAll(' ','-');
    assert.ok(index.includes('](../05-delivery/RELEASE_AND_OPERATIONS_RUNBOOK.md#' + anchor + ')'), title);
  }
  t.diagnostic(procedures.length + ' verification procedures linked from the change index');
});
