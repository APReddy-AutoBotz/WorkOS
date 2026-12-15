import {useEffect, useRef, useState} from 'react';
import {ApiClientError} from '../services/apiClient';
import {commercialDraftingService, isCommercialDraftingContextCurrent, type CommercialDraftingContext} from '../services/commercialDrafting';

type Register = Awaited<ReturnType<typeof commercialDraftingService.purchaseOrderRisks>>;

export function PurchaseOrderRiskRegister({context, today}: {context: CommercialDraftingContext; today: string}) {
  const [expiresBy, setExpiresBy] = useState(today);
  const [result, setResult] = useState<Register | null>(null);
  const [routing, setRouting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [denied, setDenied] = useState(false);
  const pending = useRef(false);
  const notice = useRef<HTMLParagraphElement>(null);
  const firstNew = useRef<HTMLLIElement>(null);
  const appendedAt = useRef<number | null>(null);

  useEffect(() => {
    if (busy || appendedAt.current === null) return;
    (firstNew.current ?? notice.current)?.focus();
    appendedAt.current = null;
  }, [busy]);

  async function load(after: string | null) {
    if (pending.current || denied || !isCommercialDraftingContextCurrent(context)) return;
    pending.current = true;
    appendedAt.current = after && result ? result.orders.length : null;
    setBusy(true);
    setError('');
    if (!after) setResult(null);
    try {
      const page = await commercialDraftingService.purchaseOrderRisks(routing ? today : expiresBy, after, context, routing);
      if (!isCommercialDraftingContextCurrent(context)) return;
      if (after && result?.asOf !== page.asOf) {
        setResult(null);
        setError('The UTC date changed. Check purchase-order risks again to refresh the register.');
      } else {
        setResult(after && result ? {...page, orders: [...result.orders, ...page.orders]} : page);
      }
    } catch (cause) {
      setResult(null);
      if (!isCommercialDraftingContextCurrent(context) || (cause instanceof ApiClientError && [401, 403].includes(cause.status))) {
        setDenied(true);
        setError('Purchase-order risk access could not be confirmed. Reload the workspace with the required access.');
      } else {
        setError('Could not verify purchase-order risks. Check the date and run the check again from the first page.');
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <fieldset disabled={busy || denied} className="mb-5 min-w-0 rounded-xl border border-border-light bg-bg-secondary p-4 text-sm">
    <legend className="px-1 font-semibold text-heading">Released purchase-order risks</legend>
    <label className="flex min-h-11 cursor-pointer items-center gap-3">
      <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={routing}
        onChange={e => {setRouting(e.target.checked); setResult(null); setError('');}}/>
      Show orders missing alert assignments or owners
    </label>
    <div className="mt-2 flex flex-wrap items-end gap-3">
      {!routing && <label className="min-w-0 flex-auto font-medium">Include orders expiring through
        <input className="mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3" type="date"
          min={today} value={expiresBy} onChange={e => {setExpiresBy(e.target.value); setResult(null); setError('');}}/>
      </label>}
      <button className="btn-primary min-h-11" type="button" disabled={!routing && (!expiresBy || expiresBy < today)}
        onClick={() => void load(null)}>Check purchase-order risks</button>
    </div>
    {busy && <p role="status" className="mt-3">Checking released orders…</p>}
    {error && <p ref={notice} role="alert" tabIndex={-1} className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950">{error}</p>}
    {result && <div className="mt-4">
      <p ref={notice} role="status" tabIndex={-1} className="text-body">
        {result.orders.length} {result.orders.length === 1 ? 'order' : 'orders'} loaded · {result.asOf} UTC
        {result.nextAfter && ' · More results available'}
      </p>
      {!result.orders.length ? <p className="mt-2">{routing ? 'Every released order has assigned engagements with available owners.'
        : 'No released orders meet the expiry or balance warning criteria.'}</p> :
        <ul className="mt-3 space-y-3">
          {result.orders.map((order, index) => <li key={order.id} ref={index === appendedAt.current ? firstNew : undefined}
            tabIndex={-1} className="scroll-mt-20 break-words rounded-lg border border-border-light bg-white p-3">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <strong className="min-w-0 text-heading">{order.number}</strong>
              <span className="text-xs text-body">Ends {order.endsOn}</span>
            </div>
            <div className="my-2 flex flex-wrap gap-1">
              {[order.expired ? 'Expired' : order.expiresInWindow ? 'Expires in selected window' : null,
                order.exhausted ? 'Exhausted' : null, order.warning ? 'Warning threshold reached' : null,
                order.assignedCount === 0 ? 'No engagements assigned for alerts' : null,
                order.unavailableOwners ? 'Assigned engagements with an unavailable owner: ' + order.unavailableOwners : null]
                .map(label => label && <span className="rounded-md bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-950" key={label}>{label}</span>)}
            </div>
            <dl className="space-y-1 border-t border-border-light pt-2 tabular-nums">
              {[['Committed', order.committed], ['Gross consumed', order.consumed], ['Available', order.remaining]].map(([label, value]) =>
                <div key={label} className="flex flex-wrap justify-between gap-x-2 last:font-semibold">
                  <dt>{label}</dt><dd className="min-w-0">{order.currency} {value}</dd>
                </div>)}
            </dl>
          </li>)}
        </ul>}
      {result.nextAfter && <button className="btn-secondary mt-3 min-h-11 w-full" type="button"
        onClick={() => void load(result.nextAfter)}>Load more at-risk orders</button>}
    </div>}
  </fieldset>;
}
