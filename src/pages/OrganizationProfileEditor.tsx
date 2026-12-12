import {ExchangeRatesPanel} from './ExchangeRatesPanel';
import {contrastAgainstWhite, isAccessibleAccent, minimumAccentContrast} from '../../shared/brand-colors.mjs';
import {useEffect, useId, useRef, useState, type FormEvent} from 'react';
import {Link} from 'react-router-dom';
import {PageHeader} from '../components/ui/PageHeader';
import {adminService} from '../services/api';
import {ApiClientError, resetBackendCheck} from '../services/apiClient';
import {captureOrganizationProfileContext, isOrganizationProfileContextCurrent, type OrganizationProfileContext} from '../services/organizationProfileScope';
import type {OrganizationProfile, OrganizationSetupReadiness} from '../types';

type EditorState = {
  generation: number;
  context: OrganizationProfileContext | null;
  status: 'loading' | 'ready' | 'saving' | 'blocked' | 'error';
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
  return saving ? 'Save could not be confirmed. Reload profile before trying again.' : 'Organization profile could not be loaded. Check your connection and try again.';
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
    if (!mounted.current || live.current.generation !== renderGeneration || live.current.status === 'saving') return;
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
      if (profile.organizationId !== context.scope.organizationId) throw new Error('Profile scope did not match');
      publish({...owner, status: 'ready', draft: profile});
    }).catch(error => {
      if (!discardStale(owner)) publish({...owner, status: 'error', message: safeError(error, false)});
    });
  };

  const reload = () => reloadForGeneration(state.generation);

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
    if (owner.generation !== state.generation || owner.status !== 'ready' || !owner.draft || !current(owner)) return;
    publish({...owner, draft: {...owner.draft, [field]: value}, message: undefined});
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const owner = live.current;
    // Lock synchronously, before the first await or React rerender. Retained
    // callbacks carry their render generation, not permission to use a new draft.
    if (owner.generation !== state.generation || owner.status !== 'ready' || !owner.draft || !current(owner)) return;
    if (!validAccents(owner.draft.branding)) return;
    publish({...owner, status: 'saving', message: undefined});
    try {
      const profile = await adminService.updateOrganizationProfile({...owner.draft,branding:owner.draft.branding ?? {}}, owner.context);
      if (discardStale(owner)) return;
      if (profile.organizationId !== owner.context!.scope.organizationId) throw new Error('Saved profile scope did not match');
      publish({...owner, status: 'ready', draft: profile, message: profile.effectiveFrom > new Date().toISOString().slice(0, 10)
        ? `Organization profile scheduled for ${profile.effectiveFrom}.` : 'Organization profile saved.'});
      refreshReadiness(owner);
    } catch (error) {
      if (discardStale(owner)) return;
      const knownRejection = error instanceof ApiClientError && [400, 409].includes(error.status);
      publish({...owner, status: knownRejection ? 'ready' : 'error', message: safeError(error, true)});
    }
  };

  const owned = state.context && current(state);
  const visibleDraft = owned && ['ready', 'saving'].includes(state.status) ? state.draft : undefined;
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
    <PageHeader title="Organization profile" subtitle="Maintain ordinary company metadata for the selected organization." breadcrumb={['System', 'Organization profile']} />
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <Link className="font-semibold underline focus-visible:outline focus-visible:outline-2" to="/admin">Governance Settings</Link>
      <button type="button" className={buttonClass} onClick={reload} disabled={Boolean(owned && state.status === 'saving')}>Reload profile</button>
    </div>
    <p className="mb-5 text-sm text-slate-600">Organization settings and branding apply across its legal entities from the effective date.</p>
    {(state.status === 'blocked' || (state.context && !owned)) && <p role="alert" className="mb-5 rounded-xl border border-amber-300 bg-amber-50 p-4">Scope or access changed. Draft cleared. Reload profile with settings-management access and a selected organization and legal entity. An already submitted save may still complete in its original scope.</p>}
    {owned && state.status === 'loading' && <p role="status">Loading organization profile…</p>}
    {owned && state.message && <p role={state.status === 'ready' && /^Organization profile (saved|scheduled)/.test(state.message) ? 'status' : 'alert'} className="mb-5 rounded-xl border border-slate-300 p-4">{state.message}</p>}
    {visibleDraft && <form onSubmit={save} aria-label="Organization profile editor" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <fieldset className="min-w-0" disabled={state.status === 'saving'}>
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
        <button className="btn-primary mt-5 min-h-11" disabled={!validAccents(brand)} type="submit">{state.status === 'saving' ? 'Saving profile…' : 'Save profile'}</button>
      </fieldset>
    </form>}
    {owned && state.context && <div key={state.generation}><ExchangeRatesPanel context={state.context} current={() => current(state)} /></div>}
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
