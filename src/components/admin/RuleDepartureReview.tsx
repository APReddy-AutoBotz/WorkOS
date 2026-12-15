import {useCallback, useLayoutEffect, useRef} from 'react';
import {useBlocker, useLocation, type BlockerFunction} from 'react-router-dom';
import type {PermissionContext} from '../../services/permissionContext';

type Props = {context: PermissionContext; pending: boolean; unverified: boolean; onDiscard: () => void};

export function RuleDepartureReview({context, pending, unverified, onDiscard}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const {pathname} = useLocation();
  // The router can commit a new URL before React unmounts the old form.
  // Only the guarded location can request a departure review.
  const shouldBlock = useCallback<BlockerFunction>(({currentLocation, nextLocation}) =>
    currentLocation.pathname === pathname && pathname !== nextLocation.pathname &&
    !['/login', '/auth/entra/complete', '/no-access'].includes(nextLocation.pathname) &&
    context.isCurrent(), [context, pathname]);
  const blocker = useBlocker(shouldBlock);

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element || blocker.state !== 'blocked') return;
    element.showModal();
    return () => element.close();
  }, [blocker.state]);

  if (blocker.state !== 'blocked') return null;
  const stay = () => {
    // Close while the element is attached so the browser restores focus.
    dialog.current?.close();
    blocker.reset();
  };
  return <dialog ref={dialog} aria-labelledby="leave-rules-title" aria-describedby="leave-rules-effect"
    className="m-auto max-h-[90dvh] w-[min(28rem,92vw)] overflow-auto rounded-2xl bg-white text-body shadow-xl backdrop:bg-slate-950/50"
    onCancel={event => {event.preventDefault(); stay();}}>
    <div className="space-y-3 p-5">
      <h2 id="leave-rules-title" className="text-lg font-semibold text-heading">Leave business rules?</h2>
      <div id="leave-rules-effect" className="space-y-2 text-sm leading-relaxed">
        <p>Leaving Administration will discard unsaved edits to the deployment rules.</p>
        {pending && <p className="rounded-lg bg-amber-50 p-3 text-amber-950">A save is in progress. Leaving won’t cancel it. Check the saved rules before submitting again.</p>}
        {unverified && <p className="rounded-lg bg-amber-50 p-3 text-amber-950">The last save still needs review. Check the current rules before submitting again.</p>}
      </div>
    </div>
    <div className="flex flex-wrap justify-end gap-2 border-t border-border-light bg-bg-secondary p-4">
      <button type="button" className="btn-secondary min-h-11" onClick={stay}>Keep editing</button>
      <button type="button" className="min-h-11 rounded-lg bg-red-700 px-4 text-sm font-semibold text-white hover:bg-red-800"
        onClick={() => {
          if (!context.isCurrent()) return stay();
          blocker.proceed();
          onDiscard();
        }}>Discard edits and leave</button>
    </div>
  </dialog>;
}
