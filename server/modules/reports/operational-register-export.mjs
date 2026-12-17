import {createHash} from 'node:crypto';
import {z} from 'zod';
import {withCurrentAllocationPlans} from '../../../shared/compatibility-allocation.mjs';
import {roundMetric} from '../../../shared/metric-display.mjs';
import {
  allocationRegisterScope, matchesAllocationRegister, matchesEmployeeRegister, matchesProjectRegister,
  operationalRegisterCsv, operationalRegisterData, operationalRegisterFilename, operationalRegisters, operationalRegisterTokenInput,
} from '../../../shared/operational-registers.mjs';
import {filterEmployeesByOrgVisibility, filterProjectsByOrgVisibility} from '../../../shared/operational-visibility.mjs';
import {allocationReadScope} from '../work-capture/allocation-read-scope.mjs';
import {timesheetReadScope} from '../work-capture/timesheet-read-scope.mjs';
import {scopedCsvExport} from './scoped-csv-export.mjs';

const sha256 = text => createHash('sha256').update(text).digest('hex');
const choice = z.string().min(1).nullable();
const search = z.string();
const utilization = ['Any','Over 100%','80-100%','Under 80%'];
const filterSchemas = {
  'employee-master':z.object({search,department:choice,country:choice,status:choice,director:choice,
    assignment:z.enum(['Any','Assigned','Bench']),utilization:z.enum([...utilization,'Excluded'])}).strict(),
  'project-registry':z.object({search,client:choice,status:choice,director:choice,
    billing:z.enum(['Any','Billable','Non-Billable'])}).strict(),
  'allocation-control':z.object({search,department:choice,director:choice,utilization:z.enum(utilization)}).strict(),
};

const readRowSet = async (client, req, options) => {
  const employeeScope = options.employeeDirectoryScope(req);
  const projectScope = options.projectDirectoryScope(req);
  const assignmentScope = allocationReadScope(req);
  const {rows:employeeRows} = await client.query(`
    select e.id, e.employee_id,e.name,e.email,e.designation,e.department,e.country,e.reporting_manager_id,
      e.primary_country_director_id,e.status,e.utilization_eligible,
      coalesce(json_agg(m.country_director_id order by m.country_director_id)
        filter (where m.country_director_id is not null),'[]') mapped_country_director_ids
    from employees e left join employee_country_director_map m on m.employee_id=e.id
    ${employeeScope.where} group by e.id order by e.name,e.id
  `,employeeScope.params);
  const {rows:projectRows} = await client.query(`
    select id,project_code,name,client,manager_id,manager_name,start_date::text,end_date::text,status,billable
    from projects ${projectScope.where} order by name,id
  `,projectScope.params);
  const {rows:assignmentRows} = await client.query(`
    select id,employee_id,project_id,role_on_project,percentage,start_date::text,end_date::text,billable,status
    from project_allocations ${assignmentScope.where} order by project_allocations.start_date desc,project_allocations.id
  `,assignmentScope.params);

  const employees = employeeRows.map(row => ({
    id:row.id,employeeId:row.employee_id,name:row.name,email:row.email,designation:row.designation,department:row.department,
    country:row.country,reportingManagerId:row.reporting_manager_id,primaryCountryDirectorId:String(row.primary_country_director_id),
    mappedCountryDirectorIds:row.mapped_country_director_ids,status:row.status,utilizationEligible:Boolean(row.utilization_eligible),
  }));
  const projects = projectRows.map(row => ({
    id:row.id,projectCode:row.project_code,name:row.name,client:row.client,managerId:String(row.manager_id),managerName:String(row.manager_name),
    startDate:row.start_date,endDate:row.end_date,status:row.status,billable:Boolean(row.billable),
  }));
  const projectById = new Map(projects.map(project => [project.id,project]));
  const allocations = assignmentRows.map(row => ({
    id:row.id,employeeId:row.employee_id,projectId:row.project_id,projectName:projectById.get(row.project_id)?.name ?? row.project_id,
    projectManager:projectById.get(row.project_id)?.managerName ?? '',roleOnProject:row.role_on_project,
    percentage:Number(row.percentage),startDate:row.start_date,endDate:row.end_date,billable:Boolean(row.billable),status:row.status,
  }));
  return {employees,projects,allocations};
};

async function employeeActuals(client, req, employees) {
  const {params,where} = timesheetReadScope(req);
  const workers = '$' + params.push(employees.map(employee => employee.id));
  const {rows:sheets} = await client.query(`
    select distinct on (t.employee_id) t.employee_id,t.billable_hours
    from timesheets t join employees e on e.id=t.employee_id and e.organization_id=t.organization_id and e.legal_entity_id=t.legal_entity_id
    ${where} and t.status='Approved' and t.employee_id=any(${workers}::text[])
    order by t.employee_id,t.week_ending desc
  `,params);
  const {rows:[setting]} = await client.query("select value from system_settings where key='expectedWeeklyHours'");
  const expectedWeeklyHours = Number(setting?.value ?? 40);
  const actuals = new Map(sheets.map(row => [row.employee_id,roundMetric(Number(row.billable_hours)/expectedWeeklyHours*100)]));
  return {actuals,expectedWeeklyHours};
}

async function readOperationalRegister(client, req, command, register, options) {
  const {date,filters,rowIds} = command;
  const requiredDirector = req.user.activeRole === 'CountryDirector' ? req.user.countryDirectorId : null;
  if (register === 'project-registry' && requiredDirector && filters.director !== requiredDirector) return null;
  if (rowIds.length === 0) return operationalRegisterFile(register,command,'');
  const {rows:[employee]} = req.user.activeRole === 'ProjectManager' && req.user.employeeRecordId
    ? await client.query('select name from employees where id=$1',[req.user.employeeRecordId])
    : {rows:[]};
  const user = {
    id:req.user.employeeRecordId || req.user.employeeId || req.user.sub, employeeId:req.user.employeeId,
    role:req.user.activeRole,cdId:req.user.countryDirectorId,name:employee?.name || req.user.username,userName:req.user.username,
  };
  const raw = await readRowSet(client,req,options);
  const isEmployee = register === 'employee-master';
  const isProject = register === 'project-registry';
  const employees = isProject ? raw.employees : withCurrentAllocationPlans(raw.employees,raw.allocations,raw.projects,date);
  const {actuals,expectedWeeklyHours} = isEmployee ? await employeeActuals(client,req,employees) : {};
  const base = {...raw,employees:isEmployee
    ? employees.map(employee => ({...employee,actualUtilization:actuals.get(employee.id) ?? 0})) : employees};
  const scoped = register === 'allocation-control' ? allocationRegisterScope(user,base.employees,base.projects,base.allocations) : base;
  const source = isEmployee ? filterEmployeesByOrgVisibility({user,...base})
    : isProject ? filterProjectsByOrgVisibility({user,...base}) : scoped.allocations;
  const {rows:directors} = isProject ? {rows:[]} : await client.query('select id,name from country_directors');
  const data = operationalRegisterData({...scoped,directors,date});
  const byId = new Map(source.map(row => [row.id,row]));
  const selected = rowIds.map(id => byId.get(id));
  const match = isEmployee ? matchesEmployeeRegister : isProject ? matchesProjectRegister : matchesAllocationRegister;
  if (selected.some(row => !row || !match(row,filters,data))) return null;

  return operationalRegisterFile(register,command,operationalRegisterCsv(register,selected,data),expectedWeeklyHours);
}

function operationalRegisterFile(register, command, csv, expectedWeeklyHours) {
  const {date,filters,rowIds,expectedDigest} = command;
  const reportToken = sha256(operationalRegisterTokenInput(register,date,filters,rowIds,sha256(csv)));
  if (reportToken !== expectedDigest) return null;
  return {
    sourceDate:date, channel:operationalRegisters[register], formatVersion:'workos.' + register + '/1',
    fileName:operationalRegisterFilename(register), csv, recordCount:rowIds.length, reportToken, expectedWeeklyHours,
    filters:{...filters,rowIds},
  };
}

export const createOperationalRegisterExport = (register, options) => scopedCsvExport({
  ...options, label:operationalRegisters[register],
  commandSchema:z.object({
    date:options.dateSchema,
    filters:filterSchemas[register],
    rowIds:z.array(z.string().min(1)).refine(ids=>new Set(ids).size===ids.length),
    expectedDigest:z.string().regex(/^[a-f0-9]{64}$/),
  }).strict(),
}, (client,req,command) => readOperationalRegister(client,req,command,register,options));
