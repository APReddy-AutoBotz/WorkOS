import {RiskDeliveryHistory} from '../components/RiskDeliveryHistory';
import {RiskNoticePolicyPanel} from '../components/RiskNoticePolicyPanel';
import {commercialDraftingService, type CommercialDraftingContext} from '../services/commercialDrafting';

export function EngagementNoticePolicy({context,engagement,today,model='fixed_fee'}:{context:CommercialDraftingContext;engagement:string;today:string;model?:'fixed_fee'|'managed_service'}) {
  return <RiskNoticePolicyPanel key={context.identityKey+model+engagement} context={context} today={today}
    label={model==='fixed_fee' ? 'Budget warning recipients' : 'Monthly margin alert recipients'} deliveriesLabel="Check warning deliveries"
    policyRequest={command=>commercialDraftingService.riskNoticePolicy(engagement,context,command,model)}
    deliveryRequest={()=>commercialDraftingService.riskDeliveryStatus(engagement,context,model)}>
    {delivery=><RiskDeliveryHistory
      warning={delivery.scan?.scanFailure ? 'Budget evaluation needs a retry. The latest scan failed for '+delivery.scan.scanDate+'.' : undefined}
      empty={model==='fixed_fee' && !delivery.scan ? 'No budget evaluation recorded yet.' : 'No recorded alerts.'}
      entries={delivery.events.map(row=>({
        id:'marginVersionId' in row ? row.marginVersionId : row.metric+row.sourceAmendmentId,
        label:(row.metric==='margin'?'Monthly margin':row.metric==='effort'?'Delivery hours':'Labor cost')+' · '+row.through,
        row,
      }))}/>}
  </RiskNoticePolicyPanel>;
}
