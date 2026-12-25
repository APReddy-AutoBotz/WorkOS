import { useId, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { formatNativeAmount } from '../lib/format';
import type { tmBillingEligibility } from '../services/tmBillingEligibility';

type Entry = Awaited<ReturnType<typeof tmBillingEligibility.register>>['items'][number];
const calendar = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const day = (iso: string) => calendar.format(new Date(iso + 'T00:00:00Z'));

function ItemLabel({ item, number }: { item: Entry; number: number }) {
  return (
    <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-left">
      <span>
        <span className="block font-semibold text-heading">Work {day(item.evidence.workDate)}</span>
        <span className="block text-sm font-normal text-body">Eligible {day(item.eligibleOn)} · #{number}</span>
      </span>
      <span className="font-semibold tabular-nums text-primary-strong">
        {item.currency} {formatNativeAmount(item.currency, item.amount)}
      </span>
    </span>
  );
}

export function InvoiceTimeItemPicker({ items, value, change }: {
  items: Entry[];
  value: string;
  change: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const index = items.findIndex(item => item.id === value);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const select = (next: string) => {
    if (next !== value) change(next);
    close();
  };
  return (
    <div>
      <label className="hidden @min-[40rem]:block">
        Available item
        <select aria-label="Available invoice item" value={value}
          onChange={event => { setOpen(false); change(event.target.value); }}>
          <option value="">Choose an item</option>
          {items.map((item, i) => (
            <option key={item.id} value={item.id}>
              Work {item.evidence.workDate} · {item.currency} {formatNativeAmount(item.currency, item.amount)} · Eligible {item.eligibleOn} · #{i + 1}
            </option>
          ))}
        </select>
      </label>
      <div className="@min-[40rem]:hidden"
        onKeyDown={event => {
          if (event.key === 'Escape' && open) {
            event.preventDefault();
            event.stopPropagation();
            close();
          }
        }}
        onBlur={event => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
        }}>
        <span id={id + '-label'} className="block font-semibold text-heading">Available item</span>
        <button type="button" ref={trigger} id={id + '-trigger'} aria-labelledby={id + '-label ' + id + '-trigger'}
          aria-expanded={open} aria-controls={id} disabled={!items.length} onClick={() => setOpen(!open)}
          className="mt-1 flex w-full items-center justify-between gap-2 border border-border-light bg-white! px-3! text-heading!">
          {index < 0 ? 'Choose an item' : <ItemLabel item={items[index]} number={index + 1}/>}
          <ChevronDown aria-hidden="true" className={'size-4 shrink-0 ' + (open ? 'rotate-180' : '')}/>
        </button>
        <div id={id} hidden={!open} role="group" aria-label="Matching time entries"
          className="mt-2 max-h-72 overflow-y-auto rounded-lg border border-border-light bg-white p-1">
          {open && items.map((item, i) => (
            <button key={item.id} type="button" aria-pressed={item.id === value} onClick={() => select(item.id)}
              className="flex w-full border-l-4 border-transparent bg-white! px-2! hover:bg-bg-secondary! aria-pressed:border-primary aria-pressed:bg-bg-secondary!">
              <ItemLabel item={item} number={i + 1}/>
            </button>
          ))}
          {open && value && (
            <button type="button" className="w-full bg-white! text-primary-strong! underline" onClick={() => select('')}>
              Clear selection
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
