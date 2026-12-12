import {api, ApiClientError} from './apiClient';
import {authService} from './authService';
import {getEffectivePermissions} from './permissions';
import {
  assertCommercialDraftingContext, captureCommercialDraftingContext, isCommercialDraftingContextCurrent, ENGAGEMENT_MODELS,
  type CommercialDraftingContext, type EngagementModel,
} from './commercialDrafting';

export type CommercialLifecycleContext = CommercialDraftingContext;
export const captureCommercialLifecycleContext = (isCurrent = () => true): CommercialLifecycleContext | null => {
  const context = captureCommercialDraftingContext(isCurrent);
  if (!context) return null;
  // captureCommercialDraftingContext already requires the session-only identity.
  // Lifecycle authority is a separate, explicitly granted permission.
  const user = authService.getCurrentUser();
  return {...context, canManage: Boolean(user && getEffectivePermissions(user).includes('commercial.lifecycle.manage'))};
};
export const isCommercialLifecycleContextCurrent = isCommercialDraftingContextCurrent;
export const assertCommercialLifecycleContext = (context: CommercialLifecycleContext | null, manage = false) => {
  const owner = assertCommercialDraftingContext(context);
  if (manage && (!owner.canManage || !captureCommercialLifecycleContext()?.canManage)) {
    throw new ApiClientError('Commercial lifecycle manage access is required.', {status: 403});
  }
  return owner;
};

export type LifecycleEntityType = 'Contract' | 'Engagement' | 'Project';
export type LifecycleTransitionState = 'Active' | 'On Hold';
export type LifecycleState = LifecycleTransitionState | 'Closed';
const lifecycleStates = ['Active', 'On Hold', 'Closed'] as const;
export type LifecycleEvent = {
  id: string; sequence: number; state: LifecycleState; effectiveOn: string; contractVersionId: string | null;
  reason: string; approvalReference: string | null; actorId: string; activeRole: string; correlationId: string; operationId: string;
};
export type LifecycleContract = {
  id: string; number: string; clientId: string; contractVersionId: string; name: string; startsOn: string; endsOn: string;
  lifecycle: LifecycleEvent | null;
};
export type LifecycleEngagement = {
  id: string; code: string; name: string; contractVersionId: string | null; startsOn: string; endsOn: string; billable: boolean;
  model: EngagementModel; clientId: string | null; managerId: string; currency: string; lifecycle: LifecycleEvent | null;
};
export type GovernedProject = {
  id: string; bindingId: string; engagementId: string; code: string; name: string; managerId: string; startsOn: string; endsOn: string;
  model: EngagementModel; currency: string; budgetAllocation: string; billable: boolean; contractVersionId: string | null;
  attributionId: string | null; origin: 'manual' | 'explicit-legacy-promotion'; lifecycle: LifecycleEvent;
};
export type LegacyProjectChoice = {
  id: string; code: string; name: string; clientId: string | null; managerId: string; startsOn: string; endsOn: string;
  billable: boolean; neutralMapped: boolean;
};
export type LifecycleWorkspace = {
  asOf: string; contracts: LifecycleContract[]; engagements: LifecycleEngagement[]; projects: GovernedProject[];
  choices: {legacyProjects: LegacyProjectChoice[]; owners: {id: string; name: string}[]};
  limits: {pageSize: 200; truncated: Record<'contracts' | 'engagements' | 'projects' | 'legacyProjects' | 'owners', boolean>};
  closure: {available: false; unavailableEvidence: string[]; message: string};
};
export type LifecycleHistory = {entityType: LifecycleEntityType; entityId: string; events: LifecycleEvent[]; limit: 200};
export type RegistrationTotals = {currency:string; count:number; amount:string}[];
const periodRegistrationReasons=['overlappingRegistration','noMatchingSource'] as const;
type PeriodRegistrationException=RegistrationTotals[number] & {reason:typeof periodRegistrationReasons[number]};
export type ApprovedPeriodRegistrationExceptions={retainer:PeriodRegistrationException[] | null; managedService:PeriodRegistrationException[] | null};
type BillingBalance = {currency:string; count:number; gross:string; credits:string; net:string};
export type UnconfirmedBillingBalances = Partial<Record<keyof typeof closureBillingLabels, BillingBalance[] | null>>;
const billingLedgerStates = ['missingRegistration','awaitingConfirmation','confirmed'] as const;
type BillingLedgerRow = BillingBalance & {state:typeof billingLedgerStates[number]; confirmationExceptions:number};
export type BillingLedger = Partial<Record<keyof typeof closureBillingLabels, BillingLedgerRow[] | null>>;
type BillingTermBalance = BillingLedgerRow & ({contractVersionId:string; contractVersion:number}
  | {contractVersionId:null; contractVersion:null});
export type BillingByContractVersion = Partial<Record<keyof typeof closureBillingLabels, BillingTermBalance[] | null>>;
type BillingEligibilityReviewCounts = {pending:number; needsRevalidation:number};
export type BillingEligibilityReviews = {milestone:BillingEligibilityReviewCounts | null; tm:BillingEligibilityReviewCounts | null};
export const commercialReviewLabels={
  ContractTerms:'Contract terms',PurchaseOrder:'Purchase-order release',Engagement:'Engagement budget',
  Project:'Project budget',TmValuationPolicy:'T&M valuation policy',
} as const;
export type CommercialSourceReviews = Partial<Record<keyof typeof commercialReviewLabels,{pending:number;awaitingApplication:number}>>;
type PurchaseOrderBalance = {currency:string; committed:string; consumed:string; remaining:string;
  confirmationExceptions:{count:number; amount:string} | null};
export type MilestoneSettlement = {
  acceptedCount:number; reconciledCount:number; unverifiedCount:number; truncated:boolean;
  milestones:{milestoneId:string; engagementId:string; engagementCode:string; code:string; reconciled:boolean;
    evidence:{currency:string; charge:string; registeredCredits:string; confirmedNet:string|null; missingRegistration:number;
      pendingConfirmation:number; pendingCorrections:number; correctionsAwaitingRegistration:number} | null}[];
};
export type LifecycleReadiness = {
  entityType: LifecycleEntityType; entityId: string; available: false; checkedOn: string;
  evidence: {outstandingInstallments:{contractVersionId:string;currency:string;dueCount:number;dueAmount:string;futureCount:number;futureAmount:string} | null; openAssignments: number | null; draftSubmittedWorkLines: number | null; pendingTimesheetApprovals: number | null; pendingAssignmentApprovals: number | null;
    unregisteredApprovedServicePeriods: RegistrationTotals | null;
    approvedPeriodRegistrationExceptions: ApprovedPeriodRegistrationExceptions | null;
    unregisteredApprovedRetainerPeriods: RegistrationTotals | null;
    unregisteredApprovedCredits: RegistrationTotals | null;
    pendingInvoiceBatchApprovals: number | null;
    pendingInvoiceCreditReviews: number | null;
    overlappingApprovedRetainerPeriods: boolean;
    unregisteredServiceUnitCharges: RegistrationTotals | null;
    unacceptedMilestones: number | null; unconfirmedMilestoneItems: number | null; unconfirmedContractItems: Partial<Record<keyof typeof closureChargeLabels, number | null>> | null;
    unconfirmedBillingBalances: UnconfirmedBillingBalances | null;
    billingLedger: BillingLedger | null;
    billingByContractVersion: BillingByContractVersion | null;
    billingEligibilityReviews: BillingEligibilityReviews | null;
    commercialSourceReviews: CommercialSourceReviews | null;
    milestoneSettlement: MilestoneSettlement | null;
    parentRegistrationModel: 'fixed_fee' | 'retainer' | 'managed_service' | null;
    tmBilling: {visibleUnconfirmedItems:number|null; beforeRegistration:{withoutValuation:number; valuedWithoutRegistration:number;
      valuedTotals:RegistrationTotals|null}|null} | null;
    draftPurchaseOrders: number; ordersWithCommittedBalance: number | null; purchaseOrderBalances: PurchaseOrderBalance[] | null; ownerActive: boolean | null};
  unavailableEvidence: string[]; message: string;
};
export type LifecycleTransitionInput = {
  expectedSequence: number; state: LifecycleTransitionState; contractVersionId: string | null; reason: string; approvalReference: string | null;
};
export type LifecycleClosurePreflight = {
  checkedOn: string; state: LifecycleState | null; sequence: number; available: boolean; terminalBlockers: string[]; unresolvedChecks: string[];
};
export type LifecycleClosureInput = {
  expectedSequence: number; requestId: string; reason: string;
};
export type CreateGovernedProjectInput = {
  engagementId: string; projectId: string | null; code: string; name: string; managerId: string; startsOn: string; endsOn: string;
  billable: boolean; budgetAllocation: string; reason: string;
};

const invalid = () => new ApiClientError('Commercial lifecycle response could not be confirmed.', {status: 502});
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  return value as Record<string, unknown>;
};
const text = (value: unknown): string => { if (typeof value !== 'string' || !value.trim()) throw invalid(); return value; };
const nullableText = (value: unknown) => value === null ? null : text(value);
const integer = (value: unknown, min: number, max: number) => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) throw invalid();
  return value;
};
const flag = (value: unknown) => { if (typeof value !== 'boolean') throw invalid(); return value; };
const date = (value: unknown) => {
  const result = text(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || !Number.isFinite(Date.parse(result))
    || new Date(result).toISOString().slice(0, 10) !== result) throw invalid();
  return result;
};
const dates = (item: Record<string, unknown>) => {
  const startsOn = date(item.startsOn); const endsOn = date(item.endsOn);
  if (endsOn < startsOn) throw invalid();
  return {startsOn, endsOn};
};
const currency = (value: unknown) => { const result = text(value); if (!/^[A-Z]{3}$/.test(result)) throw invalid(); return result; };
const exactAmount = (value: unknown) => {
  if (typeof value !== 'string' || !/^-?(?:0|[1-9]\d*)(?:\.\d{1,4})?$/.test(value)) throw invalid();
  return value;
};
function purchaseOrderBalances(value: unknown): PurchaseOrderBalance[] | null {
  if (value == null) return null;
  if (!Array.isArray(value)) throw invalid();
  const currencies = new Set<string>();
  return value.map(entry => {
    const row = object(entry), code = currency(row.currency);
    if (currencies.has(code)) throw invalid();
    currencies.add(code);
    let confirmationExceptions = null;
    if (row.confirmationExceptions != null) {
      const evidence = object(row.confirmationExceptions);
      const count = integer(evidence.count,0,Number.MAX_SAFE_INTEGER);
      const amount = exactAmount(evidence.amount);
      if (amount.startsWith('-') || (count === 0) !== /^0(?:\.0+)?$/.test(amount)) throw invalid();
      confirmationExceptions = {count,amount};
    }
    return {currency:code, committed:exactAmount(row.committed), consumed:exactAmount(row.consumed),
      remaining:exactAmount(row.remaining), confirmationExceptions};
  });
}
function unconfirmedBillingBalances(value: unknown): UnconfirmedBillingBalances | null {
  if (value == null) return null;
  const sourceBalances = object(value);
  return Object.fromEntries(Object.keys(closureBillingLabels)
    .filter(source => Object.hasOwn(sourceBalances, source))
    .map(source => {
      const balances = sourceBalances[source];
      if (balances === null) return [source,null];
      if (!Array.isArray(balances)) throw invalid();
      const currencies = new Set<string>();
      return [source,balances.map(entry => {
        const row = billingBalance(entry);
        if (currencies.has(row.currency)) throw invalid();
        currencies.add(row.currency);
        return row;
      })];
    }));
}
function billingBalance(value: unknown): BillingBalance {
  const row = object(value), gross = exactAmount(row.gross), credits = exactAmount(row.credits);
  if (gross.startsWith('-') || (!credits.startsWith('-') && /[1-9]/.test(credits))) throw invalid();
  return {currency:currency(row.currency),count:integer(row.count,1,Number.MAX_SAFE_INTEGER),gross,credits,net:exactAmount(row.net)};
}
function billingLedgerRow(value: unknown): BillingLedgerRow {
  const row = object(value), balance = billingBalance(row);
  const state = member(row.state,billingLedgerStates);
  const confirmationExceptions = integer(row.confirmationExceptions,0,balance.count);
  if (state!=='awaitingConfirmation' && confirmationExceptions!==0) throw invalid();
  return {...balance,state,confirmationExceptions};
}
function billingTermBalance(value: unknown): BillingTermBalance {
  const row = object(value), balance = billingLedgerRow(row);
  if (row.contractVersionId===null && row.contractVersion===null) return {...balance,contractVersionId:null,contractVersion:null};
  return {...balance,contractVersionId:text(row.contractVersionId),contractVersion:integer(row.contractVersion,1,Number.MAX_SAFE_INTEGER)};
}
function normalizeBillingLedger<T extends BillingLedgerRow>(
  value: unknown,
  read: (entry:unknown)=>T,
  termKey: (entry:T)=>string|null = ()=>'',
): Partial<Record<keyof typeof closureBillingLabels,T[] | null>> | null {
  if (value == null) return null;
  const ledger = object(value);
  return Object.fromEntries(Object.keys(closureBillingLabels)
    .filter(source=>Object.hasOwn(ledger,source))
    .map(source=>{
      const rows = ledger[source];
      if (rows === null) return [source,null];
      if (!Array.isArray(rows)) throw invalid();
      const keys = new Set<string>();
      return [source,rows.map(value=>{
        const row = read(value);
        const key = JSON.stringify([row.currency,row.state,termKey(row)]);
        if (keys.has(key)) throw invalid();
        keys.add(key);
        return row;
      })];
    }));
}
const decimal = (value: unknown) => { const result = text(value); if (!/^(?:0|[1-9]\d{0,13})(?:\.\d{1,4})?$/.test(result)) throw invalid(); return result; };
const member = <T extends string>(value: unknown, choices: readonly T[]): T => {
  if (!choices.includes(value as T)) throw invalid(); return value as T;
};
const rows = <T>(value: unknown, normalize: (row: unknown) => T): T[] => {
  if (!Array.isArray(value) || value.length > 200) throw invalid();
  return value.map(normalize);
};
function normalizePeriodRegistrationExceptions(value: unknown): ApprovedPeriodRegistrationExceptions | null {
  if (value==null) return null;
  const data=object(value);
  const read=(entries: unknown) => {
    if (entries===null) return null;
    if (!Array.isArray(entries)) throw invalid();
    const keys=new Set<string>();
    return entries.map(entry=>{
      const row=object(entry), reason=member(row.reason,periodRegistrationReasons);
      const amount=exactAmount(row.amount), code=currency(row.currency);
      const key=code+':'+reason;
      if (amount.startsWith('-') || !/[1-9]/.test(amount) || keys.has(key)) throw invalid();
      keys.add(key);
      return {currency:code,count:integer(row.count,1,Number.MAX_SAFE_INTEGER),amount,reason};
    });
  };
  return {retainer:read(data.retainer),managedService:read(data.managedService)};
}

function registrationTotals(value: unknown, sign: 'positive' | 'negative' | 'non-negative' = 'positive'): RegistrationTotals | null {
  if (value == null) return null;
  const credit = sign === 'negative';
  const totals = rows(value, entry => {
    const row = object(entry), amount = text(row.amount);
    if (amount.startsWith('-') !== credit) throw invalid();
    const magnitude = credit ? amount.slice(1) : amount;
    if (!/^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/.test(magnitude) || (sign !== 'non-negative' && !/[1-9]/.test(magnitude))) throw invalid();
    return {currency:currency(row.currency), count:integer(row.count,1,Number.MAX_SAFE_INTEGER), amount};
  });
  if (new Set(totals.map(row => row.currency)).size !== totals.length) throw invalid();
  return totals;
}
const unique = <T extends {id: string}>(items: T[]) => {
  if (new Set(items.map(item => item.id)).size !== items.length) throw invalid(); return items;
};
function normalizeMilestoneSettlement(value: unknown): MilestoneSettlement | null {
  if (value == null) return null;
  const data = object(value);
  const count = (value: unknown) => integer(value, 0, Number.MAX_SAFE_INTEGER);
  const acceptedCount = count(data.acceptedCount), reconciledCount = count(data.reconciledCount), unverifiedCount = count(data.unverifiedCount);
  const truncated = flag(data.truncated);
  const milestones = rows(data.milestones, item => {
    const row = object(item), payload = row.evidence === null ? null : object(row.evidence);
    const reconciled = flag(row.reconciled);
    const evidence = payload && {
      currency:currency(payload.currency), charge:exactAmount(payload.charge), registeredCredits:exactAmount(payload.registeredCredits),
      confirmedNet:payload.confirmedNet===null?null:exactAmount(payload.confirmedNet),
      missingRegistration:count(payload.missingRegistration), pendingConfirmation:count(payload.pendingConfirmation),
      pendingCorrections:count(payload.pendingCorrections), correctionsAwaitingRegistration:count(payload.correctionsAwaitingRegistration),
    };
    if (evidence && (evidence.charge.startsWith('-') || !/[1-9]/.test(evidence.charge)
      || (!evidence.registeredCredits.startsWith('-') && /[1-9]/.test(evidence.registeredCredits)))) throw invalid();
    const fullyConfirmed = Boolean(evidence && evidence.confirmedNet !== null
      && !evidence.missingRegistration && !evidence.pendingConfirmation && !evidence.pendingCorrections
      && !evidence.correctionsAwaitingRegistration);
    if (reconciled !== fullyConfirmed) throw invalid();
    return {milestoneId:text(row.milestoneId),engagementId:text(row.engagementId),engagementCode:text(row.engagementCode),
      code:text(row.code),reconciled,evidence};
  });
  const visibleReconciled = milestones.filter(row=>row.reconciled).length;
  const visibleUnverified = milestones.filter(row=>row.evidence===null).length;
  if (new Set(milestones.map(row=>row.milestoneId)).size!==milestones.length || reconciledCount+unverifiedCount>acceptedCount
    || milestones.length!==Math.min(acceptedCount,200) || truncated!==(acceptedCount>milestones.length)
    || visibleReconciled>reconciledCount || visibleUnverified>unverifiedCount
    || (!truncated && (visibleReconciled!==reconciledCount || visibleUnverified!==unverifiedCount))) throw invalid();
  return {acceptedCount,reconciledCount,unverifiedCount,truncated,milestones};
}
export const normalizeLifecycleEvent = (value: unknown): LifecycleEvent => {
  const item = object(value); const sequence = integer(item.sequence, 1, 200);
  const state = member(item.state, lifecycleStates);
  if (state === 'Closed' ? sequence === 1 : (sequence % 2 === 1) !== (state === 'Active')) throw invalid();
  return {id: text(item.id), sequence, state, effectiveOn: date(item.effectiveOn), contractVersionId: nullableText(item.contractVersionId),
    reason: text(item.reason), approvalReference: nullableText(item.approvalReference), actorId: text(item.actorId),
    activeRole: text(item.activeRole), correlationId: text(item.correlationId), operationId: text(item.operationId)};
};
const lifecycle = (value: unknown) => value === null ? null : normalizeLifecycleEvent(value);
const normalizeContract = (value: unknown): LifecycleContract => {
  const item = object(value); const event = lifecycle(item.lifecycle);
  if (event && event.contractVersionId === null) throw invalid();
  return {id: text(item.id), number: text(item.number), clientId: text(item.clientId), contractVersionId: text(item.contractVersionId),
    name: text(item.name), ...dates(item), lifecycle: event};
};
const normalizeEngagement = (value: unknown): LifecycleEngagement => {
  const item = object(value); const event = lifecycle(item.lifecycle); const contractVersionId = nullableText(item.contractVersionId);
  const model = member(item.model, ENGAGEMENT_MODELS); const billable = flag(item.billable); const clientId = nullableText(item.clientId);
  const internal = model === 'internal' || model === 'pre_sales';
  if ((event && event.contractVersionId !== contractVersionId) || (internal && (billable || contractVersionId !== null))
    || (!internal && (contractVersionId === null || clientId === null))) throw invalid();
  return {id: text(item.id), code: text(item.code), name: text(item.name), contractVersionId, ...dates(item), billable, model, clientId,
    managerId: text(item.managerId), currency: currency(item.currency), lifecycle: event};
};
export const normalizeGovernedProject = (value: unknown): GovernedProject => {
  const item = object(value); const event = normalizeLifecycleEvent(item.lifecycle); const contractVersionId = nullableText(item.contractVersionId);
  const model = member(item.model, ENGAGEMENT_MODELS); const billable = flag(item.billable); const attributionId = nullableText(item.attributionId);
  const budgetAllocation = decimal(item.budgetAllocation); const internal = model === 'internal' || model === 'pre_sales';
  if (event.contractVersionId !== contractVersionId || (internal && (billable || contractVersionId !== null || attributionId === null || !/^0(?:\.0{1,4})?$/.test(budgetAllocation)))
    || (!internal && (contractVersionId === null || attributionId !== null))) throw invalid();
  return {id: text(item.id), bindingId: text(item.bindingId), engagementId: text(item.engagementId), code: text(item.code), name: text(item.name),
    managerId: text(item.managerId), ...dates(item), model, currency: currency(item.currency), budgetAllocation, billable, contractVersionId, attributionId,
    origin: member(item.origin, ['manual', 'explicit-legacy-promotion'] as const), lifecycle: event};
};
export const normalizeCommercialLifecycleWorkspace = (value: unknown): LifecycleWorkspace => {
  const item = object(value); const choices = object(item.choices); const limits = object(item.limits); const truncated = object(limits.truncated);
  const closure = object(item.closure); const asOf = date(item.asOf);
  if (limits.pageSize !== 200 || closure.available !== false) throw invalid();
  const contracts = unique(rows(item.contracts, normalizeContract)); const engagements = unique(rows(item.engagements, normalizeEngagement));
  const projects = unique(rows(item.projects, normalizeGovernedProject));
  if ([...contracts, ...engagements, ...projects].some(row => row.lifecycle && row.lifecycle.effectiveOn > asOf)) throw invalid();
  return {asOf, contracts, engagements, projects, choices: {
    legacyProjects: unique(rows(choices.legacyProjects, value => {
      const row = object(value);
      return {id: text(row.id), code: text(row.code), name: text(row.name), clientId: nullableText(row.clientId), managerId: text(row.managerId),
        ...dates(row), billable: flag(row.billable), neutralMapped: flag(row.neutralMapped)};
    })),
    owners: unique(rows(choices.owners, value => {const row = object(value); return {id: text(row.id), name: text(row.name)};})),
  }, limits: {pageSize: 200, truncated: {contracts: flag(truncated.contracts), engagements: flag(truncated.engagements), projects: flag(truncated.projects),
    legacyProjects: flag(truncated.legacyProjects), owners: flag(truncated.owners)}},
  closure: {available: false, unavailableEvidence: rows(closure.unavailableEvidence, text), message: text(closure.message)}};
};
export const normalizeCommercialLifecycleHistory = (value: unknown): LifecycleHistory => {
  const item = object(value); const events = unique(rows(item.events, normalizeLifecycleEvent));
  if (item.limit !== 200 || events.some((event, index) => event.sequence !== events.length - index
    || (index > 0 && (event.state === 'Closed' || event.contractVersionId !== events[0].contractVersionId || event.effectiveOn > events[index - 1].effectiveOn)))) throw invalid();
  return {entityType: member(item.entityType, ['Contract', 'Engagement', 'Project'] as const), entityId: text(item.entityId), events, limit: 200};
};
function normalizeCommercialSourceReviews(value: unknown): CommercialSourceReviews | null {
  if (value==null) return null;
  const review=object(value);
  return Object.fromEntries(Object.keys(commercialReviewLabels).filter(kind=>Object.hasOwn(review,kind)).map(kind=>{
    const counts=object(review[kind]);
    return [kind,{
      pending:integer(counts.pending,0,Number.MAX_SAFE_INTEGER),
      awaitingApplication:integer(counts.awaitingApplication,0,Number.MAX_SAFE_INTEGER),
    }];
  }));
}

function normalizeBillingEligibilityReviews(value: unknown): BillingEligibilityReviews | null {
  if (value == null) return null;
  const sources = object(value);
  const reviewCounts = (entry: unknown): BillingEligibilityReviewCounts | null => {
    if (entry === null) return null;
    const review = object(entry);
    return {
      pending:integer(review.pending,0,Number.MAX_SAFE_INTEGER),
      needsRevalidation:integer(review.needsRevalidation,0,Number.MAX_SAFE_INTEGER),
    };
  };
  return {milestone:reviewCounts(sources.milestone),tm:reviewCounts(sources.tm)};
}
export const normalizeCommercialLifecycleReadiness = (value: unknown): LifecycleReadiness => {
  const item = object(value); const evidence = object(item.evidence);
  if (item.available !== false) throw invalid();
  const count = (value: unknown) => integer(value, 0, Number.MAX_SAFE_INTEGER);
  const visibleCount = (value: unknown) => value === null ? null : count(value);
  const chargeCounts = evidence.unconfirmedContractItems == null ? null : object(evidence.unconfirmedContractItems);
  const tmBilling = evidence.tmBilling == null ? null : object(evidence.tmBilling);
  const installments = evidence.outstandingInstallments == null ? null : object(evidence.outstandingInstallments);
  const retainerPeriods = registrationTotals(evidence.unregisteredApprovedRetainerPeriods);
  const overlappingRetainerPeriods = flag(evidence.overlappingApprovedRetainerPeriods ?? false);
  if (overlappingRetainerPeriods && retainerPeriods !== null) throw invalid();
  const beforeRegistration = tmBilling?.beforeRegistration == null ? null : object(tmBilling.beforeRegistration);
  const unconfirmedContractItems = chargeCounts && Object.fromEntries(Object.keys(closureChargeLabels)
    .filter(source => Object.hasOwn(chargeCounts, source))
    .map(source => [source, chargeCounts[source] === null ? null : count(chargeCounts[source])]));
  return {entityType: member(item.entityType, ['Contract', 'Engagement', 'Project'] as const), entityId: text(item.entityId), available: false,
    checkedOn: date(item.checkedOn), evidence: {outstandingInstallments:installments ? {
      contractVersionId:text(installments.contractVersionId), currency:currency(installments.currency),
      dueCount:integer(installments.dueCount,0,120), dueAmount:decimal(installments.dueAmount),
      futureCount:integer(installments.futureCount,0,120), futureAmount:decimal(installments.futureAmount),
    } : null,
      unregisteredApprovedServicePeriods:registrationTotals(evidence.unregisteredApprovedServicePeriods),
      approvedPeriodRegistrationExceptions:normalizePeriodRegistrationExceptions(evidence.approvedPeriodRegistrationExceptions),
      unregisteredApprovedRetainerPeriods:retainerPeriods,
      unregisteredApprovedCredits:registrationTotals(evidence.unregisteredApprovedCredits,'negative'),
      pendingInvoiceBatchApprovals:visibleCount(evidence.pendingInvoiceBatchApprovals ?? null),
      pendingInvoiceCreditReviews:visibleCount(evidence.pendingInvoiceCreditReviews ?? null),
      overlappingApprovedRetainerPeriods:overlappingRetainerPeriods,
      unregisteredServiceUnitCharges:registrationTotals(evidence.unregisteredServiceUnitCharges),
      openAssignments: visibleCount(evidence.openAssignments), draftSubmittedWorkLines: visibleCount(evidence.draftSubmittedWorkLines),
      pendingAssignmentApprovals: visibleCount(evidence.pendingAssignmentApprovals ?? null), pendingTimesheetApprovals: visibleCount(evidence.pendingTimesheetApprovals), unacceptedMilestones: evidence.unacceptedMilestones === null ? null : count(evidence.unacceptedMilestones),
      draftPurchaseOrders: count(evidence.draftPurchaseOrders),
      unconfirmedMilestoneItems: evidence.unconfirmedMilestoneItems == null ? null : count(evidence.unconfirmedMilestoneItems),
      unconfirmedContractItems,
      unconfirmedBillingBalances:unconfirmedBillingBalances(evidence.unconfirmedBillingBalances),
      billingLedger:normalizeBillingLedger(evidence.billingLedger,billingLedgerRow),
      billingByContractVersion:normalizeBillingLedger(evidence.billingByContractVersion,billingTermBalance,row=>row.contractVersionId),
      billingEligibilityReviews:normalizeBillingEligibilityReviews(evidence.billingEligibilityReviews),
      commercialSourceReviews:normalizeCommercialSourceReviews(evidence.commercialSourceReviews),
      milestoneSettlement:normalizeMilestoneSettlement(evidence.milestoneSettlement),
      parentRegistrationModel:evidence.parentRegistrationModel == null ? null
        : member(evidence.parentRegistrationModel,['fixed_fee','retainer','managed_service'] as const),
      tmBilling:tmBilling && {
        visibleUnconfirmedItems:tmBilling.visibleUnconfirmedItems===null ? null : count(tmBilling.visibleUnconfirmedItems),
        beforeRegistration:beforeRegistration && {withoutValuation:count(beforeRegistration.withoutValuation),
          valuedWithoutRegistration:count(beforeRegistration.valuedWithoutRegistration),
          valuedTotals:registrationTotals(beforeRegistration.valuedTotals,'non-negative')},
      },
      purchaseOrderBalances: purchaseOrderBalances(evidence.purchaseOrderBalances),
      ordersWithCommittedBalance: evidence.ordersWithCommittedBalance == null ? null : count(evidence.ordersWithCommittedBalance),
      ownerActive: evidence.ownerActive === null ? null : flag(evidence.ownerActive)},
    unavailableEvidence: rows(item.unavailableEvidence, text), message: text(item.message)};
};
const PREFIX = '/api/v1/commercial-drafting/lifecycle';
export const closureChargeLabels = {
  FIXED_FEE_INSTALLMENT: 'Fixed-fee installments',
  RETAINER_PERIOD: 'Retainer periods',
  MANAGED_SERVICE_UNIT: 'Managed service units',
  MANAGED_SERVICE_PERIOD: 'Managed service periods',
} as const;
export const closureBillingLabels = {
  TM_SNAPSHOT: 'Time and materials',
  MILESTONE_ACCEPTANCE: 'Milestones',
  ...closureChargeLabels,
} as const;
const request = async <T>(context: CommercialDraftingContext | null, method: 'GET' | 'POST', path: string, body: unknown,
  normalize: (value: unknown) => T, manage = method === 'POST') => {
  const owner = assertCommercialLifecycleContext(context, manage);
  const result = await api.requestWithContext<unknown>(method, `${PREFIX}${path}`, body, owner.request);
  assertCommercialLifecycleContext(owner, manage);
  return normalize(result);
};
const entityPath = (type: LifecycleEntityType, id: string) => {
  member(type, ['Contract', 'Engagement', 'Project'] as const);
  return `/${type}/${encodeURIComponent(text(id))}`;
};
function normalizeClosurePreflight(value: unknown, type: LifecycleEntityType, id: string): LifecycleClosurePreflight {
  const item = object(value);
  if (item.entityType !== type || item.entityId !== id) throw invalid();
  const state = item.state === null ? null : member(item.state, lifecycleStates);
  const sequence = integer(item.sequence, 0, 200);
  const available = flag(item.available);
  const terminalBlockers = rows(item.terminalBlockers, text);
  const unresolvedChecks = rows(item.unresolvedChecks, text);
  if ((state === null) !== (sequence === 0) || (available && (state === null || state === 'Closed' || sequence >= 200
    || terminalBlockers.length > 0 || unresolvedChecks.length > 0))) throw invalid();
  return {checkedOn: date(item.checkedOn), state, sequence, available, terminalBlockers, unresolvedChecks};
}
// Only allowlisted command fields cross the service boundary. No caller-supplied
// actor, role, scope, status projection, effective date or immutable terms do.
export const commercialLifecycleService = {
  getWorkspace: (context: CommercialDraftingContext | null) => request(context, 'GET', '/workspace', undefined, normalizeCommercialLifecycleWorkspace),
  getHistory: (type: LifecycleEntityType, id: string, context: CommercialDraftingContext | null) => request(context, 'GET', `${entityPath(type, id)}/history`, undefined, value => {
    const result = normalizeCommercialLifecycleHistory(value);
    if (result.entityType !== type || result.entityId !== id) throw invalid(); return result;
  }),
  getReadiness: (type: LifecycleEntityType, id: string, context: CommercialDraftingContext | null) => request(context, 'GET', `${entityPath(type, id)}/readiness`, undefined, value => {
    const result = normalizeCommercialLifecycleReadiness(value);
    if (result.entityType !== type || result.entityId !== id) throw invalid(); return result;
  }),
  getClosurePreflight: (type: LifecycleEntityType, id: string, context: CommercialDraftingContext | null) =>
    request(context, 'GET', `${entityPath(type, id)}/preflight`, undefined, value => normalizeClosurePreflight(value, type, id), true),
  close: (type: LifecycleEntityType, id: string, input: LifecycleClosureInput, context: CommercialDraftingContext | null) =>
    request(context, 'POST', `${entityPath(type, id)}/close`, {expectedSequence: input.expectedSequence, requestId: input.requestId,
      reason: input.reason}, value => {
      const result = normalizeLifecycleEvent(value);
      if (result.state !== 'Closed' || result.sequence !== input.expectedSequence + 1) throw invalid();
      return result;
    }),
  transition: (type: LifecycleEntityType, id: string, input: LifecycleTransitionInput, context: CommercialDraftingContext | null) =>
    request(context, 'POST', `${entityPath(type, id)}/transitions`, {expectedSequence: input.expectedSequence, state: input.state,
      contractVersionId: input.contractVersionId, reason: input.reason, approvalReference: input.approvalReference}, value => {
      const result = normalizeLifecycleEvent(value);
      if (result.sequence !== input.expectedSequence + 1 || result.state !== input.state || result.contractVersionId !== input.contractVersionId) throw invalid();
      return result;
    }),
  createProject: (input: CreateGovernedProjectInput, context: CommercialDraftingContext | null) => request(context, 'POST', '/projects', {
    engagementId: input.engagementId, projectId: input.projectId, code: input.code, name: input.name, managerId: input.managerId,
    startsOn: input.startsOn, endsOn: input.endsOn, billable: input.billable, budgetAllocation: input.budgetAllocation, reason: input.reason,
  }, value => {
    const result = normalizeGovernedProject(value);
    if (result.engagementId !== input.engagementId || (input.projectId !== null && result.id !== input.projectId)
      || result.lifecycle.sequence !== 1 || result.lifecycle.state !== 'Active') throw invalid();
    return result;
  }),
};
