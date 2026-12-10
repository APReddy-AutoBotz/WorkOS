import {toCsv} from '../../shared/csv-records.mjs';
export {toCsv} from '../../shared/csv-records.mjs';

export const downloadCsvText = (fileName: string, csv: string) => {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
};
export const downloadCsv = (fileName: string, rows: object[]) => downloadCsvText(fileName,toCsv(rows));
