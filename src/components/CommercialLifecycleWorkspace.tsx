import {ClosureCheckSummary} from './ClosureCheckSummary';
import {cloneElement, isValidElement, useEffect, useLayoutEffect, useId, useRef, useState, type FormEvent, type ReactNode} from 'react';
import {termPluralTitle, termTitle} from '../config/terminology';
import {ApiClientError} from '../services/apiClient';
import {CommercialAmendmentWorkspace} from './CommercialAmendmentWorkspace';
import {
  captureCommercialLifecycleContext, closureBillingLabels, closureChargeLabels, commercialLifecycleService, isCommercialLifecycleContextCurrent,
  type CommercialLifecycleContext, type LifecycleWorkspace, type LifecycleEntityType, type LifecycleTransitionState,
  type LifecycleEvent, type LifecycleHistory, type LifecycleReadiness, type LifecycleContract,
  type LifecycleEngagement, type GovernedProject, type CreateGovernedProjectInput, type RegistrationTotals, type UnconfirmedBillingBalances,
  type MilestoneSettlement,
  commercialReviewLabels, type BillingLedger, type BillingEligibilityReviews, type BillingByContractVersion, type CommercialSourceReviews,
  type ApprovedPeriodRegistrationExceptions, type LifecycleClosurePreflight,
} from '../services/commercialLifecycle';

type RecordRow = LifecycleContract | LifecycleEngagement | GovernedProject;

function BillingEligibilityReviewSummary({reviews, project}: {reviews:BillingEligibilityReviews; project:boolean}) {
  return <section aria-label="Billing eligibility reviews" className="space-y-2">
    <h4 className="font-semibold">Billing eligibility reviews</h4>
    <dl className="grid gap-2 sm:grid-cols-2">{([
      [project ? 'Milestone acceptance reviews in the engagement' : 'Milestone acceptance reviews', reviews.milestone],
      [project ? 'Visible T&M billing reviews for the project' : 'Visible T&M billing reviews', reviews.tm],
    ] as const).map(([label,counts]) => <div key={label} className="rounded-lg bg-slate-50 p-3">
      <dt className="font-semibold">{label}</dt>
      <dd>{counts ? `${counts.pending} pending · ${counts.needsRevalidation} need revalidation` : 'Source access required'}</dd>
    </div>)}</dl>
  </section>;
}

function CommercialSourceReviewSummary({reviews}: {reviews:CommercialSourceReviews}) {
  const heading='Visible commercial reviews';
  const entries=Object.entries(commercialReviewLabels).flatMap(([kind,label])=>{
    const counts=reviews[kind as keyof CommercialSourceReviews];
    return counts?[{kind,label,counts}]:[];
  });
  return <section aria-label={heading} className="space-y-2 overflow-x-auto">
    <h4 className="font-semibold">{heading}</h4>
    {entries.length===0 ? <p>No visible reviews are pending or awaiting application.</p>
      : <table className="w-full text-left" aria-label={heading}>
        <thead><tr><th scope="col">Review</th><th scope="col">Pending decision</th><th scope="col">Approved, awaiting application</th></tr></thead>
        <tbody>{entries.map(({kind,label,counts})=><tr key={kind}>
          <th scope="row">{label}</th><td>{counts.pending}</td><td>{counts.awaitingApplication}</td>
        </tr>)}</tbody>
      </table>}
  </section>;
}

type Entity = {type: LifecycleEntityType; id: string; label: string};
type TransitionDraft = Entity & {kind: 'transition'; lease: number; expectedSequence: number; state: LifecycleTransitionState;
  contractVersionId: string | null; reason: string; approvalReference: string};
type ClosureDraft = Entity & {kind: 'closure'; checkedOn: string; lease: number; expectedSequence: number; requestId: string; reason: string};
type ProjectDraft = CreateGovernedProjectInput & {kind: 'project'; lease: number; source: 'new' | 'legacy'; promotionConfirmed: boolean};
type Draft = TransitionDraft | ClosureDraft | ProjectDraft;
type Inspection = Entity & {sequence: number; kind: 'history' | 'readiness' | 'preflight'; status: 'loading' | 'ready' | 'error';
  history?: LifecycleHistory; readiness?: LifecycleReadiness; preflight?: LifecycleClosurePreflight; accessRequired?: boolean};
type WorkspaceState = {
  draftRevision: number;
  generation: number; context: CommercialLifecycleContext | null; status: 'loading' | 'ready' | 'error' | 'blocked';
  workspace?: LifecycleWorkspace; draft?: Draft; inspection?: Inspection; saving?: boolean; requiresReload?: boolean;
  message?: string; saveError?: string;
};
const buttonClass = 'min-h-11 min-w-0 max-w-full [overflow-wrap:anywhere] rounded-lg bg-white text-heading hover:bg-bg-secondary border border-slate-300 px-4 py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50';
const inputClass = 'mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2.5 text-sm text-heading focus-visible:outline focus-visible:outline-2 disabled:bg-slate-100';
const panelClass = 'min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6';
const Field = ({label, children}: {label: string; children: ReactNode}) => {
  const id = useId();
  return <div className="min-w-0 text-sm font-semibold"><label htmlFor={id}>{label}</label>
    {isValidElement<{id?: string}>(children) ? cloneElement(children, {id}) : children}</div>;
};
const recordLabel = (row: RecordRow) => 'number' in row ? row.number : row.code;
const billingOwner = 'Finance / billing';
const tmRegistrationAction = 'Open T&M billing eligibility and review the retained valuations for registration.';
function BillingFollowUp({action, owner = billingOwner, severity = 'Warning'}: {
  action: string; owner?: string; severity?: 'Warning' | 'Exception';
}) {
  return <p className="mt-1 text-sm"><strong>{severity} · {owner}</strong><span className="block">{action}</span></p>;
}

function PendingRegistration({heading, noun, empty, totals, action, unavailable}: {
  heading: string; noun: 'review' | 'receipt' | 'statement' | 'credit' | 'valuation'; empty: string;
  totals: RegistrationTotals | null; action: string; unavailable?: string;
}) {
  if (totals === null && !unavailable) return null;
  return <section aria-label={heading}>
    <h4 className="font-semibold">{heading}</h4>
    {totals === null ? <p>{unavailable}</p> : totals.length === 0 ? <p>{empty}</p> : <dl>{totals.map(row => <div key={row.currency}>
      <dt>{row.currency}</dt><dd>{row.count} {row.count === 1 ? noun : `${noun}s`} · {row.currency} {row.amount}</dd>
    </div>)}</dl>}
    {totals?.some(row => row.count > 0) && <BillingFollowUp action={action} />}
  </section>;
}
function ApprovedPeriodExceptions({exceptions,contractContext}: {
  exceptions: ApprovedPeriodRegistrationExceptions; contractContext: string;
}) {
  const heading='Approved periods needing registration reconciliation'+contractContext;
  const reasons={overlappingRegistration:'Overlaps a different registration',noMatchingSource:'Registration source unavailable'};
  const sources=[['Retainer',exceptions.retainer],['Managed-service fixed period',exceptions.managedService]] as const;
  return <section className="overflow-x-auto" aria-label={heading}>
    <h4 className="font-semibold">{heading}</h4>
    <table className="w-full text-left" aria-label={heading}>
      <thead><tr>{['Source','Exception','Currency','Periods','Recorded amount'].map(label=>
        <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{sources.flatMap(([label,entries])=>(entries??[]).map(row=>
        <tr key={`${label}:${row.currency}:${row.reason}`}><th scope="row">{label}</th>
          <td>{reasons[row.reason]}</td><td>{row.currency}</td><td>{row.count}</td><td>{row.amount}</td>
        </tr>))}</tbody>
    </table>
    <BillingFollowUp severity="Exception"
      action="Compare each approved period with the retained register entry and reconcile the source or overlapping dates." />
  </section>;
}
function OutstandingCommercialRegistration({readiness}: {readiness: LifecycleReadiness}) {
  const {entityType, checkedOn, evidence}=readiness;
  const contractView=entityType==='Contract';
  const {parentRegistrationModel, outstandingInstallments: installments}=evidence;
  const contractContext=contractView?'':' on the parent contract';
  const unavailable=contractView?undefined:'Registration evidence unavailable for this scope or access level.';
  const scheduleHeading='Fixed-fee installments awaiting registration'+contractContext;
  const showManagedService=contractView||parentRegistrationModel==='managed_service';
  return <>
    {(contractView||parentRegistrationModel==='fixed_fee') && <section aria-label={scheduleHeading}>
      <h4 className="font-semibold">{scheduleHeading}</h4>
      {installments ? <dl>
        <dt>Due through {checkedOn} UTC</dt>
        <dd>{installments.dueCount} {installments.dueCount===1?'installment':'installments'} · {installments.currency} {installments.dueAmount}</dd>
        <dt>Due later</dt>
        <dd>{installments.futureCount} {installments.futureCount===1?'installment':'installments'} · {installments.currency} {installments.futureAmount}</dd>
      </dl> : <p>Verified schedule unavailable for this contract or access level.</p>}
      {installments && installments.dueCount > 0 && <>
        <p className="break-all">Contract version {installments.contractVersionId}</p>
        <BillingFollowUp action="Open the fixed-fee billing schedule for this version and review the due installments for registration." />
      </>}
    </section>}
    {showManagedService && <PendingRegistration heading={'Approved fixed-period reviews awaiting billing registration'+contractContext}
      noun="review" empty="No approved reviews awaiting registration." totals={evidence.unregisteredApprovedServicePeriods}
      action="Open Fixed-period billing and verify the approved period and billing engagement before registration."
      unavailable={unavailable} />}
    {(contractView||parentRegistrationModel==='retainer') && <PendingRegistration heading={'Approved retainer statements awaiting billing registration'+contractContext}
      noun="statement" empty="No approved retainer statements awaiting registration."
      totals={evidence.unregisteredApprovedRetainerPeriods}
      action="Open the retainer billing register and verify the approved statement and responsible billing engagement."
      unavailable={evidence.overlappingApprovedRetainerPeriods?undefined:unavailable} />}
    {evidence.overlappingApprovedRetainerPeriods && <div>
      <p>Approved retainer statements cover overlapping service dates. Review them before using a total.</p>
      <BillingFollowUp severity="Exception"
        action="Compare the approved statements in the retainer billing register and reconcile their service dates." />
    </div>}
    {evidence.approvedPeriodRegistrationExceptions &&
      <ApprovedPeriodExceptions exceptions={evidence.approvedPeriodRegistrationExceptions} contractContext={contractContext} />}
    {(showManagedService||entityType==='Engagement') && <PendingRegistration
      heading={'Accepted managed-service receipts awaiting billing registration'+(entityType==='Project'?' in the parent engagement':'')}
      noun="receipt" empty="No accepted receipts with current charge evidence awaiting registration."
      totals={evidence.unregisteredServiceUnitCharges} unavailable={showManagedService?unavailable:undefined}
      action="Open managed-service billing and verify the accepted receipt and its retained charge evidence before registration." />}
  </>;
}
function PendingBillingConfirmation({balances, project}: {balances: UnconfirmedBillingBalances; project: boolean}) {
  const heading = 'Registered charges and credits awaiting billing confirmation';
  const entries = Object.entries(balances);
  return <section className="overflow-x-auto" aria-label={heading}>
    <h4 className="font-semibold">{heading}</h4>
    {project && <p>Time and materials follows this project. Other sources cover its engagement.</p>}
    {entries.length === 0 ? <p>No billing sources apply.</p> : <table className="w-full text-left" aria-label={heading}>
      <thead><tr>{['Billing source','Currency','Items','Charges','Credits','Net'].map(label =>
        <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{entries.flatMap(([source, rows]) => {
        const label = closureBillingLabels[source as keyof typeof closureBillingLabels];
        if (!rows?.length) return <tr key={source}><th scope="row">{label}</th>
          <td colSpan={5}>{rows === null ? 'Billing review access required' : 'No visible items awaiting confirmation'}</td></tr>;
        return rows.map(row => <tr key={`${source}:${row.currency}`}><th scope="row">{label}</th>
          <td>{row.currency}</td><td>{row.count}</td><td>{row.gross}</td><td>{row.credits}</td><td>{row.net}</td></tr>);
      })}</tbody>
    </table>}
  </section>;
}
function BillingRegisterReconciliation({ledger}: {ledger: BillingLedger}) {
  const heading = 'Confirmed billing and register exceptions';
  const entries = Object.entries(ledger);
  if (!entries.some(([,rows])=>rows!==null)) return null;
  const details = entries.flatMap(([source,rows])=>(rows ?? []).flatMap(row=>{
    if (row.state==='awaitingConfirmation' && !row.confirmationExceptions) return [];
    const label = closureBillingLabels[source as keyof typeof closureBillingLabels];
    const receiptException = row.state==='awaitingConfirmation';
    const status = row.state==='confirmed' ? 'Confirmed'
      : receiptException ? 'Confirmation mismatch' : 'Missing register item';
    return <tr key={source+':'+row.currency+':'+row.state}>
      <th scope="row">{label}</th><td>{row.currency}</td><td>{status}
        {row.state==='missingRegistration' && <BillingFollowUp severity="Exception"
          action="Compare the retained eligibility event with the source register and reconcile the missing item." />}
      </td>
      <td>{receiptException ? row.confirmationExceptions : row.count}</td>
      {receiptException ? <td colSpan={3}>Review the retained invoice</td> : <>
        <td>{row.gross}</td><td>{row.credits}</td><td>{row.net}</td>
      </>}
    </tr>;
  }));
  return <section className="overflow-x-auto" aria-label={heading}>
    <h4 className="font-semibold">{heading}</h4>
    {details.length===0 ? <p>No visible confirmed items or register exceptions.</p>
      : <table className="w-full text-left" aria-label={heading}>
        <thead><tr>{['Billing source','Currency','Evidence','Items','Charges','Credits','Net'].map(label=>
          <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{details}</tbody>
      </table>}
  </section>;
}
function BillingContractVersions({ledger}: {ledger:BillingByContractVersion}) {
  const heading = 'Billing by retained contract version';
  const balances = Object.entries(ledger).flatMap(([source,rows])=>(rows ?? []).map(row=>({source,row})));
  if (!balances.length) return null;
  const status = {confirmed:'Confirmed',awaitingConfirmation:'Awaiting confirmation',missingRegistration:'Missing register item'};
  return <details className="overflow-x-auto">
    <summary className="cursor-pointer font-semibold">{heading}</summary>
    <table className="mt-2 w-full text-left" aria-label={heading}>
      <thead><tr>{['Billing source','Contract version','Currency','Evidence','Items','Charges','Credits','Net'].map(label=>
        <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{balances.map(({source,row})=><tr key={`${source}:${row.currency}:${row.state}:${row.contractVersionId}`}>
        <th scope="row">{closureBillingLabels[source as keyof typeof closureBillingLabels]}</th>
        <td>{row.contractVersion===null ? 'Version unavailable' : `Version ${row.contractVersion}`}</td>
        <td>{row.currency}</td><td>{status[row.state]}</td><td>{row.count}</td>
        <td>{row.gross}</td><td>{row.credits}</td><td>{row.net}</td>
      </tr>)}</tbody>
    </table>
  </details>;
}
function MilestoneBillingSettlement({settlement, scope}: {settlement: MilestoneSettlement; scope: LifecycleEntityType}) {
  const heading = 'Milestone billing settlement';
  return <section className="overflow-x-auto" aria-label={heading}>
    <h4 className="font-semibold">{heading}</h4>
    {scope === 'Project' && <p>Shows milestones in the parent engagement.</p>}
    {settlement.acceptedCount === 0 ? <p>No visible accepted milestones.</p> : <>
      <p>{settlement.reconciledCount} of {settlement.acceptedCount} accepted milestones reconciled.</p>
      {settlement.truncated && <p>Showing {settlement.milestones.length} milestones, with outstanding entries first.</p>}
      <table className="w-full text-left" aria-label={heading}>
        <thead><tr>{[...(scope==='Contract'?['Engagement']:[]),'Milestone','Currency','Accepted charge','Registered credits','Confirmed net','Billing evidence']
          .map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{settlement.milestones.map(row=>{
          const evidence=row.evidence;
          const outstanding=evidence ? [
            ['Missing register items',evidence.missingRegistration],['Items awaiting confirmation',evidence.pendingConfirmation],
            ['Open correction requests',evidence.pendingCorrections],['Approved corrections awaiting registration',evidence.correctionsAwaitingRegistration],
          ].filter(([,count])=>count!==0) : [];
          return <tr key={row.milestoneId}>
            {scope==='Contract' && <td>{row.engagementCode}</td>}<th scope="row">{row.code}</th>
            {evidence ? <>
              <td>{evidence.currency}</td><td>{evidence.charge}</td><td>{evidence.registeredCredits}</td>
              <td>{evidence.confirmedNet ?? 'No confirmed amount'}</td>
              <td>{row.reconciled ? 'Reconciled' : <ul>{outstanding.map(([label,count])=>
                <li key={label}>{label} {count}</li>)}</ul>}</td>
            </> : <td colSpan={5}>Billing evidence unavailable</td>}
          </tr>;
        })}</tbody>
      </table>
    </>}
  </section>;
}
const nextState = (event: LifecycleEvent | null): LifecycleTransitionState => event?.state === 'Active' ? 'On Hold' : 'Active';

const actionLabel = (event: LifecycleEvent | null) => event?.state === 'Active' ? 'Put on hold' : event ? 'Resume' : 'Activate';
const errorStatus = (error: unknown) => error instanceof ApiClientError ? error.status : 0;
const denied = (error: unknown) => [401, 403].includes(errorStatus(error));
const commandError = (error: unknown) => {
  const code = error instanceof ApiClientError ? error.code : undefined;
  const known: Record<string, string> = {
    COMMERCIAL_ACTIVE_DEPENDENCIES: 'Not changed. Put active governed children on hold first; no child was changed automatically.',
    COMMERCIAL_PARENT_NOT_ACTIVE: 'Not changed. The parent must be Active on the exact pinned contract version. Reload to inspect its current state.',
    COMMERCIAL_PIN_CONFLICT: 'Not changed. The immutable contract version cannot be replaced through a lifecycle transition.',
    COMMERCIAL_TERMS_SUPERSEDED: 'Not changed. Initial activation requires the contract version effective today in UTC. Reload before continuing.',
    COMMERCIAL_INACTIVE_DATES: 'Not changed. The immutable dates do not cover the current UTC date.',
    COMMERCIAL_PROJECT_BUDGET_EXCEEDED: 'Not saved. Combined project allocations cannot exceed the parent budget. Allocation is not consumption or invoice readiness.',
    COMMERCIAL_LEGACY_HISTORY_PRESENT: 'Not promoted. Existing assignment or work history requires a separately governed conversion.',
    COMMERCIAL_LEGACY_PROMOTION_MISMATCH: 'Not promoted. A Proposed project must still match the exact code, name, manager, dates, client and billability.',
    COMMERCIAL_LEGACY_PROVENANCE_REQUIRED: 'Not promoted. Creation evidence and exclusively Proposed history are required. Previously operational or unverifiable records need a separately governed conversion.',
    COMMERCIAL_INTERNAL_POLICY: 'Not saved. Internal and pre-sales projects must remain non-billable with zero commercial budget allocation.',
    COMMERCIAL_CLOSURE_BLOCKED: 'New closure dependencies were found. Reload and check closure again before trying to close this record.',
  };
  if (code && known[code]) return known[code];
  if (errorStatus(error) === 409) return 'Not changed because lifecycle or linked records changed. Reload before trying again.';
  if ([400, 404, 422].includes(errorStatus(error))) return 'Not saved. Check the required fields, scoped references, dates, parent terms and decimal budget allocation.';
  return 'The command outcome could not be confirmed. Do not submit it again. Reload and inspect server history before deciding what to do next.';
};

/** Commercial-only evidence. Immutable drafting snapshots never become live
 * lifecycle authority, and each request retains its original session/scope. */
export const CommercialLifecycleWorkspace = ({draftRevision = 0}: {draftRevision?: number}) => {
  const generation = useRef(0); const inspectionSequence = useRef(0); const draftLease = useRef(0); const mounted = useRef(false);
  const inspectionPanel = useRef<HTMLElement>(null);
  const checkTrigger = useRef<HTMLButtonElement | null>(null);
  const closureEditor = useRef<HTMLElement>(null);
  const initial: WorkspaceState = {generation: 0, draftRevision, context: null, status: 'loading'};
  const [state, setState] = useState<WorkspaceState>(initial); const live = useRef(initial);
  const publish = (next: WorkspaceState) => {live.current = next; setState(next);};
  const current = (owner: WorkspaceState) => mounted.current && owner.generation === generation.current
    && Boolean(owner.context && isCommercialLifecycleContextCurrent(owner.context));
  const block = () => {
    ++generation.current; ++inspectionSequence.current; ++draftLease.current;
    publish({generation: generation.current, draftRevision, context: null, status: 'blocked'});
  };
  const discardStale = (owner: WorkspaceState) => {
    if (current(owner)) return false;
    if (mounted.current && owner.generation === generation.current) block();
    return true;
  };
  const reloadForGeneration = (renderGeneration: number) => {
    const previous = live.current;
    if (!mounted.current || previous.generation !== renderGeneration || previous.saving) return;
    const request = ++generation.current; ++inspectionSequence.current; ++draftLease.current;
    const context = captureCommercialLifecycleContext(() => mounted.current && request === generation.current);
    const owner: WorkspaceState = {generation: request, draftRevision, context, status: context ? 'loading' : 'blocked'};
    publish(owner);
    if (!context) return;
    void commercialLifecycleService.getWorkspace(context).then(workspace => {
      if (!discardStale(owner)) publish({...owner, status: 'ready', workspace});
    }).catch(error => {
      if (discardStale(owner)) return;
      if (denied(error)) {block(); return;}
      publish({...owner, status: 'error', message: 'Commercial lifecycle could not be loaded. Check your connection and reload.'});
    });
  };
  useEffect(() => {
    mounted.current = true;
    const checkAccess = () => {const owner = live.current; if (owner.context && !isCommercialLifecycleContextCurrent(owner.context)) block();};
    const changed = () => block();
    window.addEventListener('workos:organization-scope-switch-requested', changed);
    window.addEventListener('workos:organization-scope-changed', checkAccess);
    window.addEventListener('storage', checkAccess); window.addEventListener('focus', checkAccess);
    reloadForGeneration(live.current.generation);
    return () => {
      mounted.current = false; ++generation.current; ++inspectionSequence.current; ++draftLease.current;
      window.removeEventListener('workos:organization-scope-switch-requested', changed);
      window.removeEventListener('workos:organization-scope-changed', checkAccess);
      window.removeEventListener('storage', checkAccess); window.removeEventListener('focus', checkAccess);
    };
  }, []);
  const recordExists = (owner: WorkspaceState, type: LifecycleEntityType, id: string) => {
    const rows: RecordRow[] = type === 'Contract' ? owner.workspace?.contracts || [] : type === 'Engagement' ? owner.workspace?.engagements || [] : owner.workspace?.projects || [];
    return rows.find(row => row.id === id);
  };
  const inspect = (kind: Inspection['kind'], type: LifecycleEntityType, id: string) => {
    const owner = live.current;
    if (owner.generation !== state.generation || owner.saving || owner.status !== 'ready' || discardStale(owner)) return;
    if (owner.draft?.kind === 'closure' && kind === 'preflight') return;
    const row = recordExists(owner, type, id); if (!row) return;
    const sequence = ++inspectionSequence.current;
    const inspection: Inspection = {type, id, label: recordLabel(row), sequence, kind, status: 'loading'};
    publish({...owner, inspection});
    const request = kind === 'history' ? commercialLifecycleService.getHistory(type, id, owner.context)
      : kind === 'readiness' ? commercialLifecycleService.getReadiness(type, id, owner.context)
        : commercialLifecycleService.getClosurePreflight(type, id, owner.context);
    void request.then(value => {
      if (discardStale(owner) || sequence !== inspectionSequence.current || live.current.inspection?.sequence !== sequence) return;
      publish({...live.current, inspection: {...inspection, status: 'ready',
        ...(kind === 'history' ? {history: value as LifecycleHistory} : kind === 'readiness'
          ? {readiness: value as LifecycleReadiness} : {preflight: value as LifecycleClosurePreflight})}});
    }).catch(error => {
      if (discardStale(owner) || sequence !== inspectionSequence.current || live.current.inspection?.sequence !== sequence) return;
      const accessRequired = kind === 'preflight' && error instanceof ApiClientError && error.code === 'COMMERCIAL_PREFLIGHT_SCOPE_REQUIRED';
      if (denied(error) && !accessRequired) {block(); return;}
      publish({...live.current, inspection: {...inspection, status: 'error', accessRequired}});
    });
  };
  const canEdit = (owner: WorkspaceState) => owner.generation === state.generation && owner.status === 'ready'
    && !owner.saving && !owner.requiresReload && Boolean(owner.context?.canManage) && !discardStale(owner);
  const startTransition = (type: LifecycleEntityType, id: string) => {
    const owner = live.current; if (!canEdit(owner) || owner.draft?.kind === 'closure') return;
    const row = recordExists(owner, type, id); if (!row || row.lifecycle?.state === 'Closed' || (row.lifecycle?.sequence || 0) >= 200) return;
    const draft: TransitionDraft = {kind: 'transition', lease: ++draftLease.current, type, id, label: recordLabel(row),
      expectedSequence: row.lifecycle?.sequence || 0, state: nextState(row.lifecycle),
      contractVersionId: row.lifecycle ? row.lifecycle.contractVersionId : row.contractVersionId, reason: '', approvalReference: ''};
    publish({...owner, draft, saveError: undefined, message: undefined});
  };
  const startClosure = () => {
    const owner = live.current;
    const inspection = owner.inspection;
    if (!canEdit(owner) || owner.draft || !inspection?.preflight?.available || inspection.sequence !== state.inspection?.sequence) return;
    const {type, id, label, preflight} = inspection;
    const draft: ClosureDraft = {type, id, label, kind: 'closure', lease: ++draftLease.current,
      checkedOn: preflight.checkedOn, expectedSequence: preflight.sequence, requestId: crypto.randomUUID(), reason: ''};
    publish({...owner, draft, saveError: undefined, message: undefined});
  };
  const startProject = () => {
    const owner = live.current; if (!canEdit(owner) || owner.draft?.kind === 'closure') return;
    const draft: ProjectDraft = {kind: 'project', lease: ++draftLease.current, source: 'new', promotionConfirmed: false, engagementId: '', projectId: null,
      code: '', name: '', managerId: '', startsOn: '', endsOn: '', billable: false, budgetAllocation: '0', reason: ''};
    publish({...owner, draft, saveError: undefined, message: undefined});
  };
  const edit = (patch: Partial<TransitionDraft> | Partial<ProjectDraft> | Partial<ClosureDraft>) => {
    const owner = live.current;
    if (!canEdit(owner) || !owner.draft || owner.draft.lease !== state.draft?.lease) return;
    publish({...owner, draft: {...owner.draft, ...patch} as Draft, saveError: undefined});
  };
  const chooseEngagement = (id: string) => {
    const owner = live.current; if (!canEdit(owner) || owner.draft?.kind !== 'project' || owner.draft.lease !== state.draft?.lease) return;
    const parent = owner.workspace?.engagements.find(row => row.id === id && row.lifecycle?.state === 'Active');
    edit({engagementId: parent?.id || '', projectId: null, promotionConfirmed: false, code: '', name: '', managerId: parent?.managerId || '',
      startsOn: parent?.startsOn || '', endsOn: parent?.endsOn || '', billable: parent?.billable || false, budgetAllocation: '0'});
  };
  const chooseLegacy = (id: string) => {
    const owner = live.current; if (!canEdit(owner) || owner.draft?.kind !== 'project' || owner.draft.lease !== state.draft?.lease) return;
    const parent = owner.workspace?.engagements.find(row => row.id === owner.draft!.engagementId);
    const project = owner.workspace?.choices.legacyProjects.find(row => row.id === id && row.clientId === parent?.clientId);
    edit({projectId: project?.id || null, promotionConfirmed: false, code: project?.code || '', name: project?.name || '', managerId: project?.managerId || '',
      startsOn: project?.startsOn || '', endsOn: project?.endsOn || '', billable: project?.billable || false});
  };
  const dismissDraft = () => {
    const owner = live.current;
    if (owner.generation !== state.generation || owner.saving || owner.draft?.lease !== state.draft?.lease || discardStale(owner)) return;
    ++draftLease.current; publish({...owner, draft: undefined, saveError: undefined});
    if (owner.draft?.kind === 'closure') inspectionPanel.current?.focus();
  };
  const save = async (event: FormEvent) => {
    event.preventDefault(); const owner = live.current;
    if (!canEdit(owner) || !owner.draft || owner.draft.lease !== state.draft?.lease) return;
    const draft = owner.draft;
    if (draft.kind === 'project' && draft.source === 'legacy' && (!draft.projectId || !draft.promotionConfirmed)) return;
    publish({...owner, saving: true, saveError: undefined, message: undefined});
    try {
      if (draft.kind === 'transition') await commercialLifecycleService.transition(draft.type, draft.id, {
        expectedSequence: draft.expectedSequence, state: draft.state, contractVersionId: draft.contractVersionId,
        reason: draft.reason, approvalReference: draft.approvalReference.trim() || null,
      }, owner.context);
      else if (draft.kind === 'closure') await commercialLifecycleService.close(draft.type, draft.id, {
        expectedSequence: draft.expectedSequence, requestId: draft.requestId, reason: draft.reason,
      }, owner.context);
      else await commercialLifecycleService.createProject({engagementId: draft.engagementId, projectId: draft.source === 'legacy' ? draft.projectId : null,
        code: draft.code, name: draft.name, managerId: draft.managerId, startsOn: draft.startsOn, endsOn: draft.endsOn,
        billable: draft.billable, budgetAllocation: draft.budgetAllocation, reason: draft.reason}, owner.context);
      if (discardStale(owner)) return;
      ++draftLease.current; ++inspectionSequence.current;
      const success: WorkspaceState = {...owner, status: 'loading', workspace: undefined, draft: undefined, inspection: undefined,
        saving: false, requiresReload: false, message: 'Lifecycle command saved. Refreshing server records…'};
      publish(success);
      // Confirmed commands are never re-dispatched, even if this read fails.
      try {
        const workspace = await commercialLifecycleService.getWorkspace(owner.context);
        if (!discardStale(owner)) publish({...success, status: 'ready', workspace, message: 'Lifecycle command saved. Server records refreshed.'});
      } catch (error) {
        if (discardStale(owner)) return;
        if (denied(error)) {block(); return;}
        publish({...success, status: 'error', message: 'Lifecycle command saved, but server records could not be refreshed. Reload to see the current state.'});
      }
    } catch (error) {
      if (discardStale(owner)) return;
      if (denied(error)) {block(); return;}
      publish({...owner, saving: false, requiresReload: ![400, 404, 422].includes(errorStatus(error)), saveError: commandError(error)});
    }
  };

  const owned = Boolean(state.context && current(state));
  const workspace = owned && state.status === 'ready' ? state.workspace : undefined;
  const refreshDue = Boolean(workspace && state.draftRevision !== draftRevision);
  const preserveWork = Boolean(state.draft || state.inspection || state.saving || state.requiresReload);
  useEffect(() => {
    // A save can finish during an earlier read. Recheck ownership and the live editor before replacing anything.
    if (refreshDue && !preserveWork && live.current === state && current(state)) reloadForGeneration(state.generation);
  }, [refreshDue, preserveWork, state, draftRevision]);
  const canManage = Boolean(owned && state.context?.canManage);
  const draft = workspace && canManage ? state.draft : undefined;
  const inspection = workspace ? state.inspection : undefined;
  // Move focus at the user's request only. A delayed response must not steal it back.
  useLayoutEffect(() => {
    if (inspection?.kind === 'preflight') {
      inspectionPanel.current?.focus({preventScroll:true});
      inspectionPanel.current?.scrollIntoView({block:'start'});
    }
  }, [inspection?.sequence, inspection?.kind]);
  useLayoutEffect(() => {
    if (draft?.kind === 'closure') {
      closureEditor.current?.focus({preventScroll:true});
      closureEditor.current?.scrollIntoView({block:'start'});
    }
  }, [draft?.lease, draft?.kind]);
  const projectDraft = draft?.kind === 'project' ? draft : undefined;
  const parent = workspace?.engagements.find(row => row.id === projectDraft?.engagementId);
  const projectTitle = termTitle('project'); const projectPlural = termPluralTitle('project');
  const engagementTitle = termTitle('engagement'); const engagementPlural = termPluralTitle('engagement');
  const managerTitle = termTitle('manager');
  const legacy = projectDraft?.source === 'legacy';
  const busy = Boolean(state.saving || state.requiresReload);
  const changingRecord = busy || draft?.kind === 'closure';
  const ownerName = (id: string) => workspace?.choices.owners.find(row => row.id === id)?.name || id;
  const transitionTitle = draft?.kind === 'transition'
    ? `${draft.state === 'On Hold' ? 'Put on hold' : draft.expectedSequence ? 'Resume' : 'Activate'} ${draft.label}` : '';
  const draftTitle = draft?.kind === 'closure' ? `Close ${draft.label}` : (transitionTitle ||
    (legacy ? `Promote Proposed ${projectTitle.toLowerCase()}` : `New governed ${projectTitle.toLowerCase()}`));
  const actionButtons = (type: LifecycleEntityType, row: RecordRow) => <div className="mt-3 flex flex-wrap gap-2">
    {canManage && row.lifecycle?.state !== 'Closed' && <button type="button" className={buttonClass} disabled={changingRecord || (row.lifecycle?.sequence || 0) >= 200}
      onClick={() => startTransition(type, row.id)}>{row.lifecycle?.state === 'Active' ? `Put ${recordLabel(row)} on hold` : `${actionLabel(row.lifecycle)} ${recordLabel(row)}`}</button>}
    {canManage && row.lifecycle && row.lifecycle.state !== 'Closed' && <button type="button" className={buttonClass} disabled={changingRecord}
      onClick={event => { checkTrigger.current = event.currentTarget; inspect('preflight', type, row.id); }}>Check closure for {recordLabel(row)}</button>}
    <button type="button" className={buttonClass} disabled={Boolean(state.saving)} onClick={() => inspect('history', type, row.id)}>View history for {recordLabel(row)}</button>
    <button type="button" className={buttonClass} disabled={Boolean(state.saving)} onClick={() => inspect('readiness', type, row.id)}>Inspect closure dependencies for {recordLabel(row)}</button>
  </div>;
  const recordCard = (type: LifecycleEntityType, row: RecordRow) => <li key={row.id} className="min-w-0 rounded-xl border border-slate-200 p-4">
    <h4 className="font-semibold">{recordLabel(row)} · {row.name}</h4>
    <p className="mt-1 text-sm">Live lifecycle: <strong>{row.lifecycle?.state || 'Not activated'}</strong>{row.lifecycle ? ` · sequence ${row.lifecycle.sequence} · effective ${row.lifecycle.effectiveOn} UTC` : '. Immutable draft only.'}</p>
    <p className="mt-1 break-all text-sm">Pinned lifecycle version: {row.lifecycle ? row.lifecycle.contractVersionId || 'None (internal / pre-sales)' : 'Not pinned until activation'}.</p>
    <p className="mt-1 break-all text-sm text-slate-600">Immutable {type === 'Contract' ? 'currently effective drafting' : 'binding / drafting'} snapshot: {row.contractVersionId || 'No contract (internal / pre-sales)'} · {row.startsOn} to {row.endsOn}.</p>
    {'model' in row && <p className="mt-1 text-sm">Model: {row.model.replaceAll('_', ' ')} · {row.currency} · {row.billable ? 'Billable policy' : 'Non-billable policy'} · {managerTitle}: {ownerName(row.managerId)}.</p>}
    {'budgetAllocation' in row && <p className="mt-1 text-sm">Commercial budget allocation: {row.budgetAllocation} {row.currency}. {row.origin === 'explicit-legacy-promotion' ? 'Explicit Proposed promotion.' : 'New governed record.'}</p>}
    {actionButtons(type, row)}
  </li>;

  return <section aria-label="Governed commercial lifecycle" className="mt-8 space-y-5 border-t border-slate-200 pt-8">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="text-xl font-bold">Governed commercial lifecycle</h2>
        <p className="mt-2 max-w-4xl text-sm text-slate-600">Activate, hold and resume contracts, {engagementPlural.toLowerCase()} and {projectPlural.toLowerCase()} using append-only server evidence. Immutable drafting records remain separate from live lifecycle.</p></div>
      <button type="button" className={buttonClass} disabled={Boolean(owned && (state.saving || state.status === 'loading'))}
        onClick={() => reloadForGeneration(state.generation)}>Reload lifecycle workspace</button>
    </div>
    {state.status === 'loading' && <p role="status">{state.message || 'Loading governed commercial lifecycle…'}</p>}
    {!owned && state.status !== 'loading' && <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4">Scope or access changed. Lifecycle content, confidential history and unsaved input have been cleared. Reload with commercial-view access and a selected organization and legal entity. A submitted command may still complete in its original scope.</p>}
    {owned && state.status !== 'loading' && state.message && <p role={state.status === 'error' ? 'alert' : 'status'} className="rounded-xl border border-slate-300 p-4">{state.message}</p>}
    {workspace && <>
      {refreshDue && preserveWork && <p role="status" className="rounded-xl border border-slate-300 p-4">
        Commercial records changed. Finish your work before reloading the lifecycle workspace. Reloading clears unsaved input.
      </p>}
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
        <p>Server snapshot: {workspace.asOf} UTC. {canManage ? 'Governed lifecycle manage access enabled.' : 'Read-only commercial access. A separate lifecycle manage permission is required for commands.'}</p>
        <p className="mt-1">Activation and resumption require valid current dates and an Active parent on the exact immutable contract version. Hold active children before their parent. Changes are effective today in UTC; backdating and future-dating are not available.</p>
        {Object.values(workspace.limits.truncated).some(Boolean) && <p role="status" className="mt-2 font-semibold">Some results or choices were truncated at {workspace.limits.pageSize}. These lists are bounded and cannot prove that dependencies are absent.</p>}
      </div>
      {canManage && <button type="button" className={buttonClass} disabled={changingRecord} onClick={startProject}>New governed {projectTitle.toLowerCase()}</button>}
      {state.requiresReload && !draft && <p role="alert">Reload and inspect current server history before starting another command.</p>}
      {draft && <section ref={closureEditor} tabIndex={-1} className={panelClass + ' scroll-mt-4 [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-heading'} aria-label="Governed lifecycle editor">
        <h3 className="mb-3 text-lg font-bold">{draftTitle}</h3>
        {state.saveError && <p role="alert" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3">{state.saveError}</p>}
        <form onSubmit={save}>
          <fieldset disabled={busy} className="grid min-w-0 gap-4 md:grid-cols-2">
            <legend className="sr-only">{draftTitle}</legend>
            {draft.kind === 'transition' ? <>
              <p className="text-sm md:col-span-2">Append {draft.state} at expected sequence {draft.expectedSequence}. Effective date is assigned by the server as today in UTC. This does not modify draft terms, authorize billing, or close the record.</p>
              <p className="break-all text-sm md:col-span-2">Immutable pinned contract version: {draft.contractVersionId || 'None (internal / pre-sales)'}. The pin cannot be changed here.</p>
              <Field label="Approval reference (optional)"><input className={inputClass} maxLength={200} value={draft.approvalReference} onChange={event => edit({approvalReference: event.target.value})} /></Field>
            </> : draft.kind === 'closure' ? <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 md:col-span-2">
              <p className="font-semibold">Closure is permanent.</p>
              <p className="mt-1">{draft.type === 'Project' ? projectTitle : draft.type === 'Engagement' ? engagementTitle : 'Contract'} · {draft.label} · Sequence {draft.expectedSequence}</p>
              <p className="mt-1">Checked on {draft.checkedOn} UTC. The server verifies dependencies again before saving your decision in lifecycle history.</p>
              <p className="mt-1">Cancel this editor to work on another record.</p>
            </div> : <>
              <Field label={`Parent ${engagementTitle.toLowerCase()}`}><select className={inputClass} required value={draft.engagementId} onChange={event => chooseEngagement(event.target.value)}>
                <option value="">Select Active {engagementTitle.toLowerCase()}</option>{workspace.engagements.filter(row => row.lifecycle?.state === 'Active').map(row => <option key={row.id} value={row.id}>{row.code} · {row.name}</option>)}
              </select></Field>
              <Field label={`${projectTitle} source`}><select className={inputClass} value={draft.source} onChange={event => {
                const source = event.target.value as 'new' | 'legacy';
                edit({source, projectId: null, promotionConfirmed: false, code: '', name: '', managerId: parent?.managerId || '', startsOn: parent?.startsOn || '', endsOn: parent?.endsOn || '', billable: parent?.billable || false});
              }}><option value="new">New governed {projectTitle.toLowerCase()}</option><option value="legacy">Explicitly promote existing Proposed {projectTitle.toLowerCase()}</option></select></Field>
              {legacy && <Field label={`Existing Proposed ${projectTitle.toLowerCase()}`}><select className={inputClass} required disabled={!parent} value={draft.projectId || ''} onChange={event => chooseLegacy(event.target.value)}>
                <option value="">Select Proposed {projectTitle.toLowerCase()}</option>{workspace.choices.legacyProjects.filter(row => parent && row.clientId === parent.clientId).map(row => <option key={row.id} value={row.id}>{row.code} · {row.name}{row.neutralMapped ? ' · neutral mapping retained' : ''}</option>)}
              </select></Field>}
              <p className="break-all text-sm text-slate-600 md:col-span-2">Model, currency, client, attribution and immutable contract version are inherited from the parent. Pinned version: {parent?.contractVersionId || 'None selected / internal'}. The server validates active ownership, dates, exact parent pin and combined budget allocations.</p>
              <Field label="Code"><input className={inputClass} required readOnly={legacy} maxLength={80} pattern="[A-Z0-9][A-Z0-9_-]{0,79}" value={draft.code} onChange={event => edit({code: event.target.value})} /></Field>
              <Field label="Name"><input className={inputClass} required readOnly={legacy} maxLength={200} value={draft.name} onChange={event => edit({name: event.target.value})} /></Field>
              <Field label={managerTitle}><select className={inputClass} required disabled={legacy} value={draft.managerId} onChange={event => edit({managerId: event.target.value})}>
                <option value="">Select active {managerTitle.toLowerCase()}</option>{draft.managerId && !workspace.choices.owners.some(row => row.id === draft.managerId) && <option value={draft.managerId}>{draft.managerId} · not in returned active choices</option>}
                {workspace.choices.owners.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
              </select></Field>
              <Field label="Starts on"><input className={inputClass} required readOnly={legacy} type="date" min={parent?.startsOn} max={parent?.endsOn} value={draft.startsOn} onChange={event => edit({startsOn: event.target.value})} /></Field>
              <Field label="Ends on"><input className={inputClass} required readOnly={legacy} type="date" min={draft.startsOn || parent?.startsOn} max={parent?.endsOn} value={draft.endsOn} onChange={event => edit({endsOn: event.target.value})} /></Field>
              <Field label="Billable"><select className={inputClass} disabled={legacy || !parent?.billable} value={draft.billable ? 'yes' : 'no'} onChange={event => edit({billable: event.target.value === 'yes'})}>
                <option value="no">Non-billable</option><option value="yes">Billable policy</option>
              </select></Field>
              <Field label="Commercial budget allocation"><input className={inputClass} required inputMode="decimal" pattern="(0|[1-9]\d{0,13})(\.\d{1,4})?" readOnly={Boolean(parent && !parent.billable)} value={draft.budgetAllocation} onChange={event => edit({budgetAllocation: event.target.value})} /></Field>
              <p className="text-sm text-slate-600 md:col-span-2">Budget allocation is a commercial limit, not consumption, revenue or invoice eligibility. Internal and pre-sales work remains non-billable with zero commercial allocation. New bindings activate immediately, so their dates must cover today in UTC.</p>
              {legacy && <div className="text-sm md:col-span-2"><p>Promotion requires an unchanged Proposed record with no assignments or work history. Existing IDs and neutral mappings are retained, not silently migrated or removed.</p>
                <label className="mt-3 flex items-start gap-2"><input type="checkbox" required checked={draft.promotionConfirmed} onChange={event => edit({promotionConfirmed: event.target.checked})} />I explicitly confirm promotion of this exact Proposed record into the selected Active parent.</label></div>}
            </>}
            <div className="md:col-span-2"><Field label="Reason"><textarea className={inputClass} required minLength={3} maxLength={1000} rows={3} value={draft.reason} onChange={event => edit({reason: event.target.value})} /></Field></div>
          </fieldset>
          <div className="mt-5 flex flex-wrap gap-2"><button type="submit" className={draft.kind === 'closure'
            ? 'min-h-11 rounded-lg bg-red-800 px-4 py-2 text-sm font-semibold text-white hover:bg-red-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-800 disabled:opacity-50'
            : buttonClass} disabled={busy}>{state.saving ? 'Saving lifecycle command…' : draft.kind === 'transition' ? 'Confirm lifecycle transition' : draft.kind === 'closure' ? 'Confirm permanent closure' : `${legacy ? 'Promote' : 'Create'} and activate ${projectTitle.toLowerCase()}`}</button>
            <button type="button" className={buttonClass} disabled={Boolean(state.saving)} onClick={dismissDraft}>Cancel lifecycle editor</button></div>
        </form>
      </section>}
      {inspection && <section ref={inspectionPanel} tabIndex={-1} className={panelClass + ' scroll-mt-4 [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-heading'} aria-label={inspection.kind === 'history' ? 'Confidential lifecycle history' : inspection.kind === 'preflight' ? 'Closure check' : 'Closure dependency inspection'}>
        <h3 className="text-lg font-bold">{inspection.kind === 'history' ? 'Lifecycle history' : inspection.kind === 'preflight' ? 'Closure check' : 'Closure dependencies'} · {inspection.label}</h3>
        {inspection.status === 'loading' && <p role="status" className="mt-3">Loading {inspection.kind === 'history' ? 'confidential lifecycle history' : 'closure dependencies'}…</p>}
        {inspection.status === 'error' && <p role="alert" className="mt-3">{inspection.accessRequired
          ? `Checking closure requires legal-entity-wide access to workers, ${projectPlural.toLowerCase()}, assignments, ${termPluralTitle('worklog').toLowerCase()} and approvals.`
          : 'The inspection could not be confirmed. Select the inspection again to retry.'}</p>}
        {inspection.preflight && <ClosureCheckSummary check={inspection.preflight} />}
        {inspection.kind === 'preflight' && draft?.kind !== 'closure' && <div className="mt-4 flex flex-wrap gap-2">
          {canManage && inspection.preflight?.available && !draft && <button type="button"
            className="min-h-11 rounded-lg bg-slate-dark px-4 py-2 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-50"
            disabled={busy} onClick={startClosure}>Close {inspection.label}…</button>}
          <button type="button" className={buttonClass} onClick={() => checkTrigger.current?.focus()}>
            Back to record
          </button>
        </div>}
        {inspection.history && (inspection.history.events.length ? <ol className="mt-4 space-y-3" aria-label="Lifecycle events, newest first">{inspection.history.events.map(event => <li key={event.id} className="rounded-xl border border-slate-200 p-3 text-sm">
          <p className="font-semibold">Sequence {event.sequence} · {event.state} · {event.effectiveOn} UTC</p>
          <p className="mt-1 whitespace-pre-wrap break-words">Reason: {event.reason}</p><p className="mt-1 break-words">Approval reference: {event.approvalReference || 'None supplied'}</p>
          <p className="mt-1 break-all">Pinned version: {event.contractVersionId || 'None (internal / pre-sales)'}</p><p className="mt-1 break-all">Actor: {event.actorId} · Active role: {event.activeRole}</p>
          <p className="mt-1 break-all">Event: {event.id} · Correlation: {event.correlationId} · Operation: {event.operationId}</p>
        </li>)}</ol> : <p className="mt-3">No lifecycle events. This draft has not been activated.</p>)}
        {inspection.readiness && <div className="mt-3 space-y-2 text-sm"><p>Checked: {inspection.readiness.checkedOn} UTC. {inspection.readiness.message}</p>
          <dl className="grid gap-2 sm:grid-cols-2">{([
            ['Visible open assignments', inspection.readiness.evidence.openAssignments ?? 'Source access required'], ['Visible draft / submitted work lines', inspection.readiness.evidence.draftSubmittedWorkLines ?? 'Source access required'],
            ['Visible pending assignment approvals', inspection.readiness.evidence.pendingAssignmentApprovals ?? 'Assignment review access required'],
            ['Visible pending timesheet approvals', inspection.readiness.evidence.pendingTimesheetApprovals ?? 'Source access required'],
            [inspection.type === 'Project' ? 'Visible invoice batches under review for the project or engagement' : 'Visible invoice batches under review', inspection.readiness.evidence.pendingInvoiceBatchApprovals ?? 'Invoice review access required'],
            [inspection.type === 'Project' ? 'Visible credit requests under review for the project or engagement' : 'Visible credit requests under review', inspection.readiness.evidence.pendingInvoiceCreditReviews ?? 'Credit review access required'],
            [inspection.type === 'Project' ? 'Unaccepted milestones in the engagement' : 'Unaccepted milestones', inspection.readiness.evidence.unacceptedMilestones ?? 'Milestone review access required'],
            ...(inspection.readiness.evidence.unconfirmedBillingBalances === null ? [[
              inspection.type === 'Project' ? 'Milestone charges and credits awaiting billing confirmation in the engagement' : 'Milestone charges and credits awaiting billing confirmation',
              inspection.readiness.evidence.unconfirmedMilestoneItems ?? 'Billing confirmation count unavailable',
            ] as const] : []),
            ['Draft purchase orders on the contract', inspection.readiness.evidence.draftPurchaseOrders],
            ['Contract purchase orders with a nonzero committed balance', inspection.readiness.evidence.ordersWithCommittedBalance ?? 'Balance unavailable'],
            ['Owner active', inspection.readiness.evidence.ownerActive === null ? 'Not applicable / unknown' : inspection.readiness.evidence.ownerActive ? 'Yes' : 'No'],
          ] as const).map(([label, value]) => <div key={label} className="rounded-lg bg-slate-50 p-3"><dt className="font-semibold">{label}</dt><dd>{value}</dd></div>)}</dl>
          <OutstandingCommercialRegistration readiness={inspection.readiness} />
          {inspection.readiness.evidence.billingEligibilityReviews && <BillingEligibilityReviewSummary
            reviews={inspection.readiness.evidence.billingEligibilityReviews} project={inspection.type === 'Project'} />}
          {inspection.readiness.evidence.commercialSourceReviews &&
            <CommercialSourceReviewSummary reviews={inspection.readiness.evidence.commercialSourceReviews} />}
          <PendingRegistration heading={inspection.type === 'Project'
            ? 'Visible approved credits awaiting registration for the project and its engagement'
            : 'Visible approved credits awaiting registration'}
            noun="credit" empty="No visible approved credits awaiting registration."
            totals={inspection.readiness.evidence.unregisteredApprovedCredits}
            action="Open the approved credit in billing and verify the correction and original charge before registration." />
          <section className="overflow-x-auto" aria-label="Released purchase order balances for the contract">
            <h4 className="font-semibold">Released purchase order balances for the contract</h4>
            {inspection.readiness.evidence.purchaseOrderBalances === null ? <p>Balance review access required or unavailable.</p>
              : inspection.readiness.evidence.purchaseOrderBalances.length === 0 ? <p>No released orders on this contract.</p>
              : <table className="w-full text-left"><thead><tr>{['Currency','Committed','Consumed','Remaining','Confirmation mismatch'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
                <tbody>{inspection.readiness.evidence.purchaseOrderBalances.map(row=><tr key={row.currency}><th scope="row">{row.currency}</th>
                  <td>{row.committed}</td><td>{row.consumed}</td><td>{row.remaining}</td>
                  <td>{row.confirmationExceptions === null ? 'Unavailable' : row.confirmationExceptions.count > 0
                    ? `${row.confirmationExceptions.count} · ${row.confirmationExceptions.amount} held` : 'None'}</td>
                </tr>)}</tbody></table>}
          </section>
          {inspection.readiness.evidence.tmBilling && <dl className="rounded-lg bg-slate-50 p-3">
            <dt className="font-semibold">Visible approved T&amp;M work entries without a valuation</dt>
            <dd>{inspection.readiness.evidence.tmBilling.beforeRegistration?.withoutValuation ?? 'Valuation and billing review access required'}
              {(inspection.readiness.evidence.tmBilling.beforeRegistration?.withoutValuation ?? 0)>0 &&
                <BillingFollowUp owner="Commercial valuation"
                  action="Review the approved entries in T&M valuation and resolve missing rates or other valuation evidence." />}
            </dd>
            {inspection.readiness.evidence.tmBilling.beforeRegistration?.valuedTotals == null && <>
              <dt className="mt-2 font-semibold">Visible valued T&amp;M work entries without billing registration</dt>
              <dd>{inspection.readiness.evidence.tmBilling.beforeRegistration?.valuedWithoutRegistration ?? 'Valuation and billing review access required'}
                {(inspection.readiness.evidence.tmBilling.beforeRegistration?.valuedWithoutRegistration ?? 0)>0 &&
                  <BillingFollowUp action={tmRegistrationAction} />}
              </dd>
            </>}
            {inspection.readiness.evidence.unconfirmedBillingBalances === null && <>
              <dt className="font-semibold">Visible time-and-materials charges and credits awaiting billing confirmation</dt>
              <dd>{inspection.readiness.evidence.tmBilling.visibleUnconfirmedItems ?? 'Billing review access required'}</dd>
            </>}
          </dl>}
          <PendingRegistration heading="Visible unregistered T&M valuations"
            noun="valuation" empty="No visible unregistered valuations."
            totals={inspection.readiness.evidence.tmBilling?.beforeRegistration?.valuedTotals ?? null}
            action={tmRegistrationAction} />
          {inspection.readiness.evidence.milestoneSettlement &&
            <MilestoneBillingSettlement settlement={inspection.readiness.evidence.milestoneSettlement} scope={inspection.type} />}
          {inspection.readiness.evidence.billingLedger && <BillingRegisterReconciliation ledger={inspection.readiness.evidence.billingLedger} />}
          {inspection.readiness.evidence.billingByContractVersion && <BillingContractVersions ledger={inspection.readiness.evidence.billingByContractVersion} />}
          {inspection.readiness.evidence.unconfirmedBillingBalances !== null
            ? <PendingBillingConfirmation balances={inspection.readiness.evidence.unconfirmedBillingBalances} project={inspection.type === 'Project'} />
            : inspection.readiness.evidence.unconfirmedContractItems == null
            ? <p>Contract charge confirmation counts unavailable.</p>
            : Object.keys(inspection.readiness.evidence.unconfirmedContractItems).length > 0 &&
              <div><h4 className="font-semibold">Charges and credits awaiting billing confirmation{inspection.type === 'Project' ? ' in the parent engagement' : ''}</h4>
                <dl className="grid gap-2 sm:grid-cols-2">{Object.entries(inspection.readiness.evidence.unconfirmedContractItems).map(([source, count]) =>
                  <div key={source} className="rounded-lg bg-slate-50 p-3"><dt>{closureChargeLabels[source as keyof typeof closureChargeLabels]}</dt><dd>{count ?? 'Billing review access required'}</dd></div>)}</dl>
              </div>}
          <p className="font-semibold">Missing evidence is unknown, never zero: {inspection.readiness.unavailableEvidence.join('; ')}.</p>
          <p>Closure also requires review of approved work awaiting registration, commercial balances, purchase order consumption and milestone settlement.</p>
        </div>}
      </section>}
      <section className={panelClass} aria-label="Contract live lifecycle"><h3 className="mb-4 text-lg font-bold">Contracts / SOWs</h3>
        {workspace.contracts.length ? <ul className="grid gap-4 lg:grid-cols-2">{workspace.contracts.map(row => recordCard('Contract', row))}</ul> : <p className="text-sm">No currently effective contracts were returned for this scope. Future-only terms are not activation candidates.</p>}</section>
      <section className={panelClass} aria-label={`${engagementTitle} live lifecycle`}><h3 className="mb-4 text-lg font-bold">{engagementPlural}</h3>
        {workspace.engagements.length ? <ul className="grid gap-4 lg:grid-cols-2">{workspace.engagements.map(row => recordCard('Engagement', row))}</ul> : <p className="text-sm">No manually drafted {engagementPlural.toLowerCase()} were returned for this scope. Neutral legacy mappings are not lifecycle authority.</p>}</section>
      <section className={panelClass} aria-label={`${projectTitle} live lifecycle`}><h3 className="mb-4 text-lg font-bold">Governed {projectPlural.toLowerCase()}</h3>
        {workspace.projects.length ? <ul className="grid gap-4 lg:grid-cols-2">{workspace.projects.map(row => recordCard('Project', row))}</ul> : <p className="text-sm">No governed {projectPlural.toLowerCase()} were returned. Creating an explicit binding is separate from existing neutral mappings.</p>}</section>
      <CommercialAmendmentWorkspace selectionWorkspace={workspace} />
    </>}
  </section>;
};
