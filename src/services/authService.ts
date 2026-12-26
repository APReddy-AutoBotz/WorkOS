/**
 * authService.ts — Dual-mode authentication.
 * API mode: calls POST /api/auth/login, stores token in sessionStorage.
 * Demo mode: validates against localStorage accounts (SHA-256, existing behavior).
 */
import { UserAccount, UserRole, UserSession, CountryDirector, UserPermissionGrant, RolePermissionSetting } from '../types';
import { DataStorage, STORAGE_KEYS } from './storage';
import { checkBackend, storeToken, clearToken, getToken, getOrganizationScope, clearOrganizationScope, getApiHeaders, resetBackendCheck, isDemoFallbackAllowed } from './apiClient';
import { getDefaultPermissionsForRole, getEffectivePermissions } from './permissions';

const SESSION_KEY = 'workos_session';
let authGeneration = 0;
const LOGOUT_NOTICE = 'workos:check-session';

// No account data, session identifiers or credentials travel between tabs.
// This is only a hint. The server checks each tab's own bearer independently.
function announceLogout() {
  try {
    localStorage.setItem(LOGOUT_NOTICE, 'signed-out');
    localStorage.removeItem(LOGOUT_NOTICE);
  } catch { /* Storage may be disabled. The server result still stands. */ }
}

export function watchSessionEnd(onExpired: () => void) {
  let pending: AbortController | undefined;
  const check = async () => {
    pending?.abort();
    const token = getToken();
    if (!token) return;
    const generation = authGeneration;
    const user = sessionStorage.getItem(SESSION_KEY);
    const scope = getOrganizationScope();
    const controller = new AbortController();
    pending = controller;
    const timer = setTimeout(() => controller.abort(), 12_000);
    let response: Response;
    try {
      response = await fetch('/api/auth/organization-scopes', {
        credentials: 'omit', cache: 'no-store', redirect: 'error',
        headers: { Authorization: 'Bearer ' + token }, signal: controller.signal,
      });
    } catch {
      // An unavailable check cannot establish that this session ended.
      return;
    } finally {
      clearTimeout(timer);
      if (pending === controller) pending = undefined;
    }
    // A notice never grants access or replaces the workspace selection.
    if (response.status !== 401 || controller.signal.aborted || generation !== authGeneration
        || token !== getToken() || user !== sessionStorage.getItem(SESSION_KEY)) return;
    const selected = getOrganizationScope();
    if (selected?.organizationId !== scope?.organizationId ||
        selected?.legalEntityId !== scope?.legalEntityId) return;
    authGeneration++;
    clearToken();
    resetBackendCheck();
    onExpired();
  };
  const notice = (event: StorageEvent) => {
    if (event.key === LOGOUT_NOTICE && event.newValue === 'signed-out') void check();
  };
  const restored = (event: PageTransitionEvent) => {
    if (event.persisted) void check();
  };
  window.addEventListener('storage', notice);
  window.addEventListener('pageshow', restored);
  return () => {
    pending?.abort();
    window.removeEventListener('storage', notice);
    window.removeEventListener('pageshow', restored);
  };
}

// ─── SHA-256 helper (demo mode only) ─────────────────────────────────────────
const sha256 = async (value: string) => {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
};

const normalize = (v: string) => v.trim().toLowerCase();

const findAccount = (identifier: string): UserAccount | undefined => {
  const lookup = normalize(identifier);
  const accounts = DataStorage.get<UserAccount[]>(STORAGE_KEYS.USER_ACCOUNTS, []);
  return accounts.find(a =>
    normalize(a.userName) === lookup ||
    normalize(a.email) === lookup ||
    normalize(a.employeeId) === lookup
  );
};

const buildSession = (account: UserAccount, role: UserRole): UserSession => {
  const roleSettings = DataStorage.get<RolePermissionSetting[]>(STORAGE_KEYS.PERMISSION_ROLE_SETTINGS, []);
  const configuredPermissions = roleSettings.length > 0
    ? roleSettings
      .filter(setting => setting.roleName === role && setting.enabled)
      .map(setting => setting.permissionKey)
    : getDefaultPermissionsForRole(role);
  const session: UserSession = {
    id: account.employeeRecordId,
    userName: account.userName,
    employeeId: account.employeeId,
    name: account.displayName,
    email: account.email,
    role,
    availableRoles: account.roles,
    permissions: getEffectivePermissions({
      id: account.employeeRecordId,
      employeeId: account.employeeId,
      role,
      permissions: configuredPermissions,
      permissionRole: role,
    }, DataStorage.get<UserPermissionGrant[]>(STORAGE_KEYS.PERMISSION_USER_GRANTS, [])),
    permissionRole: role,
    lastLogin: new Date().toISOString(),
  };
  if (role === 'CountryDirector') {
    const directors = DataStorage.get<CountryDirector[]>(STORAGE_KEYS.CDS, []);
    const cd = directors.find(d => d.name === account.displayName);
    if (cd) session.cdId = cd.id;
  }
  return session;
};

type ApiLoginResponse = {
  id: string;
  username: string;
  employeeId: string;
  employeeRecordId?: string;
  countryDirectorId?: string;
  email: string;
  name?: string;
  roles: UserRole[];
  activeRole: UserRole;
  mustChangePassword?: boolean;
  permissions?: string[];
  permissionRole?: UserRole;
  token: string;
};

type EntraLoginConfig = {
  enabled: boolean;
  provider: string;
  startUrl: string;
  redirectUri?: string | null;
};

const buildApiSession = (data: ApiLoginResponse): UserSession => ({
  id: data.employeeRecordId || data.employeeId || data.id,
  userName: data.username,
  employeeId: data.employeeId,
  name: data.name || data.username,
  email: data.email,
  role: data.activeRole,
  availableRoles: data.roles,
  permissions: data.permissions,
  permissionRole: data.permissionRole || data.activeRole,
  cdId: data.countryDirectorId,
  mustChangePassword: data.mustChangePassword,
  lastLogin: new Date().toISOString(),
});

// ─── Session storage (works in both modes) ────────────────────────────────────
const saveSession = (session: UserSession) =>
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));

const loadSession = (): UserSession | null => {
  try {
    // API mode: sessionStorage
    const s = sessionStorage.getItem(SESSION_KEY);
    if (s) return JSON.parse(s) as UserSession;
    // Demo fallback: localStorage
    return DataStorage.get<UserSession | null>(STORAGE_KEYS.AUTH, null);
  } catch { return null; }
};

// ─── Public service ───────────────────────────────────────────────────────────
export const authService = {
  login: async (identifier: string, password = '', requestedRole?: UserRole): Promise<UserSession | null> => {
    const generation = ++authGeneration;
    let backendConnected = false;
    try {
      backendConnected = await checkBackend();
    } catch {
      return null;
    }

    if (generation !== authGeneration) return null;
    if (backendConnected) {
      // ── API mode ──
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ username: identifier, password, requestedRole }),
        });
        if (!res.ok) return null;
        const data = await res.json() as ApiLoginResponse;
        if (generation !== authGeneration) return null;
        const session = buildApiSession(data);
        clearToken();
        storeToken(data.token);
        saveSession(session);
        return session;
      } catch { return null; }
    }

    if (!isDemoFallbackAllowed()) return null;

    // ── Demo / localStorage mode ──
    DataStorage.ensureUserAccounts();
    const account = findAccount(identifier);
    if (!account || account.status !== 'Active') return null;
    const expectedHash = account.passwordHash.replace(/^sha256:/, '');
    const suppliedHash = await sha256(password);
    if (generation !== authGeneration) return null;
    if (suppliedHash !== expectedHash) return null;
    const role = requestedRole && account.roles.includes(requestedRole) ? requestedRole : account.primaryRole;
    const session = buildSession(account, role);
    DataStorage.set(STORAGE_KEYS.AUTH, session);
    saveSession(session);
    DataStorage.logAction(session.id, session.name, session.role, 'Login', 'Auth', `Logged in as ${role}`);
    return session;
  },

  getEntraLoginConfig: async (): Promise<EntraLoginConfig> => {
    try {
      if (!(await checkBackend())) return { enabled: false, provider: 'local', startUrl: '/api/auth/entra/start' };
      const res = await fetch('/api/auth/entra/config', { credentials: 'include' });
      if (!res.ok) return { enabled: false, provider: 'local', startUrl: '/api/auth/entra/start' };
      return await res.json() as EntraLoginConfig;
    } catch {
      return { enabled: false, provider: 'local', startUrl: '/api/auth/entra/start' };
    }
  },

  completeEntraLogin: async (signal: AbortSignal): Promise<'signed-in' | 'storage-unavailable' | null> => {
    const generation = ++authGeneration;
    try {
      resetBackendCheck();
      // A callback may follow an earlier session in the same browser tab. Do
      // not let that stale bearer token override the new Entra session cookie.
      try {
        clearToken();
        localStorage.removeItem(STORAGE_KEYS.AUTH);
      } catch {
        return 'storage-unavailable';
      }
      if (!(await checkBackend(signal))) return null;
      if (signal.aborted || generation !== authGeneration) return null;
      const res = await fetch('/api/auth/me', {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        signal,
      });
      if (!res.ok) return null;
      const data = await res.json() as ApiLoginResponse;
      if (signal.aborted || generation !== authGeneration) return null;
      const session = buildApiSession(data);
      try {
        storeToken(data.token);
        saveSession(session);
      } catch {
        // The small bearer can fit even when the profile exceeds the quota.
        // Roll back this synchronous pair before returning to the sign-in page.
        clearToken();
        return 'storage-unavailable';
      }
      return 'signed-in';
    } catch {
      return null;
    }
  },

  switchRole: async (role: UserRole): Promise<UserSession | null> => {
    const session = authService.getCurrentUser();
    if (!session || !session.availableRoles.includes(role)) return null;
    const generation = ++authGeneration;
    let backendConnected = false;
    try {
      backendConnected = await checkBackend();
    } catch {
      return null;
    }
    if (generation !== authGeneration) return null;
    if (backendConnected) {
      try {
        const res = await fetch('/api/auth/switch-role', {
          method: 'POST',
          headers: getApiHeaders(),
          credentials: 'include',
          body: JSON.stringify({ role }),
        });
        if (!res.ok) return null;
        const data = await res.json() as ApiLoginResponse;
        const next = buildApiSession(data);
        if (generation !== authGeneration) return null;
        storeToken(data.token);
        saveSession(next);
        return next;
      } catch {
        return null;
      }
    }

    if (!isDemoFallbackAllowed()) return null;

    const next = { ...session, role };
    if (generation !== authGeneration) return null;
    if (role === 'CountryDirector') {
      const directors = DataStorage.get<CountryDirector[]>(STORAGE_KEYS.CDS, []);
      const cd = directors.find(d => d.name === session.name);
      next.cdId = cd?.id;
    } else {
      delete next.cdId;
    }
    saveSession(next);
    DataStorage.set(STORAGE_KEYS.AUTH, next);
    return next;
  },

  logout: async () => {
    authGeneration++;
    const session = authService.getCurrentUser();
    const token = getToken();
    // Clear device authority before any network wait, including offline logout.
    clearToken();
    clearOrganizationScope();
    resetBackendCheck();
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(STORAGE_KEYS.AUTH);
    try {
      if (session) DataStorage.logAction(session.id, session.name, session.role, 'Logout', 'Auth', 'Signed out on this device');
    } catch { /* A local diagnostic failure must not retain device credentials. */ }
    try {
      const response = await fetch('/api/auth/logout', {method: 'POST', credentials: 'include', keepalive: true,
        headers: token ? {Authorization: `Bearer ${token}`} : {}, signal: AbortSignal.timeout(5000)});
      const result = await response.json();
      const serverRevoked = response.ok && result.status === 'ok';
        if (serverRevoked) announceLogout();
        return {serverRevoked};
    } catch {
      return {serverRevoked: !token && isDemoFallbackAllowed()};
    }
  },

  getCurrentUser: (): UserSession | null => loadSession(),

  // Read only this tab's effective permissions. /me can set a session cookie, so
  // use the existing bearer alone and never rotate credentials during this read.
  refreshAccess: async (signal: AbortSignal): Promise<'updated' | 'expired' | 'changed' | 'unavailable'> => {
    const generation = authGeneration;
    const token = getToken();
    const original = sessionStorage.getItem(SESSION_KEY);
    const session = loadSession();
    const scope = getOrganizationScope();
    if (!token || !original || !session || session.mustChangePassword) return 'changed';
    const current = () => {
      const selected = getOrganizationScope();
      return !signal.aborted && generation === authGeneration && token === getToken() &&
        original === sessionStorage.getItem(SESSION_KEY) &&
        scope?.organizationId === selected?.organizationId && scope?.legalEntityId === selected?.legalEntityId;
    };
    try {
      const response = await fetch('/api/auth/me', {
        headers: {Authorization: `Bearer ${token}`}, credentials: 'omit', cache: 'no-store', redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      });
      if (!current()) return 'changed';
      if (response.status === 401) {
        clearToken();
        sessionStorage.removeItem(SESSION_KEY);
        return 'expired';
      }
      if (!response.ok) return 'unavailable';
      const data = await response.json() as ApiLoginResponse;
      if (!current()) return 'changed';
      if (!data || !data.id || !data.username || data.username !== session.userName ||
          (data.employeeRecordId || data.employeeId || data.id) !== session.id ||
          data.employeeId !== session.employeeId || data.activeRole !== session.role ||
          data.permissionRole !== session.role || !Array.isArray(data.roles) || !data.roles.includes(session.role) ||
          data.mustChangePassword !== false) return 'changed';
      if (!Array.isArray(data.permissions) || !data.permissions.every(key => typeof key === 'string' && key.trim() === key && key.length > 0) ||
          new Set(data.permissions).size !== data.permissions.length) return 'unavailable';
      saveSession({...session, permissions: data.permissions, permissionRole: session.role});
      return 'updated';
    } catch {
      return current() ? 'unavailable' : 'changed';
    }
  },

  refreshSession: async (): Promise<UserSession | null> => {
    const generation = authGeneration;
    const token = getToken();
    const session = authService.getCurrentUser();
    if (!session) return null;
    let backendConnected = false;
    try {
      backendConnected = await checkBackend();
    } catch {
      return null;
    }
    if (generation !== authGeneration || token !== getToken()) return null;
    if (backendConnected) {
      try {
        const res = await fetch('/api/auth/me', {
          method: 'GET',
          headers: getApiHeaders(),
          credentials: 'include',
        });
        if (!res.ok) return null;
        const data = await res.json() as ApiLoginResponse;
        if (generation !== authGeneration || token !== getToken()) return null;
        const next = buildApiSession(data);
        storeToken(data.token);
        saveSession(next);
        return next;
      } catch {
        return null;
      }
    }

    if (!isDemoFallbackAllowed()) return null;
    if (generation !== authGeneration) return null;
    DataStorage.ensureUserAccounts();
    const account = findAccount(session.userName);
    if (!account || account.status !== 'Active') return null;
    const role = account.roles.includes(session.role) ? session.role : account.primaryRole;
    const next = buildSession(account, role);
    DataStorage.set(STORAGE_KEYS.AUTH, next);
    saveSession(next);
    return next;
  },

  isAuthenticated: (): boolean => !!authService.getCurrentUser(),

  hasRole: (roles: UserRole[]): boolean => {
    const user = authService.getCurrentUser();
    return !!user && roles.includes(user.role);
  },

  getAccountByIdentifier: (identifier: string): UserAccount | undefined => {
    DataStorage.ensureUserAccounts();
    return findAccount(identifier);
  },

  changePassword: async (currentPassword: string, newPassword: string): Promise<boolean> => {
    const generation = authGeneration;
    let backendConnected = false;
    try {
      backendConnected = await checkBackend();
    } catch {
      return false;
    }
    if (generation !== authGeneration) return false;
    if (backendConnected) {
      try {
        const res = await fetch('/api/auth/change-password', {
          method: 'POST',
          headers: getApiHeaders(),
          credentials: 'include',
          body: JSON.stringify({ currentPassword, newPassword }),
        });
        if (!res.ok) return false;
        if (generation !== authGeneration) return false;
        const session = authService.getCurrentUser();
        if (session) {
          const next = { ...session, mustChangePassword: false };
          saveSession(next);
          DataStorage.set(STORAGE_KEYS.AUTH, next);
        }
        return true;
      } catch {
        return false;
      }
    }

    if (!isDemoFallbackAllowed()) return false;
    DataStorage.ensureUserAccounts();
    const session = authService.getCurrentUser();
    if (!session) return false;
    const account = findAccount(session.userName);
    if (!account || account.status !== 'Active') return false;
    const expectedHash = account.passwordHash.replace(/^sha256:/, '');
    const suppliedHash = await sha256(currentPassword);
    if (suppliedHash !== expectedHash) return false;
    const accounts = DataStorage.get<UserAccount[]>(STORAGE_KEYS.USER_ACCOUNTS, []);
    const nextHash = `sha256:${await sha256(newPassword)}`;
    if (generation !== authGeneration) return false;
    DataStorage.set(STORAGE_KEYS.USER_ACCOUNTS, accounts.map(item =>
      item.id === account.id ? { ...item, passwordHash: nextHash, mustChangePassword: false } : item
    ));
    const nextSession = { ...session, mustChangePassword: false };
    saveSession(nextSession);
    DataStorage.set(STORAGE_KEYS.AUTH, nextSession);
    DataStorage.logAction(session.id, session.name, session.role, 'Change Password', 'Auth', 'Changed own password');
    return true;
  },
};
