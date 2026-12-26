import {useEffect, useState} from 'react';
import * as z from 'zod';
import {api, checkBackend, getOrganizationScope, getToken, isDemoFallbackAllowed} from './apiClient';
import {authService} from './authService';
import {canFetchScopedWorkspaceData} from './accessControl';
import {filterEmployeesByOrgVisibility, filterProjectsByOrgVisibility} from './orgChart';
import {hasPermission} from './permissions';
import {DataStorage, STORAGE_KEYS} from './storage';
import type {Allocation, Client, CountryDirector, Employee, Project, UserSession} from '../types';

const resultsSchema = z.object({results: z.array(z.object({
  kind: z.enum(['worker', 'project', 'client', 'director']),
  id: z.string().min(1),
  title: z.string(),
  subtitle: z.string(),
})).max(8)});
export type WorkspaceMatch = z.infer<typeof resultsSchema>['results'][number];
type SearchResponse = {key: string; query: string; results: WorkspaceMatch[]; status: 'available' | 'unavailable'};

function searchDemo(query: string, user: UserSession): WorkspaceMatch[] {
  const canViewWorkers = hasPermission(user, 'employees.view');
  const employees = canViewWorkers ? DataStorage.get<Employee[]>(STORAGE_KEYS.EMPLOYEES, []) : [];
  const projects = hasPermission(user, 'projects.view') ? DataStorage.get<Project[]>(STORAGE_KEYS.PROJECTS, []) : [];
  const allocations = hasPermission(user, 'timesheets.submit') ? DataStorage.get<Allocation[]>(STORAGE_KEYS.ALLOCATIONS, []) : [];
  const visibleEmployees = filterEmployeesByOrgVisibility({user, employees, projects, allocations});
  const visibleProjects = filterProjectsByOrgVisibility({user, projects, allocations, employees});
  const visibleClientNames = new Set(visibleProjects.map(project => project.client));
  const clients = hasPermission(user, 'clients.view')
    ? DataStorage.get<Client[]>(STORAGE_KEYS.CLIENTS, []).filter(client => client.status === 'Active' && visibleClientNames.has(client.name))
    : [];
  const directorIds = new Set(visibleEmployees.flatMap(employee => [employee.primaryCountryDirectorId, ...employee.mappedCountryDirectorIds]));
  const directors = canViewWorkers ? DataStorage.get<CountryDirector[]>(STORAGE_KEYS.CDS, []).filter(director =>
    ['Admin', 'HR'].includes(user.role) || (user.role === 'CountryDirector' ? director.id === user.cdId : directorIds.has(director.id))) : [];
  const needle = query.toLowerCase();
  const matches = (subtitle: string, keywords: string) => `${keywords}\n${subtitle}`.toLowerCase().includes(needle);
  const rows: WorkspaceMatch[] = [];
  for (const employee of visibleEmployees) {
    const subtitle = `${employee.employeeId} - ${employee.designation} - ${employee.department}`;
    if (matches(subtitle, `${employee.name} ${employee.employeeId} ${employee.email} ${employee.designation} ${employee.department} ${employee.country}`)) {
      rows.push({kind: 'worker', id: employee.id, title: employee.name, subtitle});
    }
  }
  for (const project of visibleProjects) {
    const subtitle = `${project.projectCode} - ${project.client} - ${project.status}`;
    if (matches(subtitle, `${project.name} ${project.projectCode} ${project.client} ${project.managerName} ${project.status}`)) {
      rows.push({kind: 'project', id: project.id, title: project.name, subtitle});
    }
  }
  for (const client of clients) {
    const subtitle = `${client.industry} - client projects and assigned resource coverage`;
    if (matches(subtitle, `${client.name} ${client.industry} client customer account projects resources`)) {
      rows.push({kind: 'client', id: client.id, title: client.name, subtitle});
    }
  }
  for (const director of directors) {
    if (matches(`${director.region} country director scope`, `${director.name} ${director.region} country director cd`)) {
      rows.push({kind: 'director', id: director.id, title: director.name, subtitle: director.region});
    }
  }
  return rows.slice(0, 8);
}

function searchContext() {
  const scope = getOrganizationScope();
  const token = getToken();
  const user = authService.getCurrentUser();
  const available = Boolean(user && canFetchScopedWorkspaceData(user, Boolean(scope), isDemoFallbackAllowed()));
  return {scope, token, user, available, key: JSON.stringify([user?.id, user?.role, scope?.organizationId, scope?.legalEntityId, token])};
}

export function useWorkspaceSearch(query: string, open: boolean) {
  const {key, available} = searchContext();
  const enabled = Boolean(query && open && available);
  const [response, setResponse] = useState<SearchResponse>();

  useEffect(() => {
    setResponse(undefined);
    if (!enabled) return;
    const context = searchContext();
    if (context.key !== key) return;
    const controller = new AbortController();
    const publish = (results: WorkspaceMatch[], status: SearchResponse['status']) => {
      if (!controller.signal.aborted && searchContext().key === key) setResponse({key, query, results, status});
    };
    const timer = window.setTimeout(async () => {
      try {
        if (isDemoFallbackAllowed() && context.user && !(await checkBackend())) {
          if (!controller.signal.aborted) publish(searchDemo(query, context.user), 'available');
          return;
        }
        if (controller.signal.aborted) return;
        if (!context.scope) return publish([], 'unavailable');
        const data = await api.requestWithContext<unknown>('GET', `/api/v1/workspace-search?${new URLSearchParams({q: query})}`,
          undefined, {scope: context.scope, token: context.token}, controller.signal);
        publish(resultsSchema.parse(data).results, 'available');
      } catch {
        publish([], 'unavailable');
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [enabled, key, query]);

  if (!enabled) return {results: [], status: 'idle' as const};
  return response?.key === key && response.query === query ? response : {results: [], status: 'loading' as const};
}
