import {readCategoryEntry} from './work-category.mjs';
import {normalizeWorkSourceIdentity} from './work-source-identity.mjs';

const timestamp = value => value instanceof Date ? value.toISOString() : value ? String(value) : undefined;

// The browser timesheet reader and governed export use the same display projection.
export const normalizeTimesheetReportFields = (r, employeeName) => {
  const entries = Array.isArray(r.entries) ? r.entries : [];
  return {
    id: r.id ? String(r.id) : undefined,
    employeeId: String(r.employee_id),
    employeeName: employeeName ?? String(r.employee_id),
    weekEnding: String(r.week_ending).slice(0, 10),
    totalHours: Number(r.total_hours),
    billableHours: Number(r.billable_hours),
    status: r.status,
    rejectionReason: r.rejection_reason ? String(r.rejection_reason) : undefined,
    submittedAt: timestamp(r.submitted_at),
    approvedAt: timestamp(r.approved_at),
    approvedBy: r.approved_by ? String(r.approved_by) : undefined,
    rejectedAt: timestamp(r.rejected_at),
    rejectedBy: r.rejected_by ? String(r.rejected_by) : undefined,
    updatedAt: timestamp(r.updated_at),
    entries: entries.map(entry => ({
      id: String(entry.id),
      employeeId: String(entry.employee_id ?? r.employee_id),
      projectId: entry.project_id ? String(entry.project_id) : undefined,
      projectName: entry.project_name ? String(entry.project_name) : undefined,
      workType: entry.work_type,
      clientName: entry.client_name ? String(entry.client_name) : undefined,
      category: entry.category ? String(entry.category) : undefined,
      date: String(entry.work_date).slice(0, 10),
      hours: Number(entry.hours),
      hoursExact: String(entry.hours_exact ?? entry.hours),
      remark: entry.remark ? String(entry.remark) : undefined,
      evidenceUrl: typeof entry.evidence_url === 'string' ? entry.evidence_url : null,
      workReference: typeof entry.work_reference === 'string' ? entry.work_reference : null,
      sourceIdentity:entry.source_identity===undefined?undefined:normalizeWorkSourceIdentity(entry.source_identity),
      ...readCategoryEntry(entry.category_code,entry.category_reference,entry.work_type,String(entry.work_date).slice(0,10),entry.billable,entry.category),
      status: (entry.status || r.status),
      billable: Boolean(entry.billable),
      weekEnding: String(entry.week_ending ?? r.week_ending).slice(0, 10),
    })),
  };
};
