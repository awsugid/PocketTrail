// Purpose responsibility assignment and its history.
import { error } from '@sveltejs/kit';
import { nowMs } from '../db';
import { randomHex } from '../tokens';
import { activeMem } from '../rows';
import type { TxnCtx } from '../txns';
import type { D1PreparedStatement } from '#lib/d1.ts';
import { commitPurposeMutation, purposeAuditStatement } from './mutation';
import { enqueuePurposeNotices, purposeNoticeRecipients } from './notices';
import { purposeById, purposeResponsibles } from './rows';
import { byteLen, destination, formStr, me, memName, requirePermission } from './shared';

/** POST ?/responsibles. Reassignment carries a mandatory justification that
 * is logged permanently in the discussion and history; newly responsible
 * members and mentions in the justification are notified (dedup, sender
 * excluded). */
export async function setPurposeResponsibles(ctx: TxnCtx, purposeId: number, form: FormData): Promise<never> {
	requirePermission(ctx, 'DocumentTransactions');
	const p = await purposeById(ctx.db, ctx.org.id, purposeId);
	if (!p) throw error(404, 'Purpose not found.');
	const ids = form
		.getAll('responsible_id[]')
		.map((value) => (typeof value === 'string' && /^[0-9]{1,15}$/.test(value) ? Number(value) : null))
		.filter((id): id is number => id !== null);
	for (const id of ids) {
		if (activeMem(ctx.memberRows, id) === null) throw error(400, 'Responsible members must be active members of this organization.');
	}
	const next = [...new Set(ids)].sort((a, b) => a - b);
	const justification = formStr(form, 'justification').trim();
	if (justification === '' || byteLen(justification) > 4000) {
		throw error(400, 'A reassignment justification of up to 4,000 characters is required.');
	}
	const before = (await purposeResponsibles(ctx.db, p.id)).sort((a, b) => a - b);
	if (before.join(',') === next.join(',')) return destination(ctx, purposeId, 'Responsibility unchanged');
	const mine = me(ctx);
	const now = nowMs();
	const token = randomHex(24);
	const names = (list: number[]) => list.map((id) => memName(ctx, id) ?? 'Unknown').join(', ') || 'the transaction responsible member';
	const messageBody = `**Responsibility updated** — now ${names(next)}.\n\n${justification}`;
	const reopen = p.kind === 'expense' && p.status !== 'pending';
	const statements: D1PreparedStatement[] = [
		ctx.db
			.prepare(
				`UPDATE purposes SET ${reopen ? "status='pending',approved_by_membership_id=NULL,approved_at=NULL,approval_note=''," : ''}updated_at=?1,revision=revision+1,mutation_token=?2 WHERE id=?3 AND org_id=?4 AND revision=?5`
			)
			.bind(now, token, p.id, ctx.org.id, p.revision),
		ctx.db.prepare('DELETE FROM purpose_responsibles WHERE purpose_id=?1 AND EXISTS(SELECT 1 FROM purposes WHERE id=?1 AND mutation_token=?2)').bind(p.id, token)
	];
	for (const id of next) {
		statements.push(
			ctx.db
				.prepare('INSERT INTO purpose_responsibles (purpose_id,membership_id,since) SELECT ?1,?2,?3 WHERE EXISTS(SELECT 1 FROM purposes WHERE id=?1 AND mutation_token=?4)')
				.bind(p.id, id, now, token)
		);
	}
	for (const id of new Set([...before, ...next])) {
		statements.push(
			ctx.db
				.prepare('INSERT OR IGNORE INTO purpose_responsible_history (purpose_id,membership_id,since) SELECT ?1,?2,?3 WHERE EXISTS(SELECT 1 FROM purposes WHERE id=?1 AND mutation_token=?4)')
				.bind(p.id, id, now, token)
		);
	}
	statements.push(
		ctx.db
			.prepare(
				'INSERT INTO purpose_messages (org_id,purpose_id,author_membership_id,body_md,created_at) SELECT ?1,?2,?3,?4,?5 WHERE EXISTS (SELECT 1 FROM purposes WHERE id=?2 AND org_id=?1 AND mutation_token=?6)'
			)
			.bind(ctx.org.id, p.id, mine.id, messageBody, now, token),
		purposeAuditStatement(ctx, p, mine.id, 'responsibles_changed', reopen ? 'pending' : p.status, { before, after: next, justification }, token)
	);
	const won = await commitPurposeMutation(ctx, purposeId, token, statements);
	if (!won) throw error(409, 'The purpose changed while reassigning. Reload and try again.');
	const added = next.filter((id) => !before.includes(id));
	const recipients = purposeNoticeRecipients(ctx.memberRows, ctx.roleRows, ctx.user.id, added, justification);
	if (recipients.length > 0) {
		await enqueuePurposeNotices(ctx.db, ctx.org, purposeId, recipients, 'assignment');
		await ctx.deliverMail?.();
	}
	return destination(ctx, purposeId, reopen ? 'Responsibility updated; the purpose requires review again' : 'Responsibility updated');
}
