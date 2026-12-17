import {z} from 'zod';

const uuid = z.string().uuid();
const paging = z.object({before:z.coerce.number().int().min(1).max(2147483647).optional()}).strict();
const command = z.object({
  expectedOwnerKey:z.string().regex(/^[a-f0-9]{64}$/),
  requestId:uuid,
  rateId:uuid,
  previousId:uuid.nullable(),
  precision:z.number().int().min(0).max(4),
  rounding:z.enum(['HALF_UP','HALF_EVEN','DOWN']),
  reason:z.string().trim().min(3).max(1000),
}).strict();
const scoped = 'organization_id=$1 and legal_entity_id=$2';
const projection = 'id,valuation_id as "valuationId",rate_id as "rateId",revision,previous_id as "previousId",'
  +'precision,rounding,rate_evidence as "rateEvidence",result,actor_id as "actorId",active_role as "activeRole",'
  +'request_id as "requestId",reason,created_at as "createdAt"';

export function registerBaseValuationRoutes(router, {handle,parse,scope,envelope,loadValuation,fail,audit}) {
  const path = '/valuations/:id/base-currency';
  router.get(path,handle(false,async (client,req) => {
    const id = parse(uuid,req.params.id);
    const {before} = parse(paging,req.query);
    const valuation = await loadValuation(client,req,id,false);
    const keys = [...scope(req),id];
    const {rows:[{offer}]} = await client.query('select tm_base_rate_offer($1,$2,$3,$4) as offer',
      [...scope(req),valuation.result.currency,valuation.sourceEvidence.workDate]);
    const {rows} = await client.query('select '+projection+' from commercial_tm_base_valuations where '+scoped
      +' and valuation_id=$3 and ($4::int is null or revision<$4) order by revision desc limit 21', [...keys,before ?? null]);
    return {...await envelope(client,req), valuationId:id, offer,
      versions:rows.slice(0,20), nextBefore:rows.length>20 ? rows[19].revision : null};
  }));

  router.post(path,handle(true,async (client,req) => {
    const id = parse(uuid,req.params.id);
    const q = parse(command,req.body);
    const env = await envelope(client,req);
    if (q.expectedOwnerKey!==env.ownerKey) throw fail(409,'TM_CONTEXT','Account, role or scope changed.');
    await loadValuation(client,req,id,true);
    const keys = [...scope(req),id];
    const {sub,activeRole} = req.user;
    await client.query('select pg_advisory_xact_lock(hashtextextended($1,0))',
      [JSON.stringify(['tm-base-valuation-request',...scope(req),sub,q.requestId])]);
    const {rows:[existing]} = await client.query('select '+projection+' from commercial_tm_base_valuations where '+scoped
      +' and actor_id=$3 and request_id=$4',[...scope(req),sub,q.requestId]);
    if (existing) {
      if (existing.activeRole!==activeRole || existing.valuationId!==id || existing.rateId!==q.rateId
        || existing.previousId!==q.previousId || existing.precision!==q.precision || existing.rounding!==q.rounding
        || existing.reason!==q.reason) throw fail(409,'TM_KEY','The original base-currency request differs.');
      return {...env, baseValuation:existing, replayed:true};
    }

    const {rows:[row]} = await client.query('insert into commercial_tm_base_valuations '
      +'(organization_id,legal_entity_id,valuation_id,rate_id,revision,previous_id,precision,rounding,'
      +'actor_id,active_role,request_id,operation_id,reason) values ($1,$2,$3,$4,'
      +'coalesce((select revision from commercial_tm_base_valuations where '+scoped+' and valuation_id=$3 and id=$5),0)+1,'
      +'$5,$6,$7,$8,$9,$10,$11,$12) returning '+projection,[
      ...keys,q.rateId,q.previousId,q.precision,q.rounding,sub,activeRole,q.requestId,req.operationId,q.reason,
    ]);
    await audit(client,req,{
      module:'T&M Valuation',
      action:'Retain Base Currency Valuation',
      entityType:'TMBaseValuation',
      entityId:row.id,
      oldValue:row.previousId ? {id:row.previousId} : null,
      newValue:{id:row.id,valuationId:id,rateId:row.rateId,revision:row.revision},
      reason:'Retain a scoped organization-base valuation.',
      details:'The amount, rate evidence and original reason stay in the protected valuation receipt.',
    });
    return {...env,baseValuation:row,replayed:false};
  }));
}
