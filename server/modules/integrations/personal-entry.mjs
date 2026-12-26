import {currentFridayWorkWeek} from '../../../shared/own-work-actions.mjs';
import {shiftCapacityDate} from '../../../shared/worker-capacity.mjs';
import {canonicalHours,compareHours,formatQuantity} from '../../../shared/work-hours.mjs';

const weekdays = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const guidance = 'Use one day, a duration and a project code or “internal”. Try “Log 90 minutes on AT1 today”. Nothing saved.';

// A relative request must identify the day exactly once and contain a single
// project code or internal work. The existing weekday syntax still accepts names.
export function relativeWork(text) {
  if (!/^(?:log|add|i worked|i spent) /i.test(text)) return null;
  const match = /^(?:log|add|i worked|i spent) (?:(today|yesterday) )?(\d{1,4}(?:\.\d{1,4})?) *(h|hours?|m|mins?|minutes?) (?:(today|yesterday) )?(internal|on [\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*)(?: (today|yesterday))?(?: #([a-z0-9_.-]{1,80}))?$/iu.exec(text);
  if (!match) return null;
  const [,first,amount,unit,middle,target,last,reference] = match;
  const days = [first,middle,last].filter(Boolean);
  if (days.length !== 1 || target.length > 143) return null;
  let hours;
  if (/^m/i.test(unit)) {
    if (amount.includes('.')) return null;
    const minutes = BigInt(amount);
    // One minute is a recurring fraction of an hour. Never silently round time.
    if (minutes % 3n !== 0n) return {error:'Those minutes cannot be expressed exactly in decimal hours. Check the duration in your worklog. Nothing saved.'};
    hours = formatQuantity({units:minutes*100n/60n,scale:2});
  } else hours = canonicalHours(amount);
  if (compareHours(hours,'0') <= 0 || compareHours(hours,'24') > 0)
    return {error:'Use more than zero and at most 24 hours. Nothing saved.'};
  return {day:days[0].toLowerCase(),hours,target,reference};
}

export function prepareRelativeWork(work,today,timestamp) {
  if (work.error) return {error:work.error};
  const sent = new Date(timestamp);
  if (!Number.isFinite(sent.getTime()) || sent.toISOString().slice(0,10) !== today)
    return {error:'The UTC day changed. Check the date and send a new request. Nothing saved.'};
  const date = work.day === 'today' ? today : shiftCapacityDate(today,-1);
  if (currentFridayWorkWeek(date) !== currentFridayWorkWeek(today))
    return {error:date+' is in the previous work week. Open that week in your worklog. Nothing saved.'};
  const weekday = weekdays[new Date(date+'T00:00:00Z').getUTCDay()];
  const entry = 'log '+weekday+' '+work.hours+'h '+work.target+(work.reference ? ' #'+work.reference : '');
  if (entry.length > 280) return {error:guidance};
  return {entry,date};
}
