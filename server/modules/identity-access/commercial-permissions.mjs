// Independent of role templates. Registering a key must never enable it for Admin.
const commercialOptIns = new Set([
  'commercial.budget_approvals.configure',
  'commercial.budget_approvals.decide',
  'commercial.contract_term_reviews.configure',
  'commercial.contract_term_reviews.decide',
  'commercial.fixed_fee_cost.record',
  'commercial.fixed_fee_cost.view',
  'commercial.fixed_fee_elapsed.record',
  'commercial.fixed_fee_eligibility.issue',
  'commercial.fixed_fee_forecast.record',
  'commercial.fixed_fee_margin.view',
  'commercial.fixed_fee_progress.record',
  'commercial.fixed_fee_reconciliation.view',
  'commercial.fixed_fee_risk.configure',
  'commercial.fixed_fee_statement.sign',
  'commercial.fixed_fee_transition.approve',
  'commercial.invoice_export.deliver',
  'commercial.milestone_earned.decide',
  'commercial.milestone_earned.view',
  'commercial.po_risk.configure',
  'commercial.project_costs.decide',
  'commercial.project_costs.prepare',
  'commercial.purchase_order_reviews.configure',
  'commercial.purchase_orders.release',
  'commercial.retainer_reconciliation.view',
  'commercial.retainer_risk.configure',
  'commercial.reversal_eligibility.create',
  'commercial.service_cost.record',
  'commercial.service_cost.view',
  'commercial.service_margin.record',
  'commercial.service_margin.view',
  'commercial.service_margin_risk.configure',
  'commercial.service_period_reconciliation.view',
  'commercial.service_periods.decide',
  'commercial.service_periods.issue',
  'commercial.service_periods.value',
  'commercial.service_unit_reconciliation.view',
  'commercial.tm_policy_reviews.configure',
  'commercial.tm_policy_reviews.decide',
]);

function editable(row) {
  return commercialOptIns.has(row.permission_key) && row.module === 'Commercial' && row.protected === false;
}

export function commercialPermissionOptions(rows) {
  return rows.filter(editable).map(({permission_key, module, label, description}) => ({
    key: permission_key, module, label, description, protected: false, optIn: true,
  }));
}

// Run under the administrator edit lock. A previous configuration read cannot
// authorize a write after a permission is removed, moved or protected.
export async function canEditCommercialOptIn(client, key) {
  if (!commercialOptIns.has(key)) return false;
  const {rows} = await client.query(
    'select permission_key, module, protected from permission_definitions where permission_key=$1 for share',
    [key],
  );
  return rows.length === 1 && editable(rows[0]);
}
