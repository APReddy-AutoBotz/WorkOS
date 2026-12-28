import {useEffect, useId, useRef, useState} from 'react';
import {ChevronDown, X} from 'lucide-react';
import {termTitle} from '../config/terminology';
import {sumHours} from '../../shared/work-hours.mjs';
import {workReferenceIsValid} from '../../shared/work-reference.mjs';
import type {AssignedWork} from '../services/weeklyAssistant';
import type {CategoryDay} from '../services/workCategories';
import {categoryChoices, onDate, planAdditions, type Addition, type Target} from '../services/workEntryPlan';

export type TimeAddition = {
  target: Target; items: Addition[]; client: string; note: string; reference: string;
};

function AssignmentPicker({options, target, choose}: {
  options: Target[]; target?: Target; choose: (value?: Target) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [query,setQuery] = useState('');
  const [open,setOpen] = useState(false);
  const [index,setIndex] = useState(-1);
  const results = options.filter(o => (o.label+' '+(o.code || '')).toLowerCase().includes(query.trim().toLowerCase()));
  const select = (item: Target) => {
    choose(item);
    setQuery('');
    setOpen(false);
    setIndex(-1);
    input.current?.focus();
    input.current?.select();
  };
  useEffect(() => {
    if (open && index >= 0) document.getElementById(id+index)?.scrollIntoView({block:'nearest'});
  },[open,index,id]);
  const label = termTitle('project')+' or work type';
  const clientOnly = options.length === 1 && options[0].type === 'Client Misc Task';
  return <div className="relative" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <label htmlFor={id+'-search'} className="block font-medium">{label}</label>
    {clientOnly && <p id={id+'-help'} className="my-2 rounded-lg border-s-4 border-primary bg-primary-soft px-3 py-2 text-sm">
      No assignments or internal activities for these dates. Ask your manager if one is missing.
    </p>}
    <div className="relative mt-1">
      <input ref={input} id={id+'-search'} role="combobox" autoComplete="off" aria-autocomplete="list"
        aria-describedby={clientOnly ? id+'-help' : undefined}
        aria-controls={id} aria-expanded={open} aria-activedescendant={open && results[index] ? id+index : undefined}
        placeholder={clientOnly ? 'Select or search' : 'Search by name or code'} className="entry-control pr-12"
        value={target?.label ?? query}
        onClick={event => {event.currentTarget.select();setOpen(true);setIndex(-1);}}
        onChange={event => {choose();setQuery(event.target.value);setIndex(0);setOpen(true);}}
        onKeyDown={event => {
          if (event.key === 'Escape' && open) {event.preventDefault();setOpen(false);}
          if (event.key === 'Enter') {
            event.preventDefault();
            if (open && results[index]) select(results[index]);
            else {setOpen(true);setIndex(0);}
          }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setOpen(true);
            const last = results.length-1;
            setIndex(event.key === 'ArrowDown' ? (!open || index >= last ? 0 : index+1) : (!open || index <= 0 ? last : index-1));
          }
        }}/>
      <button type="button" tabIndex={-1} aria-label="Show assignments" className="absolute inset-y-0 right-0 px-3"
        onClick={() => {input.current?.focus();input.current?.select();setOpen(!open);setIndex(-1);}}><ChevronDown size={18}/></button>
    </div>
    <div id={id} role="listbox" aria-label={label} hidden={!open}
      className="absolute z-10 mt-1 max-h-[min(19rem,40dvh)] w-full overflow-auto rounded-xl border border-border-light bg-white p-1 shadow-lg">
      {results.map((item,i) => <div role="option" key={item.projectId ?? item.type} id={id+i}
        aria-selected={item.type===target?.type && item.projectId===target.projectId} onMouseDown={e => e.preventDefault()} onClick={() => select(item)}
        className={'flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2 hover:bg-bg-secondary '+(index===i?'bg-primary-soft text-primary-strong':'text-heading')}>
        <span className="font-medium">{item.label}</span>{item.code && <small>{item.code}</small>}
      </div>)}
      {!results.length && <p role="status" className="p-3">{clientOnly
        ? 'No matches. Clear the search to see the available work type.'
        : 'No matches. Try another name or code.'}</p>}
    </div>
  </div>;
}

export function AddWorkTime({projects,catalogs,today,days,labels,currentHours,apply,close,initial}: {
  initial?: Target; projects: AssignedWork[]; catalogs: CategoryDay[]; today: string; days: number[]; labels: string[];
  currentHours: string[]; apply: (value: TimeAddition) => void; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector('input')?.focus();
    return () => el.close();
  },[]);
  const [target,setTarget] = useState<Target | undefined>(initial);
  const [quantities,setQuantities] = useState<string[]>(Array(7).fill(''));
  const [code,setCode] = useState('');
  const [billing,setBilling] = useState(false);
  const [client,setClient] = useState('');
  const [note,setNote] = useState('');
  const [reference,setReference] = useState('');
  const [attempt,setAttempt] = useState(false);
  const available = days.filter(d => catalogs[d]?.date <= today);
  const projectsInView = projects.filter(p => available.some(d => p.startsOn <= catalogs[d].date && p.endsOn >= catalogs[d].date));
  const options: Target[] = [...new Map(projectsInView.map(p => [p.id,p])).values()].map(p =>
    ({type:'Project Work',projectId:p.id,label:p.name,code:p.code}));
  options.push({type:'Client Misc Task',label:'Client work without an assignment'});
  if (available.some(d => catalogs[d].categories.some(c => c.contexts.includes('none'))))
    options.push({type:'Non-client Work',label:'Work without a client or assignment'});
  const active = available.filter(d => target?.type !== 'Project Work' || onDate(projects,target.projectId,catalogs[d].date).length);
  const filled = days.filter(d => quantities[d]);
  const relevant = filled.length ? filled : active;
  const required = relevant.some(d => catalogs[d]?.enabled) || target?.type === 'Non-client Work';
  const choices = target ? relevant.map(d => categoryChoices(catalogs[d],target,projects)) : [];
  const categories = choices[0]?.filter(c => choices.every(list => list.some(x => x.code === c.code &&
    x.label === c.label && x.kind === c.kind && x.billability === c.billability))) ?? [];
  const selected = categories.find(c => c.code === code);
  const descriptive = target?.type === 'Client Misc Task';
  const optionalBilling = (!required && target?.type === 'Project Work') ||
    (selected?.kind === 'buyer_defined' && selected.billability === 'project_bound');
  const eligible = target && relevant.every(d => onDate(projects,target.projectId,catalogs[d].date).some(p => p.billable));
  const plan = target ? planAdditions({target,projects,catalogs,today,quantities,currentHours,code,requestBilling:billing && !!eligible && optionalBilling})
    : {items:[],error:'Choose an assignment or work type.'};
  const error = (billing && (!optionalBilling || !eligible) ? 'Billing is unavailable for part of the selection. Enter those dates separately.' : '') || plan.error || (required && !selected ? 'Choose a category valid for all selected dates.' :
    descriptive && !client.trim() ? 'Enter the client name.' :
    !workReferenceIsValid(reference || null) ? 'Enter a single-line reference of at most 200 characters.' : '');
  const batch = days.length > 1;
  return <dialog ref={dialog} aria-label="Add time" onCancel={close}
    className="fixed inset-0 m-auto max-h-[92dvh] w-[min(40rem,94vw)] max-w-none overflow-y-auto rounded-2xl bg-white p-5 text-body shadow-xl backdrop:bg-black/40">
    <form className="space-y-4" onSubmit={event => {
      event.preventDefault();
      setAttempt(true);
      if (target && !error) apply({target,items:plan.items,client:descriptive?client.trim():'',note:note.trim(),reference:reference.trim()});
    }}>
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold text-heading">{batch?'Add time across the week':'Add time'}</h2>
        <button type="button" aria-label="Close" className="shell-action" onClick={close}><X size={18}/></button>
      </div>
      <AssignmentPicker options={options} target={target} choose={item => {
        setTarget(item);setCode('');setBilling(false);setAttempt(false);
      }}/>
      {descriptive && <label className="block">Client name<input className="entry-control mt-1" value={client} onChange={e => setClient(e.target.value)}/></label>}
      <fieldset>
        <legend className="mb-2 font-medium">Additional hours</legend>
        <div className={batch?'grid grid-cols-4 gap-2 sm:grid-cols-7':'max-w-48'}>
          {days.map(d => <label key={d} className="min-w-0 text-xs">{labels[d]}
            <input aria-label={'Add hours for '+labels[d]} className="entry-control mt-1 px-1 text-center disabled:bg-bg-secondary"
              inputMode="decimal" placeholder="–" disabled={!active.includes(d) && !quantities[d]} value={quantities[d]}
              onChange={e => setQuantities(quantities.map((q,i) => i===d ? e.target.value : q))}/>
            <span className="mt-1 block text-primary-strong">{currentHours[d]}h{plan.items.some(i=>i.day===d) &&
              ' → '+sumHours([currentHours[d],plan.items.find(i=>i.day===d)!.hours])+'h'}</span>
          </label>)}
        </div>
        <p className="mt-1 text-xs">Day totals include all work. Blank days stay unchanged.</p>
      </fieldset>
      {target && required && <label className="block">Activity category
        <select className="entry-control mt-1" value={selected?.code ?? ''} onChange={e=>{setCode(e.target.value);setBilling(false);}}>
          <option value="">Choose an activity</option>
          {categories.map(c=><option key={c.code} value={c.code}>{c.label} ({c.code})</option>)}
        </select>
        {!categories.length && <span role="status">No common category. Check the dates or add them separately.</span>}
      </label>}
      {((optionalBilling && eligible) || billing) && <label className="flex items-center gap-2">
        <input type="checkbox" checked={billing} onChange={e=>setBilling(e.target.checked)}/>Request billable time for this assignment
      </label>}
      {selected?.kind === 'billable_client' && <p>Billable time is subject to assignment and contract checks.</p>}
      {descriptive && <p className="text-xs">For billable work, select an eligible assignment above.</p>}
      <label className="block">Note {descriptive?'(required for submission)':'(optional)'}
        <textarea className="entry-control mt-1 py-2" rows={2} value={note} onChange={e=>setNote(e.target.value)}/></label>
      <label className="block">Reference (optional)<input className="entry-control mt-1" value={reference} maxLength={200} onChange={e=>setReference(e.target.value)}/></label>
      {batch && <p className="text-xs">The activity, note and reference apply to every filled day.</p>}
      {attempt && error && <p className="text-red-800" role="alert">{error}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {!error && <strong className="mr-auto text-primary-strong">{sumHours(plan.items.map(i=>i.hours))}h · {plan.items.length} {plan.items.length===1?'day':'days'}</strong>}
        <button type="button" className="btn-secondary min-h-11 px-4" onClick={close}>Cancel</button>
        <button className="entry-submit">Add time</button>
      </div>
    </form>
  </dialog>;
}
