export async function missingSubmissions(pool, req, date, directorId, buildEmployeeScopeWhere) {
  const {organizationId,legalEntityId}=req.organizationScope;
  const params=[organizationId,legalEntityId,date,directorId];
  const visibility=buildEmployeeScopeWhere(req,params,'e');
  const {rows}=await pool.query(`
    with period as (
      select p.id,p.code,p.starts_on,p.ends_on from reporting_periods p
      where p.organization_id=$1 and p.legal_entity_id=$2 and p.frequency='Weekly'
        and $3::date between p.starts_on and p.ends_on
        and not exists (select from reporting_periods other where other.id<>p.id
          and other.organization_id=$1 and other.legal_entity_id=$2 and other.frequency='Weekly'
          and other.starts_on<=p.ends_on and other.ends_on>=p.starts_on)
    )
    select p.id,p.code,p.starts_on::text as "startsOn",p.ends_on::text as "endsOn",w.id as worker,w.name,w.total
    from period p left join lateral (
      select e.id,e.name,count(*) over()::int as total from employees e
      where (${visibility}) and e.status='Active'
        and (e.joining_date is null or e.joining_date<=p.ends_on) and (e.exit_date is null or e.exit_date>=p.starts_on)
        and ($4::text is null or e.primary_country_director_id=$4 or exists (
          select from employee_country_director_map m where m.employee_id=e.id and m.country_director_id=$4))
        and not exists (select from timesheets t where t.organization_id=$1 and t.legal_entity_id=$2 and t.employee_id=e.id
          and (t.week_ending between p.starts_on and p.ends_on or exists (
            select from timesheet_entries line where line.timesheet_id=t.id and line.work_date between p.starts_on and p.ends_on))
          and (t.status<>'Draft' or exists(select from work_submission_evidence s where s.timesheet_id=t.id)
            or exists(select from approval_records a where a.entity_type='Timesheet' and a.entity_id=t.id::text and a.status='Pending')))
      order by e.name,e.id limit 3
    ) w on true order by w.name,w.id
  `,params);
  if (!rows.length) return {period:null};
  const {id,code,startsOn,endsOn,total}=rows[0];
  return {period:{id,code,startsOn,endsOn},total:total ?? 0,workers:rows.filter(row=>row.worker).map(row=>({id:row.worker,name:row.name}))};
}
