import {useCallback,useEffect,useRef,useState} from 'react';
import {actualPercent} from '../../shared/actual-work.mjs';
import {canonicalHours} from '../../shared/work-hours.mjs';
import {validCapabilityDate} from '../../shared/workforce-capabilities.mjs';
import {api,checkBackend,isDemoFallbackAllowed} from './apiClient';
import {captureOwnWorkContext,isOwnWorkContextCurrent,type OwnWorkContext} from './ownWorkPlanning';

type CurrentLoad={
  workerId:string;
  date:string;
} & (
  {status:'available';plannedHours:string;eligibleHours:string;displayPercent:string} |
  {status:'not_applicable';plannedHours:string;eligibleHours:'0';displayPercent:null}
);
type PlannedLoadState={status:'loading'|'unavailable'|'demo'} | {status:'ready';load:CurrentLoad};

const exactHours=(value:unknown):value is string=>typeof value==='string' && canonicalHours(value)===value;

const readCurrentLoad=async(context:OwnWorkContext):Promise<CurrentLoad|null>=>{
  const result=await api.requestWithContext<Record<string,unknown>>('GET','/api/v1/my-work-planning/current-load',undefined,context);
  if(result.organizationId!==context.scope.organizationId || result.legalEntityId!==context.scope.legalEntityId
    || typeof result.workerId!=='string' || !result.workerId || !validCapabilityDate(result.date)){
    throw new Error('Current planned load could not be confirmed.');
  }
  if(result.status==='unavailable')return null;

  const {plannedHours,eligibleHours,displayPercent}=result;
  if(!exactHours(plannedHours) || !exactHours(eligibleHours))throw new Error('Current planned load is invalid.');
  const binding={workerId:result.workerId,date:result.date as string};
  if(result.status==='not_applicable' && eligibleHours==='0' && displayPercent===null){
    return {...binding,status:'not_applicable',plannedHours,eligibleHours,displayPercent:null};
  }
  const checked=actualPercent(plannedHours,eligibleHours)?.displayPercent;
  if(result.status!=='available' || typeof displayPercent!=='string' || displayPercent!==checked){
    throw new Error('Current planned load is invalid.');
  }
  return {...binding,status:'available',plannedHours,eligibleHours,displayPercent};
};

export function useOwnPlannedLoad(){
  const [state,setState]=useState<PlannedLoadState>({status:'loading'});
  const generation=useRef(0);
  const owner=useRef<OwnWorkContext|null>(null);
  const reload=useCallback(async()=>{
    const attempt=++generation.current;
    const isCurrent=()=>generation.current===attempt;
    const context=captureOwnWorkContext(isCurrent);
    owner.current=context;
    setState({status:'loading'});
    try{
      if(isDemoFallbackAllowed() && !await checkBackend()){
        if(isCurrent())setState({status:'demo'});
        return;
      }
      if(!context || !isOwnWorkContextCurrent(context)){
        if(isCurrent())setState({status:'unavailable'});
        return;
      }
      const load=await readCurrentLoad(context);
      if(isOwnWorkContextCurrent(context))setState(load?{status:'ready',load}:{status:'unavailable'});
    }catch{
      if(isCurrent())setState({status:'unavailable'});
    }
  },[]);

  useEffect(()=>{
    const invalidate=()=>{
      ++generation.current;
      owner.current=null;
      setState({status:'unavailable'});
    };
    const check=()=>{if(owner.current && !isOwnWorkContextCurrent(owner.current))invalidate();};
    const scopeEvents=['workos:organization-scope-switch-requested','workos:organization-scope-changed'];
    scopeEvents.forEach(event=>window.addEventListener(event,invalidate));
    window.addEventListener('storage',check);
    window.addEventListener('focus',check);
    void reload();
    return()=>{
      ++generation.current;
      scopeEvents.forEach(event=>window.removeEventListener(event,invalidate));
      window.removeEventListener('storage',check);
      window.removeEventListener('focus',check);
    };
  },[reload]);

  return {state,reload};
}
