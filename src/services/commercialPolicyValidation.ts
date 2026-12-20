import { ApiClientError } from './apiClient';

// Only this explicit pre-insert refusal is safe to distinguish from a lost receipt.
export const policyValidationUnavailable = (error: unknown) =>
  error instanceof ApiClientError &&
  error.status === 503 &&
  error.code === 'POLICY_VALIDATION_UNAVAILABLE';

export const policyValidationNotice =
  'Policy validation is unavailable. Ask an administrator to check the setup, then reload before trying again.';
