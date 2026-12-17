alter table teams_user_links add column provenance_reference text;

update teams_user_links
set provenance_reference = 'teams-link-ref-' || gen_random_uuid()::text;

alter table teams_user_links
  alter column provenance_reference set default ('teams-link-ref-' || gen_random_uuid()::text),
  alter column provenance_reference set not null,
  add constraint teams_user_links_provenance_reference_unique unique (provenance_reference);

create function reject_teams_link_provenance_reference_mutation()
returns trigger language plpgsql as $$
begin
  if new.provenance_reference is distinct from old.provenance_reference then
    raise exception 'Teams link provenance reference is immutable' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger teams_user_links_provenance_reference_immutable
before update of provenance_reference on teams_user_links
for each row execute function reject_teams_link_provenance_reference_mutation();
