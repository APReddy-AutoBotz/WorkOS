import {useEffect,useState} from 'react';
import {api} from '../services/apiClient';
import {captureWorkApprovalContext,isWorkApprovalContextCurrent,type WorkApprovalContext} from '../services/workApprovals';
import {WorkPeriodNoticeProducer} from './WorkPeriodNoticeProducer';

type WeeklyReport = {period:null} | {period:{id:string;code:string;startsOn:string;endsOn:string};total:number;workers:{id:string;name:string}[]};

function WeeklyResults({date,directorId}:{date:string;directorId:string}) {
  const [result,setResult]=useState<{context:WorkApprovalContext;report:WeeklyReport} | null>(null);
  const [unavailable,setUnavailable]=useState(false);
  const [worker,setWorker]=useState('');
  useEffect(()=>{
    let current=true;
    const context=captureWorkApprovalContext('read');
    const clear=()=>{current=false;setResult(null);setWorker('');setUnavailable(true);};
    const check=()=>{if (!context || !isWorkApprovalContextCurrent(context)) clear();};
    const query=new URLSearchParams({date});
    if (directorId!=='all') query.set('directorId',directorId);
    if (!context || !date) clear();
    else {
      api.requestWithContext<WeeklyReport>('GET','/api/reports/dashboard/missing-submissions?'+query,undefined,context)
        .then(report=>{if(current && isWorkApprovalContextCurrent(context)) setResult({context,report});else if(current) clear();})
        .catch(()=>{if(current) clear();});
    }
    window.addEventListener('workos:organization-scope-switch-requested',clear);
    window.addEventListener('workos:organization-scope-changed',clear);
    window.addEventListener('storage',check);
    window.addEventListener('focus',check);
    return ()=>{current=false;window.removeEventListener('workos:organization-scope-switch-requested',clear);
      window.removeEventListener('workos:organization-scope-changed',clear);window.removeEventListener('storage',check);window.removeEventListener('focus',check);};
  },[date,directorId]);
  if(unavailable || (result && !isWorkApprovalContextCurrent(result.context))) return <p role="status">Submission report unavailable.</p>;
  if(!result) return <p role="status">Loading weekly submissions…</p>;
  const report=result.report;
  if(!report.period) return <p role="status">No unique weekly reporting period covers this date.</p>;
  return <>
    <p>{report.period.code} · {report.period.startsOn} – {report.period.endsOn}</p>
    <p>{report.total===0 ? 'No missing submissions found in your scope for this week.' : `${report.total} without a recorded submission`}</p>
    {report.workers.map(row=><div key={row.id} className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 p-3">
      <span>{row.name}</span>{captureWorkApprovalContext('configure') && <button type="button" className="underline" onClick={()=>setWorker(row.id)}>Review reminder</button>}
    </div>)}
    {report.total>report.workers.length && <p>Showing the first {report.workers.length} workers by name.</p>}
    {worker && <div key={worker}><WorkPeriodNoticeProducer source={{workerId:worker,periodId:report.period.id}}/></div>}
  </>;
}

export function MissingSubmissionReview({directorId}:{directorId:string}) {
  const [date,setDate]=useState(()=>new Date().toISOString().slice(0,10));
  const [refresh,setRefresh]=useState(0);
  return <section aria-label="Weekly missing timesheets" className="space-y-3 text-xs">
    <h3 className="font-semibold">Missing timesheets</h3>
    <label>Week containing <input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
    <button type="button" className="underline" onClick={()=>setRefresh(v=>v+1)}>Refresh</button>
    <div key={JSON.stringify([date,directorId,refresh])}><WeeklyResults date={date} directorId={directorId}/></div>
  </section>;
}
