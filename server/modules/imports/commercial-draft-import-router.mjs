import {randomUUID} from 'node:crypto';
import {Router} from 'express';
import {commercialDraftImportChannel as channel, commercialDraftImportColumns, commercialDraftImportMaxRows, commercialDraftImportSchema as schemaVersion} from '../../../shared/commercial-draft-csv.mjs';
import {z} from 'zod';
import {CommercialDraftError, createContractSchema, createEngagementSchema} from '../commercial-drafting/contracts.mjs';
import {lockCommercialLifecycle} from '../commercial-drafting/project-mutation.mjs';
import {assertCommercialAuthority, createContract, createEngagement} from '../commercial-drafting/service.mjs';
import {recordAppliedImportBatch} from './import-batch-audit.mjs';
import {createScopedIdempotencyLockKey, hashImportRequest, normalizeIdempotencyKey} from './idempotency.mjs';

const source = 'Commercial Drafts CSV';
const isoDate = z.string().date();
const identifier = /^[A-Z0-9][A-Z0-9_-]{0,79}$/;
const inputFields = new Set(commercialDraftImportColumns);
const contractOnly = ['effectiveFrom', 'billingTerms', 'terms'];
const engagementOnly = ['ownerId', 'contractNumber', 'attributionId'];
const optionalTerms = z.object({
  documents: z.unknown().optional(),
  installments: z.unknown().optional(),
  retainerPeriods: z.unknown().optional(),
  retainerRounding: z.unknown().optional(),
  retainerOveragePolicy: z.unknown().optional(),
  retainerCapacityPolicy: z.unknown().optional(),
  servicePeriodCharges: z.unknown().optional(),
  serviceDimensions: z.unknown().optional(),
}).strict();
const requestSchema = z.object({
  schemaVersion: z.literal(schemaVersion),
  dryRun: z.boolean(),
  previewBatchId: z.string().uuid().optional(),
  rows: z.array(z.record(z.string().max(24_000))).min(1).max(commercialDraftImportMaxRows),
}).strict().refine(input => input.dryRun === !input.previewBatchId);

const invalidRow = (field, message) => ({field, code: 'COMMERCIAL_IMPORT_INVALID_ROW', message});
const inputField = field => ({
  number: 'identifier', code: 'identifier', value: 'amount', budget: 'amount',
  contractId: 'contractNumber', contractVersionId: 'contractNumber',
})[field] ?? (inputFields.has(field) ? field : 'terms');
const domainInput = (schema, values) => {
  const parsed = schema.safeParse(values);
  if (parsed.success) return {data: parsed.data};
  const issue = parsed.error.issues[0];
  const field = issue.path.length > 0 ? inputField(issue.path[0]) : 'startsOn';
  return {error: invalidRow(field, 'Check the required fields, commercial terms, date order and exact decimal values.')};
};

async function prepareRow(client, scope, row) {
  if (Object.keys(row).some(field => !inputFields.has(field))) {
    return {error: invalidRow('header', 'Use only columns from the Commercial Drafts template.')};
  }
  if (!['contract', 'engagement'].includes(row.recordType)) {
    return {error: invalidRow('recordType', 'Select contract or engagement.')};
  }
  if (!identifier.test(row.identifier ?? '')) {
    return {error: invalidRow('identifier', 'Use an uppercase contract number or engagement code.')};
  }
  const common = {
    name: row.name, model: row.model, startsOn: row.startsOn, endsOn: row.endsOn,
    currency: row.currency, reason: row.reason,
  };
  const unexpected = (row.recordType === 'contract' ? engagementOnly : contractOnly).find(field => row[field]);
  if (unexpected) return {error: invalidRow(unexpected, 'Leave this column empty for this record type.')};

  if (row.recordType === 'contract') {
    let terms = {};
    if (row.terms) {
      try {
        const parsed = optionalTerms.safeParse(JSON.parse(row.terms));
        if (!parsed.success) return {error: invalidRow('terms', 'Use a JSON object containing supported contract terms.')};
        terms = parsed.data;
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        return {error: invalidRow('terms', 'Use valid JSON for optional contract terms.')};
      }
    }
    return domainInput(createContractSchema, {
      ...common, ...terms, number: row.identifier, clientId: row.clientId, effectiveFrom: row.effectiveFrom,
      value: row.amount, billingTerms: row.billingTerms, documents: terms.documents === undefined ? [] : terms.documents,
    });
  }

  let contractReference = null;
  if (row.contractNumber) {
    if (!isoDate.safeParse(row.startsOn).success) return {error: invalidRow('startsOn', 'Use a valid engagement start date.')};
    const {rows: [reference]} = await client.query(
      'select c.id, v.id version_id from commercial_contracts c ' +
      'join commercial_contract_versions v on (v.organization_id,v.legal_entity_id,v.contract_id)=(c.organization_id,c.legal_entity_id,c.id) ' +
      'where c.organization_id=$1 and c.legal_entity_id=$2 and c.number=$3 and v.effective_from<=$4::date ' +
      'order by v.effective_from desc limit 1', [...scope, row.contractNumber, row.startsOn ?? '']);
    if (!reference) return {error: {field: 'contractNumber', code: 'COMMERCIAL_REFERENCE_NOT_FOUND',
      message: 'Use a scoped contract number with terms effective on the engagement start date.'}};
    contractReference = reference;
  }
  const {rows: owners} = await client.query(
    'select id from employees where organization_id=$1 and legal_entity_id=$2 and (id=$3 or employee_id=$3) limit 2',
    [...scope, row.ownerId ?? '']);
  if (owners.length !== 1) return {error: {field: 'ownerId', code: 'COMMERCIAL_REFERENCE_NOT_FOUND',
    message: 'Use an unambiguous worker ID or employee code in the selected entity.'}};
  return domainInput(createEngagementSchema, {
    ...common, code: row.identifier, clientId: row.clientId || null, ownerId: owners[0].id,
    contractId: contractReference?.id ?? null, contractVersionId: contractReference?.version_id ?? null,
    attributionId: row.attributionId || null, budget: row.amount,
  });
}

const draftValidationConstraints = new Set([
  'retainer_rounding_valid', 'retainer_overage_policy_valid', 'retainer_capacity_policy_valid',
  'service_period_charges_valid', 'managed_service_dimensions_valid', 'retainer_periods_valid',
  'fixed_fee_installments_valid',
]);
function knownRowError(error) {
  if (error instanceof CommercialDraftError && [404, 409, 422].includes(error.statusCode)) {
    return {code: error.code, message: error.message};
  }
  if (error.code === '23505' && error.constraint?.startsWith('commercial_') &&
      (error.table === 'commercial_contracts' || error.table === 'commercial_engagements')) {
    return {field: 'identifier', code: 'COMMERCIAL_DUPLICATE', message: 'This identifier already exists in the selected entity.'};
  }
  if (error.code === '23514' && draftValidationConstraints.has(error.constraint)) {
    return {field: 'terms', code: 'COMMERCIAL_TERMS_INVALID', message: 'Optional model terms do not match the draft rules.'};
  }
  return null;
}

const batchResponse = (log, replayed) => ({
  status: log.status, totalRows: log.total_rows, validRows: log.valid_rows,
  errorRows: log.error_rows, errors: log.errors ?? [], log, replayed,
});

export function createCommercialDraftImportRouter({pool, requireDatabase, requireAuth, requirePermission, audit}) {
  const router = Router();
  router.post('/imports/commercial-drafts/apply', requireDatabase, requireAuth, requirePermission('imports.manage'), async (req, res, next) => {
    const parsed = requestSchema.safeParse(req.body);
    const idempotencyKey = normalizeIdempotencyKey(req.get('Idempotency-Key'));
    if (!parsed.success || !idempotencyKey) {
      res.status(400).json({error: {code: 'INVALID_COMMERCIAL_IMPORT_REQUEST',
        message: 'Use commercial-drafts/1, a valid Idempotency-Key, 1–200 CSV rows and a saved preview for apply.'}});
      return;
    }
    const {organizationId, legalEntityId} = req.organizationScope;
    const scope = [organizationId, legalEntityId];
    const actorId = String(req.user.sub);
    const data = parsed.data;
    const requestHash = hashImportRequest(data);
    const batchId = randomUUID();
    let client;
    let rollbackFailed = false;
    try {
      client = await pool.connect();
      await client.query('begin');
      await lockCommercialLifecycle(client, req.organizationScope);
      await assertCommercialAuthority(client, req, 'imports.manage');
      await assertCommercialAuthority(client, req, 'commercial.contracts.view');
      await assertCommercialAuthority(client, req, 'commercial.contracts.manage');

      const lockKey = createScopedIdempotencyLockKey({organizationId, legalEntityId, actorId, channel, idempotencyKey});
      await client.query('select pg_advisory_xact_lock(hashtextextended($1,0))', [lockKey]);
      const operation = [...scope, actorId, channel, idempotencyKey];
      const {rows: [previous]} = await client.query(
        'select i.request_hash,l.* from import_export_idempotency i join import_export_logs l ' +
        'on (l.id,l.organization_id,l.legal_entity_id,l.channel)=(i.batch_id,i.organization_id,i.legal_entity_id,i.channel) ' +
        'where (i.organization_id,i.legal_entity_id,i.actor_id,i.channel,i.idempotency_key)=($1,$2,$3,$4,$5)', operation);
      if (previous) {
        if (previous.request_hash !== requestHash) {
          await client.query('rollback');
          res.status(409).json({error: {code: 'IDEMPOTENCY_KEY_REUSED', message: 'This key was already used with different rows.'}});
          return;
        }
        await client.query('commit');
        const {request_hash, ...log} = previous;
        res.json(batchResponse(log, true));
        return;
      }

      const rejectedPreviewRows = new Map();
      if (!data.dryRun) {
        const {rows: [preview]} = await client.query(
          'select l.errors,i.request_hash from import_export_logs l join import_export_idempotency i ' +
          'on (l.id,l.organization_id,l.legal_entity_id,l.channel)=(i.batch_id,i.organization_id,i.legal_entity_id,i.channel) ' +
          "where l.id=$1 and l.organization_id=$2 and l.legal_entity_id=$3 and i.actor_id=$4 and l.channel=$5 and l.schema_version=$6 and l.dry_run=true",
          [data.previewBatchId, ...scope, actorId, channel, schemaVersion]);
        const previewHash = hashImportRequest({schemaVersion, dryRun: true, rows: data.rows});
        if (!preview || preview.request_hash !== previewHash) {
          await client.query('rollback');
          res.status(409).json({error: {code: 'COMMERCIAL_IMPORT_PREVIEW_REQUIRED',
            message: 'Validate the same file under the current account and legal entity before applying.'}});
          return;
        }
        for (const error of preview.errors ?? []) rejectedPreviewRows.set(error.rowNumber, error);
      }

      const errors = [];
      const declaredContracts = new Set(data.rows.filter(row => row.recordType === 'contract').map(row => row.identifier));
      const stagedContracts = new Set();
      let saved = 0;
      if (data.dryRun) await client.query('savepoint commercial_import_preview');
      for (const [index, row] of data.rows.entries()) {
        const rowNumber = index + 2;
        const rejected = rejectedPreviewRows.get(rowNumber);
        if (rejected) {
          errors.push(rejected);
          continue;
        }
        if (row.recordType === 'engagement' && declaredContracts.has(row.contractNumber) && !stagedContracts.has(row.contractNumber)) {
          errors.push({rowNumber, field: 'contractNumber', code: 'COMMERCIAL_IMPORT_DEPENDENCY_UNAVAILABLE',
            message: 'Put the accepted contract row before its dependent engagement.'});
          continue;
        }
        const prepared = await prepareRow(client, scope, row);
        if (prepared.error) {
          errors.push({rowNumber, ...prepared.error});
          continue;
        }
        await client.query('savepoint commercial_import_row');
        try {
          const writeDraft = row.recordType === 'contract' ? createContract : createEngagement;
          await writeDraft(client, req, prepared.data, audit, {batchId, sourceIdentifier: row.identifier, source, dryRun: data.dryRun});
          if (row.recordType === 'contract') stagedContracts.add(row.identifier);
          saved++;
        } catch (error) {
          const diagnostic = knownRowError(error);
          if (!diagnostic) throw error;
          await client.query('rollback to savepoint commercial_import_row');
          errors.push({rowNumber, ...diagnostic});
        }
        await client.query('release savepoint commercial_import_row');
      }
      if (data.dryRun) await client.query('rollback to savepoint commercial_import_preview');

      const status = data.dryRun ? 'Dry Run' : saved === 0 ? 'Failed' : errors.length ? 'Partial' : 'Success';
      const {rows: [log]} = await client.query(
        'insert into import_export_logs (id,operation,channel,file_name,status,total_rows,valid_rows,error_rows,errors,user_name,organization_id,legal_entity_id,schema_version,dry_run) ' +
        "values ($1,'Import',$2,'Commercial Drafts import.csv',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning *",
        [batchId, channel, status, data.rows.length, saved, errors.length, JSON.stringify(errors),
          req.user.username, ...scope, schemaVersion, data.dryRun]);
      await recordAppliedImportBatch(audit, client, req, log, source, data.previewBatchId);
      await client.query(
        'insert into import_export_idempotency (organization_id,legal_entity_id,actor_id,channel,idempotency_key,request_hash,batch_id) values ($1,$2,$3,$4,$5,$6,$7)',
        [...operation, requestHash, batchId]);
      await client.query('commit');
      res.json(batchResponse(log, false));
    } catch (error) {
      if (client) await client.query('rollback').catch(() => { rollbackFailed = true; });
      if (error instanceof CommercialDraftError) {
        res.status(error.statusCode).json({error: {code: error.code, message: error.message}});
      } else {
        // Database errors can contain user-supplied commercial values in constraint details.
        next(Object.assign(new Error('Commercial draft import could not be completed.'), {statusCode: 503}));
      }
    } finally {
      client?.release(rollbackFailed);
    }
  });
  return router;
}
