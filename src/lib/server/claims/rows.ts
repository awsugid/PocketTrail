// D1 row types for the reimbursement-claim tables (migrations/0028_reimbursement_claims.sql).
// Epoch ms and snake_case stay inside these rows and the services that read them;
// convert at the boundary (`isoAt()` in #lib/fmt.ts) and name boundary values for
// their unit (AGENTS.md). Plan: docs/plans/reimbursement-claims.md.

import type { ClaimFileKind, ClaimOutboxKind, ClaimStatus, ReviewBasis } from '#lib/claims.ts';

export interface ClaimRow {
	id: number;
	claimant_user_id: string;
	amount_minor: number;
	/** YYYY-MM-DD, Asia/Jakarta. */
	purchase_date: string;
	description: string;
	event_note: string;
	status: ClaimStatus;
	/** null while the claim is in the pool. */
	org_id: number | null;
	/** Set on approval. */
	purpose_id: number | null;
	taken_by_membership_id: number | null;
	taken_at: number | null;
	decided_by_membership_id: number | null;
	/** A pool decline has no organization, so no membership. */
	decided_by_user_id: string | null;
	decided_at: number | null;
	decision_note: string;
	/** Snapshot taken at approval. */
	payout_bank_name: string | null;
	payout_account_number: string | null;
	payout_account_holder: string | null;
	paid_at: number | null;
	paid_by_membership_id: number | null;
	submitted_at: number;
	resubmitted_at: number | null;
	changes_requested_at: number | null;
	expires_at: number | null;
	reminded_at: number | null;
	closed_at: number | null;
	revision: number;
	mutation_token: string;
	created_at: number;
	updated_at: number;
}

export interface ClaimFileRow {
	id: number;
	claim_id: number;
	kind: ClaimFileKind;
	r2_key: string;
	sha256: string;
	filename: string;
	content_type: string;
	size_bytes: number;
	superseded: number;
	uploaded_by_user_id: string;
	created_at: number;
}

export interface ClaimMessageRow {
	id: number;
	claim_id: number;
	author_user_id: string;
	/** null for the claimant. */
	author_membership_id: number | null;
	body_md: string;
	/** 'human', or 'AI' for MCP comments. */
	actor_type: string;
	created_at: number;
}

export interface ClaimEventRow {
	id: number;
	claim_id: number;
	/** null for the scheduled job. */
	actor_user_id: string | null;
	org_id: number | null;
	action: string;
	previous_status: ClaimStatus | null;
	new_status: ClaimStatus | null;
	/** JSON object, '{}' when empty. */
	details: string;
	actor_type: string;
	client_id: string | null;
	created_at: number;
}

export interface ClaimOutboxRow {
	id: number;
	kind: ClaimOutboxKind;
	claim_id: number;
	to_user_id: string;
	/** null for pool-stage mail. */
	org_id: number | null;
	created_at: number;
	sent_at: number | null;
	cancelled_at: number | null;
	attempts: number;
	last_error: string | null;
	/** e.g. 'opted_out', 'daily_cap'; set together with cancelled_at. */
	skipped_reason: string | null;
}

/** `expense_review_claims`: the claims a claims-basis review round relied on. */
export interface ExpenseReviewClaimRow {
	request_id: string;
	claim_id: number;
}

/** The payout columns `0028` added to `users`. All null until the user saves them. */
export interface UserPayoutRow {
	payout_bank_name: string | null;
	payout_account_number: string | null;
	payout_account_holder: string | null;
	payout_updated_at: number | null;
}

/** The two columns `0028` added to `expense_review_requests` (existing rounds: 'reviewer', 0). */
export interface ReviewRequestClaimColumns {
	basis: ReviewBasis;
	transfer_fee_minor: number;
}
