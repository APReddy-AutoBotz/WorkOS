import { useEffect, useState } from 'react';
import { CircleAlert, CircleCheck, RefreshCw } from 'lucide-react';
import { adminService } from '../../services/api';
import { ApiClientError } from '../../services/apiClient';
import type { PermissionContext } from '../../services/permissionContext';
import type { OrganizationSetupReadiness } from '../../types';
import { Badge } from '../ui/Badge';

type Props = { context: PermissionContext; paused: boolean; canConfigure: boolean };
type Result = 'loading' | 'unavailable' | 'denied' | OrganizationSetupReadiness;

export function SetupReadiness({context, paused, canConfigure}: Props) {
  const [result, setResult] = useState<Result>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (paused || !canConfigure) return;
    let active = true;
    setResult('loading');
    adminService.getOrganizationSetupReadiness(context).then(value => {
      if (active && context.isCurrent()) setResult(value);
    }).catch(error => {
      if (active && context.isCurrent()) {
        setResult(error instanceof ApiClientError && error.status === 403 ? 'denied' : 'unavailable');
      }
    });
    return () => { active = false; };
  }, [context, paused, canConfigure, attempt]);

  const denied = !canConfigure || result === 'denied';
  const report = !paused && !denied && typeof result === 'object' ? result : null;
  const checks = report ? Object.entries(report.checks) : [];
  const configured = checks.filter(([, complete]) => complete).length;

  return (
    <section aria-labelledby="setup-readiness-title" className="admin-readiness">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="setup-readiness-title" className="text-lg">Organization setup readiness</h2>
        {report && <Badge variant={report.ready ? 'success' : 'warning'}>
          {report.ready ? 'Ready' : 'Action required'}
        </Badge>}
      </div>
      {report ? <>
        <p className="mt-2 break-words text-sm text-slate-600">Saved configuration for {report.organizationId} / {report.legalEntityId}</p>
        <p className="mt-5 font-semibold text-heading" role="status">{configured} of {checks.length} checks configured</p>
        <progress aria-label="Configured setup checks" value={configured} max={checks.length} />
        <ul className="mt-3 grid gap-x-6 sm:grid-cols-2">
          {checks.map(([key, complete]) => (
            <li key={key} className="flex items-center justify-between gap-2 border-t border-border-light py-3 text-sm">
              <span className="font-medium text-heading first-letter:uppercase">{key.replaceAll('_', ' ')}</span>
              {complete
                ? <span className="flex items-center gap-1 text-emerald-800"><CircleCheck />Configured</span>
                : <span className="flex items-center gap-1 text-amber-900"><CircleAlert />Required</span>}
            </li>
          ))}
        </ul>
      </> : <div className="mt-3 space-y-3 text-sm text-slate-600">
        <p role="status">{paused ? 'Setup checks paused. Reload administration to check the selected scope.'
          : denied ? 'You need settings management access to view setup checks.'
          : result === 'loading' ? 'Checking setup…'
          : 'Setup checks are unavailable. You can continue editing business rules.'}</p>
        {!paused && !denied && result === 'unavailable' &&
          <button type="button" className="btn-secondary inline-flex min-h-11 items-center gap-2 px-4"
            onClick={() => setAttempt(value => value + 1)}>
            <RefreshCw aria-hidden="true" /> Retry setup checks
          </button>}
      </div>}
    </section>
  );
}
