import {WorkerTypeAssignments} from '../components/WorkerTypeAssignments';
import {hasRatePermission} from '../services/rateCandidates';
import {lazy,Suspense,useEffect,useRef,useState} from 'react';
import {directorySearch} from '../../shared/workforce-directory.mjs';
import {ApiClientError} from '../services/apiClient';
import {captureDirectoryContext,isDirectoryContextCurrent,workforceDirectoryService,type DirectoryContext,type DirectoryPage,type DirectorySelection,type DirectoryPaging} from '../services/workforceDirectory';
const RateCandidates=lazy(()=>import('../components/RateCandidates').then(m=>({default:m.RateCandidates})));
const WorkerCapacity=lazy(()=>import('../components/WorkerCapacity').then(m=>({default:m.WorkerCapacity})));
const WorkerCapabilities=lazy(()=>import('../components/WorkerCapabilities').then(m=>({default:m.WorkerCapabilities})));
export const WorkforceDirectory=()=>{
 const[search,setSearch]=useState(''),[page,setPage]=useState<DirectoryPage|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[pane,setPane]=useState<'capacity'|'capabilities'|'cost_candidate'|null>(null);
 const generation=useRef(0),mounted=useRef(false),inFlight=useRef(false),context=useRef<DirectoryContext|null>(null);
 const clear=(message='')=>{++generation.current;context.current=null;inFlight.current=false;setPage(null);setPane(null);setBusy(false);setNotice(message);};
 const block=()=>{clear('Account, role or scope changed. Directory and unsent handoffs cleared. Reload explicitly.');setSearch('');};
 useEffect(()=>{mounted.current=true;const check=()=>{if(context.current&&!isDirectoryContextCurrent(context.current))block();};window.addEventListener('workos:organization-scope-switch-requested',block);window.addEventListener('workos:organization-scope-changed',block);window.addEventListener('focus',check);window.addEventListener('storage',check);return()=>{mounted.current=false;++generation.current;window.removeEventListener('workos:organization-scope-switch-requested',block);window.removeEventListener('workos:organization-scope-changed',block);window.removeEventListener('focus',check);window.removeEventListener('storage',check);};},[]);
 const current=()=>{if(context.current&&isDirectoryContextCurrent(context.current))return true;block();return false;};
 const load=async(selection:DirectorySelection={search,parentId:null},paging:DirectoryPaging={},recordedDate?:string)=>{
  if(inFlight.current)return;if(context.current&&!current())return;const n=++generation.current,c=captureDirectoryContext(()=>mounted.current&&generation.current===n);context.current=c;setPage(null);setPane(null);setNotice('');if(!c){block();return;}inFlight.current=true;setBusy(true);setSearch(selection.search);
  // The worker editor unmounts during a reload. Keep the confirmed write separate from the read outcome.
  const receipt=recordedDate ? `Worker type assignment recorded for ${recordedDate} UTC.` : '';
  try{
   const result=await workforceDirectoryService.read(selection,paging,c);
   if(!mounted.current||n!==generation.current)return;
   if(!isDirectoryContextCurrent(c)){block();return;}
   setPage(result);
   setNotice(receipt);
  } catch(e){
   if(!mounted.current||n!==generation.current)return;
   if(!isDirectoryContextCurrent(c)){block();return;}
   if(receipt)setNotice(receipt+' Directory refresh failed. Reload the directory to check history before making another change.');
   else setNotice(e instanceof ApiClientError&&e.status===409?'Directory sources or relationships changed. Reload from the first directory page.':'Directory unavailable for this account or scope. Reload explicitly; no other scope is substituted.');
  }
  finally{if(mounted.current&&n===generation.current){inFlight.current=false;setBusy(false);}}
 };
 const navigate=(id:string|null)=>{if(!page||!current())return;void load({search:'',parentId:id},{expectedRosterToken:page.rosterToken});};
 const handoff=(kind:'capacity'|'capabilities'|'cost_candidate')=>{if(page?.parent&&current())setPane(kind);};
 const permitted=Boolean(captureDirectoryContext());
 return <div className="workflow-panels mx-auto max-w-6xl pb-12 space-y-4"><h1 className="text-2xl font-semibold">Scoped workforce directory</h1><p className="max-w-3xl text-sm leading-relaxed text-slate-600">Your role determines which workers and reporting lines you can see. Counts cover visible direct reports only. A hidden manager or a job title cannot establish reporting authority.</p>
 {!permitted&&<p role="alert">Existing workforce read access and a selected organization and legal entity are required.</p>}
 <form className="rounded-xl border border-border-light bg-white p-4 shadow-sm" onSubmit={e=>{e.preventDefault();void load();}}><fieldset disabled={!permitted||busy} className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end"><legend className="sr-only">Find authorized workers</legend><label className="metric-label flex-1 text-sm">Directory search<input className="input-field" aria-label="Directory search" value={search} maxLength={100} onChange={e=>{clear();setSearch(e.target.value);}} placeholder="Name, code, worker type or team"/></label><button type="submit" className="btn-primary min-h-11 px-4" disabled={!directorySearch(search)}>Load scoped directory</button></fieldset></form>
 {busy&&<p role="status">Reading the authorized directory…</p>}{notice&&<p role="status" className="rounded-lg border-l-4 border-primary bg-primary-soft px-4 py-3 text-heading">{notice}</p>}
 {page&&<section aria-label="Current scoped directory" className="workflow-panels space-y-3"><p className="text-sm text-slate-600">
  <strong className="text-heading">{page.parent?'Matching visible direct reports':'Matching visible workers'}: {page.totalMatching}.</strong> This page: {page.workers.length}. Observed <time dateTime={page.observedAt}>{page.observedAt.slice(0,10)} {page.observedAt.slice(11,19)} UTC</time>.
 </p>
 <button type="button" className="btn-secondary min-h-11 px-4" disabled={busy} onClick={()=>void load()}>Reload first directory page</button>
 {page.parent&&<section aria-label="Selected directory worker" className="rounded-xl border border-border-light bg-white p-4 space-y-2"><h2>{page.parent.name} · {page.parent.code}</h2><p>{page.parent.designation} · {page.parent.department} · {page.parent.country} · {page.parent.status}</p><p>Worker type: {page.parent.workerType??'Unclassified'}</p><p>Recorded business unit: {page.parent.businessUnit??'Not recorded'} · Region: {page.parent.region??'Not recorded'} · Visible direct reports: {page.parent.visibleDirectReports}</p>
 {hasRatePermission('employees.manage') && <div key={page.ownerKey+page.parent.id}><WorkerTypeAssignments workerId={page.parent.id} ownerKey={page.ownerKey} observedAt={page.observedAt}
   onSaved={day=>void load({search:'',parentId:page.parent!.id},{},day)}/></div>}
 {page.parent.manager?<p>Visible recorded manager: {page.parent.manager.name} · <button type="button" disabled={busy} onClick={()=>navigate(page.parent!.manager!.id)}>Open recorded manager {page.parent.manager.code}</button></p>:<p>No recorded manager is shown in this authorized view.</p>}
 <div className="flex flex-wrap gap-3">{hasRatePermission('commercial.contracts.view') && hasRatePermission('commercial.cost_candidates.view') && <button type="button" disabled={busy} onClick={()=>handoff('cost_candidate')}>Inspect selected worker cost candidates</button>}<button type="button" disabled={busy} onClick={()=>handoff('capabilities')}>Inspect selected worker capabilities</button><button type="button" disabled={busy} onClick={()=>handoff('capacity')}>Inspect selected worker capacity</button><button type="button" disabled={busy} onClick={()=>navigate(null)}>Return to scoped directory</button></div><h3>Visible direct reports</h3></section>}
 {page.workers.length===0&&<p role="status">{page.parent?'No direct reports are visible for this worker in your current scope.':'No workers match this current scoped selection. Other relationships and scopes are not inferred.'}</p>}
 <ul aria-label={page.parent?'Visible direct reports':'Visible directory workers'} className="grid min-w-0 gap-3 lg:grid-cols-2">{page.workers.map(w=><li key={w.id} className="min-w-0 space-y-1 rounded-xl border border-border-light bg-white p-4 text-sm shadow-sm [overflow-wrap:anywhere]"><h3 className="text-base font-semibold">{w.name} · {w.code}</h3><p>{w.designation} · {w.department} · {w.country} · {w.status} · Visible direct reports {w.visibleDirectReports}</p><p>Worker type: {w.workerType??'Unclassified'}</p><p>{w.manager?'Visible recorded manager: '+w.manager.name:'No recorded manager shown in this view.'}</p><button type="button" className="mt-2 min-h-11 text-left font-semibold text-primary underline underline-offset-4" disabled={busy} onClick={()=>navigate(w.id)}>Open reporting context {w.code}</button></li>)}</ul>
 {page.nextAfter&&<button type="button" className="btn-secondary min-h-11 px-4" disabled={busy} onClick={()=>{if(current())void load(page.selection,{after:page.nextAfter!,expectedRosterToken:page.rosterToken});}}>Next scoped directory page</button>}
 </section>}
 {page?.parent&&pane&&<section aria-label="Selected workforce handoff" className="border-t pt-4"><h2>{page.parent.name} · {page.parent.code}</h2><p>Original governed workspace: fresh source authorization and existing permissions apply independently. Directory visibility grants no change, export or approval authority.</p><button type="button" onClick={()=>setPane(null)}>Close workforce handoff</button><Suspense fallback={<p role="status">Loading worker workspace…</p>}>{pane==='cost_candidate'?<RateCandidates kind="cost" workerId={page.parent.id} workerCode={page.parent.code} key={page.parent.id}/>:pane==='capacity'?<WorkerCapacity key={page.rosterToken+'/capacity/'+page.parent.id} employeeId={page.parent.id}/>:<WorkerCapabilities key={page.rosterToken+'/capabilities/'+page.parent.id} employeeId={page.parent.id}/>}</Suspense></section>}
 </div>;
};
