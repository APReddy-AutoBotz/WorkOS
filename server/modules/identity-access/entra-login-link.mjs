const linkSnapshot = link => link ? {
  provenanceReference: link.provenance_reference,
  status: link.status,
  providerAccountPresent: Boolean(link.provider_upn),
} : null;

export async function synchronizeEntraLoginLink(db, {employeeId, providerSubject, providerUpn, previousLink, previousEmployeeIdentifier}) {
  const {rows: [link]} = await db.query(`
    insert into identity_provider_links (id, employee_id, provider, provider_subject, provider_upn, status)
    values ('identity-link-' || gen_random_uuid()::text, $1, 'entra', $2, $3, 'Linked')
    on conflict (employee_id, provider) do update set
      provider_subject = excluded.provider_subject,
      provider_upn = excluded.provider_upn,
      status = 'Linked',
      updated_at = now()
    returning provenance_reference, status, provider_subject, provider_upn
  `, [employeeId, providerSubject, providerUpn]);
  const {rows: [employee]} = await db.query(`
    update employees set entra_object_id = coalesce(entra_object_id, $2), updated_at = now() where id = $1
    returning entra_object_id
  `, [employeeId, providerSubject]);

  const providerIdentifierChanged = previousLink?.provider_subject !== link.provider_subject;
  const providerAccountChanged = (previousLink?.provider_upn ?? null) !== link.provider_upn;
  const employeeIdentifierChanged = previousEmployeeIdentifier !== employee.entra_object_id;
  const changed = providerIdentifierChanged || providerAccountChanged || employeeIdentifierChanged || previousLink?.status !== link.status;
  return {
    provenanceReference: link.provenance_reference,
    audit: changed ? {
      module: 'Identity',
      action: 'Synchronize Entra Login Binding',
      entityType: 'IdentityProviderLink',
      entityId: link.provenance_reference,
      oldValue: {link: linkSnapshot(previousLink), employeeIdentifierPresent: Boolean(previousEmployeeIdentifier)},
      newValue: {link: linkSnapshot(link), employeeIdentifierPresent: Boolean(employee.entra_object_id),
        providerIdentifierChanged, providerAccountChanged},
      details: 'Synchronized the worker identity binding during a verified Entra sign-in.',
      source: 'Entra',
    } : null,
  };
}
