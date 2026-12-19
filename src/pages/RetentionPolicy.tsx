import {useEffect, useRef, useState, type FormEvent} from 'react';
import {Link, Navigate} from 'react-router-dom';
import {maxRetentionDays, retentionCategories} from '../../shared/retention-policy.mjs';
import {api, getOrganizationScope, getToken} from '../services/apiClient';
import {authService} from '../services/authService';
import {hasPermission} from '../services/permissions';

type Level='deployment'|'entity';
type Category=(typeof retentionCategories)[number];
type Rules=Record<Category,{days:number|null;holdReference:string|null}>;
type Fields=Record<Category,{days:string;holdReference:string}>;
type Policy={id:string;revision:number;rules:Rules;reason:string;requestId:string;actorId:string;activeRole:string;createdAt:string};
type Review={status:'Unconfigured'|'Held'|'Indefinite'|'Review';days:number|null;olderThan:string|null};
type Workspace={policy:Policy|null;history:Policy[];asOf:string;review:Record<Category,Review>;inheritedRevision:number|null};
type Save={requestId:string;expectedRevision:number;rules:Rules;reason:string};

const labels:Record<Category,string>={
  work:'Work records',audit:'Audit records',integrations:'Integration events',
  notifications:'Notifications',exports:'Generated exports',
};
const blankFields=():Fields=>({work:{days:'',holdReference:''},audit:{days:'',holdReference:''},
  integrations:{days:'',holdReference:''},notifications:{days:'',holdReference:''},exports:{days:'',holdReference:''}});

export function RetentionPolicy() {
  const [,refreshAccess]=useState(0);
  useEffect(()=>{
    const changed=()=>refreshAccess(value=>value+1);
    const events=['workos:organization-scope-changed','storage','focus'];
    for(const event of events) window.addEventListener(event,changed);
    return ()=>{for(const event of events) window.removeEventListener(event,changed);};
  },[]);
  const user=authService.getCurrentUser();
  const scope=getOrganizationScope();
  const token=getToken();
  const canEditEntity=Boolean(scope && hasPermission(user,'retention.manage'));
  const canEditDeployment=user?.role==='Admin' && hasPermission(user,'retention.deployment.manage');
  const [selected,setSelected]=useState<Level>('entity');
  if (!canEditEntity && !canEditDeployment) return <Navigate to="/no-access" replace/>;
  const level=canEditDeployment && (selected==='deployment' || !canEditEntity)?'deployment':'entity';
  return <section className="retention-policy min-w-0 space-y-5 rounded-xl border border-border-light bg-white p-4 shadow-sm [overflow-wrap:anywhere] sm:p-6">
    <Link className="text-sm font-semibold text-primary underline" to="/admin">Governance Settings</Link>
    <h1 className="text-2xl font-semibold text-heading">Record retention</h1>
    {canEditEntity && canEditDeployment && <label className="block max-w-sm">Policy scope
      <select className="input-field" value={level} onChange={event=>setSelected(event.target.value as Level)}>
        <option value="entity">Selected legal entity</option>
        <option value="deployment">Deployment defaults</option>
      </select>
    </label>}
    <PolicyEditor key={JSON.stringify([user?.id,user?.role,scope?.organizationId,scope?.legalEntityId,level])}
      level={level} activeScope={scope} token={token}/>
  </section>;
}

function PolicyEditor({level,activeScope,token}:{key?:string;level:Level;activeScope:ReturnType<typeof getOrganizationScope>;token:string|null}) {
  const [workspace,setWorkspace]=useState<Workspace|null>(null);
  const [fields,setFields]=useState(blankFields);
  const [reason,setReason]=useState('');
  const [pending,setPending]=useState<Save|null>(null);
  const [loading,setLoading]=useState(true);
  const [posting,setPosting]=useState(false);
  const [feedback,setFeedback]=useState('');
  const [loadAttempt,setLoadAttempt]=useState(0);
  const lifetime=useRef<AbortController|null>(null);
  const postLock=useRef(false);
  const organizationId=activeScope?.organizationId;
  const legalEntityId=activeScope?.legalEntityId;
  const path='/api/v1/retention-policies/'+level;
  useEffect(()=>{
    const controller=new AbortController();
    lifetime.current=controller;
    const scope=organizationId && legalEntityId?{organizationId,legalEntityId}:null;
    setLoading(true);
    api.requestWithContext<Workspace>('GET',path,undefined,{scope,token},controller.signal).then(next=>{
      const currentScope=getOrganizationScope();
      if (controller.signal.aborted || token!==getToken() || currentScope?.organizationId!==organizationId ||
          currentScope?.legalEntityId!==legalEntityId) return;
      const nextFields=blankFields();
      for(const key of retentionCategories) {
        const rule=next.policy?.rules[key];
        nextFields[key]={days:rule?.days==null?'':String(rule.days),holdReference:rule?.holdReference??''};
      }
      setFields(nextFields);
      setWorkspace(next);
    }).catch(error=>{
      if (!controller.signal.aborted) {
        setWorkspace(null);
        setFeedback(error instanceof Error?error.message:'Could not load the retention policy.');
      }
    }).finally(()=>{if (!controller.signal.aborted) setLoading(false);});
    return ()=>controller.abort();
  },[path,organizationId,legalEntityId,token,loadAttempt]);

  const refresh=()=>{
    setPending(null);
    setReason('');
    setFeedback('');
    setLoadAttempt(attempt=>attempt+1);
  };

  const save=async(input:Save)=>{
    const controller=lifetime.current;
    const scope=getOrganizationScope();
    const matchingScope=scope?.organizationId===organizationId && scope?.legalEntityId===legalEntityId;
    if (!controller || controller.signal.aborted || postLock.current || token!==getToken() || !matchingScope) return;
    postLock.current=true;
    setPosting(true);
    setPending(input);
    setFeedback('');
    try {
      const saved=await api.requestWithContext<Policy>('PUT',path,input,{scope,token},controller.signal);
      const currentScope=getOrganizationScope();
      if (controller.signal.aborted || token!==getToken() || currentScope?.organizationId!==organizationId ||
          currentScope?.legalEntityId!==legalEntityId) return;
      if (saved.requestId!==input.requestId || saved.revision!==input.expectedRevision+1)
        throw new Error('Could not confirm the saved policy. Reload or retry the same publication.');
      refresh();
      setFeedback('Retention policy revision '+saved.revision+' published.');
    } catch (error) {
      if (!controller.signal.aborted) setFeedback(error instanceof Error?error.message:'Could not confirm the publication.');
    } finally {
      postLock.current=false;
      setPosting(false);
    }
  };

  const submit=(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    if (!workspace || reason.trim().length<3 || pending || loading) return;
    const rules=Object.fromEntries(retentionCategories.map(key=>[key,{
      days:fields[key].days===''?null:Number(fields[key].days),
      holdReference:fields[key].holdReference.trim()||null,
    }])) as Rules;
    void save({requestId:crypto.randomUUID(),expectedRevision:workspace.policy?.revision??0,reason:reason.trim(),rules});
  };

  return <>
    <h2 className="text-lg font-semibold">{level==='deployment'?'Deployment defaults':'Legal entity retention'}</h2>
    {loading?<p role="status">Loading retention policy…</p>:null}
    {feedback?<p role="status">{feedback}</p>:null}
    <button type="button" className="btn-secondary" disabled={loading||posting} onClick={refresh}>Reload retention policy</button>
    {pending && <button type="button" className="btn-secondary" disabled={posting} onClick={()=>void save(pending)}>Retry the same publication</button>}
    {workspace && !loading && <>
      <p>{workspace.policy?'Published revision '+workspace.policy.revision:'This scope has no published retention policy.'}</p>
      {workspace.inheritedRevision!==null && <p>Deployment policy revision {workspace.inheritedRevision} supplies minimum retention and holds.</p>}
      <p>Review cutoffs use UTC calendar days as of {workspace.asOf}. A blank minimum retains the category indefinitely.</p>
      <form onSubmit={submit} className="space-y-3">
        <fieldset disabled={posting||Boolean(pending)} className="min-w-0 space-y-3">
          <legend className="font-semibold text-heading">Retention rules</legend>
          {retentionCategories.map(key=>{
            const outcome=workspace.review[key];
            return <div key={key} role="group" aria-label={labels[key]}
              className="grid min-w-0 gap-3 border-t border-border-light py-3 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1.5fr_1.2fr] xl:items-center">
              <h3 className="metric-label">{labels[key]}</h3>
              <label>Minimum days
                <input className="input-field" aria-label={labels[key]+' minimum days'}
                  type="number" min={1} max={maxRetentionDays} step={1} value={fields[key].days}
                  onChange={event=>setFields(previous=>({...previous,[key]:{...previous[key],days:event.target.value}}))}/>
              </label>
              <label>Legal hold reference
                <input className="input-field" aria-label={labels[key]+' legal hold reference'}
                  maxLength={160} value={fields[key].holdReference}
                  onChange={event=>setFields(previous=>({...previous,[key]:{...previous[key],holdReference:event.target.value}}))}/>
              </label>
              <p className="text-sm"><span className="block font-semibold text-heading">Effective review</span>
                {outcome.status==='Review'?'Review records before '+outcome.olderThan:
                  outcome.status==='Held'?'On legal hold':outcome.status==='Indefinite'?'Keep indefinitely':'Policy needed'}
              </p>
            </div>;
          })}
          <label className="block">Buyer decision reference and reason
            <textarea className="input-field" required minLength={3} maxLength={1000} value={reason}
              onChange={event=>setReason(event.target.value)}/>
          </label>
          <button className="btn-primary" type="submit" disabled={reason.trim().length<3}>Publish retention policy</button>
        </fieldset>
      </form>
      {workspace.history.length>0 && <details><summary className="font-semibold">Recent policy revisions</summary>
        <ul className="space-y-2">{workspace.history.map(revision=><li key={revision.id}>
          Revision {revision.revision} · {revision.activeRole} · <time dateTime={revision.createdAt}>{new Date(revision.createdAt).toLocaleDateString()}</time>
          <p>{revision.reason}</p>
        </li>)}</ul>
      </details>}
    </>}
  </>;
}
