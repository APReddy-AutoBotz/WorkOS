import {z} from 'zod';
import {actualPercent} from '../../../shared/actual-work.mjs';
import {resolveActualOwnWorker} from './actual-work-service.mjs';
import {calculatePlannedLoad,loadScopedPlannedInputs} from './native-forecast-service.mjs';
import {calculateScopedCapacity} from './worker-capacity-service.mjs';

const query=z.object({}).strict();

export const createOwnPlannedLoadHandler=({pool,buildEmployeeScopeWhere,buildProjectScopeWhere,logError})=>async(req,res)=>{
  if(!query.safeParse(req.query).success){
    return res.status(400).json({error:'Current load uses the signed-in worker and today’s UTC date.',code:'OWN_PLANNED_LOAD_INVALID'});
  }

  let client;
  try{
    client=await pool.connect();
    await client.query('begin isolation level repeatable read read only');
    const {id:workerId}=await resolveActualOwnWorker(client,req,buildEmployeeScopeWhere);
    const {rows:[{date}]}=await client.query("select to_char((now() at time zone 'UTC')::date, 'YYYY-MM-DD') date");
    const result=await readDailyLoad(client,req,workerId,date,{buildEmployeeScopeWhere,buildProjectScopeWhere});
    await client.query('commit');
    const {organizationId,legalEntityId}=req.organizationScope;
    res.set('Cache-Control','no-store').json({organizationId,legalEntityId,workerId,date,...result});
  }catch(error){
    await client?.query('rollback').catch(()=>{});
    if(error.statusCode)return res.status(error.statusCode).json({error:error.message,code:error.code});
    logError(error);
    res.status(503).json({error:'Current planned load is unavailable.',code:'OWN_PLANNED_LOAD_UNAVAILABLE'});
  }finally{
    client?.release();
  }
};

export async function readDailyLoad(client,req,workerId,date,{buildEmployeeScopeWhere,buildProjectScopeWhere}) {
  const {rows,projects,sourceReason}=await loadScopedPlannedInputs(
    client,req,workerId,date,date,buildProjectScopeWhere,{activeOnly:true});
  let result={status:'unavailable',plannedHours:null,eligibleHours:null,displayPercent:null};
  if(!sourceReason){
    const states=new Map(projects.loaded.map(source=>[source.project.id,source]));
    const {periodLoad:{plannedHours,eligibleHours}}=await calculatePlannedLoad(rows,
      {startsOn:date,endsOn:date,sourceReason:null,points:[]},states,
      (from,to)=>calculateScopedCapacity(client,req,workerId,from,to,buildEmployeeScopeWhere));
    if(plannedHours!==null && eligibleHours!==null){
      const percentage=actualPercent(plannedHours,eligibleHours);
      result={status:percentage?'available':'not_applicable',plannedHours,eligibleHours,
        displayPercent:percentage?.displayPercent??null};
    }
  }

  return result;
}
