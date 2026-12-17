import {readFile, readdir} from 'node:fs/promises';
import path from 'node:path';

export const brandingPathRules = [
  ['reference-company path', /boundaryless/i],
  ['RUT path token', /(^|[._/\-])rut([._/\-]|$)/i],
  ['old logo or wordmark path', /(?:boundaryless|rut|legacy|old)[-_]?(?:logo|mark|wordmark)|workos-(?:logo|wordmark)(?:-mini)?/i],
];

export const brandingContentRules = [
  ['reference brand/domain', /Boundaryless|boundaryless\.com/i],
  ['RUT runtime token', /(^|[^A-Za-z0-9])rut(?=$|[^A-Za-z0-9])/i],
  ['old logo/wordmark reference', /boundaryless[-_ ]?(?:logo|mark|wordmark)|workos-(?:logo|wordmark)(?:-mini)?/i],
  ['company-only access copy', /Authorized Internal Access|Internal workforce planning workspace|Boundaryless-WorkOS Workforce Operations Core/i],
];

export const decodeTextEscapes = text => text
  .replace(/\\u\{([0-9a-f]{1,6})\}/gi, (_, value) => String.fromCodePoint(Number.parseInt(value, 16)))
  .replace(/\\u([0-9a-f]{4})/gi, (_, value) => String.fromCharCode(Number.parseInt(value, 16)))
  .replace(/\\x([0-9a-f]{2})/gi, (_, value) => String.fromCharCode(Number.parseInt(value, 16)));

export async function verifyFrontendBranding(root) {
  let filesChecked = 0;
  const findings = [];
  async function visit(directory) {
    for (const entry of await readdir(directory, {withFileTypes: true})) {
      const file = path.join(directory, entry.name);
      const relative = path.relative(root, file).split(path.sep).join('/');
      for (const [name, pattern] of brandingPathRules) {
        if (pattern.test(relative)) findings.push(name + ': ' + relative);
      }
      if (entry.isDirectory()) {
        await visit(file);
        continue;
      }
      if (!entry.isFile()) throw new Error('Unverified frontend asset: ' + relative);
      const text = await readFile(file, 'utf8');
      const decoded = decodeTextEscapes(text);
      for (const [name, pattern] of brandingContentRules) {
        if (pattern.test(text) || pattern.test(decoded)) findings.push(name + ': ' + relative);
      }
      filesChecked++;
    }
  }
  await visit(root);
  if (findings.length) throw new Error('Frontend branding check failed\n' + findings.sort().join('\n'));
  return filesChecked;
}
