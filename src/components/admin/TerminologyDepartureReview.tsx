import {useId, useLayoutEffect, useRef} from 'react';
import {WorkspaceDepartureReview} from '../ui/WorkspaceDepartureReview';

type Props={
  enabled:boolean;
  submitted:boolean;
  changes:string[];
  reload:boolean;
  isCurrent:()=>boolean;
  resolveReload:(discard:boolean)=>void;
  onLeave:()=>void;
};

export function TerminologyDepartureReview({enabled,submitted,changes,reload,isCurrent,resolveReload,onLeave}:Props) {
  const dialog=useRef<HTMLDialogElement>(null);
  const id=useId();
  const showReload=enabled && reload;
  useLayoutEffect(()=>{
    if (!showReload) return;
    const element=dialog.current!;
    element.showModal();
    return ()=>element.close();
  },[showReload]);
  useLayoutEffect(()=>{
    if (!enabled) return;
    const leaving=(event:BeforeUnloadEvent)=>{
      if (!isCurrent()) return;
      event.preventDefault();
      event.returnValue=true;
    };
    window.addEventListener('beforeunload',leaving);
    return ()=>window.removeEventListener('beforeunload',leaving);
  },[enabled,isCurrent]);
  const cancel=()=>{
    if (isCurrent()) dialog.current?.close();
    resolveReload(false);
  };
  const details=<>
    {submitted?<p className="rounded-lg bg-amber-50 p-3 text-amber-950">
      Your submission still needs verification. Leaving won’t cancel it. Check the effective date and audit history before saving again.
    </p>:<p>{reload?'Reloading the current terms':'Leaving this page'} will discard these unsaved fields.</p>}
    {changes.length>0 && <ul className="flex flex-wrap gap-2" aria-label="Changed fields">
      {changes.map(field=><li key={field} className="rounded-md border border-border-light bg-slate-50 px-2 py-1">{field}</li>)}
    </ul>}
  </>;
  return <>
    <WorkspaceDepartureReview enabled={enabled} isCurrent={isCurrent} onDiscard={onLeave} reviewOpen={showReload}
      title="Leave terminology?" stayLabel={submitted?'Stay on terminology':'Keep editing'}
      leaveLabel={submitted?'Leave terminology':'Discard edits and leave'}>{details}</WorkspaceDepartureReview>
    {showReload && <dialog ref={dialog} aria-labelledby={id+'-title'} aria-describedby={id+'-summary'}
      onCancel={event=>{event.preventDefault();cancel();}}
      className="m-auto w-[min(30rem,92vw)] max-h-[90dvh] overflow-auto rounded-2xl bg-white text-body shadow-xl backdrop:bg-slate-950/50">
      <div className="space-y-3 p-5">
        <h2 className="text-lg font-semibold" id={id+'-title'}>Reload current terminology?</h2>
        <div className="space-y-3 text-sm leading-relaxed" id={id+'-summary'}>{details}</div>
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-t border-border-light bg-bg-secondary p-4">
        <button type="button" className="btn-secondary min-h-11" onClick={cancel}>{submitted?'Keep submission':'Keep editing'}</button>
        <button type="button" className="min-h-11 rounded-lg bg-red-700 px-4 text-sm font-semibold text-white hover:bg-red-800"
          onClick={()=>resolveReload(true)}>Discard and reload</button>
      </div>
    </dialog>}
  </>;
}
