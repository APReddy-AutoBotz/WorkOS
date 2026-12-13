import {FinancialPeriodControl} from '../components/admin/FinancialPeriodControl';
import { useState, useEffect, useRef } from 'react';
import {Link} from 'react-router-dom';
import {hasPermission} from '../services/permissions';
import { PageHeader } from '../components/ui/PageHeader';
import { Badge } from '../components/ui/Badge';
import {
  BarChart3, BookOpen, CalendarDays, CircleAlert, CircleCheck, ClipboardList,
  Clock, Database, Layers, Palette, Plus, Save, Settings, ShieldCheck, Trash2,
} from 'lucide-react';
import { ApiClientError, isDemoFallbackAllowed } from '../services/apiClient';
import { capturePermissionContext } from '../services/permissionContext';
import { businessRules, sameRules } from '../../shared/deployment-business-rules.mjs';
import { BusinessRuleComparison, type RuleReview } from '../components/admin/BusinessRuleComparison';
import { cn } from '../lib/utils';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { NoticeBanner } from '../components/ui/NoticeBanner';
import { PermissionSettings } from '../components/admin/PermissionSettings';
import { adminService, clientService, employeeService } from '../services/api';
import { authService } from '../services/authService';
import { canManagePermissions } from '../services/accessControl';
import { CatalogItem, Client, CountryDirector, Employee, OrganizationSetupReadiness, RoleDefinition, SystemSettings } from '../types';

import { productConfig } from '../config/productConfig';
type NoticeState = { type: 'success' | 'warning' | 'danger' | 'info'; message: string };
type ConfirmState = {
  title: string;
  description: string;
  confirmLabel: string;
  variant?: 'danger' | 'primary';
  onConfirm: () => void | Promise<void>;
};

export const AdminSettings = () => {
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [roleDefinitions, setRoleDefinitions] = useState<RoleDefinition[]>([]);
  const [countryDirectors, setCountryDirectors] = useState<CountryDirector[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [departments, setDepartments] = useState<CatalogItem[]>([]);
  const [countries, setCountries] = useState<CatalogItem[]>([]);
  const [industries, setIndustries] = useState<CatalogItem[]>([]);
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleDepartment, setNewRoleDepartment] = useState('Delivery');
  const [newDirectorName, setNewDirectorName] = useState('');
  const [newDirectorRegion, setNewDirectorRegion] = useState('');
  const [newDepartmentName, setNewDepartmentName] = useState('');
  const [newCountryName, setNewCountryName] = useState('');
  const [newIndustryName, setNewIndustryName] = useState('');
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
  const [refreshing, setRefreshing] = useState(false);
  const latestSettings = useRef<SystemSettings | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'success'>('idle');
  const [setupReadiness, setSetupReadiness] = useState<OrganizationSetupReadiness | null>(null);
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmState | null>(null);
  const currentUser = authService.getCurrentUser();
  const canOpenPermissionSettings = canManagePermissions(currentUser);

  const invalidate = () => {
    mounted.current = false;
    setExpired(true);
  };
  const isCurrent = () => {
    if (owner.isCurrent()) return !paused.current;
    if (mounted.current) invalidate();
    return false;
  };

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
        const [setts, roles, cds, depts, ctrs, inds, employeeRows, clientRows, readiness] = await Promise.all([
          adminService.getSettings(context),
          adminService.getRoleDefinitions(),
          adminService.getCountryDirectors(),
          adminService.getDepartments(),
          adminService.getCountries(),
          adminService.getIndustries(),
          employeeService.getAll(),
          clientService.getAll(),
          adminService.getOrganizationSetupReadiness(),
        ]);
        if (!active || !isCurrent()) return;
        setBaseline(setts);
        setSettings(setts);
        setRoleDefinitions(roles);
        setCountryDirectors(cds);
        setDepartments(depts);
        setCountries(ctrs);
        setIndustries(inds);
        setEmployees(employeeRows);
        setClients(clientRows);
        setSetupReadiness(readiness);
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

  const handleAddRole = async () => {
    const name = newRoleName.trim();
    if (!name) return;
    if (roleDefinitions.some(role => role.name.toLowerCase() === name.toLowerCase())) {
      setNotice({ type: 'warning', message: 'This job role already exists.' });
      return;
    }
    const role: RoleDefinition = {
      id: `job-role-${Date.now()}`,
      name,
      department: newRoleDepartment.trim() || 'Delivery',
      description: 'Custom role for demo/resource planning.',
      active: true,
      createdAt: new Date().toISOString(),
    };
    await adminService.saveRoleDefinition(role);
    setRoleDefinitions(await adminService.getRoleDefinitions());
    setNewRoleName('');
    setNotice({ type: 'success', message: `${name} was added to the active role catalog.` });
  };

  const handleDeleteRole = (role: RoleDefinition) => {
    setConfirmAction({
      title: 'Retire Job Role',
      description: `Retire "${role.name}" from the active role catalog? Records already using this role will be protected by service guardrails.`,
      confirmLabel: 'Retire Role',
      variant: 'danger',
      onConfirm: async () => {
        const deleted = await adminService.deleteRoleDefinition(role.id);
        setConfirmAction(null);
        if (!deleted) {
          setNotice({
            type: 'danger',
            message: `"${role.name}" is still assigned to employees or active allocations. Reassign those records before retiring this role.`,
          });
        } else {
          setNotice({ type: 'success', message: `"${role.name}" was retired from the role catalog.` });
        }
        setRoleDefinitions(await adminService.getRoleDefinitions());
      },
    });
  };

  const handleAddCountryDirector = async () => {
    const name = newDirectorName.trim();
    const region = newDirectorRegion.trim();
    if (!name || !region) return;
    if (countryDirectors.some(director => director.name.toLowerCase() === name.toLowerCase() || director.region.toLowerCase() === region.toLowerCase())) {
      setNotice({ type: 'warning', message: `A ${productConfig.terminology.regionalOwner} with this name or region already exists.` });
      return;
    }
    await adminService.saveCountryDirector({
      id: `cd-custom-${Date.now()}`,
      name,
      region,
    });
    setCountryDirectors(await adminService.getCountryDirectors());
    setNewDirectorName('');
    setNewDirectorRegion('');
    setNotice({ type: 'success', message: `${name} was added for ${region}.` });
  };

  const handleDeleteCountryDirector = async (director: CountryDirector) => {
    const allEmployees = employees.length ? employees : await employeeService.getAll();
    const allClients = clients.length ? clients : await clientService.getAll();
    const mappedEmployees = allEmployees.filter(employee =>
      employee.primaryCountryDirectorId === director.id || employee.mappedCountryDirectorIds.includes(director.id)
    );
    const mappedClients = allClients.filter(client => client.countryDirectorIds.includes(director.id));
    if (mappedEmployees.length > 0 || mappedClients.length > 0) {
      setNotice({
        type: 'danger',
        message: `${director.name} still owns ${mappedEmployees.length} employee mapping(s) and ${mappedClients.length} client mapping(s). Reassign dependent records before deleting this director.`,
      });
      return;
    }
    setConfirmAction({
      title: `Delete ${productConfig.terminology.regionalOwner}`,
      description: `Delete "${director.name}" for ${director.region}? This is allowed only when no employee mappings reference the director.`,
      confirmLabel: 'Delete Director',
      variant: 'danger',
      onConfirm: async () => {
        const deleted = await adminService.deleteCountryDirector(director.id);
        setConfirmAction(null);
        if (!deleted) {
          setNotice({
            type: 'danger',
            message: `${director.name} could not be deleted because active mappings still reference this director.`,
          });
        } else {
          setNotice({ type: 'success', message: `${director.name} was deleted from the ${productConfig.terminology.regionalOwner} catalog.` });
        }
        setCountryDirectors(await adminService.getCountryDirectors());
      },
    });
  };

  const handleAddCatalogItem = async (
    label: string,
    value: string,
    existing: CatalogItem[],
    save: (item: CatalogItem) => Promise<void>,
    refresh: () => Promise<void>,
    clear: () => void
  ) => {
    const name = value.trim();
    if (!name) return;
    if (existing.some(item => item.name.toLowerCase() === name.toLowerCase())) {
      setNotice({ type: 'warning', message: `${label} "${name}" already exists.` });
      return;
    }
    await save({
      id: `${label.toLowerCase().replace(/\s+/g, '-')}-${Date.now()}`,
      name,
      active: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    await refresh();
    clear();
    setNotice({ type: 'success', message: `${name} was added to the ${label.toLowerCase()} catalog.` });
  };

  const handleDeleteCatalogItem = (
    label: string,
    item: CatalogItem,
    deleteItem: (id: string) => Promise<boolean>,
    refresh: () => void,
    usageLabel: string
  ) => {
    setConfirmAction({
      title: `Retire ${label}`,
      description: `Retire "${item.name}" from the ${label.toLowerCase()} catalog? This is blocked when ${usageLabel} still reference it.`,
      confirmLabel: `Retire ${label}`,
      variant: 'danger',
      onConfirm: async () => {
        const deleted = await deleteItem(item.id);
        setConfirmAction(null);
        if (!deleted) {
          setNotice({ type: 'danger', message: `"${item.name}" is still in use. Reassign dependent records before retiring it.` });
        } else {
          setNotice({ type: 'success', message: `"${item.name}" was retired from the ${label.toLowerCase()} catalog.` });
        }
        refresh();
      },
    });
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

  const canSave = canConfigure && !refreshing && !review && saveStatus !== 'saving';
  const checks = setupReadiness ? Object.entries(setupReadiness.checks) : [];
  const configured = checks.filter(([, complete]) => complete).length;

  const [directorMappingCounts, directorClientCounts, departmentUsage] = [
    countryDirectors.reduce<Record<string, number>>((counts, director) => {
      counts[director.id] = employees.filter(employee =>
        employee.primaryCountryDirectorId === director.id || employee.mappedCountryDirectorIds.includes(director.id)
      ).length;
      return counts;
    }, {}),
    countryDirectors.reduce<Record<string, number>>((counts, director) => {
      counts[director.id] = clients.filter(client => client.countryDirectorIds.includes(director.id)).length;
      return counts;
    }, {}),
    departments.reduce<Record<string, number>>((counts, department) => {
      counts[department.id] = roleDefinitions.filter(role => role.department === department.name).length;
      return counts;
    }, {}),
  ];

  return (
    <div className="admin-workspace mx-auto max-w-7xl space-y-5 pb-12">
      <PageHeader title="Administration" subtitle="Review setup, manage access and configure business rules."
        breadcrumb={['System', 'Administration']} />
      <nav aria-label="Administration sections" className="flex flex-wrap gap-2">
        <a href="#admin-rules"><BarChart3 />Business rules</a>
        {canConfigure && <a href="#admin-periods"><CalendarDays />Financial periods</a>}
        {canOpenPermissionSettings && <a href="#admin-access"><ShieldCheck />Permissions</a>}
        <a href="#admin-catalogs"><Database />Catalogs</a>
      </nav>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-labelledby="setup-readiness-title" className="admin-readiness">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="setup-readiness-title" className="text-lg">Organization setup readiness</h2>
            {setupReadiness && <Badge variant={setupReadiness.ready ? 'success' : 'warning'}>
              {setupReadiness.ready ? 'Ready' : 'Action required'}
            </Badge>}
          </div>
          {setupReadiness ? <>
            <p className="mt-2 text-sm text-slate-600">Saved configuration for {setupReadiness.organizationId} / {setupReadiness.legalEntityId}</p>
            <p className="mt-5 font-semibold text-heading">{configured} of {checks.length} checks configured</p>
            {checks.length > 0 && <progress aria-label="Configured setup checks" value={configured} max={checks.length} />}
            <ul className="mt-3 grid gap-x-6 sm:grid-cols-2">
              {checks.map(([key, complete]) => (
                <li key={key} className="flex items-center justify-between gap-2 border-t border-border-light py-3 text-sm">
                  <span className="font-medium text-heading first-letter:uppercase">{key.replaceAll('_', ' ')}</span>
                  {complete
                    ? <span className="flex items-center gap-1 text-emerald-800"><CircleCheck />Configured</span>
                    : <span className="flex items-center gap-1 text-amber-900"><CircleAlert />Required</span>}
                </li>
              ))}
            </ul>
          </> : <p role="status">Setup checks are unavailable.</p>}
        </section>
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
      {canConfigure && <div id="admin-periods" tabIndex={-1}><FinancialPeriodControl /></div>}
      {canOpenPermissionSettings && <div id="admin-access" tabIndex={-1}><PermissionSettings onNotice={setNotice} /></div>}
      <section id="admin-catalogs" tabIndex={-1} aria-labelledby="admin-catalogs-title" className="space-y-5">
        <h2 id="admin-catalogs-title" className="text-lg">Catalogs</h2>
            <div className="bg-white border border-border-light rounded-2xl p-4 sm:p-6 shadow-sm space-y-6">
               <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-50 pb-6">
                  <div>
                     <h3 className="text-lg font-bold text-heading">Delivery Role Catalog</h3>
                     <p className="text-xs text-body font-medium">
                        Manage job/designation values used for employees and project-specific allocation roles.
                     </p>
                  </div>
                  <Badge variant="neutral">{roleDefinitions.length} Roles</Badge>
               </div>

               <div className="grid grid-cols-1 md:grid-cols-[1fr_180px_auto] gap-3">
                  <input
                    value={newRoleName}
                    onChange={(event) => setNewRoleName(event.target.value)}
                    aria-label="Add role, e.g. Process Mining Analyst"
                    placeholder="Add role, e.g. Process Mining Analyst"
                    className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-primary/20 outline-none"
                  />
                  <input
                    value={newRoleDepartment}
                    onChange={(event) => setNewRoleDepartment(event.target.value)}
                    aria-label="Department"
                    placeholder="Department"
                    className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-primary/20 outline-none"
                  />
                  <button onClick={handleAddRole} className="btn-primary py-2.5 px-5 flex items-center justify-center gap-2">
                    <Plus size={14} /> Add Role
                  </button>
               </div>

               <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[360px] overflow-y-auto pr-1">
                  {roleDefinitions.map(role => (
                    <div key={role.id} className="p-4 bg-slate-50 border border-slate-100 rounded-2xl flex items-start justify-between gap-4">
                       <div>
                          <p className="text-xs font-bold text-heading">{role.name}</p>
                          <p className="text-[10px] font-bold text-primary uppercase tracking-widest mt-1">{role.department}</p>
                          {role.description && <p className="text-[10px] text-slate-400 font-medium mt-2 leading-relaxed">{role.description}</p>}
                       </div>
                       <button
                         onClick={() => handleDeleteRole(role)}
                         className="p-2 text-slate-600 hover:text-danger hover:bg-white rounded-lg transition-colors"
                         title={`Delete ${role.name}`}
                       >
                         <Trash2 size={14} />
                       </button>
                    </div>
                  ))}
               </div>
            </div>

            <div className="bg-white border border-border-light rounded-2xl p-4 sm:p-6 shadow-sm space-y-6">
               <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-50 pb-6">
                  <div>
                     <h3 className="text-lg font-bold text-heading">{`${productConfig.terminology.regionalOwner} Catalog`}</h3>
                     <p className="text-xs text-body font-medium">{`
                        Add or retire ${productConfig.terminology.regionalOwner} records used by dashboards, employee mapping, and access scoping.
                     `}</p>
                  </div>
                  <Badge variant="neutral">{countryDirectors.length} records</Badge>
               </div>

               <div className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3">
                  <input
                    value={newDirectorName}
                    onChange={(event) => setNewDirectorName(event.target.value)}
                    aria-label={`${productConfig.terminology.regionalOwner} name`}
                    placeholder={`${productConfig.terminology.regionalOwner} name`}
                    className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-primary/20 outline-none"
                  />
                  <input
                    value={newDirectorRegion}
                    onChange={(event) => setNewDirectorRegion(event.target.value)}
                    aria-label="Region, e.g. LATAM"
                    placeholder="Region, e.g. LATAM"
                    className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-primary/20 outline-none"
                  />
                  <button onClick={handleAddCountryDirector} className="btn-primary py-2.5 px-5 flex items-center justify-center gap-2">
                    <Plus size={14} /> Add {productConfig.terminology.regionalOwner}
                  </button>
               </div>

               <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[320px] overflow-y-auto pr-1">
                  {countryDirectors.map(director => (
                    <div key={director.id} className="p-4 bg-slate-50 border border-slate-100 rounded-2xl flex items-center justify-between gap-4">
                       <div>
                          <p className="text-xs font-bold text-heading">{director.name}</p>
                          <p className="text-[10px] font-bold text-primary uppercase tracking-widest mt-1">{director.region}</p>
                          <p className="text-[10px] text-slate-400 font-medium mt-2">
                            {directorMappingCounts[director.id] || 0} employee{(directorMappingCounts[director.id] || 0) === 1 ? '' : 's'} / {directorClientCounts[director.id] || 0} client{(directorClientCounts[director.id] || 0) === 1 ? '' : 's'}
                          </p>
                       </div>
                       <button
                         onClick={() => handleDeleteCountryDirector(director)}
                         className={cn(
                           "p-2 rounded-lg transition-colors",
                           directorMappingCounts[director.id] > 0 || directorClientCounts[director.id] > 0
                             ? "text-slate-300 cursor-not-allowed"
                             : "text-slate-600 hover:text-danger hover:bg-white"
                         )}
                         title={
                           directorMappingCounts[director.id] > 0 || directorClientCounts[director.id] > 0
                             ? 'Reassign mapped employees and clients before deleting'
                             : `Delete ${director.name}`
                         }
                       >
                         <Trash2 size={14} />
                       </button>
                    </div>
                  ))}
               </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
              <div className="bg-white border border-border-light rounded-3xl p-6 shadow-sm space-y-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-bold text-heading">Department Catalog</h3>
                    <p className="text-[10px] text-body font-medium mt-1">Controls employee home departments and role grouping.</p>
                  </div>
                  <Badge variant="neutral">{departments.length}</Badge>
                </div>
                <div className="flex gap-2">
                  <input
                    value={newDepartmentName}
                    onChange={(event) => setNewDepartmentName(event.target.value)}
                    aria-label="Add department"
                    placeholder="Add department"
                    className="min-w-0 flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-xs focus:ring-2 focus:ring-primary/20 outline-none"
                  />
                  <button
                    onClick={() => handleAddCatalogItem('Department', newDepartmentName, departments, adminService.saveDepartment, async () => setDepartments(await adminService.getDepartments()), () => setNewDepartmentName(''))}
                    className="btn-primary px-3"
                    title="Add Department"
                  >
                    <Plus size={14} />
                  </button>
                </div>
                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {departments.map(department => (
                    <div key={department.id} className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 bg-slate-50 px-3 py-2.5">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-heading truncate">{department.name}</p>
                        <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400">{departmentUsage[department.id] || 0} roles</p>
                      </div>
                      <button
                        aria-label={`Retire Department ${department.name}`}
                        onClick={() => handleDeleteCatalogItem('Department', department, adminService.deleteDepartment, async () => setDepartments(await adminService.getDepartments()), 'employees or roles')}
                        className="p-2 rounded-lg text-slate-600 hover:text-danger hover:bg-white transition-colors"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-white border border-border-light rounded-3xl p-6 shadow-sm space-y-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-bold text-heading">Country Catalog</h3>
                    <p className="text-[10px] text-body font-medium mt-1">Controls employee base-country values.</p>
                  </div>
                  <Badge variant="neutral">{countries.length}</Badge>
                </div>
                <div className="flex gap-2">
                  <input
                    value={newCountryName}
                    onChange={(event) => setNewCountryName(event.target.value)}
                    aria-label="Add country"
                    placeholder="Add country"
                    className="min-w-0 flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-xs focus:ring-2 focus:ring-primary/20 outline-none"
                  />
                  <button
                    onClick={() => handleAddCatalogItem('Country', newCountryName, countries, adminService.saveCountry, async () => setCountries(await adminService.getCountries()), () => setNewCountryName(''))}
                    className="btn-primary px-3"
                    title="Add Country"
                  >
                    <Plus size={14} />
                  </button>
                </div>
                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {countries.map(country => (
                    <div key={country.id} className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 bg-slate-50 px-3 py-2.5">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-heading truncate">{country.name}</p>

                      </div>
                      <button
                        aria-label={`Retire Country ${country.name}`}
                        onClick={() => handleDeleteCatalogItem('Country', country, adminService.deleteCountry, async () => setCountries(await adminService.getCountries()), 'employees')}
                        className="p-2 rounded-lg text-slate-600 hover:text-danger hover:bg-white transition-colors"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-white border border-border-light rounded-3xl p-6 shadow-sm space-y-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-bold text-heading">Industry Catalog</h3>
                    <p className="text-[10px] text-body font-medium mt-1">Controls client segmentation and portfolio reporting.</p>
                  </div>
                  <Badge variant="neutral">{industries.length}</Badge>
                </div>
                <div className="flex gap-2">
                  <input
                    value={newIndustryName}
                    onChange={(event) => setNewIndustryName(event.target.value)}
                    aria-label="Add industry"
                    placeholder="Add industry"
                    className="min-w-0 flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-xs focus:ring-2 focus:ring-primary/20 outline-none"
                  />
                  <button
                    onClick={() => handleAddCatalogItem('Industry', newIndustryName, industries, adminService.saveIndustry, async () => setIndustries(await adminService.getIndustries()), () => setNewIndustryName(''))}
                    className="btn-primary px-3"
                    title="Add Industry"
                  >
                    <Plus size={14} />
                  </button>
                </div>
                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {industries.map(industry => (
                    <div key={industry.id} className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 bg-slate-50 px-3 py-2.5">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-heading truncate">{industry.name}</p>

                      </div>
                      <button
                        aria-label={`Retire Industry ${industry.name}`}
                        onClick={() => handleDeleteCatalogItem('Industry', industry, adminService.deleteIndustry, async () => setIndustries(await adminService.getIndustries()), 'clients')}
                        className="p-2 rounded-lg text-slate-600 hover:text-danger hover:bg-white transition-colors"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
      </section>
      {isDemoFallbackAllowed() && <button type="button" className="btn-secondary" onClick={handleResetDemoData}>Reset Demo Dataset</button>}
    </div>
  );
};
