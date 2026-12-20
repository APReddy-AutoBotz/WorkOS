import {useEffect, useRef, useState, type FormEvent} from 'react';
import {CATEGORY_KINDS, CATEGORY_CONTEXTS, validCategoryCatalog, validCategoryDefinition} from '../../shared/work-category.mjs';
import {captureCategoryContext, isCategoryContextCurrent, workCategoryService, type CategoryPage, type CategoryContext, type CategoryCatalog} from '../services/workCategories';
import {ApiClientError} from '../services/apiClient';
import {CategoryHistory, CategorySummary, contextLabels, kindLabels} from './WorkCategorySummary';

const control = 'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2.5 font-normal text-heading';
const button = 'btn-secondary min-h-11 whitespace-normal disabled:opacity-50';
const primary = 'btn-primary min-h-11 whitespace-normal disabled:opacity-50';
type Row = {code:string; label:string; kind:string; active:string; contexts:string[]; billability:string; include:string};
const empty = (): Row => ({code:'', label:'', kind:'', active:'', contexts:[], billability:'', include:''});
type Review = {definition: CategoryCatalog; date: string; reason: string};

function CategoryFields({row, index, edit, remove}: {
  row: Row; index: number; edit: (patch: Partial<Row>) => void; remove: () => void;
}) {
  return <fieldset aria-label={`Category definition ${index + 1}`} className="min-w-0 rounded-xl border border-border-light bg-white p-3 sm:p-4">
    <legend className="px-2 font-semibold text-primary-strong">Category {index + 1}</legend>
    <div className="grid min-w-0 gap-4 sm:grid-cols-2">
      <label>Stable code<input className={control} required maxLength={64} value={row.code} onChange={e => edit({code:e.target.value})}/></label>
      <label>Category label<input className={control} required value={row.label} onChange={e => edit({label:e.target.value})}/></label>
      <label>Category kind<select aria-label="Category kind" className={control} required value={row.kind} onChange={e => edit({kind:e.target.value})}>
        <option value="">Choose kind</option>
        {CATEGORY_KINDS.map(v => <option key={v} value={v}>{kindLabels[v]}</option>)}
      </select></label>
      <label>Active definition<select aria-label="Active definition" className={control} required value={row.active} onChange={e => edit({active:e.target.value})}>
        <option value="">Choose active state</option><option value="true">Active</option><option value="false">Inactive</option>
      </select></label>
      <fieldset className="min-w-0 sm:col-span-2">
        <legend>Allowed work</legend>
        <div className="flex flex-wrap gap-x-5">
          {CATEGORY_CONTEXTS.map(v => <label key={v} className="flex min-h-11 items-center gap-2 font-normal">
            <input type="checkbox" className="size-5 accent-primary" checked={row.contexts.includes(v)}
              onChange={e => edit({contexts:(e.target.checked ? [...row.contexts,v] : row.contexts.filter(x => x !== v)).sort()})}/>
            {contextLabels[v]}
          </label>)}
        </div>
      </fieldset>
      <label>Billability constraint<select aria-label="Billability constraint" className={control} required value={row.billability} onChange={e => edit({billability:e.target.value})}>
        <option value="">Choose constraint</option><option value="non_billable">Non-billable</option><option value="project_bound">Eligible projects only</option>
      </select></label>
      <label>Utilization after approval<select aria-label="Utilization after approval" className={control} required value={row.include} onChange={e => edit({include:e.target.value})}>
        <option value="">Choose inclusion</option><option value="true">Include</option><option value="false">Exclude</option>
      </select></label>
    </div>
    <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4">
      <p className="flex-1 basis-60 font-normal text-body">
        {row.kind === 'billable_client' ? 'Select Project only and require an eligible project and assignment.' :
          row.kind === 'non_billable_client' ? 'Select Project or Client and task, or both. Choose Non-billable.' :
          row.kind === 'buyer_defined' ? 'For project billing, select Project only. Both the project and assignment must be eligible.' :
          row.kind ? 'Select at least one type of work and choose Non-billable.' : 'Choose a kind to see the applicable rules.'}
      </p>
      <button type="button" className="min-h-11 text-primary-strong underline underline-offset-4" onClick={remove}>Remove draft definition</button>
    </div>
  </fieldset>;
}

export const WorkCategoryEditor = () => {
  const [page,setPage] = useState<CategoryPage|null>(null);
  const [state,setState] = useState<'loading'|'ready'|'saving'|'blocked'|'uncertain'|'saved'>('loading');
  const [message,setMessage] = useState('');
  const [enabled,setEnabled] = useState('');
  const [rows,setRows] = useState<Row[]>([]);
  const [date,setDate] = useState('');
  const [reason,setReason] = useState('');
  const [review,setReview] = useState<Review|null>(null);
  const generation = useRef(0), mounted = useRef(false), owner = useRef<CategoryContext|null>(null), busy = useRef(false);
  const status = useRef<HTMLParagraphElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const editAction = useRef<HTMLSelectElement>(null);
  const clear = () => {
    setPage(null); setRows([]); setEnabled(''); setDate(''); setReason(''); setReview(null);
  };
  const block = () => {
    ++generation.current; owner.current = null; busy.current = false;
    clear(); setState('blocked'); setMessage('Access or scope changed. Reload categories explicitly.');
  };
  const current = () => Boolean(mounted.current && owner.current && isCategoryContextCurrent(owner.current));
  const reload = async (before: number|null = null) => {
    if (!mounted.current || busy.current) return;
    const n = ++generation.current;
    owner.current = captureCategoryContext('configure', () => mounted.current && n === generation.current);
    clear(); setState('loading'); setMessage('');
    try {
      const result = await workCategoryService.get(before,owner.current);
      if (!current()) {
        if (mounted.current && n === generation.current) block();
        return;
      }
      setPage(result); setState('ready');
    } catch {
      if (mounted.current && n === generation.current) {
        setState('blocked'); setMessage('Categories could not be loaded. Check current access and reload.');
      }
    }
  };
  useEffect(() => {
    mounted.current = true;
    const check = () => { if (owner.current && !isCategoryContextCurrent(owner.current)) block(); };
    window.addEventListener('workos:organization-scope-switch-requested',block);
    window.addEventListener('workos:organization-scope-changed',block);
    window.addEventListener('storage',check);
    window.addEventListener('focus',check);
    void reload();
    return () => {
      mounted.current = false; ++generation.current;
      window.removeEventListener('workos:organization-scope-switch-requested',block);
      window.removeEventListener('workos:organization-scope-changed',block);
      window.removeEventListener('storage',check);
      window.removeEventListener('focus',check);
    };
  },[]);
  useEffect(() => {
    if (message) status.current?.focus();
    else if (review) reviewHeading.current?.focus();
  },[message,review]);

  const prepare = (e: FormEvent) => {
    e.preventDefault();
    if (state !== 'ready' || busy.current || !page || !current() || review) return;
    const categories = enabled === 'on' ? rows.map(r => ({
      code:r.code, label:r.label, kind:r.kind, active:r.active === 'true', contexts:r.contexts,
      billability:r.billability, includeInUtilization:r.include === 'true',
    })) : [];
    const definition = {enabled:enabled === 'on',categories};
    const invalid = categories.findIndex((c,i) => !validCategoryDefinition(c)
      || !['true','false'].includes(rows[i].active) || !['true','false'].includes(rows[i].include));
    if (invalid >= 0) return setMessage(`Check category ${invalid+1}. Use a valid code and label, then match the work and billing rules to its kind.`);
    if (new Set(categories.map(c => c.code)).size !== categories.length) return setMessage('Use a different stable code for each category.');
    if (!validCategoryCatalog(definition)) return setMessage('Add at least one active category before review.');
    if (!['on','off'].includes(enabled) || !page.activationDates.includes(date) || !reason.trim()) {
      return setMessage('Select an action and weekly start, then enter a reason.');
    }
    setMessage('');
    setReview({definition:definition as CategoryCatalog,date,reason});
  };
  const save = async () => {
    if (state !== 'ready' || busy.current || !review || !page || !current()) return;
    const n = generation.current;
    busy.current = true; setState('saving');
    try {
      await workCategoryService.adopt(page.latest,review.date,review.definition,review.reason,owner.current);
      if (!current()) {
        if (mounted.current && n === generation.current) block();
        return;
      }
      clear(); setState('saved');
      setMessage('Catalog saved. Reload categories to check the saved version before making another change.');
    } catch (error) {
      if (!current()) {
        if (mounted.current && n === generation.current) block();
        return;
      }
      const invalid = error instanceof ApiClientError && [400,422].includes(error.status);
      if (invalid) {
        setReview(null); setState('ready'); setMessage(error.message);
      } else {
        clear(); setState('uncertain'); setMessage('Save could not be confirmed. Reload categories and check the latest version before retrying.');
      }
    } finally {
      if (n === generation.current) busy.current = false;
    }
  };

  const locked = state === 'saving' || state === 'loading';
  return <section aria-label="Work categories" className="min-w-0 space-y-5 rounded-2xl border border-border-light bg-white p-4 sm:p-6 [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-semibold text-heading">Work categories</h2>
      <button className={button} type="button" disabled={locked} onClick={() => void reload()}>Reload categories</button>
    </div>
    <p className="text-body">Define how employees classify work in the selected legal entity. Each catalog replaces the previous rules from an open weekly start. Recorded work keeps its original classification. Leave stays separate.</p>
    <p ref={status} tabIndex={-1} role="status" className="scroll-mt-24 rounded-xl bg-primary-soft p-4 font-medium text-primary-strong empty:hidden">
      {message || (state === 'loading' ? 'Loading categories…' : state === 'saving' ? 'Saving catalog…' : '')}
    </p>
    {page && <>
      <CategoryHistory page={page}/>
      {page.nextBefore !== null && <button type="button" className={button} disabled={locked} onClick={() => void reload(page.nextBefore)}>Older category catalogs</button>}
      {!page.activationDates.length ? <p className="rounded-lg bg-primary-soft p-4 text-primary-strong">No weekly starts are available. Configure an open weekly reporting period after the latest catalog date.</p>
      : review ? <section aria-label="Catalog review" className="space-y-4 border-t border-border-light pt-5">
        <h3 ref={reviewHeading} tabIndex={-1} className="scroll-mt-24 text-lg font-semibold text-heading">Review catalog for {review.date}</h3>
        <p className="text-body">{review.reason}</p>
        <CategorySummary definition={review.definition}/>
        <p className="rounded-xl bg-primary-soft p-4 font-medium text-primary-strong">Saving creates a new version for the selected legal entity. To change it later, save another version for a later week.</p>
        <div className="flex flex-wrap justify-end gap-3">
          <button type="button" className={button} disabled={locked} onClick={() => {
            setReview(null);
            requestAnimationFrame(() => editAction.current?.focus());
          }}>Edit draft</button>
          <button type="button" className={primary} disabled={locked} onClick={() => void save()}>Save catalog</button>
        </div>
      </section> :
      <form onSubmit={prepare} onChange={() => setMessage('')} className="border-t border-border-light pt-5">
        <fieldset disabled={state !== 'ready'} className="min-w-0 space-y-4 text-sm font-medium text-heading">
          <legend className="text-lg font-semibold">New catalog version</legend>
          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            <label>Category catalog action<select ref={editAction} aria-label="Category catalog action" className={control} value={enabled} onChange={e => setEnabled(e.target.value)} required>
              <option value="">Choose an action</option><option value="on">Enable categories</option><option value="off">Turn categories off</option>
            </select></label>
            <label>Weekly start<select aria-label="Category Weekly activation date" className={control} required value={date} onChange={e => setDate(e.target.value)}>
              <option value="">Choose a week</option>{page.activationDates.map(d => <option key={d} value={d}>{d}</option>)}
            </select></label>
          </div>
          {enabled === 'on' && <>
            <p className="font-normal text-body">Include every category you want to keep. Use unique codes up to 64 characters starting with a letter or digit. Dots, hyphens, underscores and colons are allowed after that. Labels may contain up to 120 characters.</p>
            {page.latest?.definition.enabled && !rows.length && <button type="button" className={button}
              onClick={() => setRows(page.latest!.definition.categories.map(c => ({...c, active:String(c.active), include:String(c.includeInUtilization)})))}>
              Copy latest catalog into draft
            </button>}
            {rows.map((r,i) => <div key={i}><CategoryFields row={r} index={i}
              edit={patch => setRows(value => value.map((v,j) => i === j ? {...v,...patch} : v))}
              remove={() => {setMessage(''); setRows(value => value.filter((_,j) => j !== i));}}/></div>)}
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className={button} onClick={() => {setMessage(''); setRows(value => [...value,empty()]);}} disabled={rows.length >= 100}>Add category definition</button>
              <span className="font-normal text-body">{rows.length} / 100</span>
            </div>
          </>}
          {enabled === 'off' && <p className="rounded-lg bg-primary-soft p-3 text-primary-strong">This version will contain no categories. Any draft definitions will be omitted.</p>}
          <label className="block">Category adoption reason<textarea className={control} required maxLength={1000} value={reason} onChange={e => setReason(e.target.value)}/></label>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="flex-1 basis-60 font-normal text-body">Reloading or opening older catalogs clears this draft.</p>
            <button className={primary} type="submit">Review catalog</button>
          </div>
        </fieldset>
      </form>}
    </>}
  </section>;
};
