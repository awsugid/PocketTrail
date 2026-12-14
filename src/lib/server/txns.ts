// Server logic for the complete transaction journey, ported from
// src/web/txns.rs: detail view model, documentation edits, submit/review,
// comments, suppression, evidence upload/download, manual creation.
//
// Bank records keep signed amounts; purpose splits are positive magnitudes
// summing to abs(bank amount). Every mutation commits through one atomic D1
// batch guarded by a revision CAS (`WHERE ... AND revision=?`); its winner is
// probed inside the same batch with the random operation token (never
// meta.changes — triggers inflate that count), and every audit row is gated by
// the same token so a losing run records nothing.

export { actionForm, numericPathId, requireOrg, txnCtxOfTenant, type TxnCtx } from './txns/context';
export { activeMembers, txnDetail, txnShell, type TxnDetail } from './txns/queries';
export { downloadDocument, moveEvidence, uploadDocument, type EvidenceItem } from './txns/evidence';
export { parseSplits, validateResponsiblesActive, type SplitParseResult, type ValidSplit } from './txns/splits';
export { historyFacts, type AuditEntryView, type FactRow } from './txns/history';
export { saveDetails, saveTag } from './txns/details';
export { saveAllocations, JUSTIFICATION_REQUIRED, type AllocationDraftRow } from './txns/allocations';
export { submitDocumentation } from './txns/submission';
export { approveExpense, requestExpenseChanges } from './txns/review';
export { addComment } from './txns/comments';
export { suppress, unsuppress } from './txns/suppression';
export {
	ignoreOffsettingTransactions,
	listIgnorableTransactions,
	offsetGroupForTransaction,
	restoreOffsetGroup,
	type IgnorableTransactionOption,
	type OffsetGroupView,
	type OffsetPartnerView
} from './txns/offsets';
export { DuplicateBankIdError, createTransaction } from './txns/create';
