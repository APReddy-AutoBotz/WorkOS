import {z} from 'zod';

const id=z.string().uuid();
const number=z.coerce.number().int().min(1).max(2147483647);
const key=z.string().regex(/^[a-f0-9]{64}$/);
const command=z.object({expectedOwnerKey:key,evidenceKey:key}).strict();
const scoped='organization_id=$1 and legal_entity_id=$2 and period_id=$3';
const projection='id,revision,previous_id as "previousId",evidence_key as "evidenceKey",summary,'
  +'actor_id as "actorId",active_role as "activeRole",created_at as "createdAt"';

export function registerTmBasePeriodRoutes(router,{handle,parse,scope,envelope,requireVisiblePeriod,fail,audit}) {
  const path='/period-versions/:id/base-currency';
  router.get(path,handle(false,async (client,req)=>{
    const {revision,...range}=req.query;
    const selected=revision===undefined ? null : parse(number,revision);
    const {periodId}=await requireVisiblePeriod(client,req,range);
    const params=[...scope(req),periodId];
    const {rows:[{coverage,evidenceKey}]}=await client.query(
      "select evidence->'summary' as coverage,case when jsonb_array_length(evidence->'summary'->'totals')>0 "
      +"then tm_base_period_key($3,evidence) end as \"evidenceKey\" from tm_base_period_evidence($1,$2,$3) evidence",params);
    const {rows:[row]}=await client.query('select '+projection+' from commercial_tm_base_period_versions where '+scoped
      +' and ($4::int is null or revision=$4) order by revision desc limit 1',[...params,selected]);
    if(selected!==null && !row) throw fail(404,'TM_PERIOD_UNAVAILABLE','This base-currency revision is unavailable.');
    return {...await envelope(client,req),periodId,preview:{coverage,evidenceKey},retained:row ?? null};
  }));

  router.post(path,handle(true,async (client,req)=>{
    const data=parse(command,req.body);
    const env=await envelope(client,req);
    if(data.expectedOwnerKey!==env.ownerKey) throw fail(409,'TM_CONTEXT','Account, role or scope changed.');
    const {periodId}=await requireVisiblePeriod(client,req,req.query,true);
    const params=[...scope(req),periodId,data.evidenceKey];
    await client.query("select pg_advisory_xact_lock(hashtextextended('tm-base-period:'||$1::text,0))",[periodId]);
    const {rows:[existing]}=await client.query('select '+projection+' from commercial_tm_base_period_versions where '+scoped
      +' and evidence_key=$4',params);
    if(existing) return {...env,periodId,retained:existing,replayed:true};
    const {rows:[row]}=await client.query('insert into commercial_tm_base_period_versions '
      +'(organization_id,legal_entity_id,period_id,evidence_key,actor_id,active_role,operation_id) '
      +'values($1,$2,$3,$4,$5,$6,$7) returning '+projection,[...params,req.user.sub,req.user.activeRole,req.operationId]);
    await audit(client,req,{
      module:'T&M Valuation',entityType:'TMBasePeriod',action:'Retain Base Currency Period',entityId:row.id,
      oldValue:row.previousId ? {id:row.previousId} : null,
      newValue:{id:row.id,periodId,revision:row.revision,evidenceKey:row.evidenceKey},
      reason:'Retain inspected organization-base period totals.',
      details:'Protected totals and conversion sources are retained with the exact period.',
    });
    return {...env,periodId,retained:row,replayed:false};
  }));

  router.get(path+'/:snapshotId/members',handle(false,async (client,req)=>{
    const {offset,...range}=req.query;
    const page=offset===undefined ? 0 : parse(z.coerce.number().int().min(0).max(2147483647),offset);
    const {periodId}=await requireVisiblePeriod(client,req,range);
    const snapshotId=parse(id,req.params.snapshotId);
    const {rows:[row]}=await client.query('select jsonb_array_length(p.members) as count,'
      +"(select coalesce(jsonb_agg(member.value order by member.position),'[]'::jsonb) from "
      +'(select value,position from jsonb_array_elements(p.members) with ordinality as e(value,position) '
      +'order by position limit 25 offset $5) member) as members from commercial_tm_base_period_versions p where '+scoped
      +' and id=$4',[...scope(req),periodId,snapshotId,page]);
    if(!row) throw fail(404,'TM_PERIOD_UNAVAILABLE','This base-currency revision is unavailable.');
    return {...await envelope(client,req),periodId,snapshotId,offset:page,...row};
  }));
}
