import {readActualWorkResult} from '../../../shared/actual-work.mjs';
import {compareHours,decimalDifference,formatQuantity} from '../../../shared/work-hours.mjs';
import {currentFridayWorkWeek} from '../../../shared/own-work-actions.mjs';
import {shiftCapacityDate} from '../../../shared/worker-capacity.mjs';
import {calculateScopedActualWork} from '../planning/actual-work-service.mjs';

export function asksChange(input) {
  return /^(?:why (?:did|has) my utili[sz]ation (?:change|drop|fall|rise|increase|decrease|changed|dropped|fallen|risen)(?: (?:compared (?:to|with) |since )?last week)?|compare my (?:approved )?utili[sz]ation (?:week (?:over|on) week|with last week)|(?:explain |show )?my utili[sz]ation change)[?.]?$/i.test(input.trim().replace(/\s+/g,' '));
}

// Compare exact ratios first and round only the final magnitude, half up.
function difference(before,after) {
  const a=BigInt(before.denominatorExact), b=BigInt(after.denominatorExact);
  const n=BigInt(after.numeratorExact)*a-BigInt(before.numeratorExact)*b;
  if (n===0n) return 'Unchanged';
  const d=a*b, units=((n<0n?-n:n)*100n+d/2n)/d;
  return (n>0n?'Up ':'Down ')+(units===0n?'less than 0.01':formatQuantity({units,scale:2}))+
    (units===100n?' percentage point':' percentage points');
}

const change=(name,a,b)=>name+(compareHours(a,b)===0?' stayed at '+a:
  compareHours(a,b)<0?' increased by '+decimalDifference(b,a):' decreased by '+decimalDifference(a,b))+'h.';
const missing='I couldn’t verify both approved weeks. Check category and capacity coverage.';
export function changeAnswer(versions,id,end) {
  let pair;
  try {
    if (!id || versions.length!==2 || currentFridayWorkWeek(end)!==end) return missing;
    pair=versions.map((r,i)=>{
      const day=shiftCapacityDate(end,i===0?-7:0);
      return readActualWorkResult(r,id,shiftCapacityDate(day,-6),day);
    });
  } catch { return missing; }
  if (pair.some(r=>r.status==='unavailable'||!r.controls||r.controls.unresolvedApprovedEntryCount)) return missing;
  if (pair.some(r=>r.status==='not_applicable')) return 'No comparison. A week has no eligible capacity.';
  const [before,after]=pair;
  return [
    difference(before.percentage,after.percentage)+' · approved utilization',
    ...pair.map(r=>'Week ending '+r.endsOn+' · '+r.percentage.displayPercent+'% ('+r.includedHoursExact+
      'h included / '+r.eligibleAvailableHoursExact+'h eligible) · '+r.controls.knownExcludedHoursExact+'h excluded'),
    change('Included work',before.includedHoursExact,after.includedHoursExact),
    change('Eligible capacity',before.eligibleAvailableHoursExact,after.eligibleAvailableHoursExact),
    'Utilization divides included approved hours by eligible hours.'
  ].join('\n');
}

export async function utilizationChange(c,req,options) {
  const {today,user:{employeeRecordId:id},organizationScope:{organizationId,legalEntityId}}=req;
  const friday=currentFridayWorkWeek(today);
  const end=friday===today?today:shiftCapacityDate(friday,-7);
  const endings=[shiftCapacityDate(end,-7),end];
  const {rows}=await c.query(`select week_ending::text ending,trim_scale(total_hours)::text hours
    from timesheets where (employee_id,organization_id,legal_entity_id)=($1,$2,$3)
      and status='Approved' and week_ending=any($4::date[]) order by week_ending`,
    [id,organizationId,legalEntityId,endings]);
  if (rows.length!==2) return 'I need approved weeks ending '+endings.join(' and ')+' UTC to compare utilization.';
  const results=[];
  for (const {ending,hours} of rows) {
    const {result}=await calculateScopedActualWork(c,req,id,shiftCapacityDate(ending,-6),ending,options.buildEmployeeScopeWhere);
    if (!result.controls || result.controls.hoursByStatus.Approved!==hours) return missing;
    results.push(result);
  }
  return changeAnswer(results,id,end);
}
