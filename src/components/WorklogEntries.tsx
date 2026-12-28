import {type ReactElement, useEffect, useId, useRef, useState} from 'react';
import {MessageSquare, Plus, Trash2} from 'lucide-react';
import {sumHours} from '../../shared/work-hours.mjs';
import {canonicalCaptureHourInput, captureCellHours, captureCellPresent} from '../services/workCaptureGrid';
import {onDate,type Target} from '../services/workEntryPlan';
import type {AssignedWork} from '../services/weeklyAssistant';
import type {CategoryDay} from '../services/workCategories';
import type {WorkType} from '../types';
import {termTitle} from '../config/terminology';
import {AddWorkTime, type TimeAddition} from './AddWorkTime';

type Row = {
  id: string; projectId?: string; projectName?: string; workType: WorkType; clientName?: string;
  category?: string; categoryLabels?: string[]; categoryCodes?: string[];
  hours: number[]; exactHours: string[]; sourceIdentityRecorded?: boolean[]; remarks: string[];
  workReferences?: string[]; evidenceUrls?: string[]; billables?: boolean[]; billable: boolean;
};
type Cell = {row:Row; day:number; hours:string; name:string; activity:string; position?:string};
function billingLabel({row, day}: Cell) {
  if (row.workType !== 'Project Work') return '';
  return (row.billables?.[day] ?? row.billable) ? 'Billing requested' : 'No billing requested';
}

function controlName(entry: Cell) {
  const {name, activity} = entry;
  return [name, activity !== name && activity, billingLabel(entry), entry.position].filter(Boolean).join(', ');
}

type Props = {
  rows: Row[]; drafts: Record<string,string>; projects: AssignedWork[]; catalogs: CategoryDay[];
  today: string; days: number[]; disabled: boolean; opening: boolean; total: string;
  confirmation?: {message:string; dismiss:()=>void};
  correction?: {focusHours: (id:string) => void};
  totals: string[]; save: () => void; submit: () => void; canSave: boolean; dirty:boolean;
  details: (button: HTMLButtonElement,id:string,day:number) => void;
  remove: (id:string,day:number) => void; change: (id:string,day:number,value:string) => void;
  apply: (entry:TimeAddition) => void; selectDay: (day:number) => void;
  invalid: boolean; editable: boolean; reviewable: boolean; reviewConflict: boolean; weekDetails: ReactElement | null; advanced: () => void;
};

function ReviewWeek({labels,totals,total,confirm,close}:{
  labels:string[];totals:string[];total:string;confirm:()=>void;close:()=>void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=dialog.current!;el.showModal();return ()=>el.close();},[]);
  return <dialog ref={dialog} aria-label="Review week" onCancel={close}
    className="fixed inset-0 m-auto max-h-[90dvh] w-[min(28rem,94vw)] overflow-auto rounded-2xl bg-white p-5 text-body backdrop:bg-black/40">
    <h2 className="text-xl font-semibold text-heading">Review week · {total}h</h2>
    <p className="my-3">Submitting sends the entire week for approval.</p>
    {labels.map((label,i)=><div key={label} className="flex justify-between gap-2 border-t border-border-light py-2">
      {label}<strong>{totals[i]}h</strong></div>)}
    <div className="mt-4 flex flex-wrap justify-end gap-3">
      <button onClick={close} className="btn-secondary min-h-11 px-3">Back</button>
      <button className="entry-submit" onClick={confirm}>Submit for Approval</button>
    </div>
  </dialog>;
}

// Number only indistinguishable lines in the current view. Keep this label
// off the source rows so it can never become part of a saved entry.
function distinguishLines(lines: Cell[][]) {
  const byName = new Map<string, Cell[][]>();
  for (const line of lines) {
    const key = controlName(line[0]);
    const matches = byName.get(key) ?? [];
    matches.push(line);
    byName.set(key, matches);
  }
  for (const matches of byName.values()) {
    if (matches.length < 2) continue;
    matches.forEach((line, index) => {
      for (const cell of line) cell.position = 'Entry '+(index+1)+' of '+matches.length;
    });
  }
  return lines;
}

export function WorklogEntries(p:Props) {
  const grid = useId();
  const hoursId = (line:number, day:number) => p.correction ? `${grid}-hours-${line}-${day}` : undefined;
  const [adding,setAdding] = useState<{days:number[];initial?:Target}>();
  const [review,setReview] = useState(false);
  const [removing,setRemoving] = useState<string>();
  const daily = p.days.length === 1;
  const labels = p.catalogs.map(c=>new Date(c.date+'T00:00:00Z').toLocaleDateString('en-GB',
    {weekday:'short',day:'numeric',month:'short',timeZone:'UTC'}));
  // Group matching activities for display only. Preserve independent evidence,
  // duplicate same-day records, source identities and each original row ID.
  const groups = new Map<string,Cell[][]>();
  for (const row of p.rows) for (const day of p.days) {
    if (!captureCellPresent(row,day,p.drafts) && p.drafts[row.id+':'+day] === undefined) continue;
    const project = p.projects.find(a=>a.id===row.projectId);
    const activity = row.categoryLabels?.[day] || row.category || '';
    const name = row.projectName || project?.name || row.clientName || activity ||
      (row.workType==='Project Work' ? termTitle('project')+' unavailable' : 'Unassigned work');
    const key = JSON.stringify([row.workType,row.projectId,name,row.categoryCodes?.[day],activity,row.billables?.[day]??row.billable]);
    const lines = groups.get(key) ?? [];
    let line = lines.find(l=>!l.some(c=>c.day===day));
    if (!line) {line=[];lines.push(line);}
    line.push({day,row,name,activity,hours:captureCellHours(row,day,p.drafts)});
    groups.set(key,lines);
  }
  const lines = distinguishLines([...groups.values()].flat());
  const cell = (entry:Cell, line:number) => {
    const {day,row,hours} = entry;
    const name = controlName(entry);
    if (p.weekDetails) return <strong className="text-heading tabular-nums [overflow-wrap:anywhere]">{hours}h</strong>;
    const id = row.id+':'+day;
    const saved = row.sourceIdentityRecorded?.[day];
    const more = row.remarks[day] || row.workReferences?.[day] || row.evidenceUrls?.[day];
    const valid = row.workType !== 'Project Work' || onDate(p.projects,row.projectId,p.catalogs[day].date).length;
    const action = 'inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-border-light px-1 hover:bg-bg-secondary';
    return <div className={'flex min-w-0 flex-wrap items-center py-1 '+(daily?'gap-2':'gap-1')}>
      <input id={hoursId(line,day)} className="entry-control w-[5rem] flex-1 px-1 text-center font-semibold tabular-nums read-only:bg-bg-secondary"
        aria-label={name+' hours for '+labels[day]} inputMode="decimal" value={p.drafts[id] ?? hours} onFocus={event=>event.currentTarget.select()}
        readOnly={!p.editable || !!saved} onChange={event=>p.change(row.id,day,event.target.value)}/>
      {p.editable && <button aria-label={'Details for '+name+' on '+labels[day]} title={more || 'Edit details'}
        className={action+(daily?'':' @min-[64rem]:min-w-8')+(more?' bg-primary-soft text-primary-strong':' text-body')}
        onClick={event=>p.details(event.currentTarget,row.id,day)}><MessageSquare size={16}/></button>}
      {daily && p.editable && !saved && <button className={action} aria-label={(removing===id?'Confirm removal of ':'Remove ')+name}
        onClick={()=>{if (removing===id) {p.remove(row.id,day);setRemoving(undefined);} else setRemoving(id);}}>
        {removing===id?'Confirm removal':<Trash2 size={15}/>}</button>}
      {!valid && <small className="w-full">Check assignment in detailed editor.</small>}
      {saved && <small>Source linked</small>}
    </div>;
  };
  const title = (c:Cell) => <div className="min-w-0">
    <strong className="text-heading">{c.name}</strong>
    {c.position && <span className="block text-xs font-medium text-primary-strong">{c.position}</span>}
    {c.activity && c.activity !== c.name && <span className="block text-xs">{c.activity}</span>}
    {c.row.workType==='Project Work' && <span className="block text-xs font-medium text-primary-strong">
      {billingLabel(c)}
    </span>}
  </div>;
  if (p.reviewConflict) return <section aria-label="Local week" className="overflow-hidden rounded-2xl border border-border-light bg-white shadow-sm">
    <h2 className="flex flex-wrap justify-between gap-2 bg-bg-secondary p-4 font-semibold">
      Local week · Read-only <span className="tabular-nums">{p.total}h</span>
    </h2>
    {!lines.length && <p className="p-4">No entries remain in your local week.</p>}
    {lines.flat().sort((a,b)=>a.day-b.day).map(c=>
      <div key={c.row.id+':'+c.day} className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 border-t border-border-light p-4 sm:grid-cols-[7rem_1fr_1fr_auto]">
        <span className="text-primary-strong">{labels[c.day]}</span>
        {title(c)}
        <div className="col-span-2 min-w-0 whitespace-pre-wrap sm:col-span-1">
          <span>{c.row.remarks[c.day]}</span>
          <span className="block text-xs">{c.row.workReferences?.[c.day]}</span>
        </div>
        <strong className="col-start-2 row-start-1 tabular-nums sm:col-start-4">{c.hours}h</strong>
      </div>)}
  </section>;
  return <section aria-label="Time entries" className="overflow-hidden rounded-2xl border border-border-light bg-white shadow-sm">
    {daily && <div className="@container grid grid-cols-7 divide-x divide-border-light border-b border-border-light bg-bg-secondary">
      {labels.map((label,i)=>{
        const [weekday,date] = label.split(' ');
        const count = p.correction && p.rows.filter(row=>captureCellPresent(row,i,p.drafts)).length;
        return <button key={label} aria-pressed={i===p.days[0]} disabled={p.disabled}
          onClick={()=>p.selectDay(i)} className="flex min-w-0 flex-col border-b-2 border-transparent px-px py-3 text-center text-xs aria-pressed:border-primary aria-pressed:bg-primary-soft aria-pressed:text-primary-strong @[28rem]:text-sm">
          <span>{weekday} <span className="block tabular-nums @[22rem]:inline">{date}</span></span>
          <strong className="mt-1 tabular-nums [overflow-wrap:anywhere]">{p.totals[i]}h</strong>
          {count !== undefined && <span className="mt-1 text-xs [overflow-wrap:anywhere]">{count} {count===1?'entry':'entries'}</span>}
        </button>;
      })}
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
      <h2 className="font-semibold text-heading">{daily?labels[p.days[0]]+' · '+p.totals[p.days[0]]+'h':'Weekly hours'}</h2>
      {p.editable && <button className="entry-add text-primary-strong" disabled={p.invalid || p.disabled || !p.days.some(i=>p.catalogs[i].date<=p.today)}
        onClick={()=>setAdding({days:p.days})}><Plus size={16}/>Add time</button>}
    </div>
    {p.correction && lines.length > 0 && <details className="border-t border-border-light px-4 text-sm">
      <summary className="min-h-11 cursor-pointer py-3 font-semibold text-primary-strong">Jump to hours in this view</summary>
      <div className="max-h-64 space-y-3 overflow-auto p-1 pb-4">
        {lines.map((line,index)=>{
          const context = 'Entry '+(index+1)+' · '+controlName(line[0]);
          return <div key={index}>
            <p className="mb-1 font-semibold text-heading [overflow-wrap:anywhere]">{context}</p>
            <div className="flex flex-wrap gap-2">
              {line.map(({row,day,hours})=>{
                const value = canonicalCaptureHourInput(p.drafts[row.id+':'+day] ?? hours);
                const id = hoursId(index,day);
                return <button key={day} type="button" aria-controls={id} disabled={!p.editable}
                  onClick={()=>id && p.correction?.focusHours(id)}
                  className="min-h-11 max-w-full rounded-lg border border-border-light px-3 py-2 text-primary-strong hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-primary [overflow-wrap:anywhere]">
                  {labels[day]} · {value===null?'Check hours':value+'h'}
                  <span className="sr-only"> · {context}</span>
                </button>;
              })}
            </div>
          </div>;
        })}
      </div>
    </details>}
    {!lines.length ? <p className="border-t border-border-light px-4 py-6">No time recorded for this {daily?'day':'week'}.</p> :
      daily ? lines.map(([c],index)=>p.weekDetails ?
        <div key={c.row.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 border-t border-border-light p-4 [overflow-wrap:anywhere]">
          <div className="min-w-0 flex-[1_1_9rem]">{title(c)}</div>
          {cell(c,index)}
          {c.row.remarks[c.day] && <p className="w-full whitespace-pre-wrap">{c.row.remarks[c.day]}</p>}
          {c.row.workReferences?.[c.day] && <p className="w-full text-xs">{c.row.workReferences[c.day]}</p>}
        </div> :
      <div key={c.row.id} className="flex flex-wrap items-center gap-4 border-t border-border-light p-4">
        <div className="min-w-0 flex-[1_1_12rem]">{title(c)}</div>
        <div className="min-w-0 flex-[1_1_14rem] whitespace-pre-wrap">{c.row.remarks[c.day]}
          <span className="block text-xs">{c.row.workReferences?.[c.day]}</span></div>
        <div className="w-48 max-w-full">{cell(c,index)}</div>
      </div>) :
      <div>
        <table aria-label="Weekly entries" className="worklog-week w-full table-fixed text-left tabular-nums [overflow-wrap:anywhere]">
          <thead className="bg-bg-secondary text-xs"><tr><th className="w-48 px-4 py-3">Assignment or activity</th>
            {labels.map(label=><th className="px-1" key={label}>{label}</th>)}<th className="w-20">Total</th></tr></thead>
          <tbody>{lines.map((line,index)=><tr key={line[0].row.id+':'+line[0].day} className="border-t border-border-light">
            <th scope="row" className="bg-white py-3 font-normal @min-[64rem]:px-4">{title(line[0])}</th>
            {p.days.map(day=>{
              const item = line.find(c=>c.day===day);
              const {row} = line[0];
              const name = controlName(line[0]);
              const date = p.catalogs[day].date;
              const project = onDate(p.projects,row.projectId,date)[0];
              const add = p.editable && !p.invalid && date <= p.today && project;
              return <td className={item || add ? 'week-date' : 'week-date week-empty'} key={day}>
                <span aria-hidden="true">{labels[day]}</span>{item ? cell(item,index) : add ?
                <button aria-label={'Add time to '+name+' on '+labels[day]}
                  className="min-h-11 w-full rounded-lg border border-dashed border-border-light hover:bg-primary-soft"
                  onClick={()=>setAdding({days:[day],initial:{type:'Project Work',projectId:project.id,label:project.name,code:project.code}})}>
                  <Plus size={15} className="mx-auto"/>
                </button> : '–'}</td>;
            })}
            <td className="font-semibold">{sumHours(line.map(c=>c.hours))}h</td>
          </tr>)}</tbody>
          <tfoot className="bg-bg-secondary font-semibold"><tr><th className="py-3 @min-[64rem]:px-4">Total hours</th>
            {p.totals.map((t,i)=><td key={i} className="week-date"><span aria-hidden="true">{labels[i]}</span>{t}h</td>)}<td>{p.total}h</td></tr></tfoot>
        </table>
      </div>}
    {p.weekDetails ?? <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-light bg-bg-secondary p-4">
      <div><button className="min-h-8 font-medium text-heading underline" disabled={p.disabled} onClick={p.advanced}>Detailed editor</button>
        <p className="text-xs">{p.editable ? 'Change assignments and categories, manage sources or use quick entry.' : 'View assignment, category and source details.'}</p></div>
      {p.editable && <div className="flex flex-wrap items-center gap-2">
        <div className="text-xs">
          <span>{p.dirty?'Unsaved changes · ':''}Entire week · {p.total}h</span>
          {p.confirmation && <div className="flex items-center gap-1">
            <span role="status" className="flex items-center gap-1 font-medium text-green-800">
              <span aria-hidden="true">✓</span><span>{p.confirmation.message}</span>
            </span>
            <button type="button" className="flex min-h-8 min-w-8 items-center justify-center rounded-lg hover:bg-bg-primary"
              aria-label="Dismiss notice" onClick={p.confirmation.dismiss}><span className="text-lg" aria-hidden="true">×</span></button>
          </div>}
        </div>
        <button className={p.opening?'entry-submit':'entry-add'} disabled={!p.canSave} onClick={p.save}>Save Draft</button>
        {!p.opening && <button className="entry-submit" disabled={!p.canSave || !p.reviewable} onClick={()=>setReview(true)}>Review week</button>}
      </div>}
    </div>}
    {adding && p.editable && <AddWorkTime projects={p.projects} catalogs={p.catalogs} today={p.today} days={adding.days} initial={adding.initial}
      labels={labels} currentHours={p.totals} apply={entry=>{p.apply(entry);setAdding(undefined);}} close={()=>setAdding(undefined)}/>}
    {review && p.editable && <ReviewWeek labels={labels} totals={p.totals} total={p.total}
      close={()=>setReview(false)} confirm={()=>{setReview(false);p.submit();}}/>}
  </section>;
}
