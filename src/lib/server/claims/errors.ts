// Domain errors of the claim services. Services throw `ClaimError`; routes map
// `code` to a Paraglide message key and `status` to the HTTP response (docs/i18n.md),
// MCP maps it to a tool error. The English `message` is for logs and MCP only.

export type ClaimErrorCode =
	| 'not_found'
	| 'forbidden'
	| 'claimant_cannot_decide'
	| 'conflict'
	| 'invalid_state'
	| 'open_claim_cap'
	| 'payout_details_missing'
	| 'receipt_required'
	| 'file_empty'
	| 'file_too_large'
	| 'file_type_unsupported'
	| 'storage_unavailable'
	| 'invalid_amount'
	| 'invalid_date'
	| 'invalid_description'
	| 'invalid_note'
	| 'invalid_message'
	| 'note_required'
	| 'has_allocation'
	| 'thread_closed';

const STATUS: Record<ClaimErrorCode, number> = {
	not_found: 404,
	forbidden: 403,
	claimant_cannot_decide: 403,
	conflict: 409,
	invalid_state: 409,
	open_claim_cap: 429,
	payout_details_missing: 400,
	receipt_required: 400,
	file_empty: 400,
	file_too_large: 413,
	file_type_unsupported: 415,
	storage_unavailable: 503,
	invalid_amount: 400,
	invalid_date: 400,
	invalid_description: 400,
	invalid_note: 400,
	invalid_message: 400,
	note_required: 400,
	has_allocation: 409,
	thread_closed: 409
};

export class ClaimError extends Error {
	readonly code: ClaimErrorCode;
	readonly status: number;
	constructor(code: ClaimErrorCode, message: string) {
		super(message);
		this.name = 'ClaimError';
		this.code = code;
		this.status = STATUS[code];
	}
}

export const isClaimError = (value: unknown): value is ClaimError => value instanceof ClaimError;
