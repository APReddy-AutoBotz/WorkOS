import {useState} from 'react';
import {ApiClientError} from '../services/apiClient';
import {governedTmValuations,type TmRetainedPeriodRef,type TmPeriodTotal} from '../services/governedTmValuations';
import type {RateContext} from '../services/rateCandidates';

type Inspection=Awaited<ReturnType<typeof governedTmValuations.inspectBasePeriod>>;
type MemberPage=Awaited<ReturnType<typeof governedTmValuations.basePeriodMembers>>;
type Props={key?:string; period:TmRetainedPeriodRef; disabled:boolean; canCreate:boolean;
  run:(work:(context:RateContext)=>Promise<void>)=>Promise<void>};
const button='rounded border px-3 py-1.5 disabled:opacity-50';

function Totals({title,rows}:{title:string;rows:TmPeriodTotal[]}) {
  return <div className="overflow-x-auto">
    <table className="w-full text-left tabular-nums">
      <caption>{title}</caption>
      <thead><tr>{['Currency','Entries','Hours','Billable value','Cost','Gross margin','Margin %']
        .map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{rows.map(row=><tr key={row.currency}>
        <th scope="row">{row.currency}</th><td>{row.entryCount}</td><td>{row.hours}</td><td>{row.billable}</td>
        <td>{row.cost}</td><td>{row.margin}</td><td>{row.marginPercent===null ? 'Unavailable' : row.marginPercent+'%'}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

export function TmBasePeriodPanel({period,disabled,canCreate,run}:Props) {
  const [data,setData]=useState<Inspection>();
  const [members,setMembers]=useState<MemberPage>();
  const [feedback,setFeedback]=useState<{message:string;error?:boolean}>();
  const inspect=(revision?:number)=>void run(async c=>{
    setFeedback(undefined);
    const next=await governedTmValuations.inspectBasePeriod(period,c,revision);
    setMembers(undefined);
    setData(next);
  });
  const retain=()=>void run(async c=>{
    const key=data?.preview.evidenceKey;
    if(!key || !canCreate) return;
    setFeedback(undefined);
    try {
      const result=await governedTmValuations.retainBasePeriod(period,key,c);
      setMembers(undefined);
      setData(prior=>prior && {...prior,retained:result.retained});
      setFeedback({message:(result.replayed?'Opened retained base-currency report ':'Retained base-currency report ')+result.retained.revision+'.'});
    } catch(error) {
      if(error instanceof ApiClientError && error.code==='TM_BASE_PERIOD_CHANGED'){
        setData(undefined);
        setMembers(undefined);
        setFeedback({message:'The period coverage changed. Inspect it again before retaining.',error:true});
      } else setFeedback({message:'The save could not be confirmed. Inspect the period again or retry the inspected report.',error:true});
    }
  });
  const sourcePage=(snapshotId:string,offset=0)=>void run(async c=>{
    setMembers(await governedTmValuations.basePeriodMembers(period,snapshotId,offset,c));
  });
  const preview=data?.preview;
  const saved=data?.retained;
  const isSaved=Boolean(preview?.evidenceKey && preview.evidenceKey===saved?.evidenceKey);
  const missingProfiles=preview?.coverage.missingBaseProfiles ?? 0;
  const missingConversions=preview?.coverage.missingConversions ?? 0;

  return <section aria-label="Organization base currency period" className="my-3 space-y-3 rounded border p-3">
    <h4>Organization base currency period</h4>
    <button type="button" className={button} disabled={disabled} onClick={()=>inspect()}>Inspect base-currency period</button>
    {feedback&&<p role={feedback.error?'alert':'status'}>{feedback.message}</p>}
    {preview && <>
      <p>{preview.coverage.sourceCount-missingProfiles-missingConversions} of {preview.coverage.sourceCount} period entries covered.</p>
      {missingProfiles>0 && <p>Entries missing a dated organization base currency · {missingProfiles}</p>}
      {missingConversions>0 && <p>Entries missing a retained conversion · {missingConversions}</p>}
      {!isSaved && preview.evidenceKey && <Totals title="Inspected base-currency totals" rows={preview.coverage.totals}/>}
      {!isSaved && preview.evidenceKey && canCreate && <button type="button" className={button} disabled={disabled} onClick={retain}>
        Retain base-currency period
      </button>}
    </>}
    {saved && <>
      <Totals title={'Retained base-currency report '+saved.revision} rows={saved.summary.totals}/>
      <p>Recorded by {saved.activeRole} on <time dateTime={saved.createdAt}>{saved.createdAt}</time>.</p>
      {saved.revision>1 && <button type="button" className={button} disabled={disabled} onClick={()=>inspect(saved.revision-1)}>
        Open previous base-currency report
      </button>}
      {!members && <button type="button" className={button} disabled={disabled} onClick={()=>sourcePage(saved.id)}>
        Show retained conversion sources
      </button>}
    </>}
    {saved && members && <>
      <ol aria-label="Retained conversion sources" className="space-y-2">
        {members.members.map(row=><li key={row.valuationId} className="break-words rounded border p-2">
          <strong>{row.workDate} · {row.baseCurrency}</strong>
          <p>Billable {row.billable} · Cost {row.cost} · {row.hours} hours</p>
          <p>Source valuation {row.valuationId}</p>
          {row.baseValuationId ? <p>Conversion {row.baseValuationId} · Exchange-rate version {row.rateId}</p>
            : <p>Engagement and base currency match.</p>}
        </li>)}
      </ol>
      {members.offset>0 && <button type="button" className={button} disabled={disabled}
        onClick={()=>sourcePage(saved.id,Math.max(0,members.offset-25))}>Previous conversion sources</button>}
      {members.offset+members.members.length<members.count && <button type="button" className={button} disabled={disabled}
        onClick={()=>sourcePage(saved.id,members.offset+members.members.length)}>Next conversion sources</button>}
    </>}
  </section>;
}
