import {RiskDeliveryHistory} from '../components/RiskDeliveryHistory';
import {RiskNoticePolicyPanel} from '../components/RiskNoticePolicyPanel';
import {commercialDraftingService, type CommercialDraftingContext} from '../services/commercialDrafting';

export function PurchaseOrderNoticePolicy({context,order,today}:{context:CommercialDraftingContext;order:string;today:string}) {
  return <RiskNoticePolicyPanel key={context.identityKey+order} context={context} today={today}
    label="Purchase-order risk recipients" deliveriesLabel="Check order alert deliveries"
    policyRequest={command=>commercialDraftingService.poRiskNoticePolicy(order,context,command)}
    deliveryRequest={()=>commercialDraftingService.purchaseOrderDeliveryStatus(order,context)}>
    {delivery=><RiskDeliveryHistory empty="No recorded order alerts."
      entries={delivery.events.map(row=>({
        id:row.id,
        label:row.riskDate+' · '+(row.kind==='expiry'?'Order expiry':row.kind==='threshold'?'Commitment threshold':'Order exhaustion')+
          (row.basis==='opening_balance'?' at upgrade':''),
        row,
      }))}/>}
  </RiskNoticePolicyPanel>;
}
