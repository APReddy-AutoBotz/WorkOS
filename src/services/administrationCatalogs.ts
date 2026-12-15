import { adminService, clientService, employeeService } from './api';
import { checkBackend, normalizeClient, normalizeEmployee } from './apiClient';
import { administrationRequest, type PermissionContext } from './permissionContext';

const paths = {
  departments: '/api/catalogs/departments',
  roles: '/api/role-definitions',
  owners: '/api/country-directors',
  countries: '/api/catalogs/countries',
  industries: '/api/catalogs/industries',
};
export type Catalog = keyof typeof paths;
const reviewedPath = (kind: Catalog) => paths[kind].replace('/api/', '/api/v1/');
export type CatalogRow = {id: string; name: string; detail?: string; usage?: string; mapped?: boolean; removalVersion?: string};
export type CatalogChange = {kind: Catalog; action: 'add' | 'remove'; row: CatalogRow};
type RecordData = Record<string, unknown>;

function decode(kind: Catalog, value: RecordData, active = true): CatalogRow {
  const detail = kind === 'roles' ? value?.department : kind === 'owners' ? value?.region : undefined;
  if (typeof value?.id !== 'string' || !value.id || typeof value.name !== 'string' || !value.name.trim() ||
      (kind !== 'owners' && value.active !== active) ||
      (kind === 'roles' || kind === 'owners' ? typeof detail !== 'string' || !detail.trim() : value.catalog_type !== kind)) {
    throw new Error('Unexpected catalog response.');
  }
  return {id: value.id, name: value.name, detail: typeof detail === 'string' ? detail : undefined};
}

const demoLists = {
  departments: adminService.getDepartments,
  countries: adminService.getCountries,
  industries: adminService.getIndustries,
  roles: adminService.getRoleDefinitions,
  owners: adminService.getCountryDirectors,
};

async function list(context: PermissionContext, kind: Catalog, connected: boolean, review: boolean): Promise<CatalogRow[]> {
  if (!context.isCurrent()) throw new Error('Administration session changed.');
  if (!connected) {
    const records = await demoLists[kind]();
    return records.map(row => ({
      id: row.id, name: row.name,
      detail: 'region' in row ? row.region : 'department' in row ? row.department : undefined,
    }));
  }
  const raw = await administrationRequest<RecordData[]>(context, 'GET', review ? reviewedPath(kind) : paths[kind]);
  const rows = raw.map(row => {
    const item = decode(kind, row);
    if (!review) return item;
    if (typeof row.removalVersion !== 'string' || !/^[a-f0-9]{64}$/.test(row.removalVersion)) {
      throw new Error('Missing catalog review version.');
    }
    return {...item, removalVersion: row.removalVersion};
  });
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error('Duplicate catalog record.');
  return rows;
}

export async function loadCatalog(context: PermissionContext, kind: Catalog, review: boolean): Promise<CatalogRow[]> {
  const connected = await checkBackend();
  const rows = await list(context, kind, connected, review);
  if (!context.isCurrent()) throw new Error('Administration session changed.');
  if (kind === 'departments') {
    const roles = await list(context, 'roles', connected, review).catch(() => null);
    return rows.map(row => {
      const count = roles?.filter(role => role.detail === row.name).length;
      return {...row, usage: count === undefined ? 'Role count unavailable' : `${count} job role${count === 1 ? '' : 's'}`};
    });
  }
  if (kind !== 'owners') return rows;

  // Directory totals are limited to the operator's view. The server makes
  // the authoritative dependency decision for every removal.
  const directory = connected ?
    Promise.all([
      administrationRequest<RecordData[]>(context, 'GET', '/api/employees').then(data => data.map(normalizeEmployee)),
      administrationRequest<RecordData[]>(context, 'GET', '/api/clients').then(data => data.map(normalizeClient)),
    ]) : Promise.all([employeeService.getAll(), clientService.getAll()]);
  const visible = await directory.catch(() => null);
  return rows.map(row => {
    if (!visible) return {...row, usage: 'Mapping counts unavailable'};
    const employees = visible[0].filter(e => e.primaryCountryDirectorId === row.id || e.mappedCountryDirectorIds.includes(row.id)).length;
    const clients = visible[1].filter(c => c.countryDirectorIds.includes(row.id)).length;
    return {...row, mapped: employees + clients > 0,
      usage: `Visible mappings · ${employees} employee${employees === 1 ? '' : 's'} · ${clients} client${clients === 1 ? '' : 's'}`};
  });
}

async function changeDemo({kind, action, row}: CatalogChange) {
  if (action === 'remove') {
    const remove = {departments: adminService.deleteDepartment, countries: adminService.deleteCountry,
      industries: adminService.deleteIndustry, roles: adminService.deleteRoleDefinition, owners: adminService.deleteCountryDirector};
    if (!await remove[kind](row.id)) throw new Error('Catalog change refused.');
    return;
  }
  const now = new Date().toISOString();
  const item = {id: row.id, name: row.name, active: true, createdAt: now, updatedAt: now};
  if (kind === 'roles') return adminService.saveRoleDefinition({...item, department: row.detail!});
  if (kind === 'owners') return adminService.saveCountryDirector({id: row.id, name: row.name, region: row.detail!});
  const save = {departments: adminService.saveDepartment, countries: adminService.saveCountry, industries: adminService.saveIndustry};
  return save[kind](item);
}

export async function changeCatalog(context: PermissionContext, change: CatalogChange) {
  const {kind, row, action} = change;
  const connected = await checkBackend();
  if (!context.isCurrent()) throw new Error('Administration session changed.');
  if (!connected) return changeDemo(change);

  const add = action === 'add';
  if (!add && !row.removalVersion) throw new Error('Reload the catalog before removing the record.');
  const path = add ? paths[kind] : reviewedPath(kind) + '/' + encodeURIComponent(row.id);
  const details = kind === 'owners' ? {region: row.detail} :
    kind === 'roles' ? {department: row.detail, active: true} : {active: true};
  const body = add ? {id: row.id, name: row.name, ...details}
    : {expectedVersion: row.removalVersion, name: row.name, detail: row.detail};
  const response = await administrationRequest<RecordData | RecordData[]>(context, add ? 'POST' : 'DELETE', path, body);
  // The role creation endpoint returns the single updated row in an array.
  const record = kind === 'roles' && add && Array.isArray(response) && response.length === 1 ? response[0] : response;
  if (Array.isArray(record)) throw new Error('Unexpected catalog receipt.');
  const saved = decode(kind, record, add);
  if (row.id !== saved.id || row.name !== saved.name || row.detail !== saved.detail) {
    throw new Error('The response did not match the reviewed catalog item.');
  }
}
