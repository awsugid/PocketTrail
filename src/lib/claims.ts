// Shared vocabulary and pure rules for reimbursement claims (CONTEXT.md:
// Claimant, Reimbursement claim, Claim pool, Claim status). No I/O: services,
// pages and tests feed it freshly read rows. Plan: docs/plans/reimbursement-claims.md.
// User-facing labels are message keys (docs/i18n.md), not strings here.

/** Persisted claim status (`claims.status`). "withdrawn" is shown as "Dibatalkan". */
export type ClaimStatus = 'waiting' | 'changes_requested' | 'approved' | 'paid' | 'declined' | 'expired' | 'withdrawn';

export const CLAIM_STATUSES: readonly ClaimStatus[] = ['waiting', 'changes_requested', 'approved', 'paid', 'declined', 'expired', 'withdrawn'];

/** Open claims count toward the per-claimant cap and can still expire or be withdrawn. */
export const OPEN_CLAIM_STATUSES: readonly ClaimStatus[] = ['waiting', 'changes_requested'];

/** Closed without payment: terminal, no purpose is ever created. */
export const CLOSED_CLAIM_STATUSES: readonly ClaimStatus[] = ['declined', 'expired', 'withdrawn'];

/** Statuses that may exist with no owning organization (still in the pool, or closed there). */
export const POOL_CLAIM_STATUSES: readonly ClaimStatus[] = ['waiting', 'declined', 'expired', 'withdrawn'];

/** Statuses a claim purpose may exist in (`claims.purpose_id` is only set on these). */
export const PURPOSE_CLAIM_STATUSES: readonly ClaimStatus[] = ['approved', 'paid'];

export const isClaimStatus = (value: unknown): value is ClaimStatus => CLAIM_STATUSES.includes(value as ClaimStatus);
export const isOpenClaimStatus = (status: ClaimStatus): boolean => OPEN_CLAIM_STATUSES.includes(status);

/**
 * Allowed status moves. A resubmitted claim goes back to 'waiting' (now owned by
 * an organization, so it waits in that organization's queue, not the pool).
 * 'approved' may still be rejected by the owning organization while nothing is
 * allocated to its purpose; 'paid' and the closed statuses are terminal.
 */
export const CLAIM_TRANSITIONS: Readonly<Record<ClaimStatus, readonly ClaimStatus[]>> = {
	waiting: ['changes_requested', 'approved', 'declined', 'expired', 'withdrawn'],
	changes_requested: ['waiting', 'declined', 'expired', 'withdrawn'],
	approved: ['paid', 'declined'],
	paid: [],
	declined: [],
	expired: [],
	withdrawn: []
};

export const canTransitionClaim = (from: ClaimStatus, to: ClaimStatus): boolean => CLAIM_TRANSITIONS[from].includes(to);

/** A claimant may hold at most this many open claims (waiting or changes requested). */
export const MAX_OPEN_CLAIMS = 10;
export const canOpenAnotherClaim = (openClaims: number): boolean => openClaims < MAX_OPEN_CLAIMS;

/** Transfer fee a claims-basis approval tolerates above the claims' total: Rp 6,500 (100 minor = Rp 1). */
export const CLAIM_TRANSFER_FEE_MAX_MINOR = 650000;

export const CLAIM_DESCRIPTION_MAX_LENGTH = 500;

/** Receipt uploads: PDF, PNG, JPEG or WEBP, 1 byte to 5 MB. */
export const CLAIM_RECEIPT_MAX_BYTES = 5 * 1024 * 1024;
export const CLAIM_RECEIPT_CONTENT_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'] as const;
export type ClaimReceiptContentType = (typeof CLAIM_RECEIPT_CONTENT_TYPES)[number];

export type ClaimFileKind = 'receipt' | 'transfer_proof';
export const CLAIM_FILE_KINDS: readonly ClaimFileKind[] = ['receipt', 'transfer_proof'];

/** `claim_outbox.kind` values. */
export type ClaimOutboxKind = 'claim_submitted' | 'claim_decided' | 'claim_paid' | 'claim_expired' | 'claim_reminder' | 'claim_message';
export const CLAIM_OUTBOX_KINDS: readonly ClaimOutboxKind[] = ['claim_submitted', 'claim_decided', 'claim_paid', 'claim_expired', 'claim_reminder', 'claim_message'];

/** `expense_review_requests.basis`: who made the decision a round rests on. */
export type ReviewBasis = 'reviewer' | 'claims';

/** Why a reviewer is excluded because they are the claimant of an allocated claim purpose. */
export const CLAIMANT_CONFLICT_REASON = 'claimant_of_claim_purpose';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A pooled claim nobody picks up expires after this long. */
export const CLAIM_POOL_EXPIRY_DAYS = 30;
/** Same clock for a change request left unanswered; the claimant is reminded on day 23. */
export const CLAIM_CHANGES_EXPIRY_DAYS = 30;
export const CLAIM_REMINDER_DAY = 23;

/** `expires_at` for a pooled claim submitted at `submittedAtMs`. */
export const poolExpiresAtMs = (submittedAtMs: number): number => submittedAtMs + CLAIM_POOL_EXPIRY_DAYS * DAY_MS;
/** `expires_at` for a change request (or the claimant's latest response) at `atMs`. */
export const changesExpiresAtMs = (atMs: number): number => atMs + CLAIM_CHANGES_EXPIRY_DAYS * DAY_MS;
/** A reminder is due once the expiry is within this many days. */
export const CLAIM_REMINDER_LEAD_DAYS = CLAIM_CHANGES_EXPIRY_DAYS - CLAIM_REMINDER_DAY;
