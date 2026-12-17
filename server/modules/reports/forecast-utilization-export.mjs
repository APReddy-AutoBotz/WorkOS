import {createHash} from 'node:crypto';
import {
  forecastCheckpoints, forecastCurrentPlans, forecastExportSelection, forecastLedgerRows, forecastUtilizationFilename,
} from '../../../shared/forecast-utilization.mjs';
import {allocationReadScope} from '../work-capture/allocation-read-scope.mjs';
import {exportUtilization} from './utilization-export.mjs';

const planningDates = row => ({id:row.id, status:row.status, startDate:row.start_date, endDate:row.end_date});

export const forecastUtilizationExport = options => exportUtilization(options, async (client, req, command) => {
  const {sourceDate, horizonMonths, department, search, expectedDigest} = command;
  const points = forecastCheckpoints(sourceDate, horizonMonths);
  const horizonDate = points.at(-1).iso;
  const report = await options.readUtilizationReport(client, req, 'forecast', {date:sourceDate, months:horizonMonths});
  const unavailable = new Set(report.rows.filter(row => row.planned_utilization === null
    || row.active_project_count === null || row.utilization_band === 'Unavailable').map(row => row.id));
  const directory = options.employeeDirectoryScope(req);
  const {rows:workerRows} = await client.query(`
    select e.id, e.employee_id, e.name, e.department, e.country, e.designation, e.status, e.utilization_eligible
    from employees e ${directory.where} order by e.name, e.id
  `, directory.params);
  const workers = workerRows.filter(row => !unavailable.has(row.id)).map(row => ({
    id:row.id, employeeId:row.employee_id, name:row.name, department:row.department, country:row.country,
    designation:row.designation, status:row.status, utilizationEligible:Boolean(row.utilization_eligible),
  }));

  const scope = options.projectDirectoryScope(req);
  const {rows:projectRows} = await client.query(`
    select id, status, start_date::text, end_date::text from projects
    ${scope.where} and status in ('Active','Proposed')
  `, scope.params);
  const projects = projectRows.map(planningDates);

  const allocationsScope = allocationReadScope(req);
  const params = [...allocationsScope.params, workers.map(worker => worker.id), sourceDate, horizonDate];
  const {rows:allocationRows} = await client.query(`
    select id, employee_id, project_id, status, percentage, start_date::text, end_date::text
    from project_allocations ${allocationsScope.where}
      and status='Active' and employee_id=any($${params.length-2}::text[])
      and end_date >= $${params.length-1}::date and start_date <= $${params.length}::date
    order by project_allocations.start_date desc, project_allocations.id
  `, params);
  const allocations = allocationRows.map(row => ({
    ...planningDates(row), employeeId:row.employee_id, projectId:row.project_id, percentage:Number(row.percentage),
  }));
  const settings = {utilizationThresholdHigh:report.thresholds.high, utilizationThresholdLow:report.thresholds.low};
  const horizonPlans = report.rows.filter(row => !unavailable.has(row.id))
    .map(row => ({id:row.id,plannedUtilization:Number(row.planned_utilization)}));
  const rows = forecastLedgerRows(forecastCurrentPlans(workers, allocations, projects, sourceDate),
    allocations, projects, points, settings, horizonPlans);
  const selection = forecastExportSelection(rows, command, settings);
  if (createHash('sha256').update(selection.observation).digest('hex') !== expectedDigest) return null;
  return {
    sourceDate,
    formatVersion:'workos.forecast-utilization/1',
    channel:'Forecast Utilization',
    fileName:forecastUtilizationFilename,
    rows:selection.records,
    csv:selection.csv,
    filters:{horizonMonths, horizonDate, checkpointDates:points.map(point => point.iso), department, search,
      workerIds:selection.ids, thresholds:{high:report.thresholds.high,low:report.thresholds.low}},
    reportToken:expectedDigest,
  };
});
