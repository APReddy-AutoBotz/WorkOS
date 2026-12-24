import { useContext, useEffect, useRef, useState } from 'react';
import { TerminologyRevision } from '../config/RuntimeTerminology';
import { invoiceDrafts } from '../services/invoiceDrafts';
import { isRateContextCurrent, type RateContext } from '../services/rateCandidates';
import { term } from '../config/terminology';
import { accountRoleLabels } from './Layout/AccountRoles';

type Page = Awaited<ReturnType<typeof invoiceDrafts.owners>>;
const linkStyle = 'bg-transparent! text-primary-strong! px-1! text-sm underline underline-offset-4';
export type InvoiceOwner = {id: string; role: string; label?: string; roles?: string[]};
type Props = {
  engagementId: string;
  period: boolean;
  owner: InvoiceOwner | null;
  change: (value: InvoiceOwner | null) => void;
  read: (task: (context: RateContext) => Promise<void>) => Promise<void>;
};

export function InvoiceOwnerPicker({engagementId, period, owner, change, read}: Props) {
  useContext(TerminologyRevision);
  const labels = new Map(Object.entries(accountRoleLabels([])));
  function displayRole(role: string, roles: string[]) {
    const name = labels.get(role) ?? role;
    return roles.some(other => other !== role && (labels.get(other) ?? other).toLowerCase() === name.toLowerCase())
      ? name + ' (' + role + ')' : name;
  }
  const [search, setSearch] = useState('');
  const [page, setPage] = useState<Page | null>(null);
  const [cursors, setCursors] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLParagraphElement>(null);
  const selected = useRef<HTMLParagraphElement>(null);
  const manual = useRef<HTMLInputElement>(null);
  const moveFocus = useRef(false);
  useEffect(() => {
    if (!moveFocus.current || loading) return;
    moveFocus.current = false;
    (selected.current ?? manual.current ?? results.current ?? input.current)?.focus();
  }, [page, owner, loading]);

  const choose = (value: InvoiceOwner | null) => {
    setPage(null);
    setSearch('');
    moveFocus.current = true;
    change(value);
  };
  const find = async (path: string[] = []) => {
    setPage(null);
    setLoading(true);
    await read(async context => {
      const result = await invoiceDrafts.owners(context, engagementId, period, search.trim(), path.at(-1));
      if (isRateContextCurrent(context)) {
        setCursors(path);
        setPage(result);
      }
    });
    moveFocus.current = true;
    setLoading(false);
  };
  return <div role="group" aria-label="Batch owner" className="min-w-0 space-y-2 rounded-xl border border-border-light bg-bg-secondary p-3">
    {owner ? <>
      {owner.label ? <div className="flex flex-wrap items-center justify-between gap-2">
        <p ref={selected} tabIndex={-1} className="border-l-4 border-primary pl-3 focus:outline-primary/40">
          <span className="block text-sm font-semibold text-primary-strong">Batch owner</span>
          <strong className="text-heading">{owner.label} · {displayRole(owner.role, owner.roles ?? [])}</strong>
        </p>
        <button type="button" className={linkStyle} onClick={() => choose(null)}>Change owner</button>
      </div> : <div className="billing-fields">
        <label>Batch owner user ID
          <input ref={manual} aria-label="Invoice owner user ID" value={owner.id}
            onChange={event => change({...owner, id: event.target.value})}/>
        </label>
        <label>Batch owner role
          <input aria-label="Invoice owner role" value={owner.role}
            onChange={event => change({...owner, role: event.target.value})}/>
        </label>
      </div>}
      {!owner.label && <button type="button" className={linkStyle} onClick={() => choose(null)}>Return to owner search</button>}
    </> : <>
      <div className="billing-actions">
        <label>Batch owner
          <input type="search" ref={input} placeholder={'Name or ' + term('employee') + ' code'} maxLength={100}
            value={search} onChange={event => {setSearch(event.target.value); setPage(null);}}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void find();
              }
            }}/>
        </label>
        <button type="button" onClick={() => void find()}>Find owners</button>
      </div>
      {loading && <p role="status">Checking invoice permissions…</p>}
      {page && <>
        <p role="status" ref={results} tabIndex={-1} className="text-sm focus:outline-primary/40">
          {page.users.length ? 'Select a person and role for this draft.' : 'No matching owners in your workforce scope.'}
          {(cursors.length > 0 || page.nextAfter) && ' Page ' + (cursors.length + 1)}
        </p>
        <ul className="max-h-72 overflow-y-auto rounded-lg bg-white px-3">
          {page.users.map(user => <li key={user.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border-light py-2">
            <span><strong className="block text-heading">{user.name}</strong><span className="text-sm">{user.code}</span></span>
            <span className="flex flex-wrap gap-2">
              {user.roles.map(role => {
                const title = displayRole(role, user.roles);
                const label = user.name + ' · ' + user.code;
                return <button type="button" key={role} className="bg-primary! hover:bg-primary-strong!"
                  aria-label={'Select ' + title + ' · ' + user.name + ' · ' + user.code}
                  onClick={() => choose({id: user.id, role, label, roles: user.roles})}>Select {title}</button>;
              })}
            </span>
          </li>)}
        </ul>
        {cursors.length > 0 && <button type="button" className={linkStyle}
          onClick={() => void find(cursors.slice(0, -1))}>Previous owners</button>}
        {page.nextAfter && <button type="button" className={linkStyle}
          onClick={() => page.nextAfter && void find([...cursors, page.nextAfter])}>Next owners</button>}
      </>}
      <button type="button" className={linkStyle} onClick={() => choose({id: '', role: ''})}>Enter a known owner</button>
    </>}
  </div>;
}
