import {useCallback, useId, useLayoutEffect, useRef, type ReactNode} from 'react';
import {useBlocker, useLocation, type BlockerFunction} from 'react-router-dom';

type Props = {
  enabled: boolean;
  title: string;
  children: ReactNode;
  isCurrent: () => boolean;
  onDiscard: () => void;
  stayLabel?: string;
  leaveLabel?: string;
  reviewOpen?: boolean;
  recordParam?: string;
  canDiscard?: boolean;
};

export function WorkspaceDepartureReview({enabled, title, children, isCurrent, onDiscard, stayLabel = 'Keep editing', leaveLabel = 'Discard edits and leave', reviewOpen, recordParam, canDiscard = true}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const {pathname, search} = useLocation();
  const record = recordParam ? new URLSearchParams(search).get(recordParam) : null;
  // Register before editing starts. React Router registers blockers in a
  // passive effect, so mounting one on the first edit can miss immediate Back.
  const guard = useRef({enabled, isCurrent});
  useLayoutEffect(() => {
    guard.current = {enabled, isCurrent};
  }, [enabled, isCurrent]);
  // The router can commit a new URL before React unmounts the old form.
  // Only the guarded location can request a departure review.
  const shouldBlock = useCallback<BlockerFunction>(({currentLocation, nextLocation}) =>
    currentLocation.pathname === pathname &&
    (!recordParam || new URLSearchParams(currentLocation.search).get(recordParam) === record) &&
    (pathname !== nextLocation.pathname || (recordParam !== undefined && new URLSearchParams(nextLocation.search).get(recordParam) !== record)) &&
    !['/login', '/auth/entra/complete', '/no-access'].includes(nextLocation.pathname) &&
    guard.current.enabled && guard.current.isCurrent(), [pathname, recordParam, record]);
  const blocker = useBlocker(shouldBlock);
  const active = useRef<typeof blocker | null>(null);

  useLayoutEffect(() => {
    if (blocker.state !== 'blocked') return;
    // Back during a local discard review must not stack a second modal or
    // turn a confirmation for one action into permission for a different one.
    if (!enabled || reviewOpen) return blocker.reset();
    const element = dialog.current!;
    active.current = blocker;
    element.showModal();
    return () => {
      active.current = null;
      element.close();
    };
  }, [blocker, enabled, reviewOpen]);

  if (blocker.state !== 'blocked' || !enabled || reviewOpen) return null;
  const resolve = (leave: boolean) => {
    if (active.current !== blocker) return;
    active.current = null;
    // Close while attached so cancellation returns focus to the invoking link.
    dialog.current?.close();
    // Both choices must revalidate ownership, including silent session changes.
    if (!isCurrent() || !leave || !canDiscard) return blocker.reset();
    blocker.proceed();
    onDiscard();
  };
  return <dialog ref={dialog} aria-labelledby={id + '-title'} aria-describedby={id + '-effect'}
    className="m-auto max-h-[90dvh] w-[min(28rem,92vw)] overflow-auto rounded-2xl bg-white text-body shadow-xl backdrop:bg-slate-950/50"
    onCancel={event => {event.preventDefault(); resolve(false);}}>
    <div className="space-y-3 p-5">
      <h2 id={id + '-title'} className="text-lg font-semibold text-heading">{title}</h2>
      <div id={id + '-effect'} className="space-y-2 text-sm leading-relaxed">{children}</div>
    </div>
    <div className="flex flex-wrap justify-end gap-2 border-t border-border-light bg-bg-secondary p-4">
      <button type="button" className="btn-secondary min-h-11" onClick={() => resolve(false)}>{stayLabel}</button>
      <button type="button" disabled={!canDiscard} className="min-h-11 rounded-lg bg-red-700 px-4 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
        onClick={() => resolve(true)}>{leaveLabel}</button>
    </div>
  </dialog>;
}
