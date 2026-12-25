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

function isSignInWorkspace(value: unknown): value is string {
  return typeof value === 'string' && workspaces.has(value);
}

// Only carry a previously validated name and the original deadline across a
// failed callback. Browser history is not trusted and may outlive this hint.
function unexpiredHint(value: unknown) {
  if (!value || typeof value !== 'object' || !('workspace' in value) || !('expires' in value)) return null;
  const {workspace, expires} = value;
  const now = Date.now();
  if (!isSignInWorkspace(workspace) || typeof expires !== 'number' ||
      !Number.isFinite(expires) || expires <= now || expires > now + lifetime) return null;
  return {workspace, expires};
}

export function hasSignInWorkspace(value: unknown) {
  return isSignInWorkspace(value) || Boolean(unexpiredHint(value));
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
    else {
      const hint = isSignInWorkspace(workspace) ? {workspace, expires} : unexpiredHint(workspace);
      if (hint) sessionStorage.setItem(workspaceKey, JSON.stringify(hint));
    }
  } catch { /* Allow sign-in even when the browser blocks tab storage. */ }
}

function consumeDestination() {
  try {
    const value = sessionStorage.getItem(key);
    const destination = sessionStorage.getItem(workspaceKey);
    sessionStorage.removeItem(key);
    sessionStorage.removeItem(workspaceKey);
    if (value) {
      const {id, expires} = JSON.parse(value);
      if (typeof id === 'string' && Number.isFinite(expires) && expires > Date.now())
        return {review: reviewId('?teamsPreview='+encodeURIComponent(id))};
    } else if (destination) {
      return {hint: unexpiredHint(JSON.parse(destination))};
    }
  } catch { /* A missing handoff never prevents sign-in. */ }
  return null;
}

export function takeRetryWorkspace() {
  // Teams review links are single-use. Never carry their identifier to login.
  return consumeDestination()?.hint ?? null;
}

export function takeSignInDestination() {
  const target = consumeDestination();
  if (target?.review) return reviewPath(target.review);
  return target?.hint ? workspaces.get(target.hint.workspace) ?? '/' : '/';
}
