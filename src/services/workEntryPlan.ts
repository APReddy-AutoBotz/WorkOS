import {compareHours, sumHours} from '../../shared/work-hours.mjs';
import {categoryContext} from '../../shared/work-category.mjs';
import type {WorkType, WorkCategoryDefinition} from '../types';
import type {AssignedWork} from './weeklyAssistant';
import type {CategoryDay} from './workCategories';
import {canonicalCaptureHourInput} from './workCaptureGrid';

export type Target = {type: WorkType; projectId?: string; label: string; code?: string};
export type Addition = {
  day: number; hours: string; category?: WorkCategoryDefinition; billable: boolean;
};

export const onDate = (projects: AssignedWork[], id: string | undefined, date: string) =>
  projects.filter(p => p.id === id && p.startsOn <= date && p.endsOn >= date);

export function categoryChoices(catalog: CategoryDay, target: Target, projects: AssignedWork[]) {
  const assignments = onDate(projects,target.projectId,catalog.date);
  if (!catalog.enabled || (target.type === 'Project Work' && !assignments.length)) return [];
  return catalog.categories.filter(c => c.active && c.contexts.includes(categoryContext(target.type))
    && (c.kind !== 'billable_client' || assignments.some(p => p.billable)));
}

// Preview only. Re-resolve eligibility on every included date. A matching label
// is never evidence of a category, a project binding, or permission to bill.
export function planAdditions(input: {
  target: Target; projects: AssignedWork[]; catalogs: CategoryDay[]; today: string;
  quantities: string[]; currentHours: string[]; code: string; requestBilling: boolean;
}): {items: Addition[]; error?: string} {
  const {target, projects, catalogs, today, quantities, currentHours, code, requestBilling} = input;
  const items: Addition[] = [];
  const fail = (error: string) => ({items: [], error});
  for (const [day, value] of quantities.entries()) {
    if (!value) continue;
    const hours = canonicalCaptureHourInput(value);
    const catalog = catalogs[day];
    if (!catalog || catalog.date > today) return fail('Choose an available work date.');
    const date = catalog.date;
    if (!hours || hours === '0' || compareHours(sumHours([currentHours[day],hours]), '24') > 0)
      return fail('Enter positive hours within the 24-hour total for ' + date + '.');
    const assignments = onDate(projects,target.projectId,date);
    if (target.type === 'Project Work' && !assignments.length) return fail('No active assignment on ' + date + '.');
    const category = categoryChoices(catalog,target,projects).find(c => c.code === code);
    if ((catalog.enabled || target.type === 'Non-client Work' || code) && !category)
      return fail('Choose a category available on ' + date + '. Enter dates with different policies separately.');
    const eligible = assignments.some(p => p.billable) && target.type === 'Project Work';
    const billable = eligible && (category ? category.billability === 'project_bound'
      && (category.kind === 'billable_client' || requestBilling) : requestBilling);
    if (requestBilling && !billable) return fail('Billing is unavailable on ' + date + '.');
    items.push({day,hours,category,billable});
  }
  return items.length ? {items} : fail('Enter hours for at least one day.');
}
