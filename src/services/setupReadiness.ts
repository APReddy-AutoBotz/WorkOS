import {ApiClientError, type OrganizationScope} from './apiClient';
import type {OrganizationSetupReadiness} from '../types';

type Check = keyof OrganizationSetupReadiness['checks'];

export const setupChecks = {
  organization: ['Organization profile', 'Confirm the profile is effective today.'],
  legal_entity: ['Legal entity', 'Confirm the selected entity is active today.'],
  worker_type: ['Worker types', 'Activate a worker type for this scope.'],
  calendars: ['Working calendars', 'Check the effective dates and coverage of the active calendar.'],
  reporting_period: ['Reporting periods', 'Check for open weekly, monthly and fiscal periods covering today.'],
  roles: ['Role assignments', 'Check that an active account has an assigned role with an enabled permission.'],
  initial_users: ['Initial accounts', 'Link an active account to a workforce record in this entity.'],
  identity: ['Identity provider', 'Verify provider settings and a linked account in this entity.'],
  imports: ['Import history', 'Check for a recorded import in this entity and reconcile its results.'],
  commercial_defaults: ['Commercial defaults', 'Check the currency, expected weekly hours and maximum hours in business rules.'],
  notifications: ['Notifications', 'Check for saved preferences and an active in-app template.'],
  production_readiness: ['Runtime configuration', 'Ask operations to validate production settings and confirm local login is disabled.'],
} satisfies Record<Check, [string, string]>;

export const setupKeys = Object.keys(setupChecks) as Check[];

export function verifySetupReadiness(value: OrganizationSetupReadiness, scope: OrganizationScope) {
  if (value?.authority !== 'persisted-server-state' || value.organizationId !== scope.organizationId ||
      value.legalEntityId !== scope.legalEntityId || !value.checks ||
      Object.keys(value.checks).length !== setupKeys.length ||
      !setupKeys.every(key => typeof value.checks[key] === 'boolean') ||
      value.ready !== setupKeys.every(key => value.checks[key])) {
    throw new ApiClientError('Setup checks could not be verified.', {status:502});
  }
  return value;
}
