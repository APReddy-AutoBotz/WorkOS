-- Reserve the governed channel for new batches while preserving historical labels.
alter table import_export_logs add constraint commercial_draft_batch_schema_check check (
  lower(btrim(channel)) <> 'commercial drafts' or (
    channel = 'Commercial Drafts' and operation = 'Import' and schema_version is not distinct from 'commercial-drafts/1'
  )
) not valid;

-- Keep batch and source identifiers with protected commercial draft evidence.
alter table commercial_draft_events
  drop constraint commercial_draft_events_source_check,
  drop constraint commercial_draft_events_check,
  add constraint commercial_draft_events_actor_check check (
    (source in ('Web','Commercial Drafts CSV') and actor_id is not null and system_identity is null)
    or (source = 'Migration' and actor_id is null and system_identity is not null and active_role = 'system')
  ),
  add constraint commercial_draft_events_source_check check (source in ('Web','Migration','Commercial Drafts CSV')),
  add column import_batch_id uuid,
  add column source_identifier text,
  add constraint commercial_draft_events_import_lineage_check check (
    (source = 'Commercial Drafts CSV' and import_batch_id is not null and source_identifier is not null
      and source_identifier ~ '^[A-Z0-9][A-Z0-9_-]{0,79}$')
    or (source <> 'Commercial Drafts CSV' and import_batch_id is null and source_identifier is null)
  ),
  add constraint commercial_draft_events_import_batch_fk foreign key (import_batch_id,organization_id,legal_entity_id)
    references import_export_logs (id,organization_id,legal_entity_id) deferrable initially deferred;

create index commercial_draft_events_import_batch_idx
  on commercial_draft_events (import_batch_id) where import_batch_id is not null;
