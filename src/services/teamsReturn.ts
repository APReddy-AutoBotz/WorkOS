// Keep navigation hints in this tab. Never accept a return URL or forward a
// query, record identifier or scope to the provider. Teams has its own opaque ID.
const key = 'personal-teams-review';
const workspaceKey = 'sign-in-workspace';
const lifetime = 15 * 60_000;
const workspaces = new Map([
  ['commercial', '/commercial-drafting'],
  ['worklog', '/timesheets'],
  ['review', '/timesheets/approval'],
  ['inbox', '/approvals'],
  ['reports', '/reports/center'],
  ['quality', '/reports/data-quality'],
]);

export function workspaceForSignIn(pathname: string) {
  for (const [name, path] of workspaces) if (path === pathname) return name;
  return null;
}

export function isSignInWorkspace(value: unknown): value is string {
  return typeof value === 'string' && workspaces.has(value);
}
export function reviewId(search: string) {
  const id = new URLSearchParams(search).get('teamsPreview');
  return id && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) ? id : null;
}

export const reviewPath = (id: string | null) => id ? '/timesheets?teamsPreview='+id : '/';

export function rememberSignInDestination(workspace?: unknown) {
  const id = reviewId(window.location.search);
  try {
    sessionStorage.removeItem(key);
    sessionStorage.removeItem(workspaceKey);
    const expires = Date.now() + lifetime;
    if (id) sessionStorage.setItem(key, JSON.stringify({id, expires}));
    else if (isSignInWorkspace(workspace)) sessionStorage.setItem(workspaceKey, JSON.stringify({workspace, expires}));
  } catch { /* Allow sign-in even when the browser blocks tab storage. */ }
}

export function takeSignInDestination() {
  try {
    const value = sessionStorage.getItem(key);
    const destination = sessionStorage.getItem(workspaceKey);
    sessionStorage.removeItem(key);
    sessionStorage.removeItem(workspaceKey);
    if (value) {
      const {id,expires} = JSON.parse(value);
      if (typeof id === 'string' && Number.isFinite(expires) && expires > Date.now())
        return reviewPath(reviewId('?teamsPreview='+encodeURIComponent(id)));
    } else if (destination) {
      const {workspace, expires} = JSON.parse(destination);
      const now = Date.now();
      if (isSignInWorkspace(workspace) && Number.isFinite(expires) && expires > now && expires <= now + lifetime)
        return workspaces.get(workspace) ?? '/';
    }
  } catch { /* A missing handoff never prevents sign-in. */ }
  return '/';
}
