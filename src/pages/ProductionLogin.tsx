import {hasSignInWorkspace, rememberSignInDestination} from '../services/teamsReturn';
import {useEffect, useRef, useState} from 'react';
import {useLocation} from 'react-router-dom';
import {ArrowRight, LockKeyhole, RefreshCw, ShieldCheck} from 'lucide-react';
import {productConfig} from '../config/productConfig';
import {resetBackendCheck} from '../services/apiClient';

const start = '/api/auth/entra/start';

const retryDelays = [3000, 8000, 16000];
const finalRetry = retryDelays.length + 1;
type Check = 'ready' | 'transient' | 'unavailable';

async function check(path:string, signal:AbortSignal, valid:(data:Record<string, unknown>)=>boolean):Promise<Check> {
  try {
    const response = await fetch(path,{signal,credentials:'omit',redirect:'error',cache:'no-store'});
    if (response.status === 502 || response.status === 504) return 'transient';
    if (response.status !== 200) return 'unavailable';
    const data = await response.json();
    return data && valid(data) ? 'ready' : 'unavailable';
  } catch {
    return signal.aborted ? 'transient' : 'unavailable';
  }
}

// The callback needs tab storage and must also clear any previous local login.
// Probe only a disposable marker. Never copy session data between stores.
function canSaveSignIn(): boolean {
  try {
    void localStorage.length;
    const key = 'workos:sign-in-check:' + performance.now();
    if (sessionStorage.getItem(key) !== null) return false;
    sessionStorage.setItem(key, '1');
    try {
      return sessionStorage.getItem(key) === '1';
    } finally {
      sessionStorage.removeItem(key);
    }
  } catch {
    return false;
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
  return checks.includes('transient') ? 'transient' : 'ready';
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
  const query = new URLSearchParams(search);
  const [attempt,retry] = useState(0);
  const [state,setState] = useState<'checking'|'ready'|'unavailable'|'storage'|number>('checking');
  const checkNow = useRef<(() => void) | null>(null);
  const focusResult = useRef(false);
  const continueLink = useRef<HTMLAnchorElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!focusResult.current || (state !== 'ready' && state !== 'unavailable' && state !== 'storage')) return;
    focusResult.current=false;
    if (document.activeElement===document.body) (continueLink.current ?? retryButton.current)?.focus();
  },[state]);
  useEffect(() => {
    if ((attempt === 0 && search === '?storage=unavailable') || !canSaveSignIn()) {
      setState('storage');
      return;
    }
    const started = performance.now();
    let current = true;
    let timer:number;
    let controller:AbortController;
    async function probe(index:number) {
      controller = new AbortController();
      timer = window.setTimeout(()=>controller.abort(),8000);
      const result = await availability(controller);
      if (!current) return;
      window.clearTimeout(timer);
      // The host can take a minute to wake up. Storage may have filled during the wait.
      if (result === 'ready' && !canSaveSignIn()) {
        setState('storage');
        return;
      }
      if (result === 'transient' && index < retryDelays.length) {
        setState(index + 1);
        // Count slow responses towards a 36s fourth check, keeping the usual backoff for fast failures.
        const delay = index === retryDelays.length - 1
          ? Math.min(retryDelays[index], Math.max(3000, 36000 - (performance.now() - started)))
          : retryDelays[index];
        timer = window.setTimeout(()=>void probe(index + 1),delay);
        return;
      }
      if (result === 'transient' && index === retryDelays.length) {
        // Earlier timeouts count towards the minute. A manual check consumes the same last attempt.
        const finish = () => {
          if (!current || checkNow.current !== finish) return;
          checkNow.current=null;
          window.clearTimeout(timer);
          setState('checking');
          void probe(finalRetry);
        };
        checkNow.current=finish;
        setState(finalRetry);
        timer=window.setTimeout(finish,Math.max(3000,60000-(performance.now()-started)));
        return;
      }
      setState(result === 'ready' ? 'ready' : 'unavailable');
      if (result === 'ready') onReady();
    }
    void probe(0);
    return () => { current=false; checkNow.current=null; window.clearTimeout(timer); controller.abort(); };
  },[attempt,onReady,search]);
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
          {query.has('error') && <p className="mb-4 text-sm text-danger" role="alert">
            {query.get('error') === 'entra_session_timeout'
              ? 'We couldn’t confirm your session in time. Sign in again with your work account.'
              : 'Sign-in failed. Check your work account or contact your administrator.'}
          </p>}
          {state==='checking' && <p className="py-4 text-sm" role="status">Checking sign-in availability…</p>}
          {typeof state==='number' && <div className="rounded-xl border border-border-light bg-bg-secondary p-4">
            <div role="status">
              <p className="flex items-center gap-2 font-semibold text-heading">
                <RefreshCw size={17} className="shrink-0 text-primary motion-safe:animate-spin" aria-hidden="true"/>
                Connecting to your workspace
              </p>
              <p className="mt-2 text-sm leading-6">{state===finalRetry
                ? 'We’ll make one last check automatically. You can run it now instead.'
                : 'The service is taking longer to respond. We’ll check again automatically.'}</p>
              <p className="mt-2 text-sm font-semibold text-primary">Retry {state} of {finalRetry}</p>
            </div>
            {state===finalRetry && <button type="button" className={action+' mt-4'} onClick={()=>{
              if (!checkNow.current) return;
              focusResult.current=true;
              checkNow.current();
            }}>
              <RefreshCw size={17} aria-hidden="true"/>Check now
            </button>}
          </div>}
          {state==='ready' && <a ref={continueLink} href={start+'?returnTo=%2F'} className={action}
            onClick={event=>{
              if (!canSaveSignIn()) {
                event.preventDefault();
                focusResult.current=true;
                setState('storage');
                return;
              }
              rememberSignInDestination(workspace);
            }}>
            <LockKeyhole size={18} aria-hidden="true"/>Continue with Microsoft Entra<ArrowRight size={18} aria-hidden="true"/>
          </a>}
          {(state==='unavailable' || state==='storage') && <>
            {state==='storage' ? (
              <div role="alert" className="mb-5 rounded-xl border-s-4 border-primary bg-primary-soft p-4 text-sm leading-6 text-heading">
                <p className="font-semibold">This tab couldn’t save your sign-in</p>
                <p className="mt-1">Allow site storage for this workspace or free up browser space, then try again.</p>
              </div>
            ) : (
              <p role="alert" className="mb-5 rounded-xl bg-bg-secondary p-4 text-sm leading-6">Single sign-on is unavailable. Try again or contact your administrator.</p>
            )}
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
