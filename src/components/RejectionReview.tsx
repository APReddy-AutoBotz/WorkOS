import {useEffect, useId, useRef, useState} from 'react';
import {approvalService, leaveService} from '../services/api';
import {ApiClientError, getOrganizationScope, getToken} from '../services/apiClient';
import {authService} from '../services/authService';
import {getEffectivePermissions} from '../services/permissions';

type Target = {
  kind: 'approval' | 'leave';
  id: string;
  employee: string;
  source: string;
  dates?: string;
};

const changed = 'Your account or scope changed. Reload the page before making a decision.';
const scopeEvents = ['workos:organization-scope-switch-requested', 'workos:organization-scope-changed'];

function captureOwner() {
  const user = authService.getCurrentUser();
  return JSON.stringify([
    user?.id, user?.employeeId, user?.role, user?.permissionRole,
    [...getEffectivePermissions(user)].sort(), getOrganizationScope(), getToken(),
  ]);
}

export function useRejectionReview(setNotice: (message: string) => void, refresh: () => Promise<void>) {
  const [owner] = useState(captureOwner);
  const [review, setReview] = useState<Target | null>(null);
  const invalidated = useRef(false);
  useEffect(() => {
    const invalidate = () => { invalidated.current = true; };
    scopeEvents.forEach(event => window.addEventListener(event, invalidate));
    return () => scopeEvents.forEach(event => window.removeEventListener(event, invalidate));
  }, []);
  const open = (target: Target) => {
    if (invalidated.current || owner !== captureOwner()) {
      setNotice(changed);
      return;
    }
    setNotice('');
    setReview(target);
  };
  return {
    open,
    dialog: review && <RejectionReview target={review} owner={owner} close={() => setReview(null)} setNotice={setNotice} refresh={refresh}/>,
  };
}

function RejectionReview({target, owner, close, setNotice, refresh}: {
  target: Target;
  owner: string;
  close: () => void;
  setNotice: (message: string) => void;
  refresh: () => Promise<void>;
}) {
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const live = useRef(true);
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const current = () => live.current && owner === captureOwner();
  const dismiss = () => {
    live.current = false;
    dialog.current?.close();
    close();
  };
  const invalidate = () => {
    if (!live.current) return;
    dismiss();
    setNotice(changed);
  };

  useEffect(() => {
    const element = dialog.current!;
    live.current = true;
    const check = () => { if (!current()) invalidate(); };
    scopeEvents.forEach(event => window.addEventListener(event, invalidate));
    window.addEventListener('storage', check);
    window.addEventListener('focus', check);
    element.showModal();
    element.querySelector('textarea')?.focus();
    return () => {
      live.current = false;
      scopeEvents.forEach(event => window.removeEventListener(event, invalidate));
      window.removeEventListener('storage', check);
      window.removeEventListener('focus', check);
      element.close();
    };
  }, []);

  const submit = async () => {
    if (sending.current || !reason.trim() || !dialog.current?.open) return;
    if (!current()) return invalidate();
    const context = {scope: getOrganizationScope(), token: getToken(), isCurrent: current};
    sending.current = true;
    setBusy(true);
    const comment = reason.trim();
    try {
      const receipt = target.kind === 'approval'
        ? await approvalService.decide(target.id, 'Rejected', comment, context)
        : await leaveService.updateRequestStatus(target.id, 'Rejected', comment, undefined, context);
      if (!current()) return invalidate();
      if (receipt.id !== target.id || receipt.status !== 'Rejected' || receipt.comments !== comment) {
        throw new Error('Unconfirmed decision');
      }
    } catch (failure) {
      if (!current()) return invalidate();
      setBusy(false);
      setError(failure instanceof ApiClientError && [400, 403, 404, 409, 422].includes(failure.status)
        ? failure.message
        : 'The rejection could not be confirmed. Reload and check the record before taking another action.');
      return;
    }
    dismiss();
    setNotice(target.kind === 'approval' ? 'Approval rejected.' : 'Leave request rejected.');
    try {
      await refresh();
    } catch {
      if (owner === captureOwner()) setNotice('Rejection saved. Reload to see the updated list.');
    }
  };

  return <dialog ref={dialog} aria-labelledby={title} onCancel={event => {
    event.preventDefault();
    if (!busy) dismiss();
  }} className="m-auto w-[min(30rem,94vw)] max-h-[90dvh] overflow-auto rounded-2xl bg-white p-5 text-sm text-body shadow-xl backdrop:bg-slate-950/50 sm:p-6">
    <form className="space-y-4 [overflow-wrap:anywhere]" onSubmit={event => {event.preventDefault(); void submit();}}>
      <h2 id={title} className="text-lg">{target.kind === 'approval' ? 'Reject approval' : 'Reject leave request'}</h2>
      <div className="space-y-1 rounded-lg bg-slate-50 p-3">
        <p className="font-semibold text-heading">{target.employee}</p>
        <p>{target.source}</p>
        {target.dates && <p>{target.dates}</p>}
        <p className="text-xs">Record {target.id}</p>
      </div>
      <label className="block font-semibold text-heading">Rejection reason
        <textarea required readOnly={busy || Boolean(error)} value={reason} onChange={event => setReason(event.target.value)}
          rows={4} aria-describedby={title + '-hint'}
          className="mt-1 block w-full rounded-lg border border-slate-300 p-3 text-base font-normal focus-visible:outline-2 focus-visible:outline-heading"/>
      </label>
      <p id={title + '-hint'}>Explain what needs to change. The reason will appear in the decision history.</p>
      {reason && !reason.trim() && <p role="alert" className="text-red-800">Enter a rejection reason.</p>}
      {busy && <p role="status">Saving rejection…</p>}
      {error && <p role="alert" className="text-red-800">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn-secondary min-h-11" disabled={busy} onClick={dismiss}>{error ? 'Close' : 'Cancel'}</button>
        {!error && <button type="submit" className="min-h-11 rounded-lg bg-red-800 px-4 py-2 font-semibold text-white disabled:opacity-50"
          disabled={busy || !reason.trim()}>Confirm rejection</button>}
      </div>
    </form>
  </dialog>;
}
