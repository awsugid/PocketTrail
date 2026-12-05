// Server logic for organization-scoped purposes: reusable income/expense
// buckets allocated to bank transactions, their Notes/evidence, discussion,
// responsibility, and notifications. Purposes carry NO decisions: approval is
// per whole expense (expense_reviews.ts); purpose pages link to those reviews.
//
// Mutations mirror txns.ts: one atomic D1 batch guarded by a revision CAS on
// the purpose (or transaction) row, probed via the operation token.

export { allocationsOfPurpose, allocationsOfTxn, messagesOf, purposeAuditOf, purposeById, purposeEvidenceOf, purposeResponsibles, purposesOfKind, type AllocationRow, type PurposeAllocationView, type PurposeAuditRow, type PurposeMessageRow, type PurposeRow, type TxnAllocationView } from './purposes/rows';
export { INSERT_PURPOSE_NOTICE_SQL, enqueuePurposeNotices, purposeNoticeRecipients } from './purposes/notices';
export { filteredPurposesPage, purposesPage, type PurposesListEntry } from './purposes/list';
export { purposeDetail, type PurposeDetail } from './purposes/detail';
export { owedPurposeState, type OwedPurposeTask } from './purposes/owed';
export { INSERT_PURPOSE_GUARDED_SQL, createPurposeRow } from './purposes/mutation';
export { createPurpose, savePurposeNotes } from './purposes/crud';
export { sniffDocType, uploadPurposeEvidence } from './purposes/evidence';
export { postPurposeMessage } from './purposes/discussion';
export { setPurposeResponsibles } from './purposes/responsibles';
