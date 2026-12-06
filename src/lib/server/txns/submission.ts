// Submitting documentation for whole-expense review (opens the review request).
import { error } from '@sveltejs/kit';
import { approveThroughClaimsStatements, claimCoverage, expenseReview, openExpenseReviewStatements } from '../expense_reviews';
import type { Permission } from '../permissions';
import { nowMs, qAll } from '../db';
import { randomHex } from '../tokens';
import { activeMem, buildDomTxn, memActive } from '../rows';
import { purposeResponsibles } from '../purposes';
import { allocationExact, effectiveResponsibles, purposeReady } from '#lib/purposes.ts';
import { ALL_PERMISSIONS, isIncome, submitTransaction, userMessage } from '#lib/domain.ts';
import { fmtMoney } from '#lib/fmt.ts';
import type { D1PreparedStatement } from '#lib/d1.ts';
import { me, permissionLabel } from './context';
import type { TxnCtx } from './context';
import { evidenceItem } from './evidence';
import type { EvidenceItem } from './evidence';
import { auditEventStatement, auditStatement, commitMutation, destination, requireRevision } from './mutation';
import { loadFull } from './queries';
import { validateResponsiblesActive } from './splits';

function decisionOrg(ctx: TxnCtx) {
	// Mirrors decisionOrgFor in rows.ts, over this request's freshly read rows.
	const mine = ctx.memberRows.find((m) => m.user_id === ctx.user.id) ?? null;
	const active = mine !== null && memActive(mine);
	const granted = new Set<Permission>();
	if (mine && active) {
		for (const p of ALL_PERMISSIONS) if (ctx.can(p)) granted.add(p);
	}
	return {
		memberExists: () => mine !== null,
		memberIsActive: () => active,
		permissionsOf: () => granted
	};
}

/** POST ?/submit. Domain-decided; the runtime update is one revision CAS. */
export async function submitDocumentation(ctx: TxnCtx, txnId: number, form: FormData): Promise<never> {
	if (!ctx.can('DocumentTransactions')) {
		throw error(403, `Access denied: your role does not include “${permissionLabel('DocumentTransactions')}”.`);
	}
	const loaded = await loadFull(ctx.db, ctx.org.id, txnId);
	if (!loaded) throw error(404, 'Transaction not found.');
	const { t, splits, allocations, comments, evidence } = loaded;
	if (isIncome(t.amount_minor)) throw error(400, 'Income notes require no submission or approval.');
	requireRevision(form, t);
	const existingReview = await expenseReview(ctx.db,ctx.org.id,txnId,[me(ctx).id]);
	if (existingReview.requestId && existingReview.state !== 'changes_requested') {
		return destination(ctx,txnId,existingReview.decision?'Expense already reviewed':'Documentation is ready for review');
	}
	const bankAbs = Math.abs(t.amount_minor);

	if (allocations.length > 0) {
		// Purposes own documentation: the allocation must be exact and every
		// expense purpose must carry evidence or Notes and an active responsible
		// member before its review can start. Rule 5 (expense_reviews.ts): a payout
		// covered by approved reimbursement claims is approved through them, and
		// only then may the bank amount exceed the allocations by the transfer fee.
		const coverage = await claimCoverage(ctx.db, ctx.org.id, txnId);
		if (!coverage.covered && !allocationExact(bankAbs, allocations.map((a) => a.amount_minor))) {
			throw error(400, `Purpose allocations must add up to ${fmtMoney(bankAbs)} before review.`);
		}
		const evidenceCounts = new Map<number, number>();
	const purposeEvidence = new Map<number, EvidenceItem[]>();
		const docs = await qAll<import('../rows').DocRow & { uploader_name: string | null }>(
			ctx.db,
			`SELECT d.*, u.name AS uploader_name FROM documents d LEFT JOIN memberships m ON m.id=d.uploaded_by_membership_id LEFT JOIN users u ON u.id=m.user_id WHERE d.org_id=? AND d.purpose_id IN (${allocations.map(() => '?').join(',')}) AND d.kind='evidence' AND d.superseded=0 ORDER BY d.id`,
			[ctx.org.id, ...allocations.map((a) => a.purpose_id)]
		);
		for (const doc of docs) {
			const id = doc.purpose_id!;
			purposeEvidence.set(id, [...(purposeEvidence.get(id) ?? []), evidenceItem(doc, ctx.org.slug, doc.uploader_name)]);
			evidenceCounts.set(id, (evidenceCounts.get(id) ?? 0) + 1);
		}
		for (const allocation of allocations) {
			if (allocation.purpose_kind === 'income') continue;
			if (!purposeReady(allocation.purpose_kind, allocation.purpose_notes, evidenceCounts.get(allocation.purpose_id) ?? 0)) {
				throw error(400, `The purpose “${allocation.purpose_name}” needs evidence or Notes before review.`);
			}
			const pResponsible = await purposeResponsibles(ctx.db, allocation.purpose_id);
			const effective = effectiveResponsibles(allocation.responsible_membership_id, pResponsible, t.responsible_membership_id);
			if (effective.length === 0 || effective.every((id) => activeMem(ctx.memberRows, id) === null)) {
				throw error(400, `The purpose “${allocation.purpose_name}” needs an active responsible member before review.`);
			}
		}
		const now = nowMs();
		const token = randomHex(24);
		const statements: D1PreparedStatement[] = [
			ctx.db
				.prepare(`UPDATE transactions SET revision=revision+1,updated_at=?1,mutation_token=?2 WHERE id=?3 AND org_id=?4 AND revision=?5
                    AND NOT EXISTS(SELECT 1 FROM json_each(?6) snapshot LEFT JOIN purposes p ON p.id=json_extract(snapshot.value,'$[0]') AND p.org_id=?4 WHERE p.id IS NULL OR p.revision!=json_extract(snapshot.value,'$[1]'))`)
				.bind(now, token, txnId, ctx.org.id, t.revision, JSON.stringify(allocations.map(a=>[a.purpose_id,a.purpose_revision]))),
			auditStatement(ctx, t, 'documentation_submitted', t.status, {}, token),
			auditEventStatement(ctx, txnId, 'transaction.submitted', token)
		];
		if (!coverage.covered) statements.push(...openExpenseReviewStatements(ctx, txnId, token));
		for (const allocation of allocations) {
			if (allocation.purpose_kind !== 'expense') continue;
			statements.push(
				ctx.db
					.prepare(
							"UPDATE purposes SET status='submitted',updated_at=?1,revision=revision+1 WHERE id=?2 AND EXISTS(SELECT 1 FROM transactions WHERE id=?3 AND mutation_token=?4)"
						)
					.bind(now, allocation.purpose_id, txnId, token),
				ctx.db
					.prepare(
							"INSERT INTO purpose_audit (org_id,purpose_id,actor_membership_id,action,previous_status,new_status,details,created_at) SELECT ?1,?2,?3,'submitted',?4,'submitted','{}',?5 WHERE EXISTS(SELECT 1 FROM transactions WHERE id=?6 AND mutation_token=?7)"
						)
					.bind(ctx.org.id, allocation.purpose_id, me(ctx).id, allocation.purpose_status, now, txnId, token)
			);
		}
		// The claims round goes after the purposes' 'submitted' writes so its status recompute wins.
		if (coverage.covered) statements.push(...approveThroughClaimsStatements(ctx, txnId, token, coverage));
		const won = await commitMutation(ctx, txnId, token, statements).catch((e: unknown) => {
			// A fee-bearing claims approval aborts (mcp_write_guard) when coverage changed mid-flight.
			if (coverage.covered && /CHECK constraint/i.test(String((e as Error)?.message ?? e))) return false;
			throw e;
		});
		if (!won) throw error(409, 'The transaction changed during submission. Reload and try again.');
		return destination(ctx, txnId, coverage.covered ? 'Expense approved through reimbursement claims' : 'Documentation submitted for expense review');
	}

	// Legacy unallocated expense path (pre-purpose records).
	const invalidResponsibles = validateResponsiblesActive(t, splits, ctx.memberRows);
	if (invalidResponsibles !== null) throw error(400, invalidResponsibles);
	const dom = buildDomTxn(t, splits, evidence, ctx.memberRows);
	const denial = submitTransaction(decisionOrg(ctx), { ...dom, status: 'draft' }, ctx.user.id);
	if (denial !== null) throw error(400, `This transaction cannot be submitted: ${userMessage(denial)}.`);
	const token = randomHex(24);
	const update = ctx.db
		.prepare("UPDATE transactions SET status='pending',revision=revision+1,updated_at=?1,mutation_token=?2 WHERE id=?3 AND org_id=?4 AND revision=?5")
		.bind(nowMs(), token, txnId, ctx.org.id, t.revision);
	const won = await commitMutation(ctx, txnId, token, [
		update,
		auditStatement(ctx, t, 'documentation_submitted', 'pending', {}, token),
		auditEventStatement(ctx, txnId, 'transaction.submitted', token),
		...openExpenseReviewStatements(ctx, txnId, token)
	]);
	if (!won) throw error(409, 'The transaction changed during submission. Reload and try again.');
	return destination(ctx, txnId, 'Documentation submitted');
}
