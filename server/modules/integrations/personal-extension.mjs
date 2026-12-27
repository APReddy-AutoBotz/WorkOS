import {shiftCapacityDate} from '../../../shared/worker-capacity.mjs';
import {actualPercent} from '../../../shared/actual-work.mjs';
import {compareHours,decimalDifference} from '../../../shared/work-hours.mjs';
import {calculatePlannedLoad,forecastProjectState,loadScopedPlannedInputs} from '../planning/native-forecast-service.mjs';
import {calculateScopedCapacity} from '../planning/worker-capacity-service.mjs';

export function extensionQuestion(input) {
  const text=input.trim().replace(/\s+/g,' ');
  const match=/^(?:what if i extend (?:my )?([a-z0-9_-]+(?:\.[a-z0-9_-]+)*)(?: assignment)?|what (?:if|happens if) (?:(?:this|my|the) assignment|(?:my )?([a-z0-9_-]+(?:\.[a-z0-9_-]+)*) assignment) is extended) (?:by|for) (one|two|three|four|[1-4]) weeks?[?.]?$/i.exec(text);
  if (!match) return null;
  const code=match[1]??match[2]??null;
  if (code && code.length>100) return null;
  const weeks=['','one','two','three','four'].indexOf(match[3].toLowerCase());
  return {intent:'plan',extension:{code,weeks:weeks>0?weeks:Number(match[3])}};
}

const unknown='I couldn’t verify the assignment and capacity across those dates. No changes made.';
export async function previewExtension(c,req,{code,weeks},options) {
  const id=req.user.employeeRecordId;
  if (!Number.isInteger(weeks)||weeks<1||weeks>4) return unknown;
  const load=(from,to)=>loadScopedPlannedInputs(c,req,id,from,to,options.buildProjectScopeWhere,{activeOnly:true});
  const current=await load(req.today,req.today);
  if (current.sourceReason) return unknown;
  const candidates=current.rows.filter(r=>code===null || r.project_code===code);
  if (candidates.length!==1) return 'Choose one active assignment using its exact project code. If several match, check Planning. No changes made.';
  const target=candidates[0];
  if (target.version_id && target.source_revision!==target.revision) return unknown;
  const start=shiftCapacityDate(target.end_date,1), end=shiftCapacityDate(start,weeks*7-1);
  const points=Array.from({length:weeks*7},(_,i)=>({date:shiftCapacityDate(start,i)}));
  const project=current.projects.loaded.find(p=>p.project.id===target.project_id);
  if (forecastProjectState(project,req.today)!=='included' || forecastProjectState(project,target.end_date)!=='included' ||
      points.some(p=>forecastProjectState(project,p.date)!=='included')) return unknown;
  const future=await load(start,end);
  if (future.sourceReason) return unknown;
  const states=new Map(future.projects.loaded.map(p=>[p.project.id,p]));
  states.set(target.project_id,project);
  const cache=new Map(), eligible=new Map();
  const capacity=async(from,to)=>{
    const key=from+'|'+to;
    if (!cache.has(key)) {
      const value=await calculateScopedCapacity(c,req,id,from,to,options.buildEmployeeScopeWhere);
      for (const d of value.result.days) if (d.status==='available') eligible.set(d.date,d.eligibleHoursExact);
      cache.set(key,value);
    }
    return cache.get(key);
  };
  // Keep the original start and quantity so fixed totals use the entire extended term.
  const plan=rows=>calculatePlannedLoad(rows,{startsOn:start,endsOn:end,sourceReason:null,points},states,capacity);
  const before=await plan(future.rows);
  const after=await plan([...future.rows,{...target,end_date:end}]);
  const available=after.periodLoad.eligibleHours, planned=after.periodLoad.plannedHours;
  if (available==null || before.periodLoad.eligibleHours!==available || planned==null || before.periodLoad.plannedHours==null ||
      points.some(({date},i)=>eligible.get(date)==null||before.plannedHours[i]==null||after.plannedHours[i]==null)) return unknown;
  if (available==='0') return 'No eligible capacity in the additional dates. No changes made.';
  const conflicts=[], added=[];
  for (const [i,{date}] of points.entries()) {
    const hours=eligible.get(date);
    if (hours==='0') continue;
    const old=before.plannedHours[i], next=after.plannedHours[i];
    if (compareHours(next,hours)>0) {
      conflicts.push(date+' · '+decimalDifference(next,hours)+'h over');
      if (compareHours(old,hours)<=0) added.push(date);
    }
  }
  const show=hours=>hours+'h ('+actualPercent(hours,available).displayPercent+'%)';
  const difference=decimalDifference(planned,before.periodLoad.plannedHours);
  const basis=target.fixed_hours===null
    ? 'Keep '+target.percentage+'% · '+difference+'h additional work.'
    : 'Keep '+target.fixed_hours+'h total · '+difference+'h moves into these dates in the preview. Earlier planned shares would change.';
  return ['Extension preview · '+start+' to '+end+' UTC',basis,
    'Eligible capacity '+available+'h · planned '+show(before.periodLoad.plannedHours)+' → '+show(planned),
    conflicts.length ? conflicts.length+(conflicts.length===1?' overloaded day (':' overloaded days (')+added.length+' new). First conflict · '+conflicts[0] : 'No daily overload in these dates.',
    'Check eligibility and approvals in Planning. No assignment or work record changed.'].join('\n');
}
