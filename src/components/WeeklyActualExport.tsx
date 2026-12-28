import { useLayoutEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { downloadCsvText } from '../lib/csv';
import { utilizationReportService } from '../services/api';
import { ApiClientError } from '../services/apiClient';
import { hasRatePermission, isRateContextCurrent, type RateContext } from '../services/rateCandidates';
import type { UtilizationReport } from '../types';

export function WeeklyActualExport({ report, context, onInvalidated }: {
  report: UtilizationReport;
  context?: RateContext | null;
  onInvalidated: (reason: 'changed' | 'denied') => void;
}) {
  const sending = useRef(false);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [state, setState] = useState<'idle' | 'sending' | 'complete' | 'error'>('idle');
  const { exportToken, sourceDate, summary } = report;
  if (report.localDemo || !exportToken || !context || !isRateContextCurrent(context) || !hasRatePermission('reports.export')) {
    return null;
  }

  const download = async () => {
    if (!mounted.current || sending.current || !isRateContextCurrent(context) || !hasRatePermission('reports.export')) return;
    sending.current = true;
    setState('sending');
    try {
      const file = await utilizationReportService.exportWeekly(
        { date: sourceDate, expectedWeeklyToken: exportToken }, summary.rows, context);
      if (!mounted.current || !file || !isRateContextCurrent(context) || !hasRatePermission('reports.export')) return;
      downloadCsvText(file.fileName, file.csv);
      setState('complete');
    } catch (error) {
      // Switching lenses unmounts this control but keeps the same scoped overview.
      if (!isRateContextCurrent(context)) return;
      if (error instanceof ApiClientError && [401, 403, 404, 409].includes(error.status)) {
        onInvalidated(error.status === 409 ? 'changed' : 'denied');
      } else if (mounted.current) {
        setState('error');
      }
    } finally {
      sending.current = false;
    }
  };

  return (
    <div className="mt-4 border-t border-border-light pt-4 text-sm">
      <button type="button" disabled={state === 'sending'} onClick={download}
        aria-describedby="weekly-export-scope"
        className="btn-secondary inline-flex min-h-11 items-center gap-2 disabled:cursor-not-allowed disabled:opacity-60">
        <Download size={16} aria-hidden="true" />
        {state === 'sending' ? 'Preparing weekly CSV…' : 'Export weekly CSV'}
      </button>
      <p id="weekly-export-scope" className="mt-2">
        Includes all {summary.rows} eligible workers through {sourceDate} UTC, regardless of list filters.
      </p>
      {state === 'complete' && <p role="status" className="mt-2">Weekly CSV verified. Download started.</p>}
      {state === 'error' && <p role="alert" className="mt-2 text-heading">Weekly export could not be verified. Check export history before retrying.</p>}
    </div>
  );
}
