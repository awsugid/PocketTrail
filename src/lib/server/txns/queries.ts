// Read models: full transaction load, the detail view model and the page shell.
import { error } from '@sveltejs/kit';
import { shellContext } from '../auth';
import { actionLabel } from '../audit_rules';
import { counterpartyDisplay } from '../ledger';
import { expenseReview, type ExpenseReview } from '../expense_reviews';
import { permissionsFor } from '../permissions';
import { qAll, qOne } from '../db';
import { activeMem, buildDomTxn, commentsOf, evidenceOf, historyOf, memActive, splitsOf, txnById, type SplitRow, type TxnRow } from '../rows';
import { allocationsOfTxn, purposeResponsibles, purposesOfKind } from '../purposes';
import { allocationExact, allocationRemainder, effectiveResponsibles, purposeKindOf, purposeReady, purposeStatusLabel, purposeStatusTone, type PurposeKind } from '#lib/purposes.ts';
import { markdownToPlain } from '#lib/markdown.ts';
import { documentationOwed, incomeComplete, statusLabel as domainStatusLabel, validateDocumentation } from '#lib/domain.ts';
import { fmtMoney, fmtMoment, fmtTs, rupiahInput } from '#lib/fmt.ts';
import { incomeRecipientsOf } from './access';
import { me, memName, memberRefs, roleRefs } from './context';
import type { TxnCtx } from './context';
import { evidenceItem } from './evidence';
import type { EvidenceItem } from './evidence';
import { historyFacts } from './history';
import type { AuditEntryView } from './history';
import { approve, requestChanges, review } from './review';
import { validateResponsiblesActive } from './splits';
import { suppress } from './suppression';

interface FullTxn {
	t: TxnRow;
	splits: SplitRow[];
	allocations: Awaited<ReturnType<typeof allocationsOfTxn>>;
	comments: Awaited<ReturnType<typeof commentsOf>>;
	evidence: Awaited<ReturnType<typeof evidenceOf>>;
}

export async function loadFull(db: import('#lib/d1.ts').D1Database, orgId: number, txnId: number): Promise<FullTxn | null> {
	const t = await txnById(db, orgId, txnId);
	if (!t) return null;
	return {
		t,
		splits: await splitsOf(db, txnId),
		allocations: await allocationsOfTxn(db, txnId),
		comments: await commentsOf(db, txnId),
		evidence: await evidenceOf(db, txnId)
	};
}

export interface TxnDetail {
	review: ExpenseReview;
	id: number;
	revision: number;
	isIncome: boolean;
	incomeComplete: boolean;
	date: string;
	time: string;
	counterparty: string;
	counterpartyDisplay: { name: string; bankAccount: string | null };
	transactionType: string;
	bankNotes: string;
	amountMinor: number;
	amountMagnitudeMinor: number;
	amount: string;
	balanceMinor: number | null;
	balance: string;
	bankId: string;
	pocketName: string;
	explanation: string;
	evidenceUnavailableReason: string;
	responsibleName: string | null;
	responsibleMemberId: number | null;
	responsibleInactive: boolean;
	status: string;
	statusLabel: string;
	needsDetails: boolean;
	suppressed: boolean;
	suppressedReason: string;
	missing: string[];
	splits: Array<{
		label: string;
		amountMinor: number;
		amount: string;
		rupiah: string;
		responsibleName: string | null;
		responsibleMemberId: number | null;
	}>;
	totals: { amountMinor: number; splitTotalMinor: number; balanced: boolean } | null;
	/** Purpose allocations (the new documentation path) with per-purpose review state. */
	allocations: Array<{
		id: number;
		purposeId: number;
		purposeName: string;
		kindLabel: string;
		amountMinor: number;
		amount: string;
		rupiah: string;
		overrideName: string | null;
		overrideMemberId: number | null;
		effectiveNames: string[];
		effectiveInactive: boolean;
		statusLabel: string;
		statusTone: 'needs' | 'review' | 'approved' | 'changes';
		ready: boolean;
		canApprove: boolean;
		approveIneligibleReason: string | null;
		notesPreview: string;
		url: string;
		evidence: EvidenceItem[];
	}>;
	allocationTotals: { amountMinor: number; allocatedMinor: number; remainderMinor: number; remainder: string; exact: boolean } | null;
	/** Derived review state once purposes own approval (null while unallocated). */
	purposeReview: { label: string; tone: 'needs' | 'review' | 'approved' | 'changes' } | null;
	/** Purpose catalogue of the matching kind, for the allocation picker. */
	purposes: Array<{ id: number; name: string }>;
	kindLabel: string;
	members: Array<{ id: number; name: string; handle: string }>;
	evidence: EvidenceItem[];
	unassignedEvidence: EvidenceItem[];
	comments: Array<{ id: number; authorId: number; authorName: string; body: string; createdAt: string; mine: boolean }>;
	approval: { eligible: boolean; ineligibleReason: string | null };
	reviewDecision: { status: string; statusLabel: string; authorName: string; createdAt: string; note: string } | null;
	audit: AuditEntryView[];
	can: {
		edit: boolean;
		allocate: boolean;
		incomeNotes: boolean;
		approve: boolean;
		requestChanges: boolean;
		comment: boolean;
		suppress: boolean;
		upload: boolean;
		submit: boolean;
	};
}

/** Full detail view model, ported from the detail handler in src/web/txns.rs.
 * Throws 404 for a foreign id and 403 when the viewer has neither
 * ViewTransactions nor income-recipient access. */
export async function txnDetail(ctx: TxnCtx, txnId: number): Promise<TxnDetail> {
	const loaded = await loadFull(ctx.db, ctx.org.id, txnId);
	if (!loaded) throw error(404, 'Transaction not found.');
	const { t, splits, allocations, comments, evidence } = loaded;
	const mine = me(ctx);
	const review = await expenseReview(ctx.db, ctx.org.id, txnId, [mine.id]);
	const incomeAccess = t.amount_minor > 0 && (await incomeRecipientsOf(ctx, t)).includes(mine.id);
	if (!ctx.can('ViewTransactions') && !incomeAccess) {
		throw error(403, 'Transaction access denied.');
	}
	const canDocument = ctx.can('DocumentTransactions') || incomeAccess;
	const pocket = await qOne<{ name: string }>(ctx.db, 'SELECT name FROM pockets WHERE id = ?1', [t.pocket_id]);
	const exclusions = await historyOf(ctx.db, t.id);
	const dom = buildDomTxn(t, splits, evidence, ctx.memberRows, exclusions);

	// All review surfaces and writes share the same whole-expense rule.
	const approval = { eligible: review.viewerCanDecide, ineligibleReason: review.viewerIneligibleReason };

	const bankAbs = Math.abs(t.amount_minor);
	let splitTotal = 0n;
	for (const s of splits) splitTotal += BigInt(s.amount_minor);
	const totals =
		splits.length === 0
			? null
			: {
					amountMinor: bankAbs,
					splitTotalMinor: Number(splitTotal),
					balanced: splitTotal === BigInt(bankAbs)
			  };

	const responsiblesOk = validateResponsiblesActive(t, splits, ctx.memberRows) === null;

	// ---------------------------------------------------------- purposes
	const kind: PurposeKind = purposeKindOf(t.amount_minor);
	const purposeCatalogue = await purposesOfKind(ctx.db, ctx.org.id, kind);
	const hasAllocations = allocations.length > 0;
	const responsibleIdsOf = new Map<number, number[]>();
	const evidenceCounts = new Map<number, number>();
	const purposeEvidence = new Map<number, EvidenceItem[]>();
	for (const allocation of allocations) {
		if (!responsibleIdsOf.has(allocation.purpose_id)) {
			responsibleIdsOf.set(allocation.purpose_id, await purposeResponsibles(ctx.db, allocation.purpose_id));
		}
	}
	if (allocations.length > 0) {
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
	}
	const nameOf = (id: number | null | undefined) => memName(ctx, id) ?? 'Unassigned';
	const allocationViews = allocations.map((a) => {
		const pResponsible = responsibleIdsOf.get(a.purpose_id) ?? [];
		const effective = effectiveResponsibles(a.responsible_membership_id, pResponsible, t.responsible_membership_id);
		const ready = purposeReady(a.purpose_kind, a.purpose_notes, evidenceCounts.get(a.purpose_id) ?? 0);
		// Purpose rows are documentation links; decisions belong to this expense.
		return {
			id: a.id,
			purposeId: a.purpose_id,
			purposeName: a.purpose_name,
			kindLabel: a.purpose_kind === 'income' ? 'Income' : 'Expense',
			amountMinor: a.amount_minor,
			amount: fmtMoney(a.amount_minor),
			rupiah: rupiahInput(a.amount_minor),
			overrideName: memName(ctx, a.responsible_membership_id),
			overrideMemberId: a.responsible_membership_id,
			effectiveNames: effective.map(nameOf),
			effectiveInactive: effective.length === 0 || effective.every((id) => activeMem(ctx.memberRows, id) === null),
			statusLabel: purposeStatusLabel(a.purpose_status, ready),
			statusTone: purposeStatusTone(a.purpose_status, ready),
			ready,
			canApprove: false,
			approveIneligibleReason:
				a.purpose_status === 'submitted' && ctx.can('ApproveTransactions')
					? 'Review the entire expense from its transaction detail.'
					: null,
			notesPreview: a.purpose_notes.trim() === '' ? '' : markdownToPlain(a.purpose_notes, 120),
			url: `/org/${ctx.org.slug}/purposes/${a.purpose_id}`,
			evidence: purposeEvidence.get(a.purpose_id) ?? []
		};
	});
	const allocatedMinor = allocations.reduce((sum, a) => sum + a.amount_minor, 0);
	const remainderMinor = allocationRemainder(bankAbs, allocations.map((a) => a.amount_minor));
	const allocationTotals = {
		amountMinor: bankAbs,
		allocatedMinor,
		remainderMinor,
		remainder: fmtMoney(remainderMinor),
		exact: allocationExact(bankAbs, allocations.map((a) => a.amount_minor))
	};
	const purposeReview =
		kind === 'expense' && hasAllocations
			? (() => {
					return review.state === 'approved' ? { label: 'Approved', tone: 'approved' as const }
                        : review.state === 'changes_requested' ? { label: 'Changes requested', tone: 'changes' as const }
                        : review.state === 'pending_review' || review.state === 'no_eligible_reviewer' ? { label: 'Pending review', tone: 'review' as const }
                        : { label: 'Needs details', tone: 'needs' as const };
				})()
			: null;

	// needs_details: documentation still owed (Draft/ChangesRequested domain
	// states), derived from completeness; submit/approve enforce the full rule.
	const docsComplete = validateDocumentation(dom) === null && responsiblesOk && activeMem(ctx.memberRows, t.responsible_membership_id) !== null;
	const needsDetails = t.amount_minor > 0 ? !incomeComplete(t.explanation) : purposeReview !== null ? purposeReview.tone !== 'approved' : documentationOwed(t.status, docsComplete);

	// What the "Still needed" notice should actually list.
	const missing: string[] = [];
	if (purposeReview !== null) {
		// Purposes own the documentation; report allocation-level gaps.
		if (remainderMinor > 0) missing.push(`purpose allocations for the remaining ${fmtMoney(remainderMinor)}`);
		for (const view of allocationViews) {
			if (!view.ready) missing.push(`notes or evidence for “${view.purposeName}”`);
			if (view.evidence.length === 0) missing.push(`${view.purposeName} has no evidence`);
			if (view.effectiveInactive) missing.push(`an active responsible member for “${view.purposeName}”`);
		}
	} else {
		if (t.explanation.trim() === '') missing.push('an explanation');
		if (activeMem(ctx.memberRows, t.responsible_membership_id) === null) missing.push('an active responsible member');
		if (splits.length === 0) {
			missing.push('at least one purpose');
		} else if (splitTotal !== BigInt(bankAbs)) {
			missing.push('purposes that add up to the bank amount');
		}
		if (evidence.length === 0 && t.evidence_unavailable_reason.trim() === '') {
			missing.push('supporting documents or a document-unavailable reason');
		}
	}

	interface AuditViewRow {
		action: string;
		previous_status: string;
		new_status: string;
		details: string;
		author_name: string;
		created_at: number;
	}
	const auditRows = await qAll<AuditViewRow>(
		ctx.db,
		`SELECT a.action, a.previous_status, a.new_status, a.details, a.created_at, CASE WHEN a.actor_type='AI' THEN 'AI on behalf of '||u.name ELSE u.name END AS author_name FROM transaction_audit a JOIN memberships m ON m.id = a.actor_membership_id JOIN users u ON u.id = m.user_id WHERE a.org_id = ?1 AND a.transaction_id = ?2 ORDER BY a.id DESC LIMIT 100`,
		[ctx.org.id, txnId]
	);

	// Keep the latest review decision readable without opening raw audit history.
	let reviewDecision: TxnDetail['reviewDecision'] = null;
	const decision = auditRows.find((a) => a.action === 'approved' || a.action === 'changes_requested');
	if (decision) {
		let note = '';
		try {
			const parsed: unknown = JSON.parse(decision.details);
			if (parsed !== null && typeof parsed === 'object' && typeof (parsed as Record<string, unknown>).note === 'string') {
		const noteValue = (parsed as Record<string, unknown>).note;
		if (typeof noteValue === 'string') note = noteValue;
			}
		} catch {
			note = '';
		}
		reviewDecision = {
			status: decision.new_status,
			statusLabel: domainStatusLabel(decision.new_status),
			authorName: decision.author_name,
			createdAt: fmtMoment(decision.created_at),
			note
		};
	}

	const audit = auditRows.map((a) => ({
		action: a.action,
		actionLabel: actionLabel(a.action),
		previousStatus: a.previous_status,
		newStatus: a.new_status,
		previousLabel: domainStatusLabel(a.previous_status),
		newLabel: domainStatusLabel(a.new_status),
		facts: historyFacts(a.details, (id) => memName(ctx, id)),
		authorName: a.author_name,
		createdAt: fmtTs(a.created_at)
	}));

	return {
		review,
		id: t.id,
		revision: t.revision,
		isIncome: t.amount_minor > 0,
		incomeComplete: incomeComplete(t.explanation),
		date: t.txn_date,
		time: t.txn_time ?? '',
		counterparty: t.counterparty,
		counterpartyDisplay: counterpartyDisplay(t.counterparty),
		transactionType: t.transaction_type,
		bankNotes: t.bank_notes,
		amountMinor: t.amount_minor,
		amountMagnitudeMinor: bankAbs,
		amount: fmtMoney(t.amount_minor),
		balanceMinor: t.balance_minor,
		balance: fmtMoney(t.balance_minor ?? 0),
		bankId: t.bank_id ?? '',
		pocketName: pocket?.name ?? '',
		explanation: t.explanation,
		evidenceUnavailableReason: t.evidence_unavailable_reason,
		responsibleName: memName(ctx, t.responsible_membership_id),
		responsibleMemberId: t.responsible_membership_id,
		responsibleInactive: t.responsible_membership_id !== null && activeMem(ctx.memberRows, t.responsible_membership_id) === null,
		status: t.amount_minor > 0 ? (incomeComplete(t.explanation) ? 'complete' : 'needs_details') : t.status,
		statusLabel: t.amount_minor > 0 ? (incomeComplete(t.explanation) ? 'Complete' : 'Needs details') : purposeReview !== null ? purposeReview.label : domainStatusLabel(t.status),
		needsDetails,
		suppressed: t.suppressed !== 0,
		suppressedReason: t.suppressed_reason,
		missing,
		splits: splits.map((s) => ({
			label: s.label,
			amountMinor: s.amount_minor,
			amount: fmtMoney(s.amount_minor),
			rupiah: rupiahInput(s.amount_minor),
			responsibleName: memName(ctx, s.responsible_membership_id),
			responsibleMemberId: s.responsible_membership_id
		})),
		totals,
		allocations: allocationViews,
		allocationTotals: purposeReview !== null || hasAllocations ? allocationTotals : null,
		purposeReview,
		purposes: purposeCatalogue,
		kindLabel: kind === 'income' ? 'Income' : 'Expense',
		members: activeMembers(ctx),
		evidence: evidence.filter((d) => d.purpose_id === null).map((d) => evidenceItem(d, ctx.org.slug, memName(ctx, d.uploaded_by_membership_id))),
		unassignedEvidence: t.amount_minor > 0 ? [] : evidence.filter((d) => d.purpose_id === null).map((d) => evidenceItem(d, ctx.org.slug, memName(ctx, d.uploaded_by_membership_id))),
		comments: comments.map((c) => ({
					id: c.id, authorId: c.author_membership_id, authorName: c.author_name,
					body: c.body, createdAt: fmtTs(c.created_at), mine: c.author_membership_id === mine?.id
				})),
		approval,
		reviewDecision,
		audit,
		can: {
			edit: t.amount_minor <= 0 && ctx.can('DocumentTransactions'),
			allocate: ctx.can('DocumentTransactions'),
			incomeNotes: t.amount_minor > 0 && canDocument,
			approve: review.viewerCanDecide,
			requestChanges: review.viewerCanDecide,
			comment: ctx.can('CommentTransactions'),
			suppress: ctx.can('SuppressNotifications'),
			upload: canDocument,
			submit:
				ctx.can('DocumentTransactions') && t.amount_minor < 0 && !['approved','pending_review','no_eligible_reviewer'].includes(review.state) &&
				(purposeReview !== null
					? allocationTotals.exact && allocationViews.every((view) => view.ready && !view.effectiveInactive)
					: docsComplete)
		}
	};
}

export function activeMembers(ctx: TxnCtx): Array<{ id: number; name: string; handle: string }> {
	// Invited members are assignable; label them so it is clear they have not joined.
	return ctx.memberRows
		.filter(memActive)
		.map((m) => ({ id: m.id, name: m.invited ? `${m.name} (invited)` : m.name, handle: m.handle }));
}

/** Shell chrome for the journey pages, built over this request's context. */
export function txnShell(ctx: TxnCtx) {
	return shellContext({
		config: ctx.config,
		session: ctx.session,
		user: ctx.user,
		db: ctx.db,
		org: ctx.org,
		memberRows: ctx.memberRows,
		roleRows: ctx.roleRows,
		permissions: permissionsFor(memberRefs(ctx.memberRows), roleRefs(ctx.roleRows), ctx.user.id),
		can: ctx.can
	});
}
