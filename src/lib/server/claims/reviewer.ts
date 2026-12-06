// The reviewer's form actions (package G): the claim pool (/reimburse/masuk), the
// organization's view of /reimburse/[id], and the purpose page of a purpose born
// from a claim. Thin adapters like claimant.ts: read FormData, call the claim
// services, and turn a `ClaimError` into `fail(status, { code })`. Pages map `code`
// to a Paraglide message, so no English text from here reaches a person.
// Every rule (claimant excluded, organization choice, revision) is enforced again
// by the services in SQL; nothing here is the only guard.

import { fail, type ActionFailure, type RequestEvent } from '@sveltejs/kit';
import type { ClaimStatus } from '#lib/claims.ts';
import type { D1Database } from '#lib/d1.ts';
import { isoAt } from '#lib/fmt.ts';
import { verifiedForm, type LoginState } from '../auth';
import { qAll, qOne } from '../db';
import { googlePicture } from '../profile';
import { claimsEnvOf } from './claimant';
import { approveClaim, declineClaim, refreshPayoutSnapshot, rejectApprovedClaim, requestClaimChanges } from './decide';
import { isClaimError, type ClaimErrorCode } from './errors';
import type { ClaimUpload } from './files';
import { markClaimPaid } from './pay';
import { scheduleClaimDelivery } from './notify';
import { ignoreClaim, unignoreClaim } from './pool';
import { claimFileUrl } from './records';

export interface ReviewFailure {
	code: ClaimErrorCode | 'org_required' | 'proof_required';
	/** The form field to mark invalid, when one is to blame. */
	field?: 'note' | 'org_id' | 'transfer_proof';
}

const FIELD_OF: Partial<Record<ReviewFailure['code'], ReviewFailure['field']>> = {
	note_required: 'note',
	invalid_note: 'note',
	org_required: 'org_id',
	proof_required: 'transfer_proof',
	file_empty: 'transfer_proof',
	file_too_large: 'transfer_proof',
	file_type_unsupported: 'transfer_proof'
};

const reviewFailure = (code: ReviewFailure['code'], status = 400): ActionFailure<ReviewFailure> => {
	const field = FIELD_OF[code];
	return fail(status, { code, ...(field ? { field } : {}) });
};

async function guarded<T>(body: () => Promise<T>): Promise<T | ActionFailure<ReviewFailure>> {
	try {
		return await body();
	} catch (cause) {
		if (isClaimError(cause)) return reviewFailure(cause.code, cause.status);
		throw cause;
	}
}

const text = (form: FormData, name: string): string => {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
};

const positiveInt = (raw: string): number | null => {
	if (!/^\d{1,12}$/.test(raw)) return null;
	const value = Number(raw);
	return value > 0 ? value : null;
};

async function proofFrom(form: FormData): Promise<ClaimUpload | null> {
	const file = form.get('transfer_proof');
	if (!file || typeof file === 'string' || file.size === 0) return null;
	return { bytes: new Uint8Array(await file.arrayBuffer()), filename: file.name };
}

const actorOf = (login: LoginState) => ({ userId: login.user.id });

export interface ApprovedResult {
	claimId: number;
	purposeId: number;
	orgId: number;
	paid: boolean;
}

/** POST ?/approve ("Setujui"): from the pool into the chosen organization, or a resubmitted claim in its own. Optional "Sudah ditransfer" proof. */
export async function approveClaimForm(event: RequestEvent, login: LoginState, claimId: number) {
	const form = await verifiedForm(event, login.session);
	return guarded(async () => {
		const orgId = positiveInt(text(form, 'org_id'));
		if (orgId === null) return reviewFailure('org_required');
		const paid = text(form, 'paid') === '1';
		const proof = paid ? await proofFrom(form) : null;
		if (paid && !proof) return reviewFailure('proof_required');
		const { purposeId } = await approveClaim(claimsEnvOf(event, login), actorOf(login), {
			claimId,
			revision: positiveInt(text(form, 'revision')) ?? 0,
			orgId,
			note: text(form, 'note'),
			...(proof ? { transferProof: proof } : {})
		});
		await scheduleClaimDelivery(event, login.db);
		return { approved: { claimId, purposeId, orgId, paid: proof !== null } satisfies ApprovedResult };
	});
}

/** POST ?/changes ("Minta revisi"): a message is required; from the pool this moves the claim into the chosen organization. */
export async function requestChangesForm(event: RequestEvent, login: LoginState, claimId: number) {
	const form = await verifiedForm(event, login.session);
	return guarded(async () => {
		const orgId = positiveInt(text(form, 'org_id'));
		if (orgId === null) return reviewFailure('org_required');
		await requestClaimChanges(claimsEnvOf(event, login), actorOf(login), { claimId, revision: positiveInt(text(form, 'revision')) ?? 0, orgId, note: text(form, 'note') });
		await scheduleClaimDelivery(event, login.db);
		return { changesRequested: { claimId, orgId } };
	});
}

/** POST ?/decline ("Tolak"): a reason is required. In the pool it closes the claim for everyone. */
export async function declineClaimForm(event: RequestEvent, login: LoginState, claimId: number) {
	const form = await verifiedForm(event, login.session);
	return guarded(async () => {
		const orgId = positiveInt(text(form, 'org_id'));
		await declineClaim(claimsEnvOf(event, login), actorOf(login), {
			claimId,
			revision: positiveInt(text(form, 'revision')) ?? 0,
			note: text(form, 'note'),
			...(orgId === null ? {} : { orgId })
		});
		await scheduleClaimDelivery(event, login.db);
		return { declined: { claimId } };
	});
}

/** POST ?/reject: the owning organization takes back its approval while nothing is allocated. */
export async function rejectClaimForm(event: RequestEvent, login: LoginState, claimId: number) {
	const form = await verifiedForm(event, login.session);
	return guarded(async () => {
		await rejectApprovedClaim(claimsEnvOf(event, login), actorOf(login), { claimId, revision: positiveInt(text(form, 'revision')) ?? 0, note: text(form, 'note') });
		await scheduleClaimDelivery(event, login.db);
		return { rejected: { claimId } };
	});
}

/** POST ?/pay: transfer proof makes the claim "Sudah dibayar". */
export async function markPaidForm(event: RequestEvent, login: LoginState, claimId: number) {
	const form = await verifiedForm(event, login.session);
	return guarded(async () => {
		const proof = await proofFrom(form);
		if (!proof) return reviewFailure('proof_required');
		await markClaimPaid(claimsEnvOf(event, login), actorOf(login), { claimId, revision: positiveInt(text(form, 'revision')) ?? 0, proof });
		await scheduleClaimDelivery(event, login.db);
		return { paid: { claimId } };
	});
}

/** POST ?/refreshPayout: "rekening berubah", use the claimant's current details. */
export async function refreshPayoutForm(event: RequestEvent, login: LoginState, claimId: number) {
	const form = await verifiedForm(event, login.session);
	return guarded(async () => {
		await refreshPayoutSnapshot(claimsEnvOf(event, login), actorOf(login), { claimId, revision: positiveInt(text(form, 'revision')) ?? 0 });
		return { payoutRefreshed: true };
	});
}

/** POST ?/ignore ("Lewati") and ?/unignore: hides a pooled claim for this reviewer only. */
export async function ignoreClaimForm(event: RequestEvent, login: LoginState, claimId: number, ignore: boolean) {
	await verifiedForm(event, login.session);
	return guarded(async () => {
		if (ignore) await ignoreClaim(login.db, login.user.id, claimId);
		else await unignoreClaim(login.db, login.user.id, claimId);
		return { ignored: ignore ? claimId : null, unignored: ignore ? null : claimId };
	});
}

// ---- The purpose page ----

export interface PurposeClaimSummary {
	id: number;
	status: ClaimStatus;
	amountMinor: number;
	purchaseDate: string;
	description: string;
	eventNote: string;
	claimant: { name: string; email: string; avatarUrl: string | null };
	receipt: { url: string; contentType: string; filename: string } | null;
	transferProofs: { url: string; filename: string; createdAt: string }[];
	approvedAt: string | null;
	paidAt: string | null;
}

/**
 * The claim a purpose was created from, for a member of the purpose's organization who can
 * view it (the purpose page requires ViewTransactions; claims owned by the organization show the
 * claimant's email to those members, ADR 0012 §3). Null when the purpose has no claim or the
 * claim is not this organization's.
 */
export async function purposeClaim(db: D1Database, orgId: number, purposeId: number): Promise<PurposeClaimSummary | null> {
	const row = await qOne<{
		id: number;
		status: ClaimStatus;
		amount_minor: number;
		purchase_date: string;
		description: string;
		event_note: string;
		decided_at: number | null;
		paid_at: number | null;
		name: string;
		email: string;
		picture: string | null;
	}>(
		db,
		`SELECT c.id, c.status, c.amount_minor, c.purchase_date, c.description, c.event_note, c.decided_at, c.paid_at, u.name, u.email, u.picture
		 FROM purposes p JOIN claims c ON c.id = p.claim_id AND c.org_id = p.org_id JOIN users u ON u.id = c.claimant_user_id
		 WHERE p.id = ?1 AND p.org_id = ?2`,
		[purposeId, orgId]
	);
	if (!row) return null;
	const files = await qAll<{ id: number; kind: string; filename: string; content_type: string; created_at: number }>(
		db,
		"SELECT id, kind, filename, content_type, created_at FROM claim_files WHERE claim_id = ?1 AND superseded = 0 ORDER BY id",
		[row.id]
	);
	const receipt = files.filter((file) => file.kind === 'receipt').at(-1) ?? null;
	return {
		id: row.id,
		status: row.status,
		amountMinor: row.amount_minor,
		purchaseDate: row.purchase_date,
		description: row.description,
		eventNote: row.event_note,
		claimant: { name: row.name, email: row.email, avatarUrl: row.picture === null ? null : googlePicture(row.picture) },
		receipt: receipt ? { url: claimFileUrl(receipt.id), contentType: receipt.content_type, filename: receipt.filename } : null,
		transferProofs: files.filter((file) => file.kind === 'transfer_proof').map((file) => ({ url: claimFileUrl(file.id), filename: file.filename, createdAt: isoAt(file.created_at) })),
		approvedAt: row.status === 'approved' || row.status === 'paid' ? (row.decided_at === null ? null : isoAt(row.decided_at)) : null,
		paidAt: row.paid_at === null ? null : isoAt(row.paid_at)
	};
}
