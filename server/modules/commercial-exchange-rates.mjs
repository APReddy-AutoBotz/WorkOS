import {z} from 'zod';
import {asyncHandler} from '../api/async-handler.mjs';

const currency = z.string().regex(/^[A-Z]{3}$/);
const rateOn = z.string().date();
const selection = z.object({fromCurrency:currency, rateOn}).strict();
const revision = selection.extend({
  expectedId:z.string().uuid().nullable(),
  requestId:z.string().uuid(),
  rate:z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,12})?$/).refine(value => /[1-9]/.test(value)),
  sourceReference:z.string().trim().min(1).max(200),
  reason:z.string().trim().min(3).max(1000),
});
const preview = selection.extend({
  expectedId:z.string().uuid(),
  amount:z.string().regex(/^-?(?:0|[1-9]\d{0,15})(?:\.\d{1,4})?$/),
  precision:z.number().int().min(0).max(4),
  rounding:z.enum(['HALF_UP','HALF_EVEN','DOWN']),
});

const projection = 'id,from_currency as "fromCurrency",to_currency as "toCurrency",rate_on::text as "rateOn",'
  + 'revision,units_per_source::text as rate,source_reference as "sourceReference",reason,created_at as "createdAt"';
const scoped = 'organization_id=$1 and legal_entity_id=$2';
const selected = scoped + ' and from_currency=$3 and rate_on=$4';
const latest = ' order by revision desc limit 1';
const invalid = res => res.status(400).json({code:'FX_INVALID',error:'Provide valid exchange-rate inputs.'});
const conflict = res => res.status(409).json({code:'FX_CHANGED',error:'Inspect the exchange rate again before continuing.'});
const baseMissing = res => res.status(409).json({code:'FX_BASE_UNAVAILABLE',error:'Configure organization base currency for this date.'});

async function readBase(client, org, date) {
  const {rows:[row]} = await client.query('select base_currency from organization_profile_versions where organization_id=$1 '
    + "and $2::date between effective_from and coalesce(effective_to,'infinity')", [org,date]);
  return row?.base_currency;
}

export function registerExchangeRateRoutes(router, {pool, requirePermission, resolveScope, audit}) {
  const settings = requirePermission('settings.manage');
  const scopedHandler = (schema, write, action) => asyncHandler(async (req,res) => {
    res.set('Cache-Control','no-store');
    const parsed = schema.safeParse(req.method==='GET' ? req.query : req.body);
    if (!parsed.success) return invalid(res);
    const client = await pool.connect();
    try {
      await client.query(write ? 'begin' : 'begin isolation level repeatable read read only');
      const {organizationId,legalEntityId} = await resolveScope(client,req);
      const scope = req.organizationScope;
      if (organizationId!==scope.organizationId || legalEntityId!==scope.legalEntityId) {
        await client.query('rollback');
        return res.status(403).json({code:'ORG_SCOPE_DENIED',error:'Organization scope is not authorized.'});
      }
      const {rows:[{allowed}]} = await client.query(
        "select invoice_notice_actor_has($1,$2,$3,$4,'settings.manage') as allowed",
        [organizationId,legalEntityId,req.user.sub,req.user.activeRole]);
      if (!allowed) {
        await client.query('rollback');
        return res.status(403).json({code:'FX_ACCESS_DENIED',error:'Current settings permission is required.'});
      }
      const reply = await action(client,req,parsed.data,[organizationId,legalEntityId,parsed.data.fromCurrency,parsed.data.rateOn]);
      await client.query('commit');
      if (typeof reply==='function') return reply(res);
      return res.status(reply.status).json(reply.body);
    } catch (error) {
      await client.query('rollback');
      if (['23505','FX002'].includes(error.code)) return conflict(res);
      if (['ORG_SCOPE_DENIED','FX001'].includes(error.code))
        return res.status(403).json({code:'FX_ACCESS_DENIED',error:'Current scoped settings permission is required.'});
      throw error;
    } finally {
      client.release();
    }
  });

  router.get('/exchange-rates',settings,scopedHandler(selection,false,async (client,_req,data,keys) => {
    const baseCurrency = await readBase(client,keys[0],data.rateOn);
    if (!baseCurrency) return baseMissing;
    const {rows} = await client.query('select '+projection+' from commercial_exchange_rate_versions where '+selected
      +' order by revision desc limit 50',keys);
    return {status:200,body:{baseCurrency,versions:rows}};
  }));

  router.put('/exchange-rates',settings,scopedHandler(revision,true,async (client,req,data,keys) => {
    const {sub,activeRole} = req.user;
    await client.query('select pg_advisory_xact_lock(hashtext($1))',['organization-profile:'+keys[0]]);
    const {rows:[existing]} = await client.query('select '+projection
      +', active_role as "activeRole" from commercial_exchange_rate_versions where '+scoped
      +' and actor_id=$3 and request_id=$4',[...keys.slice(0,2),sub,data.requestId]);
    if (existing) {
      const {activeRole:originalRole,...receipt} = existing;
      const {rows:[{matches}]} = await client.query('select $6::numeric=$7::numeric and $8::uuid is not distinct from '
        +'(select id from commercial_exchange_rate_versions where '+selected+' and revision=$5) as matches',
      [...keys,receipt.revision-1,receipt.rate,data.rate,data.expectedId]);
      if (!matches || originalRole!==activeRole || receipt.rateOn!==data.rateOn || receipt.fromCurrency!==data.fromCurrency
        || receipt.sourceReference!==data.sourceReference || receipt.reason!==data.reason) return conflict;
      return {status:200,body:{rate:receipt}};
    }
    const base = await readBase(client,keys[0],data.rateOn);
    if (!base) return baseMissing;
    if (base===data.fromCurrency) return invalid;
    const {rows:[prior]} = await client.query('select '+projection+' from commercial_exchange_rate_versions where '+selected+latest, keys);
    if ((prior?.id ?? null)!==data.expectedId) return conflict;
    const {rows:[rate]} = await client.query(
      'insert into commercial_exchange_rate_versions (organization_id,legal_entity_id,from_currency,rate_on,'
      +'to_currency,revision,units_per_source,source_reference,reason,actor_id,active_role,request_id) values '
      +'($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning '+projection,
      [...keys,base,(prior?.revision ?? 0)+1,data.rate,data.sourceReference,data.reason,sub,activeRole,data.requestId]);
    await audit(client,req,{
      module:'Commercial', action:prior ? 'Revise Exchange Rate' : 'Configure Exchange Rate', entityType:'Exchange Rate', entityId:rate.id,
      oldValue:prior ? {rateVersionId:prior.id} : null,newValue:{rateVersionId:rate.id},
      details:'Dated exchange-rate version retained in scoped organization settings.',
    });
    return {status:201,body:{rate}};
  }));

  router.post('/exchange-rates/preview',settings,scopedHandler(preview,false,async (client,_req,data,keys) => {
    const base = await readBase(client,keys[0],data.rateOn);
    if (!base) return baseMissing;
    const {rows:[rate]} = await client.query('select '+projection+','
      +'commercial_tm_fixed($5::numeric*units_per_source,$6,$7) as "convertedAmount" '
      +'from commercial_exchange_rate_versions where '+selected+latest,[...keys,data.amount,data.precision,data.rounding]);
    if (!rate || rate.id!==data.expectedId || rate.toCurrency!==base) return conflict;
    const {convertedAmount,...rateEvidence} = rate;
    return {status:200,body:{rate:rateEvidence,amount:data.amount,convertedAmount,precision:data.precision,rounding:data.rounding}};
  }));
}
