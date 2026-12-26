import { useId, useLayoutEffect, useRef } from 'react';
import { ShieldCheck } from 'lucide-react';
import type { OrganizationScope } from '../../services/apiClient';
import type { PermissionDefinition, PermissionKey } from '../../types';
import { reconciliationViewKeys, reportExportKey } from '../../services/invoiceWorkspacePermissions';

export type PermissionChange = {
  action: string;
  principal: string;
  userId?: string;
  permissionKey: PermissionKey;
  commit: () => Promise<void>;
};

export function ReconciliationAccess({keys}: {keys: readonly PermissionKey[]}) {
  const missing = reconciliationViewKeys.filter(key => !keys.includes(key));
  const hasExport = keys.includes(reportExportKey);
  return (
    <section aria-label="T&M reconciliation permissions" className="rounded-xl border border-border-light bg-bg-secondary p-4 text-sm">
      <h6 className="font-semibold text-primary-strong">T&amp;M reconciliation</h6>
      <dl className="my-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-heading">
        <dt>View permissions</dt>
        <dd className="text-right font-semibold tabular-nums">{reconciliationViewKeys.length - missing.length} of {reconciliationViewKeys.length}</dd>
        <dt>Report export</dt>
        <dd className="text-right font-semibold">{hasExport ? 'Included' : 'Absent'}</dd>
      </dl>
      <p className="text-slate-700">
        {missing.length
          ? hasExport
            ? 'Adding the remaining views could also enable CSV downloads.'
            : 'The view and CSV download requirements are incomplete.'
          : hasExport
            ? 'This role and account together have the permissions for CSV downloads.'
            : 'The view permissions are present. CSV downloads require report export.'}
        {' '}The server still checks scope and records.
      </p>
      {missing.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer py-2 font-semibold text-heading">Missing view permissions</summary>
          {missing.map(key => <code className="block py-1 text-xs text-slate-700" key={key}>Missing · {key}</code>)}
        </details>
      )}
    </section>
  );
}

function impact({permissionKey, userId}: PermissionChange) {
  if (permissionKey === 'audit.organization.view') {
    return 'Only audit records owned by this organization are affected. Legal entity access stays unchanged.';
  }
  if (permissionKey === 'audit.deployment.view') {
    return 'This individual grant covers deployment audit records with no organization or legal entity.';
  }
  if (!userId) return 'This default affects everyone using this role across the deployment. Individual grants stay in place.';
  if (permissionKey === 'permissions.manage') return 'Permission management requires the active Admin role. Role defaults stay in place.';
  return 'This individual grant applies across the deployment. Role defaults and record access rules stay in place.';
}

type Props = {
  change: PermissionChange;
  permission?: PermissionDefinition;
  actor: string;
  scope: OrganizationScope | null;
  dismiss: () => void;
  confirm: () => void;
};

export function PermissionReview({change, permission, actor, scope, dismiss, confirm}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const title = useId();
  const description = useId();
  useLayoutEffect(() => {
    dialog.current?.showModal();
    heading.current?.focus();
  }, []);
  return (
    <dialog ref={dialog} aria-labelledby={title} aria-describedby={description} onClose={dismiss}
      className="m-auto max-h-[92dvh] w-[calc(100%-2rem)] max-w-lg overflow-auto rounded-2xl bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/55 [overflow-wrap:anywhere]">
      <div className="space-y-4 p-5 sm:p-6">
        <header className="flex items-center gap-3">
          <span className="rounded-xl bg-primary/10 p-2.5 text-primary"><ShieldCheck aria-hidden size={22} /></span>
          <div>
            <p className="text-xs font-semibold text-slate-600">Review permission change</p>
            <h3 ref={heading} id={title} tabIndex={-1} className="text-lg font-bold outline-none">{change.action}</h3>
          </div>
        </header>
        <dl className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-slate-50 px-4 text-sm">
          <div className="py-3">
            <dt className="text-xs text-slate-600">{change.userId ? 'Account' : 'Role'}</dt>
            <dd className="font-semibold">{change.principal}</dd>
            {change.userId && <dd className="font-mono text-xs text-slate-600">{change.userId}</dd>}
          </div>
          <div className="py-3">
            <dt className="text-xs text-slate-600">Permission</dt>
            <dd className="font-semibold">{permission?.label ?? 'Existing grant'}</dd>
            {permission?.module === 'Commercial' &&
              <dd className="my-1 text-sm text-slate-700">{permission.description}</dd>}
            <dd className="font-mono text-xs text-slate-600">{change.permissionKey}</dd>
          </div>
        </dl>
        <div id={description} className="space-y-2 text-sm leading-relaxed">
          <p>{impact(change)}</p>
          {change.permissionKey === 'commercial.contracts.view' && (
            <p>To open commercial drafts, the active role must be directly assigned to the account.
              Organization and legal entity restrictions still apply.</p>
          )}
          {(change.permissionKey === reportExportKey || reconciliationViewKeys.some(key => key === change.permissionKey)) && (
            <p className="rounded-lg bg-primary-soft p-3 text-primary-strong">
              Check report downloads before confirming. Report export combines with T&amp;M reconciliation views
              to allow scoped CSV downloads. Review role defaults and individual grants together.
            </p>
          )}
        </div>
        <div className="space-y-1 text-xs text-slate-600">
          <p>Acting as <strong>{actor}</strong></p>
          {scope && <>
            <p>Organization · {scope.organizationId}</p>
            <p>Legal entity · {scope.legalEntityId}</p>
          </>}
        </div>
      </div>
      <footer className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t border-slate-200 bg-white p-4">
        <button type="button" className="btn-secondary min-h-11 flex-auto px-3 text-sm sm:flex-none"
          onClick={() => dialog.current?.close()}>Keep unchanged</button>
        <button type="button" className="btn-primary min-h-11 flex-auto px-3 text-sm sm:flex-none"
          onClick={() => {
            if (!dialog.current?.open) return;
            dialog.current.close();
            confirm();
          }}>Confirm change</button>
      </footer>
    </dialog>
  );
}
