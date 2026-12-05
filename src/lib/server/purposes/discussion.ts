// Purpose discussion messages.
import { error } from '@sveltejs/kit';
import { exec, nowMs } from '../db';
import type { TxnCtx } from '../txns';
import { enqueuePurposeNotices, purposeNoticeRecipients } from './notices';
import { purposeById, purposeResponsibles } from './rows';
import { byteLen, destination, formStr, me, requirePermission } from './shared';

/** POST ?/message. Discussion messages are permanent and never reopen
 * approval; every message notifies responsibles plus mentions. */
export async function postPurposeMessage(ctx: TxnCtx, purposeId: number, form: FormData): Promise<never> {
	requirePermission(ctx, 'CommentTransactions');
	const p = await purposeById(ctx.db, ctx.org.id, purposeId);
	if (!p) throw error(404, 'Purpose not found.');
	const body = formStr(form, 'body').trim();
	if (body === '' || byteLen(body) > 16000) throw error(400, 'Write a message of up to 16,000 characters.');
	const mine = me(ctx);
	const responsibleIds = await purposeResponsibles(ctx.db, p.id);
	await exec(
		ctx.db,
		'INSERT INTO purpose_messages (org_id,purpose_id,author_membership_id,body_md,created_at) VALUES (?1,?2,?3,?4,?5)',
		[ctx.org.id, purposeId, mine.id, body, nowMs()]
	);
	const recipients = purposeNoticeRecipients(ctx.memberRows, ctx.roleRows, ctx.user.id, responsibleIds, body);
	if (recipients.length > 0) {
		await enqueuePurposeNotices(ctx.db, ctx.org, purposeId, recipients, 'discussion');
		await ctx.deliverMail?.();
	}
	return destination(ctx, purposeId, 'Message posted');
}
