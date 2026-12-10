export const uniqueWeeklyPeriod = `not exists (
  select from reporting_periods other where other.id<>week.id
    and other.organization_id=week.organization_id and other.legal_entity_id=week.legal_entity_id
    and other.frequency='Weekly' and other.starts_on<=week.ends_on and other.ends_on>=week.starts_on
)`;

export const missingWeeklySubmission = `
  worker.status='Active'
  and (worker.joining_date is null or worker.joining_date<=week.ends_on)
  and (worker.exit_date is null or worker.exit_date>=week.starts_on)
  and not exists (
    select from timesheets t
    where (t.organization_id,t.legal_entity_id,t.employee_id)=(worker.organization_id,worker.legal_entity_id,worker.id)
      and (t.week_ending between week.starts_on and week.ends_on or exists (
        select from timesheet_entries line where line.timesheet_id=t.id and line.work_date between week.starts_on and week.ends_on))
      and (t.status<>'Draft' or exists(select from work_submission_evidence s where s.timesheet_id=t.id)
        or exists(select from approval_records a where a.entity_type='Timesheet' and a.entity_id=t.id::text and a.status='Pending'))
  )
`;

export async function missingSubmissions(pool, req, date, directorId, buildEmployeeScopeWhere) {
  const {organizationId,legalEntityId}=req.organizationScope;
  const params=[organizationId,legalEntityId,date,directorId];
  const visibility=buildEmployeeScopeWhere(req,params,'worker');
  const {rows}=await pool.query(`
    with selected_week as (
      select week.id,week.code,week.starts_on,week.ends_on from reporting_periods week
      where week.organization_id=$1 and week.legal_entity_id=$2 and week.frequency='Weekly'
        and $3::date between week.starts_on and week.ends_on and ${uniqueWeeklyPeriod}
    )
    select week.id,week.code,week.starts_on::text as "startsOn",week.ends_on::text as "endsOn",w.id as worker,w.name,w.total
    from selected_week week left join lateral (
      select worker.id,worker.name,count(*) over()::int as total from employees worker
      where (${visibility}) and ${missingWeeklySubmission}
        and ($4::text is null or worker.primary_country_director_id=$4 or exists (
          select from employee_country_director_map m where m.employee_id=worker.id and m.country_director_id=$4))
      order by worker.name,worker.id limit 3
    ) w on true order by w.name,w.id
  `,params);
  if (!rows.length) return {period:null};
  const {id,code,startsOn,endsOn,total}=rows[0];
  return {period:{id,code,startsOn,endsOn},total:total ?? 0,workers:rows.filter(row=>row.worker).map(row=>({id:row.worker,name:row.name}))};
}
