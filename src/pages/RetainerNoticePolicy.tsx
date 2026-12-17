import {RiskDeliveryHistory} from '../components/RiskDeliveryHistory';
import {RiskNoticePolicyPanel} from '../components/RiskNoticePolicyPanel';
import {commercialDraftingService, type CommercialDraftingContext} from '../services/commercialDrafting';

export function RetainerNoticePolicy({context,versionId,today}:{context:CommercialDraftingContext;versionId:string;today:string}) {
  return <RiskNoticePolicyPanel key={context.identityKey+versionId} context={context} today={today}
    label="Retainer risk recipients" deliveriesLabel="Check retainer alert deliveries"
    policyRequest={command=>commercialDraftingService.retainerNoticePolicy(versionId,context,command)}
    deliveryRequest={()=>commercialDraftingService.retainerDeliveryStatus(versionId,context)}>
    {delivery=><RiskDeliveryHistory
      warning={delivery.scanFailure ? 'Capacity evaluation needs a retry.' : undefined}
      empty="No recorded retainer alerts."
      entries={delivery.events.map(row=>({
        id:row.id,
        label:row.startsOn+' through '+row.endsOn+' · '+(row.kind==='expiry'?'Capacity expiry':'Capacity overconsumption'),
        row,
      }))}/>}
  </RiskNoticePolicyPanel>;
}
