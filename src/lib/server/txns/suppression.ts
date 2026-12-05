// Notification suppression of a transaction.
import { error } from '@sveltejs/kit';
import type { Permission } from '../permissions';
import { nowMs } from '../db';
import { randomHex } from '../tokens';
import { txnById } from '../rows';
import { me, permissionLabel } from './context';
import type { TxnCtx } from './context';
import { byteLen, formStr } from './forms';
import { auditEventStatement, auditStatement, commitMutation, destination, requireRevision } from './mutation';

export function suppress(ctx: TxnCtx, txnId: number, form: FormData): Promise<never> {
	return setSuppression(ctx, txnId, form, true);
}

export function unsuppress(ctx: TxnCtx, txnId: number, form: FormData): Promise<never> {
	return setSuppression(ctx, txnId, form, false);
}

async function setSuppression(ctx: TxnCtx, txnId: number, form: FormData, suppress: boolean): Promise<never> {
	const required: Permission = 'SuppressNotifications';
	if (!ctx.can(required)) {
		throw error(403, `Access denied: your role does not include “${permissionLabel(required)}”.`);
	}
	const t = await txnById(ctx.db, ctx.org.id, txnId);
	if (!t) throw error(404, 'Transaction not found.');
	const reason = formStr(form, 'reason').trim();
	requireRevision(form, t);
	if (suppress && (reason === '' || byteLen(reason) > 2000)) {
		throw error(400, 'Supply a suppression reason of up to 2,000 characters.');
	}
	const token = randomHex(24);
	const now = nowMs();
	const update = ctx.db
		.prepare(
			'UPDATE transactions SET suppressed=?1,suppressed_by_membership_id=?2,suppressed_reason=?3,suppressed_at=?4,revision=revision+1,mutation_token=?5 WHERE id=?6 AND org_id=?7 AND revision=?8'
		)
		.bind(suppress ? 1 : 0, suppress ? me(ctx).id : null, reason, suppress ? now : null, token, txnId, ctx.org.id, t.revision);
	const action = suppress ? 'notifications_suppressed' : 'notifications_resumed';
	const statements = [
		update,
		auditStatement(ctx, t, action, t.status, { reason }, token),
		auditEventStatement(ctx, txnId, `transaction.${action}`, token)
	];
	if (suppress) {
		// Suppression also cancels every undelivered outbox row about this
		// transaction, plus this organization's queued digests.
		statements.push(
			ctx.db
				.prepare("UPDATE notification_outbox SET cancelled_at=?1 WHERE org_id=?2 AND cancelled_at IS NULL AND (transaction_id=?3 OR kind='digest') AND EXISTS(SELECT 1 FROM transactions WHERE id=?3 AND mutation_token=?4)")
				.bind(now, ctx.org.id, txnId, token)
		);
	}
	const won = await commitMutation(ctx, txnId, token, statements);
	if (!won) throw error(409, 'The transaction changed. Reload before changing notification settings.');
	return destination(ctx, txnId, suppress ? 'All transaction notifications suppressed' : 'Future transaction notifications resumed');
}
