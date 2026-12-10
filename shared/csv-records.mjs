import {quoteCsvCell} from './csv-cell.mjs';

export const toCsv = (rows) => {
  if (rows.length === 0) return '';
  const headers = Array.from(rows.reduce((set, row) => {
    Object.keys(row).forEach(key => set.add(key));
    return set;
  }, new Set()));
  return [headers, ...rows.map(row => headers.map(header => row[header] ?? ''))]
    .map(row => row.map(quoteCsvCell).join(','))
    .join('\n');
};
