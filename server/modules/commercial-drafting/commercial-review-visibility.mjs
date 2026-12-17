const reviewInboxPermissions=['commercial.contracts.view','notifications.view'];

export const commercialReviewDecisionPermissions=(decision,additional=[]) =>
  [...new Set([...reviewInboxPermissions,decision,'approvals.view',...additional])];

export const budgetReviewDecisionPermissions=commercialReviewDecisionPermissions('commercial.budget_approvals.decide');
export const commercialReviewApplicationPermissions=permission =>
  [...new Set(['commercial.contracts.view','commercial.contracts.manage',permission])];
export const purchaseOrderReviewReleasePermissions=commercialReviewApplicationPermissions('commercial.purchase_orders.release');

// The workflow readers and closure inspection use the same participant rules.
// The caller supplies SQL expressions for its parameters or scoped source fields.
export function commercialReviewVisibleSql({
  organization,legalEntity,user,role,stageIdentity,reviewerPermissions,owner='true',finalizer='false',
}) {
  return `(
    (d.proposer_id=${user} and d.proposer_role=${role})
    or (d.owner_id=${user} and p.owner_role=${role} and (${owner}))
    or (p.stages @> ${stageIdentity} and budget_approval_actor_valid(${organization},${legalEntity},${user},${role},${reviewerPermissions})
      and exists(select from budget_approval_transitions where draft_id=d.id and sequence=0))
    or commercial_review_delegated_pending_access(d.id,${user},${role})
    or (${finalizer})
  )`;
}

export const commercialReviewOwnerSql=({organization,legalEntity,user,role,sourceWorker}) =>
  `(${sourceWorker}) and po_release_review_owner_valid(${organization},${legalEntity},${user},${role},d.owner_employee_id)`;

export const commercialReviewFinalizerSql=({organization,legalEntity,user,role,enabled,permissions}) =>
  `(${enabled}) and budget_approval_actor_valid(${organization},${legalEntity},${user},${role},${permissions})
    and exists(select from budget_approval_transitions where draft_id=d.id
      and sequence=jsonb_array_length(p.stages) and outcome='Approved')`;
