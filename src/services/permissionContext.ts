import { authService } from './authService';
import { api, ApiClientError, clearToken, getOrganizationScope, getToken } from './apiClient';
import { getEffectivePermissions } from './permissions';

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
