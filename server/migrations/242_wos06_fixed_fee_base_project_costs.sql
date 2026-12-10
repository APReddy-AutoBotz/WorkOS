-- WOS-COM-004/012: include retained approved project costs in base-currency forecasts.
create function retain_fixed_fee_base_project_costs() returns trigger language plpgsql
set search_path=pg_catalog,public,pg_temp as $$
declare
  evidence jsonb;
  project_cost text;
  cost_margin jsonb;
begin
  -- This trigger sorts after guard_fixed_fee_base_forecast, which sets the
  -- source currency, rate evidence, rounded labor figures and revision.
  select report->'retainedProjectCosts' into evidence from commercial_fixed_fee_forecasts
  where (organization_id,legal_entity_id,id)=(new.organization_id,new.legal_entity_id,new.forecast_id);
  if jsonb_typeof(evidence) is distinct from 'object' then return new;end if;

  project_cost:=commercial_tm_fixed((evidence->>'amount')::numeric*(new.rate_evidence->>'rate')::numeric,
    new.precision,new.rounding);
  cost_margin:=commercial_base_margin((new.result->>'expectedRevenue')::numeric,
    (new.result->>'estimatedLaborCost')::numeric+project_cost::numeric,1,new.precision,new.rounding);
  new.result:=new.result || jsonb_build_object('version','fixed-fee-base-forecast/2',
    'projectCosts',jsonb_build_object('amount',project_cost,'entries',evidence->'entries',
      'sourceHash',evidence->>'sourceHash','totalCost',cost_margin->>'estimatedLaborCost',
      'grossMargin',cost_margin->>'laborMargin','marginPercent',cost_margin->>'marginPercent'));
  return new;
end $$;

create trigger retain_fixed_fee_base_project_costs before insert on commercial_fixed_fee_base_forecasts
  for each row execute function retain_fixed_fee_base_project_costs();
