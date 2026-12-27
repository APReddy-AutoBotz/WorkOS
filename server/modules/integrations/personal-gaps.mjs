import {compareHours,decimalDifference,sumHours} from '../../../shared/work-hours.mjs';
import {currentFridayWorkWeek} from '../../../shared/own-work-actions.mjs';
import {capacityDateCount,shiftCapacityDate} from '../../../shared/worker-capacity.mjs';
import {calculateScopedCapacity} from '../planning/worker-capacity-service.mjs';

export function gapQuestion(text) {
  const match=/^(?:show (?:me )?my (?:missing|unrecorded|unlogged) (?:time|hours)|(?:how many hours|what time) (?:am i missing|haven['’]t i (?:logged|recorded))|my missing (?:hours|time)|what hours are missing)(?: (today|this week|last week))?[?.]?$/.exec(text.trim().toLowerCase().replace(/\s+/g,' '));
  return match ? {intent:'actions',gaps:match[1]??'this week'} : null;
}

const unavailable='I couldn’t reconcile saved entries and eligible capacity. Review this week in your worklog.';
export function reconcileWork(start,end,days,rows) {
  if (!days || days.length!==capacityDateCount(start,end)||days.some((d,i)=>
    d.date!==shiftCapacityDate(start,i)||d.status!=='available'||d.eligibleHoursExact==null)) return unavailable;
  if (rows.some(r=>!r.visible || !r.date || r.date<shiftCapacityDate(r.ending,-6) || r.date>r.ending ||
      r.ending!==currentFridayWorkWeek(end) || r.hours==null || compareHours(r.hours,'0')<0) ||
      (rows.length && compareHours(sumHours(rows.map(r=>r.hours)),rows[0].total)!==0)) return unavailable;
  const details=[], gaps=[], saved=[];
  for (const day of days) {
    const hours=sumHours(rows.filter(r=>r.date===day.date).map(r=>r.hours));
    saved.push(hours);
    const eligible=day.eligibleHoursExact;
    if (compareHours(eligible,hours)>0) {
      const missing=decimalDifference(eligible,hours);
      gaps.push(missing);
      details.push(day.date+' · '+missing+'h unrecorded ('+hours+'h saved / '+eligible+'h eligible)');
    }
  }
  const eligible=sumHours(days.map(d=>d.eligibleHoursExact));
  return [start+' to '+end+' UTC · '+(rows[0]?.status??'No saved entries'),
    sumHours(saved)+'h saved · '+eligible+'h eligible',
    eligible==='0'?'No eligible capacity.':gaps.length?sumHours(gaps)+'h unrecorded across these dates.':'No uncovered eligible hours.',
    ...details,'Counts saved entries regardless of approval. Extra time on another date does not fill a gap.'].join('\n');
}

export async function missingTime(c,req,period,options) {
  const {today,user:{employeeRecordId:id},organizationScope:{organizationId,legalEntityId}}=req;
  const friday=currentFridayWorkWeek(today);
  const ending=period==='last week'?shiftCapacityDate(friday,-7):friday;
  const start=period==='today'?today:shiftCapacityDate(ending,-6);
  const end=period==='last week'?ending:today;
  const {result}=await calculateScopedCapacity(c,req,id,start,end,options.buildEmployeeScopeWhere);
  // Reconcile the complete saved week before projecting only the requested dates.
  const params=[id,organizationId,legalEntityId,ending];
  const where=options.buildProjectScopeWhere(req,params,'p');
  const {rows}=await c.query(`select t.status,t.week_ending::text ending,trim_scale(t.total_hours)::text total,
      e.work_date::text date,trim_scale(sum(e.hours))::text hours,
      bool_and(e.project_id is null or exists(select 1 from projects p
        where (p.id,p.organization_id,p.legal_entity_id)=(e.project_id,$2,$3) and (${where}))) visible
    from timesheets t left join timesheet_entries e on e.timesheet_id=t.id
    where (t.employee_id,t.organization_id,t.legal_entity_id,t.week_ending)=($1,$2,$3,$4::date)
    group by t.id,e.work_date order by e.work_date limit 8`,params);
  const empty=rows.length===1 && rows[0].date===null && rows[0].hours===null && rows[0].total==='0';
  const summary=reconcileWork(start,end,result.days,empty?[]:rows);
  const link=options.settings.origin+'/timesheets'+(rows.length?'?savedWeek='+ending:'');
  return summary+(end===today && summary!==unavailable?'\nIncludes all of today’s eligible hours.':'')+'\n'+link;
}
