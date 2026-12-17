import {z} from 'zod';
import {categoryCodeInput} from '../work-capture/work-category.mjs';
import {workSourceIdentityInput} from '../work-capture/work-source-identity.mjs';
import {workReferenceInput} from '../work-capture/work-reference.mjs';
import {evidenceUrlInput} from '../work-capture/work-evidence.mjs';
import {captureHoursInput} from '../work-capture/capture-policy.mjs';

export const worklogMappingCodes = Object.freeze({
  worker: Object.freeze({missing: 'WORKLOG_WORKER_MAPPING_MISSING', ambiguous: 'WORKLOG_WORKER_MAPPING_AMBIGUOUS'}),
  project: Object.freeze({missing: 'WORKLOG_PROJECT_MAPPING_MISSING', ambiguous: 'WORKLOG_PROJECT_MAPPING_AMBIGUOUS'}),
});

export const resolveWorklogProviderMode = (value = process.env.WORKLOG_IMPORT_PROVIDER) => {
  if (value === undefined || value === 'csv') return 'csv';
  return value === 'disabled' ? 'disabled' : 'unconfigured';
};

export function createCsvWorklogProvider({strictIsoDateSchema, optionalImportEnum, makeRequestSchema}) {
  const timesheetRowSchema = versioned => z.object({
    employeeId: z.string().min(1),
    weekEnding: strictIsoDateSchema,
    workType: z.enum(['Project Work', 'Client Misc Task', 'Non-client Work']),
    projectId: z.string().optional(),
    clientName: z.string().optional(),
    category: z.string().optional(),
    categoryCode: categoryCodeInput,
    date: strictIsoDateSchema,
    hours: captureHoursInput,
    remark: z.string().optional(),
    evidenceUrl: evidenceUrlInput,
    workReference: workReferenceInput,
    sourceIdentity: workSourceIdentityInput,
    sourceNamespace: z.string().optional(),
    externalWorklogId: z.string().optional(),
    billable: z.union([z.boolean(), z.string()]).optional(),
    status: versioned ? optionalImportEnum(['Draft', 'Submitted', 'Approved', 'Rejected']) : z.enum(['Draft', 'Submitted', 'Approved', 'Rejected']).optional(),
    rejectionReason: z.string().optional(),
  });
  const legacy = makeRequestSchema(timesheetRowSchema(false), false);
  const versioned = makeRequestSchema(timesheetRowSchema(true), true);
  return {
    parse(input, isVersioned) {
      return (isVersioned ? versioned : legacy).safeParse(input);
    },
    isAvailable() {
      return resolveWorklogProviderMode() === 'csv';
    },
  };
}
