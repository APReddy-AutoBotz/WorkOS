import {ChevronLeft, ChevronRight} from 'lucide-react';

export const reportPageSize = 20;

// Paging limits the rendered rows. Export commands still use the entire
// ordered selection, including matching records on other pages.
export function ReportPagination({start, total, onChange}: {
  start: number;
  total: number;
  onChange: (offset: number) => void;
}) {
  if (total <= reportPageSize) return null;
  const end = Math.min(start + reportPageSize, total);
  return (
    <nav aria-label="Report pages" className="flex flex-wrap items-center justify-between gap-2 border-t border-border-light px-4 py-2 text-sm">
      <span className="tabular-nums" aria-live="polite" aria-atomic="true">Rows {start + 1}–{end} of {total}</span>
      <div className="flex items-center gap-1">
        <button type="button" className="shell-action text-heading hover:bg-bg-secondary disabled:opacity-40"
          aria-label="Previous page" disabled={!start} onClick={() => onChange(start - reportPageSize)}>
          <ChevronLeft size={18} aria-hidden="true" />
        </button>
        <button type="button" className="shell-action text-heading hover:bg-bg-secondary disabled:opacity-40"
          aria-label="Next page" disabled={end === total} onClick={() => onChange(end)}>
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}
