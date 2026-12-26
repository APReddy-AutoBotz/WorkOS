import {useCallback,useEffect,useRef,useState} from 'react';
import {actualWorkService,captureActualContext,isActualContextCurrent,type ActualContext,type LatestActualWork} from './actualWork';

type EmployeeActualState =
  | {status: 'loading' | 'unavailable'}
  | {status: 'ready'; data: LatestActualWork};

export function useEmployeeActual() {
  const [state,setState]=useState<EmployeeActualState>({status:'loading'});
  const request=useRef(0);
  const context=useRef<ActualContext|null>(null);
  const reload=useCallback(async()=>{
    const attempt=++request.current;
    const owner=captureActualContext('own',()=>attempt===request.current);
    context.current=owner;
    if(!owner){setState({status:'unavailable'});return;}
    setState({status:'loading'});
    try{
      const data=await actualWorkService.latest(owner);
      if(isActualContextCurrent(owner))setState({status:'ready',data});
    }catch{
      if(attempt===request.current)setState({status:'unavailable'});
    }
  },[]);
  useEffect(()=>{
    const invalidate=()=>{
      ++request.current;
      context.current=null;
      setState({status:'unavailable'});
    };
    const check=()=>{if(context.current&&!isActualContextCurrent(context.current))invalidate();};
    window.addEventListener('workos:organization-scope-switch-requested',invalidate);
    window.addEventListener('workos:organization-scope-changed',invalidate);
    window.addEventListener('storage',check);
    window.addEventListener('focus',check);
    void reload();
    return()=>{
      ++request.current;
      window.removeEventListener('workos:organization-scope-switch-requested',invalidate);
      window.removeEventListener('workos:organization-scope-changed',invalidate);
      window.removeEventListener('storage',check);
      window.removeEventListener('focus',check);
    };
  },[reload]);
  return {state,reload};
}

export {employeeActualGaps} from '../../shared/employee-actual-gaps.mjs';

export function describeEmployeeActual(state: EmployeeActualState, employeeId?: string) {
  if(state.status==='loading')return {value:'Loading…',detail:'Latest approved work week',result:null};
  if(state.status!=='ready')return {value:'Unavailable',detail:'Latest approved work week could not be loaded.',result:null};
  const period=state.data.period;
  if(!period)return {value:'—',detail:'No approved work week through '+state.data.asOfDate+'.',result:null};
  if(period.worker.id!==employeeId)return {value:'Unavailable',detail:'Reload for your current employee record.',result:null};
  const {result}=period;
  const value=result.percentage ? result.percentage.displayPercent+'%' : result.status==='not_applicable' ? 'Not applicable' : 'Unavailable';
  return {value,detail:`${result.startsOn} to ${result.endsOn}`,result};
}
