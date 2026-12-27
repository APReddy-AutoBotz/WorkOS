import { useEffect, useMemo, useRef, useState } from 'react';
import { Lock, Search, ShieldCheck, SlidersHorizontal, UserPlus } from 'lucide-react';
import { Badge } from '../ui/Badge';
import { cn } from '../../lib/utils';
import { adminService } from '../../services/api';
import { hasPermission, PERMISSION_DEFINITIONS, PROTECTED_PERMISSION_KEYS, SYSTEM_ROLES } from '../../services/permissions';
import { OrganizationAuditGrant, OrganizationAuditGrantConfig, PermissionConfig, PermissionKey, UserPermissionGrant, UserRole } from '../../types';
import { authService } from '../../services/authService';
import { ApiClientError } from '../../services/apiClient';
import { capturePermissionContext } from '../../services/permissionContext';
import { PermissionReview, ReconciliationAccess, type PermissionChange } from './PermissionReview';

type NoticeState = { type: 'success' | 'warning' | 'danger' | 'info'; message: string };

interface PermissionSettingsProps {
  onNotice: (notice: NoticeState) => void;
}

const moduleOptions = ['All', ...Array.from(new Set(PERMISSION_DEFINITIONS.map(permission => permission.module)))];

const Toggle = ({checked, disabled, onClick, label}: {
  checked: boolean; disabled?: boolean; onClick: () => void; label: string;
}) => (
  <button
    type="button"
    disabled={disabled}
    aria-label={label}
    aria-pressed={checked}
    onClick={onClick}
    className={cn(
      'relative h-6 w-11 rounded-full transition-colors',
      checked ? 'bg-primary' : 'bg-slate-300',
      disabled && 'cursor-not-allowed opacity-50'
    )}
    title={disabled ? 'Protected core permission' : checked ? 'Enabled' : 'Disabled'}
  >
    <span className={cn(
      'absolute top-1 h-4 w-4 rounded-full bg-white shadow-sm transition-all',
      checked ? 'right-1' : 'left-1'
    )} />
  </button>
);

export const PermissionSettings = ({ onNotice }: PermissionSettingsProps) => {
  const [config, setConfig] = useState<PermissionConfig | null>(null);
  const [moduleFilter, setModuleFilter] = useState('All');
  const [permissionSearch, setPermissionSearch] = useState('');
  const [mobileRole, setMobileRole] = useState<UserRole>(SYSTEM_ROLES[0]);
  const [userSearch, setUserSearch] = useState('');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [selectedPreviewRole, setSelectedPreviewRole] = useState<UserRole>();
  const [previewVersion, setPreviewVersion] = useState(0);
  const [preview, setPreview] = useState<{
    userId: string; role: UserRole; config: PermissionConfig; version: number;
    keys?: PermissionKey[]; error?: string;
  }>();
  const [selectedPermission, setSelectedPermission] = useState<PermissionKey>('dashboard.view');
  const [saving, setSaving] = useState(false);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [configurationError, setConfigurationError] = useState('');
  const [organizationAuditConfig, setOrganizationAuditConfig] = useState<OrganizationAuditGrantConfig | null>(null);
  const [organizationAuditUserId, setOrganizationAuditUserId] = useState('');
  const [organizationAuditError, setOrganizationAuditError] = useState('');
  const [review, setReview] = useState<PermissionChange | null>(null);
  const [expired, setExpired] = useState(false);
  const active = useRef(true);
  const [context] = useState(() => capturePermissionContext(() => active.current));
  const actor = authService.getCurrentUser();
  const canManagePermissions = hasPermission(actor, 'permissions.manage');

  const invalidate = () => {
    active.current = false;
    setExpired(true);
    setReview(null);
  };
  const isCurrent = () => {
    if (context.isCurrent()) return true;
    if (active.current) invalidate();
    return false;
  };
  const requestReview = (change: PermissionChange) => {
    if (!saving && !review && isCurrent()) setReview(change);
  };

  const load = async () => {
    if (!isCurrent()) return false;
    setLoadingConfig(true);
    try {
      const next = await adminService.getPermissionConfig(context);
      if (!isCurrent()) return false;
      setConfig(next);
      setConfigurationError('');
      return true;
    } catch (error) {
      if (isCurrent()) setConfigurationError(error instanceof Error ? error.message : 'Permission settings could not be loaded.');
      return false;
    } finally {
      if (isCurrent()) setLoadingConfig(false);
    }
  };

  const loadAuditors = async () => {
    if (!isCurrent()) return false;
    setOrganizationAuditError('');
    try {
      const next = await adminService.getOrganizationAuditGrantConfig(context);
      if (!isCurrent()) return false;
      setOrganizationAuditConfig(next);
      setOrganizationAuditUserId(current => next.eligibleUsers.some(user => user.id === current)
        ? current : next.eligibleUsers[0]?.id || '');
      return true;
    } catch (error) {
      if (isCurrent()) {
        setOrganizationAuditConfig(null);
        setOrganizationAuditError(error instanceof Error ? error.message : 'Organization audit grants could not be loaded.');
      }
      return false;
    }
  };

  useEffect(() => {
    active.current = true;
    const check = () => { isCurrent(); };
    window.addEventListener('workos:organization-scope-switch-requested', invalidate);
    window.addEventListener('workos:organization-scope-changed', invalidate);
    window.addEventListener('storage', check);
    window.addEventListener('focus', check);
    void load();
    if (canManagePermissions && context.scope) void loadAuditors();
    return () => {
      active.current = false;
      window.removeEventListener('workos:organization-scope-switch-requested', invalidate);
      window.removeEventListener('workos:organization-scope-changed', invalidate);
      window.removeEventListener('storage', check);
      window.removeEventListener('focus', check);
    };
  }, []);

  const editablePermissions = useMemo(() => {
    // The deployed API determines which commercial actions can be assigned.
    const commercial = (config?.permissions ?? []).filter(permission =>
      permission?.module === 'Commercial' && typeof permission.key === 'string' &&
      permission.key.startsWith('commercial.') && !permission.protected &&
      typeof permission.label === 'string' && typeof permission.description === 'string');
    return [
      ...PERMISSION_DEFINITIONS.filter(permission => !permission.key.startsWith('commercial.')),
      ...commercial.map(permission => permission.optIn ? permission :
        PERMISSION_DEFINITIONS.find(item => item.key === permission.key) ?? permission),
    ];
  }, [config?.permissions]);
  const grantOptions = editablePermissions.filter(permission => permission.key !== 'audit.organization.view');
  const grantSelection = grantOptions.find(permission => permission.key === selectedPermission);

  const visiblePermissions = useMemo(() => {
    const query = permissionSearch.trim().toLowerCase();
    return editablePermissions.filter(permission =>
      (moduleFilter === 'All' || permission.module === moduleFilter) &&
      [permission.key, permission.label, permission.description].some(value => value.toLowerCase().includes(query)));
  }, [editablePermissions, moduleFilter, permissionSearch]);

  const users = config?.users || [];
  const filteredUsers = users.filter(user => {
    const haystack = `${user.displayName} ${user.userName} ${user.employeeId} ${user.email}`.toLowerCase();
    return haystack.includes(userSearch.toLowerCase());
  }).slice(0, 50);
  const selectedUser = filteredUsers.find(user => user.id === selectedUserId) || filteredUsers[0];
  const userGrants = (config?.userGrants || []).filter(grant => selectedUser && grant.userId === selectedUser.id);
  const reviewingContracts = grantSelection?.key === 'commercial.contracts.view' ||
    userGrants.some(grant => grant.permissionKey === 'commercial.contracts.view');
  const roleSettings = config?.rolePermissions || [];
  const previewUserId = selectedUser?.status === 'Active' ? selectedUser.id : undefined;
  const previewRole = selectedUser?.roles.find(role => role === selectedPreviewRole) ?? selectedUser?.roles[0];
  const currentPreview = preview && preview.userId === previewUserId && preview.role === previewRole &&
    preview.config === config && preview.version === previewVersion ? preview : undefined;

  useEffect(() => {
    setPreview(undefined);
    if (expired || !config || loadingConfig || configurationError || !previewUserId || !previewRole) return;
    let current = true;
    const selection = {userId: previewUserId, role: previewRole, config, version: previewVersion};
    adminService.getPermissionPreview(previewUserId, previewRole, config.previewPermissionKeys, context)
      .then(keys => { if (current && isCurrent()) setPreview({...selection, keys}); })
      .catch(error => {
        if (current && isCurrent()) setPreview({...selection, error:
          error instanceof ApiClientError && error.status===404
            ? 'This account or role is unavailable in the selected legal entity.'
            : 'Access preview could not be verified. Check the selected account, role and scope.'});
      });
    return () => {
      current = false;
    };
  }, [expired, config, configurationError, loadingConfig, previewUserId, previewRole, previewVersion]);

  const isRolePermissionEnabled = (roleName: UserRole, permissionKey: PermissionKey) =>
    roleSettings.find(setting => setting.roleName === roleName && setting.permissionKey === permissionKey)?.enabled ?? false;

  const isLocked = (roleName: UserRole, permissionKey: PermissionKey) =>
    permissionKey === 'audit.deployment.view' ||
    permissionKey === 'audit.organization.view' ||
    (PROTECTED_PERMISSION_KEYS.has(permissionKey) && roleName !== 'Admin') ||
    (permissionKey === 'permissions.manage' && roleName === 'Admin');

  const changePermission = async (change: () => Promise<void>, message: string) => {
    setSaving(true);
    try {
      await change();
      if (isCurrent()) onNotice({type: 'success', message});
    } catch (error) {
      if (!isCurrent()) return;
      if (error instanceof ApiClientError && [400, 401, 403, 422].includes(error.status)) {
        onNotice({type: 'danger', message: error.message});
      } else {
        const refreshed = await load();
        if (isCurrent()) onNotice({type: 'warning', message: refreshed
          ? 'The change could not be confirmed. Current permissions were reloaded.'
          : 'The change could not be confirmed. Reload Permission Settings to review current access.'});
      }
    } finally {
      if (isCurrent()) setSaving(false);
    }
  };

  const updateRolePermission = (roleName: UserRole, permissionKey: PermissionKey, enabled: boolean) =>
    requestReview({
      action: enabled ? 'Enable role permission' : 'Disable role permission',
      principal: roleName, permissionKey,
      commit: () => changePermission(async () => {
        const saved = await adminService.setRolePermission(roleName, permissionKey, enabled, context);
        if (isCurrent()) setConfig(current => current ? {
          ...current,
          rolePermissions: [
            ...current.rolePermissions.filter(setting => setting.roleName !== roleName || setting.permissionKey !== permissionKey),
            saved,
          ],
        } : current);
      }, `${permissionKey} was ${enabled ? 'enabled' : 'disabled'} for ${roleName}.`),
    });

  const grantPermission = () => {
    if (!selectedUser || !grantSelection) return;
    requestReview({
      action: 'Grant extra permission', principal: selectedUser.displayName, userId: selectedUser.id,
      permissionKey: selectedPermission,
      commit: () => changePermission(async () => {
        const grant = await adminService.grantUserPermission(selectedUser.id, selectedPermission, context);
        if (isCurrent()) setConfig(current => current ? {
          ...current,
          userGrants: [grant, ...current.userGrants.filter(item => item.id !== grant.id)],
        } : current);
      }, `${selectedPermission} was granted to ${selectedUser.displayName}.`),
    });
  };

  const revokeGrant = (grant: UserPermissionGrant) =>
    requestReview({
      action: 'Remove extra permission', principal: selectedUser.displayName, userId: grant.userId,
      permissionKey: grant.permissionKey,
      commit: () => changePermission(async () => {
        await adminService.deleteUserPermissionGrant(grant.id, context);
        if (isCurrent()) setConfig(current => current ? {
          ...current,
          userGrants: current.userGrants.filter(item => item.id !== grant.id),
        } : current);
      }, `${grant.permissionKey} was removed from ${selectedUser.displayName}.`),
    });

  const changeAuditor = (grant?: OrganizationAuditGrant) => {
    const target = grant ?? organizationAuditConfig?.eligibleUsers.find(user => user.id === organizationAuditUserId);
    if (!target) return;
    const userId = grant?.userId ?? target.id;
    requestReview({
      action: grant ? 'Revoke organization auditor' : 'Designate organization auditor',
      principal: target.displayName, userId, permissionKey: 'audit.organization.view',
      commit: async () => {
        setSaving(true);
        let acknowledged = false;
        try {
          if (grant) await adminService.revokeOrganizationAuditAccess(grant.id, context);
          else await adminService.grantOrganizationAuditAccess(userId, context);
          acknowledged = true;
        } catch (error) {
          if (!isCurrent()) return;
          if (error instanceof ApiClientError && [400, 401, 403, 422].includes(error.status)) {
            setOrganizationAuditError(error.message);
            setSaving(false);
            return;
          }
        }
        if (!isCurrent()) return;
        setPreviewVersion(version => version + 1);
        const refreshed = await loadAuditors();
        if (!isCurrent()) return;
        setSaving(false);
        if (!refreshed || !acknowledged) {
          onNotice({type: 'warning', message: refreshed
            ? 'The change could not be confirmed. Current organization auditors were reloaded.'
            : 'Reload organization auditors before making another change.'});
        } else {
          onNotice({type: 'success', message: grant ? 'Organization audit access was revoked.'
            : 'Organization audit access was designated. The user will receive the updated access on their next sign-in.'});
        }
      },
    });
  };

  if (expired) return (
    <div role="status" className="rounded-2xl border border-border-light bg-white p-5 text-sm">
      Your session or scope changed. Reload to review current access.
      <button type="button" className="btn-secondary mt-3 block px-3 py-2" onClick={() => window.location.reload()}>
        Reload Permission Settings
      </button>
    </div>
  );

  if (!config || loadingConfig || configurationError) {
    return (
      <div className="bg-white border border-border-light rounded-3xl p-8 shadow-sm">
        {loadingConfig ? <p role="status" className="text-sm text-slate-500 font-medium">Loading Permission Settings…</p> : (
          <>
            <p role="alert" className="text-sm text-danger">{configurationError}</p>
            <button type="button" className="btn-secondary mt-3 px-3 py-2 text-xs" onClick={load}>
              Reload Permission Settings
            </button>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="bg-white border border-border-light rounded-3xl min-w-0 p-4 sm:p-8 shadow-sm space-y-8 [overflow-wrap:anywhere]">
      {review && (
        <PermissionReview change={review} permission={editablePermissions.find(item => item.key === review.permissionKey)}
          scope={context.scope} actor={actor?.userName + ' · ' + actor?.role}
          dismiss={() => setReview(null)} confirm={() => {
            setReview(null);
            if (isCurrent() && !saving) void review.commit();
          }} />
      )}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-5 border-b border-slate-100 pb-6">
        <div className="flex items-start gap-4">
          <div className="w-11 h-11 shrink-0 rounded-2xl bg-slate-900 text-white flex items-center justify-center">
            <ShieldCheck size={22} />
          </div>
          <div>
            <h3 className="text-lg font-bold text-heading">Permission Settings</h3>
            <p className="text-sm leading-relaxed text-slate-600 mt-1 max-w-2xl">
              Review role defaults, individual grants and organization auditors. Protected permissions stay locked.
            </p>
          </div>
        </div>
        <label className="text-xs font-semibold text-heading sm:hidden">
          Module
          <select value={moduleFilter} onChange={event => setModuleFilter(event.target.value)}
            className="mt-1 block min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
            {moduleOptions.map(module => <option key={module}>{module}</option>)}
          </select>
        </label>
        <div className="hidden flex-wrap items-center gap-2 sm:flex">
          {moduleOptions.map(module => (
            <button
              key={module}
              aria-pressed={moduleFilter === module}
              onClick={() => setModuleFilter(module)}
              className={cn(
                'rounded-lg border px-3 py-2 text-[10px] font-bold uppercase tracking-widest transition-colors',
                moduleFilter === module
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-slate-200 bg-white text-slate-500 hover:border-primary/40'
              )}
            >
              {module}
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h4 className="text-sm font-bold text-heading">Role Permission Matrix</h4>
          <label className="relative">
            <Search size={16} className="absolute left-3 top-3.5 text-slate-400" aria-hidden />
            <input type="search" aria-label="Search permissions" value={permissionSearch}
              onChange={event => setPermissionSearch(event.target.value)}
              placeholder="Search permissions"
              className="min-h-11 w-full rounded-xl border border-slate-200 py-2 pl-9 pr-3 text-sm sm:w-64" />
          </label>
          <label className="text-xs font-semibold text-heading sm:hidden">
            Role to review
            <select value={mobileRole} onChange={event => setMobileRole(event.target.value as UserRole)}
              className="mt-1 block min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">
              {SYSTEM_ROLES.map(role => <option key={role}>{role}</option>)}
            </select>
          </label>
        </div>
        {visiblePermissions.length === 0 && (
          <p role="status" className="mb-3 text-sm text-slate-600">No permissions match this module and search.</p>
        )}
      <div role="region" aria-label="Role permission matrix" tabIndex={0} className="max-h-[640px] overflow-auto rounded-2xl border border-slate-100">
        <table className="w-full table-fixed text-left sm:min-w-[1120px]">
          <thead className="sticky top-0 z-10 bg-slate-50">
            <tr>
              <th className="sm:sticky left-0 z-20 sm:w-[320px] bg-slate-50 px-3 sm:px-5 py-3 text-xs font-semibold text-slate-600">Permission</th>
              {SYSTEM_ROLES.map(role => (
                <th key={role} className={cn('w-24 sm:w-auto px-2 py-3 text-center text-xs font-semibold text-slate-600',
                  mobileRole !== role && 'hidden sm:table-cell')}>
                  <span className="sm:hidden">{role.replace(/([a-z])([A-Z])/g, '$1 $2')}</span><span className="hidden sm:inline">{role}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {visiblePermissions.map(permission => (
              <tr key={permission.key} className="align-top">
                <td className="sm:sticky left-0 z-[1] bg-white px-3 sm:px-5 py-4 shadow-[1px_0_0_0_rgba(226,232,240,0.75)]">
                  <div className="flex items-start gap-3">
                    {permission.protected ? <Lock size={14} className="hidden sm:block shrink-0 mt-0.5 text-primary" /> : <SlidersHorizontal size={14} className="hidden sm:block shrink-0 mt-0.5 text-slate-300" />}
                    <div>
                      <p className="text-xs font-bold text-heading">{permission.label}</p>
                      <p className="text-xs font-mono text-primary mt-1">{permission.key}</p>
                      <p className="text-xs text-slate-600 leading-relaxed mt-1 max-w-lg">{permission.description}</p>
                    </div>
                  </div>
                </td>
                {SYSTEM_ROLES.map(role => {
                  const checked = isRolePermissionEnabled(role, permission.key);
                  const locked = isLocked(role, permission.key);
                  return (
                    <td key={role} className={cn('px-3 py-4 text-center', mobileRole !== role && 'hidden sm:table-cell')}>
                      <Toggle
                        checked={checked}
                        label={role + ': ' + permission.key}
                        disabled={locked || saving}
                        onClick={() => updateRolePermission(role, permission.key, !checked)}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </div>

      {canManagePermissions && (
        <section className="rounded-2xl border border-slate-100 p-5 space-y-4" aria-labelledby="organization-audit-access-heading">
          <div>
            <h4 id="organization-audit-access-heading" className="text-sm font-bold text-heading">Organization audit access</h4>
            <p className="mt-1 text-[10px] font-medium text-slate-500">
              Designate an active user for the currently selected organization. This grants access only to organization-owned audit records and does not grant legal-entity data access.
            </p>
          </div>
          {!context.scope && <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">Select a verified organization and legal entity before managing organization auditors.</p>}
          {organizationAuditError && <p className="rounded-xl bg-rose-50 p-3 text-xs text-rose-700" role="alert">{organizationAuditError}</p>}
          {organizationAuditError && !organizationAuditConfig && (
            <button type="button" className="btn-secondary px-3 py-2 text-sm" onClick={() => void loadAuditors()}>
              Reload organization auditors
            </button>
          )}
          {organizationAuditConfig && (
            <>
              <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                Organization {organizationAuditConfig.organizationId}
              </p>
              <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-2">
                <select
                  aria-label="Select user for organization audit access"
                  value={organizationAuditUserId}
                  onChange={event => setOrganizationAuditUserId(event.target.value)}
                  disabled={organizationAuditConfig.eligibleUsers.length === 0}
                  className="min-w-0 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs outline-none focus:ring-2 focus:ring-primary/20"
                >
                  {organizationAuditConfig.eligibleUsers.length === 0 && <option value="">No eligible active users</option>}
                  {organizationAuditConfig.eligibleUsers.map(user => (
                    <option key={user.id} value={user.id}>{user.displayName} · {user.roles.join(', ')}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => changeAuditor()}
                  disabled={!organizationAuditUserId || saving}
                  className="btn-primary px-4 py-2.5 text-xs flex items-center justify-center gap-2"
                >
                  <UserPlus size={14} /> Designate auditor
                </button>
              </div>
              <div className="space-y-2">
                {organizationAuditConfig.grants.length === 0 && <p className="rounded-xl bg-slate-50 p-4 text-xs text-slate-500">No users are designated for this organization.</p>}
                {organizationAuditConfig.grants.map(grant => (
                  <div key={grant.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2.5">
                    <div>
                      <p className="text-xs font-bold text-heading">{grant.displayName}</p>
                      <p className="text-[10px] text-slate-500">{grant.employeeId || grant.userName} · designated {new Date(grant.createdAt).toLocaleDateString()}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => changeAuditor(grant)}
                      disabled={saving}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[10px] font-bold uppercase tracking-widest text-slate-500 hover:text-danger"
                    >
                      Revoke
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-[360px_minmax(0,1fr)] gap-6">
        <div className="rounded-2xl border border-slate-100 bg-slate-50 p-5 space-y-4">
          <div>
            <h4 className="text-sm font-bold text-heading">User Exceptions</h4>
            <p className="mt-1 text-xs leading-5 text-body">Individual grants add to role permissions. After a change, signed-in users can choose <strong>Refresh my access</strong> from their account menu.</p>
          </div>
          <div className="relative">
            <Search size={14} className="absolute left-3 top-3 text-slate-400" />
            <input
              value={userSearch}
              onChange={(event) => setUserSearch(event.target.value)}
              placeholder="Search user"
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-xs outline-none focus:ring-2 focus:ring-primary/20"
            />
          </div>
          <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
            {filteredUsers.map(user => (
              <button
                key={user.id}
                onClick={() => { setSelectedUserId(user.id); setSelectedPreviewRole(undefined); }}
                className={cn(
                  'w-full rounded-xl border p-3 text-left transition-colors',
                  selectedUser?.id === user.id ? 'border-primary bg-white shadow-sm' : 'border-slate-100 bg-white hover:border-primary/30'
                )}
              >
                <p className="text-xs font-bold text-heading">{user.displayName}</p>
                <p className="text-[10px] text-slate-500 font-medium">{user.employeeId} / {user.userName}</p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {user.roles.map(role => (
                    <span key={role}>
                      <Badge variant="neutral" className="text-[9px]">{role}</Badge>
                    </span>
                  ))}
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-100 p-5 space-y-5">
          {selectedUser ? (
            <>
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div>
                  <h4 className="text-sm font-bold text-heading">{selectedUser.displayName}</h4>
                  <p className="text-[10px] text-slate-500 font-medium">{selectedUser.email}</p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2 min-w-0 sm:min-w-[320px]">
                  <select
                    aria-label="Extra permission to grant"
                    value={grantSelection?.key ?? ''}
                    onChange={(event) => setSelectedPermission(event.target.value)}
                    className="min-w-0 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs outline-none focus:ring-2 focus:ring-primary/20"
                  >
                    {!grantSelection && <option value="" disabled>Select an available permission</option>}
                    {grantOptions.map(permission => (
                      <option key={permission.key} value={permission.key}>{permission.label}</option>
                    ))}
                  </select>
                  <button
                    onClick={grantPermission}
                    disabled={saving || !grantSelection}
                    className="btn-primary px-4 py-2.5 text-xs flex items-center justify-center gap-2"
                  >
                    <UserPlus size={14} /> Grant
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-3">Extra Grants</p>
                  <div className="space-y-2">
                    {userGrants.length === 0 && <p className="rounded-xl bg-slate-50 p-4 text-xs text-slate-500 font-medium">No user-specific grants.</p>}
                    {userGrants.map(grant => (
                      <div key={grant.id} role="group" aria-label={'Extra grant ' + grant.permissionKey}
                        className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2.5">
                        <div>
                          <p className="text-xs font-bold text-heading">{editablePermissions.find(permission => permission.key === grant.permissionKey)?.label || grant.permissionKey}</p>
                          <p className="text-[10px] font-mono text-slate-500">{grant.permissionKey}</p>
                        </div>
                        <button
                          onClick={() => revokeGrant(grant)}
                          disabled={saving}
                          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[10px] font-bold uppercase tracking-widest text-slate-500 hover:text-danger"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                <section aria-labelledby="permission-access-preview" className="space-y-3 [overflow-wrap:anywhere]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h5 id="permission-access-preview" className="text-sm font-bold text-heading">Access Preview</h5>
                    {currentPreview?.keys && <button type="button" className="btn-secondary min-h-11 px-3 text-sm"
                      onClick={() => setPreviewVersion(version => version + 1)}>Refresh preview</button>}
                  </div>
                  <p className="text-sm text-slate-600">
                    {selectedUser.userName}{context.scope && <> · Organization {context.scope.organizationId} · Legal entity {context.scope.legalEntityId}</>}
                  </p>
                  {selectedUser.status !== 'Active' ? (
                    <p className="text-xs text-slate-500">This account is inactive.</p>
                  ) : !previewRole ? (
                    <>
                      <p className="text-sm text-slate-600">No directly assigned roles. Entra group roles are resolved at sign-in.</p>
                      {reviewingContracts && <p role="status" className="rounded-lg border-s-4 border-primary bg-primary-soft p-3 text-sm">
                        <strong className="block text-heading">Contract access needs a direct role</strong>
                        An Entra group role alone cannot open commercial drafts. Check the account’s direct role and legal entity before changing permissions.
                      </p>}
                    </>
                  ) : (
                    <>
                      <label className="block mb-3 text-xs font-semibold text-heading">
                        Active role to preview
                        <select
                          value={previewRole}
                          onChange={event => setSelectedPreviewRole(event.target.value as UserRole)}
                          className="mt-1 block min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                        >
                          {selectedUser.roles.map(role => <option key={role} value={role}>{role}</option>)}
                        </select>
                      </label>
                      {currentPreview?.keys && <div className="mb-3"><ReconciliationAccess keys={currentPreview.keys} /></div>}
                      {currentPreview?.error ? (
                        <div className="space-y-2">
                          <p role="alert" className="text-xs text-danger">{currentPreview.error}</p>
                          <button type="button" className="btn-secondary min-h-11 px-3 py-2 text-sm"
                            onClick={() => setPreviewVersion(version => version + 1)}>Retry preview</button>
                        </div>
                      ) : !currentPreview?.keys ? (
                        <p role="status" className="text-xs text-slate-500">Loading effective permissions…</p>
                      ) : currentPreview.keys.length === 0 ? (
                        <p className="text-xs text-slate-500">This role has no effective permissions for this account.</p>
                      ) : (
                        <ul className="max-h-72 overflow-y-auto rounded-xl border border-slate-100 divide-y divide-slate-100">
                          {currentPreview.keys.map(key => {
                            const permission = config.permissions.find(definition => definition.key === key)
                              ?? PERMISSION_DEFINITIONS.find(definition => definition.key === key);
                            return <li key={key} className="px-3 py-2.5">
                              <p className="text-sm font-semibold text-heading">{permission?.label ?? 'Registered permission'}</p>
                              <p className="font-mono text-xs text-slate-600">{key}</p>
                            </li>;
                          })}
                        </ul>
                      )}
                    </>
                  )}
                </section>
              </div>
            </>
          ) : (
            <p className="text-sm text-slate-500 font-medium">No users found.</p>
          )}
        </div>
      </div>
    </div>
  );
};
