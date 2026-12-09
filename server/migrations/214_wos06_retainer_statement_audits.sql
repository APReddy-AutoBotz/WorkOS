-- Existing application receipts already contain these before-and-after references.
-- Replace only the deferred audit checks so existing evidence remains immutable.
create or replace function require_retainer_statement_audit() returns trigger language plpgsql as $$
declare prior jsonb;
begin
 if new.previous_id is not null then
   select jsonb_build_object('id',s.id,'sourceHash',s.source_hash) into prior
   from commercial_retainer_statements s
   where s.id=new.previous_id and s.organization_id=new.organization_id and s.legal_entity_id=new.legal_entity_id
     and s.contract_id=new.contract_id and s.version_id=new.version_id and s.starts_on=new.starts_on;
   if prior is null then
     raise exception 'Scoped predecessor statement required.' using errcode='RST03';
   end if;
 end if;
 if not exists(select from audit_logs a where a.organization_id=new.organization_id and a.legal_entity_id=new.legal_entity_id
   and a.user_id=new.actor_id::text and a.active_role=new.active_role and a.operation_id=new.operation_id
   and a.module='Commercial Drafting' and a.action='Prepare' and a.entity_type='Retainer Statement'
   and a.entity_id=new.id::text and a.source='Web' and nullif(a.correlation_id,'') is not null
   and a.old_value is not distinct from prior
   and a.new_value=jsonb_build_object('id',new.id,'versionId',new.version_id,'startsOn',new.starts_on,'sourceHash',new.source_hash))
 then raise exception 'Scoped statement audit required.' using errcode='RST03'; end if;
 return null;
end $$;

create or replace function require_retainer_review_audit() returns trigger language plpgsql as $$
begin
 if not exists(select from audit_logs a where a.organization_id=new.organization_id and a.legal_entity_id=new.legal_entity_id
   and a.user_id=new.actor_id::text and a.active_role=new.active_role and a.operation_id=new.operation_id
   and a.module='Commercial Drafting' and a.action=new.decision and a.entity_type='Retainer Statement Review'
   and a.entity_id=new.id::text and a.source='Web' and nullif(a.correlation_id,'') is not null
   and a.old_value=jsonb_build_object('status','Prepared')
   and a.new_value=jsonb_build_object('statementId',new.statement_id,'sourceHash',new.source_hash,'decision',new.decision))
 then raise exception 'Scoped review audit required.' using errcode='RSR03'; end if;
 return null;
end $$;
