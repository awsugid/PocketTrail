// Legacy split parsing and responsible-member validation (pre-purpose records).
import { error } from '@sveltejs/kit';
import { memActive, type MemRow, type SplitRow, type TxnRow } from '../rows';
import { fmtMoney, parseRupiah } from '#lib/fmt.ts';
import { byteLen } from './forms';

export interface ValidSplit {
	label: string;
	amount_minor: number;
	responsible: number | null;
}

export type SplitParseResult = { splits: ValidSplit[]; error: null } | { splits: null; error: string };

/** Parse + validate the split form arrays. Purpose amounts are positive
 * magnitudes (the bank record carries the sign); blank untouched rows are
 * dropped. Port of parse_splits in src/web/txns.rs. */
export function parseSplits(labels: string[], amounts: string[], members: string[], bankAbs: number): SplitParseResult {
	if (labels.length !== amounts.length || labels.length !== members.length) {
		return { splits: null, error: 'purpose rows are malformed' };
	}
	if (labels.length > 100) {
		return { splits: null, error: 'At most 100 purposes can be recorded on one transaction.' };
	}
	const out: ValidSplit[] = [];
	for (let i = 0; i < labels.length; i += 1) {
		const label = (labels[i] ?? '').trim();
		const amount = (amounts[i] ?? '').trim();
		if (label === '' && amount === '') continue; // untouched default row
		if (label === '') return { splits: null, error: `purpose row ${i + 1} has an empty label` };
		if (byteLen(label) > 300) return { splits: null, error: `purpose row ${i + 1} label too long` };
		const parsed = parseRupiah(amount);
		if (parsed === null) return { splits: null, error: `purpose row ${i + 1} has an invalid amount` };
		if (parsed <= 0) {
			return {
				splits: null,
				error: `purpose row ${i + 1} amount must be a positive magnitude (the bank record carries the sign)`
			};
		}
		const member = (members[i] ?? '').trim();
		let responsible: number | null = null;
		if (member !== '') {
			if (!/^-?[0-9]{1,18}$/.test(member)) return { splits: null, error: 'purpose row has an invalid member' };
			responsible = Number(member);
		}
		out.push({ label, amount_minor: parsed, responsible });
	}
	// Overflow-exact total (parent invariant): BigInt keeps the comparison exact
	// even for absurd magnitudes, matching the i128 fold in Rust.
	let total = 0n;
	for (const split of out) total += BigInt(split.amount_minor);
	if (out.length > 0 && total !== BigInt(bankAbs)) {
		return { splits: null, error: `Purpose allocations must add up to ${fmtMoney(bankAbs)}.` };
	}
	return { splits: out, error: null };
}

/** Parent invariant: every assigned responsible member (transaction-level and
 * explicit split-level) must be an active member of this organization. */
export function validateResponsiblesActive(
	t: Pick<TxnRow, 'responsible_membership_id'>,
	splits: ReadonlyArray<Pick<SplitRow, 'responsible_membership_id'>>,
	mems: readonly MemRow[]
): string | null {
	const check = (id: number | null | undefined, what: string): string | null => {
		if (id === null || id === undefined) return null;
		const member = mems.find((m) => m.id === id);
		if (!member) return `${what} references an unknown member`;
		if (!memActive(member)) return `${what} is assigned to removed member ${member.name}`;
		return null;
	};
	const txnLevel = check(t.responsible_membership_id, 'Responsible member');
	if (txnLevel) return txnLevel;
	for (const split of splits) {
		const splitLevel = check(split.responsible_membership_id, 'Purpose responsible member');
		if (splitLevel) return splitLevel;
	}
	return null;
}
