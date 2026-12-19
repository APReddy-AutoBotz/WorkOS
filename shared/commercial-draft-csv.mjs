import {readCsvRecords} from './import-csv.mjs';

export const commercialDraftImportChannel = 'Commercial Drafts';
export const commercialDraftImportSchema = 'commercial-drafts/1';
export const commercialDraftImportMaxRows = 200;
export const commercialDraftImportColumns = [
  'recordType', 'identifier', 'name', 'model', 'clientId', 'ownerId', 'contractNumber',
  'attributionId', 'startsOn', 'endsOn', 'effectiveFrom', 'currency', 'amount',
  'billingTerms', 'terms', 'reason',
];

/** Read one logical record per row, preserving line breaks and escaped quotes inside quoted cells. */
export function parseCommercialDraftCsv(csv) {
  const records = readCsvRecords(csv, {commercial:true});
  const [headers = [], ...body] = records;
  const expected = new Set(commercialDraftImportColumns);
  if (headers.length !== expected.size || new Set(headers).size !== expected.size || headers.some(header => !expected.has(header))) {
    throw new Error('Use each column from the Commercial Drafts template once.');
  }
  if (body.length === 0 || body.length > commercialDraftImportMaxRows) throw new Error('Choose a CSV with 1–200 commercial data rows.');
  const rows = body.map(cells => {
    if (cells.length !== headers.length) throw new Error('Each commercial CSV row must match the template column count.');
    return Object.fromEntries(headers.map((header, index) => [header, cells[index]]));
  });
  return {headers, rows};
}
