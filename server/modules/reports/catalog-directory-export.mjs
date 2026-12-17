import {z} from 'zod';
import {toCsv} from '../../../shared/csv-records.mjs';
import {normalizeEmployeeDirectoryRow,normalizeProjectDirectoryRow,normalizeAllocationDirectoryRow} from '../../../shared/directory-rows.mjs';
import {withCurrentAllocationPlans} from '../../../shared/compatibility-allocation.mjs';
import {roundMetric} from '../../../shared/metric-display.mjs';
import {brandedCsvFilename} from '../../../shared/report-filename.mjs';
import {readOrganizationReportBranding} from '../../organization-setup.mjs';
import {allocationDirectoryQuery,employeeDirectoryQuery,projectDirectoryQuery} from '../directory-queries.mjs';
import {timesheetReadScope} from '../work-capture/timesheet-read-scope.mjs';
import {scopedCsvExport} from './scoped-csv-export.mjs';

async function readRows(client, query) {
  return (await client.query(query.sql,query.params)).rows;
}

async function readProjects(client, req, options) {
  const raw = await readRows(client,projectDirectoryQuery(req,options.projectDirectoryScope));
  return raw.map(normalizeProjectDirectoryRow);
}

async function readAllocations(client,req,projects) {
  const projectMap = new Map(projects.map(project => [project.id,project]));
  const raw = await readRows(client,allocationDirectoryQuery(req));
  return raw.map(row => normalizeAllocationDirectoryRow(row,projectMap));
}

async function readIncompletePlans(client, req, date, workers, projects, allocations) {
  const {organizationId,legalEntityId} = req.organizationScope;
  const {rows} = await client.query(`
    select distinct a.employee_id
    from project_allocations a
    join projects p on (p.id,p.organization_id,p.legal_entity_id)=(a.project_id,a.organization_id,a.legal_entity_id)
    where a.organization_id=$1 and a.legal_entity_id=$2 and a.employee_id=any($3::text[])
      and a.status='Active' and p.status='Active'
      and greatest(a.start_date,p.start_date) <= $4::date and least(a.end_date,p.end_date) >= $4::date
      and not (a.id=any($5::text[]) and p.id=any($6::text[]))
  `,[organizationId,legalEntityId,workers.map(worker=>worker.id),date,
    allocations.map(allocation=>allocation.id),projects.map(project=>project.id)]);
  return new Set(rows.map(row=>row.employee_id));
}

async function readLatestActuals(client,req,date,workers,buildProjectScopeWhere) {
  const {params,where} = timesheetReadScope(req);
  const personal = ['Employee','TeamLead'].includes(req.user.activeRole);
  const canonicalWorker = personal ? 'and t.employee_id=$1' : '';
  const sourceDate = '$' + params.push(date);
  const workerIds = '$' + params.push(workers.map(worker=>worker.id));
  const projectVisible = personal ? 'p.id is not null' : buildProjectScopeWhere(req,params,'p');
  const internalVisible = req.user.activeRole !== 'ProjectManager';
  const {rows} = await client.query(`
    with latest as (
      select distinct on (t.employee_id) t.id,t.employee_id,t.organization_id,t.legal_entity_id,t.billable_hours
      from timesheets t
      join employees e on (e.id,e.organization_id,e.legal_entity_id)=(t.employee_id,t.organization_id,t.legal_entity_id)
      ${where} ${canonicalWorker} and t.status='Approved' and t.week_ending<=${sourceDate}::date
        and t.employee_id=any(${workerIds}::text[])
      order by t.employee_id,t.week_ending desc
    )
    select t.employee_id,t.billable_hours, not exists (
      select 1 from timesheet_entries te
      left join projects p on (p.id,p.organization_id,p.legal_entity_id)=(te.project_id,t.organization_id,t.legal_entity_id)
      where te.timesheet_id=t.id and (
        (te.project_id is null and ${internalVisible}) or (p.id is not null and (${projectVisible}))
      ) is not true
    ) as complete
    from latest t
  `,params);
  return new Map(rows.map(row=>[row.employee_id,row]));
}

async function employeeRows(client,req,date,options) {
  const raw = await readRows(client,employeeDirectoryQuery(req,options.employeeDirectoryScope,{datesAsText:true}));
  const workers = raw.map(normalizeEmployeeDirectoryRow);
  const {rows:[setting]} = await client.query("select value from system_settings where key='expectedWeeklyHours'");
  const expectedWeeklyHours = Number(setting?.value ?? 40);
  if (!workers.length) return {rows:[],expectedWeeklyHours};
  const projects = await readProjects(client,req,options);
  const allocations = await readAllocations(client,req,projects);
  const actuals = await readLatestActuals(client,req,date,workers,options.buildProjectScopeWhere);
  const incomplete = await readIncompletePlans(client,req,date,workers,projects,allocations);
  const planned = withCurrentAllocationPlans(workers,allocations,projects,date);
  return {expectedWeeklyHours, rows:planned.map(worker => {
    const actual = actuals.get(worker.id);
    return {
      ...worker,
      mappedCountryDirectorIds:worker.mappedCountryDirectorIds.join('|'),
      plannedUtilization:incomplete.has(worker.id) ? null : worker.plannedUtilization,
      actualUtilization:actual ? (actual.complete && expectedWeeklyHours > 0
        ? roundMetric(Number(actual.billable_hours)/expectedWeeklyHours*100) : null) : 0,
      activeProjectCount:incomplete.has(worker.id) ? null : worker.activeProjectCount,
    };
  })};
}

const catalogue = {
  'employee-directory': {
    channel:'Employee Master', baseName:'employees.csv', roster:'scoped employee directory',
    read:employeeRows,
  },
  'project-master': {
    channel:'Project Master', baseName:'projects.csv', roster:'scoped project directory',
    read:async (client,req,_date,options) => ({rows:await readProjects(client,req,options)}),
  },
  'allocation-matrix': {
    channel:'Allocation Matrix', baseName:'allocations.csv', roster:'scoped assignments',
    read:async (client,req,_date,options) => ({rows:await readAllocations(client,req,await readProjects(client,req,options))}),
  },
};

export function catalogDirectoryExport(resource, options) {
  const {channel,baseName,roster,read} = catalogue[resource];
  return scopedCsvExport({...options, commandSchema:z.object({}).strict(), label:channel},
    async (client,req,_command,sourceDate) => {
      const {rows,expectedWeeklyHours} = await read(client,req,sourceDate,options);
      const profile = await readOrganizationReportBranding(client,req.organizationScope.organizationId,sourceDate);
      return {
        channel, sourceDate, expectedWeeklyHours, filters:{roster},
        formatVersion:'workos.'+resource+'/1',
        fileName:brandedCsvFilename(baseName,profile?.branding?.reportBrand),
        recordCount:rows.length, csv:toCsv(rows),
      };
    });
}
