import {ExchangeRatesPanel, type RateDeparture} from './ExchangeRatesPanel';
import {contrastAgainstWhite, isAccessibleAccent, minimumAccentContrast} from '../../shared/brand-colors.mjs';
import {ProfileDepartureReview} from '../components/admin/ProfileDepartureReview';
import {useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent} from 'react';
import {Link} from 'react-router-dom';
import {profileDifferences} from '../services/organizationProfileReceipt';
import {PageHeader} from '../components/ui/PageHeader';
import {adminService} from '../services/api';
import {ApiClientError, resetBackendCheck} from '../services/apiClient';
import {captureOrganizationProfileContext, isOrganizationProfileContextCurrent, type OrganizationProfileContext} from '../services/organizationProfileScope';
import type {OrganizationProfile, OrganizationSetupReadiness} from '../types';

type EditorState = {
  generation: number;
  context: OrganizationProfileContext | null;
  status: 'loading' | 'ready' | 'saving' | 'blocked' | 'error' | 'review' | 'checking';
  differences?: string[];
  baseline?: OrganizationProfile;
  confirmReload?: boolean;
  draft?: OrganizationProfile;
  message?: string;
};
type ReadinessState = {status: 'loading' | 'ready' | 'error'; value?: OrganizationSetupReadiness};
const buttonClass = 'rounded-xl border border-slate-300 px-4 py-2 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50';
const inputClass = 'mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white p-3 text-heading focus-visible:outline focus-visible:outline-2 disabled:bg-slate-100';
const safeError = (error: unknown, saving: boolean) => {
  const status = error instanceof ApiClientError ? error.status : 0;
  if ([401, 403].includes(status)) return 'Organization profile access could not be confirmed. Reload after checking your access.';
  if (saving && status === 400) return 'Profile was not saved. Check the fields and effective date.';
  if (saving && status === 409) return 'Profile was not saved because its effective date conflicts with the latest server version. Reload before making another change.';
  return saving ? 'Save could not be confirmed. Check the submitted version before continuing.' : 'Organization profile could not be loaded. Check your connection and try again.';
};

type Branding = NonNullable<OrganizationProfile['branding']>;
const validAccents = (brand?: Branding) => [brand?.primaryAccent, brand?.secondaryAccent]
  .every(value => value === undefined || isAccessibleAccent(value));

function AccentField({label, value, onChange}: {label: string; value?: string; onChange: (value: string) => void}) {
  const id = useId();
  const contrast = contrastAgainstWhite(value);
  const invalid = value !== undefined && !isAccessibleAccent(value);
  // Truncate the displayed ratio so an invalid value never rounds up to a pass.
  const ratio = contrast === null ? '' : (Math.floor(contrast * 100) / 100).toFixed(2) + ':1';
  const hint = value === undefined ? 'Using the default color.'
    : contrast === null ? 'Enter # followed by six hex digits, such as #334455.'
    : invalid ? `${ratio} against white. Choose a darker color for ${minimumAccentContrast}:1 or higher.`
    : `${ratio} contrast against white.`;
  return <div className="min-w-0">
    <label htmlFor={id} className="text-sm font-semibold text-heading">{label}</label>
    <div className="relative">
      <input id={id} className={`${inputClass} pr-12 font-mono aria-invalid:border-red-700`} value={value ?? ''}
        aria-invalid={invalid} aria-describedby={id + '-contrast'} autoComplete="off" spellCheck={false}
        placeholder="#334455" onChange={event => onChange(event.target.value)} />
      {value && !invalid && <span aria-hidden="true" className="absolute right-3 top-1/2 size-6 -translate-y-1/2 rounded-md"
        style={{backgroundColor:value}} />}
    </div>
    <p id={id + '-contrast'} aria-live="polite" className={`mt-1.5 text-sm tabular-nums ${invalid ? 'text-red-800' : 'text-slate-600'}`}>{hint}</p>
  </div>;
}

export const OrganizationProfileEditor = () => {
  const generation = useRef(0);
  const mounted = useRef(false);
  const readinessRequest = useRef(0);
  const initial: EditorState = {generation: 0, context: null, status: 'loading'};
  const [state, setState] = useState<EditorState>(initial);
  const live = useRef<EditorState>(initial);
  const [rateReview,setRateReview]=useState<RateDeparture>();
  const latestReview=useRef<RateDeparture | undefined>(undefined);
  useLayoutEffect(()=>{latestReview.current=rateReview;},[rateReview]);
  const rate=rateReview?.generation===state.generation ? rateReview : undefined;
  const [readiness, setReadiness] = useState<ReadinessState>({status: 'loading'});
  const publish = (next: EditorState) => { live.current = next; setState(next); };
  const current = (owner: EditorState) => mounted.current && owner.generation === generation.current
    && Boolean(owner.context && isOrganizationProfileContextCurrent(owner.context));

  const discardStale = (owner: EditorState) => {
    if (current(owner)) return false;
    if (mounted.current && owner.generation === generation.current) {
      ++generation.current;
      ++readinessRequest.current;
      publish({generation: generation.current, context: null, status: 'blocked'});
      setReadiness({status: 'loading'});
    }
    return true;
  };

  const refreshReadiness = (owner: EditorState) => {
    const request = ++readinessRequest.current;
    setReadiness({status: 'loading'});
    void adminService.getOrganizationSetupReadinessForProfile(owner.context).then(value => {
      if (discardStale(owner) || request !== readinessRequest.current) return;
      if (value.organizationId !== owner.context!.scope.organizationId
        || value.legalEntityId !== owner.context!.scope.legalEntityId
        || value.authority !== 'persisted-server-state') throw new Error('Readiness scope did not match');
      setReadiness({status: 'ready', value});
    }).catch(() => {
      if (!discardStale(owner) && request === readinessRequest.current) setReadiness({status: 'error'});
    });
  };

  const reloadForGeneration = (renderGeneration: number) => {
    if (!mounted.current || live.current.generation !== renderGeneration || ['saving','checking'].includes(live.current.status)) return;
    const request = ++generation.current;
    const context = captureOrganizationProfileContext(() => mounted.current && request === generation.current);
    const owner: EditorState = {generation: request, context, status: context ? 'loading' : 'blocked'};
    publish(owner);
    ++readinessRequest.current;
    setReadiness({status: 'loading'});
    if (!context) return;
    resetBackendCheck();
    refreshReadiness(owner);
    void adminService.getOrganizationProfile(context).then(profile => {
      if (discardStale(owner)) return;
      if (profile.organizationId !== context.scope.organizationId || profile.defaultWeekStart>6) throw new Error('Invalid profile');
      publish({...owner, status: 'ready', draft: profile, baseline: profile});
    }).catch(error => {
      if (!discardStale(owner)) publish({...owner, status: 'error', message: safeError(error, false)});
    });
  };

  const reload = () => {
    if (live.current !== state || rateReview!==latestReview.current || rate?.saving || state.confirmReload || state.status==='saving' || state.status==='checking') return;
    if (state.context && discardStale(state)) return;
    if (protect) publish({...state,confirmReload:true});
    else reloadForGeneration(state.generation);
  };
  const resolveReload = (discard:boolean) => {
    if (live.current !== state || rateReview!==latestReview.current || rate?.saving || !state.confirmReload || discardStale(state)) return;
    if (discard) reloadForGeneration(state.generation);
    else publish({...state,confirmReload:false});
  };

  useEffect(() => {
    mounted.current = true;
    const changed = () => {
      ++generation.current;
      ++readinessRequest.current;
      // An in-flight mutation is not cancelled. Its server result belongs only
      // to the original context and cannot restore a draft or success here.
      publish({generation: generation.current, context: null, status: 'blocked'});
      setReadiness({status: 'loading'});
    };
    const checkAccess = () => {
      const owner = live.current;
      if (owner.context && !isOrganizationProfileContextCurrent(owner.context)) changed();
    };
    window.addEventListener('workos:organization-scope-switch-requested', changed);
    window.addEventListener('workos:organization-scope-changed', changed);
    window.addEventListener('storage', checkAccess);
    window.addEventListener('focus', checkAccess);
    // StrictMode replays mount effects with the original render closure.
    // Start from the live generation internally; UI callbacks remain leased.
    reloadForGeneration(live.current.generation);
    return () => {
      mounted.current = false;
      ++generation.current;
      ++readinessRequest.current;
      window.removeEventListener('workos:organization-scope-switch-requested', changed);
      window.removeEventListener('workos:organization-scope-changed', changed);
      window.removeEventListener('storage', checkAccess);
      window.removeEventListener('focus', checkAccess);
    };
  }, []);

  const edit = (field: keyof OrganizationProfile, value: string | number | NonNullable<OrganizationProfile['branding']>) => {
    const owner = live.current;
    if (owner !== state || owner.confirmReload || owner.status !== 'ready' || !owner.draft || !current(owner)) return;
    publish({...owner, draft: {...owner.draft, [field]: value}, message: undefined});
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const owner = live.current;
    // Lock synchronously, before the first await or React rerender. Retained
    // callbacks carry their render generation, not permission to use a new draft.
    if (owner !== state || owner.confirmReload || owner.status !== 'ready' || !owner.draft || !current(owner)) return;
    if (!validAccents(owner.draft.branding)) return;
    publish({...owner, status: 'saving', message: undefined});
    try {
      const profile = await adminService.updateOrganizationProfile({...owner.draft,branding:owner.draft.branding ?? {}}, owner.context);
      if (discardStale(owner)) return;
      if (profile.organizationId !== owner.context!.scope.organizationId) throw new ApiClientError('Unexpected scope.',{status:403});
      if (profileDifferences(owner.draft,profile).length) {
        publish({...owner,status:'review',message:'The response differed from your submission. Check the saved version.'});
        return;
      }
      publish({...owner, status: 'ready', draft: profile, baseline: profile, message: profile.effectiveFrom > new Date().toISOString().slice(0, 10)
        ? `Organization profile scheduled for ${profile.effectiveFrom}.` : 'Organization profile saved.'});
      refreshReadiness(owner);
    } catch (error) {
      if (discardStale(owner)) return;
      const status=error instanceof ApiClientError?error.status:0;
      if ([401,403].includes(status)) {
        publish({generation:owner.generation,context:owner.context,status:'error',message:safeError(error,true)});
      } else publish({...owner,status:[400,409].includes(status)?'ready':'review',message:safeError(error,true)});
    }
  };

  const checkSubmitted = async () => {
    const owner=live.current;
    if (owner!==state || owner.confirmReload || owner.status!=='review' || !owner.draft || !current(owner)) return;
    const checking={...owner,status:'checking' as const,message:undefined,differences:undefined};
    publish(checking);
    resetBackendCheck();
    try {
      const profile=await adminService.getOrganizationProfile(owner.context,owner.draft.effectiveFrom);
      if (discardStale(owner) || live.current!==checking) return;
      if (profile.organizationId!==owner.context!.scope.organizationId) throw new ApiClientError('Unexpected scope.',{status:403});
      const differences=profileDifferences(owner.draft,profile);
      if (differences.length) {
        publish({...owner,differences,message:'The stored version differs. Review these fields and the audit history.'});
        return;
      }
      publish({...owner,status:'ready',draft:profile,baseline:profile,differences:undefined,
        message:'The version effective '+profile.effectiveFrom+' matches your submission. Verify the author in the audit history.'});
      refreshReadiness(owner);
    } catch (error) {
      if (discardStale(owner) || live.current!==checking) return;
      if (error instanceof ApiClientError && [401,403].includes(error.status)) {
        publish({generation:owner.generation,context:owner.context,status:'error',message:safeError(error,false)});
      } else publish({...owner,differences:undefined,message:'Could not verify this version. Check again without saving.'});
    }
  };

  const owned = state.context && current(state);
  const reviewing=state.status==='review' || state.status==='checking';
  const changes=owned && state.draft && state.baseline ? profileDifferences(state.draft,state.baseline,'draft') : [];
  const allChanges=changes.concat(rate?.changes??[]);
  const protect=!!owned && (allChanges.length>0 || reviewing || state.status==='saving' || !!rate?.saving || !!rate?.unverified);
  // A denied conversion can remove the final draft while the reload dialog is open.
  // Retire that confirmation with the draft so the remaining profile stays editable.
  useLayoutEffect(()=>{
    if (owned && !protect && state.confirmReload && live.current===state) publish({...state,confirmReload:false});
  },[owned,protect,state]);
  useLayoutEffect(()=>{
    if (!protect) return;
    const leaving=(event:BeforeUnloadEvent)=>{
      if (!current(live.current)) return;
      event.preventDefault();
      event.returnValue=true;
    };
    window.addEventListener('beforeunload',leaving);
    return ()=>window.removeEventListener('beforeunload',leaving);
  },[protect]);

  const reviewPanel=useRef<HTMLElement>(null);
  useEffect(()=>{
    if (owned && state.status==='review') reviewPanel.current?.focus();
  },[owned,state.status]);
  const visibleDraft = owned && (reviewing || state.status==='ready' || state.status==='saving') ? state.draft : undefined;
  const brand = visibleDraft?.branding;
  const updateBrand = (key: keyof Branding, value: string) => {
    const next = {...brand};
    if (value) next[key] = value;
    else delete next[key];
    edit('branding', next);
  };
  const field = (name: keyof OrganizationProfile, label: string, options: {maxLength?: number; pattern?: string; type?: string} = {}) => <label className="block min-w-0 text-sm font-semibold text-heading" key={name}>
    {label}<input className={inputClass} name={name} value={String(visibleDraft?.[name] ?? '')} required {...options}
      onChange={event => edit(name, event.target.value)} />
  </label>;

  return <div className="mx-auto max-w-4xl pb-12">
    <ProfileDepartureReview active={protect} saving={state.status==='saving'} unverified={reviewing}
      rateSaving={!!rate?.saving} rateUnverified={!!rate?.unverified} changes={allChanges} reload={!!state.confirmReload} resolveReload={resolveReload}
      isCurrent={()=>live.current===state && current(state)}
      onLeave={()=>{
        ++readinessRequest.current;
        publish({generation:++generation.current,context:null,status:'blocked'});
      }}/>
    <PageHeader title="Organization profile" subtitle="Maintain ordinary company metadata for the selected organization." breadcrumb={['System', 'Organization profile']} />
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <Link className="font-semibold underline focus-visible:outline focus-visible:outline-2" to="/admin">Governance Settings</Link>
      {allChanges.length>0 && state.status==='ready' && !rate?.saving && !rate?.unverified && <span role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-950">
        {allChanges.length} unsaved {allChanges.length===1?'change':'changes'}
      </span>}
      {(!owned || !reviewing) && <button type="button" className={buttonClass} onClick={reload} disabled={Boolean(owned && (state.status === 'saving' || rate?.saving))}>Reload profile</button>}
    </div>
    <p className="mb-5 text-sm text-slate-600">Organization settings and branding apply across its legal entities from the effective date.</p>
    {(state.status === 'blocked' || (state.context && !owned)) && <p role="alert" className="mb-5 rounded-xl border border-amber-300 bg-amber-50 p-4">Scope or access changed. Draft cleared. Reload profile with settings-management access and a selected organization and legal entity. An already submitted save may still complete in its original scope.</p>}
    {owned && state.status === 'loading' && <p role="status">Loading organization profile…</p>}
    {owned && reviewing && visibleDraft && <section ref={reviewPanel} tabIndex={-1} aria-label="Check profile submission" aria-busy={state.status==='checking'}
      className="mb-5 scroll-mt-6 space-y-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950 sm:p-5">
      <h2 className="font-semibold">Check the version for {visibleDraft.effectiveFrom}</h2>
      {state.message && <p role="alert">{state.message}</p>}
      {state.status==='checking' && <p role="status">Checking the saved profile…</p>}
      {state.differences && <ul className="flex flex-wrap gap-2">{state.differences.map(label=>
        <li key={label} className="rounded-md border border-amber-200 bg-white px-2 py-1 text-sm font-medium">{label}</li>)}</ul>}
      <p className="text-sm">Your submitted details are shown below. Checking reads the version in effect on that date without saving again.</p>
      <div className="flex flex-wrap gap-3">
        <button type="button" className="btn-primary min-h-11" disabled={state.status==='checking'} onClick={checkSubmitted}>Check submitted version</button>
        <button type="button" className={buttonClass+' min-h-11 bg-white'} disabled={state.status==='checking'} onClick={reload}>Discard and load current profile</button>
      </div>
    </section>}
    {owned && !reviewing && state.message && <p role={state.status === 'ready' && /^(Organization profile (saved|scheduled)|The version effective)/.test(state.message) ? 'status' : 'alert'} className="mb-5 rounded-xl border border-slate-300 p-4">{state.message}</p>}
    {visibleDraft && <form onSubmit={save} aria-label="Organization profile editor" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <fieldset className="min-w-0" disabled={state.status !== 'ready'}>
        <legend className="mb-4 text-lg font-bold">Profile details</legend>
        <div className="grid min-w-0 gap-5 sm:grid-cols-2">
          <label className="block min-w-0 text-sm font-semibold">Organization ID<input className={inputClass} value={visibleDraft.organizationId} readOnly /></label>
          <label className="block min-w-0 text-sm font-semibold">Organization code<input className={inputClass} value={visibleDraft.code} readOnly /></label>
          {field('name', 'Organization name', {maxLength: 150})}
          {field('legalName', 'Legal name', {maxLength: 200})}
          {field('productDisplayName', 'Product display name', {maxLength: 150})}
          {field('supportContact', 'Support contact', {maxLength: 254})}
          {field('defaultLocale', 'Default locale', {maxLength: 35})}
          {field('defaultTimeZone', 'Default timezone', {maxLength: 80})}
          {field('baseCurrency', 'Base currency', {maxLength: 3, pattern: '[A-Z]{3}'})}
          {field('fiscalYearStart', 'Fiscal year start', {pattern: '[0-9]{2}-[0-9]{2}'})}
          <div className="min-w-0 text-sm font-semibold"><label htmlFor="profile-week-start">Week start day</label><select id="profile-week-start" name="defaultWeekStart" className={inputClass} value={visibleDraft.defaultWeekStart} onChange={event => edit('defaultWeekStart', Number(event.target.value))}>
            {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((day, index) => <option key={day} value={index}>{day}</option>)}
          </select></div>
          {field('effectiveFrom', 'Effective from', {type: 'date'})}
        </div>
        <fieldset id="branding" className="mt-6 grid min-w-0 gap-4 border-t border-border-light pt-4 md:grid-cols-6">
          <legend className="pr-3 text-lg font-bold text-heading">Branding</legend>
          <p className="text-sm text-slate-600 md:col-span-6">Use image paths hosted by your deployment. Accent colors must have at least 4.5:1 contrast against white.</p>
          {([['logoUrl','Logo path'],['compactMarkUrl','Compact mark path'],['faviconUrl','Favicon path'],
            ['emailBrand','Email branding label'],['reportBrand','Report branding label']] as const).map(([key,label]) =>
            <label key={key} className={`min-w-0 text-sm font-semibold text-heading ${key.endsWith('Url') ? 'md:col-span-2' : 'md:col-span-3'}`}>{label}
              <input className={inputClass} value={visibleDraft.branding?.[key] ?? ''}
                placeholder={key.endsWith('Url') ? '/brand/asset.svg' : undefined}
                onChange={event => updateBrand(key, event.target.value)} />
            </label>)}
          <div className="grid min-w-0 gap-4 md:col-span-6 md:grid-cols-2">
            <AccentField label="Primary accent" value={brand?.primaryAccent} onChange={value => updateBrand('primaryAccent', value)} />
            <AccentField label="Secondary accent" value={brand?.secondaryAccent} onChange={value => updateBrand('secondaryAccent', value)} />
          </div>
          <div className="min-w-0 rounded-lg border border-l-4 p-4 [overflow-wrap:anywhere] md:col-span-6" role="group" aria-label="Brand preview"
            style={{borderColor:isAccessibleAccent(brand?.primaryAccent) ? brand?.primaryAccent : 'var(--color-default-primary)',
              color:isAccessibleAccent(brand?.secondaryAccent) ? brand?.secondaryAccent : 'var(--color-default-heading)'}}>
            <p className="mb-2 text-sm text-slate-600">{validAccents(brand) ? 'Brand preview' : 'Preview uses defaults for invalid colors.'}</p>
            {visibleDraft.branding?.logoUrl && /^\/(?!\/)[a-zA-Z0-9_./-]+\.(?:svg|png|jpe?g|webp|gif|ico)$/i.test(visibleDraft.branding.logoUrl) &&
              !visibleDraft.branding.logoUrl.split('/').some(part => part === '.' || part === '..') &&
              <img src={visibleDraft.branding.logoUrl} alt="" className="mb-2 h-8 max-w-full object-contain object-left" />}
            <strong>{visibleDraft.productDisplayName}</strong> · {visibleDraft.name}
          </div>
        </fieldset>
        <p className="mt-5 text-sm text-slate-600">Use an effective date on or after the latest saved version. Saving on the same date updates that version. Reload returns the profile in effect today.</p>
        {!reviewing && <button className="btn-primary mt-5 min-h-11" disabled={!validAccents(brand)} type="submit">{state.status === 'saving' ? 'Saving profile…' : 'Save profile'}</button>}
      </fieldset>
    </form>}
    {owned && state.context && <div key={state.generation}><ExchangeRatesPanel context={state.context} generation={state.generation}
      onReview={setRateReview} current={() => current(state)} /></div>}
    {owned && <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6" aria-labelledby="profile-readiness-title">
      <h2 id="profile-readiness-title" className="text-lg font-bold">Organization setup readiness</h2>
      <p className="mt-1 text-sm text-slate-600">Separate server-derived checks for the selected organization and legal entity. Saving a profile does not mark other sections complete.</p>
      {readiness.status === 'loading' && <p role="status" className="mt-3">Loading setup readiness…</p>}
      {readiness.status === 'error' && <p role="status" className="mt-3">Setup readiness could not be loaded. Profile editing is independent.</p>}
      {readiness.status === 'ready' && readiness.value && <dl className="mt-4 grid gap-3 sm:grid-cols-2">
        {Object.entries(readiness.value.checks).map(([key, complete]) => <div className="rounded-lg border border-slate-200 p-3" key={key}>
          <dt className="capitalize">{key.replaceAll('_', ' ')}</dt><dd className="font-semibold">{complete ? 'Configured' : 'Required'}</dd>
        </div>)}
      </dl>}
    </section>}
  </div>;
};
