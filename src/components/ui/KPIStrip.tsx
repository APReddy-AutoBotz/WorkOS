import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  Briefcase,
  Calendar,
  CheckCircle2,
  Clock,
  Circle,
  FileCheck,
  LucideIcon,
  Target,
  Timer,
  TrendingDown,
  TrendingUp,
  Users,
  Zap,
  Minus
} from 'lucide-react';
import { KPIData } from '../../types';
import { cn } from '../../lib/utils';

interface KPIStripProps {
  kpis: KPIData[];
}

export const KPIStrip = ({ kpis }: KPIStripProps) => {
  const iconMap: Record<string, LucideIcon> = {
    Activity,
    AlertTriangle,
    ArrowDownRight,
    Briefcase,
    Calendar,
    CheckCircle2,
    Clock,
    FileCheck,
    Target,
    Timer,
    TrendingUp,
    Users,
    Zap,
  };

  if (!kpis.length) return null;

  return (
    <div className="@container mb-6">
      <dl aria-label="Report summary" className={cn(
        'grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-border-light bg-border-light shadow-sm @[34rem]:grid-cols-3',
        kpis.length > 3 && '@[19rem]:grid-cols-2 @[63rem]:grid-cols-6'
      )}>
        {kpis.map(kpi => {
          const Icon = iconMap[kpi.icon] || Circle;
          const direction = kpi.changeType;
          const Trend = direction === 'increase' ? TrendingUp : direction === 'decrease' ? TrendingDown : Minus;
          return (
            <div key={kpi.title} className={cn(
              'flex min-w-0 justify-between gap-3 bg-white p-4 [overflow-wrap:anywhere]',
              kpis.length <= 3 ? 'items-center py-3 @[34rem]:flex-col @[34rem]:items-start @[34rem]:py-4' : 'flex-col'
            )}>
              <dt className="flex items-start gap-2 text-sm font-medium leading-5 text-body">
                <Icon aria-hidden="true" size={16} className="mt-0.5 hidden shrink-0 text-primary-strong @[34rem]:block" />
                {kpi.title}
              </dt>
              <dd className="flex flex-wrap items-center gap-2 font-semibold tabular-nums text-heading">
                <span className={cn('min-w-0', String(kpi.value).length > 8 ? 'text-base' : 'text-2xl tracking-tight')}>{kpi.value}</span>
                {kpi.change !== undefined && (
                  <span className={cn(
                    'inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs',
                    direction === 'increase' ? 'bg-emerald-50 text-emerald-800' :
                    direction === 'decrease' ? 'bg-red-50 text-red-800' : 'bg-slate-100 text-slate-700'
                  )}>
                    <Trend aria-hidden="true" size={14} />
                    <span className="sr-only">{direction === 'increase' ? 'Increase' : direction === 'decrease' ? 'Decrease' : 'Change'}</span>
                    {Math.abs(kpi.change)}%
                  </span>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
};
