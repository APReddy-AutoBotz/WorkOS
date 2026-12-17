// Retain compatibility with applications connected during a rolling migration.
export const milestoneAmendmentEvidenceAvailable = async client => (await client.query(
  "select to_regprocedure('milestone_billing_review_source_current(milestone_billing_instances)') is not null as available")).rows[0].available;