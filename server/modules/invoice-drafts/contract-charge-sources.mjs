export const contractChargeSources = [
  {source:'FIXED_FEE_INSTALLMENT', model:'fixed_fee', path:'fixed-fee', permission:'commercial.fixed_fee_eligibility.issue'},
  {source:'RETAINER_PERIOD', model:'retainer', path:'retainer', permission:'commercial.retainer_eligibility.issue'},
  {source:'MANAGED_SERVICE_UNIT', model:'managed_service', path:'service-units', permission:'commercial.service_units.issue'},
  {source:'MANAGED_SERVICE_PERIOD', model:'managed_service', path:'service-periods', permission:'commercial.service_periods.issue'},
];

export const contractChargeGrant = source => {
  const definition = contractChargeSources.find(row => row.source === source);
  if (!definition) throw new Error('Unknown contract charge source');
  return definition.permission;
};
