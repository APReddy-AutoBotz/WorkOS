export async function useReversalLifecycleAudit(client) {
  const { rows: [{ available }] } = await client.query(
    "select exists(select 1 from schema_migrations where id = '198_wos06_invoice_reversal_lifecycle_audit') as available",
  );
  if (available) await client.query("select set_config('workos.reversal_lifecycle_audit_version','1',true)");
  return available;
}
