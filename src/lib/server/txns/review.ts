// Page-action adapters over the expense review service (decide a whole expense).
// There is exactly one decision path: expense_reviews.ts decideExpense. The old
// per-transaction ?/approve and ?/requestChanges actions are retired.
import { error } from '@sveltejs/kit';
import { decideExpense } from '../expense_reviews';
import type { TxnCtx } from './context';
import { formStr } from './forms';
import { destination } from './mutation';

async function review(ctx: TxnCtx, txnId: number, form: FormData, changes: boolean): Promise<never> {
	const supplied = formStr(form, 'request_revision') || formStr(form, 'revision');
	if (!/^\d+$/.test(supplied)) throw error(400, 'Current review request revision required.');
	await decideExpense(ctx, txnId, Number(supplied), formStr(form, 'note'), changes);
	return destination(ctx, txnId, changes ? 'Changes requested' : 'Expense approved');
}

export function approveExpense(ctx: TxnCtx, txnId: number, form: FormData): Promise<never> {
	return review(ctx, txnId, form, false);
}

export function requestExpenseChanges(ctx: TxnCtx, txnId: number, form: FormData): Promise<never> {
	return review(ctx, txnId, form, true);
}
