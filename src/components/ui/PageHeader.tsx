import { ReactNode } from 'react';
import { Link } from 'react-router-dom';

type BreadcrumbItem = string | {
  label: string;
  to?: string;
};

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  breadcrumb?: BreadcrumbItem[];
  actions?: ReactNode;
}

const breadcrumbRouteMap: Record<string, string> = {
  'Action Center': '/action-center',
  'Allocation Control': '/allocations',
  'Approvals': '/approvals',
  'BRD Traceability': '/governance/brd-traceability',
  'Client Scope': '/clients',
  'Data Management': '/import-export',
  'Data Quality': '/reports/data-quality',
  'Downloads': '/reports/center',
  'Employee Master': '/employees',
  'Governance': '/governance/brd-traceability',
  'Identity': '/integrations/identity',
  'Integrations': '/integrations/identity',
  'Leave': '/leave/my',
  'Master Data': '/employees',
  'Notifications': '/notifications',
  'Operations': '/employees',
  'Planning': '/planning',
  'Profile': '/ess',
  'Project Master': '/projects',
  'Reports': '/reports/utilization',
  'Self Service': '/ess',
  'System': '/admin',
  'Teams': '/integrations/teams',
  'Team Calendar': '/leave/team-calendar',
  'Traceability': '/audit-trail',
  'Timesheets': '/timesheets',
  'Allocations & Timesheets': '/timesheets/approval',
  'Utilization': '/reports/utilization',
  'Workforce OS': '/action-center',
};

const getBreadcrumbLabel = (item: BreadcrumbItem) => typeof item === 'string' ? item : item.label;
const getBreadcrumbRoute = (item: BreadcrumbItem) => typeof item === 'string' ? breadcrumbRouteMap[item] : item.to;

export const PageHeader = ({ title, subtitle, breadcrumb, actions }: PageHeaderProps) => {
  return (
    <header className="mb-6 flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-4">
      <div className="min-w-0 flex-[1_1_22rem] [overflow-wrap:anywhere]">
        {breadcrumb && breadcrumb.length > 0 && (
          <nav aria-label="Breadcrumb" className="mb-1">
            <ol className="flex flex-wrap items-center gap-x-2 text-sm text-slate-600">
              {breadcrumb.map((item, index) => {
                const label = getBreadcrumbLabel(item);
                const current = index === breadcrumb.length - 1;
                const route = current ? undefined : getBreadcrumbRoute(item);
                return (
                  <li key={`${label}-${index}`} className="flex min-w-0 items-center gap-2">
                    {index > 0 && <span aria-hidden="true" className="text-slate-400">/</span>}
                    {route ? (
                      <Link to={route} className="inline-flex min-h-8 min-w-0 items-center rounded font-medium text-heading underline underline-offset-4 hover:text-primary-strong focus-visible:outline-2 focus-visible:outline-offset-2">
                        {label}
                      </Link>
                    ) : (
                      <span className={current ? 'font-semibold text-primary-strong' : undefined} aria-current={current ? 'page' : undefined}>{label}</span>
                    )}
                  </li>
                );
              })}
            </ol>
          </nav>
        )}
        <h1 className="text-2xl font-bold tracking-tight text-heading sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-body">{subtitle}</p>}
      </div>
      {actions && <div className="page-actions flex min-w-0 max-w-full flex-wrap items-center gap-3">{actions}</div>}
    </header>
  );
};
