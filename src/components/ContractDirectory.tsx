import {useRef, useState} from 'react';
import type {ContractSummary, ContractTerms} from '../services/commercialDrafting';

type Props = {
  contracts: ContractSummary[];
  asOf: string;
  historyId: string;
  activeId?: string;
  loading: boolean;
  saving: boolean;
  modelLabel: (model: ContractTerms['model']) => string;
  onInspect: (id: string) => void;
};

const control = 'min-h-11 rounded-lg px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-heading';

function VersionValue({terms, label}: {terms: ContractTerms | null; label: string}) {
  return <div className="min-w-0 bg-slate-50 p-3">
    <dt className="text-xs font-semibold text-slate-600">{label}{terms && ` version ${terms.version}.`}</dt>
    <dd className="mt-1 text-sm text-slate-700">
      {terms ? <>
        <strong className="block text-base tabular-nums text-heading">{terms.currency} {terms.value}</strong>
        From <time dateTime={terms.effectiveFrom}>{terms.effectiveFrom}</time>
      </> : 'No effective terms returned'}
    </dd>
  </div>;
}

export function ContractDirectory({contracts, asOf, historyId, activeId, loading, saving, modelLabel, onInspect}: Props) {
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const needle = query.trim().toLowerCase();
  const matches = contracts.filter(({number, terms, currentTerms}) =>
    [number, terms.name, currentTerms?.name].some(value => value?.toLowerCase().includes(needle)));
  if (!contracts.length) return <p>No contracts returned for this scope.</p>;

  return <>
    <div className="mb-4">
      <label className="block text-sm font-semibold">Search loaded contracts
        <input ref={input} type="search" autoComplete="off" placeholder="Number or contract name"
          className="mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 font-normal focus-visible:outline-2"
          value={query} onChange={event => setQuery(event.target.value)}/>
      </label>
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-2">
        <p role="status" className="text-xs tabular-nums text-slate-600">
          {matches.length} of {contracts.length} loaded · As of {asOf.slice(0,10)}
        </p>
        {query && <button type="button" className={control} onClick={() => {
          setQuery('');
          input.current?.focus();
        }}>Clear contract search</button>}
      </div>
      {!matches.length && <p className="rounded-lg bg-slate-50 p-3 text-sm">No loaded contracts match.</p>}
    </div>
    <ul className="space-y-4">{matches.map(contract => {
      const selected = contract.id === activeId;
      const {number, terms, currentTerms} = contract;
      return <li key={contract.id} className={`min-w-0 rounded-xl border p-4 [overflow-wrap:anywhere] ${selected ? 'border-heading ring-1 ring-heading' : 'border-slate-200'}`}>
        <h3 className="font-bold text-heading">{number} · {terms.name}</h3>
        <p className="mt-1 text-sm text-slate-600">{modelLabel(terms.model)}</p>
        <dl className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200">
          <VersionValue terms={terms} label="Latest saved"/>
          <VersionValue terms={currentTerms} label="Currently effective"/>
        </dl>
        {currentTerms && currentTerms.name !== terms.name &&
          <p className="mt-2 text-sm text-slate-600">Effective name · {currentTerms.name}</p>}
        <button type="button" aria-controls={historyId} aria-current={selected || undefined}
          className={`${control} mt-3 max-w-full border border-slate-300 text-left hover:bg-slate-50 disabled:opacity-50`}
          disabled={saving || (selected && loading)} onClick={() => onInspect(contract.id)}>Inspect {number}</button>
      </li>;
    })}</ul>
  </>;
}
