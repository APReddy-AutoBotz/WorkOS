import {RiskNoticePolicyPanel} from '../components/RiskNoticePolicyPanel';
import {commercialDraftingService, type CommercialDraftingContext} from '../services/commercialDrafting';

export function PurchaseOrderNoticePolicy({context,order,today}:{context:CommercialDraftingContext;order:string;today:string}) {
  return <RiskNoticePolicyPanel key={context.identityKey+order} context={context} today={today}
    label="Purchase-order risk recipients" deliveriesLabel="Check order alert deliveries"
    policyRequest={command=>commercialDraftingService.poRiskNoticePolicy(order,context,command)}
    deliveryRequest={()=>commercialDraftingService.purchaseOrderDeliveryStatus(order,context)}>
    {delivery=><div>{delivery.events.length===0 && <p>No recorded order alerts.</p>}
      {delivery.events.map(e=><details key={e.id}><summary>{e.riskDate} · {e.kind}{e.basis==='opening_balance'?' at upgrade':''} · {e.deliveredAt?'Delivered':
        e.failure==='POLICY_UNAVAILABLE'?'Configure a notice policy':e.failure==='RECIPIENTS_UNAVAILABLE'?'Check assigned owners and named recipients':
        e.failure?'Delivery needs a retry':'Pending'}</summary>{e.nextAttempt && <p>Next attempt {e.nextAttempt}</p>}
        <ol>{e.history.map(h=><li key={h.attempt}>Attempt {h.attempt} · {h.at} · {h.failure??'Delivered'}</li>)}</ol>
      </details>)}</div>}
  </RiskNoticePolicyPanel>;
}
