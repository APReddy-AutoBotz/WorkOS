import {useEffect, useRef, useState} from 'react';
import {CalendarClock, ClipboardList, Download, FolderOpen, Loader2, ShieldCheck, Users} from 'lucide-react';
import {getOrganizationScope} from '../../services/apiClient';
import {beginTrackedExport, EXPORT_SCOPE_SWITCH_NOTICE} from '../../lib/exportScopeNotice';
import {downloadReportExport, getReportExportOptions, type ReportReceipt} from '../../lib/reportExport';
import {Badge} from '../ui/Badge';

const icons = {
  Workforce: Users, Delivery: FolderOpen, Planning: CalendarClock,
  Time: ClipboardList, Governance: ShieldCheck,
};

type Feedback = {id: string; text: string; warning?: boolean};

export function ReportDownloads({onStart, onSettled}: {
  onStart?: () => void;
  onSettled?: () => void;
}) {
  const options = getReportExportOptions();
  const scope = getOrganizationScope();
  const [pending, setPending] = useState('');
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [switching, setSwitching] = useState(false);
  const generation = useRef(0);
  const active = useRef(false);
  const switchingScope = useRef(false);

  useEffect(() => {
    const reset = (waiting: boolean) => {
      generation.current += 1;
      switchingScope.current = waiting;
      setSwitching(waiting);
      setFeedback(null);
    };
    const requested = () => reset(true);
    const changed = () => reset(false);
    window.addEventListener('workos:organization-scope-switch-requested', requested);
    window.addEventListener('workos:organization-scope-changed', changed);
    return () => {
      ++generation.current;
      window.removeEventListener('workos:organization-scope-switch-requested', requested);
      window.removeEventListener('workos:organization-scope-changed', changed);
    };
  }, []);

  const download = async (id: string) => {
    if (active.current || switchingScope.current) return;
    active.current = true;
    const version = generation.current;
    const current = () => version === generation.current;
    const finish = beginTrackedExport();
    onStart?.();
    setPending(id);
    setFeedback(null);
    try {
      let confirmation = 'Download started and export history updated.';
      const onReceipt = ({fileName, recordCount, generatedAt, sourceDate}: ReportReceipt) => {
        const stamp = new Date(generatedAt).toISOString().replace('T', ' ').slice(0, 19);
        const asOf = sourceDate ? ` · As of ${sourceDate}` : '';
        confirmation = `Download started for ${fileName} · ${recordCount} ${recordCount === 1 ? 'row' : 'rows'}${asOf} · Generated ${stamp} UTC`;
      };
      const outcome = await downloadReportExport(id, {current, onReceipt});
      if (!current()) return;
      if (outcome === 'completed') {
        setFeedback({id, text:confirmation});
      } else if (outcome === 'cancelled') {
        setFeedback({id, warning:true, text:'Access or scope changed. No file was downloaded. Check the original export history before retrying.'});
      } else if (outcome === 'completed-original-scope') {
        setFeedback({id, warning:true, text:EXPORT_SCOPE_SWITCH_NOTICE});
      } else {
        setFeedback({id, warning:true, text:'The file may have downloaded. Check export history in the original scope before retrying.'});
      }
    } catch {
      if (current()) setFeedback({id, warning:true, text:'Export could not be confirmed. Check your access and export history before retrying.'});
    } finally {
      active.current = false;
      setPending('');
      finish();
      onSettled?.();
    }
  };

  return (
    <section aria-label="Available reports" className="@container min-w-0 rounded-xl border border-border-light bg-white text-sm shadow-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-light bg-bg-secondary px-4 py-3 sm:px-5">
        <h2 className="text-base">Available reports ({options.length})</h2>
        <p>{[scope?.organizationName, scope?.legalEntityName].filter(Boolean).join(' / ') || 'Current access scope'}</p>
      </div>
      {switching && <p role="status" className="p-4">Checking organization access. If the change fails, reload before exporting.</p>}
      {!options.length && <p role="status" className="p-5">No reports are available for this role. Check your export and report access.</p>}
      <ul className="divide-y divide-border-light">
        {options.map(({id, title, category, description}) => {
          const Icon = icons[category];
          const busy = pending === id;
          return (
            <li key={id} className="p-4 hover:bg-bg-secondary sm:px-5">
              <div className="grid items-center gap-3 @[36rem]:grid-cols-[auto_1fr_auto]">
                <div className="hidden size-10 items-center justify-center rounded-lg bg-primary-soft text-primary-strong @[36rem]:flex">
                  <Icon size={20} aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="min-w-0 text-sm font-semibold">{title}</h3>
                    <Badge>{category}</Badge>
                  </div>
                  <p className="mt-1 leading-relaxed">{description}</p>
                </div>
                <button type="button" aria-label={`Download ${title} CSV`} title={`Download ${title}`}
                  aria-busy={busy} aria-disabled={Boolean(pending) || switching} onClick={() => download(id)}
                  className="btn-secondary inline-flex min-h-11 items-center justify-center gap-2 font-semibold aria-disabled:cursor-not-allowed aria-disabled:opacity-60">
                  {busy ? <Loader2 size={16} aria-hidden="true" className="motion-safe:animate-spin" /> : <Download size={16} aria-hidden="true" />}
                  {busy ? 'Preparing…' : 'Download CSV'}
                </button>
              </div>
              {feedback?.id === id && <p role={feedback.warning ? 'alert' : 'status'}
                className={feedback.warning ? 'mt-3 rounded-lg bg-amber-50 p-3 text-amber-900' : 'mt-3 rounded-lg bg-emerald-50 p-3 tabular-nums text-emerald-900'}>
                {feedback.text}
              </p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
