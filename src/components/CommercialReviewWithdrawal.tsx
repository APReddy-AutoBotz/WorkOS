import {useState} from 'react';
import type {CommercialWithdrawalCommand,CommercialWithdrawalReceipt} from '../services/commercialReviewTiming';

export function CommercialReviewWithdrawal({review,disabled,onWithdraw}:{
  key?:string;
  review:{id:string;policyId:string;stage?:number|null;canWithdraw?:true;withdrawal?:CommercialWithdrawalReceipt};
  disabled:boolean;
  onWithdraw:(command:CommercialWithdrawalCommand)=>void;
}) {
  const [reason,setReason]=useState('');
  if (review.withdrawal) {
    const saved=review.withdrawal;
    return <section aria-label="Commercial proposal withdrawal receipt">
      <p>Withdrawn by {saved.activeRole} · {saved.createdAt}</p>
      <p>{saved.reason}</p>
    </section>;
  }
  if (!review.canWithdraw || typeof review.stage!=='number') return null;
  const expectedStage=review.stage;
  return <fieldset disabled={disabled} className="space-y-2">
    <legend>Withdraw pending commercial proposal</legend>
    <label>Commercial withdrawal reason
      <input maxLength={1000} value={reason} onChange={event=>setReason(event.target.value)}/>
    </label>
    <button type="button" disabled={reason.trim().length<3} onClick={()=>onWithdraw({
      requestId:crypto.randomUUID(),expectedPolicyId:review.policyId,expectedStage,reason:reason.trim(),
    })}>Withdraw commercial proposal</button>
  </fieldset>;
}
