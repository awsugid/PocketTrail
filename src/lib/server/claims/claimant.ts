// The claimant's form actions (/reimburse/baru, /reimburse/[id], the payout
// section of /account): thin adapters that read FormData, run the cheap checks
// before Turnstile burns its one-use token, verify Turnstile, then call the claim
// services. Failures come back as `fail(status, { code, field })`; pages map
// `code` to a Paraglide message (src/lib/components/claims/errors.ts), so no
// English text from here reaches a claimant.

import { fail, type ActionFailure, type RequestEvent } from '@sveltejs/kit';
import { cleanPayout, parseClaimAmount, type PayoutFieldError, type PayoutInput } from '#lib/claim_form.ts';
import { bindings, verifiedForm, type LoginState } from '../auth';
import { exec, qOne } from '../db';
import { googlePicture } from '../profile';
import type { ClaimsEnv } from './env';
import { ClaimError, isClaimError, type ClaimErrorCode } from './errors';
import type { ClaimUpload } from './files';
import { profilePayout, type ClaimPayoutRecord } from './records';
import type { UserPayoutRow } from './rows';
import { cleanClaimFields, resubmitClaim, submitClaim, withdrawClaim, type CleanClaimFields } from './submit';
import { postClaimMessage } from './thread';
import { scheduleClaimDelivery } from './notify';
import type { DuplicateFlags } from './dupes';
import { TURNSTILE_FIELD, turnstileConfig, verifyTurnstile } from './turnstile';

/** Everything a claimant form can fail with; each has a message key. */
export type ClaimFormErrorCode = ClaimErrorCode | PayoutFieldError | 'turnstile_failed' | 'turnstile_unavailable';

export interface ClaimFormFailure {
	code: ClaimFormErrorCode;
	/** The form field to mark invalid, when one is to blame. */
	field?: string;
	/** What was typed, so a no-JavaScript round trip keeps it. */
	values?: ClaimFormValues;
}

export interface ClaimFormValues {
	amount: string;
	purchaseDate: string;
	description: string;
	eventNote: string;
}

const FIELD_OF: Partial<Record<ClaimFormErrorCode, string>> = {
	invalid_amount: 'amount',
	invalid_date: 'purchase_date',
	invalid_description: 'description',
	invalid_note: 'event_note',
	receipt_required: 'receipt',
	file_empty: 'receipt',
	file_too_large: 'receipt',
	file_type_unsupported: 'receipt',
	invalid_message: 'body',
	payout_bank_invalid: 'payout_bank_name',
	payout_number_invalid: 'payout_account_number',
	payout_holder_invalid: 'payout_account_holder'
};

const STATUS_OF: Partial<Record<ClaimFormErrorCode, number>> = { turnstile_failed: 400, turnstile_unavailable: 503 };

export function claimFailure(code: ClaimFormErrorCode, status = STATUS_OF[code] ?? 400, values?: ClaimFormValues): ActionFailure<ClaimFormFailure> {
	const field = FIELD_OF[code];
	return fail(status, { code, ...(field ? { field } : {}), ...(values ? { values } : {}) });
}

/** Runs `body`, turning a `ClaimError` into the form's failure; anything else propagates. */
async function guarded<T>(values: ClaimFormValues | undefined, body: () => Promise<T>): Promise<T | ActionFailure<ClaimFormFailure>> {
	try {
		return await body();
	} catch (cause) {
		if (isClaimError(cause)) return claimFailure(cause.code, cause.status, values);
		throw cause;
	}
}

/** The account shell's user (no organization chrome: claimants may have none). */
export const shellUserOf = (login: LoginState) => ({
	name: login.user.name,
	email: login.user.email,
	picture: login.user.picture ? googlePicture(login.user.picture) : null,
	isPlatformAdmin: login.user.is_platform_admin !== 0
});

/** The "Buat acara apa?" note of the claimant's latest claim, to prefill the next one. */
export async function lastEventNote(login: LoginState): Promise<string> {
	return (await qOne<{ event_note: string }>(login.db, 'SELECT event_note FROM claims WHERE claimant_user_id = ?1 ORDER BY id DESC LIMIT 1', [login.user.id]))?.event_note ?? '';
}

export const claimsEnvOf = (event: Pick<RequestEvent, 'platform'>, login: LoginState): ClaimsEnv => ({
	db: login.db,
	documents: bindings(event.platform).DOCUMENTS ?? null
});

const text = (form: FormData, name: string): string => {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
};

/** The picked receipt: the camera input and the file input share the name, so take the non-empty one. */
export async function receiptFrom(form: FormData): Promise<ClaimUpload | null> {
	const file = form.getAll('receipt').find((entry): entry is File => typeof entry !== 'string' && entry.size > 0);
	if (!file) return null;
	return { bytes: new Uint8Array(await file.arrayBuffer()), filename: file.name };
}

const valuesFrom = (form: FormData): ClaimFormValues => ({
	amount: text(form, 'amount'),
	purchaseDate: text(form, 'purchase_date'),
	description: text(form, 'description'),
	eventNote: text(form, 'event_note')
});

/** Parses and checks the four claim fields; throws `ClaimError` like the services do. */
function fieldsFrom(values: ClaimFormValues, nowMs: number): CleanClaimFields {
	const amountMinor = parseClaimAmount(values.amount);
	if (amountMinor === null) throw new ClaimError('invalid_amount', 'Enter the amount in rupiah.');
	return cleanClaimFields({ amountMinor, purchaseDate: values.purchaseDate.trim(), description: values.description, eventNote: values.eventNote }, nowMs);
}

// ---- Payout details on the profile ----

export async function profilePayoutOf(login: LoginState): Promise<ClaimPayoutRecord | null> {
	const row = await qOne<UserPayoutRow>(login.db, 'SELECT payout_bank_name, payout_account_number, payout_account_holder, payout_updated_at FROM users WHERE id = ?1', [login.user.id]);
	return row ? profilePayout(row) : null;
}

export async function saveProfilePayout(login: LoginState, payout: PayoutInput, nowMs = Date.now()): Promise<void> {
	await exec(
		login.db,
		'UPDATE users SET payout_bank_name = ?1, payout_account_number = ?2, payout_account_holder = ?3, payout_updated_at = ?4 WHERE id = ?5',
		[payout.bankName, payout.accountNumber, payout.accountHolder, nowMs, login.user.id]
	);
}

/** The payout fields when the form carries them (first claim, or "Ubah" was opened). */
function payoutFrom(form: FormData): PayoutInput | null {
	if (text(form, 'payout_edit') !== '1') return null;
	return { bankName: text(form, 'payout_bank_name'), accountNumber: text(form, 'payout_account_number'), accountHolder: text(form, 'payout_account_holder') };
}

/** The /account payout form: validate and save. */
export async function savePayoutForm(event: RequestEvent, login: LoginState): Promise<ActionFailure<ClaimFormFailure> | { payoutSaved: true }> {
	const form = await verifiedForm(event, login.session);
	const checked = cleanPayout({ bankName: text(form, 'payout_bank_name'), accountNumber: text(form, 'payout_account_number'), accountHolder: text(form, 'payout_account_holder') });
	if (!checked.ok) return claimFailure(checked.error);
	await saveProfilePayout(login, checked.payout);
	return { payoutSaved: true };
}

// ---- Turnstile ----

async function turnstilePassed(event: RequestEvent, form: FormData): Promise<ClaimFormErrorCode | null> {
	const config = turnstileConfig(bindings(event.platform));
	if (!config) {
		console.error('TURNSTILE_SITE_KEY / TURNSTILE_SECRET_KEY are not configured; claim submission is refused.');
		return 'turnstile_unavailable';
	}
	const ok = await verifyTurnstile(config, { token: text(form, TURNSTILE_FIELD), remoteIp: event.request.headers.get('cf-connecting-ip') });
	return ok ? null : 'turnstile_failed';
}

// ---- Actions ----

export interface SubmittedClaim {
	claimId: number;
	amountMinor: number;
	description: string;
	duplicates: DuplicateFlags;
}

/** POST /reimburse/baru: optional payout save, Turnstile, then `submitClaim`. */
export async function submitClaimForm(event: RequestEvent, login: LoginState) {
	const form = await verifiedForm(event, login.session);
	const values = valuesFrom(form);
	return guarded(values, async () => {
		if (!turnstileConfig(bindings(event.platform))) return claimFailure('turnstile_unavailable', 503, values);
		// Cheap checks first, so a typo never costs the claimant a fresh Turnstile check.
		const fields = fieldsFrom(values, Date.now());
		const receipt = await receiptFrom(form);
		if (!receipt) return claimFailure('receipt_required', 400, values);
		const payoutInput = payoutFrom(form);
		let payout: PayoutInput | null = null;
		if (payoutInput) {
			const checked = cleanPayout(payoutInput);
			if (!checked.ok) return claimFailure(checked.error, 400, values);
			payout = checked.payout;
		} else if ((await profilePayoutOf(login)) === null) {
			return claimFailure('payout_details_missing', 400, values);
		}
		const turnstile = await turnstilePassed(event, form);
		if (turnstile) return claimFailure(turnstile, undefined, values);
		if (payout) await saveProfilePayout(login, payout);
		const result = await submitClaim(claimsEnvOf(event, login), { userId: login.user.id }, { ...fields, receipt });
		await scheduleClaimDelivery(event, login.db);
		return { submitted: { claimId: result.claimId, amountMinor: fields.amountMinor, description: fields.description, duplicates: result.duplicates } satisfies SubmittedClaim };
	});
}

const revisionOf = (form: FormData): number => {
	const value = Number(text(form, 'revision'));
	return Number.isSafeInteger(value) && value > 0 ? value : 0;
};

/** POST /reimburse/[id]?/resubmit: the claimant answers "Perlu revisi". */
export async function resubmitClaimForm(event: RequestEvent, login: LoginState, claimId: number) {
	const form = await verifiedForm(event, login.session);
	const values = valuesFrom(form);
	return guarded(values, async () => {
		if (!turnstileConfig(bindings(event.platform))) return claimFailure('turnstile_unavailable', 503, values);
		const fields = fieldsFrom(values, Date.now());
		const receipt = await receiptFrom(form);
		const turnstile = await turnstilePassed(event, form);
		if (turnstile) return claimFailure(turnstile, undefined, values);
		const result = await resubmitClaim(claimsEnvOf(event, login), { userId: login.user.id }, {
			claimId,
			revision: revisionOf(form),
			...fields,
			...(receipt ? { receipt } : {})
		});
		await scheduleClaimDelivery(event, login.db);
		return { resubmitted: { duplicates: result.duplicates } };
	});
}

/** POST /reimburse/[id]?/withdraw ("Batalkan"). */
export async function withdrawClaimForm(event: RequestEvent, login: LoginState, claimId: number) {
	const form = await verifiedForm(event, login.session);
	return guarded(undefined, async () => {
		await withdrawClaim(claimsEnvOf(event, login), { userId: login.user.id }, claimId, revisionOf(form) || undefined);
		return { withdrawn: true };
	});
}

/** POST /reimburse/[id]?/message: the claimant writes in the claim's thread. */
export async function postClaimMessageForm(event: RequestEvent, login: LoginState, claimId: number) {
	const form = await verifiedForm(event, login.session);
	return guarded(undefined, async () => {
		await postClaimMessage(claimsEnvOf(event, login), { userId: login.user.id }, { claimId, body: text(form, 'body') });
		await scheduleClaimDelivery(event, login.db);
		return { messagePosted: true };
	});
}
