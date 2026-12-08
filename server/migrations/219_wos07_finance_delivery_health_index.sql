-- Read the newest persisted HTTPS delivery attempt per scoped export.
create index invoice_provider_attempts_latest
  on invoice_provider_attempts(export_id, attempted_at desc, id desc)
  include (result);
