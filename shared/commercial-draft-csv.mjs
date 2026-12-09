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
  const text = csv.replace(/^\uFEFF/, '');
  const records = [];
  let record = [];
  let cell = '';
  let quoted = false;
  let closed = false;
  function finishCell() {
    record.push(cell.trim());
    cell = '';
    closed = false;
  }
  function finishRecord() {
    finishCell();
    if (record.some(Boolean)) records.push(record);
    record = [];
  }
  for (let cursor = 0; cursor < text.length; cursor++) {
    const char = text[cursor];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[cursor + 1] === '"') {
        cell += '"';
        cursor++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (char === ',') finishCell();
    else if (char === '\n' || char === '\r') {
      finishRecord();
      if (char === '\r' && text[cursor + 1] === '\n') cursor++;
    } else if (char === '"' && !cell && !closed) quoted = true;
    else if (closed || char === '"') throw new Error('Check for malformed CSV quotes.');
    else cell += char;
  }
  if (quoted) throw new Error('Close the last quoted CSV cell.');
  finishRecord();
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
