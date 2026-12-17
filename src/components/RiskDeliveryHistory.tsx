import {ChevronDown, CircleAlert, CircleCheck, Clock} from 'lucide-react';
import type {RiskDelivery} from '../services/riskDelivery';

type Failure = RiskDelivery['failure'];

function outcome(failure: Failure) {
  switch (failure) {
    case 'POLICY_UNAVAILABLE': return 'Policy unavailable';
    case 'RECIPIENTS_UNAVAILABLE': return 'Recipients unavailable';
    case 'DELIVERY_UNAVAILABLE': return 'Delivery unavailable';
    default: return 'Delivered';
  }
}

function action(row: RiskDelivery) {
  if (row.deliveredAt) return 'Delivered';
  switch (row.failure) {
    case 'POLICY_UNAVAILABLE': return 'Configure a notice policy';
    case 'RECIPIENTS_UNAVAILABLE': return 'Check assigned owners and named recipients';
    case 'DELIVERY_UNAVAILABLE': return 'Delivery needs a retry';
    default: return 'Pending';
  }
}

function timestamp(value: string) {
  return new Date(value).toISOString().slice(0,19).replace('T',' ')+' UTC';
}

type Entry = {id:string; label:string; row:RiskDelivery};

function DeliveryState({row}: {row:RiskDelivery}) {
  const Icon = row.deliveredAt ? CircleCheck : row.failure ? CircleAlert : Clock;
  const tone = row.deliveredAt ? 'bg-emerald-50 text-emerald-900' :
    row.failure ? 'bg-amber-50 text-amber-950' : 'bg-slate-100 text-slate-700';
  return <span className={'inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold '+tone}>
    <Icon size={15} className="shrink-0" aria-hidden="true"/>
    {action(row)}
  </span>;
}

export function RiskDeliveryHistory({entries, warning, empty}: {entries:Entry[]; warning?:string; empty:string}) {
  return <section aria-label="Warning delivery status" className="space-y-2 rounded-xl border border-border-light bg-bg-secondary p-3 text-sm text-heading">
    <h4 className="flex flex-wrap items-center justify-between gap-2 font-semibold">
      In-app delivery
      {entries.length>0 && <span className="text-xs font-medium text-slate-600">{entries.length} recent {entries.length===1?'alert':'alerts'}</span>}
    </h4>
    {warning && <p role="status" className="rounded-lg bg-amber-50 p-3 text-amber-950">{warning}</p>}
    {!warning && entries.length===0 && <p>{empty}</p>}
    {entries.map(({id,label,row})=><details key={id} className="group rounded-lg border border-border-light bg-white px-3">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-md py-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-heading [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 font-semibold">
          <span>{label}</span>
          <DeliveryState row={row}/>
        </span>
        <ChevronDown aria-hidden="true" size={16} className="shrink-0 group-open:rotate-180"/>
      </summary>
      <div className="space-y-2 border-t border-border-light py-3">
        {row.deliveredAt ? <p>Delivered at {timestamp(row.deliveredAt)}</p> :
          row.nextAttempt && <p>Next attempt {timestamp(row.nextAttempt)}</p>}
        <p className="text-xs font-semibold text-slate-600">{row.attempts} {row.attempts===1?'attempt':'attempts'} in total{row.attempts>5 && row.history.length===5 && ' · Latest five shown'}</p>
        {row.history.length>0 && <ol className="ml-1 space-y-3 border-l border-border-light pl-4">
          {row.history.map(item=><li key={item.attempt} className="relative">
            <span aria-hidden="true" className={'absolute -left-[21px] top-1.5 size-2 rounded-full ring-4 ring-white '+(item.failure?'bg-amber-600':'bg-emerald-600')}/>
            Attempt {item.attempt} · {outcome(item.failure)}
            <time dateTime={item.at} className="block text-xs tabular-nums text-slate-600">{timestamp(item.at)}</time>
          </li>)}
        </ol>}
        {row.history.length<Math.min(5,row.attempts) && <p>Earlier attempt details are unavailable.</p>}
      </div>
    </details>)}
  </section>;
}
