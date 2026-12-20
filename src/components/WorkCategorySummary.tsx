import type {CategoryCatalog, CategoryPage} from '../services/workCategories';
import type {WorkCategoryDefinition} from '../types';

export const kindLabels: Record<WorkCategoryDefinition['kind'], string> = {
  billable_client: 'Billable client work', non_billable_client: 'Non-billable client work',
  internal_delivery: 'Internal delivery', pre_sales: 'Pre-sales', training: 'Training',
  administration: 'Administration', buyer_defined: 'Custom category',
};
export const contextLabels: Record<WorkCategoryDefinition['contexts'][number], string> = {
  project: 'Project', client_description: 'Client and task', none: 'Non-client work',
};

export function CategorySummary({definition}: {definition: CategoryCatalog}) {
  if (!definition.enabled) return <p className="font-semibold text-heading">Categories off. New work will have no catalog classification.</p>;
  const active = definition.categories.filter(c => c.active);
  const included = active.filter(c => c.includeInUtilization).length;
  return <>
    <p className="mb-3 text-sm text-body">{active.length} of {definition.categories.length} active · {included} {included === 1 ? 'counts' : 'count'} toward utilization after approval</p>
    <div aria-hidden="true" className="hidden gap-2 rounded-lg bg-primary-soft px-2 py-2 text-sm font-semibold text-primary-strong lg:grid lg:grid-cols-[1.25fr_1fr_1fr]">
      <span>Category</span><span>Allowed work</span><span>Billing and utilization</span>
    </div>
    <ul className="divide-y divide-border-light">
      {definition.categories.map(c => <li key={c.code} className="grid gap-2 py-3 text-sm text-body lg:grid-cols-[1.25fr_1fr_1fr] lg:items-center lg:px-2">
        <div className="min-w-0">
          <strong className="block text-base text-heading">{c.label}</strong>
          <span className="font-semibold text-primary-strong">{c.code}</span>
          {c.label !== kindLabels[c.kind] && <> · {kindLabels[c.kind]}</>}
          {!c.active && <strong className="block">Inactive</strong>}
        </div>
        <div><span className="block font-medium text-heading lg:sr-only">Allowed work</span>{c.contexts.map(v => contextLabels[v]).join(' · ')}</div>
        <div><span className="block font-medium text-heading">{c.billability === 'project_bound' ? 'Project eligibility required' : 'Non-billable'}</span>
          <span>{c.includeInUtilization ? 'Included in utilization' : 'Excluded from utilization'}</span>
        </div>
      </li>)}
    </ul>
  </>;
}

export function CategoryHistory({page}: {page: CategoryPage}) {
  return <section aria-label="Category catalog history" className="space-y-3">
    <h3 className="text-lg font-semibold text-heading">Saved catalogs</h3>
    {!page.versions.length && <p className="text-body">No catalog: legacy work remains unmapped.</p>}
    {page.versions.map(v => <article key={v.id} className="rounded-xl border border-border-light p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-semibold text-heading">Catalog {v.sequence}, effective {v.effectiveFrom}</h4>
        <span className="rounded-lg bg-primary-soft px-3 py-1 text-sm font-semibold text-primary-strong">
          {v.effectiveFrom > page.serverDate ? 'Scheduled' : 'Saved'} · {v.definition.enabled ? 'Enabled' : 'Off'}
        </span>
      </div>
      <p className="my-2 text-sm text-body">{v.reason}</p>
      {v.id === page.latest?.id ? <CategorySummary definition={v.definition}/> :
        <details><summary className="cursor-pointer py-2 font-semibold text-primary-strong">View definitions</summary>
          <CategorySummary definition={v.definition}/>
        </details>}
    </article>)}
  </section>;
}
