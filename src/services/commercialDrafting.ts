import {z} from 'zod';
import {validServiceEffort} from '../../shared/service-unit-effort.mjs';
import {canonicalHours,decimalQuantity,formatQuantity,sumHours as sumExactAmounts} from '../../shared/work-hours.mjs';
import {authService} from './authService';
import {api, ApiClientError, getOrganizationScope, getToken, type ApiRequestContext} from './apiClient';
import {getEffectivePermissions} from './permissions';
import {commercialReviewNextBefore,commercialReviewPageQuery,commercialReviewStatus,type CommercialReviewPage,commercialWithdrawalFields,confirmCommercialWithdrawal,type CommercialWithdrawalCommand} from './commercialReviewTiming';
import {commercialReviewDelegationEvidence,commercialReviewDelegationReference,validCommercialReviewDelegationHistory,commercialStageDeadline,commercialStageDueMinutes,commercialStageNoticeHistory,commercialStageNoticeSettings,type CommercialStageNoticeSettings} from './commercialReviewTiming';

const costDecimal=z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d+)?$/);
const fixedFeeCostEntry=z.object({
  entryId:z.string().uuid(),workerId:z.string().min(1),workDate:z.string().date(),hours:costDecimal,
  priority:z.number().int().min(0).max(1000).nullable(),snapshotId:z.string().uuid().nullable(),decisionId:z.string().min(1).nullable(),adoptionId:z.string().uuid().nullable(),
  candidateId:z.string().uuid().nullable(),effectiveFrom:z.string().date().nullable(),effectiveTo:z.string().date().nullable(),
  currency:z.string().regex(/^[A-Z]{3}$/).nullable(),hourlyRate:costDecimal.nullable(),amount:costDecimal.nullable(),
}).strict().refine(row=>{
  const fields=[row.priority,row.decisionId,row.adoptionId,row.candidateId,row.effectiveFrom,row.effectiveTo,row.currency,row.hourlyRate,row.amount];
  if (fields.every(x=>x===null)) return row.snapshotId===null;
  if (fields.some(x=>x===null) || row.workDate<row.effectiveFrom! || row.workDate>row.effectiveTo!) return false;
  const a=decimalQuantity(row.hours),b=decimalQuantity(row.hourlyRate!);
  return formatQuantity({units:a.units*b.units,scale:a.scale+b.scale})===row.amount;
});

const costSource=z.object({
  evidenceId:z.string().uuid(),reviewId:z.string().uuid(),adoptionId:z.string().uuid(),candidateId:z.string().uuid(),
  effectiveFrom:z.string().date(),effectiveTo:z.string().date(),serviceDate:z.string().date(),currency:z.string().regex(/^[A-Z]{3}$/),
  priority:z.number().int().min(0).max(1000),resolutionRule:z.literal('worker-hourly-priority/1'),
  hours:z.string().refine(validServiceEffort),hourlyRate:z.string().regex(/^(?:0|[1-9]\d{0,13})(?:\.\d{1,4})?$/),
  amount:z.string().regex(/^(?:0|[1-9]\d{0,15})(?:\.\d{1,8})?$/),
}).strict();
const costState=z.object({snapshot:costSource.extend({id:z.string().uuid()}).nullable(),preview:costSource.nullable()}).strict();

export const COMMERCIAL_CONTRACT_MODELS = ['time_and_materials', 'fixed_fee', 'milestone', 'retainer', 'managed_service'] as const;
export const ENGAGEMENT_MODELS = [...COMMERCIAL_CONTRACT_MODELS, 'internal', 'pre_sales'] as const;
export type ContractModel = typeof COMMERCIAL_CONTRACT_MODELS[number];
export type EngagementModel = typeof ENGAGEMENT_MODELS[number];
export type CommercialDocument = {name: string; url: string};
export const retainerRoundingModes={HALF_UP:'Half up',HALF_EVEN:'Half even',DOWN:'Round down'} as const;
export type RetainerRounding={precision:number;mode:keyof typeof retainerRoundingModes};
export const retainerOverageLabels = {
  no_charge:'No charge for excess hours',
  contract_hourly_at_period_end:'Adopted contract hourly rate effective on the period end date',
} as const;
export type RetainerOveragePolicy = keyof typeof retainerOverageLabels;
export const retainerPolicyLabels = {
  billable_expire: 'Billable hours · unused hours expire',
  all_expire: 'All approved hours · unused hours expire',
  billable_rollover: 'Billable hours · carry unused hours to the next service period',
  all_rollover: 'All approved hours · carry unused hours to the next service period',
} as const;
export type RetainerCapacityPolicy = keyof typeof retainerPolicyLabels;
export type ServiceDimension = {code:string;label:string;precision:number;unitPrice?:string;billingPrecision?:number};
export type ServicePeriodCharge = {startsOn:string; endsOn:string; amount:string};
export type RetainerPeriod = {startsOn: string; endsOn: string; includedHours: string; baseFee: string};
export type ContractTermsInput = {
  name: string; model: ContractModel; startsOn: string; endsOn: string; effectiveFrom: string;
  retainerRounding?: RetainerRounding | null;
  retainerOveragePolicy?: RetainerOveragePolicy | null;
  retainerCapacityPolicy?: RetainerCapacityPolicy | null;
  servicePeriodCharges?: ServicePeriodCharge[];
  serviceDimensions?: ServiceDimension[];
  retainerPeriods?: RetainerPeriod[];
  installments?: {dueOn: string; amount: string}[];
  currency: string; value: string; billingTerms: string; documents: CommercialDocument[];
};
export type ContractTerms = ContractTermsInput & {id: string; version: number};
export type ContractSummary = {id: string; number: string; clientId: string; latestVersion: number; terms: ContractTerms; currentTerms: ContractTerms | null};
export type ContractDetail = {id: string; number: string; clientId: string; latestVersion: number; versions: ContractTerms[]; termReviewPolicyId?:string};
export type CreateContractInput = ContractTermsInput & {number: string; clientId: string; reason: string};
export type AppendContractVersionInput = ContractTermsInput & {expectedVersion: number; reason: string};
export type CreateEngagementInput = {
  code: string; name: string; model: EngagementModel; ownerId: string; startsOn: string; endsOn: string;
  currency: string; budget: string; contractId: string | null; contractVersionId: string | null;
  clientId: string | null; attributionId: string | null; reason: string;
};
export type Engagement = Omit<CreateEngagementInput, 'reason'> & {id: string; status: 'Draft'; billable: boolean; origin: 'manual' | string};
export type CreatePurchaseOrderInput = {
  contractId: string; contractVersionId: string; number: string; value: string; currency: string;
  startsOn: string; endsOn: string; warningThresholdPercent: string; reason: string;
};
export type PurchaseOrder = Omit<CreatePurchaseOrderInput, 'reason'> & {id: string; status: 'Draft'};
export type CreateMilestoneInput = {engagementId: string; code: string; name: string; dueOn: string; amount: string; currency: string; reason: string};
export type Milestone = Omit<CreateMilestoneInput, 'reason'> & {id: string; status: 'Draft'; billingEligible: false};
export type CommercialChoice = {id: string; name: string};
export type CommercialAttribution = CommercialChoice & {code: string; catalogType: string};
export type CommercialWorkspace = {
  asOf: string; contracts: ContractSummary[]; engagements: Engagement[]; purchaseOrders: PurchaseOrder[]; milestones: Milestone[];
  choices: {clients: CommercialChoice[]; owners: CommercialChoice[]; attributions: CommercialAttribution[]};
  limits: {pageSize: number; truncated: Record<'contracts' | 'engagements' | 'purchaseOrders' | 'milestones' | 'clients' | 'owners' | 'attributions', boolean>};
  legacyMappings: {totalProjects: number; mappedProjects: number};
};

export type CommercialDraftingContext = Readonly<{
  request: ApiRequestContext; identityKey: string; canManage: boolean; canSetServicePolicy?:boolean; canValueUnits?:boolean; canViewEffortCost?:boolean; canRecordEffortCost?:boolean; canReconcileEffort?:boolean; canViewServiceMargin?:boolean; canViewFixedFeeEffort?:boolean; canViewFixedFeeCost?:boolean; canViewFixedFeeRisk?:boolean; canRecordFixedFeeProgress?:boolean; canRecordFixedFeeElapsed?:boolean; canViewFixedFeeMargin?:boolean; canRecordFixedFeeForecast?:boolean; canPrepareProjectCost?:boolean; canDecideProjectCost?:boolean; canApproveFixedFeeTransition?:boolean; canInspectRetainerRisks?:boolean; canConfigureRetainerRisk?:boolean; canConfigurePoRiskNotices?:boolean; canConfigureRiskNotices?:boolean; canConfigureMarginRiskNotices?:boolean; canSignFixedFeeStatement?:boolean; canRecordFixedFeeCost?:boolean; canRetainServiceMargin?:boolean; canIssueServiceUnits?:boolean; canValuePeriods?: boolean; canIssuePeriods?: boolean; canReviewPeriods?: boolean; canReviewUnits?: boolean; canCaptureUnits?: boolean; canReleasePurchaseOrder?: boolean; canIssueInstallment?: boolean; isCurrent: () => boolean;
}>;
const currentSession = () => {
  // Do not enter authService's legacy localStorage fallback for this workspace.
  try { return sessionStorage.getItem('workos_session') ? authService.getCurrentUser() : null; } catch { return null; }
};
const identityKey = () => {
  const user = currentSession();
  return user && JSON.stringify([user.id, user.employeeId, user.role, user.permissionRole, [...getEffectivePermissions(user)].sort()]);
};
// This lease protects frontend state only. API permissions and resolved row scope
// remain authoritative; no client-supplied actor or ownership is sent in bodies.
export const captureCommercialDraftingContext = (isCurrent = () => true): CommercialDraftingContext | null => {
  const user = currentSession();
  const scope = getOrganizationScope();
  if (!user || !scope || typeof scope.organizationId !== 'string' || !scope.organizationId.trim()
    || typeof scope.legalEntityId !== 'string' || !scope.legalEntityId.trim()) return null;
  const permissions = getEffectivePermissions(user);
  if (!permissions.includes('commercial.contracts.view')) return null;
  return {request: {scope: {...scope}, token: getToken()}, identityKey: identityKey()!,
    canSetServicePolicy: permissions.includes('commercial.service_units.policy'),
    canIssueServiceUnits: permissions.includes('commercial.service_units.issue'),
    canRecordFixedFeeProgress:permissions.includes('commercial.fixed_fee_progress.record'),
    canRecordFixedFeeElapsed:permissions.includes('commercial.fixed_fee_elapsed.record'),
    canPrepareProjectCost:permissions.includes('commercial.project_costs.prepare'),
    canDecideProjectCost:permissions.includes('commercial.project_costs.decide'),
    canViewFixedFeeMargin:permissions.includes('commercial.fixed_fee_margin.view'),
    canInspectRetainerRisks:!['Employee','TeamLead','ProjectManager','CountryDirector'].includes(user.role) &&
      ['employees.view','reports.view_utilization'].every(k=>permissions.includes(k)),
    canConfigureRetainerRisk:permissions.includes('commercial.retainer_risk.configure'),
    canConfigurePoRiskNotices:permissions.includes('commercial.po_risk.configure'),
    canConfigureMarginRiskNotices:permissions.includes('commercial.service_margin_risk.configure'),
    canConfigureRiskNotices:permissions.includes('commercial.fixed_fee_risk.configure'),
    canSignFixedFeeStatement:permissions.includes('commercial.fixed_fee_statement.sign'),
    canApproveFixedFeeTransition:permissions.includes('commercial.fixed_fee_transition.approve'),
    canRecordFixedFeeForecast:permissions.includes('commercial.fixed_fee_forecast.record'),
    canViewFixedFeeRisk:!['Employee','TeamLead','ProjectManager','CountryDirector'].includes(user.role) &&
      ['employees.view','reports.view_utilization','commercial.cost_candidates.view','commercial.fixed_fee_cost.view'].every(k=>permissions.includes(k)),
    canViewFixedFeeCost:['employees.view','reports.view_utilization','commercial.cost_candidates.view','commercial.fixed_fee_cost.view'].every(k=>permissions.includes(k)),
    canRecordFixedFeeCost:permissions.includes('commercial.fixed_fee_cost.record'),
    canViewFixedFeeEffort:['employees.view','reports.view_utilization'].every(k=>permissions.includes(k)),
    canViewServiceMargin:!['Employee','TeamLead','ProjectManager','CountryDirector'].includes(user.role) &&
      ['commercial.service_margin.view','commercial.service_cost.view','commercial.cost_candidates.view','employees.view','reports.view_utilization'].every(k=>permissions.includes(k)),
    canRetainServiceMargin:permissions.includes('commercial.service_margin.record'),
    canReconcileEffort:['commercial.service_units.decide','employees.view','reports.view_utilization'].every(k=>permissions.includes(k)),
    canRecordEffortCost:permissions.includes('commercial.service_cost.record'),
    canViewEffortCost:['commercial.service_cost.view','commercial.cost_candidates.view','employees.view'].every(k=>permissions.includes(k)),
    canValueUnits: permissions.includes('commercial.service_units.value'),
    canValuePeriods: permissions.includes('commercial.service_periods.value'),
    canIssuePeriods: permissions.includes('commercial.service_periods.issue'),
    canReviewPeriods: permissions.includes('commercial.service_periods.decide'),
    canReviewUnits: permissions.includes('commercial.service_units.decide'),
    canCaptureUnits: permissions.includes('commercial.service_units.capture'),
    canIssueInstallment: permissions.includes('commercial.fixed_fee_eligibility.issue'),
    canReleasePurchaseOrder: permissions.includes('commercial.purchase_orders.release'),
    canManage: permissions.includes('commercial.contracts.manage'), isCurrent};
};
export const isCommercialDraftingContextCurrent = (context: CommercialDraftingContext) => {
  const current = captureCommercialDraftingContext();
  return Boolean(context.isCurrent() && current && context.identityKey === current.identityKey
    && context.request.token === current.request.token
    && context.request.scope.organizationId === current.request.scope.organizationId
    && context.request.scope.legalEntityId === current.request.scope.legalEntityId);
};
export const assertCommercialDraftingContext = (context: CommercialDraftingContext | null, manage = false) => {
  if (!context || !isCommercialDraftingContextCurrent(context) || (manage && !context.canManage)) {
    throw new ApiClientError('Commercial drafting access changed. Reload for the current scope.', {status: 403});
  }
  return context;
};

export function fixedFeeWriteMessage(error:unknown,fallback:string) {
  return error instanceof ApiClientError && error.code==='FIXED_FEE_PERIOD_UNAVAILABLE'
    ? 'Check weekly coverage and financial locks in Reporting periods, then inspect the value again.'
    : fallback;
}

const invalid = () => new ApiClientError('Commercial drafting response could not be confirmed.', {status: 502});
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  return value as Record<string, unknown>;
};
const text = (value: unknown, allowEmpty = false): string => {
  if (typeof value !== 'string' || (!allowEmpty && !value.trim())) throw invalid();
  return value;
};
const nullableText = (value: unknown) => value === null ? null : text(value);
const integer = (value: unknown, min = 0) => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) throw invalid();
  return value;
};
const flag = (value: unknown) => { if (typeof value !== 'boolean') throw invalid(); return value; };
const date = (value: unknown) => {
  const result = text(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || !Number.isFinite(Date.parse(result))
    || new Date(result).toISOString().slice(0, 10) !== result) throw invalid();
  return result;
};
const currency = (value: unknown) => { const result = text(value); if (!/^[A-Z]{3}$/.test(result)) throw invalid(); return result; };
const decimal = (value: unknown) => { const result = text(value); if (!/^(?:0|[1-9]\d{0,13})(?:\.\d{1,4})?$/.test(result)) throw invalid(); return result; };
const registerMoney = (value: unknown) => {
  const result=text(value);
  if (!/^(?:0|[1-9]\d{0,15})(?:\.\d{1,4})?$/.test(result)) throw invalid();
  return result;
};
const percent = (value: unknown) => { const result = text(value); if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(result) || Number(result) > 100) throw invalid(); return result; };
const model = <T extends string>(value: unknown, allowed: readonly T[]): T => { if (!allowed.includes(value as T)) throw invalid(); return value as T; };
const rows = <T>(value: unknown, normalize: (row: unknown) => T): T[] => {
  if (!Array.isArray(value)) throw invalid();
  return value.map(normalize);
};
const documents = (value: unknown) => {
  if (!Array.isArray(value) || value.length > 10) throw invalid();
  return rows(value, row => {
  const item = object(row); const url = text(item.url);
  let parsed: URL; try { parsed = new URL(url); } catch { throw invalid(); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw invalid();
  return {name: text(item.name), url};
  });
};
const normalizeRounding = (value:unknown):RetainerRounding => {
  const r=object(value),precision=integer(r.precision);
  if (precision>4) throw invalid();
  return {precision,mode:model(r.mode,['HALF_UP','HALF_EVEN','DOWN'] as const)};
};
const normalizeServiceDimensions = (value:unknown, contractModel:unknown): ServiceDimension[] => {
  if (contractModel !== 'managed_service' || !Array.isArray(value) || value.length>50) throw invalid();
  const seen=new Set<string>();
  return rows(value,entry=>{
    const unit=object(entry), code=text(unit.code), label=text(unit.label), precision=integer(unit.precision);
    if (Object.keys(unit).some(key=>!['code','label','precision','unitPrice','billingPrecision'].includes(key)) || !/^[A-Z][A-Z0-9_]{0,39}$/.test(code) || seen.has(code) ||
        !label || label!==label.trim() || [...label].length>80 || /[\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff]/u.test(label) || precision>4) throw invalid();
    seen.add(code);
    if (unit.unitPrice!==undefined && (typeof unit.unitPrice!=='string' || !/^(?:0|[1-9]\d{0,13})(?:\.\d{1,4})?$/.test(unit.unitPrice))) throw invalid();
    const billingPrecision=unit.billingPrecision===undefined?undefined:integer(unit.billingPrecision);
    if (billingPrecision!==undefined && (unit.unitPrice===undefined || billingPrecision>4)) throw invalid();
    return {code,label,precision,...(billingPrecision!==undefined?{billingPrecision}:{}),...(typeof unit.unitPrice==='string'?{unitPrice:unit.unitPrice}:{})};
  });
};
const normalizeServicePeriodCharges = (contract: Record<string, unknown>): ServicePeriodCharge[] => {
  const terms = contract.servicePeriodCharges;
  if (contract.model !== 'managed_service' || !Array.isArray(terms) || terms.length > 120) throw invalid();
  let previousEnd = '';
  return rows(terms, value => {
    const term = object(value), startsOn = date(term.startsOn), endsOn = date(term.endsOn), amount = decimal(term.amount);
    if (Object.keys(term).length !== 3 || startsOn < date(contract.startsOn) || endsOn > date(contract.endsOn) ||
        startsOn > endsOn || startsOn <= previousEnd || !/[1-9]/.test(amount)) throw invalid();
    previousEnd = endsOn;
    return {startsOn, endsOn, amount};
  });
};
const normalizeTerms = (value: unknown): ContractTerms => {
  const item = object(value);
  return {id: text(item.id), version: integer(item.version, 1), name: text(item.name), model: model(item.model, COMMERCIAL_CONTRACT_MODELS),
    startsOn: date(item.startsOn), endsOn: date(item.endsOn), effectiveFrom: date(item.effectiveFrom), currency: currency(item.currency),
    value: decimal(item.value), billingTerms: text(item.billingTerms), documents: documents(item.documents),
    ...(item.retainerRounding == null ? {} : {retainerRounding:normalizeRounding(item.retainerRounding)}),
    ...(item.retainerOveragePolicy == null ? {} : {retainerOveragePolicy:model(item.retainerOveragePolicy,Object.keys(retainerOverageLabels) as RetainerOveragePolicy[])}),
    ...(item.retainerCapacityPolicy == null ? {} : {retainerCapacityPolicy:model(item.retainerCapacityPolicy,Object.keys(retainerPolicyLabels) as RetainerCapacityPolicy[])}),
    ...(item.servicePeriodCharges === undefined ? {} : {servicePeriodCharges:normalizeServicePeriodCharges(item)}),
    ...(item.serviceDimensions === undefined ? {} : {serviceDimensions:normalizeServiceDimensions(item.serviceDimensions,item.model)}),
    ...(item.retainerPeriods === undefined ? {} : {retainerPeriods: rows(item.retainerPeriods, value => {
      const period = object(value);
      return {startsOn: date(period.startsOn), endsOn: date(period.endsOn), includedHours: decimal(period.includedHours), baseFee: decimal(period.baseFee)};
    })}),
    ...(item.installments === undefined ? {} : {installments: rows(item.installments, value => {
      const installment = object(value);
      return {dueOn: date(installment.dueOn), amount: decimal(installment.amount)};
    })})};
};
const normalizeContractSummary = (value: unknown): ContractSummary => {
  const item = object(value);
  const latestVersion = integer(item.latestVersion, 1);
  const terms = normalizeTerms(item.terms);
  const currentTerms = item.currentTerms === null ? null : normalizeTerms(item.currentTerms);
  if (terms.version !== latestVersion || (currentTerms && currentTerms.version > latestVersion)) throw invalid();
  return {id: text(item.id), number: text(item.number), clientId: text(item.clientId), latestVersion, terms, currentTerms};
};
export const normalizeCommercialContract = (value: unknown): ContractDetail => {
  const item = object(value); const versions = rows(item.versions, normalizeTerms); const latestVersion = integer(item.latestVersion, 1);
  if (!versions.length || versions.length !== latestVersion || latestVersion > 200 || !versions.some(version => version.version === latestVersion)
    || new Set(versions.map(version => version.version)).size !== versions.length) throw invalid();
  return {id: text(item.id), number: text(item.number), clientId: text(item.clientId), latestVersion, versions,
    ...(item.termReviewPolicyId===undefined?{}:{termReviewPolicyId:z.string().uuid().parse(item.termReviewPolicyId)})};
};
const normalizeEngagement = (value: unknown): Engagement => {
  const item = object(value);
  if (item.status !== 'Draft' || item.origin !== 'manual'
    || (['internal', 'pre_sales'].includes(String(item.model)) && item.billable !== false)) throw invalid();
  return {id: text(item.id), code: text(item.code), name: text(item.name), model: model(item.model, ENGAGEMENT_MODELS),
    ownerId: text(item.ownerId), startsOn: date(item.startsOn), endsOn: date(item.endsOn), currency: currency(item.currency), budget: decimal(item.budget),
    contractId: nullableText(item.contractId), contractVersionId: nullableText(item.contractVersionId), clientId: nullableText(item.clientId),
    attributionId: nullableText(item.attributionId), status: 'Draft', billable: flag(item.billable), origin: text(item.origin)};
};
const normalizePurchaseOrder = (value: unknown): PurchaseOrder => {
  const item = object(value); if (item.status !== 'Draft') throw invalid();
  return {id: text(item.id), contractId: text(item.contractId), contractVersionId: text(item.contractVersionId), number: text(item.number),
    value: decimal(item.value), currency: currency(item.currency), startsOn: date(item.startsOn), endsOn: date(item.endsOn),
    warningThresholdPercent: percent(item.warningThresholdPercent), status: 'Draft'};
};
const normalizeMilestone = (value: unknown): Milestone => {
  const item = object(value); if (item.status !== 'Draft' || item.billingEligible !== false) throw invalid();
  return {id: text(item.id), engagementId: text(item.engagementId), code: text(item.code), name: text(item.name), dueOn: date(item.dueOn),
    amount: decimal(item.amount), currency: currency(item.currency), status: 'Draft', billingEligible: false};
};
const normalizeChoice = (value: unknown): CommercialChoice => { const item = object(value); return {id: text(item.id), name: text(item.name)}; };
export const normalizeCommercialWorkspace = (value: unknown): CommercialWorkspace => {
  const item = object(value); const choices = object(item.choices); const limits = object(item.limits); const truncated = object(limits.truncated);
  const mappings = object(item.legacyMappings);
  if (limits.pageSize !== 200 || ['contracts', 'engagements', 'purchaseOrders', 'milestones'].some(key => !Array.isArray(item[key]) || (item[key] as unknown[]).length > 200)
    || ['clients', 'owners', 'attributions'].some(key => !Array.isArray(choices[key]) || (choices[key] as unknown[]).length > 200)
    || integer(mappings.mappedProjects) > integer(mappings.totalProjects)) throw invalid();
  return {asOf: date(item.asOf), contracts: rows(item.contracts, normalizeContractSummary), engagements: rows(item.engagements, normalizeEngagement),
    purchaseOrders: rows(item.purchaseOrders, normalizePurchaseOrder), milestones: rows(item.milestones, normalizeMilestone),
    choices: {clients: rows(choices.clients, normalizeChoice), owners: rows(choices.owners, normalizeChoice), attributions: rows(choices.attributions, row => {
      const choice = normalizeChoice(row); const attribution = object(row); return {...choice, code: text(attribution.code), catalogType: model(attribution.catalogType, ['business_unit', 'cost_centre'])};
    })},
    limits: {pageSize: integer(limits.pageSize, 1), truncated: {
      contracts: flag(truncated.contracts), engagements: flag(truncated.engagements), purchaseOrders: flag(truncated.purchaseOrders), milestones: flag(truncated.milestones),
      clients: flag(truncated.clients), owners: flag(truncated.owners), attributions: flag(truncated.attributions)}},
    legacyMappings: {totalProjects: integer(mappings.totalProjects), mappedProjects: integer(mappings.mappedProjects)}};
};

const PREFIX = '/api/v1/commercial-drafting';
const request = async <T>(context: CommercialDraftingContext | null, method: 'GET' | 'POST', path: string, body: unknown, normalize: (value: unknown) => T, manage=method==='POST') => {
  const owner = assertCommercialDraftingContext(context, manage);
  const result = await api.requestWithContext<unknown>(method, `${PREFIX}${path}`, body, owner.request);
  assertCommercialDraftingContext(owner, manage);
  return normalize(result);
};
// Explicit allowlists keep strict commands free of response/actor/scope fields.
const termsBody = (input: ContractTermsInput) => ({name: input.name, model: input.model, startsOn: input.startsOn,
  endsOn: input.endsOn, effectiveFrom: input.effectiveFrom, currency: input.currency, value: input.value,
  ...(input.retainerRounding !== undefined && {retainerRounding:input.retainerRounding}),
  ...(input.retainerOveragePolicy !== undefined && {retainerOveragePolicy:input.retainerOveragePolicy}),
  ...(input.retainerCapacityPolicy !== undefined && {retainerCapacityPolicy:input.retainerCapacityPolicy}),
  ...(input.servicePeriodCharges && {servicePeriodCharges:input.servicePeriodCharges.map(({startsOn,endsOn,amount})=>({startsOn,endsOn,amount}))}),
  ...(input.serviceDimensions && {serviceDimensions:input.serviceDimensions.map(({code,label,precision,unitPrice,billingPrecision})=>({code,label,precision,...(billingPrecision!==undefined?{billingPrecision}:{}),...(unitPrice!==undefined?{unitPrice}:{})}))}),
  ...(input.retainerPeriods && {retainerPeriods: input.retainerPeriods.map(({startsOn, endsOn, includedHours, baseFee}) => ({startsOn, endsOn, includedHours, baseFee}))}),
  ...(input.installments && {installments: input.installments.map(({dueOn, amount}) => ({dueOn, amount}))}),
  billingTerms: input.billingTerms, documents: input.documents.map(document => ({name: document.name, url: document.url}))});
export type PurchaseOrderRelease = {actorId:string; activeRole:string; approvalReference:string; reason:string; releasedAt:string};
const poReviewId=z.string().uuid();
const poReviewTerms=z.object({orderId:z.string(),contractId:z.string(),contractVersionId:z.string(),currency:z.string().regex(/^[A-Z]{3}$/),
  value:costDecimal,startsOn:z.string().date(),endsOn:z.string().date(),warningThresholdPercent:costDecimal,
  lifecycleId:z.string(),amendmentId:z.string().nullable()}).strict();
const poReviewReceipt=z.object({id:poReviewId,policyId:poReviewId,status:commercialReviewStatus,...commercialWithdrawalFields,
  stage:z.number().int().min(0).max(9).nullable(),stageDeadline:commercialStageDeadline,stageNoticeHistory:commercialStageNoticeHistory,delegations:commercialReviewDelegationEvidence,terms:poReviewTerms,reason:z.string(),owns:z.boolean(),canDecide:z.boolean(),
  history:z.array(z.object({sequence:z.number().int().min(0).max(10),outcome:z.enum(['Submitted','Approved','Rejected']),
    actorId:poReviewId,role:z.string(),reason:z.string(),createdAt:z.string().datetime({offset:true}).optional(),
    delegationBindingId:commercialReviewDelegationReference}).strict()).max(11)}).strict();
const scopedPoReviewReceipt=poReviewReceipt.refine(validCommercialReviewDelegationHistory);
const poReviewWorkspace=z.object({currentPolicyId:poReviewId.nullable(),latestPolicyId:poReviewId.nullable(),today:z.string().date(),
  canPropose:z.boolean(),latestStageDueMinutes:commercialStageDueMinutes,latestStageNotices:commercialStageNoticeSettings,
  nextBefore:commercialReviewNextBefore,drafts:z.array(scopedPoReviewReceipt).max(20)}).strict();
export type PurchaseOrderReviewWorkspace=z.infer<typeof poReviewWorkspace>;
export type PurchaseOrderReview=z.infer<typeof poReviewReceipt>;
const reviewPath=(order:PurchaseOrder)=>`/purchase-orders/${encodeURIComponent(order.id)}/release-reviews`;
const reviewReceipt=(value:unknown,order:PurchaseOrder,id?:string,requireCurrentPin=true)=>{
  const review=scopedPoReviewReceipt.parse(value);
  if (review.terms.orderId!==order.id || (requireCurrentPin&&review.terms.contractVersionId!==order.contractVersionId) || (id&&review.id!==id)) throw invalid();
  return review;
};
const contractReview=z.object({contractId:z.string(),id:poReviewId,policyId:poReviewId,status:poReviewReceipt.shape.status,...commercialWithdrawalFields,
  stage:poReviewReceipt.shape.stage,stageDeadline:commercialStageDeadline,stageNoticeHistory:commercialStageNoticeHistory,delegations:commercialReviewDelegationEvidence,history:poReviewReceipt.shape.history,terms:z.record(z.string(),z.unknown()),
  previousTerms:z.record(z.string(),z.unknown()),reason:z.string(),owns:z.boolean(),canDecide:z.boolean(),publishedVersionId:z.string().nullable()}).strict()
  .refine(validCommercialReviewDelegationHistory);
const contractReviewWorkspace=poReviewWorkspace.extend({drafts:z.array(contractReview).max(20)});
export type ContractTermReview=Omit<z.infer<typeof contractReview>,'terms'|'previousTerms'>&{terms:ContractTerms;previousTerms:ContractTerms};
export type ContractTermReviewWorkspace=Omit<z.infer<typeof contractReviewWorkspace>,'drafts'>&{drafts:ContractTermReview[]};
const contractReviewPath=(id:string)=>`/contracts/${encodeURIComponent(id)}/term-reviews`;
const contractReviewReceipt=(value:unknown,contractId:string,id?:string):ContractTermReview=>{
  const row=contractReview.parse(value);
  if (row.contractId!==contractId || (id&&row.id!==id)) throw invalid();
  const reviewTerms=(material:Record<string,unknown>)=>{
    const {serviceDimensions,servicePeriodCharges,...terms}=material;
    if (terms.model==='managed_service') return normalizeTerms({...terms,serviceDimensions,servicePeriodCharges});
    if (![serviceDimensions,servicePeriodCharges].every(items=>Array.isArray(items)&&items.length===0)) throw invalid();
    return normalizeTerms(terms);
  };
  const previousTerms=reviewTerms(row.previousTerms);
  const terms=reviewTerms({...row.terms,id:row.publishedVersionId??row.id,version:previousTerms.version+1});
  return {...row,previousTerms,terms};
};
const releaseResponse = (value:unknown, order:PurchaseOrder): PurchaseOrderRelease | null => {
  const row=object(value);
  if (row.orderId !== order.id || row.contractVersionId !== order.contractVersionId) throw invalid();
  if (row.release === null) return null;
  const release=object(row.release);
  const releasedAt=text(release.releasedAt);
  if (!Number.isFinite(Date.parse(releasedAt))) throw invalid();
  return {actorId:text(release.actorId), activeRole:text(release.activeRole), approvalReference:text(release.approvalReference),
    reason:text(release.reason), releasedAt};
};
const installmentReceipts = (value: unknown) => rows(object(value).receipts, entry => {
  const r = object(entry);
  return {eventId:text(r.eventId), itemId:text(r.itemId), installment:integer(r.installment,1),
    contractVersionId:text(r.contractVersionId), engagementId:text(r.engagementId), eligibleOn:date(r.eligibleOn),
    dueOn:date(r.dueOn), currency:currency(r.currency), amount:decimal(r.amount),identityCurrent:flag(r.identityCurrent)};
});
const statementHash=(v:unknown)=>{const s=text(v);if (!/^[a-f0-9]{64}$/.test(s)) throw invalid();return s;};
const statementReceipt=(value:unknown)=>{
  const r=object(value);
  const d=r.review==null ? null : object(r.review);
  if (d && d.statementId!==r.id) throw invalid();
  const review=d && {id:text(d.id),decision:model(d.decision,['Approved','Rejected'] as const),reason:text(d.reason),
    actorId:text(d.actorId),activeRole:text(d.activeRole),createdAt:text(d.createdAt)};
  return {review,currentPreparer:r.currentPreparer===true,id:text(r.id),sequence:integer(r.sequence,1),previousId:nullableText(r.previousId),sourceHash:statementHash(r.sourceHash),
    actorId:text(r.actorId),activeRole:text(r.activeRole),createdAt:text(r.createdAt),reason:text(r.reason)};
};
const statementEvidence=(value:unknown,contractId:string,version:ContractTerms,startsOn:string)=>{
  const e=object(value),p=object(e.price),price=object(p.periodPrice),rounding=normalizeRounding(e.rounding);
  if (e.format!=='retainer-statement/1' || e.contractId!==contractId || e.versionId!==version.id || p.startsOn!==startsOn ||
      e.currency!==version.currency || rounding.mode!==version.retainerRounding?.mode || rounding.precision!==version.retainerRounding?.precision) throw invalid();
  const quantity=(v:unknown)=>{const s=text(v);if (!/^\d+(?:\.\d+)?$/.test(s)) throw invalid();return s;};
  const periods=rows(e.periods,item=>{
    const r=object(item),entries=rows(r.entries,item=>{const w=object(item);return {entryId:text(w.entryId),decisionId:text(w.decisionId),
      workerId:text(w.workerId),submissionId:text(w.submissionId),projectId:text(w.projectId),engagementId:text(w.engagementId),workDate:date(w.workDate),hours:quantity(w.hours),billable:flag(w.billable)};});
    const entryCount=integer(r.entryCount); if (entryCount<entries.length) throw invalid();
    return {entryCount,startsOn:date(r.startsOn),endsOn:date(r.endsOn),entries};
  });
  const source=p.source ? object(p.source) : null;
  const totalEntries=integer(e.totalEntries),entryOffset=integer(e.entryOffset),nextOffset=e.nextOffset===null?null:integer(e.nextOffset);
  if (totalEntries!==periods.reduce((n,p)=>n+p.entryCount,0) || entryOffset>totalEntries ||
    periods.reduce((n,p)=>n+p.entries.length,0)!==Math.min(100,totalEntries-entryOffset) ||
    nextOffset!==(entryOffset+100<totalEntries?entryOffset+100:null)) throw invalid();
  return {periods,entryOffset,nextOffset,totalEntries,closed:flag(e.closed),baseFee:quantity(price.baseFee),overage:quantity(price.overage),total:quantity(price.total),
    adoptionId:source ? text(source.adoptionId) : null,approvalId:source ? text(source.approvalId) : null,
    rate:source ? quantity(source.hourlyRate) : null};
};
export type ServiceUnitInput = {versionId:string;serviceDate:string;dimensionCode:string;quantity:string;sourceReference:string;effortHours?:string};
type UnitDecision='Accepted'|'Rejected';
const normalizeUnitReview=(value:unknown,evidenceId:string)=>{
  const r=object(value);
  if(r.evidenceId!==evidenceId) throw invalid();
  return {id:text(r.id),decision:model(r.decision,['Accepted','Rejected'] as const),reason:text(r.reason),createdAt:text(r.createdAt)};
};
const unitPolicy=(value:unknown)=>{
  const r=object(value),profile=model(r.profile,['accepted_unit','approved_period','disabled'] as const);
  const precision=r.precision===null?null:integer(r.precision);
  if ((profile==='disabled')!==(precision===null) || (precision!==null && precision>4)) throw invalid();
  return {id:text(r.id),effectiveFrom:date(r.effectiveFrom),profile,precision,reason:text(r.reason),ownerId:text(r.ownerId)};
};
const unitValue=(value:unknown,evidenceId:string)=>{
  const r=object(value);
  if(r.evidenceId!==evidenceId) throw invalid();
  const amount=text(r.amount);
  if(!/^\d+(?:\.\d{1,4})?$/.test(amount)) throw invalid();
  return {id:text(r.id),reviewId:text(r.reviewId),policyId:text(r.policyId),versionId:text(r.versionId),quantity:text(r.quantity),unitPrice:decimal(r.unitPrice),currency:currency(r.currency),amount};
};
const effortReconciliationLabels:Record<string,string>={
  matched:'Recorded effort matches approved work.', hours_differ:'Recorded and approved hours differ.',
  no_recorded_effort:'No effort was recorded.', pending_review:'Service evidence awaits review.', rejected:'Service evidence was rejected.',
  ambiguous_reference:'Multiple service receipts share this work reference.', no_approved_work:'No approved work has this reference.',
  unverified_work:'Approved work could not be verified against the retained submission and contract terms.'
};
const serviceEngPath=(id:string)=>'/engagements/'+encodeURIComponent(id);
const serviceValuePath=(eng:string,id:string)=>serviceEngPath(eng)+'/service-unit-evidence/'+encodeURIComponent(id)+'/valuation';
const baseCurrencyCode=z.string().regex(/^[A-Z]{3}$/);
const baseCurrencyPrecision=z.number().int().min(0).max(4);
const baseCurrencyRounding=z.enum(['HALF_UP','HALF_EVEN','DOWN']);
const datedBaseRate=z.object({
  id:z.string().uuid(),revision:z.number().int().positive(),rate:z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,12})?$/),
  rateOn:z.string().date(),fromCurrency:baseCurrencyCode,toCurrency:baseCurrencyCode,sourceReference:z.string().min(1),
}).strict();
const forecastBaseAmount=z.string().regex(/^\d+(\.\d{1,4})?$/);
const forecastBaseMargin=z.string().regex(/^-?\d+(\.\d{1,4})?$/);
const forecastBasePercent=z.string().regex(/^-?\d+\.\d{2}$/).nullable();
const forecastBaseResult=z.object({currency:baseCurrencyCode,expectedRevenue:forecastBaseAmount,
  estimatedLaborCost:forecastBaseAmount,laborMargin:forecastBaseMargin,marginPercent:forecastBasePercent}).strict();
const forecastBaseSaved=z.object({
  id:z.string().uuid(),forecastId:z.string().uuid(),rateId:z.string().uuid(),revision:z.number().int().positive(),
  previousId:z.string().uuid().nullable(),precision:baseCurrencyPrecision,rounding:baseCurrencyRounding,
  rateEvidence:datedBaseRate,result:z.discriminatedUnion('version',[
    forecastBaseResult.extend({version:z.literal('fixed-fee-base-forecast/1')}),
    forecastBaseResult.extend({version:z.literal('fixed-fee-base-forecast/2'),projectCosts:z.object({
      amount:forecastBaseAmount,entries:z.number().int().nonnegative(),sourceHash:z.string().regex(/^[a-f0-9]{64}$/),
      totalCost:forecastBaseAmount,grossMargin:forecastBaseMargin,marginPercent:forecastBasePercent,
    }).strict()}),
  ]),
  actorId:z.string().uuid(),activeRole:z.string().min(1),requestId:z.string().uuid(),reason:z.string().min(3),createdAt:z.string().datetime(),
}).strict().refine(v=>v.rateEvidence.id===v.rateId && v.result.currency===v.rateEvidence.toCurrency &&
  (v.revision===1)===(v.previousId===null) && (v.result.marginPercent===null)===!/[1-9]/.test(v.result.expectedRevenue) &&
  (v.result.version==='fixed-fee-base-forecast/1' || (v.result.projectCosts.marginPercent===null)===(v.result.marginPercent===null)));
const baseCurrencyRevisionCommand=z.object({
  requestId:z.string().uuid(),rateId:z.string().uuid(),previousId:z.string().uuid().nullable(),
  precision:baseCurrencyPrecision,rounding:baseCurrencyRounding,reason:z.string().trim().min(3).max(1000),
}).strict();
export type BaseCurrencyRevisionCommand=z.infer<typeof baseCurrencyRevisionCommand>;
const serviceMarginBaseCommand=baseCurrencyRevisionCommand.extend({rateId:z.string().uuid().nullable(),profileId:z.string().uuid()});
export type ServiceMarginBaseCommand=z.infer<typeof serviceMarginBaseCommand>;
export type ServiceMarginBaseSource={engagementId:string;monthStart:string;version:number;currency:string};
const serviceMarginAmount=z.string().regex(/^-?\d+(\.\d{1,4})?$/);
const serviceMarginBaseRevision=z.object({
  id:z.string().uuid(),marginId:z.string().uuid(),profileId:z.string().uuid(),rateId:z.string().uuid().nullable(),
  rateDate:z.string().date(),revision:z.number().int().positive(),previousId:z.string().uuid().nullable(),
  precision:baseCurrencyPrecision,rounding:baseCurrencyRounding,rateEvidence:datedBaseRate.nullable(),
  result:z.object({version:z.literal('managed-service-base-month/1'),currency:baseCurrencyCode,billable:serviceMarginAmount,
    retainedCost:serviceMarginAmount,margin:serviceMarginAmount.nullable(),marginPercent:z.string().regex(/^-?\d+\.\d{2}$/).nullable()}).strict(),
  actorId:z.string().uuid(),activeRole:z.string().min(1),reason:z.string().min(3),requestId:z.string().uuid(),createdAt:z.string().datetime(),
}).strict().refine(v=>(v.revision===1)===(v.previousId===null) && (v.rateEvidence?.id ?? null)===v.rateId &&
  (!v.rateEvidence || (v.rateEvidence.rateOn===v.rateDate && v.rateEvidence.toCurrency===v.result.currency)));
const serviceMarginBasePath=(selection:ServiceMarginBaseSource)=>
  serviceEngPath(selection.engagementId)+'/service-period-margin/'+encodeURIComponent(z.string().date().regex(/-01$/).parse(selection.monthStart))
  +'/versions/'+z.number().int().min(1).max(2147483647).parse(selection.version)+'/base-currency';
const serviceMarginBaseSelection=(selection:ServiceMarginBaseSource)=>({
  engagementId:z.literal(selection.engagementId),monthStart:z.literal(selection.monthStart),sourceVersion:z.literal(selection.version),
  marginId:z.string().uuid(),
});
export type FixedFeeBaseForecastSource={id:string;version:number;through:string;currency:string};
const fixedFeeBasePath=(eng:string,source:FixedFeeBaseForecastSource)=>
  serviceEngPath(eng)+'/fixed-fee-forecast/'+z.string().uuid().parse(source.id)+'/base-currency';
const forecastRateMatches=(rate:z.infer<typeof datedBaseRate>,source:FixedFeeBaseForecastSource)=>
  rate.rateOn===source.through && rate.fromCurrency===source.currency && rate.fromCurrency!==rate.toCurrency;
const retainerBaseSaved=z.object({
  id:z.string().uuid(),statementId:z.string().uuid(),reviewId:z.string().uuid(),rateId:z.string().uuid(),
  revision:z.number().int().positive(),previousId:z.string().uuid().nullable(),
  precision:baseCurrencyPrecision,rounding:baseCurrencyRounding,rateEvidence:datedBaseRate,
  result:z.object({version:z.literal('retainer-base-statement/1'),currency:baseCurrencyCode,
    baseFee:z.string().regex(/^\d+(\.\d{1,4})?$/),overage:z.string().regex(/^\d+(\.\d{1,4})?$/),
    total:z.string().regex(/^\d+(\.\d{1,4})?$/)}).strict(),
  actorId:z.string().uuid(),activeRole:z.string().min(1),requestId:z.string().uuid(),reason:z.string().min(3),
  createdAt:z.string().datetime(),
}).strict().refine(v=>v.rateEvidence.id===v.rateId && v.result.currency===v.rateEvidence.toCurrency &&
  (v.revision===1)===(v.previousId===null) && sumExactAmounts([v.result.baseFee,v.result.overage])===sumExactAmounts([v.result.total]));
export type RetainerBaseStatementSource={contractId:string;versionId:string;startsOn:string;endsOn:string;currency:string;
  statementId:string;reviewId:string};
const retainerBasePath=(s:RetainerBaseStatementSource)=>'/contracts/'+encodeURIComponent(s.contractId)
  +'/versions/'+encodeURIComponent(s.versionId)+'/retainer-statements/'+encodeURIComponent(s.startsOn)
  +'/'+z.string().uuid().parse(s.statementId)+'/base-currency';
const retainerRateMatches=(rate:z.infer<typeof datedBaseRate>,s:RetainerBaseStatementSource)=>
  rate.rateOn===s.endsOn && rate.fromCurrency===s.currency && rate.fromCurrency!==rate.toCurrency;
export const commercialDraftingService = {
  serviceRegister(eng:string,id:string,reviewId:string,context:CommercialDraftingContext,command?:{reason:string},source:'unit'|'period'='unit') {
    if(source==='period' && !assertCommercialDraftingContext(context).canIssuePeriods) throw invalid();
    const collection=source==='period'?'/service-period-reviews/':'/service-unit-evidence/';
    return request(context,command?'POST':'GET',serviceEngPath(eng)+collection+encodeURIComponent(id)+'/billing',command && {reviewId,reason:command.reason},v=>{
      const r=object(v);
      const charge=r.charge===null?null:object(r.charge),receipt=r.receipt===null?null:object(r.receipt);
      if ((charge && charge.reviewId!==reviewId) || (receipt && receipt.reviewId!==reviewId) || (charge && receipt)) throw invalid();
      const money=(row:Record<string,unknown>)=>{const amount=text(row.amount);if (!/^\d{1,16}(?:\.\d{1,4})?$/.test(amount)) throw invalid();return {amount,currency:currency(row.currency)};};
      return {charge:charge && money(charge),receipt:receipt && {...money(receipt),itemId:text(receipt.itemId),eventId:text(receipt.eventId),eligibleOn:date(receipt.eligibleOn)}};
    },false);
  },
  servicePeriodReview(contractId:string,version:ContractTerms,term:ServicePeriodCharge,context:CommercialDraftingContext,command?:{decision:'Approved'|'Rejected';reason:string}) {
    if (command && !assertCommercialDraftingContext(context).canReviewPeriods) throw invalid();
    const path='/contracts/'+encodeURIComponent(contractId)+'/versions/'+encodeURIComponent(version.id)+'/service-periods/'+term.startsOn+'/review';
    return request(context,command?'POST':'GET',path,command,value=>{
      const result=object(value);
      if (result.review===null && !command) return null;
      const r=object(result.review), decision=model(r.decision,['Approved','Rejected'] as const);
      const amount=decimal(r.amount), reason=text(r.reason);
      const canonical=(n:string)=>n.replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'');
      if (r.contractId!==contractId || r.versionId!==version.id || r.startsOn!==term.startsOn || r.endsOn!==term.endsOn ||
          r.currency!==version.currency || canonical(amount)!==canonical(term.amount) || (command && (decision!==command.decision || reason!==command.reason.trim()))) throw invalid();
      return {id:text(r.id),decision,reason};
    },false);
  },
  fixedFeeProgress(eng:string,through:string,context:CommercialDraftingContext,options:{version?:number;command?:{expectedVersion:number;expectedToken:string}}={}) {
    const current=assertCommercialDraftingContext(context),cmd=options.command;
    if (!current.canViewFixedFeeRisk || (cmd && !current.canRecordFixedFeeProgress)) throw invalid();
    const path=serviceEngPath(eng)+'/fixed-fee-progress',query=new URLSearchParams({through});
    if (options.version) query.set('version',String(options.version));
    const report=z.object({engagementId:z.literal(eng),through:z.literal(through),profile:z.literal('approved_delivery_effort_v1'),
      policyVersion:z.string().min(1),contractVersionId:z.string().min(1),approvalReference:z.string().min(1),policyOwner:z.string().uuid(),
      effectiveFrom:z.string().date(),startsOn:z.string().date(),endsOn:z.string().date(),currency:z.string().regex(/^[A-Z]{3}$/),
      allocation:costDecimal,budgetHours:costDecimal,precision:z.number().int().min(0).max(4),lifecycleId:z.string().min(1),parentLifecycleId:z.string().min(1),
      billableHours:costDecimal,nonBillableHours:costDecimal,verifiedHours:costDecimal,entries:z.number().int().nonnegative(),
      unresolved:z.number().int().nonnegative(),amount:costDecimal.nullable()}).strict();
    return request(context,cmd?'POST':'GET',cmd?path:path+'?'+query,cmd?{through,...cmd}:undefined,value=>{
      const data=z.object({report:report.nullable(),token:z.string().regex(/^[a-f0-9]{64}$/).nullable(),latestVersion:z.number().int().nonnegative(),
        saved:z.object({id:z.string().uuid(),version:z.number().int().positive(),report}).strict().nullable()}).strict().parse(value);
      if ((options.version && data.saved?.version!==options.version) || (cmd && (!data.saved || cmd.expectedToken!==data.token))) throw invalid();
      return data;
    },false);
  },
  riskDeliveryStatus(eng:string,context:CommercialDraftingContext,model:'fixed_fee'|'managed_service'='fixed_fee') {
    const monthly=model==='managed_service',current=assertCommercialDraftingContext(context);
    if (!(monthly?current.canConfigureMarginRiskNotices:current.canConfigureRiskNotices)) throw invalid();
    const scan=z.object({scanDate:z.string().date(),scanFailure:z.literal('EVALUATION_UNAVAILABLE').nullable()}).strict();
    const history=z.object({attempt:z.number().int().positive(),at:z.string().datetime({offset:true}),
      failure:z.enum(['POLICY_UNAVAILABLE','RECIPIENTS_UNAVAILABLE','DELIVERY_UNAVAILABLE']).nullable()}).strict();
    const event=z.object({history:z.array(history).max(5),metric:monthly?z.literal('margin'):z.enum(['effort','laborCost']),...(monthly?{marginVersionId:z.string().uuid()}:{}),through:z.string().date(),sourceAmendmentId:z.string(),
      attempts:z.number().int().nonnegative(),failure:z.enum(['POLICY_UNAVAILABLE','RECIPIENTS_UNAVAILABLE','DELIVERY_UNAVAILABLE']).nullable(),
      deliveredAt:z.string().datetime().nullable(),nextAttempt:z.string().datetime().nullable()}).strict();
    return request(context,'GET',serviceEngPath(eng)+(monthly?'/service-margin-risk-deliveries':'/fixed-fee-risk-deliveries'),undefined,
      value=>z.object({engagementId:z.literal(eng),scan:scan.nullable(),events:z.array(event).max(20)}).strict().parse(value),false);
  },
  retainerDeliveryStatus(versionId:string,context:CommercialDraftingContext) {
    if (!assertCommercialDraftingContext(context).canConfigureRetainerRisk) throw invalid();
    const failure=z.enum(['POLICY_UNAVAILABLE','RECIPIENTS_UNAVAILABLE','DELIVERY_UNAVAILABLE']).nullable();
    const history=z.object({attempt:z.number().int().positive(),at:z.string().datetime({offset:true}),failure}).strict();
    const event=z.object({id:z.string().uuid(),kind:z.enum(['expiry','overconsumption']),startsOn:z.string().date(),endsOn:z.string().date(),
      attempts:z.number().int().nonnegative(),failure,deliveredAt:z.string().datetime({offset:true}).nullable(),
      nextAttempt:z.string().datetime({offset:true}).nullable(),history:z.array(history).max(5)}).strict();
    return request(context,'GET','/retainer-versions/'+encodeURIComponent(versionId)+'/risk-deliveries',undefined,
      value=>z.object({versionId:z.literal(versionId),scanFailure:z.literal('EVALUATION_UNAVAILABLE').nullable(),events:z.array(event).max(20)}).strict().parse(value),false);
  },
  retainerNoticePolicy(versionId:string,context:CommercialDraftingContext,command?:{
    expectedVersion:number;effectiveFrom:string;locale:string;title:string;body:string;reason:string;
    manager:{userId:string;role:string};finance:{userId:string;role:string}
  }) {
    if (!assertCommercialDraftingContext(context).canConfigureRetainerRisk) throw invalid();
    const recipient=z.object({userId:z.string().uuid(),role:z.string().min(1)}).strict();
    const policy=z.object({id:z.string().uuid(),version:z.number().int().positive(),effectiveFrom:z.string().date(),
      manager:recipient,finance:recipient,locale:z.string(),title:z.string(),body:z.string()}).strict();
    return request(context,command?'POST':'GET','/retainer-versions/'+encodeURIComponent(versionId)+'/risk-policy',command,
      value=>z.object({versionId:z.literal(versionId),latest:policy.nullable()}).strict().parse(value),false);
  },
  purchaseOrderDeliveryStatus(order:string,context:CommercialDraftingContext) {
    if (!assertCommercialDraftingContext(context).canConfigurePoRiskNotices) throw invalid();
    const failure=z.enum(['POLICY_UNAVAILABLE','RECIPIENTS_UNAVAILABLE','DELIVERY_UNAVAILABLE']).nullable();
    const history=z.object({attempt:z.number().int().positive(),at:z.string().datetime({offset:true}),failure}).strict();
    const event=z.object({id:z.string().uuid(),kind:z.enum(['expiry','exhaustion','threshold']),basis:z.enum(['expiry_date','opening_balance','commitment']),riskDate:z.string().date(),
      attempts:z.number().int().nonnegative(),failure,deliveredAt:z.string().datetime({offset:true}).nullable(),
      nextAttempt:z.string().datetime({offset:true}).nullable(),history:z.array(history).max(5)}).strict();
    return request(context,'GET','/purchase-orders/'+encodeURIComponent(order)+'/risk-deliveries',undefined,
      value=>z.object({orderId:z.literal(order),events:z.array(event).max(20)}).strict().parse(value),false);
  },
  poRiskNoticePolicy(order:string,context:CommercialDraftingContext,command?:{
    expectedVersion:number;effectiveFrom:string;locale:string;title:string;body:string;reason:string;
    manager:{userId:string;role:string};finance:{userId:string;role:string}
  }) {
    if (!assertCommercialDraftingContext(context).canConfigurePoRiskNotices) throw invalid();
    const recipient=z.object({userId:z.string().uuid(),role:z.string().min(1)}).strict();
    const policy=z.object({id:z.string().uuid(),version:z.number().int().positive(),effectiveFrom:z.string().date(),
      manager:recipient,finance:recipient,locale:z.string(),title:z.string(),body:z.string()}).strict();
    return request(context,command?'POST':'GET','/purchase-orders/'+encodeURIComponent(order)+'/risk-policy',command,
      value=>z.object({orderId:z.literal(order),latest:policy.nullable()}).strict().parse(value),false);
  },
  riskNoticePolicy(eng:string,context:CommercialDraftingContext,command?:{
    expectedVersion:number;effectiveFrom:string;locale:string;title:string;body:string;reason:string;
    manager:{userId:string;role:string};finance:{userId:string;role:string}
  },model:'fixed_fee'|'managed_service'='fixed_fee') {
    const current=assertCommercialDraftingContext(context);
    if (!(model==='managed_service'?current.canConfigureMarginRiskNotices:current.canConfigureRiskNotices)) throw invalid();
    const recipient=z.object({userId:z.string().uuid(),role:z.string().min(1)}).strict();
    const policy=z.object({id:z.string().uuid(),version:z.number().int().positive(),effectiveFrom:z.string().date(),
      manager:recipient,finance:recipient,locale:z.string(),title:z.string(),body:z.string()}).strict();
    return request(context,command?'POST':'GET',serviceEngPath(eng)+(model==='managed_service'?'/service-margin-risk-notice-policy':'/fixed-fee-risk-notice-policy'),command,
      value=>z.object({engagementId:z.literal(eng),latest:policy.nullable()}).strict().parse(value),false);
  },
  fixedFeeStatement(eng:string,through:string,frequency:'Weekly'|'Monthly'|'Fiscal',context:CommercialDraftingContext,
    options:{version?:number;command?:{expectedToken:string;reason:string;reductionExplanation?:string}}={}) {
    const current=assertCommercialDraftingContext(context),cmd=options.command;
    if (!current.canViewFixedFeeRisk || (cmd && !current.canSignFixedFeeStatement)) throw invalid();
    const balance=z.object({date:z.string().date(),profile:z.enum(['before_service','elapsed','effort','transition']),
      amount:costDecimal,sources:z.array(z.string().uuid())}).strict();
    const report=z.object({engagementId:z.literal(eng),currency:z.string().regex(/^[A-Z]{3}$/),
      period:z.object({id:z.string().min(1),status:z.enum(['Financially Locked','Closed']),revision:z.number().int().positive(),
        startsOn:z.string().date(),endsOn:z.literal(through),opening:z.string().date(),frequency:z.literal(frequency)}).strict(),
      opening:balance,closing:balance,movement:z.string().regex(/^-?\d+(?:\.\d+)?$/)}).strict();
    const fingerprint=z.string().regex(/^[0-9a-f]{64}$/);
    const signed=z.object({id:z.string().uuid(),version:z.number().int().positive(),report,reason:z.string().min(3),reductionExplanation:z.string().min(3).nullable(),actorId:z.string().uuid(),
      signedAt:z.string().datetime(),token:fingerprint}).strict();
    const query=new URLSearchParams({through,frequency});
    if (options.version) query.set('version',String(options.version));
    return request(context,cmd?'POST':'GET',serviceEngPath(eng)+'/fixed-fee-statement'+(cmd?'':'?'+query),cmd?{through,frequency,...cmd}:undefined,value=>{
      const result=z.object({status:z.enum(['period_missing','period_open','opening_unavailable','closing_unavailable','ready','explanation_required']),
        report:report.nullable(),token:fingerprint.nullable(),saved:signed.nullable()}).strict().parse(value);
      if ((cmd && result.saved?.token!==cmd.expectedToken) || (options.version && result.saved?.version!==options.version)) throw invalid();
      return result;
    },false);
  },
  fixedFeeElapsedPeriod(eng:string,from:string,through:string,context:CommercialDraftingContext) {
    if (!assertCommercialDraftingContext(context).canViewFixedFeeRisk) throw invalid();
    const count=z.number().int().nonnegative(),amount=costDecimal.nullable();
    const schema=z.object({engagementId:z.literal(eng),from:z.literal(from),through:z.literal(through),currency:z.string().regex(/^[A-Z]{3}$/),
      matched:count,missing:count,stale:count,inapplicable:count,amount,days:z.array(z.object({serviceDay:z.string().date(),
        status:z.enum(['matched','missing','stale','inapplicable']),snapshotId:z.string().uuid().nullable(),version:z.number().int().positive().nullable(),
        retainedAmount:amount,applicableAmount:amount}).strict()).min(1).max(366)}).strict();
    return request(context,'GET',serviceEngPath(eng)+'/fixed-fee-elapsed-period?'+new URLSearchParams({from,through}),undefined,value=>{
      const data=schema.parse(value);
      if (data.days.length!==(Date.parse(through)-Date.parse(from))/86400000+1 ||
          data.days.some((d,i)=>Date.parse(d.serviceDay)!==Date.parse(from)+i*86400000) ||
          (['matched','missing','stale','inapplicable'] as const).some(status=>data[status]!==data.days.filter(d=>d.status===status).length) ||
          (data.amount!==null)!==(data.matched>0 && data.missing===0 && data.stale===0)) throw invalid();
      return data;
    },false);
  },
  fixedFeeElapsed(eng:string,serviceDay:string,context:CommercialDraftingContext,options:{version?:number;command?:{expectedVersion:number;policyVersion:string;lifecycleId:string;parentLifecycleId:string}}={}) {
    const current=assertCommercialDraftingContext(context),cmd=options.command;
    if (!current.canViewFixedFeeRisk || (cmd && !current.canRecordFixedFeeElapsed)) throw invalid();
    const path=serviceEngPath(eng)+'/fixed-fee-elapsed',query=new URLSearchParams({serviceDay});
    if (options.version) query.set('version',String(options.version));
    const report=z.object({engagementId:z.literal(eng),serviceDay:z.literal(serviceDay),policyVersion:z.string().min(1),
      contractVersionId:z.string().min(1),lifecycleId:z.string().min(1),parentLifecycleId:z.string().min(1),approvalReference:z.string().min(1),policyOwner:z.string().uuid(),
      effectiveFrom:z.string().date(),startsOn:z.string().date(),endsOn:z.string().date(),currency:z.string().regex(/^[A-Z]{3}$/),
      allocation:costDecimal,precision:z.number().int().min(0).max(4),rounding:z.literal('HALF_UP'),profile:z.literal('elapsed_service_days_v1'),
      serviceDays:z.number().int().positive(),dayNumber:z.number().int().positive(),amount:costDecimal}).strict();
    return request(context,cmd?'POST':'GET',cmd?path:path+'?'+query,cmd?{serviceDay,...cmd}:undefined,value=>{
      const data=z.object({report:report.nullable(),saved:z.object({id:z.string().uuid(),version:z.number().int().positive(),report}).strict().nullable(),
        latestVersion:z.number().int().nonnegative()}).strict().parse(value);
      if ((options.version && data.saved?.version!==options.version) || (cmd && data.saved?.report.policyVersion!==cmd.policyVersion)) throw invalid();
      return data;
    },false);
  },
  approveFixedFeeTransition(eng:string,context:CommercialDraftingContext,command:{policyId:string;snapshotId:string;reason:string}) {
    const current=assertCommercialDraftingContext(context);
    if (!current.canViewFixedFeeRisk || !current.canApproveFixedFeeTransition) throw invalid();
    return request(context,'POST',serviceEngPath(eng)+'/fixed-fee-transition',command,
      value=>z.object({approvalId:z.string().uuid()}).strict().parse(value),false);
  },
  projectCosts(eng:string,day:string,context:CommercialDraftingContext) {
    const current=assertCommercialDraftingContext(context);
    if(!current.canViewFixedFeeMargin)throw invalid();
    return request(context,'GET',serviceEngPath(eng)+'/project-costs?'+new URLSearchParams({day}),undefined,value=>z.object({
      engagementId:z.literal(eng),day:z.literal(day),currency:z.string().regex(/^[A-Z]{3}$/),
      projects:z.array(z.object({id:z.string(),code:z.string(),name:z.string(),inTerm:z.boolean()})),
      entries:z.array(z.object({id:z.string().uuid(),projectId:z.string(),reference:z.string(),amount:costDecimal,
        decision:z.enum(['Approved','Rejected']).nullable(),reason:z.string().nullable(),preparedByMe:z.boolean()}))
    }).strict().parse(value),false);
  },
  recordProjectCost(eng:string,context:CommercialDraftingContext,command:{id:string;projectId:string;day:string;reference:string;amount:string}|{id:string;decision:'Approved'|'Rejected';reason:string}) {
    const current=assertCommercialDraftingContext(context),deciding='decision' in command;
    if(!current.canViewFixedFeeMargin || !(deciding?current.canDecideProjectCost:current.canPrepareProjectCost))throw invalid();
    return request(context,'POST',serviceEngPath(eng)+'/project-costs'+(deciding?'/decisions':''),command,
      value=>z.object({id:z.literal(command.id)}).strict().parse(value),false);
  },
  fixedFeeBaseForecast(eng:string,source:FixedFeeBaseForecastSource,context:CommercialDraftingContext,revision?:number) {
    if(!assertCommercialDraftingContext(context).canViewFixedFeeMargin) throw invalid();
    const query=revision===undefined ? '' : '?'+new URLSearchParams({revision:String(revision)});
    return request(context,'GET',fixedFeeBasePath(eng,source)+query,undefined,value=>{
      const response=z.object({forecastId:z.literal(source.id),engagementId:z.literal(eng),through:z.literal(source.through),
        version:z.literal(source.version),nativeCurrency:z.literal(source.currency),
        offer:z.object({baseCurrency:baseCurrencyCode,rate:datedBaseRate.nullable()}).strict().nullable(),
        availability:z.object({expectedRevenue:z.boolean(),estimatedLaborCost:z.boolean()}).strict(),
        saved:forecastBaseSaved.nullable()}).strict().parse(value);
      const {offer,saved}=response;
      if((offer?.rate && (!forecastRateMatches(offer.rate,source) || offer.baseCurrency!==offer.rate.toCurrency)) ||
        (saved && (saved.forecastId!==source.id || !forecastRateMatches(saved.rateEvidence,source))) ||
        (revision!==undefined && saved?.revision!==revision)) throw invalid();
      return response;
    },false);
  },
  retainFixedFeeBaseForecast(eng:string,source:FixedFeeBaseForecastSource,context:CommercialDraftingContext,input:BaseCurrencyRevisionCommand) {
    const current=assertCommercialDraftingContext(context);
    if(!current.canViewFixedFeeMargin || !current.canRecordFixedFeeForecast) throw invalid();
    const body=baseCurrencyRevisionCommand.parse(input);
    return request(context,'POST',fixedFeeBasePath(eng,source),body,value=>{
      const response=z.object({forecastId:z.literal(source.id),saved:forecastBaseSaved,replayed:z.boolean()}).strict().parse(value);
      const row=response.saved;
      if(row.forecastId!==source.id || !forecastRateMatches(row.rateEvidence,source) ||
        row.requestId!==body.requestId || row.rateId!==body.rateId || row.previousId!==body.previousId ||
        row.precision!==body.precision || row.rounding!==body.rounding || row.reason!==body.reason) throw invalid();
      return response;
    },false);
  },
  fixedFeeForecast(eng:string,through:string,context:CommercialDraftingContext,options:{version?:number;command?:{
    remainingHours:string;remainingCost:string;expectedTotalRevenue?:string;reason:string;expectedToken:string;expectedVersion:number;requestId:string}}={}) {
    const current=assertCommercialDraftingContext(context),cmd=options.command;
    if (!current.canViewFixedFeeRisk || (cmd && !current.canRecordFixedFeeForecast)) throw invalid();
    const view=current.canViewFixedFeeMargin?'policy_margin':'policy_revenue';
    const path=serviceEngPath(eng)+'/fixed-fee-forecast',query=new URLSearchParams({through,view});
    if (options.version) query.set('version',String(options.version));
    return request(context,cmd?'POST':'GET',cmd?path:path+'?'+query,cmd?{...cmd,through,view}:undefined,value=>{
      const baseline=z.object({engagementId:z.literal(eng),through:z.literal(through),currency:z.string().regex(/^[A-Z]{3}$/),
        contractVersionId:z.string().min(1),amendmentId:z.string().min(1).nullable(),approvedEntries:z.number().int().nonnegative(),
        costedEntries:z.number().int().nonnegative(),hoursComplete:z.boolean(),costComplete:z.boolean(),
        actualHours:costDecimal,actualCost:costDecimal,budgetHours:costDecimal.nullable(),budgetCost:costDecimal.nullable()}).strict();
      const snapshot=z.object({id:z.string().uuid(),version:z.number().int().positive(),reason:z.string().min(3),createdAt:z.string().datetime(),
        report:baseline.extend({remainingHours:costDecimal,remainingCost:costDecimal,expectedTotalRevenue:costDecimal.optional(),estimatedHours:costDecimal.nullable(),estimatedCost:costDecimal.nullable()}).strict()}).strict();
      const signedDecimal=z.string().regex(/^-?\d+(?:\.\d+)?$/);
      const margin=z.object({amount:signedDecimal,percent:z.string().regex(/^-?\d+\.\d{2}$/).nullable()}).strict().nullable();
      const transitionPreview=z.object({approvalId:z.string().uuid().nullable(),policyId:z.string().min(1),closingDate:z.string().date(),snapshotId:z.string().uuid(),closingAmount:costDecimal,
              residual:costDecimal,amount:costDecimal,startsOn:z.string().date(),endsOn:z.string().date()}).strict();
      const data=z.object({baseline,latestVersion:z.number().int().nonnegative(),token:z.string().regex(/^[0-9a-f]{64}$/),saved:snapshot.nullable(),
        revenue:z.discriminatedUnion('profile',[z.object({profile:z.literal('elapsed'),applicableDays:z.number().int().nonnegative(),missingDays:z.number().int().nonnegative(),staleDays:z.number().int().nonnegative(),earnedAmount:costDecimal.nullable(),remainingRevenue:signedDecimal.nullable()}).strict(),
          z.object({profile:z.literal('effort'),scheduled:transitionPreview.optional(),status:z.enum(['matched','inactive','incomplete','missing','stale']),snapshotId:z.string().uuid().nullable(),
            version:z.number().int().positive().nullable(),earnedAmount:costDecimal.nullable(),remainingRevenue:signedDecimal.nullable()}).strict(),
          z.object({profile:z.literal('transition'),earnedAmount:costDecimal.nullable(),remainingRevenue:signedDecimal.nullable(),
            closingStatus:z.enum(['inactive','incomplete','missing','stale','incompatible']).optional(),
            preview:transitionPreview.optional()}).strict()]),
        budgetVariance:z.object({hours:signedDecimal.nullable(),laborCost:signedDecimal.nullable()}).strict(),
        retainedProjectCosts:z.object({amount:costDecimal,entries:z.number().int().nonnegative(),sourceHash:z.string().regex(/^[a-f0-9]{64}$/),grossMargin:margin}).strict().optional(),
        projectCosts:z.object({amount:costDecimal,entries:z.number().int().nonnegative(),grossMargin:margin}).strict().optional(),
        marginComparison:z.object({actual:margin,remaining:margin,forecastCurrent:z.boolean()}).strict().optional(),laborMargin:margin}).strict().parse(value);
      const saved=data.saved,r=saved?.report;
      if (!!saved!==(data.latestVersion>0) || (saved && saved.version>data.latestVersion) ||
        (options.version && saved?.version!==options.version) || (cmd && (saved?.version!==cmd.expectedVersion+1 ||
          r?.expectedTotalRevenue!==cmd.expectedTotalRevenue || r?.remainingHours!==cmd.remainingHours || r?.remainingCost!==cmd.remainingCost || saved.reason!==cmd.reason.trim()))) throw invalid();
      if (r && (r.estimatedHours!==(r.hoursComplete?sumExactAmounts([r.actualHours,r.remainingHours]):null) ||
          r.estimatedCost!==(r.costComplete?sumExactAmounts([r.actualCost,r.remainingCost]):null))) throw invalid();
      return data;
    },false);
  },
  fixedFeeRisk(eng:string,through:string,context:CommercialDraftingContext) {
    if (!assertCommercialDraftingContext(context).canViewFixedFeeRisk) throw invalid();
    return request(context,'GET',serviceEngPath(eng)+'/fixed-fee-risk?'+new URLSearchParams({through,view:'budget_warning_sources'}),undefined,value=>{
      const signed=z.string().regex(/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/);
      const warningState=z.enum(['reached','below','incomplete','unbudgeted']);
      const states=z.enum(['no_work','incomplete','remaining','exhausted','exceeded']);
      const report=z.object({engagementId:z.literal(eng),through:z.literal(through),currency:z.string().regex(/^[A-Z]{3}$/),
        contractVersionId:z.string().min(1),amendmentId:z.string().min(1).nullable(),allocation:costDecimal,retainedCost:costDecimal,
        effortBudget:z.object({budgetHours:costDecimal,verifiedHours:costDecimal,remainingHours:signed,
          unresolvedEntries:z.number().int().nonnegative(),status:states}).strict().nullable(),
        budgetWarning:z.object({sourceAmendments:z.object({effort:z.string().min(1).nullable(),laborCost:z.string().min(1).nullable()}).strict(),percent:z.string().regex(/^(?:[1-9]\d?|100)$/),effectiveOn:z.string().date(),amendmentId:z.string().min(1),effort:warningState,laborCost:warningState}).strict().nullable(),
        projectExpenses:z.object({projects:z.number().int().nonnegative(),budgeted:z.number().int().nonnegative(),allocated:costDecimal,unallocated:signed.nullable()}).strict(),
        expenseBudget:z.object({amount:costDecimal,effectiveOn:z.string().date(),amendmentId:z.string().min(1)}).strict().nullable(),
        remainingAllocation:signed,status:states,laborCostBudget:costDecimal.nullable(),remainingLaborBudget:signed.nullable(),laborBudgetStatus:states.nullable(),
        approvedEntries:z.number().int().nonnegative(),costedEntries:z.number().int().nonnegative(),complete:z.boolean()}).strict().parse(value);
      if (report.complete && (report.approvedEntries===0 || report.costedEntries!==report.approvedEntries)) throw invalid();
      const check=(budget:string,remaining:string|null,state:string|null,actual=report.retainedCost,
        noWork=report.approvedEntries===0 && report.costedEntries===0,complete=report.complete)=>{
        const a=decimalQuantity(budget),c=decimalQuantity(actual),scale=Math.max(a.scale,c.scale);
        const difference=a.units*10n**BigInt(scale-a.scale)-c.units*10n**BigInt(scale-c.scale);
        const expected=(difference<0n?'-':'')+formatQuantity({units:difference<0n?-difference:difference,scale});
        const status=difference<0n?'exceeded':noWork?'no_work':!complete?'incomplete':difference===0n?'exhausted':'remaining';
        if (remaining!==expected || state!==status) throw invalid();
      };
      check(report.allocation,report.remainingAllocation,report.status);
      if (report.laborCostBudget!==null) check(report.laborCostBudget,report.remainingLaborBudget,report.laborBudgetStatus);
      else if (report.remainingLaborBudget!==null || report.laborBudgetStatus!==null) throw invalid();
      const effort=report.effortBudget;
      if (effort) {
        if (effort.unresolvedEntries>report.approvedEntries) throw invalid();
        check(effort.budgetHours,effort.remainingHours,effort.status,effort.verifiedHours,report.approvedEntries===0,effort.unresolvedEntries===0);
      }
      return report;
    },false);
  },
  fixedFeeCosts(eng:string,monthStart:string,context:CommercialDraftingContext,cmd?:{entryId:string;adoptionId:string;decisionId:string}) {
    if (!assertCommercialDraftingContext(context).canViewFixedFeeCost || (cmd && !context.canRecordFixedFeeCost)) throw invalid();
    const path=serviceEngPath(eng)+'/fixed-fee-costs';
    return request(context,cmd?'POST':'GET',cmd?path:path+'?'+new URLSearchParams({monthStart}),cmd?{...cmd,monthStart}:undefined,value=>{
      const data=z.object({engagementId:z.literal(eng),monthStart:z.literal(monthStart),unresolvedEntries:z.number().int().nonnegative(),
        entries:z.array(fixedFeeCostEntry),complete:z.boolean(),retainedTotals:z.array(z.object({currency:z.string().regex(/^[A-Z]{3}$/),amount:costDecimal}).strict())}).strict().parse(value);
      if (data.entries.some(e=>e.workDate.slice(0,7)!==monthStart.slice(0,7)) || new Set(data.entries.map(e=>e.entryId)).size!==data.entries.length) throw invalid();
      const amounts=new Map<string,string[]>();
      for (const row of data.entries) {
        if (!row.snapshotId || !row.currency || row.amount===null) continue;
        const bucket=amounts.get(row.currency);
        if (bucket) bucket.push(row.amount);
        else amounts.set(row.currency,[row.amount]);
      }
      if (data.retainedTotals.length!==amounts.size || new Set(data.retainedTotals.map(t=>t.currency)).size!==amounts.size ||
        data.retainedTotals.some(t=>!amounts.has(t.currency) || sumExactAmounts(amounts.get(t.currency)!)!==t.amount) ||
        (data.complete && (!data.entries.length || data.unresolvedEntries!==0 || data.entries.some(e=>!e.snapshotId)))) throw invalid();
      if (cmd && (data.entries.length!==1 || !data.entries[0].snapshotId || data.entries[0].entryId!==cmd.entryId ||
        data.entries[0].adoptionId!==cmd.adoptionId || data.entries[0].decisionId!==cmd.decisionId)) throw invalid();
      return data;
    },false);
  },
  fixedFeeEffort(eng:string,monthStart:string,context:CommercialDraftingContext) {
    if (!assertCommercialDraftingContext(context).canViewFixedFeeEffort) throw invalid();
    return request(context,'GET',serviceEngPath(eng)+'/fixed-fee-effort?'+new URLSearchParams({monthStart}),undefined,value=>{
      const r=object(value);
      const count=(n:unknown)=>{if (typeof n!=='number' || !Number.isSafeInteger(n) || n<0) throw invalid();return n;};
      const hours=(v:unknown)=>{const h=text(v);if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(h)) throw invalid();return h;};
      if (r.engagementId!==eng || r.monthStart!==monthStart) throw invalid();
      return {verifiedEntries:count(r.verifiedEntries),unresolvedEntries:count(r.unresolvedEntries),
        billableHours:hours(r.billableHours),nonBillableHours:hours(r.nonBillableHours)};
    },false);
  },
  portfolioMargins(monthStart:string,thresholdPercent:string,after:string|null,context:CommercialDraftingContext,showBase=false) {
    if (!assertCommercialDraftingContext(context).canViewServiceMargin) throw invalid();
    const query=new URLSearchParams({monthStart,thresholdPercent});
    if (after!==null) query.set('after',after);
    if (showBase) query.set('currencyView','base');
    const marginPercent=z.string().regex(/^-?\d+\.\d{2}$/).nullable();
    const amounts=z.object({currency:baseCurrencyCode,billable:serviceMarginAmount,retainedCost:serviceMarginAmount,
      margin:serviceMarginAmount,marginPercent}).strict();
    const count=z.number().int().nonnegative();
    const baseCurrency=z.object({
      coverage:z.object({visible:count,unretained:count,unconverted:count,incomplete:count,complete:count}).strict(),
      totals:z.array(amounts.extend({engagementCount:count.positive()})),
    }).strict();
    const item=z.object({id:z.string(),name:z.string(),currency:baseCurrencyCode,
      version:z.number().int().positive().nullable(),percent:marginPercent,
      status:z.enum(['Unretained','Unavailable','Below','AtOrAbove']),
      base:amounts.extend({margin:serviceMarginAmount.nullable(),revision:count.positive(),rateDate:z.string().date(),
        rateRevision:count.positive().nullable()}).nullable().optional(),
    }).strict();
    return request(context,'GET','/service-margin-portfolio?'+query,undefined,value=>{
      const report=z.object({monthStart:z.literal(monthStart),thresholdPercent:z.literal(thresholdPercent),
        next:z.string().nullable(),items:z.array(item).max(50),baseCurrency:baseCurrency.optional()}).strict().parse(value);
      if (showBase!==!!report.baseCurrency || report.items.some(row=>showBase!==(row.base!==undefined))) throw invalid();
      return report;
    },false);
  },
  serviceMarginBase(selection:ServiceMarginBaseSource,context:CommercialDraftingContext,revision?:number) {
    if(!assertCommercialDraftingContext(context).canViewServiceMargin) throw invalid();
    const query=revision===undefined?'':'?'+new URLSearchParams({revision:String(revision)});
    return request(context,'GET',serviceMarginBasePath(selection)+query,undefined,value=>{
      const result=z.object({...serviceMarginBaseSelection(selection),nativeCurrency:z.literal(selection.currency),
        retainedAt:z.string().datetime(),rateDate:z.string().date(),
        offer:z.object({profileId:z.string().uuid(),baseCurrency:baseCurrencyCode,rate:datedBaseRate.nullable()}).strict().nullable(),
        saved:serviceMarginBaseRevision.nullable(),latestRevision:z.number().int().nonnegative(),
      }).strict().parse(value);
      const rate=result.offer?.rate,saved=result.saved;
      if((rate && (rate.rateOn!==result.rateDate || rate.fromCurrency!==selection.currency || rate.toCurrency!==result.offer?.baseCurrency))
        || (saved && (saved.marginId!==result.marginId || saved.rateDate!==result.rateDate || saved.revision>result.latestRevision
          || (saved.rateEvidence ? saved.rateEvidence.fromCurrency!==selection.currency : saved.result.currency!==selection.currency)))
        || (revision!==undefined && saved?.revision!==revision) || (revision===undefined && (saved?.revision??0)!==result.latestRevision)) throw invalid();
      return result;
    },false);
  },
  retainServiceMarginBase(selection:ServiceMarginBaseSource,context:CommercialDraftingContext,marginId:string,command:ServiceMarginBaseCommand) {
    const current=assertCommercialDraftingContext(context);
    if(!current.canViewServiceMargin || !current.canRetainServiceMargin) throw invalid();
    return request(context,'POST',serviceMarginBasePath(selection),serviceMarginBaseCommand.parse(command),value=>{
      const result=z.object({...serviceMarginBaseSelection(selection),saved:serviceMarginBaseRevision,replayed:z.boolean()}).strict().parse(value);
      const saved=result.saved;
      if(result.marginId!==marginId || saved.marginId!==marginId || saved.requestId!==command.requestId
        || saved.rateId!==command.rateId || saved.profileId!==command.profileId || saved.previousId!==command.previousId
        || saved.precision!==command.precision || saved.rounding!==command.rounding || saved.reason!==command.reason
        || (saved.rateEvidence ? saved.rateEvidence.fromCurrency!==selection.currency : saved.result.currency!==selection.currency)) throw invalid();
      return result;
    },false);
  },
  serviceMargin(eng:string,monthStart:string,context:CommercialDraftingContext,options:{version?:number;expectedToken?:string;thresholdPercent?:string;monthEnd?:boolean}={}) {
    if (!assertCommercialDraftingContext(context).canViewServiceMargin || (options.expectedToken && !context.canRetainServiceMargin)) throw invalid();
    const query=new URLSearchParams({monthStart});
    if (options.monthEnd) query.set('monthEnd','true');
    if (options.version) query.set('version',String(options.version));
    if (options.thresholdPercent!==undefined) query.set('thresholdPercent',options.thresholdPercent);
    const path=serviceEngPath(eng)+'/service-period-margin';
    return request(context,options.expectedToken?'POST':'GET',options.expectedToken?path:path+'?'+query,
      options.expectedToken?{monthStart,expectedToken:options.expectedToken}:undefined,value=>{
        const r=object(value), p=object(r.report);
        if (r.engagementId!==eng || r.monthStart!==monthStart || p.calculationVersion!=='managed-service-month/1' ||
          !/^[A-Z]{3}$/.test(text(p.currency)) || !/^[0-9a-f]{64}$/.test(text(r.token))) throw invalid();
        const exact=(v:unknown)=>{const s=text(v);if (!/^-?(0|[1-9]\d*)(\.\d+)?$/.test(s)) throw invalid();return s;};
        return {version:r.version===null?null:integer(r.version,1),latestVersion:integer(r.latestVersion),token:text(r.token),
          monthEndAssessment:!options.monthEnd?null:z.object({
            monthEnd:z.string().date(),thresholdPercent:z.string().nullable(),
            status:z.enum(['Open','Inactive','Unavailable','Below','AtOrAbove'])
          }).strict().parse(r.monthEndAssessment),
          comparison:options.thresholdPercent===undefined?null:z.object({thresholdPercent:z.literal(options.thresholdPercent),status:z.enum(['Unavailable','Below','AtOrAbove'])}).strict().parse(r.thresholdComparison),
          currency:text(p.currency),billable:exact(p.billable),cost:exact(p.retainedCost),margin:p.margin===null?null:exact(p.margin),
          percent:p.marginPercent===null?null:exact(p.marginPercent),hours:exact(p.approvedHours),entries:integer(p.approvedEntries),
          verified:integer(p.verifiedEntries),pending:integer(p.pending),missing:integer(p.missingCosts),unresolved:integer(p.unresolvedReceipts),
          receipts:z.array(z.unknown()).parse(p.receipts).length,billingEvents:z.array(z.string().uuid()).parse(p.billingEvents).length};
      },false);
  },
  reconcileEffort(eng:string,id:string,c:CommercialDraftingContext) {
    if (!assertCommercialDraftingContext(c).canReconcileEffort) throw invalid();
    return request(c,'GET',serviceEngPath(eng)+'/service-unit-evidence/'+encodeURIComponent(id)+'/reconciliation',undefined,value=>{
      const r=object(value);
      const status=text(r.status);
      if (r.evidenceId!==id || !Object.hasOwn(effortReconciliationLabels,status)) throw invalid();
      const verified=status==='matched' || status==='hours_differ';
      if (verified && !(Number.isInteger(r.entryCount) && Number(r.entryCount)>0 && Number(r.entryCount)<=100)) throw invalid();
      if (!verified && (r.approvedHours!==null || r.entryCount!==null)) throw invalid();
      return {label:effortReconciliationLabels[status],approvedHours:verified?decimal(r.approvedHours):null,entryCount:verified?Number(r.entryCount):null};
    },false);
  },
  periodValue(engagementId:string,reviewId:string,version:ContractTerms,term:ServicePeriodCharge,context:CommercialDraftingContext,policyId?:string) {
    if (!assertCommercialDraftingContext(context).canValuePeriods) throw invalid();
    const receipt=(value:unknown)=>{
      const r=object(value);
      if (r.reviewId!==reviewId || r.engagementId!==engagementId || r.versionId!==version.id || r.currency!==version.currency || r.endsOn!==term.endsOn ||
        decimal(r.sourceAmount)!==term.amount.replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'') || (policyId && r.policyId!==policyId)) throw invalid();
      const amount=text(r.amount);
      if (!/^(0|[1-9]\d{0,14})(\.\d{1,4})?$/.test(amount)) throw invalid();
      return {id:text(r.id),amount,currency:currency(r.currency),policyId:text(r.policyId)};
    };
    return request(context,policyId?'POST':'GET',serviceEngPath(engagementId)+'/service-period-reviews/'+encodeURIComponent(reviewId)+'/valuation',
      policyId?{policyId}:undefined,v=>{
        if (policyId) return {valuation:receipt(v),policy:null};
        const r=object(v); return {valuation:r.valuation===null?null:receipt(r.valuation),policy:r.policy===null?null:unitPolicy(r.policy)};
      },false);
  },
  effortCost(eng:string,id:string,reviewId:string,c:CommercialDraftingContext,adoptionId?:string) {
    if (!assertCommercialDraftingContext(c).canViewEffortCost || (adoptionId && !c.canRecordEffortCost)) throw new ApiClientError('Worker cost access changed.',{status:403});
    return request(c,adoptionId?'POST':'GET','/engagements/'+encodeURIComponent(eng)+'/service-unit-evidence/'+encodeURIComponent(id)+'/effort-cost',
      adoptionId?{reviewId,adoptionId}:undefined,v=>{
        const state=costState.parse(v),source=state.snapshot??state.preview;
        if (state.snapshot && state.preview || adoptionId && state.snapshot?.adoptionId!==adoptionId) throw invalid();
        if (source) {
          const h=decimalQuantity(source.hours),r=decimalQuantity(source.hourlyRate);
          if (source.evidenceId!==id || source.reviewId!==reviewId || source.effectiveFrom>source.serviceDate || source.effectiveTo<source.serviceDate ||
              source.amount!==formatQuantity({units:h.units*r.units,scale:h.scale+r.scale})) throw invalid();
        }
        return state;
      },false);
  },
  servicePolicy(eng:string,c:CommercialDraftingContext) {
    return request(c,'GET',serviceEngPath(eng)+'/service-valuation-policy',undefined,v=>{
      const r=object(v);return {latest:r.latest===null?null:unitPolicy(r.latest),effective:r.effective===null?null:unitPolicy(r.effective)};
    });
  },
  setServicePolicy(eng:string,command:{previousId:string|null;profile:'accepted_unit'|'approved_period'|'disabled';effectiveFrom:string;precision:number|null;reason:string},c:CommercialDraftingContext) {
    return request(c,'POST',serviceEngPath(eng)+'/service-valuation-policy',command,unitPolicy,false);
  },
  inspectServiceValue(eng:string,id:string,c:CommercialDraftingContext) {
    return request(c,'GET',serviceValuePath(eng,id),undefined,v=>{
      const r=object(v);return {policy:r.policy===null?null:unitPolicy(r.policy),valuation:r.valuation===null?null:unitValue(r.valuation,id)};
    });
  },
  recordServiceValue(eng:string,id:string,reviewId:string,policyId:string,c:CommercialDraftingContext) {
    return request(c,'POST',serviceValuePath(eng,id),{reviewId,policyId},v=>{
      const result=unitValue(v,id);if (result.reviewId!==reviewId || result.policyId!==policyId) throw invalid();return result;
    },false);
  },
  reviewUnits(engagementId:string,evidenceId:string,decision:UnitDecision,reason:string,context:CommercialDraftingContext) {
    if (!assertCommercialDraftingContext(context).canReviewUnits) throw new ApiClientError('Service review access changed.',{status:403});
    return request(context,'POST','/engagements/'+encodeURIComponent(engagementId)+'/service-unit-evidence/'+encodeURIComponent(evidenceId)+'/review',
      {decision,reason},value=>{
        const review=normalizeUnitReview(value,evidenceId);
        if (review.decision!==decision || review.reason!==reason) throw invalid();
        return review;
      },false);
  },
  serviceUnitHistory(engagementId:string,versionId:string,before:string|null,context:CommercialDraftingContext) {
    const query=new URLSearchParams({versionId});if (before) query.set('before',before);
    return request(context,'GET','/engagements/'+encodeURIComponent(engagementId)+'/service-unit-evidence?'+query,undefined,value=>{
      const r=object(value);
      return {before:nullableText(r.before),records:rows(r.records,item=>{
        const e=object(item);
        if(e.engagementId!==engagementId || e.versionId!==versionId) throw invalid();
        if (e.effortHours!=null && !validServiceEffort(e.effortHours)) throw invalid();
        return {effortHours:e.effortHours==null?null:text(e.effortHours),review:e.review==null?null:normalizeUnitReview(e.review,text(e.id)),id:text(e.id),serviceDate:date(e.serviceDate),dimensionCode:text(e.dimensionCode),quantity:text(e.quantity),sourceReference:text(e.sourceReference)};
      })};
    });
  },
  captureUnits(engagementId:string,input:ServiceUnitInput,context:CommercialDraftingContext) {
    if (!assertCommercialDraftingContext(context).canCaptureUnits) throw new ApiClientError('Service capture access changed.',{status:403});
    return request(context,'POST','/engagements/'+encodeURIComponent(engagementId)+'/service-unit-evidence',input,value=>{
      const r=object(value);
      if (r.engagementId!==engagementId || r.versionId!==input.versionId || r.serviceDate!==input.serviceDate ||
          r.dimensionCode!==input.dimensionCode || r.quantity!==input.quantity || r.sourceReference!==input.sourceReference ||
          (r.effortHours??null)!==(input.effortHours===undefined?null:canonicalHours(input.effortHours))) throw invalid();
      return text(r.id);
    },false);
  },
  retainerBaseStatement(source:RetainerBaseStatementSource,context:CommercialDraftingContext,revision?:number) {
    const query=revision===undefined?'':'?'+new URLSearchParams({revision:String(revision)});
    return request(context,'GET',retainerBasePath(source)+query,undefined,value=>{
      const r=z.object({statementId:z.literal(source.statementId),reviewId:z.literal(source.reviewId),
        endsOn:z.literal(source.endsOn),nativeCurrency:z.literal(source.currency),
        offer:z.object({baseCurrency:baseCurrencyCode,rate:datedBaseRate.nullable()}).strict().nullable(),
        saved:retainerBaseSaved.nullable()}).strict().parse(value);
      if((r.offer?.rate && (!retainerRateMatches(r.offer.rate,source) || r.offer.baseCurrency!==r.offer.rate.toCurrency))
        || (r.saved && (r.saved.statementId!==source.statementId || r.saved.reviewId!==source.reviewId ||
          !retainerRateMatches(r.saved.rateEvidence,source))) || (revision!==undefined && r.saved?.revision!==revision)) throw invalid();
      return r;
    },false);
  },
  retainRetainerBaseStatement(source:RetainerBaseStatementSource,context:CommercialDraftingContext,input:BaseCurrencyRevisionCommand) {
    const body=baseCurrencyRevisionCommand.parse(input);
    return request(context,'POST',retainerBasePath(source),body,value=>{
      const r=z.object({statementId:z.literal(source.statementId),saved:retainerBaseSaved,replayed:z.boolean()}).strict().parse(value);
      const row=r.saved;
      if(row.statementId!==source.statementId || row.reviewId!==source.reviewId || !retainerRateMatches(row.rateEvidence,source)
        || row.requestId!==body.requestId || row.rateId!==body.rateId || row.previousId!==body.previousId ||
        row.precision!==body.precision || row.rounding!==body.rounding || row.reason!==body.reason) throw invalid();
      return r;
    },false);
  },
  retainerStatement: (contractId:string,version:ContractTerms,startsOn:string,context:CommercialDraftingContext,
    action?: {statementId?:string;entriesOffset?:number}|{sourceHash:string;previousId:string|null;reason:string;renewReviewIdentity?:true}|
      {sourceHash:string;statementId:string;decision:'Approved'|'Rejected';reason:string},reviewOnly=false)=>{
    const reviewing=!!(action && 'decision' in action);
    const selected=!reviewing && action && 'statementId' in action ? action.statementId : null;
    const query=new URLSearchParams();
    if (selected) query.set('statementId',selected);
    if (action && 'entriesOffset' in action) query.set('entriesOffset',String(action.entriesOffset));
    const command=action && 'sourceHash' in action ? action : undefined;
    const path=`/contracts/${encodeURIComponent(contractId)}/versions/${encodeURIComponent(version.id)}/retainer-statements/${encodeURIComponent(startsOn)}`;
    return request(context,command?'POST':'GET',path+(reviewOnly||reviewing?'/review':'')+(query.size?'?'+query.toString():''),command,value=>{
      const row=object(value);
      if (row.contractId!==contractId || row.versionId!==version.id || row.startsOn!==startsOn) throw invalid();
      if (selected || command) {
        const record=statementReceipt(row.record);
        if (selected && record.id!==selected || command && record.sourceHash!==command.sourceHash) throw invalid();
        if (action && 'decision' in action && (record.id!==action.statementId || record.review?.decision!==action.decision || record.review?.reason!==action.reason)) throw invalid();
        return {record,evidence:selected ? statementEvidence(object(row.record).evidence,contractId,version,startsOn) : null,
          sourceHash:null,history:[]};
      }
      const hash=row.sourceHash===null ? null : statementHash(row.sourceHash);
      if (Boolean(hash)!==Boolean(row.evidence)) throw invalid();
      return {record:null,evidence:hash ? statementEvidence(row.evidence,contractId,version,startsOn) : null,
        sourceHash:hash,history:rows(row.history,statementReceipt)};
    },Boolean(command && !reviewing));
  },
  retainerRegister: (contractId:string, version:ContractTerms, startsOn:string, context:CommercialDraftingContext,
    command?:{statementId:string;reviewId:string;engagementId:string;reason:string}) =>
    request(context,command?'POST':'GET',`/contracts/${encodeURIComponent(contractId)}/versions/${encodeURIComponent(version.id)}/retainer-statements/${encodeURIComponent(startsOn)}/register`,command,value=>{
      const row=object(value),r=row.receipt===null?null:object(row.receipt),s=row.statement===null?null:object(row.statement);
      const receipt=r && {eventId:text(r.eventId),itemId:text(r.itemId),engagementId:text(r.engagementId),statementId:text(r.statementId),
        reviewId:text(r.reviewId),amount:registerMoney(r.amount),currency:currency(r.currency),eligibleOn:date(r.eligibleOn)};
      if (command && (!receipt || receipt.engagementId!==command.engagementId || receipt.statementId!==command.statementId || receipt.reviewId!==command.reviewId)) throw invalid();
      if ((receipt && receipt.currency!==version.currency) || (s && s.currency!==version.currency)) throw invalid();
      return {receipt,statement:s && {statementId:text(s.statementId),reviewId:text(s.reviewId),amount:registerMoney(s.amount),currency:currency(s.currency)},
        engagements:rows(row.engagements,entry=>{const e=object(entry);return {id:text(e.id),name:text(e.name)};})};
    },false),
  installmentRegister: (versionId:string, context:CommercialDraftingContext,
    command?:{installment:number; engagementId:string; reason:string}) =>
    request(context,command?'POST':'GET',`/fixed-fee-schedules/${encodeURIComponent(versionId)}/register`,command,installmentReceipts),
  retainerOveragePreview: (contractId:string,version:ContractTerms,context:CommercialDraftingContext) =>
    request(context,'GET',`/contracts/${encodeURIComponent(contractId)}/versions/${encodeURIComponent(version.id)}/retainer-overage-preview`,undefined,value=>{
      const row=object(value);
      if (row.contractId!==contractId || row.versionId!==version.id || row.currency!==version.currency) throw invalid();
      const exact=(v:unknown)=>{const s=text(v); if (!/^\d+(?:\.\d+)?$/.test(s)) throw invalid(); return s;};
      return rows(row.periods,entry=>{
        const p=object(entry), startsOn=date(p.startsOn), endsOn=date(p.endsOn);
        if (!version.retainerPeriods?.some(term=>term.startsOn===startsOn && term.endsOn===endsOn)) throw invalid();
        const hours=exact(p.hours);
        const status=model(p.status,['priced','missing','conflict','no_charge','no_excess'] as const);
        const amount=p.amount==null ? null : exact(p.amount);
        if ((status==='no_charge')!==(version.retainerOveragePolicy==='no_charge') ||
          ((status==='missing'||status==='conflict')!==(amount===null)) ||
          ((status==='no_charge'||status==='no_excess') && amount!=='0')) throw invalid();
        const src=status==='priced' ? object(p.source) : null;
        const source=src && {adoptionId:text(src.adoptionId),candidateId:text(src.candidateId),approvalId:text(src.approvalId),
          effectiveFrom:date(src.effectiveFrom),effectiveTo:date(src.effectiveTo),hourlyRate:exact(src.hourlyRate)};
        if (source && (endsOn<source.effectiveFrom || endsOn>source.effectiveTo)) throw invalid();
        const price=p.periodPrice==null ? null : object(p.periodPrice);
        if (Boolean(price)!==Boolean(version.retainerRounding && amount!==null)) throw invalid();
        const money=(v:unknown)=>{
          const s=exact(v);
          if ((s.split('.')[1]?.length ?? 0)!==version.retainerRounding?.precision) throw invalid();
          return s;
        };
        const periodPrice=price && {baseFee:money(price.baseFee),overage:money(price.overage),total:money(price.total)};
        return {startsOn,endsOn,hours,status,amount,source,periodPrice};
      });
    }),
  retainerConsumption: (contractId:string, version:ContractTerms, context:CommercialDraftingContext) =>
    request(context,'GET',`/contracts/${encodeURIComponent(contractId)}/versions/${encodeURIComponent(version.id)}/retainer-consumption`,undefined,value=>{
      const row=object(value);
      if (row.contractId!==contractId || row.versionId!==version.id) throw invalid();
      const periods=rows(row.periods, item=>{
        const p=object(item);
        const quantity=(v:unknown)=>{const s=text(v); if (!/^\d+(?:\.\d+)?$/.test(s)) throw invalid(); return s;};
        const c=p.capacity===undefined ? null : object(p.capacity);
        if (c && !version.retainerCapacityPolicy) throw invalid();
        const capacity=c && {carriedIn:quantity(c.carriedIn),consumed:quantity(c.consumed),remaining:quantity(c.remaining),
          overage:quantity(c.overage),carriedOut:quantity(c.carriedOut),expired:quantity(c.expired)};
        return {capacity,startsOn:date(p.startsOn),endsOn:date(p.endsOn),billableHours:quantity(p.billableHours),nonBillableHours:quantity(p.nonBillableHours)};
      });
      const expected=version.retainerPeriods ?? [];
      if (periods.length!==expected.length || periods.some((p,i)=>p.startsOn!==expected[i].startsOn || p.endsOn!==expected[i].endsOn)) throw invalid();
      return periods;
    }),
  retainerAssignments(versionId:string,context:CommercialDraftingContext,command?:{expectedVersion:number;engagementIds:string[];reason:string}) {
    if (!assertCommercialDraftingContext(context).canConfigureRetainerRisk) throw invalid();
    return request(context,command?'POST':'GET','/retainer-versions/'+encodeURIComponent(versionId)+'/risk-assignments',command,
      value=>z.object({versionId:z.literal(versionId),version:z.number().int().nonnegative(),
        assignments:z.array(z.object({engagementId:z.string().min(1),ownerAvailable:z.boolean()}).strict())}).strict().parse(value),false);
  },
  purchaseOrderAssignments(order:PurchaseOrder,context:CommercialDraftingContext,command?:{expectedVersion:number;engagementIds:string[];reason:string}) {
    if (!assertCommercialDraftingContext(context,true).canReleasePurchaseOrder) throw invalid();
    return request(context,command?'POST':'GET','/purchase-orders/'+encodeURIComponent(order.id)+'/risk-assignments',command,
      value=>z.object({orderId:z.literal(order.id),version:z.number().int().nonnegative(),
        assignments:z.array(z.object({engagementId:z.string().min(1),ownerAvailable:z.boolean()}).strict())}).strict().parse(value),true);
  },
  purchaseOrderRiskHistory(order:PurchaseOrder,after:string|null,context:CommercialDraftingContext) {
    const current=assertCommercialDraftingContext(context,true);
    if (!current.canReleasePurchaseOrder) throw invalid();
    const movement=z.object({id:z.string().uuid(),recordedAt:z.string().datetime(),availableBefore:costDecimal,
      availableAfter:costDecimal,warning:z.boolean(),exhausted:z.boolean()}).strict();
    return request(context,'GET','/purchase-orders/'+encodeURIComponent(order.id)+'/risk-history'+(after?'?after='+encodeURIComponent(after):''),undefined,
      value=>z.object({orderId:z.literal(order.id),currency:z.literal(order.currency),threshold:costDecimal,expiredOn:z.string().date().nullable(),
        priorCommitments:z.number().int().nonnegative(),movements:z.array(movement).max(50),nextAfter:z.string().uuid().nullable()}).strict().parse(value),true);
  },
  retainerRisks(after:string|null,context:CommercialDraftingContext,routing=false) {
    if (!assertCommercialDraftingContext(context).canInspectRetainerRisks) throw invalid();
    const source={contractId:z.string().min(1),number:z.string().min(1),versionId:z.string().min(1),version:z.number().int().positive()};
    const findings=z.array(z.union([
      z.object({...source,kind:z.enum(['missing_policy','missing_assignments'])}).strict(),
      z.object({...source,kind:z.literal('owner_unavailable'),count:z.number().int().positive()}).strict(),
      z.object({...source,kind:z.literal('review_terms'),startsOn:z.string().date(),endsOn:z.string().date()}).strict(),
      z.object({...source,kind:z.enum(['overconsumption','expiry']),startsOn:z.string().date(),endsOn:z.string().date(),
        hours:z.string().regex(/^\d+(?:\.\d+)?$/)}).strict()
    ])).max(2400);
    const query=new URLSearchParams();
    if (after) query.set('after',after);
    if (routing) query.set('view','routing');
    return request(context,'GET','/retainer-capacity-risks?'+query,undefined,
      value=>z.object({asOf:z.string().date(),scannedVersions:z.number().int().min(0).max(10),findings,nextAfter:z.string().min(1).nullable()}).strict().parse(value),false);
  },
  purchaseOrderRisks(expiresBy:string,after:string|null,context:CommercialDraftingContext,routing=false) {
    const current=assertCommercialDraftingContext(context,true);
    if (!current.canReleasePurchaseOrder) throw invalid();
    const query=new URLSearchParams({expiresBy});
    if (after) query.set('after',after);
    if (routing) query.set('view','routing');
    const order=z.object({id:z.string().min(1),number:z.string().min(1),currency:z.string().regex(/^[A-Z]{3}$/),
      endsOn:z.string().date(),contractVersionId:z.string().min(1),committed:costDecimal,consumed:costDecimal,remaining:costDecimal,
      assignedCount:z.number().int().nonnegative().optional(),unavailableOwners:z.number().int().nonnegative().optional(),warning:z.boolean(),expired:z.boolean(),exhausted:z.boolean(),expiresInWindow:z.boolean()}).strict();
    return request(context,'GET','/purchase-order-risks?'+query,undefined,value=>{
      const result=z.object({asOf:z.string().date(),expiresBy:z.literal(expiresBy),orders:z.array(order).max(50),nextAfter:z.string().nullable()}).strict().parse(value);
      if (result.nextAfter !== null && (result.orders.length !== 50 || result.nextAfter !== result.orders[49].id)) throw invalid();
      // The server pages by generated ASCII order ID with PostgreSQL C collation.
      let previous = after;
      for (const row of result.orders) {
        if (previous !== null && row.id <= previous) throw invalid();
        previous = row.id;
        if (routing) {
          if (row.assignedCount === undefined || row.unavailableOwners === undefined
            || row.unavailableOwners > row.assignedCount || (row.assignedCount > 0 && row.unavailableOwners === 0)) throw invalid();
        } else if (row.assignedCount !== undefined || row.unavailableOwners !== undefined
          || !(row.expired || row.expiresInWindow || row.warning || row.exhausted)) throw invalid();
      }
      return result;
    },true);
  },
  purchaseOrderBalance: (order:PurchaseOrder, context:CommercialDraftingContext) =>
    request(context,'GET','/purchase-orders/'+encodeURIComponent(order.id)+'/balance',undefined,value=>{
      const row=object(value);
      if(row.orderId!==order.id || row.contractVersionId!==order.contractVersionId || row.currency!==order.currency) throw invalid();
      return {committed:decimal(row.committed),consumed:decimal(row.consumed),remaining:decimal(row.remaining),warning:flag(row.warning)};
    }),
  purchaseOrderRelease: (order:PurchaseOrder, context:CommercialDraftingContext, command?:{approvalReference:string;reason:string}) =>
    request(context, command?'POST':'GET','/purchase-orders/'+encodeURIComponent(order.id)+'/release',
      command?{contractVersionId:order.contractVersionId,...command}:undefined,value=>{
        const release=releaseResponse(value,order);
        if (command && (!release || release.approvalReference!==command.approvalReference || release.reason!==command.reason)) throw invalid();
        return release;
      }),
  inspectPurchaseOrderRelease:(order:PurchaseOrder,context:CommercialDraftingContext)=>
    request(context,'GET',`/purchase-orders/${encodeURIComponent(order.id)}/release`,undefined,value=>({
      release:releaseResponse(value,order),reviewRequired:object(value).reviewRequired===true,
    })),
  purchaseOrderReviews:(order:PurchaseOrder,context:CommercialDraftingContext,page?:CommercialReviewPage)=>request(context,'GET',
    reviewPath(order)+commercialReviewPageQuery(page),undefined,value=>{
    const workspace=poReviewWorkspace.parse(value);
    for (const review of workspace.drafts) reviewReceipt(review,order,undefined,false);
    return workspace;
  }),
  savePurchaseOrderReviewPolicy:(order:PurchaseOrder,context:CommercialDraftingContext,payload:{expectedPolicyId:string|null;effectiveFrom:string;
    enabled:boolean;owner:{userId:string;role:string};stages:{userId:string;role:string}[];reason:string;stageDueMinutes?:number;stageNotices?:CommercialStageNoticeSettings})=>
    request(context,'POST',`${reviewPath(order)}/policy`,payload,value=>z.object({id:poReviewId}).strict().parse(value),false),
  savePurchaseOrderReview:(order:PurchaseOrder,context:CommercialDraftingContext,payload:{draftId:string;expectedPolicyId:string;reason:string})=>
    request(context,'POST',reviewPath(order),{...payload,contractVersionId:order.contractVersionId},value=>reviewReceipt(value,order,payload.draftId)),
  submitPurchaseOrderReview:(order:PurchaseOrder,context:CommercialDraftingContext,id:string,requestId:string)=>
    request(context,'POST',`${reviewPath(order)}/${encodeURIComponent(id)}/submit`,{requestId},value=>reviewReceipt(value,order,id)),
  decidePurchaseOrderReview:(order:PurchaseOrder,context:CommercialDraftingContext,id:string,payload:{requestId:string;
    expectedStage:number;outcome:'Approved'|'Rejected';reason:string})=>
    request(context,'POST',`${reviewPath(order)}/${encodeURIComponent(id)}/decide`,payload,value=>reviewReceipt(value,order,id),false),
  withdrawPurchaseOrderReview:(order:PurchaseOrder,context:CommercialDraftingContext,id:string,body:CommercialWithdrawalCommand)=>
    request(context,'POST',`${reviewPath(order)}/${encodeURIComponent(id)}/withdrawals`,body,
      value=>confirmCommercialWithdrawal(reviewReceipt(value,order,id,false),id,body)),
  releaseReviewedPurchaseOrder:(order:PurchaseOrder,context:CommercialDraftingContext,id:string,reason:string)=>
    request(context,'POST',`${reviewPath(order)}/${encodeURIComponent(id)}/release`,{reason},value=>{
      const release=releaseResponse(value,order);
      if (!release || release.approvalReference!==id || release.reason!==reason) throw invalid();
      return release;
    }),

  getWorkspace: (context: CommercialDraftingContext | null) => request(context, 'GET', '/workspace', undefined, normalizeCommercialWorkspace),
  getContract: (id: string, context: CommercialDraftingContext | null) => request(context, 'GET', `/contracts/${encodeURIComponent(id)}`, undefined, value => {
    const contract = normalizeCommercialContract(value); if (contract.id !== id) throw invalid(); return contract;
  }),
  createContract: (input: CreateContractInput, context: CommercialDraftingContext | null) => request(context, 'POST', '/contracts',
    {...termsBody(input), number: input.number, clientId: input.clientId, reason: input.reason}, normalizeCommercialContract),
  appendContractVersion: (id: string, input: AppendContractVersionInput, context: CommercialDraftingContext | null) => request(context, 'POST', `/contracts/${encodeURIComponent(id)}/versions`,
    {...termsBody(input), expectedVersion: input.expectedVersion, reason: input.reason}, value => {
      const contract = normalizeCommercialContract(value);
      if (contract.id !== id || contract.latestVersion !== input.expectedVersion + 1) throw invalid();
      return contract;
    }),
  contractTermReviews:(id:string,context:CommercialDraftingContext,page?:CommercialReviewPage)=>request(context,'GET',
    contractReviewPath(id)+commercialReviewPageQuery(page),undefined,value=>{
    const workspace=contractReviewWorkspace.parse(value);
    return {...workspace,drafts:workspace.drafts.map(row=>contractReviewReceipt(row,id))};
  }),
  saveContractTermReviewPolicy:(id:string,context:CommercialDraftingContext,payload:{expectedPolicyId:string|null;
    effectiveFrom:string;enabled:boolean;owner:{userId:string;role:string};stages:{userId:string;role:string}[];reason:string;stageDueMinutes?:number;stageNotices?:CommercialStageNoticeSettings})=>
    request(context,'POST',`${contractReviewPath(id)}/policy`,payload,value=>z.object({id:poReviewId}).strict().parse(value),false),
  saveContractTermReview:(id:string,input:AppendContractVersionInput,draftId:string,expectedPolicyId:string,context:CommercialDraftingContext)=>
    request(context,'POST',contractReviewPath(id),{draftId,expectedPolicyId,revision:{...termsBody(input),expectedVersion:input.expectedVersion,reason:input.reason}},
      value=>contractReviewReceipt(value,id,draftId)),
  submitContractTermReview:(id:string,draftId:string,requestId:string,context:CommercialDraftingContext)=>
    request(context,'POST',`${contractReviewPath(id)}/${encodeURIComponent(draftId)}/submit`,{requestId},value=>contractReviewReceipt(value,id,draftId)),
  decideContractTermReview:(id:string,draftId:string,payload:{requestId:string;expectedStage:number;outcome:'Approved'|'Rejected';reason:string},context:CommercialDraftingContext)=>
    request(context,'POST',`${contractReviewPath(id)}/${encodeURIComponent(draftId)}/decide`,payload,value=>contractReviewReceipt(value,id,draftId),false),
  withdrawContractTermReview:(id:string,draftId:string,context:CommercialDraftingContext,body:CommercialWithdrawalCommand)=>
    request(context,'POST',`${contractReviewPath(id)}/${encodeURIComponent(draftId)}/withdrawals`,body,
      value=>confirmCommercialWithdrawal(contractReviewReceipt(value,id,draftId),draftId,body)),
  publishContractTermReview:(id:string,draftId:string,context:CommercialDraftingContext)=>
    request(context,'POST',`${contractReviewPath(id)}/${encodeURIComponent(draftId)}/publish`,{},value=>z.object({publishedVersionId:z.string().min(1)}).strict().parse(value)),
  createEngagement: (input: CreateEngagementInput, context: CommercialDraftingContext | null) => request(context, 'POST', '/engagements', {
    code: input.code, name: input.name, model: input.model, ownerId: input.ownerId, startsOn: input.startsOn, endsOn: input.endsOn, currency: input.currency,
    budget: input.budget, contractId: input.contractId, contractVersionId: input.contractVersionId, clientId: input.clientId, attributionId: input.attributionId, reason: input.reason,
  }, normalizeEngagement),
  createPurchaseOrder: (input: CreatePurchaseOrderInput, context: CommercialDraftingContext | null) => request(context, 'POST', '/purchase-orders', {
    contractId: input.contractId, contractVersionId: input.contractVersionId, number: input.number, value: input.value, currency: input.currency,
    startsOn: input.startsOn, endsOn: input.endsOn, warningThresholdPercent: input.warningThresholdPercent, reason: input.reason,
  }, normalizePurchaseOrder),
  createMilestone: (input: CreateMilestoneInput, context: CommercialDraftingContext | null) => request(context, 'POST', '/milestones', {
    engagementId: input.engagementId, code: input.code, name: input.name, dueOn: input.dueOn, amount: input.amount, currency: input.currency, reason: input.reason,
  }, normalizeMilestone),
};
