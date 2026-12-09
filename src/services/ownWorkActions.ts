import {useCallback, useEffect, useRef, useState} from 'react';
import {canonicalHours} from '../../shared/work-hours.mjs';
import {validCapabilityDate} from '../../shared/workforce-capabilities.mjs';
import {
  OWN_WORK_ACTIONS_VERSION, OWN_WORK_CORRECTIONS_PAGE_SIZE, currentFridayWorkWeek, isFridayWorkWeek,
} from '../../shared/own-work-actions.mjs';
import {api, ApiClientError} from './apiClient';
import {authService} from './authService';
import {getEffectivePermissions} from './permissions';
import {captureWorkCaptureContext, assertWorkCaptureContext, isWorkCaptureContextCurrent, type WorkCaptureContext} from './workCaptureModes';
import type {TimesheetSummary} from '../types';

export type CurrentWorkWeek = {status: TimesheetSummary['status']; totalHours: string};
type Correction = {weekEnding: string; reason: string | null};
type WorkActionsPage = {
  ownerKey: string;
  weekEnding: string;
  current: CurrentWorkWeek | null;
  correctionCount: number;
  corrections: Correction[];
  nextBefore: string | null;
};

type ActionState =
  | {status: 'loading' | 'unavailable'}
  | {status: 'ready'; page: WorkActionsPage; before: string | null};

export const savedWorkWeekPath = (weekEnding: string) => `/timesheets?savedWeek=${weekEnding}`;

const invalid = (): never => { throw new ApiClientError('Timesheet action data could not be confirmed.', {status: 503}); };
const actionStatuses = new Set(['Draft', 'Submitted', 'Rejected', 'Approved']);
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : invalid();

async function loadOwnWorkActions(context: WorkCaptureContext, before: string | null, expectedOwnerKey: string | null): Promise<WorkActionsPage> {
  const captured = assertWorkCaptureContext(context);
  const params = new URLSearchParams();
  if (before) params.set('before', before);
  if (expectedOwnerKey) params.set('expectedOwnerKey', expectedOwnerKey);
  const raw = await api.requestWithContext<unknown>('GET', `/api/v1/my-work-planning/actions?${params}`, undefined, captured);
  assertWorkCaptureContext(captured);
  const response = record(raw);
  const {ownerKey, weekEnding, today, correctionCount, nextBefore} = response;
  if (response.contractVersion !== OWN_WORK_ACTIONS_VERSION || response.organizationId !== captured.scope.organizationId
      || response.legalEntityId !== captured.scope.legalEntityId || typeof ownerKey !== 'string' || !/^[a-f0-9]{64}$/.test(ownerKey)
      || (expectedOwnerKey && expectedOwnerKey !== ownerKey) || typeof today !== 'string' || !validCapabilityDate(today)
      || typeof weekEnding !== 'string' || weekEnding !== currentFridayWorkWeek(today)
      || typeof correctionCount !== 'number' || !Number.isSafeInteger(correctionCount) || correctionCount < 0
      || !Array.isArray(response.corrections) || response.corrections.length > Math.min(OWN_WORK_CORRECTIONS_PAGE_SIZE, correctionCount)) return invalid();
  let current: CurrentWorkWeek | null = null;
  if (response.current !== null) {
    const row = record(response.current);
    if (typeof row.status !== 'string' || !actionStatuses.has(row.status) || typeof row.totalHours !== 'string'
        || canonicalHours(row.totalHours) !== row.totalHours) return invalid();
    current = {status: row.status as CurrentWorkWeek['status'], totalHours: row.totalHours};
  }
  let previous = before;
  const corrections: Correction[] = response.corrections.map(value => {
    const row = record(value);
    if (typeof row.weekEnding !== 'string' || !isFridayWorkWeek(row.weekEnding) || row.weekEnding > weekEnding
        || (previous && row.weekEnding >= previous) || (row.reason !== null && typeof row.reason !== 'string')) return invalid();
    previous = row.weekEnding;
    return {weekEnding: row.weekEnding, reason: typeof row.reason === 'string' ? row.reason : null};
  });
  if (nextBefore !== null && (typeof nextBefore !== 'string' || nextBefore !== previous
     || corrections.length !== OWN_WORK_CORRECTIONS_PAGE_SIZE)) return invalid();
  return {ownerKey, weekEnding, current, correctionCount, corrections, nextBefore: typeof nextBefore === 'string' ? nextBefore : null};
}

export function useOwnWorkActions() {
  const [state, setState] = useState<ActionState>({status: 'loading'});
  const generation = useRef(0);
  const context = useRef<WorkCaptureContext | null>(null);
  const load = useCallback(async (before: string | null = null, ownerKey: string | null = null) => {
    const request = ++generation.current;
    const permissions = getEffectivePermissions(authService.getCurrentUser());
    const captured = captureWorkCaptureContext(() => generation.current === request);
    if (!captured || !permissions.includes('employee_workspace.view') || !permissions.includes('employees.view')) {
      setState({status: 'unavailable'});
      return;
    }
    context.current = captured;
    setState({status: 'loading'});
    try {
      const page = await loadOwnWorkActions(captured, before, ownerKey);
      if (generation.current === request) setState({status: 'ready', page, before});
    } catch {
      if (generation.current === request) setState({status: 'unavailable'});
    }
  }, []);

  useEffect(() => {
    const invalidate = () => {
      ++generation.current;
      context.current = null;
      setState({status: 'unavailable'});
    };
    const check = () => {
      if (context.current && !isWorkCaptureContextCurrent(context.current)) invalidate();
    };
    window.addEventListener('workos:organization-scope-switch-requested', invalidate);
    window.addEventListener('workos:organization-scope-changed', invalidate);
    window.addEventListener('storage', check);
    window.addEventListener('focus', check);
    void load();
    return () => {
      ++generation.current;
      window.removeEventListener('workos:organization-scope-switch-requested', invalidate);
      window.removeEventListener('workos:organization-scope-changed', invalidate);
      window.removeEventListener('storage', check);
      window.removeEventListener('focus', check);
    };
  }, [load]);

  return {state, load};
}
