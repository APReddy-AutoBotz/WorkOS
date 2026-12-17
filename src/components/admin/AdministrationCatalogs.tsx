import { useContext, useEffect, useRef, useState } from 'react';
import { Archive, BriefcaseBusiness, Building2, Factory, Globe2, MapPin, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { term, termPlural } from '../../config/terminology';
import { TerminologyRevision } from '../../config/RuntimeTerminology';
import { cn } from '../../lib/utils';
import { ApiClientError } from '../../services/apiClient';
import { type PermissionContext } from '../../services/permissionContext';
import { changeCatalog, loadCatalog, type Catalog, type CatalogChange, type CatalogRow } from '../../services/administrationCatalogs';
import { CatalogDialog } from './CatalogDialog';

type Props = {context: PermissionContext; canConfigure: boolean};
type Outcome = {change: CatalogChange; response: 'accepted' | 'refused' | 'stale' | 'uncertain'};
const catalogLabels = () => ({
  departments: {title: 'Departments', label: 'department', icon: Building2, help: 'Home departments and job role groupings.'},
  roles: {title: 'Job roles', label: 'job role', icon: BriefcaseBusiness, help: `Designations for ${termPlural('employee')} and ${term('project')} assignments.`},
  countries: {title: 'Countries', label: 'country', icon: Globe2, help: `Country choices for ${term('employee')} records.`},
  industries: {title: 'Industries', label: 'industry', icon: Factory, help: 'Client segmentation and portfolio reporting.'},
  owners: {title: termPlural('regionalOwner'), label: term('regionalOwner'),
    icon: MapPin, help: `Responsibility for ${termPlural('employee')}, clients and reporting.`},
});

function describeOutcome({change: {row, action}, response}: Outcome, rows: CatalogRow[]) {
  if (response === 'stale') {
    const latest = rows.find(item => item.id === row.id);
    return (
      <>
        <p className="font-semibold">The record changed after you opened the dialog. This removal was stopped.</p>
        <dl className="mt-3 grid min-w-0 gap-3 [overflow-wrap:anywhere] sm:grid-cols-2">
          <div className="min-w-0">
            <dt className="text-xs font-semibold">You reviewed</dt>
            <dd>{row.name}{row.detail && ' · ' + row.detail}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs font-semibold">Current record</dt>
            <dd>{latest ? <>{latest.name}{latest.detail && ' · ' + latest.detail}</> : 'No longer in the active list'}</dd>
          </div>
        </dl>
        {latest && <p className="mt-3">Review the current record before starting another removal.</p>}
      </>
    );
  }
  if (response === 'refused') return action === 'add'
    ? 'The server declined this addition. Check your access and the current list for duplicates.'
    : 'The server declined this removal. Check your access and reassign any dependent records first.';
  const current = rows.find(item => item.id === row.id);
  const matches = action === 'add' ? current?.name === row.name && current.detail === row.detail : !current;
  if (response === 'accepted' && matches) return action === 'add'
    ? `Added “${row.name}” to the catalog.` : `Removed “${row.name}” from the active list.`;
  return `The change could not be confirmed. The refreshed list ${current ? 'contains the record' : 'does not contain the record'}. Check audit history before trying again.`;
}

export function AdministrationCatalogs({context, canConfigure}: Props) {
  useContext(TerminologyRevision);
  const labels = catalogLabels();
  const [kind, setKind] = useState<Catalog>('departments');
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<CatalogRow[] | null>(null);
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [dialog, setDialog] = useState<{item: CatalogRow | null} | null>(null);
  const [saving, setSaving] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const lock = useRef(false);
  const {title, label, help} = labels[kind];
  const visible = rows?.filter(row => [row.name, row.detail].some(text => text?.toLowerCase().includes(query.trim().toLowerCase()))) ?? [];

  useEffect(() => {
    let live = true;
    loadCatalog(context, kind, canConfigure).then(next => {
      if (live && context.isCurrent()) setRows(next);
    }).catch(() => {
      if (live && context.isCurrent()) setError(true);
    });
    return () => { live = false; };
  }, [kind, refresh, context, canConfigure]);

  const reload = () => {
    if (lock.current || !context.isCurrent()) return;
    setRows(null);
    setError(false);
    setRefresh(value => value + 1);
  };

  const select = (next: Catalog) => {
    if (next === kind || lock.current || !context.isCurrent()) return;
    setQuery('');
    setRows(null);
    setError(false);
    setOutcome(null);
    setKind(next);
  };

  const submit = async (change: CatalogChange) => {
    if (lock.current || !canConfigure || !context.isCurrent()) return;
    lock.current = true;
    setSaving(true);
    let response: Outcome['response'] = 'accepted';
    try {
      await changeCatalog(context, change);
    } catch (e) {
      if (e instanceof ApiClientError && change.action === 'remove' &&
          (e.status === 404 || (e.status === 409 && e.code === 'CATALOG_REVIEW_STALE'))) {
        response = 'stale';
      } else {
        response = e instanceof ApiClientError && [400, 403, 404, 409, 422].includes(e.status) ? 'refused' : 'uncertain';
      }
    } finally {
      lock.current = false;
    }
    if (!context.isCurrent()) return;
    setSaving(false);
    setDialog(null);
    setQuery('');
    setOutcome({change, response});
    reload();
  };

  return (
    <section id="admin-catalogs" tabIndex={-1} aria-labelledby="admin-catalogs-title"
      className="overflow-hidden rounded-2xl border border-border-light bg-white text-sm text-body shadow-sm">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border-light px-4 py-5 sm:px-6">
        <div>
          <h2 id="admin-catalogs-title" className="text-lg font-semibold text-heading">Catalogs</h2>
          <p className="mt-1">Shared values across this deployment.</p>
        </div>
        {!canConfigure && <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium">Read only</span>}
      </header>
      <div className="grid md:grid-cols-[13rem_minmax(0,1fr)]">
        <div role="group" aria-label="Choose catalog"
          className="grid grid-cols-2 content-start gap-1 border-b border-border-light bg-slate-50 p-3 md:grid-cols-1 md:border-r md:border-b-0">
          {(Object.keys(labels) as Catalog[]).map(key => {
            const Icon = labels[key].icon;
            return (
              <button key={key} type="button" aria-pressed={key === kind} disabled={saving} onClick={() => select(key)}
                className={cn('flex min-h-11 items-center gap-2 rounded-lg px-2 text-left text-sm font-medium first-letter:uppercase sm:px-3',
                  key === kind ? 'bg-slate-dark text-white shadow-sm' : 'text-heading hover:bg-white')}>
                <Icon size={16} aria-hidden="true" className="shrink-0" />
                <span className="min-w-0 first-letter:uppercase">{labels[key].title}</span>
              </button>
            );
          })}
        </div>
        <div className="min-w-0 space-y-4 p-4 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-heading first-letter:uppercase">{title}</h3>
              <p className="mt-1 text-sm">{help}</p>
            </div>
            {rows && canConfigure && (
              <button type="button" className="btn-primary inline-flex min-h-11 items-center gap-2 px-4"
                onClick={() => setDialog({item: null})}><Plus size={16} aria-hidden="true" />Add {label}</button>
            )}
          </div>
          {error ? <div className="space-y-3 rounded-xl bg-amber-50 p-4 text-amber-950">
            <p role="alert">{outcome ? 'The catalog could not be loaded after your change. Check the list before trying again.' :
              'This catalog could not be loaded. Other settings are available.'}</p>
            <button type="button" className="btn-secondary min-h-11 px-4" onClick={reload}>Reload catalog</button>
          </div> : !rows ? (
            <p role="status">{outcome ? 'Checking the active list…' : 'Loading catalog…'}</p>
          ) : <>
            {outcome && <div role={outcome.response === 'stale' ? 'alert' : 'status'}
              className={cn('rounded-xl p-3', outcome.response === 'stale'
                ? 'border border-amber-200 bg-amber-50 text-amber-950' : 'bg-slate-50 text-heading')}>
              {describeOutcome(outcome, rows)}
            </div>}
            <div className="flex flex-wrap items-center gap-2">
              <label className="relative min-w-0 flex-1">
                <Search aria-hidden="true" size={16} className="absolute top-3.5 left-3" />
                <input type="search" aria-label="Search catalog" placeholder="Search catalog" value={query}
                  className="entry-control pl-10" onChange={event => setQuery(event.target.value)} />
              </label>
              <button type="button" onClick={reload} className="btn-secondary inline-flex min-h-11 items-center gap-2 px-3" aria-label="Reload catalog">
                <RefreshCw aria-hidden="true" size={16} /><span className="hidden sm:inline">Reload</span>
              </button>
            </div>
            <p aria-live="polite" className="text-xs font-medium tabular-nums">{visible.length} of {rows.length} active</p>
            {visible.length === 0 ? <p className="rounded-xl border border-dashed border-border-light p-5 text-center">
              {rows.length ? 'No matching records.' : 'No active records.'}
            </p> : (
              <ul aria-label="Active catalog records" className="max-h-[367px] divide-y divide-border-light overflow-y-auto rounded-xl border border-border-light">
                {visible.map(row => (
                  <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 hover:bg-slate-50 sm:px-4">
                    <div className={cn('min-w-0 flex-1', kind === 'departments' && 'sm:flex sm:items-center sm:justify-between sm:gap-3')}>
                      <p className="font-semibold text-heading">{row.name}</p>
                      {row.detail && <p className="text-sm">{row.detail}</p>}
                      {row.usage && <p className={cn('mt-1 text-xs', kind === 'departments' && 'sm:mt-0 sm:mr-4 sm:shrink-0 sm:rounded-md sm:bg-slate-100 sm:px-2 sm:py-1 sm:font-medium sm:tabular-nums sm:text-slate-700')}>{row.usage}</p>}
                    </div>
                    {canConfigure && (row.mapped ? <span className="text-xs">Reassign mappings first</span> :
                      <button type="button" aria-label={`${kind === 'owners' ? 'Delete' : 'Retire'} ${label} ${row.name}`}
                        className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-medium text-body hover:bg-red-50 hover:text-red-800 sm:px-3"
                        onClick={() => setDialog({item: row})}>
                        {kind === 'owners' ? <><Trash2 size={15} aria-hidden="true" />Delete</> :
                          <><Archive size={15} aria-hidden="true" />Retire</>}
                      </button>)}
                  </li>
                ))}
              </ul>
            )}
            {dialog && canConfigure && <CatalogDialog kind={kind} label={label} rows={rows} item={dialog.item}
              cancel={() => setDialog(null)} confirm={submit} saving={saving} />}
          </>}
        </div>
      </div>
    </section>
  );
}
