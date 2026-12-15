import {WorkspaceDepartureReview} from '../ui/WorkspaceDepartureReview';

type Props = {enabled: boolean; isCurrent: () => boolean; pending: boolean; unverified: boolean; onDiscard: () => void};

export function RuleDepartureReview({enabled, isCurrent, pending, unverified, onDiscard}: Props) {
  return <WorkspaceDepartureReview enabled={enabled} title="Leave business rules?" isCurrent={isCurrent} onDiscard={onDiscard}>
    <p>Leaving Administration will discard unsaved edits to the deployment rules.</p>
    {pending && <p className="rounded-lg bg-amber-50 p-3 text-amber-950">A save is in progress. Leaving won’t cancel it. Check the saved rules before submitting again.</p>}
    {unverified && <p className="rounded-lg bg-amber-50 p-3 text-amber-950">The last save still needs review. Check the current rules before submitting again.</p>}
  </WorkspaceDepartureReview>;
}
