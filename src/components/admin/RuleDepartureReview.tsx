import {WorkspaceDepartureReview} from '../ui/WorkspaceDepartureReview';
import type {PeriodDeparture} from './FinancialPeriodControl';

type Props = {rules: boolean; period: PeriodDeparture; isCurrent: () => boolean; pending: boolean; unverified: boolean; onDiscard: () => void};

export function RuleDepartureReview({rules, period, isCurrent, pending, unverified, onDiscard}: Props) {
  const title = !period ? 'Leave business rules?' : rules ? 'Leave Administration?' : 'Leave financial period controls?';
  return <WorkspaceDepartureReview enabled={rules || !!period} title={title} isCurrent={isCurrent}
    reviewOpen={period === 'review'} onDiscard={onDiscard}
    leaveLabel={!rules && (period === 'pending' || period === 'verification') ? 'Leave Administration' : undefined}>
    {period === 'reason' && <p>Leaving will discard the unsaved financial transition reason.</p>}
    {period === 'pending' && <p>A financial period change is in progress. Leaving won’t cancel it. Check the period and audit history before acting again.</p>}
    {period === 'verification' && <p>The financial period change still needs verification. Leaving clears the comparison. Check the period and audit history before acting again.</p>}
    {rules && <p>Leaving Administration will discard unsaved edits to the deployment rules.</p>}
    {rules && pending && <p className="rounded-lg bg-amber-50 p-3 text-amber-950">A save is in progress. Leaving won’t cancel it. Check the saved rules before submitting again.</p>}
    {rules && unverified && <p className="rounded-lg bg-amber-50 p-3 text-amber-950">The last save still needs review. Check the current rules before submitting again.</p>}
  </WorkspaceDepartureReview>;
}
