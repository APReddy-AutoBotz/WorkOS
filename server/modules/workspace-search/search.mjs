// Match the header's existing relationship-based shortcuts using the active legal entity throughout.
export const workspaceSearchSql = `
  with recursive
    viewer as (
      select $1::text as org, $2::text as legal, $3::text as worker, $4::text as worker_code,
        $5::text as director, $6::text as role,
        'employees.view' = any($7::text[]) as worker_access,
        'projects.view' = any($7::text[]) as project_access,
        'clients.view' = any($7::text[]) as client_access,
        'timesheets.submit' = any($7::text[]) as assignment_access,
        lower($8::text) as phrase
    ),
    reporting_chain as (
      select e.id, e.reporting_manager_id from employees e cross join viewer v
      where v.worker_access and v.role in ('Employee', 'TeamLead')
        and e.organization_id = v.org and e.legal_entity_id = v.legal
        and (e.id = v.worker or e.employee_id = v.worker_code)
      union
      select m.id, m.reporting_manager_id from employees m
      join reporting_chain r on r.reporting_manager_id = m.id cross join viewer v
      where m.organization_id = v.org and m.legal_entity_id = v.legal
    ),
    regional_workers as (
      select e.id from employees e cross join viewer v
      where v.role = 'CountryDirector' and v.worker_access
        and e.organization_id = v.org and e.legal_entity_id = v.legal
        and (e.primary_country_director_id = v.director or exists (
          select 1 from employee_country_director_map m
          where m.employee_id = e.id and m.country_director_id = v.director
        ))
    ),
    visible_projects as (
      select p.id, p.name, p.project_code, p.client_id, p.client, p.manager_name, p.status
      from projects p cross join viewer v
      where v.project_access and p.organization_id = v.org and p.legal_entity_id = v.legal
        and case
          when v.role in ('Admin', 'HR') then true
          when v.role = 'ProjectManager' then p.manager_id in (v.worker, v.worker_code)
          when v.role in ('Employee', 'TeamLead') then exists (
            select 1 from project_allocations a where a.project_id = p.id
              and a.organization_id = v.org and a.legal_entity_id = v.legal
              and a.employee_id in (v.worker, v.worker_code)
          )
          when v.role = 'CountryDirector' and v.assignment_access then exists (
            select 1 from project_allocations a join regional_workers e on e.id = a.employee_id
            where a.project_id = p.id and a.organization_id = v.org and a.legal_entity_id = v.legal
          )
          else false end
    ),
    visible_workers as (
      select e.id, e.name, e.employee_id, e.email, e.designation, e.department, e.country, e.primary_country_director_id
      from employees e cross join viewer v
      where v.worker_access and e.organization_id = v.org and e.legal_entity_id = v.legal
        and case
          when v.role in ('Admin', 'HR') then true
          when v.role = 'CountryDirector' then e.id in (select id from regional_workers)
          when v.role in ('Employee', 'TeamLead') then e.id in (select id from reporting_chain)
            or exists (
              select 1 from employees w where w.id = e.reporting_manager_id
                and w.organization_id = v.org and w.legal_entity_id = v.legal
                and (w.id = v.worker or w.employee_id = v.worker_code)
            )
          when v.role = 'ProjectManager' then e.id = v.worker or e.employee_id = v.worker_code
            or (v.assignment_access and exists (
              select 1 from project_allocations a join visible_projects p on p.id = a.project_id
              where a.employee_id = e.id and a.organization_id = v.org and a.legal_entity_id = v.legal
            ))
          else false end
    ),
    matches as (
      select 1 as category, 'worker' as kind, e.id, e.name as title,
        concat_ws(' - ', e.employee_id, e.designation, e.department) as subtitle
      from visible_workers e cross join viewer v
      where strpos(lower(concat_ws(' ', e.name, e.employee_id, e.email, e.designation, e.department, e.country)), v.phrase) > 0
        or strpos(lower(concat_ws(' - ', e.employee_id, e.designation, e.department)), v.phrase) > 0
      union all
      select 2, 'project', p.id, p.name, concat_ws(' - ', p.project_code, p.client, p.status)
      from visible_projects p cross join viewer v
      where strpos(lower(concat_ws(' ', p.name, p.project_code, p.client, p.manager_name, p.status)), v.phrase) > 0
        or strpos(lower(concat_ws(' - ', p.project_code, p.client, p.status)), v.phrase) > 0
      union all
      select 3, 'client', c.id, c.name, c.industry || ' - client projects and assigned resource coverage'
      from clients c cross join viewer v
      where v.client_access and c.organization_id = v.org and c.legal_entity_id = v.legal and c.status = 'Active'
        and case
          when v.role in ('Admin', 'HR') then true
          when v.role = 'CountryDirector' then exists (
            select 1 from client_country_director_map m where m.client_id = c.id and m.country_director_id = v.director
          )
          else exists (select 1 from visible_projects p where p.client_id = c.id) end
        and exists (select 1 from visible_projects p where p.client = c.name)
        and (strpos(lower(concat_ws(' ', c.name, c.industry, 'client customer account projects resources')), v.phrase) > 0
          or strpos(lower(c.industry || ' - client projects and assigned resource coverage'), v.phrase) > 0)
      union all
      select 4, 'director', d.id, d.name, d.region
      from country_directors d cross join viewer v
      where v.worker_access and (
        v.role in ('Admin', 'HR') or (v.role = 'CountryDirector' and d.id = v.director)
        or (v.role in ('Employee', 'TeamLead', 'ProjectManager') and exists (
          select 1 from visible_workers e where e.primary_country_director_id = d.id or exists (
            select 1 from employee_country_director_map m where m.employee_id = e.id and m.country_director_id = d.id
          )
        ))
      ) and (strpos(lower(concat_ws(' ', d.name, d.region, 'country director cd')), v.phrase) > 0
        or strpos(lower(d.region || ' country director scope'), v.phrase) > 0)
    )
  select kind, id, title, subtitle from matches order by category, title, id limit 8
`;
