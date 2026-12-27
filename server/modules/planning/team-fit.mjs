import {z} from 'zod';
import {fitPageSize,planningRole,validFit} from '../../../shared/team-fit.mjs';
import {currentFridayWorkWeek} from '../../../shared/own-work-actions.mjs';
import {shiftCapacityDate} from '../../../shared/worker-capacity.mjs';
import {compareHours,decimalDifference,sumHours} from '../../../shared/work-hours.mjs';
import {compareCapabilityIds,matchesCapabilities} from '../../../shared/workforce-capabilities.mjs';
import {capacityFailure} from './worker-capacity-service.mjs';
import {readPlannedDays} from './own-planned-load.mjs';

const query = z.object({skill:z.string(),hours:z.string(),after:z.string().min(1).max(200).optional()})
  .strict().refine(q=>validFit(q.skill,q.hours));

export function fitPlan(days,hours) {
  if (!days || days.length!==7 || days.some(d=>d.eligibleHours==null || d.plannedHours==null ||
      compareHours(d.plannedHours,d.eligibleHours)>0)) return null;
  const open = days.map(d=>decimalDifference(d.eligibleHours,d.plannedHours));
  const room = sumHours(open);
  if (compareHours(room,hours)<0) return null;
  const parts = [];
  let left = hours;
  for (const [i,free] of open.entries()) {
    if (free==='0') continue;
    const take = compareHours(free,left)<0 ? free : left;
    parts.push({date:days[i].date,hours:take});
    left = decimalDifference(left,take);
    if (left==='0') break;
  }
  return {parts,remaining:decimalDifference(room,hours)};
}

export async function teamFit(c,req,options) {
  if (!planningRole(req.user.activeRole)) capacityFailure('TEAM_FIT_DENIED','Planning access required.',403);
  const parsed = query.safeParse(req.query);
  if (!parsed.success) capacityFailure('TEAM_FIT_INVALID','Choose a skill and a positive duration up to 168 hours.',400);
  const {skill,hours,after} = parsed.data;
  const {organizationId,legalEntityId} = req.organizationScope;
  const params = [], where = options.buildEmployeeScopeWhere(req,params,'e');
  const s=params.push(skill), a=params.push(after??null);
  const {rows:[{today}]} = await c.query("select (now() at time zone 'UTC')::date::text today");
  const start=shiftCapacityDate(currentFridayWorkWeek(today),1), end=shiftCapacityDate(start,6);
  // Bound the number of capacity reads. Never rank outside the returned page.
  const {rows} = await c.query(`select e.id,e.name,e.employee_id code,v.profile,v.id version
    from employees e join lateral (
      select id,profile from workforce_capability_versions w
      where (w.organization_id,w.legal_entity_id,w.employee_id)=(e.organization_id,e.legal_entity_id,e.id)
      order by sequence desc limit 1
    ) v on true where (${where}) and e.status='Active'
      and ($${a}::text is null or e.id collate "C" > $${a} collate "C")
      and exists(select 1 from jsonb_array_elements(v.profile->'skills') i
        where (i->>'skill') collate "C"=$${s} collate "C")
    order by e.id collate "C" limit ${fitPageSize+1}`,params);
  const matches=[], page=rows.slice(0,fitPageSize);
  for (const row of page) {
    if (!matchesCapabilities(row.profile,{skill,proficiency:null,certification:null,validOn:null})) continue;
    const days=await readPlannedDays(c,req,row.id,start,end,options);
    const plan=fitPlan(days,hours);
    if (plan) matches.push({id:row.id,name:row.name,code:row.code,version:row.version,...plan});
  }
  matches.sort((x,y)=>compareHours(y.remaining,x.remaining)||compareCapabilityIds(x.id,y.id));
  return {organizationId,legalEntityId,start,end,skill,hours,matches,
    next:rows.length>fitPageSize?page.at(-1).id:null};
}
