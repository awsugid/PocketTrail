// Legacy purpose-level review action (delegates to the whole-expense review).
import { expenseReviews, decideExpense } from '../expense_reviews';
import { error } from '@sveltejs/kit';
import type { TxnCtx } from '../txns';
import { allocationsOfPurpose, purposeById } from './rows';
import { byteLen, destination, formStr, me, requirePermission } from './shared';

/** Purpose actions only delegate to the single active whole-expense review of
 * the purpose's expense. Older purpose-only decisions stay readable history and
 * can no longer be recorded. */
export async function reviewPurpose(ctx: TxnCtx, purposeId: number, form: FormData, changes: boolean): Promise<never> {
	requirePermission(ctx, 'ApproveTransactions');
	const p = await purposeById(ctx.db, ctx.org.id, purposeId);
	if (!p) throw error(404, 'Purpose not found.');
	if (p.kind !== 'expense') throw error(400, 'Income purposes require no review.');
	const note = formStr(form, 'note').trim();
	if (changes && note === '') throw error(400, 'A review note is required (max 8,000 characters).');
	if (byteLen(note) > 8000) throw error(400, 'Review note must be at most 8,000 characters.');
	if (formStr(form, 'revision') !== String(p.revision)) {
		throw error(409, 'This purpose changed. Reload before recording a decision.');
	}
	const linked = await allocationsOfPurpose(ctx.db,p.id);
	const reviews = await expenseReviews(ctx.db,ctx.org.id,[me(ctx).id]);
	if (linked.some(a=>reviews.get(a.transaction_id)?.requestId)) {
		if (linked.length !== 1) throw error(400,'This purpose funds multiple expenses. Decide each expense from its transaction detail.');
		const review=reviews.get(linked[0]!.transaction_id)!;
		await decideExpense(ctx,linked[0]!.transaction_id,review.revision!,note,changes);
		return destination(ctx,purposeId,changes?'Changes requested':'Expense approved');
	}
	// No active whole-expense request: a purpose-only decision would bypass the
	// expense's eligibility rules and be overwritten by the next recompute.
	throw error(409, 'This purpose has no expense awaiting review. Submit the expense for review from its transaction first.');
}
