import { authService } from './authService';
import { api, ApiClientError, clearToken, getOrganizationScope, getToken } from './apiClient';
import { getEffectivePermissions } from './permissions';
import type { PermissionKey, UserRole } from '../types';

const currentActor = () => {
  const user = authService.getCurrentUser();
  return user && JSON.stringify([
    user.id, user.userName, user.employeeId, user.role, user.permissionRole, [...getEffectivePermissions(user)].sort(),
  ]);
};

export function capturePermissionContext(active = () => true) {
  const scope = getOrganizationScope();
  const token = getToken();
  const actor = currentActor();
  const isCurrent = () => {
    const now = getOrganizationScope();
    return active() && !!actor && actor === currentActor() && token === getToken() &&
      scope?.organizationId === now?.organizationId && scope?.legalEntityId === now?.legalEntityId;
  };
  return { scope, token, isCurrent };
}

export type PermissionContext = ReturnType<typeof capturePermissionContext>;

export function permissionRequest<T>(context: PermissionContext, method: string, path: string, body?: unknown) {
  return administrationRequest<T>(context, method, '/api/permissions/' + path, body);
}

export async function requestPermissionPreview(context: PermissionContext, userId: string, role: UserRole, registry: readonly PermissionKey[] | undefined): Promise<PermissionKey[]> {
  const result = await permissionRequest<Record<string,unknown>>(
    context, 'GET', 'users/' + encodeURIComponent(userId) + '/preview?' + new URLSearchParams({role}),
  );
  const registered = new Set(registry);
  const known = (key: unknown): key is PermissionKey => typeof key === 'string' && key.length > 0 && registered.has(key);
  if (!registered.size || !context.scope || !result || result.userId !== userId || result.role !== role ||
      result.organizationId !== context.scope.organizationId || result.legalEntityId !== context.scope.legalEntityId ||
      !Array.isArray(result.permissions) || !result.permissions.every(known) ||
      new Set(result.permissions).size !== result.permissions.length) {
    throw new Error('Access preview could not be verified. Check the selected account, role and scope.');
  }
  return result.permissions;
}

export async function administrationRequest<T>(context: PermissionContext, method: string, path: string, body?: unknown) {
  const assertCurrent = () => {
    if (!context.isCurrent()) throw new Error('Administration scope changed. Reload to review access.');
  };
  assertCurrent();
  try {
    const value = await api.requestWithContext<T>(method, path, body, context);
    assertCurrent();
    return value;
  } catch (error) {
    if (error instanceof ApiClientError && error.status === 401 && context.isCurrent()) {
      clearToken();
      if (window.location.pathname !== '/login') window.location.href = '/login';
    }
    throw error;
  }
}
