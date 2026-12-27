import {capabilityLabel} from './workforce-capabilities.mjs';
import {compareHours} from './work-hours.mjs';

export const planningRole = role => ['Admin','HR','TeamLead','ProjectManager','CountryDirector'].includes(role);
export const validFit = (skill,hours) => capabilityLabel(skill) && typeof hours==='string'
  && /^\d{1,3}(?:\.\d{1,4})?$/.test(hours) && compareHours(hours,'0')>0 && compareHours(hours,'168')<=0;
export const fitPageSize = 8;
