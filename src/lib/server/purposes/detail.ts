// Purpose detail view model (links to the expense reviews it funds; decisions live on expenses).
import { expenseReviews, type ExpenseReview } from '../expense_reviews';
import { error } from '@sveltejs/kit';
import { qAll, qOne } from '../db';
import { activeMem, memActive } from '../rows';
import type { TxnCtx } from '../txns';
import { effectiveResponsibles, purposeReady, purposeStatusLabel, PURPOSE_KIND_LABELS, type PurposeKind } from '#lib/purposes.ts';
import { fmtMoney, fmtTs, fmtMoment } from '#lib/fmt.ts';
import { allocationsOfPurpose, messagesOf, purposeAuditOf, purposeById, purposeEvidenceOf, purposeResponsibleHistory, purposeResponsibles } from './rows';
import { me, memName } from './shared';

export interface PurposeDetail {
	expenseReviews: { transactionId: number; review: ExpenseReview }[];
	id: number;
	revision: number;
	name: string;
	kind: PurposeKind;
	kindLabel: string;
	notes: string;
	status: string;
	statusLabel: string;
	statusTone: 'needs' | 'review' | 'approved' | 'changes';
	ready: boolean;
	totalMinor: number;
	total: string;
	approvalNote: string;
	approvedByName: string | null;
	approvedAt: string | null;
	suppressed: boolean;
	suppressedByName: string | null;
	suppressedReason: string;
	suppressedAt: string | null;
	createdAt: string;
	updatedAt: string;
	creatorName: string;
	sourceSplit: { id: number; label: string; url: string } | null;
	responsibles: Array<{ id: number; name: string; active: boolean }>;
	responsibleInactive: boolean;
	allocations: Array<{
		txnId: number;
		date: string;
		time: string;
		counterparty: string;
		pocketName: string;
		bankId: string;
		isIncome: boolean;
		amountMinor: number;
		amount: string;
		overrideName: string | null;
		effectiveNames: string[];
		url: string;
	}>;
	evidence: Array<{ id: string; filename: string; contentType: string; sizeBytes: number; note: string; uploadedBy: string; createdAt: string; url: string }>;
	messages: Array<{ id: number; authorName: string; authorHandle: string; authorPicture: string | null; bodyMd: string; createdAt: string; mine: boolean }>;
	audit: Array<{ actionLabel: string; authorName: string; createdAt: string; detail: string }>;
	members: Array<{ id: number; name: string; handle: string }>;
	can: {
		editNotes: boolean;
		upload: boolean;
		comment: boolean;
		assign: boolean;
		approve: boolean;
		requestChanges: boolean;
	};
	approval: { eligible: boolean; ineligibleReason: string | null };
}

const ACTION_LABELS: Record<string, string> = {
	created: 'Purpose created',
	notes_updated: 'Notes updated',
	evidence_attached: 'Document attached',
	responsibles_changed: 'Responsibility changed',
	submitted: 'Submitted for review',
	approved: 'Approved',
	expense_approved: 'Expense approved',
	expense_changes_requested: 'Expense changes requested',
	changes_requested: 'Changes requested',
	reopened: 'Reopened for review'
};

export async function purposeDetail(ctx: TxnCtx, purposeId: number): Promise<PurposeDetail> {
	if (!ctx.can('ViewTransactions')) throw error(403, 'Purpose access denied.');
	const p = await purposeById(ctx.db, ctx.org.id, purposeId);
	if (!p) throw error(404, 'Purpose not found.');
	const mine = me(ctx);
	const [allocRows, responsibleIds, historyIds, evidence, messages, auditRows] = await Promise.all([
		allocationsOfPurpose(ctx.db, p.id),
		purposeResponsibles(ctx.db, p.id),
		purposeResponsibleHistory(ctx.db, p.id),
		purposeEvidenceOf(ctx.db, p.id),
		messagesOf(ctx.db, p.id),
		purposeAuditOf(ctx.db, p.id)
	]);
	const ready = purposeReady(p.kind, p.notes, evidence.length);
	const isResponsible = responsibleIds.includes(mine.id);
	const canDocument = ctx.can('DocumentTransactions') || isResponsible;
	const linkedReviews = await expenseReviews(ctx.db,ctx.org.id,[mine.id]);
	const transactionReviews = allocRows.flatMap(a=> { const review=linkedReviews.get(a.transaction_id); return review && review.state!=='not_required' ? [{transactionId:a.transaction_id,review}] : []; });
	const statusSubmitted = p.status === 'submitted';
	// Effective responsibility decides approval eligibility: purpose members,
	// history, allocation overrides, and the allocating transactions' current
	// or historical responsible members.
	const excludedApprovers = new Set<number>([...responsibleIds, ...historyIds]);
	for (const allocation of allocRows) {
		if (allocation.responsible_membership_id !== null) excludedApprovers.add(allocation.responsible_membership_id);
		const txn = await qOne<{ responsible_membership_id: number | null }>(
			ctx.db,
			'SELECT responsible_membership_id FROM transactions WHERE id = ?1 AND org_id = ?2',
			[allocation.transaction_id, ctx.org.id]
		);
		if (txn?.responsible_membership_id != null) excludedApprovers.add(txn.responsible_membership_id);
		const txnHistory = await qAll<{ membership_id: number }>(
			ctx.db,
			'SELECT membership_id FROM responsible_history WHERE transaction_id = ?1',
			[allocation.transaction_id]
		);
		for (const row of txnHistory) excludedApprovers.add(row.membership_id);
	}
	const approvalEligible = transactionReviews.length === 0 && p.kind === 'expense' && statusSubmitted && ctx.can('ApproveTransactions') && !excludedApprovers.has(mine.id);
	let ineligibleReason: string | null = null;
	if (p.kind === 'expense' && statusSubmitted && ctx.can('ApproveTransactions') && excludedApprovers.has(mine.id)) {
		ineligibleReason = 'A member responsible for this purpose, now or before, cannot approve it.';
	}
	const txnResponsibleOf = new Map<number, number | null>();
	if (allocRows.length > 0) {
		const txnRows = await qAll<{ id: number; responsible_membership_id: number | null }>(
			ctx.db,
			`SELECT id, responsible_membership_id FROM transactions WHERE org_id = ?1 AND id IN (${allocRows.map(() => '?').join(',')})`,
			[ctx.org.id, ...allocRows.map((a) => a.transaction_id)]
		);
		for (const t of txnRows) txnResponsibleOf.set(t.id, t.responsible_membership_id);
	}
	const sourceSplit = p.source_split_id === null ? null : await qOne<{ label: string; transaction_id: number }>(ctx.db, 'SELECT label, transaction_id FROM transaction_splits WHERE id = ?1', [p.source_split_id]);
	const nameOf = (id: number | null | undefined) => memName(ctx, id) ?? 'Unassigned';
	return {
		expenseReviews: transactionReviews,
		id: p.id,
		revision: p.revision,
		name: p.name,
		kind: p.kind,
		kindLabel: PURPOSE_KIND_LABELS[p.kind],
		notes: p.notes,
		status: p.status,
		statusLabel: purposeStatusLabel(p.status, ready),
		statusTone: p.status === 'approved' ? 'approved' : p.status === 'changes_requested' ? 'changes' : p.status === 'submitted' ? 'review' : 'needs',
		ready,
		totalMinor: allocRows.reduce((sum, a) => sum + a.amount_minor, 0),
		total: fmtMoney(allocRows.reduce((sum, a) => sum + a.amount_minor, 0)),
		approvalNote: p.approval_note,
		approvedByName: memName(ctx, p.approved_by_membership_id),
		approvedAt: p.approved_at === null ? null : fmtTs(p.approved_at),
		suppressed: p.suppressed !== 0,
		suppressedByName: memName(ctx, p.suppressed_by_membership_id),
		suppressedReason: p.suppressed_reason,
		suppressedAt: p.suppressed_at === null ? null : fmtMoment(p.suppressed_at),
		createdAt: fmtMoment(p.created_at),
		updatedAt: fmtMoment(p.updated_at),
		creatorName: memName(ctx, p.created_by_membership_id) ?? 'Unknown',
		sourceSplit: sourceSplit && p.source_split_id !== null ? { id: p.source_split_id, label: sourceSplit.label, url: `/org/${ctx.org.slug}/transactions/${sourceSplit.transaction_id}` } : null,
		responsibles: responsibleIds.map((id) => {
			const m = ctx.memberRows.find((row) => row.id === id);
			return { id, name: m?.name ?? 'Unknown', active: m !== undefined && memActive(m) };
		}),
		responsibleInactive: responsibleIds.some((id) => activeMem(ctx.memberRows, id) === null),
		allocations: allocRows.map((a) => ({
			txnId: a.transaction_id,
			date: a.txn_date,
			time: a.txn_time ?? '',
			counterparty: a.counterparty,
			pocketName: a.pocket_name,
			bankId: a.bank_id ?? '',
			isIncome: a.amount_minor_signed > 0,
			amountMinor: a.amount_minor,
			amount: fmtMoney(a.amount_minor),
			overrideName: memName(ctx, a.responsible_membership_id),
			effectiveNames: effectiveResponsibles(a.responsible_membership_id, responsibleIds, txnResponsibleOf.get(a.transaction_id) ?? null).map(nameOf),
			url: `/org/${ctx.org.slug}/transactions/${a.transaction_id}`
		})),
		evidence: evidence.map((d) => ({
			id: String(d.id),
			filename: d.filename,
			contentType: d.content_type,
			sizeBytes: d.size_bytes,
			uploadedBy: d.uploader_name,
			createdAt: fmtMoment(d.created_at),
			note: d.note,
			url: `/org/${ctx.org.slug}/documents/${d.id}`
		})),
		messages: messages.map((m) => ({
			id: m.id,
			authorName: m.author_name,
			authorHandle: m.author_handle,
			authorPicture: m.author_picture,
			bodyMd: m.body_md,
			createdAt: fmtTs(m.created_at),
			mine: m.author_membership_id === mine.id
		})),
		audit: auditRows.map((a) => ({
			actionLabel: ACTION_LABELS[a.action] ?? a.action,
			authorName: a.author_name,
			createdAt: fmtTs(a.created_at),
			detail: auditDetail(a.action, a.details, (id) => memName(ctx, id))
		})),
		members: ctx.memberRows.filter(memActive).map((m) => ({ id: m.id, name: m.invited ? `${m.name} (invited)` : m.name, handle: m.handle })),
		can: {
			editNotes: canDocument,
			upload: canDocument,
			comment: ctx.can('CommentTransactions'),
			assign: ctx.can('DocumentTransactions'),
			approve: p.kind === 'expense' && statusSubmitted && ctx.can('ApproveTransactions'),
			requestChanges: p.kind === 'expense' && statusSubmitted && ctx.can('ApproveTransactions')
		},
		approval: { eligible: approvalEligible, ineligibleReason }
	};
}

function auditDetail(action: string, details: string, nameOf: (id: number) => string | null): string {
	try {
		const parsed: unknown = JSON.parse(details);
		if (parsed === null || typeof parsed !== 'object') return '';
		const map = parsed as Record<string, unknown>;
		if (action === 'responsibles_changed') {
			const names = (ids: unknown): string =>
				Array.isArray(ids) ? (ids.length === 0 ? 'None' : ids.map((id) => nameOf(id as number) ?? 'Unknown').join(', ')) : '—';
			return `Before: ${names(map.before)}. After: ${names(map.after)}.${typeof map.justification === 'string' && map.justification !== '' ? ` ${map.justification}` : ''}`;
		}
		if (typeof map.filename === 'string') return map.filename;
		if (typeof map.justification === 'string' && map.justification !== '') return map.justification;
		return '';
	} catch {
		return '';
	}
}
