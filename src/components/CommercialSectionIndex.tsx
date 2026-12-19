import {termPluralTitle} from '../config/terminology';
import type {CommercialWorkspace} from '../services/commercialDrafting';
import {canViewInvoiceWorkspace} from '../services/invoiceDrafts';

type RecordKey = 'contracts' | 'engagements' | 'purchaseOrders' | 'milestones';
export type CommercialSection = RecordKey | 'history' | 'editor' | 'drafts' | 'export' | 'confirmation' | 'reconciliation';
export const commercialSectionId = (prefix: string, section: CommercialSection) => prefix+'-'+section;

const shortcut = 'inline-flex min-h-11 items-center rounded-lg border border-border-light bg-slate-50 px-3 text-left text-sm font-semibold text-heading hover:border-heading hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-heading';

export function CommercialSectionIndex({prefix, workspace, editing}: {
  prefix: string;
  workspace: CommercialWorkspace;
  editing: boolean;
}) {
  const records: [RecordKey, string][] = [
    ['contracts','Contracts'],
    ['engagements',termPluralTitle('engagement')],
    ['purchaseOrders','Purchase orders'],
    ['milestones','Milestones'],
  ];
  const jump = (section: CommercialSection) => {
    const id = commercialSectionId(prefix,section);
    return {
      'aria-controls': id,
      onClick: () => {
        const target = document.getElementById(id);
        target?.focus({preventScroll:true});
        target?.scrollIntoView({block:'start'});
      },
    };
  };
  const canExport = canViewInvoiceWorkspace('export');
  return (
    <nav aria-label="Commercial workspace sections" className="mb-5 min-w-0 rounded-2xl border border-border-light bg-white p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base">Loaded records</h2>
        <p className="text-sm text-slate-600">As of {workspace.asOf}</p>
      </div>
      {Object.values(workspace.limits.truncated).some(Boolean) &&
        <p role="status" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
          Some records or choices were truncated at {workspace.limits.pageSize}. Counts reflect only the loaded records.
        </p>}
      <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
        {records.map(([key,label]) => (
          <button key={key} type="button" {...jump(key)} aria-label={'Go to '+label.toLowerCase()}
            aria-describedby={prefix+'-count-'+key}
            className="group flex min-w-0 cursor-pointer flex-col gap-1 rounded-xl border border-border-light p-3 text-left hover:border-primary hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-heading">
            <span className="flex w-full items-start justify-between gap-1 text-sm font-semibold text-primary-strong">
              <span className="[overflow-wrap:anywhere]">{label}</span>
              <span aria-hidden="true" className="text-slate-500 group-hover:text-heading">↓</span>
            </span>
            <span id={prefix+'-count-'+key} className="mt-auto flex flex-wrap items-baseline gap-2">
              <span className="text-2xl font-bold tabular-nums text-heading">{workspace[key].length}</span>
              <span className="text-xs font-medium text-slate-600">{workspace.limits.truncated[key]?'shown · partial list':'shown'}</span>
            </span>
          </button>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border-light pt-3">
        {editing && <button className={shortcut+' bg-primary-soft'} type="button" {...jump('editor')}>Return to draft</button>}
        <button className={shortcut} type="button" {...jump('history')}>Go to contract history</button>
        {canViewInvoiceWorkspace('drafts') && <button className={shortcut} type="button" {...jump('drafts')}>Invoice drafts</button>}
        {canExport && <button className={shortcut} type="button" {...jump('export')}>Invoice export</button>}
        {canViewInvoiceWorkspace('confirmation') && <button className={shortcut} type="button" {...jump('confirmation')}>Billing confirmation</button>}
        {canExport && <button className={shortcut} type="button" {...jump('reconciliation')}>Reconciliation</button>}
      </div>
      <p className="mt-2 text-xs leading-relaxed text-slate-600">
        Legacy {termPluralTitle('project').toLowerCase()} mapped: {workspace.legacyMappings.mappedProjects} of {workspace.legacyMappings.totalProjects}.
        {' '}Mapping shows migration coverage only. Check invoice eligibility separately.
      </p>
    </nav>
  );
}
