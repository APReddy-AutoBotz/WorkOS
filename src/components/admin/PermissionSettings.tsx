import { useEffect, useMemo, useState } from 'react';
import { Lock, Search, ShieldCheck, SlidersHorizontal, UserPlus } from 'lucide-react';
import { Badge } from '../ui/Badge';
import { cn } from '../../lib/utils';
import { adminService } from '../../services/api';
import { hasPermission, PERMISSION_DEFINITIONS, PROTECTED_PERMISSION_KEYS, SYSTEM_ROLES } from '../../services/permissions';
import { OrganizationAuditGrantConfig, PermissionConfig, PermissionKey, UserPermissionGrant, UserRole } from '../../types';
import { authService } from '../../services/authService';
import { ApiClientError, getOrganizationScope } from '../../services/apiClient';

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
      'relative h-5 w-10 rounded-full transition-colors',
      checked ? 'bg-primary' : 'bg-slate-300',
      disabled && 'cursor-not-allowed opacity-50'
    )}
    title={disabled ? 'Protected core permission' : checked ? 'Enabled' : 'Disabled'}
  >
    <span className={cn(
      'absolute top-1 h-3 w-3 rounded-full bg-white shadow-sm transition-all',
      checked ? 'right-1' : 'left-1'
    )} />
  </button>
);

export const PermissionSettings = ({ onNotice }: PermissionSettingsProps) => {
  const [config, setConfig] = useState<PermissionConfig | null>(null);
  const [moduleFilter, setModuleFilter] = useState('All');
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
  const canManagePermissions = hasPermission(authService.getCurrentUser(), 'permissions.manage');

  const load = async () => {
    setLoadingConfig(true);
    try {
      setConfig(await adminService.getPermissionConfig());
      setConfigurationError('');
      return true;
    } catch (error) {
      setConfigurationError(error instanceof Error ? error.message : 'Permission settings could not be loaded.');
      return false;
    } finally {
      setLoadingConfig(false);
    }
  };

  useEffect(() => {
    load();
    if (canManagePermissions && getOrganizationScope()) {
      adminService.getOrganizationAuditGrantConfig()
        .then(config => {
          setOrganizationAuditConfig(config);
          setOrganizationAuditUserId(config.eligibleUsers[0]?.id || '');
        })
        .catch(error => setOrganizationAuditError(error instanceof Error ? error.message : 'Organization audit grants could not be loaded.'));
    }
  }, []);

  const visiblePermissions = useMemo(() => {
    return PERMISSION_DEFINITIONS.filter(permission => moduleFilter === 'All' || permission.module === moduleFilter);
  }, [moduleFilter]);

  const users = config?.users || [];
  const filteredUsers = users.filter(user => {
    const haystack = `${user.displayName} ${user.userName} ${user.employeeId} ${user.email}`.toLowerCase();
    return haystack.includes(userSearch.toLowerCase());
  });
  const selectedUser = users.find(user => user.id === selectedUserId) || filteredUsers[0];
  const userGrants = (config?.userGrants || []).filter(grant => selectedUser && grant.userId === selectedUser.id);
  const roleSettings = config?.rolePermissions || [];
  const previewUserId = selectedUser?.status === 'Active' ? selectedUser.id : undefined;
  const previewRole = selectedUser?.roles.find(role => role === selectedPreviewRole) ?? selectedUser?.roles[0];
  const currentPreview = preview && preview.userId === previewUserId && preview.role === previewRole &&
    preview.config === config && preview.version === previewVersion ? preview : undefined;

  useEffect(() => {
    if (!config || loadingConfig || configurationError || !previewUserId || !previewRole) return;
    let current = true;
    const stop = () => { current = false; setPreview(undefined); };
    window.addEventListener('workos:organization-scope-changed', stop);
    const selection = {userId: previewUserId, role: previewRole, config, version: previewVersion};
    adminService.getPermissionPreview(previewUserId, previewRole)
      .then(keys => { if (current) setPreview({...selection, keys}); })
      .catch(error => {
        if (current) setPreview({...selection, error: error instanceof Error ? error.message : 'Access preview could not be loaded.'});
      });
    return () => {
      current = false;
      window.removeEventListener('workos:organization-scope-changed', stop);
    };
  }, [config, configurationError, loadingConfig, previewUserId, previewRole, previewVersion]);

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
      onNotice({type: 'success', message});
    } catch (error) {
      if (error instanceof ApiClientError && [400, 401, 403, 422].includes(error.status)) {
        onNotice({type: 'danger', message: error.message});
      } else if (await load()) {
        onNotice({type: 'warning', message: 'The change could not be confirmed. Current permissions were reloaded.'});
      } else {
        onNotice({type: 'warning', message: 'The change could not be confirmed. Reload Permission Settings to review current access.'});
      }
    } finally {
      setSaving(false);
    }
  };

  const updateRolePermission = (roleName: UserRole, permissionKey: PermissionKey, enabled: boolean) =>
    changePermission(async () => {
      const saved = await adminService.setRolePermission(roleName, permissionKey, enabled);
      setConfig(current => current ? {
        ...current,
        rolePermissions: [
          ...current.rolePermissions.filter(setting => setting.roleName !== roleName || setting.permissionKey !== permissionKey),
          saved,
        ],
      } : current);
    }, `${permissionKey} was ${enabled ? 'enabled' : 'disabled'} for ${roleName}.`);

  const grantPermission = () => {
    if (!selectedUser || !selectedPermission) return;
    return changePermission(async () => {
      const grant = await adminService.grantUserPermission(selectedUser.id, selectedPermission);
      setConfig(current => current ? {
        ...current,
        userGrants: [grant, ...current.userGrants.filter(item => item.id !== grant.id)],
      } : current);
    }, `${selectedPermission} was granted to ${selectedUser.displayName}.`);
  };

  const revokeGrant = (grant: UserPermissionGrant) =>
    changePermission(async () => {
      await adminService.deleteUserPermissionGrant(grant.id);
      setConfig(current => current ? {
        ...current,
        userGrants: current.userGrants.filter(item => item.id !== grant.id),
      } : current);
    }, `${grant.permissionKey} was removed from ${grant.displayName || grant.userName || 'the user'}.`);

  const reloadOrganizationAuditGrants = async () => {
    const config = await adminService.getOrganizationAuditGrantConfig();
    setOrganizationAuditConfig(config);
    setPreviewVersion(version => version + 1);
    setOrganizationAuditUserId(current => config.eligibleUsers.some(user => user.id === current)
      ? current
      : config.eligibleUsers[0]?.id || '');
  };

  const grantOrganizationAudit = async () => {
    if (!organizationAuditUserId) return;
    setSaving(true);
    setOrganizationAuditError('');
    try {
      await adminService.grantOrganizationAuditAccess(organizationAuditUserId);
      await reloadOrganizationAuditGrants();
      onNotice({type: 'success', message: 'Organization audit access was designated. The user will receive the updated access on their next sign-in.'});
    } catch (error) {
      setOrganizationAuditError(error instanceof Error ? error.message : 'Organization audit access could not be granted.');
    } finally {
      setSaving(false);
    }
  };

  const revokeOrganizationAudit = async (grantId: string) => {
    setSaving(true);
    setOrganizationAuditError('');
    try {
      await adminService.revokeOrganizationAuditAccess(grantId);
      await reloadOrganizationAuditGrants();
      onNotice({type: 'success', message: 'Organization audit access was revoked.'});
    } catch (error) {
      setOrganizationAuditError(error instanceof Error ? error.message : 'Organization audit access could not be revoked.');
    } finally {
      setSaving(false);
    }
  };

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
    <div className="bg-white border border-border-light rounded-3xl p-8 shadow-sm space-y-8">
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-5 border-b border-slate-100 pb-6">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-2xl bg-slate-900 text-white flex items-center justify-center">
            <ShieldCheck size={22} />
          </div>
          <div>
            <h3 className="text-lg font-bold text-heading">Permission Settings</h3>
            <p className="text-xs text-body/60 font-medium mt-1 max-w-2xl">
              Configure role defaults and grant extra user access without code changes. Protected core permissions stay locked to prevent accidental security drift.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {moduleOptions.map(module => (
            <button
              key={module}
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
        <p className="mb-3 text-[10px] font-bold uppercase tracking-widest text-slate-400">Role Permission Matrix</p>
      <div role="region" aria-label="Role permission matrix" tabIndex={0} className="max-h-[640px] overflow-auto rounded-2xl border border-slate-100">
        <table className="w-full min-w-[1120px] text-left">
          <thead className="sticky top-0 z-10 bg-slate-50">
            <tr>
              <th className="sticky left-0 z-20 w-[360px] bg-slate-50 px-5 py-3 text-[10px] font-bold uppercase tracking-widest text-slate-400">Permission</th>
              {SYSTEM_ROLES.map(role => (
                <th key={role} className="w-[120px] px-3 py-3 text-center text-[10px] font-bold uppercase tracking-widest text-slate-400">{role}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {visiblePermissions.map(permission => (
              <tr key={permission.key} className="align-top">
                <td className="sticky left-0 z-[1] bg-white px-5 py-4 shadow-[1px_0_0_0_rgba(226,232,240,0.75)]">
                  <div className="flex items-start gap-3">
                    {permission.protected ? <Lock size={14} className="mt-0.5 text-primary" /> : <SlidersHorizontal size={14} className="mt-0.5 text-slate-300" />}
                    <div>
                      <p className="text-xs font-bold text-heading">{permission.label}</p>
                      <p className="text-[10px] font-mono text-primary mt-1">{permission.key}</p>
                      <p className="text-[10px] text-slate-500 font-medium leading-relaxed mt-1 max-w-lg">{permission.description}</p>
                    </div>
                  </div>
                </td>
                {SYSTEM_ROLES.map(role => {
                  const checked = isRolePermissionEnabled(role, permission.key);
                  const locked = isLocked(role, permission.key);
                  return (
                    <td key={role} className="px-3 py-4 text-center">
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
          {!getOrganizationScope() && <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">Select a verified organization and legal entity before managing organization auditors.</p>}
          {organizationAuditError && <p className="rounded-xl bg-rose-50 p-3 text-xs text-rose-700" role="alert">{organizationAuditError}</p>}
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
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs outline-none focus:ring-2 focus:ring-primary/20"
                >
                  {organizationAuditConfig.eligibleUsers.length === 0 && <option value="">No eligible active users</option>}
                  {organizationAuditConfig.eligibleUsers.map(user => (
                    <option key={user.id} value={user.id}>{user.displayName} · {user.roles.join(', ')}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void grantOrganizationAudit()}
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
                      onClick={() => void revokeOrganizationAudit(grant.id)}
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

      <div className="grid grid-cols-1 xl:grid-cols-[360px_1fr] gap-6">
        <div className="rounded-2xl border border-slate-100 bg-slate-50 p-5 space-y-4">
          <div>
            <h4 className="text-sm font-bold text-heading">User Exceptions</h4>
            <p className="text-[10px] text-slate-500 font-medium mt-1">Additive grants only. Baseline role permissions are not removed per user in this version.</p>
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
            {filteredUsers.slice(0, 50).map(user => (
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
                <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2 min-w-[320px]">
                  <select
                    aria-label="Extra permission to grant"
                    value={selectedPermission}
                    onChange={(event) => setSelectedPermission(event.target.value)}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs outline-none focus:ring-2 focus:ring-primary/20"
                  >
                    {PERMISSION_DEFINITIONS.filter(permission => permission.key !== 'audit.organization.view').map(permission => (
                      <option key={permission.key} value={permission.key}>{permission.label}</option>
                    ))}
                  </select>
                  <button
                    onClick={grantPermission}
                    disabled={saving}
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
                      <div key={grant.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2.5">
                        <div>
                          <p className="text-xs font-bold text-heading">{PERMISSION_DEFINITIONS.find(permission => permission.key === grant.permissionKey)?.label || grant.permissionKey}</p>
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

                <section aria-labelledby="permission-access-preview">
                  <h5 id="permission-access-preview" className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-3">Access Preview</h5>
                  {selectedUser.status !== 'Active' ? (
                    <p className="text-xs text-slate-500">This account is inactive.</p>
                  ) : !previewRole ? (
                    <p className="text-xs text-slate-500">No directly assigned roles. Entra group roles are resolved at sign-in.</p>
                  ) : (
                    <>
                      <label className="block mb-3 text-xs font-semibold text-heading">
                        Active role to preview
                        <select
                          value={previewRole}
                          onChange={event => setSelectedPreviewRole(event.target.value as UserRole)}
                          className="mt-1 block w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                        >
                          {selectedUser.roles.map(role => <option key={role} value={role}>{role}</option>)}
                        </select>
                      </label>
                      {currentPreview?.error ? (
                        <div className="space-y-2">
                          <p role="alert" className="text-xs text-danger">{currentPreview.error}</p>
                          <button type="button" className="btn-secondary px-3 py-2 text-xs"
                            onClick={() => setPreviewVersion(version => version + 1)}>Retry preview</button>
                        </div>
                      ) : !currentPreview?.keys ? (
                        <p role="status" className="text-xs text-slate-500">Loading effective permissions…</p>
                      ) : currentPreview.keys.length === 0 ? (
                        <p className="text-xs text-slate-500">This role has no effective permissions for this account.</p>
                      ) : (
                        <ul className="max-h-72 overflow-y-auto rounded-xl border border-slate-100 divide-y divide-slate-100">
                          {currentPreview.keys.map(key => {
                            const permission = config.permissions.find(definition => definition.key === key);
                            return <li key={key} className="px-3 py-2.5">
                              <p className="text-xs font-bold text-heading">{permission?.label ?? key}</p>
                              <p className="text-[10px] font-mono text-slate-500">{key}</p>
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
