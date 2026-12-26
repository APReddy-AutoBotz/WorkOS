import {hasSignInWorkspace, rememberSignInDestination, takeRetryWorkspace} from '../services/teamsReturn';
import {useEffect, useRef, useState} from 'react';
import {useLocation, useNavigate} from 'react-router-dom';
import {ArrowRight, LockKeyhole, RefreshCw, ShieldCheck} from 'lucide-react';
import {productConfig} from '../config/productConfig';
import {resetBackendCheck} from '../services/apiClient';

const start = '/api/auth/entra/start';
const retryRedirects = new Set(['?error=access_denied', '?error=entra_start_failed', '?error=entra_callback_failed']);

const retryDelays = [3000, 8000, 16000];
type Check = 'ready' | 'gateway' | 'transient' | 'unavailable';
type Wait = {retry:number, phase:'backoff'|'gateway'|'final'};

// Match only complete redirects. Never display a provider's query text.
function signInNotice(search: string) {
  switch (search) {
    case '?error=entra_session_failed':
      return 'We couldn’t confirm your session.';
    case '?error=entra_session_timeout':
      return 'We couldn’t confirm your session in time.';
    case '?error=access_denied':
      return 'Sign-in was interrupted.';
    default:
      return 'Sign-in failed.';
  }
}

async function check(path:string, signal:AbortSignal, valid:(data:Record<string, unknown>)=>boolean):Promise<Check> {
  try {
    const response = await fetch(path,{signal,credentials:'omit',redirect:'error',cache:'no-store'});
    if (response.status === 502 || response.status === 504) return 'gateway';
    if (response.status !== 200) return 'unavailable';
    const data = await response.json();
    return data && valid(data) ? 'ready' : 'unavailable';
  } catch {
    return signal.aborted ? 'transient' : 'unavailable';
  }
}

async function availability(controller:AbortController):Promise<Check> {
  const {signal} = controller;
  // A refusal settles this pair. Only transient failures need the other result.
  const stopOnRefusal = (result:Check) => {
    if (result === 'unavailable') controller.abort();
    return result;
  };
  const checks = await Promise.all([
    check('/api/health/ready',signal,ready => ready.status === 'ready' && ready.identityProvider === 'available' &&
      ready.database === 'connected' && ready.migrations === 'current').then(stopOnRefusal),
    check('/api/auth/entra/config',signal,provider => provider.enabled === true && provider.provider === 'entra' &&
      provider.startUrl === start && provider.redirectUri === window.location.origin + '/api/auth/entra/callback').then(stopOnRefusal),
  ]);
  if (checks.includes('unavailable')) return 'unavailable';
  if (checks.every(result=>result==='gateway')) return 'gateway';
  return checks.every(result=>result==='ready') ? 'ready' : 'transient';
}

function ScheduleArtwork() {
  return (
    <svg aria-hidden="true" viewBox="0 0 580 310" className="w-full overflow-visible">
      <defs>
        <linearGradient id="bar" x1="0" x2="1" y1="0" y2="0">
          <stop stopColor="#63d8ef" stopOpacity=".65"/><stop offset="1" stopColor="#4da3da" stopOpacity=".25"/>
        </linearGradient>
        <pattern id="grid" width="56" height="42" patternUnits="userSpaceOnUse">
          <path d="M56 0H0V42" fill="none" stroke="#bceefb" strokeOpacity=".18"/>
        </pattern>
      </defs>
      <g transform="rotate(-9 290 155)">
        <rect x="-30" y="0" width="670" height="295" fill="url(#grid)"/>
        {[[4,86,144],[46,154,212],[88,288,177],[130,224,200],[172,108,148],[214,198,177],[256,348,148]].map(([y,x,w])=>
          <g key={y}>
            <rect x={x} y={y} width={w} height="32" rx="9" fill={y===130?'var(--color-primary)':'url(#bar)'} />
            <rect x={x+13} y={y+10} width="4" height="12" rx="2" fill="white" opacity=".85"/>
            <path d={`M${x+27} ${y+16}h${w*0.38}`} stroke="white" opacity=".48" strokeWidth="4" strokeLinecap="round"/>
          </g>)}
        <path d="M314 -16V311" stroke="white" strokeOpacity=".7" strokeDasharray="4 5"/>
        <circle cx="314" cy="146" r="22" fill="white" opacity=".18"/>
        <circle cx="314" cy="146" r="12" fill="white"/>
        <path d="M309 146l3 3 7-7" fill="none" stroke="var(--color-heading)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
      </g>
    </svg>
  );
}

export function ProductionLogin({onReady}:{onReady:()=>void}) {
  const {search, state: workspace} = useLocation();
  const navigate = useNavigate();
  const query = new URLSearchParams(search);
  const hasError = query.has('error');
  useEffect(() => {
    // A server redirect skips EntraLoginComplete. Consume the one-use handoff
    // here too. The URL never supplies a destination or a fresh deadline.
    if (!hasError || workspace != null) return;
    const hint = takeRetryWorkspace();
    if (hint && retryRedirects.has(search)) {
      navigate('/login' + search, {replace:true, state:hint});
    }
  }, [hasError, navigate, search, workspace]);
  const [attempt,retry] = useState(0);
  const [state,setState] = useState<'checking'|'ready'|'unavailable'|Wait>('checking');
  const checkNow = useRef<(() => void) | null>(null);
  const focusResult = useRef(false);
  const continueLink = useRef<HTMLAnchorElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const checkButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!focusResult.current || state==='checking') return;
    const target=continueLink.current ?? retryButton.current ?? checkButton.current;
    if (!target) return;
    focusResult.current=false;
    if (document.activeElement===document.body) target.focus();
  },[state]);
  useEffect(() => {
    const started = performance.now();
    let current = true;
    let timer:number;
    let controller:AbortController;
    async function probe(index:number, last=false) {
      controller = new AbortController();
      timer = window.setTimeout(()=>controller.abort(),8000);
      const result = await availability(controller);
      if (!current) return;
      window.clearTimeout(timer);
      if (result==='ready' || result==='unavailable' || last) {
        setState(result === 'ready' ? 'ready' : 'unavailable');
        if (result === 'ready') onReady();
        return;
      }
      if (index < retryDelays.length) {
        setState({retry:index+1,phase:'backoff'});
        // Count slow responses towards a 36s fourth check, keeping the usual backoff for fast failures.
        const delay = index === retryDelays.length - 1
          ? Math.min(retryDelays[index], Math.max(3000, 36000 - (performance.now() - started)))
          : retryDelays[index];
        timer = window.setTimeout(()=>void probe(index + 1),delay);
        return;
      }
      // Only two fast gateway errors leave a long gap before the one-minute check.
      // Keep at least eight seconds before the extra pair and never repeat it.
      const elapsed=performance.now()-started;
      const intermediate=index===retryDelays.length && result==='gateway' && elapsed<=33000;
      const runNext = () => {
        if (!current || checkNow.current !== runNext) return;
        if (document.activeElement===checkButton.current) focusResult.current=true;
        checkNow.current=null;
        window.clearTimeout(timer);
        setState('checking');
        void probe(index+1,!intermediate);
      };
      checkNow.current=runNext;
      setState({retry:index+1,phase:intermediate?'gateway':'final'});
      timer=window.setTimeout(runNext,Math.max(3000,(intermediate?41000:60000)-elapsed));
    }
    void probe(0);
    return () => { current=false; checkNow.current=null; window.clearTimeout(timer); controller.abort(); };
  },[attempt,onReady]);
  const action = 'flex min-h-13 w-full items-center justify-center gap-3 rounded-xl bg-heading px-5 py-3.5 text-center text-sm font-bold text-white hover:brightness-110 focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-primary';
  return (
    <main className="min-h-dvh grid bg-white lg:grid-cols-[1.04fr_1fr]">
      <aside aria-hidden="true" className="relative hidden overflow-hidden bg-slate-dark text-white lg:flex lg:flex-col lg:justify-center"
        style={{backgroundImage:'radial-gradient(ellipse at 80% 65%, #115976, transparent 54%),linear-gradient(135deg,#091c33,transparent)'}}>
        <div className="mx-auto w-full max-w-[680px]">
          <div className="px-[13%]">
            <p className="text-sm font-semibold text-sky-200">Project operations</p>
            <p className="mt-5 text-[clamp(2rem,3.5vw,3.6rem)] font-semibold tracking-tight leading-[1.13]">From work plans<br/>to approvals.</p>
          </div>
          <div className="mt-14"><ScheduleArtwork /></div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-col items-center justify-center px-6 py-12 sm:px-12">
        <section className="w-full max-w-[404px] [overflow-wrap:anywhere]" aria-labelledby="access-title">
          <div className="mb-14 flex items-center gap-3">
            <img src={productConfig.logoUrl} className="h-11 w-auto max-w-[45%] shrink-0 object-contain" alt=""/>
            <span className="min-w-0 text-2xl font-bold leading-tight tracking-tight text-heading [overflow-wrap:anywhere]">{productConfig.productName}</span>
          </div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">Sign in</p>
          <h1 id="access-title" className="mt-3 text-[2rem] leading-tight sm:text-4xl">Welcome back</h1>
          <p className="mb-8 mt-3 text-base leading-7">{hasSignInWorkspace(workspace)
            ? 'Sign in with your work account to continue to the requested workspace.'
            : `Use your work account to access ${productConfig.productName}.`}</p>
          {query.get('logout')==='unconfirmed' && <p className="mb-4 text-sm" role="alert">Signed out here. Server sign-out could not be confirmed.</p>}
          {hasError && state === 'ready' && (
            <div id="sign-in-notice" role="alert" className="mb-5 rounded-xl border-s-4 border-primary bg-primary-soft p-4 text-sm leading-6 text-heading">
              <p className="font-semibold">{signInNotice(search)}</p>
              <p className="mt-1">{search === '?error=access_denied'
                ? 'Try again or ask your administrator for access.'
                : 'Sign in again. If this keeps happening, contact your administrator.'}</p>
            </div>
          )}
          {state==='checking' && <p className="py-4 text-sm" role="status">Checking sign-in availability…</p>}
          {typeof state==='object' && <div className="rounded-xl border border-border-light bg-bg-secondary p-4">
            <div role="status">
              <p className="flex items-center gap-2 font-semibold text-heading">
                <RefreshCw size={17} className="shrink-0 text-primary motion-safe:animate-spin" aria-hidden="true"/>
                Connecting to your workspace
              </p>
              <p className="mt-2 text-sm leading-6">{state.phase==='final'
                ? 'We’ll make one last check automatically. You can run it now instead.'
                : state.phase==='gateway'
                  ? 'We’ll check again shortly. If the service is still starting, we’ll try once more.'
                  : 'The service is taking longer to respond. We’ll check again automatically.'}</p>
              <p className="mt-2 text-sm font-semibold text-primary">Retry {state.retry}</p>
            </div>
            {state.phase!=='backoff' && <button ref={checkButton} type="button" className={action+' mt-4'} onClick={()=>{
              if (!checkNow.current) return;
              focusResult.current=true;
              checkNow.current();
            }}>
              <RefreshCw size={17} aria-hidden="true"/>Check now
            </button>}
          </div>}
          {state==='ready' && <a ref={continueLink} aria-describedby={hasError ? 'sign-in-notice' : undefined}
            onClick={()=>rememberSignInDestination(workspace)} href={start+'?returnTo=%2F'} className={action}>
            <LockKeyhole size={18} aria-hidden="true"/>Continue with Microsoft Entra<ArrowRight size={18} aria-hidden="true"/>
          </a>}
          {state==='unavailable' && <>
            <p role="alert" className="mb-5 rounded-xl bg-bg-secondary p-4 text-sm leading-6">Single sign-on is unavailable. Try again or contact your administrator.</p>
            <button type="button" ref={retryButton} onClick={()=>{focusResult.current=true;resetBackendCheck();setState('checking');retry(v=>v+1);}} className={action}>
              <RefreshCw size={17} aria-hidden="true"/>Try again
            </button>
          </>}
          <div className="mt-10 flex items-start gap-3 border-t border-border-light pt-6 text-sm leading-6">
            <ShieldCheck size={19} className="mt-0.5 shrink-0 text-heading" aria-hidden="true"/>
            <p>Your organization manages sign-in and determines which workspaces you can access.</p>
          </div>
        </section>
      </div>
    </main>
  );
}
