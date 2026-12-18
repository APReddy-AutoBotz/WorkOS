type ChangeProps = {
  previous: string;
  current: string;
  integration: boolean;
};

export function AuditValueChange({previous, current, integration}: ChangeProps) {
  return (
    <section aria-label="Change details" className="min-w-0">
      <h4 className="mb-3 text-xs font-semibold text-heading">Change details</h4>
      <dl className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200">
        <div className="bg-slate-50 px-4 py-3">
          <dt className="text-xs font-semibold text-slate-600">{integration ? 'Request payload' : 'Previous value'}</dt>
          <dd className="mt-1 whitespace-pre-wrap text-sm text-heading [overflow-wrap:anywhere]">{previous}</dd>
        </div>
        <div className="border-l-2 border-l-primary bg-white px-4 py-3">
          <dt className="text-xs font-semibold text-slate-600">{integration ? 'Response payload' : 'New value'}</dt>
          <dd className="mt-1 whitespace-pre-wrap text-sm font-medium text-heading [overflow-wrap:anywhere]">{current}</dd>
        </div>
      </dl>
    </section>
  );
}
