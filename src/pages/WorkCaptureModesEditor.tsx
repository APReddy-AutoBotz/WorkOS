import {useContext,useEffect,useRef,useState,type FormEvent} from 'react';
import {TerminologyRevision} from '../config/RuntimeTerminology';
import {Link} from 'react-router-dom';
import {PageHeader} from '../components/ui/PageHeader';
import {captureOrganizationProfileContext,isOrganizationProfileContextCurrent,type OrganizationProfileContext} from '../services/organizationProfileScope';
import {workCaptureModesSettingsService,type CaptureModesSettings,type CaptureModesDraft,type CaptureMode} from '../services/workCaptureModes';
import {ApiClientError,resetBackendCheck} from '../services/apiClient';

type State={generation:number;context:OrganizationProfileContext|null;status:'loading'|'ready'|'saving'|'blocked'|'error'|'uncertain';
  workspace?:CaptureModesSettings;draft?:CaptureModesDraft;message?:string};
const options = [
  {mode: 'weekly', label: 'Enable weekly grid', help: 'Review several days and enter hours side by side.'},
  {mode: 'daily', label: 'Enable daily entry', help: 'Focus on one date at a time, including on a phone.'},
] as const;
export const WorkCaptureModesEditor=()=>{
  useContext(TerminologyRevision);
  const mounted=useRef(false),generation=useRef(0);
  const initial:State={generation:0,context:null,status:'loading'};
  const live=useRef<State>(initial),[state,setState]=useState(initial);
  const publish=(next:State)=>{live.current=next;setState(next);};
  const current=(owner:State)=>mounted.current&&owner.generation===generation.current&&Boolean(owner.context&&isOrganizationProfileContextCurrent(owner.context));
  const block=()=>{++generation.current;publish({generation:generation.current,context:null,status:'blocked',message:'Access or scope changed. Reload for the selected legal entity.'});};
  const reload=()=>{
    if(!mounted.current||live.current.status==='saving')return;
    const request=++generation.current,context=captureOrganizationProfileContext(()=>mounted.current&&request===generation.current);
    if (!context) return block();
    const owner: State = {generation: request, context, status: 'loading'};
    publish(owner);
    resetBackendCheck();void workCaptureModesSettingsService.get(context).then(workspace=>{
      if(!current(owner)){if(mounted.current&&request===generation.current)block();return;}
      publish({...owner,status:'ready',workspace,draft:{expectedLatestId:workspace.latestId,enabledModes:[...(workspace.versions[0]?.enabledModes||[])]}});
    }).catch(()=>{if(current(owner))publish({...owner,status:'error',message:'Capture modes could not be loaded. Check access and connection, then reload.'});else if(mounted.current&&request===generation.current)block();});
  };
  useEffect(()=>{
    mounted.current=true;const check=()=>{if(live.current.context&&!isOrganizationProfileContextCurrent(live.current.context))block();};
    window.addEventListener('workos:organization-scope-switch-requested',block);window.addEventListener('workos:organization-scope-changed',block);
    window.addEventListener('storage',check);window.addEventListener('focus',check);reload();
    return()=>{mounted.current=false;++generation.current;window.removeEventListener('workos:organization-scope-switch-requested',block);window.removeEventListener('workos:organization-scope-changed',block);window.removeEventListener('storage',check);window.removeEventListener('focus',check);};
  },[]);
  const toggle=(mode:CaptureMode,enabled:boolean)=>{
    const owner=live.current;if(owner!==state||owner.status!=='ready'||!owner.draft||!current(owner))return;
    const selected=new Set(owner.draft.enabledModes);if(enabled)selected.add(mode);else selected.delete(mode);
    publish({...owner,draft:{...owner.draft,enabledModes:(['weekly','daily'] as CaptureMode[]).filter(value=>selected.has(value))},message:undefined});
  };
  const save=async(event:FormEvent)=>{
    event.preventDefault();const owner=live.current;
    if(owner.status!=='ready'||!owner.draft?.enabledModes.length||!current(owner))return;
    publish({...owner,status:'saving',message:undefined});
    try{
      await workCaptureModesSettingsService.append(owner.draft,owner.context);
      if(!current(owner)){if(mounted.current&&owner.generation===generation.current)block();return;}
      publish({...owner,status:'uncertain',message:'Entry modes saved. Reload to review the new version before making another change.'});
    }catch(error){
      if(!current(owner)){if(mounted.current&&owner.generation===generation.current)block();return;}
      const status=error instanceof ApiClientError?error.status:0;
      publish({...owner,status:status===400?'ready':'uncertain',message:status===400?'Select one or both capture modes.':status===409
        ?'Capture modes changed. Reload before trying again.':'Save could not be confirmed. Reload before trying again. Do not resubmit an uncertain save.'});
    }
  };
  const draft = state.draft;
  return <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6 [overflow-wrap:anywhere]">
    <PageHeader title="Work capture modes" subtitle="Choose how employees enter hours for the selected legal entity."
      breadcrumb={['Admin','Work capture modes']} />
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Link to="/admin" className="inline-flex min-h-11 items-center font-semibold text-primary-strong underline underline-offset-4">Back to governance settings</Link>
      <button type="button" className="btn-secondary min-h-11 disabled:opacity-50"
        disabled={state.status==='saving'||state.status==='loading'} onClick={reload}>Reload capture modes</button>
    </div>
    <div role="status" aria-live="polite" className="empty:hidden rounded-xl bg-primary-soft p-4 font-medium text-primary-strong">
      {state.message || (state.status==='loading' ? 'Loading capture modes…' : state.status==='saving' ? 'Saving entry modes…' : '')}
    </div>
    {draft && <form onSubmit={save} className="rounded-2xl border border-border-light bg-white p-4 sm:p-6">
      <fieldset disabled={state.status !== 'ready'} className="min-w-0 space-y-4">
        <legend className="text-lg font-semibold text-heading">Worklog entry</legend>
        <p className="text-body">Select one or both views. Employees submit the whole week in either view. Approval rules and period locks stay the same.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {options.map(({mode, label, help}) => <label key={mode}
            className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-border-light p-4 has-checked:border-primary has-checked:bg-primary-soft">
            <input type="checkbox" aria-label={label} aria-describedby={'help-'+mode} className="mt-1 size-5 shrink-0 accent-primary"
              checked={draft.enabledModes.includes(mode)} onChange={event=>toggle(mode,event.target.checked)} />
            <span>
              <span className="block font-semibold text-heading">{label}</span>
              <span id={'help-'+mode} className="mt-1 block text-sm text-body">{help}</span>
            </span>
          </label>)}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex-1 basis-56 text-sm text-body">Each save creates a new version and keeps earlier choices in history.</p>
          <button className="btn-primary min-h-11 disabled:opacity-50" type="submit" disabled={!draft.enabledModes.length}>Save entry modes</button>
        </div>
      </fieldset>
    </form>}
    {state.workspace && state.status !== 'uncertain' && <section aria-label="Capture mode history" className="space-y-3 rounded-2xl border border-border-light bg-white p-4 sm:p-6">
      <h2 className="text-lg font-semibold text-heading">Version history</h2>
      {!state.workspace.versions.length && <p>No saved entry modes. Employees cannot enter hours in the worklog yet.</p>}
      {state.workspace.versions.map(version=><p key={version.id}>Version {version.sequence}: {version.enabledModes.join(', ')}.</p>)}
      {state.workspace.truncated && <p>Only the latest 50 versions are shown.</p>}
    </section>}
  </div>;
};
