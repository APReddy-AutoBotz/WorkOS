import {useLayoutEffect, useRef} from 'react';

type Props = {
  destination?: string;
  reload: boolean;
  uncertain: boolean;
  onKeep: () => void;
  onDiscard: () => void;
};

export function CommercialDraftReview({destination, reload, uncertain, onKeep, onDiscard}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  const keep = () => {
    dialog.current?.close();
    onKeep();
  };
  return <dialog ref={dialog} aria-labelledby="discard-commercial-title" aria-describedby="discard-commercial-effect"
    className="m-auto max-h-[90dvh] w-[min(28rem,92vw)] overflow-auto rounded-2xl bg-white text-body shadow-xl backdrop:bg-slate-950/50"
    onCancel={event => {event.preventDefault(); keep();}}>
    <div className="space-y-3 p-5">
      <h2 id="discard-commercial-title" className="text-lg font-semibold text-heading">Discard commercial draft?</h2>
      <div id="discard-commercial-effect" className="space-y-3 text-sm leading-relaxed">
        <p>{reload ? 'Reloading server records' : destination ? `Opening “${destination}”` : 'Closing the editor'} will discard your changes on this device. You can’t undo this.</p>
        {uncertain && <p className="rounded-lg bg-amber-50 p-3 text-amber-950">Discarding this copy won’t cancel a submitted save. Check the server records before trying again.</p>}
      </div>
    </div>
    <div className="flex flex-wrap justify-end gap-2 border-t border-border-light bg-bg-secondary p-4">
      <button type="button" className="btn-secondary min-h-11" onClick={keep}>{uncertain ? 'Keep draft' : 'Keep editing'}</button>
      <button type="button" className="min-h-11 rounded-lg bg-red-700 px-4 text-sm font-semibold text-white hover:bg-red-800"
        onClick={onDiscard}>{reload ? 'Discard and reload' : destination ? 'Discard and switch' : 'Discard changes'}</button>
    </div>
  </dialog>;
}
