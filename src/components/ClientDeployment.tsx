import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {api} from '../services/apiClient';
import {captureNativeContext,isNativeContextCurrent} from '../services/nativeForecast';

type Report={status:'unavailable'}|{status:'available';hours:string;topThreeShare:null|{displayPercent:string};
  clients:{client:string;people:number;projects:number;hours:string;billableHours:string}[]};

function DeploymentResults({date,directorId}:{date:string;directorId:string}){
  const [context]=useState(()=>captureNativeContext());
  const [report,setReport]=useState<Report|null>(null);
  useEffect(()=>{
    let active=true;
    const invalidate=()=>{active=false;setReport({status:'unavailable'});};
    const check=()=>{if(!context||!isNativeContextCurrent(context))invalidate();};
    const query=new URLSearchParams({date});
    if(directorId!=='all')query.set('directorId',directorId);
    if(!context||!date)invalidate();
    else api.requestWithContext<Report>('GET','/api/reports/dashboard/client-deployment?'+query,undefined,context)
      .then(value=>{if(active)setReport(isNativeContextCurrent(context)?value:{status:'unavailable'});})
      .catch(()=>{if(active)invalidate();});
    window.addEventListener('workos:organization-scope-switch-requested',invalidate);
    window.addEventListener('workos:organization-scope-changed',invalidate);
    window.addEventListener('storage',check);
    window.addEventListener('focus',check);
    return ()=>{active=false;window.removeEventListener('workos:organization-scope-switch-requested',invalidate);
      window.removeEventListener('workos:organization-scope-changed',invalidate);
      window.removeEventListener('storage',check);window.removeEventListener('focus',check);};
  },[context,date,directorId]);
  if(!context||!isNativeContextCurrent(context)||report?.status==='unavailable')return <p role="status">Client deployment unavailable.</p>;
  if(!report)return <p role="status">Loading planned hours…</p>;
  if(!report.clients.length)return <p>No eligible hours planned in this scope on this date.</p>;
  return <><p>{report.hours} planned hours across {report.clients.length} clients · Top three share {report.topThreeShare?.displayPercent}%</p>
    <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>
      {['Client','People','Projects','Planned hours','Billable planned hours'].map(label=><th key={label} scope="col">{label}</th>)}
    </tr></thead><tbody>{report.clients.map(row=><tr key={row.client}>
      <th scope="row"><Link to={'/projects?client='+encodeURIComponent(row.client)}>{row.client}</Link></th>
      <td>{row.people}</td><td>{row.projects}</td><td>{row.hours}</td><td>{row.billableHours}</td>
    </tr>)}</tbody></table></div></>;
}

export function ClientDeployment({directorId,asOfDate}:{directorId:string;asOfDate?:string}){
  const [selectedDate,setDate]=useState(()=>new Date().toISOString().slice(0,10));
  const date=asOfDate ?? selectedDate;
  const [refresh,setRefresh]=useState(0);
  return <section aria-label="Client planned hours" className="space-y-3">
    {asOfDate !== undefined ? <span>Planning date <time dateTime={date}>{date}</time></span> : <label>Planning date <input type="date" value={date} onChange={event=>setDate(event.target.value)}/></label>}
    <button type="button" className="ml-3 underline" onClick={()=>setRefresh(n=>n+1)}>Refresh</button>
    <div key={JSON.stringify([date,directorId,refresh])}><DeploymentResults date={date} directorId={directorId}/></div>
  </section>;
}
