import {useEffect, useId, useRef, useState} from 'react';
import {Building2, Search, CalendarClock, ClipboardList, Download, FolderOpen, Loader2, ShieldCheck, Users} from 'lucide-react';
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
  const group = useId();
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All');
  const categories = [...new Set(options.map(option => option.category))];
  const selected = categories.some(name => name === category) ? category : 'All';
  const text = query.trim().toLowerCase();
  const filtered = options.filter(option => (selected === 'All' || selected === option.category)
    && [option.title, option.description, option.category].some(value => value.toLowerCase().includes(text)));
  const locked = Boolean(pending) || switching;
  const lastReport = options.find(option => option.id === feedback?.id);

  useEffect(() => {
    const reset = (waiting: boolean) => {
      generation.current += 1;
      switchingScope.current = waiting;
      setSwitching(waiting);
      setFeedback(null);
      setQuery('');
      setCategory('All');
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
      <div className="space-y-3 border-b border-border-light p-4 sm:px-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg">Available reports ({options.length})</h2>
            <p className="mt-1 flex items-start gap-1.5 text-sm">
              <Building2 aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
              <span>{[scope?.organizationName, scope?.legalEntityName].filter(Boolean).join(' / ') || 'Current access scope'}</span>
            </p>
          </div>
          {options.length > 0 && <label className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg border border-slate-300 px-3 focus-within:ring-2 focus-within:ring-heading @[38rem]:w-72">
            <Search size={17} aria-hidden="true" className="shrink-0" />
            <input ref={search} type="search" value={query} disabled={locked} aria-label="Find reports"
              placeholder="Find reports" onChange={e => setQuery(e.target.value)}
              className="min-w-0 flex-1 bg-transparent py-2 text-base text-heading outline-none placeholder:text-body" />
          </label>}
        </div>
        {options.length > 0 && <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          {categories.length > 1 && <fieldset disabled={locked} className="flex min-w-0 flex-wrap gap-1.5 disabled:opacity-60">
            <legend className="sr-only">Report category</legend>
            {['All', ...categories].map(name => (
              <label className="relative" key={name}>
                <input className="peer sr-only" type="radio" name={group} aria-label={name}
                  checked={selected === name} onChange={() => setCategory(name)} />
                <span className="inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-border-light bg-bg-secondary px-3 font-semibold text-heading hover:border-heading peer-checked:border-heading peer-checked:bg-heading peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-heading peer-focus-visible:ring-offset-2 peer-disabled:cursor-not-allowed">{name}</span>
              </label>
            ))}
          </fieldset>}
          <div className="flex flex-wrap items-center justify-between gap-x-3 py-1 text-sm">
            <p aria-live="polite" aria-atomic="true">{filtered.length} of {options.length} shown · Filters only change this list.</p>
            {(query || selected !== 'All') && <button type="button" disabled={locked}
              className="min-h-11 font-semibold text-primary-strong underline underline-offset-4"
              onClick={() => {setQuery(''); setCategory('All'); search.current?.focus();}}>Reset filters</button>}
          </div>
        </div>}
      </div>
      {switching && <p role="status" className="p-4">Checking organization access. If the change fails, reload before exporting.</p>}
      {!options.length && <p role="status" className="p-5">No reports are available for this role. Check your export and report access.</p>}
      {lastReport && feedback && <div className={feedback.warning ? 'bg-amber-50 p-4 text-amber-900' : 'bg-emerald-50 p-4 tabular-nums text-emerald-900'}
        role={feedback.warning ? 'alert' : 'status'}>
        <p className="mb-1 font-semibold">{lastReport.title}</p>
        <p>{feedback.text}</p>
      </div>}
      {options.length > 0 && !filtered.length && <div className="px-4 py-8 text-center">
        <h3 className="text-base">No matching reports</h3>
        <p className="mt-1">Try another search or reset the filters.</p>
      </div>}
      <ul className="divide-y divide-border-light">
        {filtered.map(({id, title, category, description}) => {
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
            </li>
          );
        })}
      </ul>
    </section>
  );
}
