import {useEffect, useId, useRef, useState} from 'react';
import {Search, X} from 'lucide-react';
import {
  commercialDraftingService, type CommercialChoice, type CommercialDraftingContext,
  type DraftChoiceKind, type DraftChoicePage,
} from '../services/commercialDrafting';

type Props = {
  key?: number;
  label: string;
  kind: DraftChoiceKind;
  choices: CommercialChoice[];
  context: CommercialDraftingContext | null;
  truncated: boolean;
  value: string;
  onChange: (id: string) => void;
  inputClass: string;
};
type Result = DraftChoicePage['items'][number];
type SearchState = {query: string; cursors: string[]};
const link = 'inline-flex min-h-9 items-center gap-1 rounded px-1 text-sm font-semibold text-primary-strong hover:underline focus-visible:outline-2 disabled:opacity-50';

export function CommercialChoiceField({label, kind, choices, context, truncated, value, onChange, inputClass}: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<Result>();
  const [search, setSearch] = useState<SearchState>();
  const [response, setResponse] = useState<{forSearch: SearchState; page?: DraftChoicePage}>();
  const active = response?.forSearch === search ? response : undefined;
  const owner = kind === 'owners';
  const display = (item: Result) => item.name + ' · ' + (item.code || item.id);
  const picked = selected?.id === value ? selected : undefined;
  const options = picked && !choices.some(item => item.id === value) ? [picked, ...choices] : choices;
  const counts = new Map<string, number>();
  for (const item of options) counts.set(item.name, (counts.get(item.name) ?? 0) + 1);

  useEffect(() => {
    if (!search) return;
    let live = true;
    const timer = window.setTimeout(() => {
      void commercialDraftingService.findChoices(kind, search.query.trim(), search.cursors.at(-1), context).then(
        page => { if (live) setResponse({forSearch: search, page}); },
        () => { if (live) setResponse({forSearch: search}); },
      );
    }, search.query && !search.cursors.length ? 250 : 0);
    return () => { live = false; window.clearTimeout(timer); };
  }, [search, kind, context]);

  const open = !!search;
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  const close = () => {
    setSearch(undefined);
    setResponse(undefined);
    trigger.current?.focus();
  };
  const page = active?.page;
  const go = (cursors: string[]) => {
    setSearch({query: search?.query ?? '', cursors});
    input.current?.focus();
  };
  return <div className="min-w-0 text-sm">
    <label htmlFor={id} className="font-semibold">{label}</label>
    <div className="flex min-w-0 items-stretch gap-2">
      <select id={id} className={inputClass} required value={value}
        onChange={event => { setSelected(undefined); onChange(event.target.value); if (open) close(); }}>
        <option value="">{owner ? 'Select owner' : 'Select client'}</option>
        {options.map(item => <option key={item.id} value={item.id}>
          {picked?.id === item.id ? display(picked) : (counts.get(item.name) ?? 0) > 1 ? item.name + ' · ' + item.id : item.name}
        </option>)}
      </select>
      <button type="button" ref={trigger} aria-expanded={open} aria-label={open ? 'Close search' : 'Find ' + label.toLowerCase()}
        className="mt-1 inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-primary bg-primary-soft px-3 font-semibold text-primary-strong hover:underline focus-visible:outline-2 focus-visible:outline-offset-2"
        aria-controls={open ? id + '-search' : undefined}
        onClick={() => open ? close() : setSearch({query: '', cursors: []})}>
        {open ? <X size={16} aria-hidden /> : <Search size={16} aria-hidden />}
        {open ? 'Close' : 'Find'}
      </button>
    </div>
    {truncated && !open && !value && <p className="mt-1 text-xs text-slate-600">First {choices.length} shown. Use Find to search all choices.</p>}
    {search && <div id={id + '-search'} className="mt-2 rounded-xl border border-border-light bg-white p-3 shadow-sm"
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
      }}>
      <label className="sr-only" htmlFor={id + '-query'}>Search for {label.toLowerCase()}</label>
      <input ref={input} id={id + '-query'} type="search" maxLength={200} autoComplete="off" className={inputClass}
        placeholder={owner ? 'Name or visible employee code' : 'Client name'} value={search.query}
        onChange={event => setSearch({query: event.target.value, cursors: []})}
        onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} />
      <div role="status" className="my-2 text-xs text-slate-600">
        {!active ? 'Searching…' : !page ? 'Could not load choices. Try again from the first page.' :
          !page.items.length ? 'No matches. Try a different search.' :
          'Page ' + (search.cursors.length + 1) + ' · ' + page.items.length + (page.items.length === 1 ? ' choice' : ' choices')}
      </div>
      {active && !page && <button className={link} type="button" onClick={() => go([])}>Retry search</button>}
      {page && <ul key={search.cursors.at(-1) ?? ''} className="max-h-56 divide-y divide-border-light overflow-y-auto">
        {page.items.map(item => <li key={item.id}>
          <button type="button" className="w-full rounded-lg px-3 py-2 text-left [overflow-wrap:anywhere] hover:bg-primary-soft focus-visible:outline-2 focus-visible:-outline-offset-2 aria-pressed:bg-primary-soft"
            aria-pressed={value === item.id} onClick={() => {setSelected(item); onChange(item.id); close();}}>
            <span className="block font-semibold text-heading">{item.name}</span>
            <span className="text-xs text-primary-strong">{item.code || item.id}</span>
          </button>
        </li>)}
      </ul>}
      {page && (page.next || search.cursors.length > 0) && <div className="mt-2 flex flex-wrap justify-between gap-2">
        <button type="button" className={link} disabled={!search.cursors.length} onClick={() => go(search.cursors.slice(0, -1))}>Previous results</button>
        <button type="button" className={link} disabled={!page.next} onClick={() => page.next && go([...search.cursors, page.next])}>Next results</button>
      </div>}
    </div>}
  </div>;
}
