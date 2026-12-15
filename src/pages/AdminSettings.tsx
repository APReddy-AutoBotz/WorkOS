import { AdministrationCatalogs } from '../components/admin/AdministrationCatalogs';
import {FinancialPeriodControl, type PeriodDeparture} from '../components/admin/FinancialPeriodControl';
import { useState, useEffect, useRef, Fragment, startTransition, type MouseEvent } from 'react';
import {Link} from 'react-router-dom';
import {RuleDepartureReview} from '../components/admin/RuleDepartureReview';
import {hasPermission} from '../services/permissions';
import { PageHeader } from '../components/ui/PageHeader';
import { SetupReadiness } from '../components/admin/SetupReadiness';
import {
  BarChart3, BookOpen, CalendarDays, ClipboardList,
  Clock, Database, Layers, Palette, Save, Settings, ShieldCheck,
} from 'lucide-react';
import { ApiClientError, isDemoFallbackAllowed } from '../services/apiClient';
import { capturePermissionContext } from '../services/permissionContext';
import { businessRules, sameRules } from '../../shared/deployment-business-rules.mjs';
import { BusinessRuleComparison, type RuleReview } from '../components/admin/BusinessRuleComparison';
import { cn } from '../lib/utils';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { NoticeBanner } from '../components/ui/NoticeBanner';
import { PermissionSettings } from '../components/admin/PermissionSettings';
import { adminService } from '../services/api';
import { authService } from '../services/authService';
import { canManagePermissions } from '../services/accessControl';
import type { SystemSettings } from '../types';

type NoticeState = { type: 'success' | 'warning' | 'danger' | 'info'; message: string };
type ConfirmState = {
  title: string;
  description: string;
  confirmLabel: string;
  variant?: 'danger' | 'primary';
  onConfirm: () => void | Promise<void>;
};

export const AdminSettings = () => {
  // A quick Back can supersede a route change before React unmounts the old
  // workspace. A confirmed departure always retires its draft and request owner.
  const [revision, setRevision] = useState(0);
  const discard = () => startTransition(() => setRevision(value => value + 1));
  return <Fragment key={revision}><AdministrationWorkspace onDiscard={discard} /></Fragment>;
};

const AdministrationWorkspace = ({onDiscard}: {onDiscard: () => void}) => {
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const mounted = useRef(false);
  const saving = useRef(false);
  const [owner] = useState(() => capturePermissionContext(() => mounted.current));
  const paused = useRef(false);
  const [rulesPaused, setRulesPaused] = useState(false);
  const [context] = useState(() => ({...owner, isCurrent: () => !paused.current && owner.isCurrent()}));
  const [expired, setExpired] = useState(false);
  const [baseline, setBaseline] = useState<SystemSettings | null>(null);
  const [review, setReview] = useState<RuleReview | null>(null);
  const [periodDeparture, setPeriodDeparture] = useState<PeriodDeparture>(null);
  const [refreshing, setRefreshing] = useState(false);
  const latestSettings = useRef<SystemSettings | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'success'>('idle');
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmState | null>(null);
  const currentUser = authService.getCurrentUser();
  const canOpenPermissionSettings = canManagePermissions(currentUser);

  const invalidate = () => {
    mounted.current = false;
    setExpired(true);
  };
  const isWorkspaceCurrent = () => {
    if (owner.isCurrent()) return true;
    if (mounted.current) invalidate();
    return false;
  };

  const isCurrent = () => isWorkspaceCurrent() && !paused.current;

  useEffect(() => {
    mounted.current = true;
    const check = () => { isCurrent(); };
    // A switch can be abandoned before the active scope changes. Retire the
    // old draft but let other panels reset and re-inspect independently.
    const pauseRules = () => {
      if (!latestSettings.current || !owner.isCurrent()) return invalidate();
      paused.current = true;
      setRulesPaused(true);
      setNotice(null);
    };
    window.addEventListener('workos:organization-scope-switch-requested', pauseRules);
    window.addEventListener('workos:organization-scope-changed', invalidate);
    window.addEventListener('storage', check);
    window.addEventListener('focus', check);
    return () => {
      mounted.current = false;
      window.removeEventListener('workos:organization-scope-switch-requested', pauseRules);
      window.removeEventListener('workos:organization-scope-changed', invalidate);
      window.removeEventListener('storage', check);
      window.removeEventListener('focus', check);
    };
  }, []);

  useEffect(() => {
    latestSettings.current = settings;
    setSaveStatus(current => current === 'success' ? 'idle' : current);
  }, [settings]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setLoadError('');
      try {
        const setts = await adminService.getSettings(context);
        if (!active || !isCurrent()) return;
        setBaseline(setts);
        setSettings(setts);
      } catch {
        if (active && isCurrent()) setLoadError('Governance settings could not be loaded. Retry to continue.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [loadAttempt]);

  const refreshRules = async ({submitted, conflict}: RuleReview) => {
    if (refreshing || !isCurrent()) return;
    setRefreshing(true);
    setNotice(null);
    try {
      const current = await adminService.getSettings(context);
      if (!isCurrent()) return;
      if (sameRules(current, baseline)) {
        setReview(null);
        setNotice({type: 'warning', message: 'The saved rules are unchanged. Review your edits before trying again.'});
      } else {
        setReview({current, submitted, conflict});
      }
    } catch {
      if (isCurrent()) setReview({submitted, conflict});
    } finally {
      if (isCurrent()) setRefreshing(false);
    }
  };

  const editRules = (next: SystemSettings) => {
    if (!isCurrent() || review || refreshing) return;
    latestSettings.current = next;
    setSettings(next);
    if (saveStatus === 'success') setNotice(null);
  };

  const handleSave = async () => {
    if (!settings || !baseline || saving.current || review || refreshing || !canConfigure || !isCurrent()) return;
    const submitted = settings;
    if (!businessRules.safeParse(submitted).success) {
      setNotice({type: 'danger', message: 'Check utilization thresholds (0–300%), bench threshold (0–100%) and weekly hours (1–168).'});
      return;
    }
    saving.current = true;
    setSaveStatus('saving');
    setNotice(null);
    try {
      const saved = await adminService.saveSettings(submitted, baseline, context);
      if (!isCurrent()) return;
      setBaseline(saved);
      const unchanged = latestSettings.current === submitted;
      setSaveStatus(unchanged ? 'success' : 'idle');
      setNotice({type: 'success', message: unchanged ? 'Settings were saved.' : 'Submitted settings were saved. Your newer edits have not been saved.'});
    } catch (error) {
      if (!isCurrent()) return;
      setSaveStatus('idle');
      if (error instanceof ApiClientError && [400, 403, 422].includes(error.status)) {
        setNotice({type: 'danger', message: 'Settings were refused. Your edits are retained. Check your access and values.'});
      } else {
        await refreshRules({submitted, conflict: error instanceof ApiClientError && error.status === 409});
      }
    } finally {
      saving.current = false;
    }
  };

  const handleResetDemoData = () => {
    setConfirmAction({
      title: 'Reset Demo Dataset',
      description: 'Reset all local demo employees, projects, allocations, timesheets, users, and role definitions? This replaces local demo edits and returns to login.',
      confirmLabel: 'Reset Dataset',
      variant: 'danger',
      onConfirm: () => {
        adminService.resetDemoData();
        window.location.href = '/login';
      },
    });
  };

  const canConfigure = hasPermission(currentUser, 'settings.manage');
  const protectRules = canConfigure && !expired && !rulesPaused && !!settings && !!baseline &&
    (!sameRules(settings, baseline) || saveStatus === 'saving' || refreshing || !!review);
  const protectPeriod = canConfigure && !expired && periodDeparture !== null;
  useEffect(() => {
    if (!protectRules && !protectPeriod) return;
    const confirmExit = (event: BeforeUnloadEvent) => {
      if (!(protectPeriod ? owner : context).isCurrent()) return;
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', confirmExit);
    return () => window.removeEventListener('beforeunload', confirmExit);
  }, [context, owner, protectPeriod, protectRules]);

  const canRetain = hasPermission(currentUser, 'retention.manage') ||
    (currentUser?.role === 'Admin' && hasPermission(currentUser, 'retention.deployment.manage'));
  const canRelease = hasPermission(currentUser, 'releases.manage');
  const tools = (canConfigure || canRetain || canRelease) && (
    <nav aria-label="Administration tools" className="admin-tools">
      <h2 className="mb-2 text-base">Administration tools</h2>
      {canConfigure && <>
        <Link to="/admin/organization-profile"><Settings />Edit organization profile</Link>
        <Link to="/admin/organization-profile#branding"><Palette />Customize branding</Link>
        <Link to="/admin/terminology"><BookOpen />Edit terminology</Link>
        <Link to="/admin/working-calendars"><CalendarDays />Inspect working calendars</Link>
        <Link to="/admin/work-capture-policy"><ClipboardList />Edit work capture policy</Link>
        <Link to="/admin/work-capture-modes"><Clock />Edit work capture modes</Link>
      </>}
      {canRetain && <Link to="/admin/retention"><Database />Manage record retention</Link>}
      {canRelease && <Link to="/admin/module-releases"><Layers />Manage module releases</Link>}
    </nav>
  );
  if (expired) return (
    <div role="status" className="space-y-3 rounded-2xl bg-white p-5">
      <p>Your session or scope changed. Reload to review current settings.</p>
      <button type="button" className="btn-secondary min-h-11 px-4" onClick={() => window.location.reload()}>
        Reload administration
      </button>
    </div>
  );
  if (loadError || loading || !settings || !baseline) return (
    <div className="admin-workspace space-y-4">
      {loadError ? <>
        <p role="alert">{loadError}</p>
        <button type="button" className="btn-primary" onClick={() => setLoadAttempt(value => value + 1)}>Retry loading settings</button>
      </> : <p role="status">Loading governance settings…</p>}
      {tools}
    </div>
  );

  const focusSection = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && event.button === 0) {
      document.getElementById(event.currentTarget.hash.slice(1))?.focus();
    }
  };
  const canSave = canConfigure && !refreshing && !review && saveStatus !== 'saving';

  return (
    <div className="admin-workspace mx-auto max-w-7xl space-y-5 pb-12">
      {canConfigure && <RuleDepartureReview rules={protectRules} period={periodDeparture}
        isCurrent={protectPeriod ? isWorkspaceCurrent : isCurrent} onDiscard={onDiscard}
        pending={saveStatus === 'saving'} unverified={refreshing || !!review} />}
      <PageHeader title="Administration" subtitle="Review setup, manage access and configure business rules."
        breadcrumb={['System', 'Administration']} />
      <nav aria-label="Administration sections" className="flex flex-wrap gap-2">
        <Link to="#admin-rules" onClick={focusSection}><BarChart3 />Business rules</Link>
        {canConfigure && <Link to="#admin-periods" onClick={focusSection}><CalendarDays />Financial periods</Link>}
        {canOpenPermissionSettings && <Link to="#admin-access" onClick={focusSection}><ShieldCheck />Permissions</Link>}
        <Link to="#admin-catalogs" onClick={focusSection}><Database />Catalogs</Link>
      </nav>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <SetupReadiness context={context} paused={rulesPaused} canConfigure={canConfigure} />
        {tools}
      </div>
      {notice && (
        <NoticeBanner
          type={notice.type}
          title="Governance"
          message={notice.message}
          onClose={() => setNotice(null)}
          className="mb-6"
        />
      )}

      <ConfirmDialog
        open={!!confirmAction}
        title={confirmAction?.title || ''}
        description={confirmAction?.description || ''}
        confirmLabel={confirmAction?.confirmLabel}
        variant={confirmAction?.variant}
        onConfirm={() => confirmAction?.onConfirm()}
        onCancel={() => setConfirmAction(null)}
      />

      {rulesPaused ? (
        <section id="admin-rules" className="admin-rules space-y-3" tabIndex={-1}>
          <h2 className="text-lg">Business rules</h2>
          <p role="status">Business rules paused after a scope switch request. Reload to check the active scope.</p>
          <button type="button" className="btn-secondary min-h-11 px-4" onClick={() => window.location.reload()}>
            Reload business rules
          </button>
        </section>
      ) : (
      <section id="admin-rules" tabIndex={-1} aria-labelledby="admin-rules-title" className="admin-rules space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border-light pb-4">
          <div>
            <h2 id="admin-rules-title" className="text-lg">Business rules</h2>
            <p className="text-sm">These rules apply to the entire deployment, across all organizations and legal entities.</p>
          </div>
                  <button
                    onClick={handleSave}
                    disabled={!canSave}
                    className="btn-primary py-2.5 px-6 flex items-center gap-2 shadow-lg shadow-primary/20"
                  >
                    {saveStatus === 'saving' ? 'Saving...' : saveStatus === 'success' ? 'Settings Saved' : <><Save size={16} /> Save Changes</>}
                  </button>
        </div>
        {refreshing ? <p role="status">Checking current business rules…</p> : review && (
          <BusinessRuleComparison baseline={baseline} draft={settings} review={review}
            refresh={() => void refreshRules(review)}
            apply={(current, next) => {
              if (!isCurrent()) return;
              setBaseline(current);
              setSettings(next);
              setReview(null);
              setNotice({type: 'info', message: sameRules(current, next)
                ? 'The form matches the saved rules.' : 'Review the merged draft. Your changes are still unsaved.'});
              document.getElementById('admin-rules')?.focus();
            }} />
        )}
        <fieldset disabled={!canConfigure || !!review || refreshing} className="min-w-0 grid grid-cols-1 md:grid-cols-2 gap-8">
                  <div className="space-y-6">
                     <h4 className="text-sm font-bold text-heading flex items-center gap-2">
                        <BarChart3 size={14} /> Utilization Bands
                     </h4>
                     <div className="space-y-4">
                        <div className="space-y-1.5">
                           <label htmlFor="utilizationThresholdHigh" className="text-sm font-semibold text-heading">Over-allocation Trigger (%)</label>
                           <input
                              id="utilizationThresholdHigh" type="number"
                              value={settings.utilizationThresholdHigh}
                              onChange={(e) => editRules({...settings, utilizationThresholdHigh: Number(e.target.value)})}
                              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-primary/20 outline-none"
                           />
                           <p className="text-xs text-slate-600 font-medium">Threshold above which resources are marked as 'Overallocated'.</p>
                        </div>
                        <div className="space-y-1.5">
                           <label htmlFor="utilizationThresholdLow" className="text-sm font-semibold text-heading">Balanced Floor (%)</label>
                           <input
                              id="utilizationThresholdLow" type="number"
                              value={settings.utilizationThresholdLow}
                              onChange={(e) => editRules({...settings, utilizationThresholdLow: Number(e.target.value)})}
                              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-primary/20 outline-none"
                           />
                           <p className="text-xs text-slate-600 font-medium">Lower bound for 'Balanced' utilization band.</p>
                        </div>
                        <div className="space-y-1.5">
                           <label htmlFor="benchThreshold" className="text-sm font-semibold text-heading">Bench Threshold (%)</label>
                           <input
                              id="benchThreshold" type="number"
                              value={settings.benchThreshold}
                              onChange={(e) => editRules({...settings, benchThreshold: Number(e.target.value)})}
                              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-primary/20 outline-none"
                           />
                           <p className="text-xs text-slate-600 font-medium">Resources at or below this are marked as 'On Bench'.</p>
                        </div>
                     </div>
                  </div>

                  <div className="space-y-6">
                     <h4 className="text-sm font-bold text-heading flex items-center gap-2">
                        <Clock size={14} /> Timesheet Policy
                     </h4>
                     <div className="space-y-4">
                        <div className="space-y-1.5">
                           <label htmlFor="expectedWeeklyHours" className="text-sm font-semibold text-heading">Expected Weekly Hours</label>
                           <input
                              id="expectedWeeklyHours" type="number"
                              value={settings.expectedWeeklyHours}
                              onChange={(e) => editRules({...settings, expectedWeeklyHours: Number(e.target.value)})}
                              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-primary/20 outline-none"
                           />
                           <p className="text-xs text-slate-600 font-medium">Used as divisor for Actual Utilization calculations.</p>
                        </div>
                        <div className="flex items-center justify-between p-4 bg-slate-50 border border-slate-200 rounded-xl mt-4 group">
                           <div>
                              <p className="text-xs font-bold text-heading">Block Over-allocation</p>
                              <p className="text-xs text-slate-600 font-medium">When ON, allocations above the high threshold are blocked.</p>
                           </div>
                           <button
                             type="button" role="switch" aria-checked={Boolean(settings.blockOverAllocation)} aria-label="Block Over-allocation"
                             onClick={() => editRules({...settings, blockOverAllocation: !settings.blockOverAllocation})}
                             className={cn(
                               "w-10 shrink-0 h-5 rounded-full relative transition-all duration-300 shadow-inner cursor-pointer",
                               settings.blockOverAllocation ? "bg-primary" : "bg-slate-300"
                             )}
                           >
                              <div className={cn(
                                "absolute top-1 w-3 h-3 bg-white rounded-full transition-all shadow-sm",
                                settings.blockOverAllocation ? "right-1" : "left-1"
                              )} />
                           </button>
                        </div>

                        <div className="flex items-center justify-between p-4 bg-slate-50 border border-slate-200 rounded-xl mt-4 group">
                           <div>
                              <p className="text-xs font-bold text-heading">Admin Demo Submission Mode</p>
                              <p className="text-xs text-slate-600 font-medium">When ON, Admins can self-submit timesheets for testing.</p>
                           </div>
                           <button
                             type="button" role="switch" aria-checked={Boolean(settings.demoSubmissionMode)} aria-label="Admin Demo Submission Mode"
                             onClick={() => editRules({...settings, demoSubmissionMode: !settings.demoSubmissionMode})}
                             className={cn(
                               "w-10 shrink-0 h-5 rounded-full relative transition-all duration-300 shadow-inner cursor-pointer",
                               settings.demoSubmissionMode ? "bg-primary" : "bg-slate-300"
                             )}
                           >
                              <div className={cn(
                                "absolute top-1 w-3 h-3 bg-white rounded-full transition-all shadow-sm",
                                settings.demoSubmissionMode ? "right-1" : "left-1"
                              )} />
                           </button>
                        </div>
                     </div>
                  </div>
        </fieldset>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-light pt-4">
          <p className="text-sm" role="status">
            {review ? 'Resolve the comparison above before saving.' : !sameRules(settings, baseline)
              ? 'Unsaved changes apply across the deployment when saved.' : 'All six rules are saved together.'}
          </p>
          <button type="button" onClick={handleSave} disabled={!canSave} className="btn-secondary">Save business rules</button>
        </div>
      </section>
      )}
      {canConfigure && <div id="admin-periods" tabIndex={-1}><FinancialPeriodControl onDepartureChange={setPeriodDeparture} /></div>}
      {canOpenPermissionSettings && <div id="admin-access" tabIndex={-1}><PermissionSettings onNotice={setNotice} /></div>}
      {rulesPaused ? (
        <section id="admin-catalogs" tabIndex={-1} aria-label="Catalogs" className="admin-rules">
          <p role="status">Catalogs paused. Reload administration to check the selected scope.</p>
          <button type="button" className="btn-secondary mt-3 min-h-11 px-4" onClick={() => window.location.reload()}>
            Reload administration
          </button>
        </section>
      ) : <AdministrationCatalogs context={context} canConfigure={canConfigure} />}
      {isDemoFallbackAllowed() && <button type="button" className="btn-secondary" onClick={handleResetDemoData}>Reset Demo Dataset</button>}
    </div>
  );
};
