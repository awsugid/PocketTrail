// Pure rules about WHOLE-expense review state, derived status, and "needs your action".
// One definition each; the list, detail, MCP, ledger counts and My work all call these.
//
// Who is ELIGIBLE to decide an expense is decided in exactly one place:
// src/lib/server/expense_reviews.ts (backed by the SQL views listed there). This module only turns
// that projection's `state` / `viewerCanDecide` into statuses, labels, tones and action routing.
import { incomeComplete, isIncome } from './domain';

/** State of one bank transaction's review, as projected by `expenseReviews()`. */
export type ReviewState = 'not_required' | 'needs_details' | 'unknown' | 'pending_review' | 'no_eligible_reviewer' | 'approved' | 'changes_requested';

/** The one status vocabulary of the ledger, lists, detail and MCP. */
export type TransactionStatus = 'complete' | 'needs_details' | 'pending_review' | 'approved' | 'changes_requested';
export type StatusTone = 'needs' | 'review' | 'approved' | 'changes';
export type ViewerTone = 'action' | 'review' | 'waiting' | 'none';

/** Awaiting a decision: either someone can decide, or nobody can (blocked, never waived). */
export function isPendingReview(state: ReviewState): boolean {
	return state === 'pending_review' || state === 'no_eligible_reviewer';
}

/** Status of a bank transaction. Income never needs approval: it is complete once explained.
 * An expense is whatever its whole-expense review says; a pending review with no eligible reviewer is
 * still "pending review" (blocked), never approved or waived. */
export function transactionStatus(t: { amountMinor: number; explanation: string }, state: ReviewState): TransactionStatus {
	if (isIncome(t.amountMinor)) return incomeComplete(t.explanation) ? 'complete' : 'needs_details';
	if (state === 'approved' || state === 'changes_requested') return state;
	return isPendingReview(state) ? 'pending_review' : 'needs_details';
}

/** Status of a purpose, from its stored status (a SQL-maintained cache of the funded expenses'
 * review outcomes) or, for income purposes, its Notes. */
export function purposeStatus(kind: 'income' | 'expense', notes: string, stored: string): TransactionStatus {
	if (kind === 'income') return incomeComplete(notes) ? 'complete' : 'needs_details';
	return storedPurposeStatus(stored);
}

/** Persisted `purposes.status` (pending | submitted | approved | changes_requested) as a status. */
export function storedPurposeStatus(stored: string): TransactionStatus {
	if (stored === 'approved' || stored === 'changes_requested') return stored;
	return stored === 'submitted' ? 'pending_review' : 'needs_details';
}

export const STATUS_PRESENTATION: Record<TransactionStatus, { label: string; tone: StatusTone }> = {
	complete: { label: 'Complete', tone: 'approved' },
	needs_details: { label: 'Needs details', tone: 'needs' },
	pending_review: { label: 'Pending review', tone: 'review' },
	approved: { label: 'Approved', tone: 'approved' },
	changes_requested: { label: 'Changes requested', tone: 'changes' }
};
export const statusLabel = (status: TransactionStatus): string => STATUS_PRESENTATION[status].label;
export const statusTone = (status: TransactionStatus): StatusTone => STATUS_PRESENTATION[status].tone;

/** Review-state wording for links from purposes and other non-ledger surfaces. */
export function reviewStateLabel(state: ReviewState, ready: boolean): string {
	switch (state) {
		case 'pending_review': return 'In review';
		case 'no_eligible_reviewer': return 'No eligible reviewer';
		case 'approved': return 'Approved';
		case 'changes_requested': return 'Changes requested';
		case 'unknown': return 'Review status unknown';
		default: return ready ? 'Ready to submit' : 'Needs details';
	}
}

/** What this status asks of the viewing member. `canDecide` must be the viewer's
 * `ExpenseReview.viewerCanDecide` (eligibility), never a bare permission. */
export function viewerTone(status: TransactionStatus, responsible: boolean, canDecide: boolean): ViewerTone {
	if (responsible && (status === 'needs_details' || status === 'changes_requested')) return 'action';
	if (status === 'pending_review') return canDecide ? 'review' : 'waiting';
	return 'none';
}

/** Tone of a transaction row: a pending review speaks for the whole expense; otherwise the most urgent
 * tone among the units (allocations, remainder) the viewer is responsible for. */
export function transactionTone(status: TransactionStatus, canDecide: boolean, units: ReadonlyArray<{ status: TransactionStatus; responsible: boolean }>): ViewerTone {
	if (status === 'pending_review') return viewerTone(status, false, canDecide);
	const tones = units.map((unit) => viewerTone(unit.status, unit.responsible, canDecide));
	return (['action', 'review', 'waiting', 'none'] as const).find((tone) => tones.includes(tone)) ?? 'none';
}

/** "Needs your action": the viewer owes documentation, or can decide a pending review. */
export function needsAction(tone: ViewerTone): boolean {
	return tone === 'action' || tone === 'review';
}
