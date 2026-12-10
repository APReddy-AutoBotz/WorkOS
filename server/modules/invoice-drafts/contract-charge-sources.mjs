export const contractChargeSources = [
  {source:'FIXED_FEE_INSTALLMENT', model:'fixed_fee', path:'fixed-fee', permission:'commercial.fixed_fee_eligibility.issue',
    reportPermission:'commercial.fixed_fee_reconciliation.view'},
  {source:'RETAINER_PERIOD', model:'retainer', path:'retainer', permission:'commercial.retainer_eligibility.issue',
    reportPermission:'commercial.retainer_reconciliation.view'},
  {source:'MANAGED_SERVICE_UNIT', model:'managed_service', path:'service-units', permission:'commercial.service_units.issue',
    reportPermission:'commercial.service_unit_reconciliation.view'},
  {source:'MANAGED_SERVICE_PERIOD', model:'managed_service', path:'service-periods', permission:'commercial.service_periods.issue',
    reportPermission:'commercial.service_period_reconciliation.view'},
];

export const chargeCurrentFunction = source => ({
  FIXED_FEE_INSTALLMENT: 'fixed_fee_invoice_item_current',
  RETAINER_PERIOD: 'retainer_invoice_item_current',
  MANAGED_SERVICE_UNIT: 'service_unit_invoice_item_current',
  MANAGED_SERVICE_PERIOD: 'service_period_invoice_item_current',
})[source];

export const contractChargeGrant = source => {
  const definition = contractChargeSources.find(row => row.source === source);
  if (!definition) throw new Error('Unknown contract charge source');
  return definition.permission;
};
