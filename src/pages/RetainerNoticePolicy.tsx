import {RiskNoticePolicyPanel} from '../components/RiskNoticePolicyPanel';
import {commercialDraftingService, type CommercialDraftingContext} from '../services/commercialDrafting';

export function RetainerNoticePolicy({context,versionId,today}:{context:CommercialDraftingContext;versionId:string;today:string}) {
  return <RiskNoticePolicyPanel key={context.identityKey+versionId} context={context} today={today}
    label="Retainer risk recipients" deliveriesLabel="Check retainer alert deliveries"
    policyRequest={command=>commercialDraftingService.retainerNoticePolicy(versionId,context,command)}
    deliveryRequest={()=>commercialDraftingService.retainerDeliveryStatus(versionId,context)}>
    {delivery=><div>{delivery.scanFailure && <p>Capacity evaluation needs a retry.</p>}{delivery.events.length===0 && <p>No recorded retainer alerts.</p>}
      {delivery.events.map(e=><details key={e.id}><summary>{e.startsOn} through {e.endsOn} · {e.kind} · {e.deliveredAt?'Delivered':
        e.failure==='POLICY_UNAVAILABLE'?'Configure a notice policy':e.failure==='RECIPIENTS_UNAVAILABLE'?'Check assigned owners and named recipients':
        e.failure?'Delivery needs a retry':'Pending'}</summary>{e.nextAttempt && <p>Next attempt {e.nextAttempt}</p>}
        <ol>{e.history.map(h=><li key={h.attempt}>Attempt {h.attempt} · {h.at} · {h.failure??'Delivered'}</li>)}</ol>
      </details>)}</div>}
  </RiskNoticePolicyPanel>;
}
