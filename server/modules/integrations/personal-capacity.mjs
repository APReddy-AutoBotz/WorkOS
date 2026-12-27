import {actualPercent} from '../../../shared/actual-work.mjs';
import {canonicalHours,compareHours,decimalDifference,sumHours} from '../../../shared/work-hours.mjs';

const amounts = ['one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'];

// Only whole questions about the sender. Never strip a person, project or extra instruction.
export function capacityQuestion(input) {
  const text = input.trim().toLowerCase().replace(/’/g,"'").replace(/[?.]$/,'').replace(/\s+/g,' ');
  const plan = /^(?:(?:what is|what's|show|show me) )?(?:my )?(?:plan|planned load|planned utili[sz]ation|(?:remaining |spare |available )?capacity) (today|tomorrow)$/.exec(text);
  const room = /^(?:how (?:many (?:more |free )?hours|much (?:time|capacity)) do i have(?: left| available)?|am i (?:overbooked|over capacity|fully booked)) (today|tomorrow)$/.exec(text);
  if (plan || room) return {intent:'plan',day:(plan ?? room)[1]};

  const period = / (today|tomorrow|this week|(?:(?:in|over|for) )?(?:the )?next (?:7|seven) days)$/.exec(text);
  if (!period) return null;
  const question = text.slice(0,period.index);
  const day = period[1];
  const range = day!=='today' && day!=='tomorrow';
  const horizon = day === 'this week' ? 'week' : 'sevenDays';
  if (range && /^(?:(?:(?:show|show me|what is|what's) )?my (?:remaining |spare |available )?capacity|how many hours do i have left)$/.test(question))
    return {intent:'plan',horizon};

  const fit = /^(?:(?:when |where )?can i (?:take on|fit(?: in)?|add|spare)|what if i add|do i have (?:room|capacity|enough time) for) (?:another )?(\d{1,2}(?:\.\d{1,4})?|[a-z]+)(?:h| (?:more |extra )?(?:h|hours?))$/.exec(question);
  if (!fit || (!range && /^(?:when|where) /.test(question))) return null;
  const [,quantity] = fit;
  const hours = /^[a-z]/.test(quantity) ? String(amounts.indexOf(quantity)+1) : canonicalHours(quantity);
  if (compareHours(hours,'0') <= 0 || compareHours(hours,'24') > 0) return null;
  return range ? {intent:'plan',horizon,extraHours:hours} : {intent:'plan',day,extraHours:hours};
}

export const planText = (day,load) => load.status === 'available'
  ? day+' · '+load.plannedHours+'h planned / '+load.eligibleHours+'h eligible ('+load.displayPercent+'%)'
  : day+(load.status === 'not_applicable' ? ' · No eligible capacity.' : ' · Planned load unavailable.');

function balance(hours,eligible) {
  const comparison = compareHours(hours,eligible);
  if (comparison > 0) return decimalDifference(hours,eligible)+'h over capacity';
  if (comparison < 0) return decimalDifference(eligible,hours)+'h remaining';
  return 'at capacity';
}

export function capacityAnswer(date,load,extraHours) {
  const day = date+' UTC';
  if (load.status !== 'available' || load.plannedHours == null || load.eligibleHours == null)
    return planText(day,{status:load.status === 'not_applicable' ? 'not_applicable' : 'unavailable'});
  const {plannedHours,eligibleHours} = load;
  if (compareHours(eligibleHours,'0') === 0) return planText(day,{status:'not_applicable'});
  const current = planText(day,load)+' · '+balance(plannedHours,eligibleHours)+'.';
  if (extraHours === undefined) return current;

  const projected = sumHours([plannedHours,extraHours]);
  const percent = actualPercent(projected,eligibleHours);
  const fits = compareHours(projected,eligibleHours) <= 0;
  return (fits ? 'That fits your daily capacity.' : 'That exceeds your daily capacity.')+'\n'+current+
    '\nWith '+extraHours+'h more, you would have '+projected+'h planned ('+percent.displayPercent+'%) · '+
    balance(projected,eligibleHours)+'. No time booked.';
}
