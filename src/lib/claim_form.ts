// Pure helpers for the claimant's forms (/reimburse/baru, the revise form on
// /reimburse/[id], the payout section of /account). No I/O: shared by the
// server actions and the browser (live hints), and unit tested.

import { MAX_SAFE_MINOR } from './fmt';

/**
 * A rupiah amount as people type it, to exact minor units (100 minor = Rp 1).
 * Accepts `50000`, `50.000` / `1.250.000` (Indonesian thousands dots),
 * `50,000` / `1,250,000` (English thousands commas), `Rp 50.000`, and decimals
 * written `50000,50` or `50000.50`. Ambiguous or malformed input, zero,
 * negative numbers and more than two decimals are null: the form asks again
 * rather than guessing.
 */
export function parseClaimAmount(input: string): number | null {
	let text = input.trim().replace(/^rp\.?\s*/i, '').replace(/\s+/g, '');
	if (text === '' || text.length > 24) return null;
	let whole: string;
	let fraction = '';
	if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(text)) {
		// 1.250.000 or 1.250.000,50
		[whole, fraction = ''] = text.replace(/\./g, '').split(',') as [string, string?];
	} else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(text)) {
		// 1,250,000 or 1,250,000.50
		[whole, fraction = ''] = text.replace(/,/g, '').split('.') as [string, string?];
	} else if (/^\d+([.,]\d{1,2})?$/.test(text)) {
		// 50000, 50000,5 or 50000.50
		text = text.replace(',', '.');
		[whole, fraction = ''] = text.split('.') as [string, string?];
	} else {
		return null;
	}
	const wholeValue = Number(whole);
	if (!Number.isSafeInteger(wholeValue)) return null;
	const value = wholeValue * 100 + (fraction === '' ? 0 : Number(fraction.padEnd(2, '0')));
	if (!Number.isSafeInteger(value) || value <= 0 || value > MAX_SAFE_MINOR) return null;
	return value;
}

/** Minor units back to what the amount field shows: `50.000`, or `50.000,50`. */
export function claimAmountInput(minor: number): string {
	const whole = Math.trunc(minor / 100);
	const frac = minor % 100;
	const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
	return frac === 0 ? grouped : `${grouped},${String(frac).padStart(2, '0')}`;
}

/** Today's calendar date in Asia/Jakarta (UTC+7, no DST): the purchase date default. */
export function jakartaToday(nowMs: number): string {
	return new Date(nowMs + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

// ---- Payout details ("Rekening buat transfer") ----

export const PAYOUT_BANK_MAX_LENGTH = 60;
export const PAYOUT_HOLDER_MAX_LENGTH = 100;
export const PAYOUT_NUMBER_MIN_DIGITS = 5;
export const PAYOUT_NUMBER_MAX_DIGITS = 30;

export interface PayoutInput {
	bankName: string;
	accountNumber: string;
	accountHolder: string;
}

/** Which payout field is wrong; each maps to its own message key. */
export type PayoutFieldError = 'payout_bank_invalid' | 'payout_number_invalid' | 'payout_holder_invalid';

const chars = (text: string): number => Array.from(text).length;

/**
 * Trims the three fields and checks them. The account number keeps digits only
 * (people paste `123-456 789`); bank and holder are free text (e-wallets count).
 */
export function cleanPayout(input: PayoutInput): { ok: true; payout: PayoutInput } | { ok: false; error: PayoutFieldError; field: keyof PayoutInput } {
	const bankName = input.bankName.replace(/\s+/g, ' ').trim();
	const accountHolder = input.accountHolder.replace(/\s+/g, ' ').trim();
	const accountNumber = input.accountNumber.replace(/[\s.-]/g, '');
	if (chars(bankName) < 2 || chars(bankName) > PAYOUT_BANK_MAX_LENGTH) return { ok: false, error: 'payout_bank_invalid', field: 'bankName' };
	if (!/^\d+$/.test(accountNumber) || accountNumber.length < PAYOUT_NUMBER_MIN_DIGITS || accountNumber.length > PAYOUT_NUMBER_MAX_DIGITS) {
		return { ok: false, error: 'payout_number_invalid', field: 'accountNumber' };
	}
	if (chars(accountHolder) < 2 || chars(accountHolder) > PAYOUT_HOLDER_MAX_LENGTH) return { ok: false, error: 'payout_holder_invalid', field: 'accountHolder' };
	return { ok: true, payout: { bankName, accountNumber, accountHolder } };
}
