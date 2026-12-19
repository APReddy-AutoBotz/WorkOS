const exactFields = new Set(['categoryCode', 'sourceNamespace', 'externalWorklogId']);

/** Split logical records once. Commercial drafts retain their own whitespace and blank-row rules. */
export function readCsvRecords(csv, {commercial = false} = {}) {
  const text = csv.replace(/^\uFEFF/, '');
  const records = [];
  let record = [];
  let cell = '';
  let quoted = false;
  let closed = false;
  let explicitCell = false;
  function finishCell() {
    // Keep exact source keys and intentional whitespace inside quoted fields.
    const exact = !commercial && records.length > 0 && (closed || exactFields.has(records[0][record.length]));
    record.push(exact ? cell : cell.trim());
    cell = '';
    closed = false;
  }
  function finishRecord() {
    finishCell();
    // A delimiter-only operational row still needs validation and a row number.
    if (commercial ? record.some(Boolean) : record.length > 1 || record[0] !== '' || explicitCell) {
      records.push(record);
    }
    explicitCell = false;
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
    } else if (char === '"' && !cell && !closed) {
      explicitCell = true;
      quoted = true;
    } else if (closed || char === '"') throw new Error('Check for malformed CSV quotes.');
    else cell += char;
  }
  if (quoted) throw new Error('Close the last quoted CSV cell.');
  finishRecord();
  return records;
}

export function parseImportCsv(csv) {
  const [headers = [], ...records] = readCsvRecords(csv);
  if (headers.some(header => !header)) throw new Error('Give every CSV column a name.');
  if (new Set(headers).size !== headers.length) throw new Error('Use each CSV column name only once.');
  const rows = records.map((cells, index) => {
    if (cells.length !== headers.length) {
      const unit = cells.length === 1 ? 'field' : 'fields';
      throw new Error(`CSV row ${index + 2} has ${cells.length} ${unit}. Expected ${headers.length}.`);
    }
    return Object.fromEntries(headers.map((header, i) => [header, cells[i]]));
  });
  return {headers, rows};
}
