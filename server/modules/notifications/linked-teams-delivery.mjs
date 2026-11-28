// The caller's transaction keeps the selected link stable through provider dispatch.
export async function deliverToLinkedTeamsUser(client, employeeId, tenantId, deliver) {
  const result = await client.query(`
    select teams_user_id from teams_user_links
    where employee_id=$1 and status='Linked' and btrim(teams_user_id)<>''
      and (nullif(btrim(teams_tenant_id),'') is null or lower(btrim(teams_tenant_id))=lower($2))
    for share
  `, [employeeId, tenantId]);
  const userId = result.rows[0]?.teams_user_id;
  if (!userId) throw new Error('A current Teams recipient link is required.');
  return deliver(userId);
}
