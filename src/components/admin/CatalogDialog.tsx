import { useLayoutEffect, useRef, useState } from 'react';
import { termPlural, termTitle } from '../../config/terminology';
import { type Catalog, type CatalogChange, type CatalogRow } from '../../services/administrationCatalogs';

type Props = {
  kind: Catalog;
  label: string;
  item: CatalogRow | null;
  rows: CatalogRow[];
  saving: boolean;
  cancel: () => void;
  confirm: (change: CatalogChange) => void;
};

export function CatalogDialog({kind, label, item, rows, saving, cancel, confirm}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState('');
  const [detail, setDetail] = useState(kind === 'roles' ? 'Delivery' : '');
  const detailLabel = kind === 'roles' ? 'Department' : kind === 'owners' ? termTitle('region') : '';
  const action = item ? (kind === 'owners' ? 'Delete' : 'Retire') : 'Add';
  const title = `${action} ${label}`;
  const duplicate = rows.some(row => row.name.toLowerCase() === name.trim().toLowerCase() ||
    (kind === 'owners' && row.detail?.toLowerCase() === detail.trim().toLowerCase()));
  const invalid = !item && (!name.trim() || (detailLabel && !detail.trim()) || duplicate);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby="catalog-action-title" aria-describedby="catalog-action-detail"
      onCancel={event => {event.preventDefault(); if (!saving) cancel();}}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-border-light bg-white p-0 text-body shadow-2xl backdrop:bg-slate-950/50">
      <form onSubmit={event => {
        event.preventDefault();
        if (saving || invalid) return;
        confirm({kind, action: item ? 'remove' : 'add', row: item ?? {
          id: `${kind}-${crypto.randomUUID()}`, name: name.trim(), detail: detailLabel ? detail.trim() : undefined,
        }});
      }}>
        <div className="space-y-4 p-5 sm:p-6">
          <h3 id="catalog-action-title" className="text-lg font-semibold text-heading">{title}</h3>
          <p id="catalog-action-detail" className="text-sm leading-relaxed">
            {item ? <><strong className="text-heading">{item.name}</strong>{item.detail && ` · ${item.detail}`}
              <span className="mt-2 block">{kind === 'owners'
                ? `This removes the record across the deployment. Reassign ${termPlural('employee')} and clients first.`
                : 'This removes the value from active choices across the deployment. Existing references may prevent retirement.'}</span>
            </> : 'This value will be available across the deployment.'}
          </p>
          {!item && <>
            <label className="block text-sm font-medium text-heading">
              Name
              <input className="entry-control mt-1.5" value={name} required disabled={saving}
                onChange={event => setName(event.target.value)} />
            </label>
            {detailLabel && <label className="block text-sm font-medium text-heading">
              {detailLabel}
              <input className="entry-control mt-1.5" value={detail} required disabled={saving}
                onChange={event => setDetail(event.target.value)} />
            </label>}
            {duplicate && <p role="alert" className="text-sm text-red-800">{kind === 'owners'
              ? 'This name or assignment is already listed.' : 'This name is already listed.'}</p>}
          </>}
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-border-light bg-slate-50 p-4">
          <button type="button" disabled={saving} className="btn-secondary min-h-11 px-4" onClick={cancel}>Cancel</button>
          <button type="submit" disabled={saving || !!invalid}
            className={item ? 'min-h-11 rounded-xl bg-red-700 px-4 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50' : 'btn-primary min-h-11 px-4'}>
            {saving ? 'Saving…' : title}
          </button>
        </div>
      </form>
    </dialog>
  );
}
