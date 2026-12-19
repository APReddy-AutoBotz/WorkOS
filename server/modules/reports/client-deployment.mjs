import {calculatePlannedLoad,loadForecastProjects} from '../planning/native-forecast-service.mjs';
import {calculateWorkerCapacity} from '../planning/capacity-resolver.mjs';
import {calculateScopedCapacity,loadCapacitySourceBatch} from '../planning/worker-capacity-service.mjs';
import {compareHours,sumHours} from '../../../shared/work-hours.mjs';
import {actualPercent} from '../../../shared/actual-work.mjs';

export async function clientDeployment(db,req,date,directorId,employeeScope,projectScope) {
  const {organizationId,legalEntityId}=req.organizationScope;
  const params=[organizationId,legalEntityId,date,directorId];
  const employees=employeeScope(req,params,'e'),projects=projectScope(req,params,'p');
  const {rows}=await db.query(`
    select a.id,a.employee_id,a.project_id,a.status,a.start_date::text,a.end_date::text,
      trim_scale(a.fixed_hours)::text fixed_hours,trim_scale(a.percentage)::text percentage,
      resource_assignment_revision(a) revision,v.id version_id,v.source_revision,
      e.status worker_status,e.legal_entity_id,e.joining_date::text,e.exit_date::text,
      p.client,(p.billable and a.billable) billable
    from project_allocations a
    join employees e on e.id=a.employee_id and e.legal_entity_id=a.legal_entity_id and e.organization_id=a.organization_id
    join projects p on p.id=a.project_id and p.legal_entity_id=a.legal_entity_id and p.organization_id=a.organization_id
    left join lateral (select id,source_revision from assignment_versions
      where assignment_id=a.id and organization_id=a.organization_id and legal_entity_id=a.legal_entity_id
      order by sequence desc limit 1) v on true
    where a.organization_id=$1 and a.legal_entity_id=$2 and a.status='Active'
      and $3::date between a.start_date and a.end_date and (${employees}) and (${projects})
      and ($4::text is null or e.primary_country_director_id=$4 or exists
        (select from employee_country_director_map m where m.employee_id=e.id and m.country_director_id=$4))
    order by a.employee_id,a.id limit 1001`,params);
  const unavailable={date,status:'unavailable'};
  if(rows.length>1000)return unavailable;
  const authority=await loadForecastProjects(db,req,[...new Set(rows.map(row=>row.project_id))]);
  if(authority.limited)return unavailable;
  const states=new Map(authority.loaded.map(source=>[source.project.id,source]));
  const byWorker=new Map(),clients=new Map();
  for(const row of rows){
    if(!byWorker.has(row.employee_id))byWorker.set(row.employee_id,[]);
    byWorker.get(row.employee_id).push(row);
  }
  // Only the joined, scoped workers above may enter the capacity reader.
  // Fixed hours need the entire assignment window for redistribution.
  const dailyWorkers=[];
  for(const [id,assignments] of byWorker){
    if(assignments.some(row=>row.fixed_hours!==null))continue;
    const row=assignments[0];
    dailyWorkers.push({id,status:row.worker_status,legalEntityId:row.legal_entity_id,
      joiningDate:row.joining_date,exitDate:row.exit_date});
  }
  const dailyCapacity=new Map();
  const batchSize=100;
  for(let offset=0;offset<dailyWorkers.length;offset+=batchSize){
    const workers=dailyWorkers.slice(offset,offset+batchSize);
    const sources=await loadCapacitySourceBatch(db,req,workers,date,date);
    for(const worker of workers){
      dailyCapacity.set(worker.id,calculateWorkerCapacity(sources.get(worker.id),date,date));
    }
  }
  for(const [worker,assignments] of byWorker){
    const plan=await calculatePlannedLoad(assignments,{startsOn:date,endsOn:date,sourceReason:null,points:[]},states,
      (from,to)=>dailyCapacity.has(worker)
        ? {result:dailyCapacity.get(worker)}
        : calculateScopedCapacity(db,req,worker,from,to,employeeScope),true);
    if(!plan.assignmentLoads)return unavailable;
    for(const row of assignments){
      const hours=plan.assignmentLoads.get(row.id);
      if(!hours||hours==='0')continue;
      const entry=clients.get(row.client)??{client:row.client,people:new Set(),projects:new Set(),hours:'0',billableHours:'0'};
      entry.people.add(worker);
      entry.projects.add(row.project_id);
      entry.hours=sumHours([entry.hours,hours]);
      if(row.billable)entry.billableHours=sumHours([entry.billableHours,hours]);
      clients.set(row.client,entry);
    }
  }
  const distribution=[...clients.values()].map(entry=>({...entry,people:entry.people.size,projects:entry.projects.size}))
    .sort((a,b)=>compareHours(b.hours,a.hours)||a.client.localeCompare(b.client));
  const hours=sumHours(distribution.map(row=>row.hours));
  return {date,status:'available',hours,clients:distribution,
    topThreeShare:hours==='0'?null:actualPercent(sumHours(distribution.slice(0,3).map(row=>row.hours)),hours)};
}
