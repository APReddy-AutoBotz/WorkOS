import {WorkspaceDepartureReview} from '../components/ui/WorkspaceDepartureReview';
import {ContractDirectory} from '../components/ContractDirectory';
import {CommercialChoiceField} from '../components/CommercialChoiceField';
import {CommercialSectionIndex, commercialSectionId, type CommercialSection} from '../components/CommercialSectionIndex';
import {CommercialDraftReview} from '../components/CommercialDraftReview';
import {FixedFeeEffort} from './FixedFeeEffort';
import {ServicePeriodReview} from './ServicePeriodReview';
import {ServiceUnitCapture} from './ServiceUnitCapture';
import {ManagedServiceControls} from './ManagedServiceControls';
import {RetainerConsumption} from '../components/RetainerConsumption';
import {FixedFeeInstallmentRegister} from '../components/FixedFeeInstallmentRegister';
import {RetainerAlertAssignments} from '../components/RetainerAlertAssignments';
import {RetainerNoticePolicy} from './RetainerNoticePolicy';
import {RetainerRiskRegister} from '../components/RetainerRiskRegister';
import {MarginPortfolio} from './MarginPortfolio';
import {PurchaseOrderRiskRegister} from '../components/PurchaseOrderRiskRegister';
import {PurchaseOrderReleasePanel} from '../components/PurchaseOrderReleasePanel';
import {ContractTermReviewPanel} from '../components/ContractTermReviewPanel';
import {hasRatePermission} from '../services/rateCandidates';
import { canReadChargeReport } from '../services/invoiceDrafts';
import {MilestoneBillingWorkspace} from '../components/MilestoneBillingWorkspace';
import {MilestoneEarnedWorkspace} from '../components/MilestoneEarnedWorkspace';
import {InvoiceActionNotice} from '../components/InvoiceActionNotice';
import {BillingReconciliation} from '../components/BillingReconciliation';
import {ReviewedInvoiceBatch} from '../components/ReviewedInvoiceBatch';
import {ReviewedCommercialDecisions} from '../components/ReviewedCommercialDecisions';
import {InvoiceBillingConfirmation} from '../components/InvoiceBillingConfirmation';
import {InvoiceNoticeRecovery} from '../components/InvoiceNoticeRecovery';
import {InvoiceNoticeConfiguration} from '../components/InvoiceNoticeConfiguration';
import {InvoiceCsvWorkspace} from '../components/InvoiceCsvWorkspace';
import {InvoiceBatchApprovalWorkspace} from '../components/InvoiceBatchApprovalWorkspace';
import {InvoiceDraftWorkspace} from '../components/InvoiceDraftWorkspace';
import {GovernedTmWorkspace} from '../components/GovernedTmWorkspace';
import {TmBillingEligibilityWorkspace} from '../components/TmBillingEligibilityWorkspace';
import {cloneElement, Fragment, isValidElement, startTransition, useEffect, useId, useRef, useState, type FormEvent, type ReactNode} from 'react';
import {PageHeader} from '../components/ui/PageHeader';
import {RateCandidates} from '../components/RateCandidates';
import {termPluralTitle, termTitle} from '../config/terminology';
import {ApiClientError} from '../services/apiClient';
import {
  captureCommercialDraftingContext, commercialDraftingService, isCommercialDraftingContextCurrent,
  COMMERCIAL_CONTRACT_MODELS, ENGAGEMENT_MODELS,
  type CommercialDraftingContext, type CommercialWorkspace, type ContractDetail,
  retainerRoundingModes, type RetainerRounding, retainerOverageLabels, type RetainerOveragePolicy, retainerPolicyLabels, type RetainerCapacityPolicy, type RetainerPeriod, type ServiceDimension, type ServicePeriodCharge, type ContractModel, type EngagementModel, type CreateContractInput, type AppendContractVersionInput,
  type CreateEngagementInput, type CreatePurchaseOrderInput, type CreateMilestoneInput,
} from '../services/commercialDrafting';

type DraftKind = 'contract' | 'revision' | 'engagement' | 'purchaseOrder' | 'milestone';
type Draft = {
  kind: DraftKind; lease: number; contractId: string; expectedVersion: number; number: string; clientId: string;
  name: string; code: string; model: EngagementModel; startsOn: string; endsOn: string; effectiveFrom: string;
  retainerRounding?: RetainerRounding | null;
  retainerOveragePolicy?: RetainerOveragePolicy | null;
  retainerCapacityPolicy?: RetainerCapacityPolicy | null;
  servicePeriodCharges: ServicePeriodCharge[];
  serviceDimensions: ServiceDimension[];
  retainerPeriods: RetainerPeriod[];
  installments: {dueOn: string; amount: string}[];
  currency: string; value: string; budget: string; billingTerms: string; documents: {name: string; url: string}[];
  ownerId: string; contractVersionId: string; attributionId: string; warningThresholdPercent: string;
  engagementId: string; dueOn: string; amount: string; reason: string;
  termReviewPolicyId?: string; hadInstallmentSchedule?: boolean;
};
type DetailState = {sequence: number; id: string; status: 'loading' | 'ready' | 'error'; value?: ContractDetail};
type DraftAction = DraftKind | 'reload' | 'discard';
type WorkspaceState = {
  generation: number; context: CommercialDraftingContext | null; status: 'loading' | 'ready' | 'error' | 'blocked';
  workspace?: CommercialWorkspace; detail?: DetailState; draft?: Draft & {initial: Draft}; review?: {action: DraftAction; source?: DetailState};
  saving?: boolean; uncertain?: boolean;
  message?: string; saveError?: string;
  termProposal?:{contractId:string;id:string};
};
// Optional retainer selects can return null for an initially absent choice.
const draftValues = (draft: Draft) => JSON.stringify(draft, (_key, value) => value ?? undefined);
const needsReview = ({draft, saving, uncertain}: WorkspaceState) => {
  if (!draft) return false;
  // Drafts contain plain DTO fields. Compare after revision prefill, including nested schedules and links.
  const {initial, ...values} = draft;
  return saving || uncertain || draftValues(values) !== draftValues(initial);
};
const buttonClass = 'rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50';
const inputClass = 'mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2.5 text-sm text-heading focus-visible:outline focus-visible:outline-2 disabled:bg-slate-100';
const panelClass = 'min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6';
const moneyPattern = '(0|[1-9]\\d{0,13})(\\.\\d{1,4})?';
const modelLabel = (model: EngagementModel) => ({time_and_materials: 'Time and materials', fixed_fee: 'Fixed fee', milestone: 'Milestone based',
  retainer: 'Retainer', managed_service: 'Managed service', internal: 'Internal initiative', pre_sales: 'Pre-sales / non-billable'}[model]);
const blankDraft = (kind: DraftKind, lease: number): Draft => ({kind, lease, contractId: '', expectedVersion: 0, number: '', clientId: '', name: '', code: '',
  model: 'time_and_materials', startsOn: '', endsOn: '', effectiveFrom: '', currency: '', value: '', budget: '', billingTerms: '', installments: [], servicePeriodCharges: [], serviceDimensions: [], retainerPeriods: [], documents: [],
  ownerId: '', contractVersionId: '', attributionId: '', warningThresholdPercent: '', engagementId: '', dueOn: '', amount: '', reason: ''});
const safeError = (error: unknown, saving = false) => {
  const status = error instanceof ApiClientError ? error.status : 0;
  if ([401, 403].includes(status)) return 'Commercial drafting access could not be confirmed. Check your access, then reload.';
  if (saving && error instanceof ApiClientError && error.code === 'COMMERCIAL_INSTALLMENTS_INVALID')
    return 'Check the installment dates and amounts. Dates must fall within the contract in chronological order, and positive amounts must total the contract value.';
  if (saving && [400, 404, 422].includes(status)) return 'Draft not saved. Check the required fields, dates, decimal amounts and linked terms.';
  if (saving && status === 409) return 'Draft not saved because the latest server version or a linked record changed. Reload before retrying.';
  return saving ? 'Save outcome could not be confirmed. Keep this draft for reference and reload before trying again to avoid duplicates.'
    : 'Commercial drafting could not be loaded. Check your connection and try again.';
};
const Field = ({label, children}: {label: string; children: ReactNode; key?: string}) => {
  const id = useId();
  // Keep option text out of the label's accessible name. Every Field owns one
  // input, select or textarea and links it explicitly, including repeated links.
  return <div className="block min-w-0 text-sm font-semibold"><label htmlFor={id}>{label}</label>
    {isValidElement<{id?: string}>(children) ? cloneElement(children, {id}) : children}</div>;
};

type DraftingProps = {onLifecycleChange?: () => void};
export const CommercialDraftingWorkspace = ({onLifecycleChange}: DraftingProps) => {
  // An immediate history change can keep this route mounted across a confirmed exit.
  const [visit, setVisit] = useState(0);
  const discard = () => startTransition(() => setVisit(value => value + 1));
  return <Fragment key={visit}><DraftingEditor onDeparture={discard} onLifecycleChange={onLifecycleChange}/></Fragment>;
};

const DraftingEditor = ({onDeparture, onLifecycleChange}: DraftingProps & {onDeparture: () => void}) => {
  const indexId = useId();
  const sectionId = (section: CommercialSection) => commercialSectionId(indexId, section);
  const generation = useRef(0);
  const detailSequence = useRef(0);
  const draftLease = useRef(0);
  const editor = useRef<HTMLElement>(null);
  const mounted = useRef(false);
  const initial: WorkspaceState = {generation: 0, context: null, status: 'loading'};
  const [state, setState] = useState<WorkspaceState>(initial);
  const live = useRef(initial);
  useEffect(() => {
    editor.current?.focus({preventScroll:true});
    editor.current?.scrollIntoView({block:'start'});
  }, [state.draft?.lease]);
  const publish = (next: WorkspaceState) => { live.current = next; setState(next); };
  const current = (owner: WorkspaceState) => mounted.current && owner.generation === generation.current
    && Boolean(owner.context && isCommercialDraftingContextCurrent(owner.context));
  const block = () => {
    ++generation.current; ++detailSequence.current; ++draftLease.current;
    publish({generation: generation.current, context: null, status: 'blocked'});
  };
  const discardStale = (owner: WorkspaceState) => {
    if (current(owner)) return false;
    if (mounted.current && owner.generation === generation.current) block();
    return true;
  };
  const reloadForGeneration = (renderGeneration: number) => {
    const previous = live.current;
    if (!mounted.current || previous.generation !== renderGeneration || previous.saving) return;
    const request = ++generation.current;
    ++detailSequence.current; ++draftLease.current;
    const context = captureCommercialDraftingContext(() => mounted.current && request === generation.current);
    const owner: WorkspaceState = {generation: request, context, status: context ? 'loading' : 'blocked'};
    publish(owner);
    if (!context) return;
    void commercialDraftingService.getWorkspace(context).then(workspace => {
      if (!discardStale(owner)) publish({...owner, status: 'ready', workspace});
    }).catch(error => {
      if (!discardStale(owner)) publish({...owner, status: 'error', message: safeError(error)});
    });
  };
  useEffect(() => {
    const confirmExit = (event: BeforeUnloadEvent) => {
      const owner = live.current;
      if (!current(owner) || !needsReview(owner)) return;
      event.preventDefault();
      event.returnValue = true;
    };
    if (!state.draft) return;
    window.addEventListener('beforeunload', confirmExit);
    return () => window.removeEventListener('beforeunload', confirmExit);
  }, [state.draft?.lease]);
  useEffect(() => {
    mounted.current = true;
    const checkAccess = () => { const owner = live.current; if (owner.context && !isCommercialDraftingContextCurrent(owner.context)) block(); };
    const changed = () => block();
    window.addEventListener('workos:organization-scope-switch-requested', changed);
    window.addEventListener('workos:organization-scope-changed', checkAccess);
    window.addEventListener('storage', checkAccess);
    window.addEventListener('focus', checkAccess);
    reloadForGeneration(live.current.generation);
    return () => {
      mounted.current = false; ++generation.current; ++detailSequence.current; ++draftLease.current;
      window.removeEventListener('workos:organization-scope-switch-requested', changed);
      window.removeEventListener('workos:organization-scope-changed', checkAccess);
      window.removeEventListener('storage', checkAccess);
      window.removeEventListener('focus', checkAccess);
    };
  }, []);

  const inspect = (id: string) => {
    const owner = live.current;
    if (owner.generation !== state.generation || owner.review || owner.saving || discardStale(owner) || !owner.workspace?.contracts.some(contract => contract.id === id)) return;
    if (owner.detail?.id === id && owner.detail.status === 'loading') return;
    const sequence = ++detailSequence.current;
    const detail: DetailState = {id, sequence, status: 'loading'};
    publish({...owner, detail});
    void commercialDraftingService.getContract(id, owner.context).then(value => {
      if (discardStale(owner) || sequence !== detailSequence.current || live.current.detail?.id !== id) return;
      publish({...live.current, detail: {...detail, status: 'ready', value}});
    }).catch(error => {
      if (discardStale(owner) || sequence !== detailSequence.current || live.current.detail?.id !== id) return;
      if (error instanceof ApiClientError && [401, 403].includes(error.status)) { block(); return; }
      publish({...live.current, detail: {...detail, status: 'error'}});
    });
  };
  const startDraft = (kind: DraftKind) => {
    const owner = live.current;
    if (owner.generation !== state.generation || owner.saving || owner.uncertain || owner.status !== 'ready' || !owner.context?.canManage || discardStale(owner)) return;
    let draft = blankDraft(kind, ++draftLease.current);
    if (kind === 'revision') {
      const detail = owner.detail?.status === 'ready' ? owner.detail.value : undefined;
      const latest = detail?.versions.find(version => version.version === detail.latestVersion);
      if (!detail || !latest) return;
      draft = {...draft, ...latest, servicePeriodCharges: latest.servicePeriodCharges ?? [], serviceDimensions: latest.serviceDimensions ?? [], retainerPeriods: latest.retainerPeriods ?? [], installments: latest.installments ?? [], documents: latest.documents.map(document => ({...document})), contractId: detail.id,
        number: detail.number, clientId: detail.clientId, expectedVersion: detail.latestVersion, effectiveFrom: '',
        termReviewPolicyId: detail.termReviewPolicyId, hadInstallmentSchedule: Boolean(latest.installments?.length)};
    }
    publish({...owner, draft: {...draft, initial: draft}, uncertain: false, message: undefined, saveError: undefined});
  };
  const edit = (patch: Partial<Draft>) => {
    const owner = live.current;
    if (owner.generation !== state.generation || owner.draft?.lease !== state.draft?.lease || !owner.draft || owner.review || owner.saving || owner.uncertain || discardStale(owner)) return;
    publish({...owner, draft: {...owner.draft, ...patch}, saveError: undefined});
  };
  const chooseContract = (id: string) => {
    const owner = live.current;
    if (owner.generation !== state.generation || owner.draft?.lease !== state.draft?.lease || owner.review || owner.saving || owner.uncertain || discardStale(owner)) return;
    const contract = owner.workspace?.contracts.find(item => item.id === id);
    edit({contractId: id, contractVersionId: contract?.terms.id || '', clientId: contract?.clientId || '',
      ...(contract ? {currency: contract.terms.currency, startsOn: contract.terms.effectiveFrom, endsOn: contract.terms.endsOn} : {})});
    if (contract) inspect(id);
  };
  const chooseVersion = (id: string) => {
    const owner = live.current;
    const terms = owner.detail?.status === 'ready' && owner.detail.id === owner.draft?.contractId
      ? owner.detail.value?.versions.find(version => version.id === id)
      : owner.workspace?.contracts.find(contract => contract.id === owner.draft?.contractId)?.terms;
    if (terms?.id !== id) return;
    edit({contractVersionId: id, currency: terms.currency, startsOn: terms.effectiveFrom, endsOn: terms.endsOn});
  };
  const closeDraft = () => {
    const owner = live.current;
    if (owner.generation !== state.generation || owner.draft?.lease !== state.draft?.lease || owner.saving || discardStale(owner)) return;
    ++draftLease.current;
    publish({...owner, draft: undefined, saveError: undefined,
      message: owner.uncertain ? 'Draft discarded. Reload server records before creating another draft; the previous save outcome still needs reconciliation.' : owner.message});
  };
  const applyAction = (action: DraftAction) => {
    if (action === 'reload') reloadForGeneration(state.generation);
    else if (action === 'discard') closeDraft();
    else startDraft(action);
  };
  const requestAction = (action: DraftAction) => {
    const owner = live.current;
    if (owner.generation !== state.generation || owner.draft?.lease !== state.draft?.lease || owner.saving || owner.review) return;
    if (owner.draft && discardStale(owner)) return;
    if (owner.uncertain && action !== 'reload' && action !== 'discard') return;
    if (action === 'revision' && owner.detail !== state.detail) return;
    if (!needsReview(owner)) return applyAction(action);
    publish({...owner, review: {action, source: action === 'revision' ? owner.detail : undefined}});
  };
  const resolveReview = (discard: boolean) => {
    const owner = live.current;
    const review = owner.review;
    if (!review || review !== state.review || discardStale(owner)) return;
    if (discard && review.action === 'revision' && review.source !== owner.detail) {
      publish({...owner, review: undefined, message: 'Contract details changed. Check the latest terms before switching drafts.'});
      return;
    }
    publish({...owner, review: undefined});
    if (discard) applyAction(review.action);
  };
  const refreshAfterPublish = () => {
    const owner = live.current;
    if (owner.generation !== state.generation || discardStale(owner)) return;
    if (!owner.draft) return reloadForGeneration(owner.generation);
    publish({...owner, message: 'Contract revision published. Reload server records after finishing your draft.'});
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const owner = live.current;
    if (owner.generation !== state.generation || owner.draft?.lease !== state.draft?.lease || !owner.draft || owner.review || owner.saving || owner.uncertain
      || owner.status !== 'ready' || !owner.context?.canManage || discardStale(owner)) return;
    const draft = owner.draft;
    publish({...owner, saving: true, message: undefined, saveError: undefined});
    const hadSchedule = draft.kind === 'revision' && draft.hadInstallmentSchedule;
    const includeSchedule = draft.model === 'fixed_fee' && (draft.installments.length > 0 || hadSchedule);
    const terms = {name: draft.name, model: draft.model as ContractModel, startsOn: draft.startsOn, endsOn: draft.endsOn,
      effectiveFrom: draft.effectiveFrom, currency: draft.currency, value: draft.value, billingTerms: draft.billingTerms,
      ...(draft.model === 'managed_service' ? {serviceDimensions:draft.serviceDimensions,servicePeriodCharges:draft.servicePeriodCharges} : {}),
      ...(draft.model === 'retainer' ? {retainerPeriods: draft.retainerPeriods, retainerCapacityPolicy:draft.retainerCapacityPolicy,retainerOveragePolicy:draft.retainerOveragePolicy,retainerRounding:draft.retainerRounding} : {}),
      ...(includeSchedule ? {installments: draft.installments} : {}),
      documents: draft.documents.map(document => ({...document})), reason: draft.reason};
    try {
      let savedContract: ContractDetail | undefined;
      if (draft.kind === 'contract') savedContract = await commercialDraftingService.createContract({...terms, number: draft.number, clientId: draft.clientId} satisfies CreateContractInput, owner.context);
      if (draft.kind === 'revision') {
        const revision = {...terms, expectedVersion: draft.expectedVersion} satisfies AppendContractVersionInput;
        const policyId = draft.termReviewPolicyId;
        if (policyId) {
          const proposal = await commercialDraftingService.saveContractTermReview(draft.contractId, revision, crypto.randomUUID(), policyId, owner.context);
          if (discardStale(owner)) return;
          ++draftLease.current;
          publish({...owner, draft: undefined, saving: false, uncertain: false,
            message: 'Contract term proposal saved. Load reviews to submit it.', termProposal: {contractId: draft.contractId, id: proposal.id}});
          return;
        }
        savedContract = await commercialDraftingService.appendContractVersion(draft.contractId, revision, owner.context);
      }
      if (draft.kind === 'engagement') {
        const internal = ['internal', 'pre_sales'].includes(draft.model);
        await commercialDraftingService.createEngagement({code: draft.code, name: draft.name, model: draft.model, ownerId: draft.ownerId,
          startsOn: draft.startsOn, endsOn: draft.endsOn, currency: draft.currency, budget: draft.budget, reason: draft.reason,
          contractId: internal ? null : draft.contractId, contractVersionId: internal ? null : draft.contractVersionId,
          clientId: internal ? null : draft.clientId, attributionId: internal ? draft.attributionId : null} satisfies CreateEngagementInput, owner.context);
      }
      if (draft.kind === 'purchaseOrder') await commercialDraftingService.createPurchaseOrder({contractId: draft.contractId, contractVersionId: draft.contractVersionId,
        number: draft.number, value: draft.value, currency: draft.currency, startsOn: draft.startsOn, endsOn: draft.endsOn,
        warningThresholdPercent: draft.warningThresholdPercent, reason: draft.reason} satisfies CreatePurchaseOrderInput, owner.context);
      if (draft.kind === 'milestone') await commercialDraftingService.createMilestone({engagementId: draft.engagementId, code: draft.code, name: draft.name,
        dueOn: draft.dueOn, amount: draft.amount, currency: draft.currency, reason: draft.reason} satisfies CreateMilestoneInput, owner.context);
      if (discardStale(owner)) return;
      ++draftLease.current;
      const sequence = ++detailSequence.current;
      const success: WorkspaceState = {...owner, draft: undefined, saving: false, uncertain: false, message: 'Draft saved. Refreshing server records…',
        detail: savedContract ? {id: savedContract.id, sequence, status: 'ready', value: savedContract} : owner.detail};
      // A confirmed save is never retried implicitly, even if the refresh fails.
      publish({...success, status: 'loading', workspace: undefined});
      if (savedContract || draft.kind === 'engagement') onLifecycleChange?.();
      try {
        const workspace = await commercialDraftingService.getWorkspace(owner.context);
        if (!discardStale(owner)) publish({...success, status: 'ready', workspace, message: 'Draft saved. Server records refreshed.'});
      } catch {
        if (!discardStale(owner)) publish({...success, status: 'error', workspace: undefined, message: 'Draft saved, but records could not be refreshed. Reload to see current server records.'});
      }
    } catch (error) {
      if (discardStale(owner)) return;
      const status = error instanceof ApiClientError ? error.status : 0;
      if ([401, 403].includes(status)) { block(); return; }
      const retryable = [400, 404, 422].includes(status);
      publish({...owner, saving: false, uncertain: !retryable, saveError: safeError(error, true)});
    }
  };

  const owned = Boolean(state.context && current(state));
  const workspace = owned && state.status === 'ready' ? state.workspace : undefined;
  const canViewMilestones = hasRatePermission('commercial.milestone_billing.view');
  const invoiceEngagements = workspace?.engagements.filter(e =>
    e.model === 'time_and_materials' || (e.model === 'milestone' && canViewMilestones)
  ) ?? [];
  const draftEngagements=[...invoiceEngagements,...(workspace?.engagements.filter(e=>(e.model==='managed_service' && state.context?.canIssueServiceUnits) || (e.model==='fixed_fee' && state.context?.canIssueInstallment) || (e.model==='retainer' && hasRatePermission('commercial.retainer_eligibility.issue')))??[])];
  const periodOnlyEngagements=(workspace?.engagements??[]).filter(e=>e.model==='managed_service' && state.context?.canIssuePeriods && !state.context?.canIssueServiceUnits);
  const deliveryChoices=[...draftEngagements,...periodOnlyEngagements].map(e=>({id:e.id,label:e.name}));
  const installmentChoices = canReadChargeReport('fixed-fee')
    ? (workspace?.engagements ?? []).filter(e => e.model === 'fixed_fee').map(e => ({id:e.id,label:e.name,source:'fixed-fee' as const}))
    : [];
  const retainerChoices = canReadChargeReport('retainer')
    ? (workspace?.engagements ?? []).filter(e => e.model === 'retainer').map(e => ({id:e.id,label:e.name,source:'retainer' as const}))
    : [];
  const serviceChoices=(workspace?.engagements ?? []).filter(e=>e.model==='managed_service').flatMap(e=>[
    ...(canReadChargeReport('service-units')?[{id:e.id,selectionId:'units/'+e.id,label:e.name+' (units)',source:'service-units' as const}]:[]),
    ...(canReadChargeReport('service-periods')?[{id:e.id,selectionId:'periods/'+e.id,label:e.name+' (periods)',source:'service-periods' as const}]:[]),
  ]);
  const invoiceChoices = invoiceEngagements.map(e => ({ id: e.id, label: e.name }));
  const draft = workspace && state.context?.canManage ? state.draft : undefined;
  const detail = workspace ? state.detail : undefined;
  const canManage = Boolean(owned && state.context?.canManage);
  const engagementTitle = termTitle('engagement');
  const engagementPlural = termPluralTitle('engagement');
  const draftTitle = (kind: DraftKind, number?: string) => ({contract: 'New contract / SOW', revision: `Append revision to ${number}`, engagement: `New ${engagementTitle.toLowerCase()}`,
    purchaseOrder: 'New purchase order', milestone: 'New draft milestone'}[kind]);
  const title = draft ? draftTitle(draft.kind, draft.number) : '';
  const action = draft && state.review?.action;
  const internal = draft && ['internal', 'pre_sales'].includes(draft.model);
  const selectedContract = workspace?.contracts.find(contract => contract.id === draft?.contractId);
  const versionChoices = detail?.status === 'ready' && detail.id === draft?.contractId ? detail.value!.versions
    : selectedContract ? [selectedContract.terms] : [];
  const textInput = (key: keyof Draft, label: string, options: {required?: boolean; type?: string; pattern?: string; maxLength?: number; disabled?: boolean} = {}) =>
    <Field label={label}><input className={inputClass} required={options.required !== false} type={options.type || 'text'} pattern={options.pattern}
      maxLength={options.maxLength || 200} disabled={options.disabled} value={String(draft?.[key] ?? '')} onChange={event => edit({[key]: event.target.value})} /></Field>;
  const selectContract = <>
    <Field label="Contract / SOW"><select className={inputClass} required value={draft?.contractId || ''} onChange={event => chooseContract(event.target.value)}>
      <option value="">Select contract</option>{workspace?.contracts.filter(contract => draft?.kind !== 'engagement' || contract.terms.model === draft.model)
        .map(contract => <option key={contract.id} value={contract.id}>{contract.number} · {contract.terms.name}</option>)}
    </select></Field>
    <Field label="Pinned contract version"><select className={inputClass} required value={draft?.contractVersionId || ''} onChange={event => chooseVersion(event.target.value)}>
      <option value="">Select saved version</option>{versionChoices.map(version => <option key={version.id} value={version.id}>Version {version.version} · effective {version.effectiveFrom} · {modelLabel(version.model)}</option>)}
    </select></Field>
    <p className="text-sm text-slate-600 md:col-span-2">Select an immutable saved version. Dates, model, client and currency are validated by the server. Inspect the contract below to review all returned versions.</p>
  </>;

  return <div className="mx-auto max-w-7xl pb-12">
    {canManage && <WorkspaceDepartureReview enabled={Boolean(draft && needsReview(state))} title="Leave commercial drafting?"
      reviewOpen={Boolean(action)} stayLabel={state.saving || state.uncertain ? 'Stay here' : 'Keep editing'}
      isCurrent={() => !discardStale(state) && live.current.draft?.lease === draft?.lease && needsReview(live.current)}
      onDiscard={() => {
        ++generation.current;
        onDeparture();
      }}>
      <p>Leaving will discard the local copy of this commercial draft. You can’t undo this.</p>
      {state.saving && <p className="rounded-lg bg-amber-50 p-3 text-amber-950">A save is in progress. Leaving won’t cancel it. Check the server records before trying again.</p>}
      {state.uncertain && <p className="rounded-lg bg-amber-50 p-3 text-amber-950">The last save needs review. Check the server records before trying again.</p>}
    </WorkspaceDepartureReview>}
    {action && <CommercialDraftReview reload={action === 'reload'} uncertain={Boolean(state.uncertain)}
      destination={action === 'reload' || action === 'discard' ? undefined : draftTitle(action, state.review?.source?.value?.number)}
      onKeep={() => resolveReview(false)} onDiscard={() => resolveReview(true)}/>}
    <PageHeader title="Commercial drafting" subtitle={`Confidential contract terms, ${engagementPlural.toLowerCase()}, purchase orders and draft milestones.`}
      breadcrumb={['Delivery', 'Commercial drafting']}
      actions={<button type="button" className={buttonClass+' min-h-11 bg-white text-heading'}
        onClick={() => requestAction('reload')} disabled={Boolean(owned && (state.saving || state.status === 'loading'))}>
        {state.status === 'error' ? 'Retry workspace' : 'Reload workspace'}
      </button>} />
    {(!owned && state.status !== 'loading') && <p role="alert" className="mb-5 rounded-xl border border-amber-300 bg-amber-50 p-4">Scope or access changed. Content and draft cleared. Reload with commercial-view access and a selected organization and legal entity. A submitted save may still complete in its original scope.</p>}
    {owned && state.status === 'loading' && <p role="status" className="mb-5">{state.message || 'Loading commercial drafting…'}</p>}
    {owned && state.message && state.status !== 'loading' && <p role={state.status === 'error' ? 'alert' : 'status'} className="mb-5 rounded-xl border border-slate-300 p-4">{state.message}</p>}
    {workspace && <>
      {!canManage && <p className="mb-4 rounded-xl border border-border-light bg-white p-3 text-sm">Read-only commercial access. Creating a draft requires permission to manage contracts.</p>}
      {canManage && <div className="mb-4 grid grid-cols-2 gap-2 md:flex md:flex-wrap [&_button]:min-h-11 [&_button]:cursor-pointer [&_button]:disabled:cursor-not-allowed [&_button:not(:first-child)]:bg-white [&_button:not(:first-child)]:text-heading" aria-label="Create commercial drafts">
        <button type="button" className={buttonClass+' bg-heading text-white'} disabled={state.saving || state.uncertain} onClick={() => requestAction('contract')}>New contract / SOW</button>
        <button type="button" className={buttonClass} disabled={state.saving || state.uncertain} onClick={() => requestAction('engagement')}>New {engagementTitle.toLowerCase()}</button>
        <button type="button" className={buttonClass} disabled={state.saving || state.uncertain} onClick={() => requestAction('purchaseOrder')}>New purchase order</button>
        <button type="button" className={buttonClass} disabled={state.saving || state.uncertain} onClick={() => requestAction('milestone')}>New draft milestone</button>
      </div>}
      <CommercialSectionIndex prefix={indexId} workspace={workspace} editing={!!draft} />
      {draft && <section ref={editor} id={sectionId('editor')} tabIndex={-1} className={`${panelClass} mb-6`} aria-label="Commercial draft editor">
        <h2 className="mb-4 text-lg font-bold">{title}</h2>
        {state.saveError && <p role="alert" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3">{state.saveError}</p>}
        {draft.kind === 'revision' && <p className="mb-4 text-sm">Source version {draft.expectedVersion}. Choose a future effective date after the latest version and within the coverage dates. {draft.termReviewPolicyId && 'Save this proposal for staged review before publication.'}</p>}
        <form onSubmit={save} aria-label={title}>
          <fieldset disabled={state.saving || state.uncertain}>
            <legend className="sr-only">Draft fields</legend>
            <div className="grid min-w-0 gap-4 md:grid-cols-2">
              {(draft.kind === 'contract' || draft.kind === 'revision') && <>
                {draft.kind === 'contract' && <>{textInput('number', 'Contract / SOW number', {pattern: '[A-Z0-9]([A-Z0-9_]|-){0,79}', maxLength: 80})}
                  <CommercialChoiceField key={draft.lease} label="Client" kind="clients" context={state.context}
                    choices={workspace.choices.clients} truncated={workspace.limits.truncated.clients} inputClass={inputClass}
                    value={draft.clientId} onChange={clientId => edit({clientId})} /></>}
                {textInput('name', 'Contract name')}
                <Field label="Commercial model"><select className={inputClass} disabled={draft.kind === 'revision'} value={draft.model} onChange={event => edit({model: event.target.value as ContractModel})}>
                  {COMMERCIAL_CONTRACT_MODELS.map(model => <option key={model} value={model}>{modelLabel(model)}</option>)}</select></Field>
                {textInput('startsOn', 'Starts on', {type: 'date'})}{textInput('endsOn', 'Ends on', {type: 'date'})}
                {textInput('effectiveFrom', 'Terms effective from', {type: 'date'})}{textInput('currency', 'Currency (ISO code)', {pattern: '[A-Z]{3}', maxLength: 3, disabled: draft.kind === 'revision'})}
                {textInput('value', 'Contract value (decimal)', {pattern: moneyPattern, maxLength: 19})}
                {draft.model === 'managed_service' && <fieldset className="min-w-0 md:col-span-2">
                  <legend>Service quantity dimensions</legend>
                  {draft.serviceDimensions.map((unit,index)=><div key={index} className="grid gap-2 md:grid-cols-3">
                    {(['code','label'] as const).map(key=><Field key={key} label={`Unit ${index+1} ${key}`}><input className={inputClass} required maxLength={key==='code'?40:80}
                      value={unit[key]} onChange={e=>edit({serviceDimensions:draft.serviceDimensions.map((row,n)=>n===index?{...row,[key]:e.target.value}:row)})}/></Field>)}
                    <Field label={`Unit ${index+1} decimal places`}><select className={inputClass} value={unit.precision}
                      onChange={e=>edit({serviceDimensions:draft.serviceDimensions.map((row,n)=>n===index?{...row,precision:Number(e.target.value)}:row)})}>
                      {[0,1,2,3,4].map(n=><option key={n} value={n}>{n}</option>)}</select></Field>
                    <Field label={`Unit ${index+1} price (contract currency, optional)`}><input className={inputClass} inputMode="decimal"
                      value={unit.unitPrice??''} onChange={e=>edit({serviceDimensions:draft.serviceDimensions.map((row,n)=>n===index?{...row,unitPrice:e.target.value || undefined}:row)})}/></Field>
                    <Field label={`Unit ${index+1} billing terms`}><select className={inputClass} value={unit.billingPrecision??''}
                      onChange={e=>edit({serviceDimensions:draft.serviceDimensions.map((row,n)=>n===index?{...row,billingPrecision:e.target.value===''?undefined:Number(e.target.value)}:row)})}>
                      <option value="">No accepted-unit billing</option>{[0,1,2,3,4].map(n=><option key={n} value={n}>Bill accepted units · round half up to {n} decimals</option>)}</select></Field>
                    <button type="button" className={buttonClass} onClick={()=>edit({serviceDimensions:draft.serviceDimensions.filter((_,n)=>n!==index)})}>Remove unit {index+1}</button>
                  </div>)}
                  <button type="button" className={buttonClass} disabled={draft.serviceDimensions.length>=50}
                    onClick={()=>edit({serviceDimensions:[...draft.serviceDimensions,{code:'',label:'',precision:0}]})}>Add service unit</button>
                </fieldset>}
                {draft.model === 'managed_service' && <fieldset className="min-w-0 md:col-span-2">
                  <legend>Fixed-period service charges</legend>
                  {draft.servicePeriodCharges.map((term,index)=><div key={index} className="grid gap-2 md:grid-cols-3">
                    {(['startsOn','endsOn','amount'] as const).map(key=><Field key={key} label={`Charge ${index+1} ${{startsOn:'start date',endsOn:'end date',amount:'amount'}[key]}`}>
                      <input type={key==='amount'?'text':'date'} className={inputClass} value={term[key]}
                        onChange={e=>edit({servicePeriodCharges:draft.servicePeriodCharges.map((row,n)=>n===index?{...row,[key]:e.target.value}:row)})}/>
                    </Field>)}
                    <button type="button" className={buttonClass} onClick={()=>edit({servicePeriodCharges:draft.servicePeriodCharges.filter((_,n)=>n!==index)})}>Remove charge {index+1}</button>
                  </div>)}
                  <button type="button" className={buttonClass} disabled={draft.servicePeriodCharges.length>=120}
                    onClick={()=>edit({servicePeriodCharges:[...draft.servicePeriodCharges,{startsOn:'',endsOn:'',amount:''}]})}>Add fixed-period charge</button>
                </fieldset>}
                {draft.model === 'retainer' && <fieldset className="min-w-0 md:col-span-2">
                  <legend>Retainer service periods</legend>
                  <Field label="Period price rounding"><select className={inputClass} value={draft.retainerRounding ? `${draft.retainerRounding.mode}:${draft.retainerRounding.precision}` : ''}
                    onChange={e=>{const [mode,precision]=e.target.value.split(':');edit({retainerRounding:mode ? {mode:mode as RetainerRounding['mode'],precision:Number(precision)} : null});}}>
                    <option value="">Rounding unspecified</option>
                    {Object.entries(retainerRoundingModes).map(([mode,label])=><optgroup key={mode} label={label}>
                      {[0,1,2,3,4].map(n=><option key={n} value={mode+':'+n}>{label} · {n} decimal places</option>)}</optgroup>)}
                  </select></Field>
                  <Field label="Excess-hour pricing"><select className={inputClass} value={draft.retainerOveragePolicy ?? ''}
                    onChange={e=>edit({retainerOveragePolicy:(e.target.value || null) as RetainerOveragePolicy | null})}>
                    <option value="">Pricing unspecified</option>
                    {Object.entries(retainerOverageLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
                  </select></Field>
                  <Field label="Capacity consumption and unused hours"><select className={inputClass} value={draft.retainerCapacityPolicy ?? ''}
                    onChange={e=>edit({retainerCapacityPolicy:(e.target.value || null) as RetainerCapacityPolicy | null})}>
                    <option value="">Policy unspecified</option>
                    {Object.entries(retainerPolicyLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
                  </select></Field>
                  {draft.retainerPeriods.map((period, i) => <div key={i} className="grid gap-2 md:grid-cols-2">
                    {([['startsOn', 'start date'], ['endsOn', 'end date'], ['includedHours', 'included hours'], ['baseFee', 'base fee']] as const).map(([key,label]) =>
                      <Field key={key} label={`Period ${i+1} ${label}`}><input className={inputClass} required
                        type={key === 'startsOn' || key === 'endsOn' ? 'date' : 'text'} value={period[key]}
                        onChange={e => edit({retainerPeriods: draft.retainerPeriods.map((p,n) => n === i ? {...p,[key]:e.target.value} : p)})} /></Field>)}
                    <button type="button" className={buttonClass} onClick={() => edit({retainerPeriods: draft.retainerPeriods.filter((_,n) => n !== i)})}>Remove period {i+1}</button>
                  </div>)}
                  <button type="button" className={buttonClass} disabled={draft.retainerPeriods.length >= 120}
                    onClick={() => edit({retainerPeriods: [...draft.retainerPeriods,{startsOn:'',endsOn:'',includedHours:'',baseFee:''}]})}>Add retainer period</button>
                </fieldset>}
                {draft.model === 'fixed_fee' && <fieldset className="min-w-0 md:col-span-2">
                  <legend className="text-sm font-semibold">Fixed-fee billing schedule</legend>
                  <p className="text-sm">Enter installments in date order. Their total must equal the contract value in {draft.currency || 'contract currency'}.</p>
                  {draft.installments.map((row, index) => <div key={index} className="mt-2 grid gap-2 md:grid-cols-[1fr_1fr_auto]">
                    <Field label={`Installment ${index + 1} due date`}><input type="date" required className={inputClass} value={row.dueOn}
                      onChange={e => edit({installments: draft.installments.map((x,i) => i === index ? {...x,dueOn:e.target.value} : x)})} /></Field>
                    <Field label={`Installment ${index + 1} amount`}><input inputMode="decimal" required className={inputClass} value={row.amount}
                      onChange={e => edit({installments: draft.installments.map((x,i) => i === index ? {...x,amount:e.target.value} : x)})} /></Field>
                    <button type="button" className={buttonClass} onClick={() => edit({installments:draft.installments.filter((_,i) => i !== index)})}>Remove installment {index + 1}</button>
                  </div>)}
                  <button type="button" className={buttonClass} disabled={draft.installments.length >= 120}
                    onClick={() => edit({installments:[...draft.installments,{dueOn:'',amount:''}]})}>Add installment</button>
                </fieldset>}
                <Field label="Billing terms"><textarea className={inputClass} required maxLength={4000} value={draft.billingTerms} onChange={event => edit({billingTerms: event.target.value})} /></Field>
                <div className="min-w-0 md:col-span-2"><h3 className="text-sm font-semibold">Document link metadata (optional)</h3>
                  {draft.documents.map((document, index) => <div key={index} className="mt-3 grid min-w-0 gap-3 md:grid-cols-[1fr_2fr_auto]">
                    <Field label={`Document ${index + 1} name`}><input className={inputClass} required maxLength={200} value={document.name} onChange={event => edit({documents: draft.documents.map((item, itemIndex) => itemIndex === index ? {...item, name: event.target.value} : item)})} /></Field>
                    <Field label={`Document ${index + 1} URL`}><input className={inputClass} required type="url" pattern="https:/{2}.+" maxLength={2048} value={document.url} onChange={event => edit({documents: draft.documents.map((item, itemIndex) => itemIndex === index ? {...item, url: event.target.value} : item)})} /></Field>
                    <button className={`${buttonClass} self-end`} type="button" onClick={() => edit({documents: draft.documents.filter((_, itemIndex) => itemIndex !== index)})}>Remove document {index + 1}</button>
                  </div>)}
                  <button className={`${buttonClass} mt-3`} type="button" disabled={draft.documents.length >= 10} onClick={() => edit({documents: [...draft.documents, {name: '', url: ''}]})}>Add document link</button>
                  <p className="mt-2 text-xs text-slate-600">HTTPS links only, maximum 10. No file upload. Do not include access tokens or credentials in URLs.</p>
                </div>
              </>}
              {draft.kind === 'engagement' && <>
                {textInput('code', `${engagementTitle} code`, {pattern: '[A-Z0-9]([A-Z0-9_]|-){0,79}', maxLength: 80})}{textInput('name', `${engagementTitle} name`)}
                <Field label="Commercial model"><select className={inputClass} value={draft.model} onChange={event => edit({model: event.target.value as EngagementModel, contractId: '', contractVersionId: '', clientId: '', attributionId: '', currency: '', startsOn: '', endsOn: ''})}>
                  {ENGAGEMENT_MODELS.map(model => <option key={model} value={model}>{modelLabel(model)}</option>)}</select></Field>
                <CommercialChoiceField key={draft.lease} label={`${engagementTitle} owner`} kind="owners" context={state.context}
                    choices={workspace.choices.owners} truncated={workspace.limits.truncated.owners} inputClass={inputClass}
                    value={draft.ownerId} onChange={ownerId => edit({ownerId})} />
                {!internal ? selectContract : <><Field label="Business-unit / cost-centre attribution"><select className={inputClass} required value={draft.attributionId} onChange={event => edit({attributionId: event.target.value})}><option value="">Select attribution</option>
                  {workspace.choices.attributions.map(attribution => <option key={attribution.id} value={attribution.id}>{attribution.name} ({attribution.code})</option>)}</select></Field>
                  <p className="self-end text-sm text-slate-600">Internal and pre-sales drafts are non-billable and have no client or contract linkage.</p></>}
                {textInput('startsOn', 'Starts on', {type: 'date'})}{textInput('endsOn', 'Ends on', {type: 'date'})}
                {textInput('currency', 'Currency (ISO code)', {pattern: '[A-Z]{3}', maxLength: 3, disabled: !internal})}
                {textInput('budget', 'Budget (decimal)', {pattern: moneyPattern, maxLength: 19})}
              </>}
              {draft.kind === 'purchaseOrder' && <>
                {selectContract}{textInput('number', 'Purchase order number', {pattern: '[A-Z0-9]([A-Z0-9_]|-){0,79}', maxLength: 80})}{textInput('value', 'Purchase order value (decimal)', {pattern: moneyPattern, maxLength: 19})}
                {textInput('currency', 'Currency (pinned terms)', {disabled: true})}{textInput('warningThresholdPercent', 'Warning threshold percent (0–100)', {pattern: '\\d{1,3}(\\.\\d{1,2})?', maxLength: 6})}
                {textInput('startsOn', 'Starts on', {type: 'date'})}{textInput('endsOn', 'Ends on', {type: 'date'})}
              </>}
              {draft.kind === 'milestone' && <>
                <Field label={engagementTitle}><select className={inputClass} required value={draft.engagementId} onChange={event => {
                  const engagement = workspace.engagements.find(item => item.id === event.target.value);
                  edit({engagementId: event.target.value, currency: engagement?.currency || ''});
                }}><option value="">Select {engagementTitle.toLowerCase()}</option>{workspace.engagements.map(engagement => <option key={engagement.id} value={engagement.id}>{engagement.code} · {engagement.name}</option>)}</select></Field>
                {textInput('code', 'Milestone code', {pattern: '[A-Z0-9]([A-Z0-9_]|-){0,79}', maxLength: 80})}{textInput('name', 'Milestone name')}{textInput('dueOn', 'Due on', {type: 'date'})}
                {textInput('amount', 'Milestone amount (decimal)', {pattern: moneyPattern, maxLength: 19})}{textInput('currency', 'Currency (linked terms)', {disabled: true})}
                <p className="text-sm text-slate-600 md:col-span-2">Saved milestones remain Draft and are not accepted or billing eligible.</p>
              </>}
              <div className="md:col-span-2"><Field label="Reason for creation / revision"><textarea className={inputClass} required minLength={3} maxLength={1000} value={draft.reason} onChange={event => edit({reason: event.target.value})} /></Field></div>
            </div>
            <p className="mt-4 text-xs text-slate-600">Amounts are entered and sent as decimal strings with up to 14 whole digits and 4 decimal places. No browser financial totals are calculated.</p>
            <button className={`${buttonClass} mt-4 bg-primary text-white`} type="submit">{state.saving ? 'Saving draft…' : draft.kind === 'revision' ? (draft.termReviewPolicyId ? 'Save contract term proposal' : 'Append contract revision') : 'Save draft'}</button>
          </fieldset>
          <button className={`${buttonClass} mt-3 sm:ml-3`} type="button" disabled={state.saving} onClick={() => requestAction('discard')}>Discard draft</button>
        </form>
      </section>}
      <div className="grid min-w-0 gap-6 lg:grid-cols-2">
        <section id={sectionId('contracts')} tabIndex={-1} className={panelClass} aria-label="Contracts and SOWs"><h2 className="mb-4 text-lg font-bold">Contracts / SOWs ({workspace.contracts.length})</h2>
          {state.context?.canInspectRetainerRisks && <div key={state.generation}><RetainerRiskRegister context={state.context}/></div>}
          <div key={'directory-'+state.generation} id={sectionId('contracts')+'-directory'}>
            <ContractDirectory contracts={workspace.contracts} asOf={workspace.asOf}
              historyId={sectionId('history')} activeId={detail?.id} loading={detail?.status === 'loading'}
              saving={state.saving} modelLabel={modelLabel} onInspect={id => {
                inspect(id);
                const history = document.getElementById(sectionId('history'));
                history?.focus({preventScroll:true});
                history?.scrollIntoView({block:'start'});
              }}/>
          </div>
        </section>
        <section id={sectionId('history')} tabIndex={-1} className={panelClass} aria-label="Contract version history"><h2 className="mb-4 text-lg font-bold">Immutable contract version history</h2>
          {detail && <button type="button" className={`${buttonClass} mb-4 min-h-11`} onClick={() => {
            const list = document.getElementById(sectionId('contracts')+'-directory');
            const target = list?.querySelector<HTMLElement>('button[aria-current="true"]:enabled')
              ?? list?.querySelector<HTMLInputElement>('input[type="search"]') ?? list;
            target?.focus({preventScroll:true});
            target?.scrollIntoView({block:'center'});
          }}>Back to contracts</button>}
          {!detail && <p>Select a contract to load its saved versions and full billing terms.</p>}
          {detail?.status === 'loading' && <p role="status">Loading contract versions…</p>}
          {detail?.status === 'error' && <><p role="alert">Contract versions could not be loaded. No version history is being shown.</p><button type="button" className={`${buttonClass} mt-3`} onClick={() => inspect(detail.id)}>Retry contract versions</button></>}
          {detail?.status === 'ready' && detail.value && <>
            <h3 className="mb-3 break-words font-bold">{detail.value.number}</h3>
            {canManage && <button type="button" className={`${buttonClass} mb-4`} disabled={state.saving || state.uncertain} onClick={() => requestAction('revision')}>Append effective revision</button>}
            {state.context && <ContractTermReviewPanel key={state.generation+'-'+detail.id} contractId={detail.id} context={state.context}
              savedId={state.termProposal?.contractId===detail.id ? state.termProposal.id : undefined} onPublish={refreshAfterPublish} onPolicy={id=>{
                const owner=live.current;
                if (current(owner) && owner.generation===state.generation && owner.detail?.id===detail.id && owner.detail.value) {
                  publish({...owner,detail:{...owner.detail,value:{...owner.detail.value,termReviewPolicyId:id??undefined}}});
                }
              }}/>}
            <ol className="space-y-4">{[...detail.value.versions].sort((a, b) => b.version - a.version).map(version => <li key={state.generation+'-'+version.id} className="min-w-0 rounded-xl border border-slate-200 p-4">
              <h4 className="break-words font-bold">Version {version.version} · {version.name}</h4>
              <p className="mt-2 text-sm">Effective {version.effectiveFrom}. Coverage {version.startsOn} to {version.endsOn}. {modelLabel(version.model)}.</p>
              <p className="mt-1 text-sm">{version.currency} {version.value}</p>
              {version.servicePeriodCharges?.length ? <div><h4>Fixed-period service charges</h4>
                <ul>{version.servicePeriodCharges.map(term=><li key={term.startsOn}>{term.startsOn} to {term.endsOn} · {version.currency} {term.amount}</li>)}</ul></div> : null}
              {version.servicePeriodCharges?.length && state.context ? <div key={state.context.identityKey+version.id}><ServicePeriodReview engagements={workspace.engagements.filter(e=>e.contractId===detail.id && e.model==='managed_service')} contractId={detail.id} version={version} context={state.context} today={workspace.asOf}/></div> : null}
              {version.serviceDimensions?.length ? <div><h4>Service quantity dimensions</h4>
                <ul>{version.serviceDimensions.map(unit=><li key={unit.code}>{unit.label} · {unit.code} · {unit.precision} decimal places{unit.unitPrice!==undefined && ` · ${version.currency} ${unit.unitPrice} per unit`}{unit.billingPrecision!==undefined && ` · billing rounds to ${unit.billingPrecision} decimals`}</li>)}</ul></div> : null}
              {version.serviceDimensions?.length && state.context ? <ServiceUnitCapture
                engagements={workspace.engagements.filter(e=>e.contractId===detail.id && e.model==='managed_service')}
                context={state.context} version={version} today={workspace.asOf}/> : null}
              {version.model==='retainer' && state.context?.canConfigureRetainerRisk && <div key={state.context.identityKey+version.id}>
                <RetainerAlertAssignments context={state.context} versionId={version.id} contractId={detail.id} engagements={workspace.engagements}/>
                <RetainerNoticePolicy context={state.context} versionId={version.id} today={workspace.asOf}/>
              </div>}
              {version.retainerPeriods?.length ? <div><h4>Retainer service periods</h4>
                {version.retainerRounding && <p>Base fee and overage round separately · {retainerRoundingModes[version.retainerRounding.mode]} · {version.retainerRounding.precision} decimal places</p>}
                <p>{version.retainerOveragePolicy ? retainerOverageLabels[version.retainerOveragePolicy] : 'Excess-hour pricing unspecified'}</p>
                <p>{version.retainerCapacityPolicy ? retainerPolicyLabels[version.retainerCapacityPolicy] : 'Capacity policy unspecified'}</p>
                <ul>{version.retainerPeriods.map(p => <li key={p.startsOn}>{p.startsOn} through {p.endsOn} · {p.includedHours} included hours · {version.currency} {p.baseFee} base fee</li>)}</ul></div> : null}
              {version.retainerPeriods?.length && state.context && hasRatePermission('employees.view') && hasRatePermission('reports.view_utilization')
                ? <RetainerConsumption context={state.context} contractId={detail.id} version={version} /> : null}
              {version.installments?.length ? <div><h4>Fixed-fee billing schedule</h4>
                <ol>{version.installments.map((item,i) => <li key={i}>{item.dueOn} · {version.currency} {item.amount}</li>)}</ol></div> : null}
              {version.installments?.length && state.context?.canIssueInstallment ? <FixedFeeInstallmentRegister
                context={state.context} version={version}
                engagements={workspace.engagements.filter(e=>e.contractId===detail.id && e.model==='fixed_fee')} /> : null}
              <p className="mt-2 whitespace-pre-wrap break-words text-sm">Billing terms: {version.billingTerms || 'No billing terms saved.'}</p>
              {!!version.documents.length && <ul className="mt-2 space-y-1">{version.documents.map((document, index) => <li key={index}><a className="break-all text-sm underline" href={document.url} target="_blank" rel="noopener noreferrer">{document.name}</a></li>)}</ul>}
            </li>)}</ol>
          </>}
        </section>
        <section id={sectionId('engagements')} tabIndex={-1} className={panelClass} aria-label={`${engagementPlural} drafts`}><h2 className="mb-4 text-lg font-bold">{engagementPlural} ({workspace.engagements.length})</h2>
            {state.context?.canViewServiceMargin && <div key={state.generation}><MarginPortfolio context={state.context} today={workspace.asOf.slice(0,10)}/></div>}
          {!workspace.engagements.length && <p>No {engagementPlural.toLowerCase()} returned for this scope.</p>}
          <ul className="space-y-3">{workspace.engagements.map(engagement => <li key={engagement.id} className="break-words rounded-xl border border-slate-200 p-3">
            <h3 className="font-bold">{engagement.code} · {engagement.name}</h3><p className="mt-1 text-sm">{modelLabel(engagement.model)} · {engagement.status} · {engagement.billable ? 'Commercial terms linked' : 'Non-billable'}.</p>
            {engagement.model==='fixed_fee' && state.context?.canViewFixedFeeEffort &&
              <div key={state.context.identityKey+engagement.id}><FixedFeeEffort context={state.context} engagement={engagement.id} today={workspace.asOf}/></div>}
            <p className="mt-1 text-sm">{engagement.startsOn} to {engagement.endsOn}. Budget {engagement.currency} {engagement.budget}.</p>
            {engagement.contractVersionId && <p className="mt-1 text-xs">Pinned terms ID: {engagement.contractVersionId}</p>}
            {engagement.model==='managed_service' && state.context && <div key={state.generation+'-'+engagement.id}>
              <ManagedServiceControls context={state.context} engagement={engagement} today={workspace.asOf}/>
            </div>}
          </li>)}</ul>
        </section>
        <div className="min-w-0 space-y-6">
          <section id={sectionId('purchaseOrders')} tabIndex={-1} className={panelClass} aria-label="Purchase order drafts"><h2 className="mb-4 text-lg font-bold">Purchase orders ({workspace.purchaseOrders.length})</h2>
            {state.context?.canManage && state.context.canReleasePurchaseOrder && <div key={state.generation}><PurchaseOrderRiskRegister context={state.context} today={workspace.asOf.slice(0,10)}/></div>}
            {!workspace.purchaseOrders.length && <p>No purchase orders returned for this scope.</p>}
            <ul className="space-y-3">{workspace.purchaseOrders.map(order => <li key={state.generation+'-'+order.id} className="break-words rounded-xl border border-slate-200 p-3"><h3 className="font-bold">{order.number}</h3>
              <p className="mt-1 text-sm">{order.currency} {order.value}. {order.startsOn} to {order.endsOn}. Warning threshold {order.warningThresholdPercent}%.</p><p className="mt-1 text-xs">Pinned terms ID: {order.contractVersionId}. Inspect release for the current order status.</p>
              {state.context && <PurchaseOrderReleasePanel order={order} context={state.context} engagements={workspace.engagements}/>}</li>)}</ul>
          </section>
          <section id={sectionId('milestones')} tabIndex={-1} className={panelClass} aria-label="Draft milestones"><h2 className="mb-4 text-lg font-bold">Draft milestones ({workspace.milestones.length})</h2>
            {!workspace.milestones.length && <p>No milestones returned for this scope.</p>}
            <ul className="space-y-3">{workspace.milestones.map(milestone => <li key={milestone.id} className="break-words rounded-xl border border-slate-200 p-3"><h3 className="font-bold">{milestone.code} · {milestone.name}</h3>
              <p className="mt-1 text-sm">Due {milestone.dueOn}. {milestone.currency} {milestone.amount}. Draft, not accepted, not billing eligible.</p></li>)}</ul>
          </section>
        </div>
      </div>
    </>}
    <ReviewedCommercialDecisions/>
    {workspace && <>
      <GovernedTmWorkspace choices={workspace.engagements.filter(x=>x.model==='time_and_materials').map(x=>({id:x.id,label:x.name}))}/>
      <InvoiceNoticeConfiguration choices={deliveryChoices}/>
      <InvoiceBillingConfirmation sectionId={sectionId('confirmation')} choices={deliveryChoices}/>
      <BillingReconciliation sectionId={sectionId('reconciliation')} choices={[...invoiceChoices,...installmentChoices,...retainerChoices,...serviceChoices]}/>
      <MilestoneBillingWorkspace choices={workspace.engagements.filter(x=>x.model==='milestone').map(x=>({id:x.id,label:x.name}))}/>
      {state.context && hasRatePermission('commercial.milestone_earned.view') &&
        <MilestoneEarnedWorkspace context={state.context} choices={workspace.engagements.filter(x=>x.origin==='manual' && x.model==='milestone').map(x=>({id:x.id,label:x.name}))}
          milestones={workspace.milestones}/>}
      <InvoiceActionNotice choices={workspace.engagements.filter(x=>x.origin==='manual' && x.billable).map(x=>({id:x.id,label:x.name}))}/>
      <InvoiceCsvWorkspace sectionId={sectionId('export')} choices={deliveryChoices}/>
      <InvoiceNoticeRecovery choices={deliveryChoices}/>
      <ReviewedInvoiceBatch choices={deliveryChoices}/>
      <InvoiceBatchApprovalWorkspace choices={deliveryChoices}/>
      <InvoiceDraftWorkspace sectionId={sectionId('drafts')} choices={[...draftEngagements.flatMap(x=>x.clientId&&x.contractId&&x.currency?[{id:x.id,label:x.name,clientId:x.clientId,contractId:x.contractId,currency:x.currency,...(x.model==='managed_service'?{sourceType:'MANAGED_SERVICE_UNIT' as const}:x.model==='retainer'?{sourceType:'RETAINER_PERIOD' as const}:x.model==='fixed_fee'?{sourceType:'FIXED_FEE_INSTALLMENT' as const}:x.model==='milestone'?{sourceType:'MILESTONE_ACCEPTANCE' as const}:{})}]:[]),...workspace.engagements.flatMap(x=>x.model==='managed_service' && state.context?.canIssuePeriods && x.clientId && x.contractId && x.currency ? [{id:x.id,label:x.name+' · fixed-period charges',clientId:x.clientId,contractId:x.contractId,currency:x.currency,sourceType:'MANAGED_SERVICE_PERIOD' as const}]:[])]}/>
      <TmBillingEligibilityWorkspace choices={workspace.engagements.filter(x=>x.model==='time_and_materials').map(x=>({id:x.id,label:x.name}))}/>
      <RateCandidates kind="billing" choices={[...workspace.contracts.map(x=>({type:'contract' as const,id:x.id,label:x.number})),...workspace.engagements.map(x=>({type:'engagement' as const,id:x.id,label:x.name}))]}/>
    </>}
  </div>;
};
