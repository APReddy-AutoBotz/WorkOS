import assert from 'node:assert/strict';
import {readFileSync,statSync} from 'node:fs';
import {resolve,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('../',import.meta.url));
const {scripts} = JSON.parse(readFileSync(resolve(root,'package.json'),'utf8'));

// Validate the simple Node entry points and chained npm aliases used by this package.
// Never execute package commands when checking the manifest.
function inspect(commands, isFile) {
  const failures = [];
  const pending = new Set();
  const visited = new Set();
  const visit = name => {
    if (pending.has(name)) {
      failures.push('Circular script reference at ' + name);
      return;
    }
    if (visited.has(name)) return;
    pending.add(name);
    for (const part of commands[name].split(/\s*(?:&&|\|\||;)\s*/)) {
      const alias = /^npm run(?:-script)?\s+([^\s]+)/.exec(part)?.[1];
      if (alias) {
        if (Object.hasOwn(commands,alias)) visit(alias);
        else failures.push(name + ' refers to missing script ' + alias);
        continue;
      }
      if (!/^node\s/.test(part)) continue;
      const path = /^node\s+(?:(?:--test|--import\s+tsx)\s+)*([^\s]+)/.exec(part)?.[1];
      if (!path || !isFile(path)) failures.push(name + ' has no local Node entry point for ' + part);
    }
    pending.delete(name);
    visited.add(name);
  };
  Object.keys(commands).forEach(visit);
  return failures.sort();
}

test('Node entry points and npm aliases in the package manifest resolve', () => {
  const failures = inspect(scripts, path => {
    const full = resolve(root,path);
    const local = relative(root,full);
    return !isAbsolute(local) && !local.startsWith('..') && statSync(full,{throwIfNoEntry:false})?.isFile();
  });
  assert.deepEqual(failures,[]);
});

test('report missing Node files, missing aliases and cycles without executing commands', () => {
  const synthetic = {
    valid:'node --import tsx tests/present.mjs',
    chain:'npm run valid && node --test tests/absent.cjs && npm run removed',
    one:'npm run two',
    two:'npm run one',
  };
  assert.deepEqual(inspect(synthetic, file => file==='tests/present.mjs'),[
    'Circular script reference at one',
    'chain has no local Node entry point for node --test tests/absent.cjs',
    'chain refers to missing script removed',
  ]);
});
