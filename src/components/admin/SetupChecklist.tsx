import {useState} from 'react';
import {CircleAlert, CircleCheck} from 'lucide-react';
import {setupChecks, setupKeys} from '../../services/setupReadiness';
import type {OrganizationSetupReadiness} from '../../types';

export function SetupChecklist({report}: {report: OrganizationSetupReadiness}) {
  const [requiredOnly, setRequiredOnly] = useState(false);
  const required = setupKeys.filter(key => !report.checks[key]);
  const configured = setupKeys.filter(key => report.checks[key]);
  const visible = requiredOnly && !report.ready ? required : [...required, ...configured];
  return <div className="@container mt-3 min-w-0 text-sm [overflow-wrap:anywhere]">
    <p className="text-body">Saved configuration for {report.organizationId} / {report.legalEntityId}</p>
    <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4">
      <p className="font-semibold text-heading" role="status">{configured.length} of {setupKeys.length} checks configured</p>
      {!report.ready && <label className="flex min-h-11 cursor-pointer items-center gap-2 font-medium text-heading">
        <input type="checkbox" className="size-4 accent-heading" checked={requiredOnly}
          onChange={event => setRequiredOnly(event.target.checked)} />
        Show required only
      </label>}
    </div>
    <progress aria-label="Configured setup checks" value={configured.length} max={setupKeys.length} />
    <ul className="mt-3 grid gap-2 @[40rem]:grid-cols-2">
      {visible.map(key => {
        const complete = report.checks[key];
        const [name, action] = setupChecks[key];
        const Icon = complete ? CircleCheck : CircleAlert;
        const lastOddCheck = required.length % 2 === 1 && key === required.at(-1);
        return <li key={key} className={complete
          ? 'rounded-lg bg-bg-secondary px-3 py-2'
          : 'rounded-lg border border-border-light px-3 py-3' + (lastOddCheck ? ' @[40rem]:col-span-2' : '')}>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <span className="font-semibold text-heading">{name}</span>
            <span className={'inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-semibold ' + (complete ? 'text-emerald-800' : 'bg-amber-50 text-amber-900')}>
              <Icon size={16} aria-hidden="true" />{complete ? 'Configured' : 'Required'}
            </span>
          </div>
          {!complete && <p className="mt-1.5 leading-5 text-slate-700">{action}</p>}
        </li>;
      })}
    </ul>
    <p className="mt-3 text-sm text-body">These checks cover saved prerequisites. Deployment and buyer acceptance require separate verification.</p>
  </div>;
}
