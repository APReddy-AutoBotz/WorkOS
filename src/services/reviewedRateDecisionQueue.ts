import { ApiClientError } from './apiClient';
import { isRateContextCurrent, type RateContext } from './rateCandidates';

export type ReviewedDecisionResult<T> = {
  requestId: string;
  status: 'Confirmed' | 'Denied' | 'Uncertain' | 'NotAttempted';
  httpStatus?: number;
  approval?: T;
};

type ReviewedDecisionIdentity = {
  reviewId: string;
  requestId: string;
  ownerKey: string;
  activeRole: string;
};

export const reviewedRateQueueOwner = (c: RateContext | null) =>
  c && JSON.stringify([c.identityKey, c.ownerIdentity]);

const digestOwner = async (ctx: RateContext) => Array.from(
  new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(ctx.ownerIdentity)))),
  byte => byte.toString(16).padStart(2,'0'),
).join('');

export async function ownsReviewedRateDecision(
  item: Pick<ReviewedDecisionIdentity, 'ownerKey' | 'activeRole'>,
  ctx: RateContext,
) {
  return ctx.activeRole === item.activeRole && isRateContextCurrent(ctx) &&
    await digestOwner(ctx) === item.ownerKey && isRateContextCurrent(ctx);
}

export async function runReviewedRateDecisions<I, T>(
  items: readonly I[],
  ctx: RateContext | null,
  purpose: string,
  identify: (item: I) => ReviewedDecisionIdentity,
  send: (item: I, c: RateContext) => Promise<T | null>,
  live: () => boolean,
  report: (result: ReviewedDecisionResult<T>) => void,
) {
  const identities = items.map(identify);
  if (!items.length || items.length > 20 ||
      new Set(identities.map(item => item.reviewId)).size !== items.length ||
      new Set(identities.map(item => item.requestId)).size !== items.length)
    throw Error('Select one to twenty distinct reviewed ' + purpose + ' sources.');

  const key = ctx ? await digestOwner(ctx) : null;
  let stopped = false;
  for (const [index, item] of items.entries()) {
    const {requestId, ownerKey, activeRole} = identities[index];
    if (stopped || !ctx || !live() || !isRateContextCurrent(ctx) || key !== ownerKey || ctx.activeRole !== activeRole) {
      report({requestId,status:'NotAttempted'});
      stopped = true;
      continue;
    }
    try {
      const approval = await send(item, ctx);
      if (approval && live() && isRateContextCurrent(ctx)) {
        report({requestId,status:'Confirmed',approval});
      } else {
        report({requestId,status:'Uncertain'});
        stopped = true;
      }
    } catch (error) {
      const httpStatus = error instanceof ApiClientError ? error.status : undefined;
      const denied = live() && isRateContextCurrent(ctx) && httpStatus !== undefined &&
        [400,403,404,409,422].includes(httpStatus);
      report({requestId,status:denied ? 'Denied' : 'Uncertain',httpStatus});
      if (!denied) stopped = true;
    }
  }
}
