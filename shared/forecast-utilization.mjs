import {countAssignedProjects, getActiveAllocationsForEmployee, getAllocationLoad, isUtilizationEligibleEmployee} from './compatibility-allocation.mjs';
import {toCsv} from './csv-records.mjs';
import {roundMetric} from './metric-display.mjs';
import {nativeCheckpoint} from './native-forecast.mjs';

export const forecastUtilizationFilename = 'forecast-utilization-export.csv';
export const forecastHorizonLabel = horizonMonths => horizonMonths === 1 ? '1 Month' : horizonMonths + ' Months';

export const forecastCheckpoints = (sourceDate, horizonMonths) =>
  Array.from({length:horizonMonths + 1}, (_, index) => {
    const iso = nativeCheckpoint(sourceDate, index);
    return {index, iso, label:index === 0 ? 'Now' : '+' + index + 'M', period:iso};
  });

/**
 * @template {{id:string}} T
 * @param {T[]} employees
 */
export function forecastCurrentPlans(employees, allocations, projects, sourceDate) {
  const byWorker = indexAllocations(allocations);
  return employees.map(employee => {
    const current = getActiveAllocationsForEmployee(employee.id, byWorker.get(employee.id) ?? [], projects, sourceDate, sourceDate);
    return {...employee,
      plannedUtilization:roundMetric(current.reduce((sum, allocation) => sum + allocation.percentage, 0)),
      activeProjectCount:countAssignedProjects(current),
    };
  });
}

function indexAllocations(allocations) {
  const byWorker = new Map();
  for (const allocation of allocations) {
    const workerAllocations = byWorker.get(allocation.employeeId) ?? [];
    workerAllocations.push(allocation);
    byWorker.set(allocation.employeeId, workerAllocations);
  }
  return byWorker;
}

/** @template {Parameters<typeof isUtilizationEligibleEmployee>[0] & {name:string;country:string}} T
 * @param {T[]} employees
 */
export function forecastLedgerRows(employees, allocations, projects, points, settings, horizonPlans) {
  const byWorker = indexAllocations(allocations);
  const horizonByWorker = new Map(horizonPlans.map(employee => [employee.id, employee.plannedUtilization]));
  return employees.flatMap(employee => {
    const workerAllocations = byWorker.get(employee.id) ?? [];
    if (!points.some(point => isUtilizationEligibleEmployee(employee, workerAllocations, projects, point.iso, true))) return [];
    const snapshots = points.map(point => ({
      ...point,
      load:getAllocationLoad(employee.id, workerAllocations, projects, point.iso, point.iso, true),
    }));
    const future = snapshots.slice(1);
    const horizonLoad = horizonByWorker.get(employee.id) ?? snapshots.at(-1)?.load ?? 0;
    const peakLoad = Math.max(...snapshots.map(snapshot => snapshot.load), 0);
    const averageLoad = future.length
      ? future.reduce((sum, snapshot) => sum + snapshot.load, 0) / future.length
      : snapshots[0]?.load || 0;
    const status = peakLoad > settings.utilizationThresholdHigh ? 'Overload'
      : horizonLoad === 0 ? 'Future Bench'
        : averageLoad < settings.utilizationThresholdLow ? 'Low Demand' : 'Stable';
    return [{employee, snapshots, horizonLoad, peakLoad, averageLoad:roundMetric(averageLoad), status}];
  });
}

/** @template {{employee:{name:string,employeeId:string,department:string}}} T
 * @param {T[]} rows
 * @param {{search:string,department:string|null}} filters
 */
export function filterForecastLedger(rows, filters) {
  const search = filters.search.toLowerCase();
  return rows.filter(({employee}) => (filters.department === null || filters.department === employee.department)
    && (employee.name.toLowerCase().includes(search) || employee.employeeId.toLowerCase().includes(search)));
}

export function forecastExportSelection(rows, filters, settings) {
  const {sourceDate, horizonMonths, department, search} = filters;
  const horizon = forecastHorizonLabel(horizonMonths);
  const horizonDate = nativeCheckpoint(sourceDate, horizonMonths);
  const selected = filterForecastLedger(rows, filters);
  const records = selected.map(row => ({
    employeeId:row.employee.employeeId,
    name:row.employee.name,
    department:row.employee.department,
    country:row.employee.country,
    currentPlannedUtilization:row.employee.plannedUtilization,
    averageFutureLoad:row.averageLoad,
    peakForecastLoad:row.peakLoad,
    horizonLoad:row.horizonLoad,
    status:row.status,
    ...Object.fromEntries(row.snapshots.map(snapshot => [snapshot.label, snapshot.load])),
    horizon, sourceDate, horizonDate,
  }));
  const ids = selected.map(row => row.employee.id);
  const csv = toCsv(records);
  const observation = JSON.stringify([sourceDate, horizonMonths, department, search,
    settings.utilizationThresholdHigh, settings.utilizationThresholdLow, ids, csv]);
  return {records, csv, ids, horizonDate, observation};
}
