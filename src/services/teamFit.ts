import {fitPageSize,planningRole,validFit} from '../../shared/team-fit.mjs';
import {validCapabilityDate,compareCapabilityIds} from '../../shared/workforce-capabilities.mjs';
import {shiftCapacityDate} from '../../shared/worker-capacity.mjs';
import {sumHours,compareHours} from '../../shared/work-hours.mjs';
import {api} from './apiClient';
import {authService} from './authService';
import {captureNativeContext,isNativeContextCurrent,type NativeContext} from './nativeForecast';

type Fit = {id:string;name:string;code:string;version:string;remaining:string;parts:{date:string;hours:string}[]};
export type FitPage = {organizationId:string;legalEntityId:string;skill:string;hours:string;start:string;end:string;matches:Fit[];next:string|null};
export function fitAccess(current=()=>true) {
  const user=authService.getCurrentUser();
  return planningRole(user?.permissionRole??user?.role) ? captureNativeContext('report',current) : null;
}
const text=(s:unknown)=>typeof s==='string' && s.length>0;
const amount=(s:unknown)=>typeof s==='string' && /^\d{1,6}(?:\.\d{1,1000})?$/.test(s);
const invalid=()=>{throw new Error('Team availability could not be verified.');};

export async function readTeamFit(context:NativeContext,skill:string,hours:string,after:string|null) {
  if (!isNativeContextCurrent(context)||!validFit(skill,hours)) invalid();
  const query=new URLSearchParams({skill,hours});
  if (after) query.set('after',after);
  const page=await api.requestWithContext<FitPage>('GET','/api/v1/native-forecast/team-fit?'+query,undefined,context);
  if (!isNativeContextCurrent(context)||page?.organizationId!==context.scope.organizationId ||
    page.legalEntityId!==context.scope.legalEntityId || page.skill!==skill || page.hours!==hours ||
    !validCapabilityDate(page.start)||new Date(page.start+'T00:00:00Z').getUTCDay()!==6 ||
    page.end!==shiftCapacityDate(page.start,6)|| !Array.isArray(page.matches)||page.matches.length>fitPageSize ||
    (page.next!==null&&(!text(page.next)||(after&&compareCapabilityIds(page.next,after)<=0)))) invalid();
  const seen=new Set<string>();
  for (const w of page.matches) {
    if (![w.id,w.name,w.code,w.version].every(text)||seen.has(w.id)||!amount(w.remaining)||
      (after&&compareCapabilityIds(w.id,after)<=0)||(page.next&&compareCapabilityIds(w.id,page.next)>0)||
      !Array.isArray(w.parts)||w.parts.length>7) invalid();
    let prev='';
    for (const p of w.parts) {
      if (!validCapabilityDate(p.date)||p.date<page.start||p.date>page.end||p.date<=prev||
        !amount(p.hours)||compareHours(p.hours,'0')<=0) invalid();
      prev=p.date;
    }
    if (compareHours(sumHours(w.parts.map(p=>p.hours)),hours)!==0) invalid();
    seen.add(w.id);
  }
  return page;
}
