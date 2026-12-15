import {useEffect, useRef, useState, type FormEvent} from 'react';
import {RefreshCw} from 'lucide-react';
import {TerminologyWorkspace} from '../components/admin/TerminologyWorkspace';
import {TerminologyDepartureReview} from '../components/admin/TerminologyDepartureReview';
import {PageHeader} from '../components/ui/PageHeader';
import {adminService} from '../services/api';
import {ApiClientError, resetBackendCheck} from '../services/apiClient';
import {captureOrganizationProfileContext, isOrganizationProfileContextCurrent, type OrganizationProfileContext} from '../services/organizationProfileScope';
import {terminologyChanges, takeTerminologyFeedback, type TerminologyConfiguration} from '../services/terminologyConfiguration';
import type {TerminologyKey, TerminologyValue} from '../config/productConfig';

type EditorState = {
  generation: number;
  context: OrganizationProfileContext | null;
  status: 'loading' | 'ready' | 'saving' | 'blocked' | 'error' | 'review' | 'checking';
  differences?: string[];
  draft?: TerminologyConfiguration;
  baseline?: TerminologyConfiguration;
  confirmReload?: boolean;
  message?: string;
};
const buttonClass = 'rounded-xl border border-slate-300 px-4 py-2 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50';
const safeError = (error: unknown, saving: boolean) => {
  const status = error instanceof ApiClientError ? error.status : 0;
  if ([401, 403].includes(status)) return 'Terminology access could not be confirmed. Reload after checking your access.';
  if (saving && status === 400) return 'Terminology was not saved. Check the fields and effective date.';
  if (saving && status === 409) return 'Terminology was not saved because its effective date conflicts with the latest server version. Reload before making another change.';
  return saving ? 'Save could not be confirmed. Check the submitted date before continuing.' : 'Terminology could not be loaded. Check your connection and try again.';
};

export const TerminologyConfigurationEditor = () => {
  const generation = useRef(0);
  const mounted = useRef(false);
  const initial: EditorState = {generation: 0, context: null, status: 'loading'};
  const [state, setState] = useState<EditorState>(initial);
  const live = useRef<EditorState>(initial);
  const publish = (next: EditorState) => { live.current = next; setState(next); };
  const current = (owner: EditorState) => mounted.current && owner.generation === generation.current
    && Boolean(owner.context && isOrganizationProfileContextCurrent(owner.context));

  const discardStale = (owner: EditorState) => {
    if (current(owner)) return false;
    if (mounted.current && owner.generation === generation.current) {
      ++generation.current;
      publish({generation: generation.current, context: null, status: 'blocked'});
    }
    return true;
  };

  const reloadForGeneration = (renderGeneration: number, preserveFeedback = false) => {
    if (!mounted.current || live.current.generation !== renderGeneration || ['saving','checking'].includes(live.current.status)) return;
    const request = ++generation.current;
    const context = captureOrganizationProfileContext(() => mounted.current && request === generation.current);
    const message = preserveFeedback ? takeTerminologyFeedback(context, false) : undefined;
    if (!preserveFeedback) takeTerminologyFeedback(context);
    const owner: EditorState = {generation: request, context, status: context ? 'loading' : 'blocked', message};
    publish(owner);
    if (!context) return;
    resetBackendCheck();
    void adminService.getTerminologyConfiguration(context).then(profile => {
      if (discardStale(owner)) return;
      takeTerminologyFeedback(context);
      publish({...owner, status: 'ready', draft: profile,baseline:profile});
    }).catch(error => {
      if (!discardStale(owner)) publish({...owner, status: 'error', message: safeError(error, false)});
    });
  };

  const reload = () => {
    if (live.current!==state || state.confirmReload || ['saving','checking'].includes(state.status)) return;
    if (state.context && discardStale(state)) return;
    if (protect) publish({...state,confirmReload:true});
    else reloadForGeneration(state.generation);
  };
  const resolveReload=(discard:boolean)=>{
    if (live.current!==state || !state.confirmReload || discardStale(state)) return;
    if (discard) reloadForGeneration(state.generation);
    else publish({...state,confirmReload:false});
  };

  useEffect(() => {
    mounted.current = true;
    const changed = () => {
      ++generation.current;
      // An in-flight mutation is not cancelled. Its server result belongs only
      // to the original context and cannot restore a draft or success here.
      publish({generation: generation.current, context: null, status: 'blocked'});
    };
    const checkAccess = () => {
      const owner = live.current;
      if (owner.context && !isOrganizationProfileContextCurrent(owner.context)) changed();
    };
    window.addEventListener('workos:organization-scope-switch-requested', changed);
    window.addEventListener('workos:organization-scope-changed', checkAccess);
    window.addEventListener('storage', checkAccess);
    window.addEventListener('focus', checkAccess);
    // StrictMode replays mount effects with the original render closure.
    // Start from the live generation internally; UI callbacks remain leased.
    reloadForGeneration(live.current.generation, true);
    return () => {
      mounted.current = false;
      ++generation.current;
      window.removeEventListener('workos:organization-scope-switch-requested', changed);
      window.removeEventListener('workos:organization-scope-changed', checkAccess);
      window.removeEventListener('storage', checkAccess);
      window.removeEventListener('focus', checkAccess);
    };
  }, []);

  const edit = (key: TerminologyKey | 'effectiveFrom', field: keyof TerminologyValue | null, value: string) => {
    const owner = live.current;
    if (owner!==state || owner.confirmReload || owner.status !== 'ready' || !owner.draft || !current(owner)) return;
    const draft = key === 'effectiveFrom' ? {...owner.draft, effectiveFrom: value}
      : {...owner.draft, terms: {...owner.draft.terms, [key]: {...owner.draft.terms[key], [field!]: value}}};
    publish({...owner, draft, message: undefined});
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const owner = live.current;
    // Lock synchronously, before the first await or React rerender. Retained
    // callbacks carry their render generation, not permission to use a new draft.
    if (owner!==state || owner.confirmReload || owner.status !== 'ready' || !owner.draft || !current(owner)) return;
    publish({...owner, status: 'saving', message: undefined});
    try {
      const profile = await adminService.saveTerminologyConfiguration({...owner.draft}, owner.context);
      if (discardStale(owner)) return;
      publish({...owner, status: 'ready', draft: profile, baseline:profile, message: takeTerminologyFeedback(owner.context, false)});
    } catch (error) {
      if (discardStale(owner)) return;
      const knownRejection = error instanceof ApiClientError && [400, 409].includes(error.status);
      if (error instanceof ApiClientError && [401,403].includes(error.status)) {
        publish({generation:owner.generation,context:owner.context,status:'error',message:safeError(error,true)});
        return;
      }
      publish({...owner, status: knownRejection ? 'ready' : 'review', message: safeError(error, true)});
    }
  };

  const checkSubmitted=async()=>{
    const owner=live.current;
    if (owner!==state || owner.confirmReload || owner.status!=='review' || !owner.draft || !current(owner)) return;
    const checking={...owner,status:'checking' as const,message:undefined,differences:undefined};
    publish(checking);
    try {
      const {saved,differences}=await adminService.checkTerminologyPublication(owner.draft,owner.context);
      if (discardStale(owner) || live.current!==checking) return;
      if (differences.length) {
        publish({...owner,differences,message:'The version on file differs from your submission.'});
      } else {
        publish({...owner,status:'ready',draft:saved,baseline:saved,differences:undefined,message:takeTerminologyFeedback(owner.context,false)});
      }
    } catch (error) {
      if (discardStale(owner) || live.current!==checking) return;
      if (error instanceof ApiClientError && [401,403].includes(error.status)) {
        publish({generation:owner.generation,context:owner.context,status:'error',message:safeError(error,false)});
      } else publish({...owner,differences:undefined,message:'Could not verify the saved version. Check again without saving.'});
    }
  };

  const reviewing=state.status==='review' || state.status==='checking';
  const review=useRef<HTMLElement>(null);
  useEffect(()=>{if (state.status==='review') review.current?.focus();},[state.status]);
  const owned = state.context && current(state);
  const visibleDraft = owned && (reviewing || state.status==='ready' || state.status==='saving') ? state.draft : undefined;
  const changes=visibleDraft && state.baseline?terminologyChanges(visibleDraft,state.baseline,'draft'):[];
  const submitted=reviewing || state.status==='saving';
  const protect=!!owned && (submitted || changes.length>0);
  return <div className="mx-auto min-w-0 max-w-7xl pb-12">
    <TerminologyDepartureReview enabled={protect} submitted={submitted} changes={changes.map(field=>field.label)}
      reload={!!state.confirmReload} resolveReload={resolveReload} isCurrent={()=>live.current===state && current(state)}
      onLeave={()=>publish({generation:++generation.current,context:null,status:'blocked'})}/>
    <PageHeader title="Terminology configuration"
      subtitle="Set the labels people see in navigation, forms and reports. Keys, permissions, routes and export filenames stay the same."
      breadcrumb={[{label:'Governance Settings',to:'/admin'}, 'Terminology']}
      actions={(!owned || !reviewing) && <button type="button" className="btn-secondary inline-flex min-h-11 items-center gap-2 disabled:opacity-50"
        onClick={reload} disabled={Boolean(owned && state.status==='saving')}><RefreshCw className="size-4" aria-hidden="true"/>Reload terminology</button>}/>
    {(state.status === 'blocked' || (state.context && !owned)) && <p role="alert" className="mb-5 rounded-xl border border-amber-300 bg-amber-50 p-4">Scope or access changed. Draft cleared. Reload terminology with settings-management access and a selected organization and legal entity. An already submitted save may still complete in its original scope.</p>}
    {owned && state.status === 'loading' && <p role="status">Loading terminology…</p>}
    {owned && state.message && <p role={state.status === 'ready' && /^(Terminology (saved|scheduled)|The terminology version effective)/.test(state.message) ? 'status' : 'alert'} className="mb-5 rounded-xl border border-slate-300 p-4">{state.message}</p>}
    {visibleDraft && reviewing && <section ref={review} tabIndex={-1} aria-labelledby="publication-title"
      className="mb-5 min-w-0 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950 focus-visible:outline focus-visible:outline-offset-2 sm:p-6">
      <h2 id="publication-title" className="text-lg font-semibold">Check terminology for {visibleDraft.effectiveFrom}</h2>
      <p className="mt-1 text-sm leading-relaxed">The fields below show your submission. Check the version on file without saving again.
        If the values differ, review the audit history before discarding your copy.</p>
      {state.differences && <ul aria-label="Fields that differ" className="mt-3 flex flex-wrap gap-2">
        {state.differences.map(field=><li key={field} className="rounded-md border border-amber-200 bg-white px-2 py-1 text-sm">{field}</li>)}
      </ul>}
      {state.status==='checking' && <p className="mt-3 text-sm" role="status">Checking the submitted date…</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="btn-primary min-h-11" onClick={checkSubmitted} disabled={state.status==='checking'}>Check saved terminology</button>
        <button type="button" className={buttonClass+' min-h-11 bg-white'} onClick={reload} disabled={state.status==='checking'}>Discard and reload current terms</button>
      </div>
    </section>}
    {visibleDraft && state.baseline && <TerminologyWorkspace draft={visibleDraft} baseline={state.baseline} changes={changes}
      saving={state.status==='saving'} reviewing={reviewing} edit={edit} save={save}/>}
  </div>;
};
