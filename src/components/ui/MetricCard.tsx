import type {LucideIcon} from 'lucide-react';

interface MetricCardProps {
  key?: string;
  label: string;
  value: string | number;
  sub?: string;
  icon: LucideIcon;
}

export function MetricCard({label, value, sub, icon: Icon}: MetricCardProps) {
  return (
    <div className="@container min-w-0 rounded-2xl border border-border-light bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <p className="metric-label text-sm">{label}</p>
          <p className="mt-1.5 text-2xl font-semibold tabular-nums tracking-tight text-heading">{value}</p>
          {sub && <p className="mt-1 text-xs leading-5 text-body">{sub}</p>}
        </div>
        <span className="metric-symbol hidden @[12rem]:grid"><Icon size={18} aria-hidden="true" /></span>
      </div>
    </div>
  );
}
