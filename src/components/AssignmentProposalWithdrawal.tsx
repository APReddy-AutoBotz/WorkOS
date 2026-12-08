import {useState} from 'react';
import type {AssignmentApprovalInstance,AssignmentCreationInstance} from '../services/assignmentApprovals';

export function AssignmentProposalWithdrawal({instance,disabled,onWithdraw}: {
    key?: string;
    instance: AssignmentApprovalInstance | AssignmentCreationInstance;
    disabled: boolean;
    onWithdraw: (reason:string) => void;
}) {
    const [reason,setReason] = useState('');
    if (instance.withdrawal) {
        const receipt = instance.withdrawal;
        return <section aria-label="Assignment withdrawal receipt">
            <p>Withdrawn · {receipt.activeRole} · {receipt.createdAt}</p>
            <p>{receipt.reason}</p>
        </section>;
    }
    if (!instance.canWithdraw) return null;
    return <fieldset disabled={disabled}>
        <legend>Withdraw pending assignment proposal</legend>
        <label>Withdrawal reason
            <input maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/>
        </label>
        <button type="button" disabled={!reason.trim()} onClick={()=>onWithdraw(reason)}>Withdraw assignment proposal</button>
    </fieldset>;
}
