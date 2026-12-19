// Only the opaque preview ID may cross the Entra sign-in round trip. Never accept a return URL.
const key = 'personal-teams-review';
export function reviewId(search: string) {
  const id = new URLSearchParams(search).get('teamsPreview');
  return id && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) ? id : null;
}

export const reviewPath = (id: string | null) => id ? '/timesheets?teamsPreview='+id : '/';

export function rememberReview() {
  const id = reviewId(window.location.search);
  try {
    sessionStorage.removeItem(key);
    if (id) sessionStorage.setItem(key,JSON.stringify({id,expires:Date.now()+15*60000}));
  } catch { /* Allow sign-in even when the browser blocks tab storage. */ }
}

export function takeReview() {
  try {
    const value = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    if (value) {
      const {id,expires} = JSON.parse(value);
      if (typeof id === 'string' && Number.isFinite(expires) && expires > Date.now())
        return reviewPath(reviewId('?teamsPreview='+encodeURIComponent(id)));
    }
  } catch { /* A missing handoff never prevents sign-in. */ }
  return '/';
}
