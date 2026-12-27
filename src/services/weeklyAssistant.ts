import {compareHours, sumHours} from '../../shared/work-hours.mjs';
import {workReferenceIsValid} from '../../shared/work-reference.mjs';
import {canonicalCaptureHourInput, captureUtcDate} from './workCaptureGrid';

export type WeekQuestion = 'actual' | 'plan' | 'actions';

export {weekQuestion} from '../../shared/week-question.mjs';

export type AssignedWork = {
  id: string; name: string; code: string; startsOn: string; endsOn: string; billable: boolean;
};
export type EntrySuggestion = {
  day: number; date: string; hours: string; project: AssignedWork | null; reference: string | null;
};
type Options = {
  weekStart: string; today: string; visibleDays: number[]; projects: AssignedWork[];
  occupied: (day: number, projectId: string | null) => boolean;
  dayHours: (day: number) => string;
};
const days = ['saturday','sunday','monday','tuesday','wednesday','thursday','friday'];
const key = (value: string) => value.trim().toLowerCase();

type SuggestionFailure = {error: string; hiddenDay?: Pick<EntrySuggestion, 'day' | 'date'>};

// This constructs an unsaved editor preview. The existing save service checks
// policy, dates, ownership, duplicate evidence and the write token as usual.
export function suggestWork(input: string, options: Options): SuggestionFailure | {items: EntrySuggestion[]; hours: string} {
  const lines = input.trim().split(/\r?\n/);
  if (input.length > 1600 || lines.length > 10) return {error: 'Enter up to 10 lines and 1,600 characters.'};
  const items: EntrySuggestion[] = [];
  for (const [index, line] of lines.entries()) {
    const fail = (reason: string) => ({error: 'Line ' + (index + 1) + '. ' + reason});
    const match = /^(?:(?:log|add) +)?([a-z]+) +(\d+(?:\.\d+)?) *(?:h|hours?) +(internal|on +[^#]+?)(?: +#(\S+))?$/i.exec(line.trim());
    if (!match) return fail('Use a weekday, hours and either “internal” or “on” followed by an assignment name or code.');
    const [, weekday, quantity, target, reference] = match;
    const day = days.findIndex(name => name === key(weekday) || name.slice(0, 3) === key(weekday));
    if (day < 0) return fail('Use a weekday such as Mon or Monday.');
    const date = captureUtcDate(new Date(Date.parse(options.weekStart + 'T00:00:00Z') + day * 86400000));
    if (date > options.today) return fail('Future work cannot be added.');
    const hours = canonicalCaptureHourInput(quantity);
    if (!hours || hours === '0') return fail('Enter more than 0 and at most 24 hours.');
    if (reference && !workReferenceIsValid(reference)) return fail('Check the work reference.');
    if (!options.visibleDays.includes(day)) {
      // A single hidden date is a navigation hint only. Never create a row for it.
      const error = fail('Choose that day in the editor first. Only visible days can be filled.');
      return lines.length === 1 ? {...error, hiddenDay: {day, date}} : error;
    }
    let project: AssignedWork | null = null;
    if (key(target) !== 'internal') {
      const value = key(target.slice(3));
      const matches = options.projects.filter(p =>
        p.startsOn <= date && date <= p.endsOn && (key(p.name) === value || key(p.code) === value)
      );
      if (!matches.length) return fail('No active assignment matches that name or code on ' + date + '.');
      if (matches.length > 1) return fail('More than one assignment matches. Use a unique code or select the row manually.');
      project = matches[0];
    }
    const sameDay = items.filter(item => item.day === day);
    if (options.occupied(day, project?.id ?? null) || sameDay.some(item => item.project?.id === project?.id))
      return fail('That day already has an entry for this work. Review it in the editor.');
    if (compareHours(sumHours([options.dayHours(day), ...sameDay.map(item => item.hours), hours]), '24') > 0)
      return fail('These entries would exceed 24 hours on ' + date + '.');
    items.push({day,date,hours,project,reference:reference ?? null});
  }
  return {items, hours: sumHours(items.map(item => item.hours))};
}
