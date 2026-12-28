import * as z from 'zod';
import {api, ApiClientError} from './apiClient';
import {assertCommercialDraftingContext, type CommercialDraftingContext} from './commercialDrafting';

const id = z.string().uuid();
const date = z.string().date();
const currency = z.string().regex(/^[A-Z]{3}$/);
const decimal = z.string().regex(/^\d+(?:\.\d+)?$/);
const precision = z.number().int().min(0).max(4);
const evidence = z.enum(['internal', 'client_attested']);
const rounding = z.enum(['HALF_UP', 'HALF_EVEN', 'DOWN']);
const verdict = z.enum(['Approved', 'Rejected']);
const correctionKind = z.enum(['reverse', 'replace']);
const correctionFields = {correctionKind: correctionKind.nullable(), correctsId: id.nullable()};
const metadata = {id, actorId: id, activeRole: z.string(), reason: z.string(), createdAt: z.string()};
const policy = z.object({...metadata, sequence: z.number().int().positive(), previousId: id.nullable(),
  effectiveOn: date, mode: z.enum(['disabled', 'native', 'base']), evidenceKind: evidence.nullable(), precision: precision.nullable(),
  rounding: rounding.nullable(), reviewerId: id.nullable(), reviewerRole: z.string().nullable()}).strict();
const acceptance = z.object({...metadata, ...correctionFields, milestoneId: z.string(), policyId: id, evidenceKind: evidence, evidenceReference: z.string(),
  source: z.object({milestoneId: z.string(), name: z.string(), dueOn: date, currency, amount: decimal,
    contractVersionId: z.string(), engagementLifecycleId: z.string(), contractLifecycleId: z.string()}).strict()}).strict();
const decision = z.object({...metadata, ...correctionFields, acceptanceId: id, milestoneId: z.string(), decision: verdict, acceptedOn: date.nullable(), rateId: id.nullable(),
  result: z.object({version: z.literal('milestone-earned/1'), currency, amount: decimal, policyId: id, precision, rounding,
    fx: z.object({id, revision: z.number().int().positive(), rate: decimal, rateOn: date, fromCurrency: currency,
      toCurrency: currency, sourceReference: z.string()}).strict().nullable()}).strict().nullable()}).strict();
const workspace = z.object({engagementId: z.string(), serverDate: date, effectivePolicyId: id.nullable(),
  canPrepare: z.boolean(), canDecide: z.boolean(), actorId: id, activeRole: z.string(), policies: z.array(policy),
  reviewers: z.array(z.object({id, role: z.string(), name: z.string()}).strict()),
  history: z.array(z.object({record: acceptance, decision: decision.nullable(), prior: decision.nullable(), reviewerId: id, reviewerRole: z.string()}).strict()),
  head: decision.nullable(), totals: z.array(z.object({currency, milestones: z.number().int(), amount: decimal}).strict())}).strict();

type Reason = {reason: string};
type PolicyConfig = {mode: 'disabled'} | {mode: 'native' | 'base'; evidenceKind: z.infer<typeof evidence>;
  precision: number; rounding: z.infer<typeof rounding>; reviewerId: string; reviewerRole: string};
export type MilestoneEarnedCommand =
  | {kind: 'policies'; input: Reason & {previousId: string | null; effectiveOn: string; config: PolicyConfig}}
  | {kind: 'acceptances'; input: Reason & {milestoneId: string; policyId: string; evidenceKind: z.infer<typeof evidence>; evidenceReference: string; correction?: {kind: z.infer<typeof correctionKind>; decisionId: string}}}
  | {kind: 'decisions'; input: Reason & {acceptanceId: string; decision: z.infer<typeof verdict>}};
export type MilestoneEarnedSnapshot = z.infer<typeof workspace>;

const route = (engagement: string) => '/api/v1/commercial-drafting/engagements/' + encodeURIComponent(engagement) + '/milestone-earned';
const invalid = () => new ApiClientError('The server returned a different milestone record. Reload the workspace.', {status: 409});

export async function readMilestoneEarned(context: CommercialDraftingContext, engagement: string, milestone: string) {
  const owner = assertCommercialDraftingContext(context);
  const query = milestone ? '?' + new URLSearchParams({milestoneId: milestone}) : '';
  const data = workspace.parse(await api.requestWithContext('GET', route(engagement) + query, undefined, owner.request));
  assertCommercialDraftingContext(owner);
  if (data.engagementId !== engagement || (data.head && (data.head.milestoneId !== milestone || data.head.decision !== 'Approved'))
    || data.history.some(({record, decision: outcome, prior}) => record.milestoneId !== milestone
    || record.source.milestoneId !== milestone || record.correctsId !== (prior?.id ?? null)
    || (prior && (prior.milestoneId !== milestone || prior.decision !== 'Approved')) || (outcome && (outcome.acceptanceId !== record.id || outcome.milestoneId !== milestone
      || outcome.correctsId !== record.correctsId || outcome.correctionKind !== record.correctionKind)))) throw invalid();
  return data;
}

export async function saveMilestoneEarned(context: CommercialDraftingContext, engagement: string, command: MilestoneEarnedCommand, requestId: string) {
  const manage = command.kind !== 'decisions';
  const owner = assertCommercialDraftingContext(context, manage);
  const data = await api.requestWithContext('POST', route(engagement) + '/' + command.kind, {...command.input, requestId}, owner.request);
  assertCommercialDraftingContext(owner, manage);
  if (command.kind === 'policies') {
    const {record} = z.object({record: policy, replayed: z.boolean()}).strict().parse(data);
    if (record.previousId !== command.input.previousId || record.effectiveOn !== command.input.effectiveOn || record.mode !== command.input.config.mode) throw invalid();
  } else if (command.kind === 'acceptances') {
    const {record} = z.object({record: acceptance, replayed: z.boolean()}).strict().parse(data);
    if (record.milestoneId !== command.input.milestoneId || record.policyId !== command.input.policyId
      || record.correctsId !== (command.input.correction?.decisionId ?? null)
      || record.correctionKind !== (command.input.correction?.kind ?? null)) throw invalid();
  } else {
    const {record} = z.object({record: decision, replayed: z.boolean()}).strict().parse(data);
    if (record.acceptanceId !== command.input.acceptanceId || record.decision !== command.input.decision) throw invalid();
  }
}
