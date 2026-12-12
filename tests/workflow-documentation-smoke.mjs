import assert from 'node:assert/strict';
import {readdirSync, readFileSync, statSync} from 'node:fs';
import {dirname, isAbsolute, relative, resolve} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const decoder = new TextDecoder('utf-8', {fatal:true});
const read = file => decoder.decode(readFileSync(resolve(root, file)));

test('current programme Markdown decodes as UTF-8 with no replacement characters', () => {
  const folders = readdirSync(resolve(root,'docs')).filter(name => /^0[0-5]-/.test(name));
  assert.equal(folders.length,6);
  const files = ['README.md', ...folders.flatMap(folder =>
    readdirSync(resolve(root,'docs',folder), {recursive:true})
      .filter(file => file.endsWith('.md')).map(file => resolve(root,'docs',folder,file)))];
  for (const file of files) {
    assert.doesNotThrow(() => assert.ok(!read(file).includes('\uFFFD')), file);
  }
});

// The two navigation documents use inline Markdown links and plain heading anchors.
for (const source of ['README.md','docs/01-product/WORKFLOW_GUIDE.md']) {
  test(source + ' navigation resolves to local files, directories and headings', () => {
    const markdown = read(source);
    const links = [...markdown.matchAll(/\]\(([^)]+)\)/g)]
      .map(match => match[1]).filter(url => !/^https?:\/\//i.test(url));
    assert.ok(links.length > 0);
    for (const url of new Set(links)) {
      const [path, fragment] = url.split('#');
      const target = path ? resolve(root,dirname(source),decodeURIComponent(path)) : resolve(root,source);
      const local = relative(root,target);
      assert.ok(!isAbsolute(local) && !local.startsWith('..'), url);
      assert.ok(statSync(target, {throwIfNoEntry:false}), url);
      if (!fragment) continue;
      const headings = [...read(target).matchAll(/^#{1,6} +(.+)$/gm)].map(match =>
        match[1].trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu,'').replaceAll(' ','-'));
      assert.ok(headings.includes(decodeURIComponent(fragment)), url);
    }
  });
}
