import {compareHours,decimalDifference,sumHours} from '../../../shared/work-hours.mjs';
import {currentFridayWorkWeek} from '../../../shared/own-work-actions.mjs';
import {capacityDateCount,shiftCapacityDate} from '../../../shared/worker-capacity.mjs';
import {readPlannedDays} from '../planning/own-planned-load.mjs';

const label = date => ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][new Date(date+'T00:00:00Z').getUTCDay()]+' '+date;
const openHours = day => compareHours(day.eligibleHours,day.plannedHours)>0
  ? decimalDifference(day.eligibleHours,day.plannedHours) : '0';

export function capacityWindowAnswer(start,end,days,hours) {
  const range = start+' to '+end+' UTC';
  if (!days || days.length!==capacityDateCount(start,end) || days.some((d,i)=>
    d.date!==shiftCapacityDate(start,i) || d.plannedHours==null || d.eligibleHours==null))
    return range+'\nI couldn’t verify the full plan. No time booked.';
  const available = days.map(day=>({...day,open:openHours(day)})).filter(d=>d.open!=='0');
  const total = sumHours(available.map(d=>d.open));
  const lines = [range];
  if (!available.length) {
    lines.push(days.every(d=>d.eligibleHours==='0') ? 'No eligible capacity.' : 'No remaining capacity on any day.');
  } else if (!hours) {
    lines.push(total+'h remaining across '+available.length+(available.length===1?' day.':' days.'));
    for (const day of available) lines.push(label(day.date)+' · '+day.open+'h remaining');
  } else {
    const first = available.find(d=>compareHours(d.open,hours)>=0);
    if (first) {
      lines.push('Earliest day for '+hours+'h · '+label(first.date),
        first.plannedHours+'h planned / '+first.eligibleHours+'h eligible · '+first.open+'h remaining now.',
        'After adding '+hours+'h you would have '+decimalDifference(first.open,hours)+'h left.');
    } else if (compareHours(total,hours)<0) {
      lines.push('Only '+total+'h remaining across all days · '+decimalDifference(hours,total)+'h short of '+hours+'h.');
    } else {
      lines.push('No single day has '+hours+'h. If you can split the work, try these dates.');
      let left = hours;
      for (const day of available) {
        const take = compareHours(left,day.open)<0 ? left : day.open;
        lines.push(label(day.date)+' · '+take+'h');
        left = decimalDifference(left,take);
        if (left==='0') break;
      }
    }
  }
  lines.push('Based on daily capacity. Calendar slots weren’t checked. No time booked.');
  return lines.join('\n');
}

export async function findCapacity(client,req,command,options) {
  const start = req.today;
  const end = command.horizon==='week' ? currentFridayWorkWeek(start) : shiftCapacityDate(start,6);
  const days = await readPlannedDays(client,req,req.user.employeeRecordId,start,end,options);
  return capacityWindowAnswer(start,end,days,command.extraHours);
}
