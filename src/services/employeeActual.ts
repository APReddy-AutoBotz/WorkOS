import {useCallback,useEffect,useRef,useState} from 'react';
import {actualWorkService,captureActualContext,isActualContextCurrent,type ActualContext,type ActualResult,type LatestActualWork} from './actualWork';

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

// Only describe evidence from a decoded, employee-bound period. Never display
// a server diagnostic or infer a missing profile from an unavailable total.
export function employeeActualGaps(result: ActualResult): string[] {
  if (result.status !== 'unavailable') return [];
  const reasons = new Set(result.reasonCodes);
  const gaps: string[] = [];
  if (reasons.has('APPROVED_CATEGORY_UNMAPPED')) {
    gaps.push('Some approved work has no recorded category.');
  } else if (reasons.has('APPROVED_CATEGORY_INVALID')) {
    gaps.push('A category recorded with approved work could not be verified.');
  }
  if (reasons.has('APPROVAL_EVIDENCE_UNAVAILABLE') || reasons.has('APPROVED_WORK_EVIDENCE_MISMATCH')) {
    gaps.push('Some approved entries could not be matched to their approval records.');
  }
  if (reasons.has('ACTUAL_SOURCE_LIMIT')) {
    gaps.push('This week has too many records to verify in one calculation.');
  }
  if (reasons.has('CAPACITY_UNAVAILABLE')) {
    gaps.push(result.capacity.reasonCodes.includes('CAPACITY_PROFILE_NOT_ADOPTED')
      ? 'Your capacity profile does not cover every day of this week.'
      : 'Your eligible capacity could not be verified for the full week.');
  }
  return gaps.length ? gaps : ['The records for this week could not be verified.'];
}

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
