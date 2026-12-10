import {useRef,useState,type FormEvent} from 'react';
import {ApiClientError} from '../services/apiClient';
import {commercialDraftingService,isCommercialDraftingContextCurrent,type CommercialDraftingContext,
  type ServiceMarginBaseCommand,type ServiceMarginBaseSource} from '../services/commercialDrafting';

type Inspection=Awaited<ReturnType<typeof commercialDraftingService.serviceMarginBase>>;
const button='rounded border px-3 py-1.5 disabled:opacity-50';
const field='block w-full rounded border p-2';

export function ServiceMarginBase({source,context}:{source:ServiceMarginBaseSource;context:CommercialDraftingContext}) {
  const [data,setData]=useState<Inspection>();
  const [pending,setPending]=useState<ServiceMarginBaseCommand>();
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState<{text:string;error?:boolean}>();
  const locked=useRef(false);
  const current=()=>isCommercialDraftingContextCurrent(context);
  const run=async(action:()=>Promise<void>,saving=false)=>{
    if(locked.current || !current()) return;
    locked.current=true;
    setBusy(true);
    setMessage(undefined);
    try {await action();}
    catch(error){
      if(current()){
        if(!saving || (error instanceof ApiClientError && [403,404,409].includes(error.status))){
          setPending(undefined);
          setData(undefined);
          setMessage({text:error instanceof ApiClientError ? error.message : 'Inspect the retained month and dated exchange rate again.',error:true});
        }else setMessage({text:'The save could not be confirmed. Retry the original conversion or inspect the retained month.',error:true});
      }
    }finally{
      locked.current=false;
      if(current()) setBusy(false);
    }
  };
  const inspect=(revision?:number)=>void run(async()=>{
    const result=await commercialDraftingService.serviceMarginBase(source,context,revision);
    if(current()){setData(result);setPending(undefined);}
  });
  const retain=(command:ServiceMarginBaseCommand)=>{
    if(!data) return;
    void run(async()=>{
      setPending(command);
      const result=await commercialDraftingService.retainServiceMarginBase(source,context,data.marginId,command);
      if(!current()) return;
      setPending(undefined);
      setData({...data,saved:result.saved,latestRevision:Math.max(data.latestRevision,result.saved.revision)});
      setMessage({text:'Retained base-currency margin revision '+result.saved.revision+'.'});
    },true);
  };

  const offer=data?.offer,rate=offer?.rate,saved=data?.saved;
  const hasRate=!!offer && (!!rate || offer.baseCurrency===source.currency);
  const submit=(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    if(!offer || !hasRate || pending) return;
    const form=new FormData(event.currentTarget);
    retain({profileId:offer.profileId,rateId:rate?.id ?? null,previousId:saved?.id ?? null,requestId:crypto.randomUUID(),
      precision:Number(form.get('precision')),rounding:form.get('rounding') as ServiceMarginBaseCommand['rounding'],
      reason:String(form.get('reason')).trim()});
  };
  return <section aria-label="Managed-service base-currency margin" className="my-3 space-y-3 rounded border p-3">
    <h6>Organization base currency</h6>
    <button type="button" className={button} disabled={busy} onClick={()=>inspect()}>Inspect base-currency margin</button>
    {message && <p role={message.error?'alert':'status'}>{message.text}</p>}
    {data && <p>Native month version {source.version} · retained {data.retainedAt.slice(0,10)} UTC · rate date {data.rateDate}</p>}
    {data && !offer && <p>Organization base currency is unavailable on the rate date.</p>}
    {offer && !rate && <p>{hasRate ? 'The native month is already in the organization base currency.'
      : 'No configured exchange rate matches the retained month.'}</p>}
    {rate && <p>1 {rate.fromCurrency} = {rate.rate} {rate.toCurrency} · rate revision {rate.revision} · {rate.sourceReference}</p>}
    {pending && <button type="button" className={button} disabled={busy} onClick={()=>retain(pending)}>Retry original margin conversion</button>}
    {context.canRetainServiceMargin && hasRate && (saved?.revision??0)===data?.latestRevision && <form onSubmit={submit} aria-label="Retain managed-service base-currency margin">
      <fieldset disabled={busy || !!pending} className="grid gap-2 sm:grid-cols-2">
        <label>Margin conversion decimal places<select name="precision" className={field} defaultValue="2">
          {[0,1,2,3,4].map(n=><option key={n}>{n}</option>)}
        </select></label>
        <label>Margin conversion rounding<select name="rounding" className={field} defaultValue="HALF_EVEN">
          <option value="HALF_UP">Half up</option><option value="HALF_EVEN">Half even</option><option value="DOWN">Toward zero</option>
        </select></label>
        <label>Margin conversion reason<input name="reason" className={field} minLength={3} maxLength={1000} required/></label>
        <button className={button}>Retain base-currency margin</button>
      </fieldset>
    </form>}
    {saved && <div className="break-words rounded border p-2">
      <p className="font-semibold">Retained base-currency margin revision {saved.revision}</p>
      <p>{saved.result.currency} {saved.result.billable} registered billable value · {saved.result.retainedCost} retained worker cost</p>
      <p>{saved.result.margin===null ? 'Gross margin unavailable with incomplete native coverage.'
        : 'Gross margin '+saved.result.margin+' · '+(saved.result.marginPercent===null?'percentage unavailable':saved.result.marginPercent+'%')}</p>
      {saved.rateEvidence && <p>Retained rate revision {saved.rateEvidence.revision} · {saved.rateEvidence.sourceReference}</p>}
      <p>{saved.precision} decimal places · {{HALF_UP:'half up',HALF_EVEN:'half even',DOWN:'toward zero'}[saved.rounding]} · {saved.reason}</p>
      {saved.revision>1 && <button type="button" className={button} disabled={busy} onClick={()=>inspect(saved.revision-1)}>Previous base-currency margin revision</button>}
    </div>}
  </section>;
}
