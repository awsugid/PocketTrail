// Page-action adapters over the expense review service (decide a whole expense).
import { error } from '@sveltejs/kit';
import { decideExpense } from '../expense_reviews';
import type { TxnCtx } from './context';
import { formStr } from './forms';
import { destination } from './mutation';

export function approve(ctx: TxnCtx, txnId: number, form: FormData): Promise<never> {
	return review(ctx, txnId, form, false);
}

export function requestChanges(ctx: TxnCtx, txnId: number, form: FormData): Promise<never> {
	return review(ctx, txnId, form, true);
}

export async function review(ctx: TxnCtx, txnId: number, form: FormData, changes: boolean): Promise<never> {
 const supplied = formStr(form, 'request_revision') || formStr(form, 'revision');
 if (!/^\d+$/.test(supplied)) throw error(400,'Current review request revision required.');
 const revision = Number(supplied);
 await decideExpense(ctx, txnId, revision, formStr(form, 'note'), changes);
 return destination(ctx, txnId, changes ? 'Changes requested' : 'Expense approved');
}

export async function approveExpense(ctx: TxnCtx, txnId: number, form: FormData): Promise<never> {
 return review(ctx, txnId, form, false);
}

export async function requestExpenseChanges(ctx: TxnCtx, txnId: number, form: FormData): Promise<never> {
 return review(ctx, txnId, form, true);
}
