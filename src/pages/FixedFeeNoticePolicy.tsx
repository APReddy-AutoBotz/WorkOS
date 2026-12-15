import {RiskNoticePolicyPanel} from '../components/RiskNoticePolicyPanel';
import {commercialDraftingService, type CommercialDraftingContext} from '../services/commercialDrafting';

export function EngagementNoticePolicy({context,engagement,today,model='fixed_fee'}:{context:CommercialDraftingContext;engagement:string;today:string;model?:'fixed_fee'|'managed_service'}) {
  return <RiskNoticePolicyPanel key={context.identityKey+model+engagement} context={context} today={today}
    label={model==='fixed_fee' ? 'Budget warning recipients' : 'Monthly margin alert recipients'} deliveriesLabel="Check warning deliveries"
    policyRequest={command=>commercialDraftingService.riskNoticePolicy(engagement,context,command,model)}
    deliveryRequest={()=>commercialDraftingService.riskDeliveryStatus(engagement,context,model)}>
    {delivery=><div aria-label="Warning delivery status">
      {delivery.scan?.scanFailure && <p>Budget evaluation needs a retry.</p>}
      {delivery.events.length===0 && <p>No recorded alerts.</p>}
      {delivery.events.map(row=><div key={row.marginVersionId??row.metric+row.sourceAmendmentId}><p>
        {row.metric==='margin'?'Monthly margin':row.metric==='effort'?'Delivery hours':'Labor cost'} · {row.through} · {row.deliveredAt?'Delivered '+row.deliveredAt:
          row.failure==='RECIPIENTS_UNAVAILABLE'?'Check recipient access':row.failure==='POLICY_UNAVAILABLE'?'Configure a notice policy':
          row.failure?'Delivery needs a retry':'Pending'}{row.nextAttempt && ' · Next attempt '+row.nextAttempt}
      </p>{row.history.length>0 && <details><summary>Recent delivery attempts ({row.attempts} total)</summary>
        <ol>{row.history.map(h=><li key={h.attempt}>Attempt {h.attempt} · {h.at} · {h.failure===null?'Delivered':
          h.failure==='POLICY_UNAVAILABLE'?'Policy unavailable':h.failure==='RECIPIENTS_UNAVAILABLE'?'Recipients unavailable':'Delivery unavailable'}</li>)}</ol>
      </details>}</div>)}
    </div>}
  </RiskNoticePolicyPanel>;
}
