import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {SetupChecklist} from './SetupChecklist';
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

  return (
    <section aria-labelledby="setup-readiness-title" className="admin-readiness">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="setup-readiness-title" className="text-lg">Organization setup readiness</h2>
        {report && <Badge variant={report.ready ? 'success' : 'warning'}>
          {report.ready ? 'Setup complete' : 'Action required'}
        </Badge>}
      </div>
      {report ? <SetupChecklist report={report} /> : <div className="mt-3 space-y-3 text-sm text-slate-600">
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
