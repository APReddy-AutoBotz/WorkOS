import {createHash} from 'node:crypto';
import {publicPalette} from '../../../shared/brand-colors.mjs';

// Keep the callback document self-contained. Its URL may contain single-use
// provider parameters, so never fetch assets, echo the URL or forward a referrer.
const styles = `
  * { box-sizing: border-box }
  body { margin: 0; padding: 1rem; min-height: 100dvh; display: grid; place-items: center;
    background: color-mix(in srgb, ${publicPalette.heading} 4%, white);
    color: ${publicPalette.heading}; font: 1rem/1.55 system-ui, sans-serif }
  main { width: min(100%, 29rem); min-width: 0; overflow-wrap: anywhere; background: white;
    padding: clamp(1.25rem, 5vw, 2.5rem); border-radius: 1rem; box-shadow: 0 6px 30px #0001 }
  strong { color: ${publicPalette.primary} }
  h1 { font-size: 1.8rem; letter-spacing: -.025em; line-height: 1.2; margin: .5rem 0 1rem }
  a { display: inline-block; padding: .75rem 1.25rem; margin-top: .5rem; border-radius: .6rem;
    font-weight: 600; background: ${publicPalette.heading}; color: white; text-decoration: none }
  a:hover { text-decoration: underline }
  a:focus-visible { outline: 3px solid ${publicPalette.primary}; outline-offset: 4px }
`;
const styleHash = createHash('sha256').update(styles).digest('base64');

function waitLabel(seconds) {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return [minutes && `${minutes} minute${minutes === 1 ? '' : 's'}`,
    rest && `${rest} second${rest === 1 ? '' : 's'}`].filter(Boolean).join(' and ');
}

export function sendLoginDenial(req, res, callback, status, retryAfter) {
  const limited = status === 429;
  res.status(status);
  res.set('Retry-After', String(retryAfter));
  res.set('Cache-Control', 'no-store');
  if (callback) res.vary('Accept, Sec-Fetch-Mode, Sec-Fetch-Dest');
  if (!callback || req.get('Sec-Fetch-Mode') !== 'navigate' || req.get('Sec-Fetch-Dest') !== 'document'
    || req.accepts('json', 'html') !== 'html') {
    return res.json({error: limited ? 'Too many login attempts. Please try again later.'
      : 'Authentication protection is temporarily unavailable. Please try again later.'});
  }

  res.set('Referrer-Policy', 'no-referrer');
  res.set('Content-Security-Policy', `default-src 'none'; style-src 'sha256-${styleHash}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`);
  const title = limited ? 'Sign-in paused' : 'Sign-in temporarily unavailable';
  const reason = limited ? 'There have been too many sign-in attempts from this network.'
    : 'We couldn’t complete the security check. If this continues, contact your administrator.';
  return res.type('html').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><style>${styles}</style></head>
<body><main><strong>Account access</strong><h1>${title}</h1>
<p>${reason}</p>
<p>Wait <strong>${waitLabel(retryAfter)}</strong>, then start a new sign-in. Refreshing this page won’t sign you in.</p>
<a href="/login" rel="noreferrer">Back to sign-in</a></main></body></html>`);
}
