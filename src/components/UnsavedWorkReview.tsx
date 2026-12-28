import { useId, useLayoutEffect, useRef } from 'react';
import { AlertTriangle } from 'lucide-react';

type UnsavedWorkReviewProps = {
  weekLabel: string;
  destination: string | null;
  needsReload: boolean;
  conflict?: 'week' | 'mode';
  onStay: () => void;
  onDiscard: () => void;
};

export function UnsavedWorkReview({ weekLabel, destination, needsReload, conflict, onStay, onDiscard }: UnsavedWorkReviewProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={event => { event.preventDefault(); onStay(); }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-border-light bg-white p-0 text-body shadow-2xl backdrop:bg-slate-950/50"
    >
      <div className="flex items-start gap-3 p-5">
        <div className="shrink-0 rounded-xl bg-amber-50 p-2 text-amber-800">
          <AlertTriangle size={20} aria-hidden="true" />
        </div>
        <div>
          <h2 id={titleId} className="text-base font-semibold text-heading">Discard unsaved work?</h2>
          <div id={descriptionId} className="mt-2 space-y-2 text-sm leading-relaxed">
            <p className="font-medium tabular-nums text-heading">{weekLabel}</p>
            <p>
              {destination ? `Switching to the week ending ${destination}` : 'Reloading this week'} will
              discard local changes for all seven days, including days hidden from view.
            </p>
            {conflict === 'mode' ? <p>Time entry settings changed. Your changes were not saved.</p> :
              conflict === 'week' ? <p>Your changes were not saved. The newer saved week will stay intact.</p> :
              needsReload && <p>We couldn’t confirm your last save. Reload to check the saved version.</p>}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-t border-border-light bg-slate-50 p-4">
        <button type="button" className="btn-secondary min-h-11 px-4" onClick={onStay}>
          {needsReload ? 'Stay on this week' : 'Keep editing'}
        </button>
        <button type="button" className="min-h-11 rounded-xl bg-red-700 px-4 text-sm font-semibold text-white hover:bg-red-800 focus-visible:ring-2 focus-visible:ring-red-700 focus-visible:ring-offset-2" onClick={onDiscard}>
          {destination ? 'Discard and switch week' : 'Discard and reload'}
        </button>
      </div>
    </dialog>
  );
}
