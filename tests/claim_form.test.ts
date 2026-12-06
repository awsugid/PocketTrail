import { describe, expect, it } from 'vitest';
import { claimAmountInput, cleanPayout, jakartaToday, parseClaimAmount } from '#lib/claim_form.ts';

describe('parseClaimAmount', () => {
	it('reads rupiah the ways people type it, to exact minor units', () => {
		expect(parseClaimAmount('50000')).toBe(5_000_000);
		expect(parseClaimAmount('50.000')).toBe(5_000_000);
		expect(parseClaimAmount('1.250.000')).toBe(125_000_000);
		expect(parseClaimAmount('1,250,000')).toBe(125_000_000);
		expect(parseClaimAmount('Rp 75.000')).toBe(7_500_000);
		expect(parseClaimAmount('rp.12500')).toBe(1_250_000);
		expect(parseClaimAmount('12500,5')).toBe(1_250_050);
		expect(parseClaimAmount('12500.50')).toBe(1_250_050);
		expect(parseClaimAmount('1.250.000,75')).toBe(125_000_075);
		expect(parseClaimAmount(' 7 500 ')).toBe(750_000);
	});

	it('refuses zero, negatives, junk and ambiguous grouping', () => {
		for (const bad of ['', '0', '-5000', 'abc', '5.0000', '1.25.000', '12,34,567', '50000,123', '1e5', '50.000.00']) {
			expect(parseClaimAmount(bad), bad).toBeNull();
		}
	});

	it('round-trips through the field format', () => {
		expect(claimAmountInput(125_000_000)).toBe('1.250.000');
		expect(claimAmountInput(1_250_050)).toBe('12.500,50');
		expect(parseClaimAmount(claimAmountInput(987_654_321))).toBe(987_654_321);
	});
});

describe('jakartaToday', () => {
	it('is the Asia/Jakarta calendar date', () => {
		expect(jakartaToday(Date.parse('2026-01-31T16:59:00Z'))).toBe('2026-01-31');
		expect(jakartaToday(Date.parse('2026-01-31T17:00:00Z'))).toBe('2026-02-01');
	});
});

describe('cleanPayout', () => {
	it('trims, keeps digits only in the account number', () => {
		expect(cleanPayout({ bankName: '  BCA ', accountNumber: '123-456 7890', accountHolder: ' Budi  Santoso ' })).toEqual({
			ok: true,
			payout: { bankName: 'BCA', accountNumber: '1234567890', accountHolder: 'Budi Santoso' }
		});
	});

	it('names the field that is wrong', () => {
		const good = { bankName: 'BCA', accountNumber: '1234567890', accountHolder: 'Budi' };
		expect(cleanPayout({ ...good, bankName: ' ' })).toMatchObject({ ok: false, error: 'payout_bank_invalid' });
		expect(cleanPayout({ ...good, accountNumber: '12ab34' })).toMatchObject({ ok: false, error: 'payout_number_invalid' });
		expect(cleanPayout({ ...good, accountNumber: '1234' })).toMatchObject({ ok: false, error: 'payout_number_invalid' });
		expect(cleanPayout({ ...good, accountHolder: 'x' })).toMatchObject({ ok: false, error: 'payout_holder_invalid', field: 'accountHolder' });
	});
});
