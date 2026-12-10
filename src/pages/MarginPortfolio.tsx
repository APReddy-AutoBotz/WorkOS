import {useState} from 'react';
import {commercialDraftingService,isCommercialDraftingContextCurrent,type CommercialDraftingContext} from '../services/commercialDrafting';

const labels={Below:'Below threshold',AtOrAbove:'At or above threshold',Unavailable:'Percentage unavailable',Unretained:'No retained version'};
export function MarginPortfolio({context,today}:{context:CommercialDraftingContext;today:string}) {
  const [month,setMonth]=useState(today.slice(0,7));
  const [threshold,setThreshold]=useState('');
  const [showBase,setShowBase]=useState(false);
  const [page,setPage]=useState<Awaited<ReturnType<typeof commercialDraftingService.portfolioMargins>>|null>(null);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState('');
  const [retryAfter,setRetryAfter]=useState<string|null>(null);
  async function inspect(after:string|null) {
    setPending(true); setError(''); setPage(null); setRetryAfter(null);
    try {
      const result=await commercialDraftingService.portfolioMargins(month+'-01',threshold,after,context,showBase);
      if (isCommercialDraftingContextCurrent(context)) setPage(result);
    } catch {
      if (isCommercialDraftingContextCurrent(context)) {
        setRetryAfter(after);
        setError('Could not load the margin portfolio. Review your access and try again.');
      }
    } finally {setPending(false);}
  }
  return <section aria-label="Managed-service margin portfolio">
    <h3>Managed-service margin portfolio</h3>
    <fieldset disabled={pending}>
      <label>Portfolio month<input type="month" value={month} max={today.slice(0,7)} onChange={e=>{setMonth(e.target.value);setPage(null);setError('');setRetryAfter(null);}}/></label>
      <label>Margin threshold (%)<input value={threshold} onChange={e=>{setThreshold(e.target.value);setPage(null);setError('');setRetryAfter(null);}}/></label>
      <label><input type="checkbox" checked={showBase} onChange={e=>{setShowBase(e.target.checked);setPage(null);setError('');setRetryAfter(null);}}/>
        Show organization-base currency</label>
      <button type="button" disabled={!month || month>today.slice(0,7) || !/^-?(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(threshold)} onClick={()=>void inspect(null)}>Inspect portfolio</button>
      {page?.baseCurrency && <section aria-label="Organization-base portfolio coverage">
        <p>{page.baseCurrency.coverage.complete} of {page.baseCurrency.coverage.visible} visible engagements have complete base-currency margins.</p>
        {page.baseCurrency.coverage.complete<page.baseCurrency.coverage.visible && <p>Portfolio totals unavailable.
          {' '}{page.baseCurrency.coverage.unretained} without a native month · {page.baseCurrency.coverage.unconverted} without a conversion
          {' · '}{page.baseCurrency.coverage.incomplete} with incomplete costs or billing evidence.</p>}
        {page.baseCurrency.totals.length>0 && <table><caption>Organization-base portfolio totals</caption>
          <thead><tr><th>Currency</th><th>Engagements</th><th>Registered billable</th><th>Retained worker cost</th><th>Margin</th><th>Margin (%)</th></tr></thead>
          <tbody>{page.baseCurrency.totals.map(total=><tr key={total.currency}><td>{total.currency}</td><td>{total.engagementCount}</td>
            <td>{total.billable}</td><td>{total.retainedCost}</td><td>{total.margin}</td><td>{total.marginPercent??'Unavailable'}</td></tr>)}</tbody>
        </table>}
      </section>}
      {page && (page.items.length ? <table><caption>Latest retained margins for {month}</caption>
        <thead><tr><th>Engagement</th><th>Native version</th><th>Native margin (%)</th><th>Native assessment</th>
          {page.baseCurrency && <th>Organization-base margin</th>}</tr></thead>
        <tbody>{page.items.map(row=><tr key={row.id}><td>{row.name}</td><td>{row.version??'-'}</td><td>{row.percent??'-'}</td><td>{labels[row.status]}</td>
          {page.baseCurrency && <td>{!row.base ? (row.version===null?'No retained native month':'No retained conversion') : <>
            <div>{row.base.margin===null?'Incomplete margin':row.base.currency+' '+row.base.margin+(row.base.marginPercent===null?'':' ('+row.base.marginPercent+'%)')}</div>
            <div>Base revision {row.base.revision} · {row.base.rateDate}
              {row.base.rateRevision===null?' · Same currency':' · Rate revision '+row.base.rateRevision}</div>
          </>}</td>}
        </tr>)}</tbody>
      </table> : <p>No visible managed-service engagements for this month.</p>)}
      {retryAfter && <button type="button" onClick={()=>void inspect(retryAfter)}>Retry next engagements</button>}
      {page?.next && <button type="button" onClick={()=>void inspect(page.next)}>Next engagements</button>}
    </fieldset>
    {error && <p role="status">{error}</p>}
  </section>;
}
