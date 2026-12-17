import {BookOpen, BriefcaseBusiness, Building2, CalendarDays, Check, Eye, Users} from 'lucide-react';
import type {FormEvent} from 'react';
import type {TerminologyKey, TerminologyValue} from '../../config/productConfig';
import {TERMINOLOGY_KEYS, type TermChange, type TerminologyConfiguration} from '../../services/terminologyConfiguration';

const categories = [
  {id:'people', title:'People and roles', icon:Users},
  {id:'organization', title:'Organization', icon:Building2},
  {id:'work', title:'Work and delivery', icon:BriefcaseBusiness},
] as const;
const group:Record<TerminologyKey,typeof categories[number]['id']>={
  employee:'people',manager:'people',teamLead:'people',
  businessUnit:'organization',region:'organization',regionalOwner:'organization',
  engagement:'work',project:'work',worklog:'work',
};

type Props = {
  draft:TerminologyConfiguration;
  baseline:TerminologyConfiguration;
  changes:TermChange[];
  reviewing:boolean;
  saving:boolean;
  edit:(key:TerminologyKey|'effectiveFrom',field:keyof TerminologyValue|null,value:string)=>void;
  save:(event:FormEvent)=>void;
};

const fieldClass='mt-1 block min-h-11 w-full min-w-0 max-w-full rounded-lg border bg-white px-3 py-2.5 text-base font-normal text-heading focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-heading disabled:bg-slate-50 sm:text-sm';
const border=(changed:boolean)=>changed?' border-primary':' border-slate-300';
function jump(id:string) {
  const heading=document.getElementById(id);
  heading?.focus({preventScroll:true});
  heading?.scrollIntoView({block:'start'});
}

function TermRow({term,draft,baseline,edit}:Pick<Props,'draft'|'baseline'|'edit'>&{key?:TerminologyKey;term:TerminologyKey}) {
  const row=draft.terms[term];
  const original=baseline.terms[term];
  const names=['singular','plural','helpText'] as const;
  const changed=names.some(name=>row[name]!==original[name]);
  return <section className="min-w-0 px-4 py-4 sm:px-5" aria-labelledby={'term-'+term}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h3 id={'term-'+term} className="text-sm font-medium" aria-label={'Canonical key: '+term}>
        <span className="text-slate-600">Key</span> <code className="rounded-md bg-slate-100 px-2 py-1 font-medium text-heading">{term}</code>
      </h3>
      {changed && <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary-strong">
        <span className="size-1.5 rounded-full bg-primary" aria-hidden="true"/>Edited
      </span>}
    </div>
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      {names.map(name=>{
        const id='term-'+term+'-'+name;
        const help=name==='helpText';
        const cls=fieldClass+border(row[name]!==original[name]);
        return <div key={name} className={'min-w-0 text-sm font-medium text-heading '+(help?'sm:col-span-2':'')}>
          <label htmlFor={id} className="capitalize"><span className="sr-only">{term} </span>{help?'help text':name}</label>
          {help ? <>
            <span className="ml-1.5 text-xs font-normal text-slate-500">Optional</span>
            <textarea id={id} className={cls+' resize-y'} rows={2} maxLength={500} value={row[name]}
              onChange={event=>edit(term,name,event.target.value)}/>
          </> : <input id={id} className={cls} required pattern={'.*\\S.*'} maxLength={100} value={row[name]}
              onChange={event=>edit(term,name,event.target.value)}/>}
        </div>;
      })}
    </div>
  </section>;
}

function Preview({terms}:Pick<TerminologyConfiguration,'terms'>) {
  const item='min-w-0 text-sm leading-relaxed text-heading [overflow-wrap:anywhere]';
  return <section aria-labelledby="terminology-preview-title" className="min-w-0 overflow-hidden rounded-2xl border border-border-light bg-white shadow-sm">
    <div className="flex items-center gap-2 border-b border-border-light px-5 py-4">
      <Eye className="size-5 text-heading" aria-hidden="true"/>
      <h2 className="text-base font-semibold" id="terminology-preview-title">Draft preview</h2>
    </div>
    <div className="space-y-3 p-5">
      <p className={item+' rounded-lg bg-heading px-3 py-2.5 text-white'} data-testid="navigation-preview">
        <strong>Navigation:</strong> {terms.employee.plural} · {terms.project.plural}
      </p>
      <p className={item} data-testid="form-preview"><strong>Form:</strong> {terms.project.singular} name · {terms.manager.singular}</p>
      <p className={item} data-testid="report-preview"><strong>Report:</strong> {terms.worklog.plural} · {terms.engagement.plural}</p>
      <p className={item+' max-h-32 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3'} data-testid="help-preview">
        <strong>Help:</strong> {terms.employee.helpText || '(No help text)'}
      </p>
      <p className="text-xs leading-relaxed text-slate-600">These examples use the fields in this editor. They do not change live labels.</p>
    </div>
  </section>;
}

export function TerminologyWorkspace({draft,baseline,changes,reviewing,saving,edit,save}:Props) {
  const future=draft.effectiveFrom>new Date().toISOString().slice(0,10);
  return <form onSubmit={save} aria-label="Terminology configuration editor" className="min-w-0">
    <div className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-border-light bg-white p-2 shadow-sm">
      <nav className="flex min-w-0 flex-wrap gap-1" aria-label="Terminology sections">
        {[...categories,{id:'publish',title:'Publication',icon:CalendarDays}].map(({id,title,icon:Icon})=>
          <button key={id} type="button" onClick={()=>jump('terms-'+id)}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-heading hover:bg-slate-100 focus-visible:outline-2">
            <Icon className="size-4" aria-hidden="true"/>{title}
          </button>)}
      </nav>
      <div className="inline-flex min-h-9 items-center gap-1.5 px-3 text-sm font-semibold text-heading" role="status">
        {saving?'Saving changes…':reviewing?'Awaiting verification':changes.length?
          <span className="text-primary-strong">{changes.length} unsaved {changes.length===1?'field':'fields'}</span>:
          <><Check className="size-4" aria-hidden="true"/>No pending edits</>}
      </div>
    </div>
    <fieldset className="@container min-w-0" disabled={saving || reviewing}>
      <legend className="sr-only">Approved domain terms</legend>
      <div className="grid min-w-0 items-start gap-5 @4xl:grid-cols-[minmax(0,1fr)_minmax(20rem,23rem)]">
        <div className="min-w-0 space-y-5">
          {categories.map(({id,title,icon:Icon})=><section key={id} aria-labelledby={'terms-'+id}
            className="min-w-0 divide-y divide-border-light rounded-2xl border border-border-light bg-white shadow-sm">
            <h2 id={'terms-'+id} tabIndex={-1} className="flex scroll-mt-24 items-center gap-3 rounded-t-2xl bg-slate-50 px-4 py-4 text-lg font-semibold focus-visible:outline-2 sm:px-5">
              <Icon aria-hidden="true" className="size-5"/>{title}
            </h2>
            {TERMINOLOGY_KEYS.filter(key=>group[key]===id).map(term=>
              <TermRow key={term} term={term} draft={draft} baseline={baseline} edit={edit}/>)}
          </section>)}
        </div>
        <div className="min-w-0 space-y-5 @4xl:sticky @4xl:top-20 @4xl:max-h-[calc(100dvh-6rem)] @4xl:overflow-y-auto @4xl:p-1">
          <section className="min-w-0 rounded-2xl border border-border-light bg-white p-5 shadow-sm" aria-labelledby="terms-publish">
            <h2 className="flex scroll-mt-24 items-center gap-2 text-lg font-semibold focus-visible:outline-2" id="terms-publish" tabIndex={-1}>
              <BookOpen aria-hidden="true" className="size-5"/>Publication
            </h2>
            <p className="mt-1 text-sm text-slate-600">All {TERMINOLOGY_KEYS.length} terms apply to every legal entity in this organization.</p>
            <label className="mt-4 block min-w-0 text-sm font-semibold text-heading" htmlFor="terminology-effective-from">Effective from</label>
            <input id="terminology-effective-from" className={fieldClass+border(baseline.effectiveFrom!==draft.effectiveFrom)}
              type="date" required value={draft.effectiveFrom} aria-describedby="terms-timing"
              onChange={event=>edit('effectiveFrom',null,event.target.value)}/>
            <p className="mt-3 text-sm leading-relaxed text-slate-600" id="terms-timing">
              {future?'Scheduled labels appear after navigation or reload on or after this date. ':'Reload shows the labels in effect today. '}
              Saving on an existing date replaces that version.
            </p>
            {changes.length>0 && !reviewing && <details className="mt-3 border-y border-border-light text-sm">
              <summary className="min-h-11 cursor-pointer py-3 font-semibold text-heading">Compare changes</summary>
              <ul className="max-h-60 divide-y divide-border-light overflow-auto [overflow-wrap:anywhere]" aria-label="Edited terminology">
                {changes.map(({label,before,after})=><li key={label} className="py-3">
                  <strong className="text-heading">{label}</strong>
                  <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 whitespace-pre-wrap">
                    <dt className="text-slate-600">Loaded</dt><dd>{before||'Empty'}</dd>
                    <dt className="font-semibold text-primary-strong">Draft</dt><dd>{after||'Empty'}</dd>
                  </dl>
                </li>)}
              </ul>
            </details>}
            {!reviewing && <button className="btn-primary mt-4 min-h-11 w-full" type="submit">{saving?'Saving terminology…':'Save terminology'}</button>}
          </section>
          <Preview terms={draft.terms}/>
        </div>
      </div>
    </fieldset>
  </form>;
}
