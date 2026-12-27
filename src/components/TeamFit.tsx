import {useEffect,useRef,useState} from 'react';
import {useLocation} from 'react-router-dom';
import {fitPageSize,validFit} from '../../shared/team-fit.mjs';
import {isNativeContextCurrent,type NativeContext} from '../services/nativeForecast';
import {fitAccess,readTeamFit,type FitPage} from '../services/teamFit';

export function TeamFit() {
  const {hash}=useLocation();
  const [skill,setSkill]=useState(''),[hours,setHours]=useState('');
  const [page,setPage]=useState<FitPage|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const generation=useRef(0), owner=useRef<NativeContext|null>(null);
  function reset() {
    generation.current++; owner.current=null;
    setPage(null); setBusy(false); setError('');
  }
  useEffect(()=>{
    const clear=()=>{reset();setSkill('');setHours('');};
    const check=()=>{if(owner.current&&!isNativeContextCurrent(owner.current))clear();};
    const events=['workos:organization-scope-switch-requested','workos:organization-scope-changed'];
    events.forEach(e=>window.addEventListener(e,clear));
    window.addEventListener('storage',check); window.addEventListener('focus',check);
    clear();
    if (hash.startsWith('#team-fit?')&&fitAccess()) {
      const input=new URLSearchParams(hash.slice(10));
      const label=input.get('skill'), duration=input.get('hours');
      if (label&&duration&&validFit(label,duration)) {setSkill(label);setHours(duration);}
    }
    return ()=>{
      generation.current++; events.forEach(e=>window.removeEventListener(e,clear));
      window.removeEventListener('storage',check); window.removeEventListener('focus',check);
    };
  },[hash]);
  async function search(after:string|null) {
    reset();
    const id=generation.current, context=fitAccess(()=>generation.current===id);
    if (!context) return;
    owner.current=context; setBusy(true);
    try {
      const result=await readTeamFit(context,skill,hours,after);
      if (isNativeContextCurrent(context)) setPage(result);
    } catch {
      if (generation.current===id) setError('Unable to verify next week’s capacity. Check access and try again.');
    } finally { if (generation.current===id) setBusy(false); }
  }
  if (!fitAccess()) return null;
  return <section aria-label="Team availability" className="space-y-3 rounded-xl border p-4 text-sm">
    <h2 className="text-base font-semibold">Who has room next week?</h2>
    <p>Match an exact recorded skill with spare hours from Saturday through Friday UTC. Work can span days. This check reserves no time.</p>
    <form className="flex flex-wrap items-end gap-3" onSubmit={e=>{e.preventDefault();void search(null);}}>
      <label>Required skill<input className="input-field" maxLength={100} value={skill} onChange={e=>{reset();setSkill(e.target.value);}} /></label>
      <label>Hours needed<input className="input-field" inputMode="decimal" value={hours} onChange={e=>{reset();setHours(e.target.value);}} /></label>
      <button className="rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white disabled:opacity-50" disabled={busy||!validFit(skill,hours)}>Check availability</button>
    </form>
    {busy&&<p role="status">Checking scoped plans…</p>}
    {error&&<p role="alert">{error}</p>}
    {page&&owner.current&&isNativeContextCurrent(owner.current)&&<div aria-live="polite" className="space-y-2">
      <p>{page.start} – {page.end} UTC · Up to {fitPageSize} skill matches checked per page. Most spare hours first on this page.</p>
      {!page.matches.length&&<p>No verified fit on this page.</p>}
      {page.matches.map(w=><article key={w.id} className="border-t py-2">
        <h3 className="font-semibold">{w.name} · {w.code}</h3>
        <p>{w.parts.map(p=>p.date+' · '+p.hours+'h').join(' / ')}</p>
        <p>{w.remaining}h left after this work</p>
      </article>)}
      <p>Only complete plans without an overloaded day qualify. Confirm proficiency, project eligibility and meeting times before assigning work.</p>
      {page.next&&<button type="button" onClick={()=>void search(page.next)}>Check next group</button>}
    </div>}
  </section>;
}
