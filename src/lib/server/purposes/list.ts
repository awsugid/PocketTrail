// Purposes list page models.
import { qAll } from '../db';
import type { TxnCtx } from '../txns';
import { purposeReady, purposeStatusLabel, PURPOSE_KIND_LABELS, type PurposeKind } from '#lib/purposes.ts';
import { readListData } from '../list_data';
import { matchesCommon, paginate, type ListFilters } from '../list_filters';
import { fmtMoney } from '#lib/fmt.ts';
import { memName, purposeUrl } from './shared';

export interface PurposesListEntry {
	id: number;
	name: string;
	kind: PurposeKind;
	kindLabel: string;
	totalMinor: number;
	total: string;
	statusLabel: string;
	statusTone: 'needs' | 'review' | 'approved' | 'changes';
	responsibles: string[];
	allocationCount: number;
	url: string;
}

export async function filteredPurposesPage(ctx: TxnCtx, selection: ListFilters, take?: number) {
 const data = await readListData(ctx.db,ctx.org.id,{membershipIds:ctx.memberRows.filter(m => m.user_id === ctx.user.id && m.removed_at === null && !m.invited).map(m => m.id),reviewer:ctx.can('ApproveTransactions')});
 const scope = data.purposeEntries.filter(p => matchesCommon({...selection,status:null},p,p.totalAllocatedMinor,p.transactions.flatMap(t => data.tagIds.get(t.id) ?? []))
 && (!selection.kind || p.kind === selection.kind) && (!selection.q || p.name.toLowerCase().includes(selection.q.toLowerCase())));
 const rows = scope.filter(p => matchesCommon(selection,p,p.totalAllocatedMinor,p.transactions.flatMap(t => data.tagIds.get(t.id) ?? [])));
 const byStatus = {complete:0,needs_details:0,pending_review:0,approved:0,changes_requested:0};
 for (const p of scope) byStatus[p.status]++;
 const paged = take===undefined ? paginate(rows,selection.page) : {entries:rows.slice(0,take),total:rows.length,pageCount:Math.max(1,Math.ceil(rows.length/50)),page:1,hasNext:false};
 return {...paged,entries:paged.entries.map(p => ({...p,kindLabel:PURPOSE_KIND_LABELS[p.kind],totalMinor:p.totalAllocatedMinor,total:fmtMoney(p.totalAllocatedMinor),statusLabel:p.status==='complete'?'Complete':purposeStatusLabel(p.status === 'pending_review' ? 'submitted' : p.status,false),statusTone:(p.status === 'approved' ? 'approved' : p.status === 'changes_requested' ? 'changes' : p.status === 'pending_review' ? 'review' : 'needs') as 'approved' | 'changes' | 'review' | 'needs',allocationCount:p.transactions.length,url:purposeUrl(ctx,p.id)})),
 summary:{totalAllocated:rows.reduce((s,p) => s+p.totalAllocatedMinor,0),byStatus,needsActionCount:scope.filter(p => p.tone === 'action' || p.tone === 'review').length},selection,filterOptions:data.filterOptions,canCreate:ctx.can('DocumentTransactions')};
}

export async function purposesPage(ctx: TxnCtx, kindFilter: PurposeKind | null): Promise<{ entries: PurposesListEntry[]; canCreate: boolean }> {
	const rows = await qAll<{
		id: number;
		name: string;
		kind: PurposeKind;
		notes: string;
		status: string;
		total_minor: number;
		allocation_count: number;
		evidence_count: number;
	}>(ctx.db,
		`SELECT p.id, p.name, p.kind, p.notes, p.status,
		        (SELECT COALESCE(SUM(a.amount_minor), 0) FROM allocations a WHERE a.purpose_id = p.id) AS total_minor,
		        (SELECT COUNT(*) FROM allocations a WHERE a.purpose_id = p.id) AS allocation_count,
		        (SELECT COUNT(*) FROM documents d WHERE d.purpose_id = p.id AND d.kind = 'evidence' AND d.superseded = 0) AS evidence_count
		 FROM purposes p WHERE p.org_id = ?1 AND (?2 IS NULL OR p.kind = ?2)
		 ORDER BY p.kind ASC, lower(p.name)`,
		[ctx.org.id, kindFilter]
	);
	const responsibleRows = await qAll<{ purpose_id: number; membership_id: number }>(
		ctx.db,
		'SELECT pr.purpose_id, pr.membership_id FROM purpose_responsibles pr JOIN purposes p ON p.id = pr.purpose_id WHERE p.org_id = ?1',
		[ctx.org.id]
	);
	const names = new Map(responsibleRows.map((r) => [r.purpose_id + ':' + r.membership_id, memName(ctx, r.membership_id)]));
	const byPurpose = new Map<number, string[]>();
	for (const r of responsibleRows) {
		const list = byPurpose.get(r.purpose_id) ?? [];
		const name = names.get(r.purpose_id + ':' + r.membership_id);
		if (name) list.push(name);
		byPurpose.set(r.purpose_id, list);
	}
	const entries: PurposesListEntry[] = rows.map((r) => {
		const ready = purposeReady(r.kind, r.notes, r.evidence_count);
		return {
			id: r.id,
			name: r.name,
			kind: r.kind,
			kindLabel: PURPOSE_KIND_LABELS[r.kind],
			totalMinor: r.total_minor,
			total: fmtMoney(r.total_minor),
			statusLabel: purposeStatusLabel(r.status, ready),
			statusTone: r.status === 'approved' ? 'approved' : r.status === 'changes_requested' ? 'changes' : r.status === 'submitted' ? 'review' : 'needs',
			responsibles: byPurpose.get(r.id) ?? [],
			allocationCount: r.allocation_count,
			url: purposeUrl(ctx, r.id)
		};
	});
	return { entries, canCreate: ctx.can('DocumentTransactions') };
}
