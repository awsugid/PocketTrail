// The D1 → boundary mapping for claims (AGENTS.md "units live in names"). Rows
// keep epoch ms and snake_case; everything these functions return crosses to
// page data, MCP and email payloads: instants are ISO-8601 `…At` strings, money
// is `…Minor`, dates are `YYYY-MM-DD`. Internal columns (`mutation_token`, the
// outbox, payout snapshots) are never mapped here: a payout snapshot has its own
// mapping because only some viewers may see it.

import type { ClaimFileKind, ClaimStatus } from '#lib/claims.ts';
import { isoAt } from '#lib/fmt.ts';
import type { ClaimEventRow, ClaimFileRow, ClaimMessageRow, ClaimRow, UserPayoutRow } from './rows';

const isoOrNull = (ms: number | null): string | null => (ms === null ? null : isoAt(ms));

/** Where a claim file is streamed from (the route authorizes per file, uniform 404). */
export const claimFileUrl = (fileId: number): string => `/reimburse/files/${fileId}`;

export interface ClaimRecord {
	id: number;
	status: ClaimStatus;
	claimantUserId: string;
	amountMinor: number;
	/** YYYY-MM-DD, Asia/Jakarta. */
	purchaseDate: string;
	description: string;
	eventNote: string;
	/** null while the claim is in the pool; callers hide it from the claimant until the claim is owned. */
	orgId: number | null;
	purposeId: number | null;
	submittedAt: string;
	resubmittedAt: string | null;
	changesRequestedAt: string | null;
	takenAt: string | null;
	decidedAt: string | null;
	decisionNote: string;
	paidAt: string | null;
	closedAt: string | null;
	/** When the open claim lapses; null when it has no clock. */
	expiresAt: string | null;
	remindedAt: string | null;
	revision: number;
	createdAt: string;
	updatedAt: string;
}

export function claimRecord(row: ClaimRow): ClaimRecord {
	return {
		id: row.id,
		status: row.status,
		claimantUserId: row.claimant_user_id,
		amountMinor: row.amount_minor,
		purchaseDate: row.purchase_date,
		description: row.description,
		eventNote: row.event_note,
		orgId: row.org_id,
		purposeId: row.purpose_id,
		submittedAt: isoAt(row.submitted_at),
		resubmittedAt: isoOrNull(row.resubmitted_at),
		changesRequestedAt: isoOrNull(row.changes_requested_at),
		takenAt: isoOrNull(row.taken_at),
		decidedAt: isoOrNull(row.decided_at),
		decisionNote: row.decision_note,
		paidAt: isoOrNull(row.paid_at),
		closedAt: isoOrNull(row.closed_at),
		expiresAt: isoOrNull(row.expires_at),
		remindedAt: isoOrNull(row.reminded_at),
		revision: row.revision,
		createdAt: isoAt(row.created_at),
		updatedAt: isoAt(row.updated_at)
	};
}

/** Bank details for a payout: the claimant's profile, or a claim's snapshot taken at approval. */
export interface ClaimPayoutRecord {
	bankName: string;
	accountNumber: string;
	accountHolder: string;
}

type PayoutColumns = { bank: string | null; number: string | null; holder: string | null };

function payoutOf({ bank, number, holder }: PayoutColumns): ClaimPayoutRecord | null {
	const bankName = bank?.trim() ?? '';
	const accountNumber = number?.trim() ?? '';
	const accountHolder = holder?.trim() ?? '';
	return bankName === '' || accountNumber === '' || accountHolder === '' ? null : { bankName, accountNumber, accountHolder };
}

/** The snapshot taken at approval; null before approval. */
export const claimPayoutSnapshot = (row: Pick<ClaimRow, 'payout_bank_name' | 'payout_account_number' | 'payout_account_holder'>): ClaimPayoutRecord | null =>
	payoutOf({ bank: row.payout_bank_name, number: row.payout_account_number, holder: row.payout_account_holder });

/** The claimant's current profile details; null until all three are saved. */
export const profilePayout = (row: Pick<UserPayoutRow, 'payout_bank_name' | 'payout_account_number' | 'payout_account_holder'>): ClaimPayoutRecord | null =>
	payoutOf({ bank: row.payout_bank_name, number: row.payout_account_number, holder: row.payout_account_holder });

/** "Rekening berubah": the live profile differs from the snapshot (compared ignoring case and spacing in the number). */
export function payoutChanged(snapshot: ClaimPayoutRecord | null, profile: ClaimPayoutRecord | null): boolean {
	if (snapshot === null || profile === null) return false;
	const norm = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();
	return (
		norm(snapshot.bankName) !== norm(profile.bankName) ||
		snapshot.accountNumber.replace(/\s+/g, '') !== profile.accountNumber.replace(/\s+/g, '') ||
		norm(snapshot.accountHolder) !== norm(profile.accountHolder)
	);
}

export interface ClaimFileRecord {
	id: number;
	kind: ClaimFileKind;
	filename: string;
	contentType: string;
	sizeBytes: number;
	/** Replaced by a later upload (a revision's new receipt). */
	superseded: boolean;
	uploadedByUserId: string;
	url: string;
	createdAt: string;
}

export const claimFileRecord = (row: ClaimFileRow): ClaimFileRecord => ({
	id: row.id,
	kind: row.kind,
	filename: row.filename,
	contentType: row.content_type,
	sizeBytes: row.size_bytes,
	superseded: row.superseded === 1,
	uploadedByUserId: row.uploaded_by_user_id,
	url: claimFileUrl(row.id),
	createdAt: isoAt(row.created_at)
});

export interface ClaimMessageRecord {
	id: number;
	claimId: number;
	authorUserId: string;
	authorName: string;
	/** The claimant, or a member of the owning organization. */
	authorRole: 'claimant' | 'member';
	/** Restricted Markdown (src/lib/markdown.ts). */
	bodyMd: string;
	actorType: string;
	createdAt: string;
}

export const claimMessageRecord = (row: ClaimMessageRow & { author_name: string }): ClaimMessageRecord => ({
	id: row.id,
	claimId: row.claim_id,
	authorUserId: row.author_user_id,
	authorName: row.author_name,
	authorRole: row.author_membership_id === null ? 'claimant' : 'member',
	bodyMd: row.body_md,
	actorType: row.actor_type,
	createdAt: isoAt(row.created_at)
});

export interface ClaimEventRecord {
	id: number;
	claimId: number;
	action: string;
	previousStatus: ClaimStatus | null;
	newStatus: ClaimStatus | null;
	details: Record<string, unknown>;
	/** null for the scheduled job. */
	actorUserId: string | null;
	actorName: string | null;
	actorType: string;
	orgId: number | null;
	createdAt: string;
}

function parseDetails(json: string): Record<string, unknown> {
	try {
		const value: unknown = JSON.parse(json);
		return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
	} catch {
		return {};
	}
}

export const claimEventRecord = (row: ClaimEventRow & { actor_name?: string | null }): ClaimEventRecord => ({
	id: row.id,
	claimId: row.claim_id,
	action: row.action,
	previousStatus: row.previous_status,
	newStatus: row.new_status,
	details: parseDetails(row.details),
	actorUserId: row.actor_user_id,
	actorName: row.actor_name ?? null,
	actorType: row.actor_type,
	orgId: row.org_id,
	createdAt: isoAt(row.created_at)
});

/** `@gmail.com`: the part after the last `@`, lowercased; '' when the address has none. */
export function emailDomain(email: string): string {
	const at = email.lastIndexOf('@');
	return at < 0 || at === email.length - 1 ? '' : `@${email.slice(at + 1).trim().toLowerCase()}`;
}
