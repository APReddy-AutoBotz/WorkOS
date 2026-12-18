import { Check, Loader2 } from 'lucide-react';
import { termTitle } from '../../config/terminology';
import type { UserRole } from '../../types';

const roleDefaults: Record<UserRole, string> = {
  Admin: 'Administrator', HR: 'People operations', CountryDirector: 'Regional owner',
  TeamLead: 'Team lead', ProjectManager: 'Project manager', Employee: 'Employee',
};

export function accountRoleLabels(roles: UserRole[]) {
  const labels = {
    ...roleDefaults,
    Employee: termTitle('employee'),
    CountryDirector: termTitle('regionalOwner'),
    TeamLead: termTitle('teamLead'),
    ProjectManager: termTitle('project') + ' ' + termTitle('manager'),
  };
  // A buyer may give two terms the same display label. Preserve a distinct
  // choice for every assigned role without changing the submitted key.
  const names = roles.map(role => String(labels[role] ?? role).trim().toLowerCase());
  return new Set(names).size === roles.length ? labels : roleDefaults;
}

type RoleProps = {
  roles: UserRole[];
  labels: Record<UserRole, string>;
  active: UserRole | null;
  pending: UserRole | null;
  changingScope: boolean;
  onSelect: (role: UserRole) => void;
};

export function AccountRoles({roles, labels, active, pending, changingScope, onSelect}: RoleProps) {
  return (
    <div role="group" aria-label="Active role" className="border-b border-border-light p-2">
      <div className="flex items-center justify-between gap-3 px-2 py-1.5">
        <span className="text-xs font-semibold text-body">Active role</span>
        {pending && <span role="status" className="text-xs font-medium text-primary-strong">Switching…</span>}
      </div>
      {roles.map(role => {
        const current = role === active;
        const blocked = !active || !!pending || changingScope || current;
        return (
          <button key={role} type="button" value={role} aria-pressed={current} aria-disabled={blocked}
            onClick={() => { if (!blocked) onSelect(role); }}
            className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-heading ${current
              ? 'bg-primary-soft font-semibold text-primary-strong'
              : 'font-medium text-heading hover:bg-bg-secondary'}`}>
            <span className="min-w-0 [overflow-wrap:anywhere]">{labels[role]}</span>
            {pending === role
              ? <Loader2 size={16} className="shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              : current && <Check size={16} className="shrink-0" aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
}
