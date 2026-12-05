// Manual bank-style transaction entry.
import { error, redirect } from '@sveltejs/kit';
import type { Permission } from '../permissions';
import { nowMs } from '../db';
import { activeMem, pocketsOf } from '../rows';
import { parseRupiah, validDate, validTime } from '#lib/fmt.ts';
import { permissionLabel } from './context';
import type { TxnCtx } from './context';
import { formInt, formStr } from './forms';

/** POST /org/:slug/transactions/new. Manual bank-style entry: bank_id stays
 * NULL, the amount arrives as an IDR magnitude plus an explicit direction. */
export async function createTransaction(ctx: TxnCtx, form: FormData): Promise<never> {
	const required: Permission = 'DocumentTransactions';
	if (!ctx.can(required)) {
		throw error(403, `Access denied: your role does not include “${permissionLabel(required)}”.`);
	}
	const pockets = await pocketsOf(ctx.db, ctx.org.id);
	const pocketId = formInt(form, 'pocket_id') ?? 0;
	if (!pockets.some((p) => p.id === pocketId)) {
		throw error(400, 'Unknown pocket for this organization.');
	}
	const date = formStr(form, 'date');
	if (!validDate(date)) throw error(400, 'Date must be YYYY-MM-DD.');
	const timeRaw = formStr(form, 'time');
	let time: string | null = null;
	if (timeRaw === '') {
		time = null;
	} else if (validTime(timeRaw)) {
		time = timeRaw;
	} else {
		throw error(400, 'Time must be HH:MM.');
	}
	const counterparty = formStr(form, 'counterparty').trim();
	if (counterparty === '') throw error(400, 'Counterparty is required.');
	// Forms speak IDR with an explicit direction; signed minor units stay internal.
	const magnitude = parseRupiah(formStr(form, 'amount'));
	const direction = formStr(form, 'direction');
	let amount: number | null = null;
	if (magnitude !== null && magnitude > 0 && direction === 'out') amount = -magnitude;
	else if (magnitude !== null && magnitude > 0 && direction === 'in') amount = magnitude;
	if (amount === null) {
		throw error(400, 'Amount must be a positive IDR value such as 150000, with a direction of money in or money out.');
	}
	const balanceRaw = formStr(form, 'balance').trim();
	let balance: number | null = null;
	if (balanceRaw !== '') {
		balance = parseRupiah(balanceRaw);
		if (balance === null) throw error(400, 'Balance after must be an IDR value such as 8500000.');
	}
	const responsible = formInt(form, 'responsible_member_id');
	if (responsible !== null && activeMem(ctx.memberRows, responsible) === null) {
		throw error(400, 'Responsible member must be an active member of this organization.');
	}
	const bankId = formStr(form, 'bank_id').trim();
	if (bankId.length > 200) throw error(400, 'Bank ID must be 200 characters or fewer.');
	const now = nowMs();
	// One atomic batch: the row (with its bank ID), its id and the responsible
	// history. A concurrent duplicate bank ID fails the UNIQUE index here and
	// rolls everything back, so there is never a row without its bank ID.
	const statements = [
		ctx.db
			.prepare(
				"INSERT INTO transactions (org_id, pocket_id, bank_id, txn_date, txn_time, counterparty, transaction_type, bank_notes, amount_minor, balance_minor, explanation, responsible_membership_id, status, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'pending', ?13, ?13)"
			)
			.bind(ctx.org.id, pocketId, bankId === '' ? null : bankId, date, time, counterparty, formStr(form, 'transaction_type'), formStr(form, 'notes'), amount, balance, formStr(form, 'explanation'), responsible, now),
		ctx.db.prepare('SELECT last_insert_rowid() AS id')
	];
	if (responsible !== null) {
		statements.push(
			ctx.db
				.prepare('INSERT OR IGNORE INTO responsible_history (transaction_id, membership_id, since) VALUES (last_insert_rowid(), ?1, ?2)')
				.bind(responsible, now)
		);
	}
	let results;
	try {
		results = await ctx.db.batch<{ id: number }>(statements);
	} catch (cause) {
		if (bankId !== '' && /UNIQUE constraint failed/i.test(String((cause as Error)?.message ?? cause))) {
			throw new DuplicateBankIdError();
		}
		throw cause;
	}
	const createdId = results[1]?.results[0]?.id ?? 0;
	const query = direction === 'out' ? `?tab=allocations&msg=${encodeURIComponent('Manual entry')}` : `?msg=${encodeURIComponent('Created')}`;
	redirect(303, `/org/${ctx.org.slug}/transactions/${createdId}${query}`);
}

/** A manual entry reused a bank ID already recorded in its pocket. */
export class DuplicateBankIdError extends Error {
	constructor() {
		super('A transaction with that bank ID already exists in this pocket.');
	}
}
