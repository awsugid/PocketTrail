// Transaction comments (never bump the revision).
import { error } from '@sveltejs/kit';
import { committed } from '../audit';
import type { Permission } from '../permissions';
import { nowMs } from '../db';
import { txnById } from '../rows';
import { enqueueMentions } from '../txns_notify';
import { me, permissionLabel } from './context';
import type { TxnCtx } from './context';
import { byteLen, formStr } from './forms';
import { destination } from './mutation';

/** POST ?/comment. Comments and their audit row commit atomically; comments
 * never bump the transaction revision, so there is no operation token. */
export async function addComment(ctx: TxnCtx, txnId: number, form: FormData): Promise<never> {
	const required: Permission = 'CommentTransactions';
	if (!ctx.can(required)) {
		throw error(403, `Access denied: your role does not include “${permissionLabel(required)}”.`);
	}
	const t = await txnById(ctx.db, ctx.org.id, txnId);
	if (!t) throw error(404, 'Transaction not found.');
	const body = formStr(form, 'body').trim();
	if (body === '' || byteLen(body) > 16000) {
		throw error(400, 'Write a comment of up to 16,000 characters.');
	}
	await ctx.db.batch([
		ctx.db
			.prepare('INSERT INTO comments(org_id,transaction_id,author_membership_id,body,created_at) VALUES(?1,?2,?3,?4,?5)')
			.bind(ctx.org.id, txnId, me(ctx).id, body, nowMs()),
		committed(ctx.db, ctx.org.id, ctx.user.id, 'transaction.commented', `transaction:${txnId}`)
	]);
	// Comments do not modify the transaction revision or approval.
	await enqueueMentions(ctx.db, ctx.org, ctx.memberRows, ctx.roleRows, ctx.user.id, t, body);
	await ctx.deliverMail?.();
	return destination(ctx, txnId, 'Comment added');
}
