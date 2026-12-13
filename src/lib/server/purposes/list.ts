// Purposes list page models.
import type { TxnCtx } from '../txns';
import { PURPOSE_KIND_LABELS } from '#lib/purposes.ts';
import { needsAction, statusLabel, statusTone } from '#lib/review_rules.ts';
import { listViewer, readListData } from '../list_data';
import { intersects, matchesCommon, paginate, type ListFilters } from '../list_filters';
import { fmtMoney } from '#lib/fmt.ts';
import { purposeUrl } from './shared';

export async function filteredPurposesPage(ctx: TxnCtx, selection: ListFilters, take?: number) {
 const data = await readListData(ctx.db,ctx.org.id,listViewer(ctx));
 const scope = data.purposeEntries.filter(p => matchesCommon({...selection,status:null},p,p.totalAllocatedMinor,p.transactions.flatMap(t => data.tagIds.get(t.id) ?? []))
 && (!selection.kind || p.kind === selection.kind) && intersects(selection.project,data.purposeProject.has(p.id) ? [data.purposeProject.get(p.id)!.id] : []) && (!selection.q || p.name.toLowerCase().includes(selection.q.toLowerCase())));
 const rows = scope.filter(p => matchesCommon(selection,p,p.totalAllocatedMinor,p.transactions.flatMap(t => data.tagIds.get(t.id) ?? [])));
 const byStatus = {complete:0,needs_details:0,pending_review:0,approved:0,changes_requested:0};
 for (const p of scope) byStatus[p.status]++;
 const paged = take===undefined ? paginate(rows,selection.page) : {entries:rows.slice(0,take),total:rows.length,pageCount:Math.max(1,Math.ceil(rows.length/50)),page:1,hasNext:false};
 return {...paged,entries:paged.entries.map(p => ({...p,kindLabel:PURPOSE_KIND_LABELS[p.kind],totalLabel:fmtMoney(p.totalAllocatedMinor),statusLabel:statusLabel(p.status),statusTone:statusTone(p.status),allocationCount:p.transactions.length,url:purposeUrl(ctx,p.id)})),
 summary:{totalAllocatedMinor:rows.reduce((s,p) => s+p.totalAllocatedMinor,0),byStatus,needsActionCount:scope.filter(p => needsAction(p.tone)).length},selection,filterOptions:data.filterOptions,projectOptions:data.projectOptions,projectOfPurpose:Object.fromEntries(data.purposeProject),canCreate:ctx.can('ManagePurposes')};
}
