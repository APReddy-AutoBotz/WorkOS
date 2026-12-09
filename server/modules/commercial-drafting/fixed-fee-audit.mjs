// The feature probe keeps the previous schema usable during a rolling application upgrade.
export async function useScopedFixedFeeAudit(client, request) {
  const {rows:[{ready}]} = await client.query(
    "select to_regprocedure('public.project_cost_audit_state(jsonb)') is not null as ready",
  );
  if (ready) {
    await client.query("select set_config('workos.fixed_fee_audit_correlation',$1,true)", [request.correlationId]);
  }
  return ready;
}
