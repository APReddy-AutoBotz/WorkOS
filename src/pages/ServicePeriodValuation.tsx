import {useState} from 'react';
import {type CommercialDraftingContext,type ContractTerms,type Engagement,type ServicePeriodCharge} from '../services/commercialDrafting';
import {ServiceValueReceipt} from './ServiceValuation';
import {ServiceControlsLink} from './ManagedServiceControls';

type Props={context:CommercialDraftingContext;version:ContractTerms;engagements:Engagement[];term?:ServicePeriodCharge;reviewId?:string};

export function ServicePeriodValuation({context,version,engagements,term,reviewId}:Props) {
  const [engagement,setEngagement]=useState('');
  return <section aria-label="Fixed-period operational valuation">
    <label>Period valuation engagement <select className="min-h-11 max-w-full" value={engagement}
      onChange={e=>setEngagement(e.target.value)}>
      <option value="">Select an engagement</option>{engagements.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}
    </select></label>
    <ServiceControlsLink context={context} engagement={engagement}/>
    {engagement && term && reviewId && context.canValuePeriods &&
      <div key={JSON.stringify([engagement,version.id,reviewId])}>
        <ServiceValueReceipt context={context}
          source={{engagementId:engagement,reviewId,versionId:version.id,currency:version.currency,endsOn:term.endsOn,sourceAmount:term.amount}}/>
      </div>}
  </section>;
}
