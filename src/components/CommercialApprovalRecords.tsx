import {useEffect,useRef,useState} from 'react';
import {captureCommercialDraftingContext,isCommercialDraftingContextCurrent,type CommercialDraftingContext} from '../services/commercialDrafting';
import {commercialApprovalSourceKinds,readCommercialApprovalRecords,type CommercialApprovalRecord,type CommercialApprovalSourceKind} from '../services/commercialApprovalRecords';

const sourceLabels:Record<CommercialApprovalSourceKind,string>={
  EngagementBudget:'Engagement budget',ProjectBudget:'Project budget',PurchaseOrder:'Purchase-order release',
  ContractTerms:'Contract terms',TmValuationPolicy:'T&M valuation policy',
};
const utc=(iso:string)=>new Date(iso).toISOString().slice(0,16).replace('T',' ')+' UTC';

function CommercialApprovalRecordHistory({record}:{key?:string;record:CommercialApprovalRecord}) {
  return <article className="rounded border border-slate-200 p-3" aria-label={'Commercial approval record '+record.id}>
    <h3 className="font-semibold">{record.disposition??record.status}</h3>
    <p>Record {record.id} · Policy {record.policyId} · {utc(record.createdAt)}</p>
    {record.currentStage!==null && <p>Stage {record.currentStage+1} of {record.stageCount}
      {record.stageDeadline && <> · Due {utc(record.stageDeadline.dueAt)}{record.stageDeadline.overdue?' · Overdue':''}</>}
    </p>}
    {record.applicationId && <p>Applied source record {record.applicationId}</p>}
    <details className="mt-2">
      <summary>Approval history</summary>
      <ol className="mt-2 space-y-2">
        {record.history.map(entry=><li key={entry.sequence}>
          <p>{entry.sequence===0?'Submitted':'Stage '+entry.sequence+' · '+entry.outcome} · {entry.activeRole} · {utc(entry.createdAt)}</p>
          <p>{entry.reason}</p>
        </li>)}
        {record.retirement && <li>
          <p>{record.disposition} · {record.retirement.activeRole} · {utc(record.retirement.createdAt)}</p>
          <p>{record.retirement.reason}</p>
        </li>}
      </ol>
      {record.history.length===0 && <p>Awaiting submission.</p>}
    </details>
  </article>;
}

export function CommercialApprovalRecords() {
  const [kind,setKind]=useState<CommercialApprovalSourceKind>('EngagementBudget');
  const [reference,setReference]=useState('');
  const [records,setRecords]=useState<CommercialApprovalRecord[]|null>(null);
  const [next,setNext]=useState<string|undefined>(undefined);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const generation=useRef(0);
  const owner=useRef<CommercialDraftingContext|null>(null);

  function clear() {
    ++generation.current;
    owner.current=null;
    setRecords(null);
    setNext(undefined);
    setBusy(false);
    setNotice('');
  }

  useEffect(()=>{
    const clearScope=()=>{clear();setReference('');};
    const checkAccess=()=>{if (owner.current && !isCommercialDraftingContextCurrent(owner.current)) clearScope();};
    window.addEventListener('workos:organization-scope-switch-requested',clearScope);
    window.addEventListener('workos:organization-scope-changed',checkAccess);
    window.addEventListener('storage',checkAccess);
    window.addEventListener('focus',checkAccess);
    return ()=>{
      ++generation.current;
      window.removeEventListener('workos:organization-scope-switch-requested',clearScope);
      window.removeEventListener('workos:organization-scope-changed',checkAccess);
      window.removeEventListener('storage',checkAccess);
      window.removeEventListener('focus',checkAccess);
    };
  },[]);

  async function load(before?:string) {
    if (!reference.trim() || busy) return;
    const attempt=++generation.current;
    const context=captureCommercialDraftingContext(()=>generation.current===attempt);
    if (!context) {clear();return;}
    owner.current=context;
    setRecords(null);
    setNext(undefined);
    setBusy(true);
    setNotice('');
    try {
      const page=await readCommercialApprovalRecords(kind,reference,context,before);
      if (!isCommercialDraftingContextCurrent(context)) {
        if (generation.current===attempt) clear();
        return;
      }
      setRecords(page.records);
      setNext(page.nextBefore);
    } catch {
      if (generation.current!==attempt) return;
      if (!isCommercialDraftingContextCurrent(context)) {clear();return;}
      setNotice('Could not load approval records. Check the source reference and your current access.');
    } finally {
      if (generation.current===attempt) setBusy(false);
    }
  }

  if (!captureCommercialDraftingContext()) return null;
  return <section className="my-4 rounded-xl border border-slate-200 p-4 space-y-3" aria-label="Commercial approval records">
    <h2 className="font-semibold">Commercial approval records</h2>
    <form className="flex flex-wrap items-end gap-3" onSubmit={event=>{event.preventDefault();void load();}}>
      <label>Commercial review source
        <select className="input-field" value={kind} onChange={event=>{
          clear();setKind(event.target.value as CommercialApprovalSourceKind);setReference('');
        }}>{commercialApprovalSourceKinds.map(value=><option key={value} value={value}>{sourceLabels[value]}</option>)}</select>
      </label>
      <label>Commercial source reference
        <input className="input-field" maxLength={200} value={reference} onChange={event=>{clear();setReference(event.target.value);}}/>
      </label>
      <button type="submit" disabled={busy || !reference.trim()}>Load commercial approval records</button>
    </form>
    {busy && <p role="status">Loading commercial approval records…</p>}
    {notice && <p role="status">{notice}</p>}
    {records?.length===0 && <p>No visible review records for this source.</p>}
    {records?.map(record=><CommercialApprovalRecordHistory key={record.id} record={record}/>)}
    {next && <button disabled={busy} onClick={()=>void load(next)}>Older commercial approval records</button>}
  </section>;
}
