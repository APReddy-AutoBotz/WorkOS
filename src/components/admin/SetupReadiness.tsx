import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import {captureOrganizationProfileContext} from '../../services/organizationProfileScope';
import {workCaptureModesSettingsService, type CaptureMode} from '../../services/workCaptureModes';
import {SetupChecklist} from './SetupChecklist';
import { adminService } from '../../services/api';
import { ApiClientError } from '../../services/apiClient';
import type { PermissionContext } from '../../services/permissionContext';
import type { OrganizationSetupReadiness } from '../../types';
import { Badge } from '../ui/Badge';

type Props = { context: PermissionContext; paused: boolean; canConfigure: boolean };
type Result = 'loading' | 'unavailable' | 'denied' | OrganizationSetupReadiness;

function WorklogSetup({context}: Pick<Props, 'context'>) {
  const [modes, setModes] = useState<'loading' | 'unavailable' | 'denied' | CaptureMode[]>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const current = () => active && context.isCurrent();
    const owner = captureOrganizationProfileContext(current);
    if (!owner || !current()) {
      setModes('denied');
      return;
    }
    setModes('loading');
    void workCaptureModesSettingsService.get(owner).then(settings => {
      if (current()) setModes(settings.versions[0]?.enabledModes ?? []);
    }).catch(error => {
      if (current()) setModes(error instanceof ApiClientError && error.status === 403 ? 'denied' : 'unavailable');
    });
    return () => { active = false; };
  }, [context, attempt]);

  const configured = Array.isArray(modes) && modes.length > 0;
  return <section aria-label="Worklog entry" className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl border border-border-light p-3 text-sm">
    <div className="min-w-0 flex-1 basis-64">
      <h3 className="font-semibold text-heading">Worklog entry</h3>
      <p role="status" className="mt-1 text-body">
        {modes === 'loading' ? 'Checking entry modes…'
          : modes === 'denied' ? 'Entry modes could not be verified for this scope.'
          : modes === 'unavailable' ? 'Entry modes are unavailable. Try again.'
          : !configured ? 'Employees cannot enter hours in the worklog until you enable daily or weekly entry.'
          : modes.length === 2 ? 'Daily and weekly entry enabled.'
          : modes[0] === 'daily' ? 'Daily entry enabled.' : 'Weekly entry enabled.'}
      </p>
    </div>
    {Array.isArray(modes) && <Link to="/admin/work-capture-modes"
      className="inline-flex min-h-11 items-center font-semibold text-primary-strong underline underline-offset-4">
      {configured ? 'Review entry modes' : 'Set up worklog entry'}
    </Link>}
    {modes === 'unavailable' && <button type="button" className="btn-secondary min-h-11 px-3"
      onClick={() => setAttempt(value => value + 1)}>Retry entry modes</button>}
  </section>;
}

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
          {report.ready ? 'Checklist complete' : 'Action required'}
        </Badge>}
      </div>
      {report ? <>
        <WorklogSetup context={context} />
        <SetupChecklist report={report} />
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
