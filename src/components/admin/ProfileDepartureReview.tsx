import {useId, useLayoutEffect, useRef} from 'react';
import {WorkspaceDepartureReview} from '../ui/WorkspaceDepartureReview';

type Props = {
  active: boolean;
  saving: boolean;
  unverified: boolean;
  changes: string[];
  reload: boolean;
  isCurrent: () => boolean;
  resolveReload: (discard: boolean) => void;
  onLeave: () => void;
};

export function ProfileDepartureReview({active, saving, unverified, changes, reload, isCurrent, resolveReload, onLeave}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const showReload = active && reload;
  useLayoutEffect(() => {
    if (!showReload) return;
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, [showReload]);

  const keep = () => {
    if (isCurrent()) dialog.current?.close();
    resolveReload(false);
  };
  const explanation = <>
    {saving || unverified ? <p className="rounded-lg bg-amber-50 p-3 text-amber-950">
      {saving ? 'A profile save is in progress.' : 'The submitted profile still needs verification.'}
      {' '}Leaving won’t cancel a submitted change. Check the effective version and audit history before saving again.
    </p> : <p>{reload ? 'Reloading today’s profile' : 'Leaving the profile editor'} will discard the changes listed below.</p>}
    {changes.length > 0 && <ul aria-label="Changed fields" className="flex flex-wrap gap-2">
      {changes.map(label => <li key={label} className="rounded-md border border-border-light bg-slate-50 px-2 py-1 text-sm">{label}</li>)}
    </ul>}
  </>;

  return <>
    <WorkspaceDepartureReview enabled={active} title="Leave organization profile?" isCurrent={isCurrent}
      reviewOpen={showReload} onDiscard={onLeave} stayLabel={saving || unverified ? 'Stay on profile' : 'Keep editing'}
      leaveLabel={saving || unverified ? 'Leave profile' : 'Discard edits and leave'}>
      {explanation}
    </WorkspaceDepartureReview>
    {showReload && <dialog ref={dialog} aria-labelledby={id+'-title'} aria-describedby={id+'-effect'}
      className="m-auto max-h-[90dvh] w-[min(28rem,92vw)] overflow-auto rounded-2xl bg-white text-body shadow-xl backdrop:bg-slate-950/50"
      onCancel={event => {event.preventDefault(); keep();}}>
      <div className="space-y-3 p-5">
        <h2 id={id+'-title'} className="text-lg font-semibold text-heading">Discard profile changes?</h2>
        <div id={id+'-effect'} className="space-y-3 text-sm leading-relaxed">{explanation}</div>
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-t border-border-light bg-bg-secondary p-4">
        <button type="button" className="btn-secondary min-h-11" onClick={keep}>
          {unverified ? 'Keep submission' : 'Keep editing'}
        </button>
        <button type="button" className="min-h-11 rounded-lg bg-red-700 px-4 text-sm font-semibold text-white hover:bg-red-800"
          onClick={() => resolveReload(true)}>Discard and reload</button>
      </div>
    </dialog>}
  </>;
}
