// Every claimant form failure code → its friendly message (docs/i18n.md). The
// Record type makes a new `ClaimErrorCode` a compile error until it has a key.

import type { ClaimFormErrorCode } from '#lib/server/claims/claimant.ts';
import * as m from '#lib/paraglide/messages.js';

const TEXT: Record<ClaimFormErrorCode, () => string> = {
	not_found: m.claim_error_not_found,
	forbidden: m.claim_error_forbidden,
	claimant_cannot_decide: m.claim_error_claimant_cannot_decide,
	conflict: m.claim_error_conflict,
	invalid_state: m.claim_error_invalid_state,
	open_claim_cap: m.claim_error_open_claim_cap,
	payout_details_missing: m.claim_error_payout_details_missing,
	receipt_required: m.claim_error_receipt_required,
	file_empty: m.claim_error_file_empty,
	file_too_large: m.claim_error_file_too_large,
	file_type_unsupported: m.claim_error_file_type_unsupported,
	storage_unavailable: m.claim_error_storage_unavailable,
	invalid_amount: m.claim_error_invalid_amount,
	invalid_date: m.claim_error_invalid_date,
	invalid_description: m.claim_error_invalid_description,
	invalid_note: m.claim_error_invalid_note,
	invalid_message: m.claim_error_invalid_message,
	note_required: m.claim_error_note_required,
	has_allocation: m.claim_error_has_allocation,
	thread_closed: m.claim_error_thread_closed,
	payout_bank_invalid: m.claim_error_payout_bank_invalid,
	payout_number_invalid: m.claim_error_payout_number_invalid,
	payout_holder_invalid: m.claim_error_payout_holder_invalid,
	turnstile_failed: m.claim_error_turnstile_failed,
	turnstile_unavailable: m.claim_error_turnstile_unavailable
};

/** The message for a failure code from an action; unknown codes get the generic one. */
export function claimErrorText(code: unknown): string {
	return typeof code === 'string' && Object.hasOwn(TEXT, code) ? TEXT[code as ClaimFormErrorCode]() : m.claim_error_generic();
}

/** Failure data as the claimant actions return it (`fail(status, { code, field, values })`). */
export interface ClaimFormFailureData {
	code?: string;
	field?: string;
	values?: { amount: string; purchaseDate: string; description: string; eventNote: string };
}

/** A reviewer's form failure (pool, claim page, purpose page) → its message; reviewer-only codes first. */
export function reviewErrorText(code: unknown): string {
	switch (code) {
		case 'org_required':
			return m.claim_review_error_org_required();
		case 'proof_required':
			return m.claim_review_error_proof_required();
		case 'note_required':
			return m.claim_review_error_note_required();
		case 'conflict':
			return m.claim_review_error_conflict();
		case 'has_allocation':
			return m.claim_review_error_has_allocation();
		case 'payout_details_missing':
			return m.claim_review_error_payout_missing();
		default:
			return claimErrorText(code);
	}
}
