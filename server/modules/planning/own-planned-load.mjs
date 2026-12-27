import {z} from 'zod';
import {actualPercent} from '../../../shared/actual-work.mjs';
import {capacityDateCount,shiftCapacityDate,validCapacityRange} from '../../../shared/worker-capacity.mjs';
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

// One scoped planning read for the entire question. The native calculation may
// read beyond these dates to distribute a fixed-hours assignment over its full term.
export async function readPlannedDays(client,req,workerId,startsOn,endsOn,{buildEmployeeScopeWhere,buildProjectScopeWhere}) {
  if (!validCapacityRange(startsOn,endsOn) || capacityDateCount(startsOn,endsOn)>7)
    throw new RangeError('Choose up to seven consecutive dates.');
  const {rows,projects,sourceReason}=await loadScopedPlannedInputs(
    client,req,workerId,startsOn,endsOn,buildProjectScopeWhere,{activeOnly:true});
  if (sourceReason) return null;

  const points=Array.from({length:capacityDateCount(startsOn,endsOn)},(_,i)=>({date:shiftCapacityDate(startsOn,i)}));
  const states=new Map(projects.loaded.map(source=>[source.project.id,source]));
  const eligible=new Map();
  const {plannedHours,periodLoad}=await calculatePlannedLoad(rows,{startsOn,endsOn,sourceReason,points},states,
    async (from,to)=>{
      const capacity=await calculateScopedCapacity(client,req,workerId,from,to,buildEmployeeScopeWhere);
      for (const day of capacity.result.days) {
        if (day.date>=startsOn && day.date<=endsOn && day.status==='available')
          eligible.set(day.date,day.eligibleHoursExact);
      }
      return capacity;
    });
  // Never compare dates using partial project coverage or incomplete capacity.
  if (periodLoad.plannedHours===null || periodLoad.eligibleHours===null ||
      points.some(({date})=>eligible.get(date)==null)) return null;
  return points.map(({date},i)=>({
    date,eligibleHours:eligible.get(date),plannedHours:eligible.get(date)==='0' ? '0' : plannedHours[i],
  }));
}

export async function readDailyLoad(client,req,workerId,date,options) {
  const days=await readPlannedDays(client,req,workerId,date,date,options);
  return dailyLoad(days?.[0]);
}

export function dailyLoad(day) {
  if (!day) return {status:'unavailable',plannedHours:null,eligibleHours:null,displayPercent:null};
  const {plannedHours,eligibleHours}=day;
  const percentage=actualPercent(plannedHours,eligibleHours);
  return {status:percentage?'available':'not_applicable',plannedHours,eligibleHours,
    displayPercent:percentage?.displayPercent??null};
}
