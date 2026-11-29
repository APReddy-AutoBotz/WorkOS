import {recordAuditEvent} from '../audit/audit-record.mjs';

export async function synchronizeProjectClients(db, req, saved, previousName, importEvidence = {}) {
  const {organizationId, legalEntityId} = req.organizationScope;
  const {rows} = await db.query(`
    with matched as materialized (
      select id, client_id, client from projects
      where organization_id = $4 and legal_entity_id = $5
        and (client_id = $1 or (client_id is null and client = $3))
        and (client_id is distinct from $1 or client is distinct from $2)
      order by id for update
    )
    update projects p set client_id = $1, client = $2, updated_at = now()
    from matched m where p.id = m.id
    returning p.id, m.client_id as previous_id, m.client as previous_name, p.client_id, p.client
  `, [saved.id, saved.name, previousName, organizationId, legalEntityId]);
  for (const project of rows) {
    await recordAuditEvent(db, req, {
      module: 'Projects',
      action: 'Update Project Client',
      entityType: 'Project',
      entityId: project.id,
      oldValue: {client_id: project.previous_id, client: project.previous_name},
      newValue: {client_id: project.client_id, client: project.client},
      details: 'Updated project client reference from the client master',
      ...importEvidence,
    });
  }
}
