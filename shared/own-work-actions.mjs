import {validCapabilityDate} from './workforce-capabilities.mjs';

export const OWN_WORK_ACTIONS_VERSION = 'own-work-actions/1';
export const OWN_WORK_CORRECTIONS_PAGE_SIZE = 10;

export const isFridayWorkWeek = value => validCapabilityDate(value)
  && new Date(`${value}T00:00:00Z`).getUTCDay() === 5;

// Like work capture, the header covers Saturday through Friday in UTC.
export const currentFridayWorkWeek = date => {
  if (!validCapabilityDate(date)) throw new RangeError('Invalid work capture date.');
  const utc = new Date(`${date}T00:00:00Z`);
  utc.setUTCDate(utc.getUTCDate() + (12 - utc.getUTCDay()) % 7);
  return utc.toISOString().slice(0, 10);
};
