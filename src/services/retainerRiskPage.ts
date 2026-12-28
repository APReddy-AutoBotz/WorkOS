import * as z from 'zod';

const source = {
  contractId: z.string().min(1), number: z.string().min(1),
  versionId: z.string().min(1), version: z.number().int().positive(),
};
const period = {startsOn: z.string().date(), endsOn: z.string().date()};
const finding = z.discriminatedUnion('kind', [
  z.object({...source, kind: z.literal('missing_policy')}).strict(),
  z.object({...source, kind: z.literal('missing_assignments')}).strict(),
  z.object({...source, kind: z.literal('owner_unavailable'), count: z.number().int().positive()}).strict(),
  z.object({...source, ...period, kind: z.literal('review_terms')}).strict(),
  z.object({...source, ...period, kind: z.enum(['overconsumption', 'expiry']),
    hours: z.string().regex(/^\d+(?:\.\d+)?$/).regex(/[1-9]/)}).strict(),
]);

export const retainerRiskPage = z.object({
  asOf: z.string().date(),
  scannedVersions: z.number().int().min(0).max(10),
  findings: z.array(finding).max(2400),
  nextAfter: z.string().min(1).max(200).nullable(),
}).strict();

export type RetainerRiskPage = z.infer<typeof retainerRiskPage>;
export type RetainerFinding = RetainerRiskPage['findings'][number];

// The API scans up to ten versions in generated ID order. Versions without
// findings still count towards the page and may supply its continuation.
export function matchesRiskScan(page: RetainerRiskPage, after: string | null, routing: boolean) {
  if (page.nextAfter && (page.scannedVersions !== 10 || (after && page.nextAfter <= after))) return false;
  const versions = new Map<string, RetainerFinding>();
  const seen = new Set<string>();
  let previous = after;
  for (const row of page.findings) {
    if (routing !== (row.kind === 'missing_assignments' || row.kind === 'owner_unavailable')) return false;
    if ((after && row.versionId <= after) || (previous && row.versionId < previous) ||
        (page.nextAfter && row.versionId > page.nextAfter)) return false;
    previous = row.versionId;
    const first = versions.get(row.versionId);
    if (!first) versions.set(row.versionId, row);
    else if (first.contractId !== row.contractId || first.version !== row.version || first.number !== row.number ||
      !('startsOn' in first) || !('startsOn' in row)) return false;
    if ('startsOn' in row) {
      if (row.endsOn < row.startsOn || row.startsOn > page.asOf ||
          (row.kind === 'expiry' && row.endsOn >= page.asOf)) return false;
      const key = JSON.stringify([row.versionId, row.startsOn]);
      if (seen.has(key)) return false;
      seen.add(key);
    }
  }
  return versions.size <= page.scannedVersions;
}
