import {createHash} from 'node:crypto';

// The historical employee example was distributed under an allowed path.
// Match its three retired data lines even when renamed or copied individually.
// Only fingerprints belong here. Never log example values or the matched line.
const retiredRows = new Set([
  'd91c74adf3c3f3c35cf3e8fc4263dbc6c4b208d90dcb5049c84685cd0e24fa08',
  '83af8d3781d5d1e65f70d870ce1e66655e48dd6161342be9ae78acaf3d94cf42',
  '8879f803786a8ca53cfddb3895dba0f68c875be8e14cb581f41d833358133ebc',
]);
export const retiredRowCount = retiredRows.size;

export function containsRetiredExample(text, fingerprints = retiredRows) {
  // All three unquoted rows have at least 20 fields. Skip unrelated lines.
  for (const line of text.split(/[\r\n]/)) {
    if (line.includes(',') && line.split(',', 20).length === 20 && fingerprints.has(createHash('sha256').update(line.trim()).digest('hex'))) return true;
  }
  return false;
}
