-- Govern provider alert authority by the legal-entity profile effective today.
-- The legacy legal_entities status and end date are compatibility projections.

create function public.integration_alert_scope_current(org text, legal text)
returns boolean language sql stable as $$
  select exists (
    select from public.organizations o
    join public.legal_entities l on l.organization_id = o.id
    join public.legal_entity_profile_versions p
      on (p.organization_id, p.legal_entity_id) = (o.id, l.id)
    cross join (select (statement_timestamp() at time zone 'UTC')::date today) clock
    where (o.id, l.id) = (org, legal)
      and o.status = 'Active' and p.status = 'Active'
      and clock.today between o.effective_from and coalesce(o.effective_to, 'infinity'::date)
      and clock.today between p.effective_from and coalesce(p.effective_to, 'infinity'::date)
      and clock.today between l.effective_from and coalesce(p.authority_effective_to, 'infinity'::date)
  )
$$;

create or replace function public.integration_alert_identity_current(
  org text, legal text, who uuid, assigned_role text, permission text
)
returns boolean language sql stable as $$
  select public.integration_alert_scope_current(org, legal) and exists (
    select from public.users u
    join public.user_roles ur on ur.user_id = u.id
    join public.roles r on r.id = ur.role_id
    join public.user_organization_scopes s on s.user_id = u.id
    where u.id = who and u.status = 'Active' and r.name = assigned_role and s.active
      and (s.organization_id, s.legal_entity_id) = (org, legal)
      and (exists (select from public.role_permissions p
        where p.role_name = assigned_role and p.permission_key = permission and p.enabled)
        or exists (select from public.user_permission_grants g where g.user_id = who and g.permission_key = permission))
  )
$$;
