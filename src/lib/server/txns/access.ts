// Who may document a transaction (DocumentTransactions, or the income recipient for income).
import { qOne } from '../db';
import { memActive, type TxnRow } from '../rows';
import { incomeRecipients, isIncome } from '#lib/domain.ts';
import { me } from './context';
import type { TxnCtx } from './context';

export async function incomeRecipientsOf(ctx: TxnCtx, t: TxnRow): Promise<number[]> {
	const pocket = await qOne<{ owner_membership_id: number | null }>(
		ctx.db,
		'SELECT owner_membership_id FROM pockets WHERE id=?1 AND org_id=?2',
		[t.pocket_id, ctx.org.id]
	);
	return incomeRecipients(
		ctx.org.income_explanation_role_id,
		pocket?.owner_membership_id ?? null,
		ctx.memberRows.map((m) => ({ id: m.id, roleId: m.role_id, active: memActive(m) }))
	);
}

/** DocumentTransactions, or an income recipient for income movements. */
export async function mayDocument(ctx: TxnCtx, t: TxnRow): Promise<boolean> {
	if (ctx.can('DocumentTransactions')) return true;
	return isIncome(t.amount_minor) && (await incomeRecipientsOf(ctx, t)).includes(me(ctx).id);
}
