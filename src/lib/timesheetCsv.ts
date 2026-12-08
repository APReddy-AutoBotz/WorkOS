import type {TimesheetSummary} from '../types';
import {timesheetApprovalCsvHeader, timesheetApprovalCsvLine} from '../../shared/timesheet-approval-csv.mjs';

export async function buildTimesheetCsv(timesheets: TimesheetSummary[], signal: AbortSignal) {
  const chunks: BlobPart[] = [timesheetApprovalCsvHeader];
  let lines: string[] = [];
  let rowCount = 0;
  let deadline = performance.now() + 8;
  signal.throwIfAborted();
  for (const sheet of timesheets) {
    for (const entry of sheet.entries) {
      lines.push(timesheetApprovalCsvLine(sheet, entry));
      rowCount++;
      if (lines.length >= 256 || performance.now() >= deadline) {
        chunks.push(lines.join(''));
        lines = [];
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        signal.throwIfAborted();
        deadline = performance.now() + 8;
      }
    }
  }
  chunks.push(lines.join(''));
  return {blob: new Blob(chunks, {type: 'text/csv;charset=utf-8'}), rowCount};
}
