import {useState} from 'react';
import type {workApprovals} from '../services/workApprovals';

type Choices = Awaited<ReturnType<typeof workApprovals.choices>>;

export function WorkPolicyWorkers({workers, more, selected, change, loadMore}: {
    key?: number;
    workers: Choices['workers'];
    more: boolean;
    selected: string[];
    change: (ids: string[]) => void;
    loadMore: () => void;
}) {
    const [query, setQuery] = useState('');
    const [selectedOnly, setSelectedOnly] = useState(false);
    const chosen = new Set(selected);
    const loaded = new Set(workers.map(worker => worker.id));
    const missing = selected.filter(id => !loaded.has(id)).length;
    const search = query.trim().toLowerCase();
    const matches = workers.filter(w => (!selectedOnly || chosen.has(w.id)) &&
        (w.name.toLowerCase().includes(search) || w.code.toLowerCase().includes(search)));
    const full = selected.length >= 200;

    return <section aria-label="Policy workers" className="min-w-0 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-semibold">Policy workers</h4>
            <span className="rounded-md bg-primary-soft px-2 py-1 font-semibold tabular-nums text-primary-strong">
                {selected.length} of 200 selected
            </span>
        </div>
        <div className="flex flex-wrap items-end gap-2">
            <label className="flex-[1_1_16rem]">Search by name or worker code
                <input type="search" value={query} onChange={e => setQuery(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} />
            </label>
            <button type="button" aria-pressed={selectedOnly} onClick={() => setSelectedOnly(v => !v)}
                className="min-h-11 rounded-lg border border-border-light px-3 font-semibold text-heading aria-pressed:bg-primary-soft aria-pressed:text-primary-strong">
                Selected only
            </button>
        </div>
        <p role="status" className="text-sm">{matches.length} shown · {workers.length} loaded
            {more && ' · More workers available'}
        </p>
        {full && <p>Selection limit reached. Deselect a worker to add another.</p>}
        {missing > 0 && <p className="rounded-lg bg-primary-soft p-3 text-primary-strong">
            {missing} selected {missing === 1 ? 'worker is' : 'workers are'} {more
                ? 'outside the loaded list. Load more workers to review them.'
                : 'unavailable in this scope.'}
            {!more && <button type="button" onClick={() => change(selected.filter(id => loaded.has(id)))}>
                Remove unavailable workers from draft
            </button>}
        </p>}
        {matches.length ? <ul className="max-h-64 divide-y divide-border-light overflow-y-auto rounded-lg border border-border-light">
            {matches.map(w => <li key={w.id}>
                <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-bg-secondary has-[:checked]:bg-primary-soft">
                    <input type="checkbox" className="size-5 shrink-0 accent-primary" value={w.id}
                        checked={chosen.has(w.id)} disabled={full && !chosen.has(w.id)}
                        onChange={e => change(e.target.checked ? [...selected, w.id] : selected.filter(id => id !== w.id))} />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{w.name} · {w.code}</span>
                </label>
            </li>)}
        </ul> : <p>{selectedOnly && !selected.length ? 'No workers selected.' : 'No matches in this view.'}</p>}
        {more && <button type="button" onClick={loadMore}>More policy workers</button>}
    </section>;
}
