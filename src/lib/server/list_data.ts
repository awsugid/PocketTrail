import type { D1Database } from '#lib/d1.ts';
import { isIncome } from '#lib/domain.ts';
import { effectiveResponsibles, type PurposeKind } from '#lib/purposes.ts';
import { purposeStatus, transactionStatus, transactionTone, viewerTone, type ViewerTone } from '#lib/review_rules.ts';
import { qAll } from './db';
import { expenseReviews, compactReview, type ExpenseReviewSummary } from './expense_reviews';
import { labelMatches } from './rows';
import type { ListStatus } from './list_filters';

export interface ListMember { id: number; name: string; picture: string | null }
/** The viewer's active membership ids in this organization. Review eligibility comes from the review
 * projection (`ExpenseReview.viewerCanDecide`), never from a bare permission flag. */
export interface ListViewer { membershipIds: number[] }
/** The signed-in member's active (non-removed, non-invited) membership ids in the context's organization:
 * the one definition of "the viewer" for every list, detail, MCP and My work read. */
export function listViewer(ctx: { user: { id: string }; memberRows: ReadonlyArray<{ id: number; user_id: string; removed_at: number | null; invited: number }> }): ListViewer {
 return { membershipIds: ctx.memberRows.filter(m => m.user_id === ctx.user.id && m.removed_at === null && !m.invited).map(m => m.id) };
}
interface TransactionRow {
 id: number; txn_date: string; txn_time: string | null; counterparty: string; bank_id: string | null;
 amount_minor: number; balance_minor: number | null; status: string; explanation: string;
 evidence_unavailable_reason: string; evidence_count: number; responsible_membership_id: number | null;
 pocket_id: number; pocket_name: string; suppressed: number; offset_group_id: number | null;
}
interface PurposeRow { id: number; name: string; kind: PurposeKind; status: string; notes: string; evidence_count: number; project_id: number | null }
interface AllocationRow { purpose_id: number; transaction_id: number; amount_minor: number; responsible_membership_id: number | null }
export interface ListAllocation { purposeId: number; purposeName: string; amountMinor: number; status: ListStatus; responsibles: ListMember[] }
export interface TransactionListEntry {
 id: number; date: string; time: string | null; counterparty: string; bankId: string | null;
 amountMinor: number; balanceMinor: number | null; status: ListStatus; tone: ViewerTone;
 responsibles: ListMember[]; allocations: ListAllocation[]; unallocatedMinor: number;
 suppressed: boolean;
 ignored: boolean;
 pocketId: number;
 pocketName: string;
 review: ExpenseReviewSummary;
}
export interface PurposeListEntry {
 id: number; name: string; kind: PurposeKind; totalAllocatedMinor: number; status: ListStatus;
 tone: ViewerTone; responsibles: ListMember[];
 transactions: { id: number; date: string; counterparty: string; bankId: string | null; allocatedMinor: number; status: ListStatus }[];
}
export async function readListData(db: D1Database, orgId: number, viewer: ListViewer) {
 // ponytail: loads whole org then filters in memory; fine for small orgs. Move filters/aggregates/pagination into SQL when list loads get slow.
 const [transactions, purposes, allocations, responsibleRows, members, tags, transactionTags, actors, projects] = await Promise.all([
 qAll<TransactionRow>(db, `SELECT t.*, (SELECT name FROM pockets WHERE id=t.pocket_id AND org_id=t.org_id) AS pocket_name, (SELECT COUNT(*) FROM documents d WHERE d.org_id=t.org_id AND d.transaction_id=t.id AND d.kind='evidence' AND d.superseded=0) evidence_count FROM transactions t WHERE t.org_id=?1 ORDER BY t.txn_date DESC, COALESCE(t.txn_time,'') DESC, t.id DESC`, [orgId]),
 qAll<PurposeRow>(db, `SELECT p.*, (SELECT COUNT(*) FROM documents d WHERE d.org_id=p.org_id AND d.purpose_id=p.id AND d.kind='evidence' AND d.superseded=0) evidence_count FROM purposes p WHERE p.org_id=?1 ORDER BY p.kind, lower(p.name), p.id`, [orgId]),
 qAll<AllocationRow>(db, `SELECT a.* FROM allocations a JOIN purposes p ON p.id=a.purpose_id AND p.org_id=a.org_id JOIN transactions t ON t.id=a.transaction_id AND t.org_id=a.org_id WHERE a.org_id=?1 ORDER BY a.id`, [orgId]),
 qAll<{purpose_id: number; membership_id: number}>(db, `SELECT pr.* FROM purpose_responsibles pr JOIN purposes p ON p.id=pr.purpose_id JOIN memberships m ON m.id=pr.membership_id AND m.org_id=p.org_id WHERE p.org_id=?1 ORDER BY pr.membership_id`, [orgId]),
 qAll<ListMember>(db, `SELECT m.id,u.name,u.picture FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=?1 ORDER BY u.name COLLATE NOCASE,m.id`, [orgId]),
 qAll<{id: number; name: string; usageCount: number}>(db, `SELECT g.id,g.name,COUNT(t.id) usageCount FROM tags g LEFT JOIN transaction_tags tt ON tt.tag_id=g.id AND tt.org_id=g.org_id LEFT JOIN transactions t ON t.id=tt.transaction_id AND t.org_id=g.org_id WHERE g.org_id=?1 GROUP BY g.id ORDER BY usageCount DESC,g.name COLLATE NOCASE,g.id`, [orgId]),
 qAll<{transaction_id: number; tag_id: number}>(db, `SELECT tt.transaction_id,tt.tag_id FROM transaction_tags tt JOIN transactions t ON t.id=tt.transaction_id AND t.org_id=tt.org_id WHERE tt.org_id=?1`, [orgId]),
 qAll<{id: number; pattern: string; pocket_id: number; membership_id: number; name: string}>(db, `SELECT a.id,a.pattern,a.pocket_id,a.membership_id,u.name FROM actor_mappings a JOIN memberships m ON m.id=a.membership_id AND m.org_id=a.org_id JOIN users u ON u.id=m.user_id WHERE a.org_id=?1 ORDER BY a.id`, [orgId]),
 qAll<{id: number; name: string}>(db, `SELECT id,name FROM projects WHERE org_id=?1 ORDER BY name COLLATE NOCASE,id`, [orgId])
 ]);
 const reviews = await expenseReviews(db,orgId,viewer.membershipIds);
 const memberMap = new Map(members.map(m => [m.id,m]));
 const people = (ids: number[]) => [...new Set(ids)].flatMap(id => { const m = memberMap.get(id); return m ? [m] : []; });
 const purposeMap = new Map(purposes.map(p => [p.id,p]));
 const byTxn = new Map<number, AllocationRow[]>(), byPurpose = new Map<number, AllocationRow[]>();
 const purposeMembers = new Map<number, number[]>(), tagIds = new Map<number, number[]>(), actorIds = new Map<number, number[]>();
 for (const r of responsibleRows) purposeMembers.set(r.purpose_id, [...(purposeMembers.get(r.purpose_id) ?? []),r.membership_id]);
 for (const a of allocations) { byTxn.set(a.transaction_id,[...(byTxn.get(a.transaction_id) ?? []),a]); byPurpose.set(a.purpose_id,[...(byPurpose.get(a.purpose_id) ?? []),a]); }
 for (const t of transactionTags) tagIds.set(t.transaction_id,[...(tagIds.get(t.transaction_id) ?? []),t.tag_id]);
 const txnMap = new Map(transactions.map(t => [t.id,t]));
 const responsibleFor = (a: AllocationRow) => effectiveResponsibles(a.responsible_membership_id,purposeMembers.get(a.purpose_id) ?? [],txnMap.get(a.transaction_id)?.responsible_membership_id ?? null);
 const isMine = (responsibles: ListMember[]) => responsibles.some(m => viewer.membershipIds.includes(m.id));
 const entries: TransactionListEntry[] = transactions.map(t => {
 const assigned = (byTxn.get(t.id) ?? []).map(a => { const p = purposeMap.get(a.purpose_id)!; return { purposeId: p.id,purposeName:p.name,amountMinor:a.amount_minor,status:purposeStatus(p.kind,p.notes,p.status),responsibles:people(responsibleFor(a)) }; });
 const unallocatedMinor = Math.abs(t.amount_minor)-assigned.reduce((s,a) => s+a.amountMinor,0);
 const review=reviews.get(t.id)!;
 const status:ListStatus=transactionStatus({amountMinor:t.amount_minor,explanation:t.explanation},review.state);
 const transactionResponsibles = people(t.responsible_membership_id === null ? [] : [t.responsible_membership_id]);
 const units = !isIncome(t.amount_minor) ? [...assigned,...(unallocatedMinor !== 0 || !assigned.length ? [{status:'needs_details' as const,responsibles:transactionResponsibles}] : [])] : [{status,responsibles:transactionResponsibles}];
 const responsibles = people(units.flatMap(a => a.responsibles.map(m => m.id)));
 const ignored = t.offset_group_id !== null;
 const rowTone: ViewerTone = ignored ? 'none' : transactionTone(status,review.viewerCanDecide,units.map(a => ({status:a.status,responsible:isMine(a.responsibles)})));
 const matches = actors.filter(a => a.pocket_id === t.pocket_id && labelMatches(a.pattern,t.counterparty));
 const exact = matches.find(a => a.pattern.trim().toLowerCase() === t.counterparty.trim().toLowerCase());
 actorIds.set(t.id,(exact ? [exact] : matches.slice(0,1)).map(a => a.id));
 return {pocketId:t.pocket_id,pocketName:t.pocket_name,review:compactReview(review),suppressed:!!t.suppressed,ignored,id:t.id,date:t.txn_date,time:t.txn_time,counterparty:t.counterparty,bankId:t.bank_id,amountMinor:t.amount_minor,balanceMinor:t.balance_minor,status,tone:rowTone,responsibles,allocations:assigned,unallocatedMinor};
 });
 const entryMap = new Map(entries.map(t => [t.id,t]));
 const purposeEntries: PurposeListEntry[] = purposes.map(p => {
 const allocated = byPurpose.get(p.id) ?? [];
 const responsibles = people(allocated.length ? allocated.flatMap(responsibleFor) : purposeMembers.get(p.id) ?? []);
 const status = purposeStatus(p.kind,p.notes,p.status);
 // A purpose asks the viewer to review only when they can decide an expense it funds.
 const canDecide = allocated.some(a => reviews.get(a.transaction_id)?.viewerCanDecide);
 return {id:p.id,name:p.name,kind:p.kind,totalAllocatedMinor:allocated.reduce((s,a) => s+a.amount_minor,0),status,tone:viewerTone(status,isMine(responsibles),canDecide),responsibles,
 transactions:allocated.map(a => { const t = entryMap.get(a.transaction_id)!; return {id:t.id,date:t.date,counterparty:t.counterparty,bankId:t.bankId,allocatedMinor:a.amount_minor,status:t.status}; }).sort((a,b) => b.date.localeCompare(a.date) || b.id-a.id)};
 });
 // Projects (docs/projects.md) travel beside the entries, not inside them: the MCP list shapes stay as they are until the MCP slice.
 const projectMap = new Map(projects.map(p => [p.id,p]));
 const purposeProject = new Map(purposes.flatMap(p => { const project = p.project_id === null ? undefined : projectMap.get(p.project_id); return project ? [[p.id,project] as const] : []; }));
 return {entries,purposeEntries,tagIds,actorIds,projectOptions:projects,purposeProject,filterOptions:{tags,members,actors:actors.map(a => ({id:a.id,name:a.name,pattern:a.pattern,pocketId:a.pocket_id,membershipId:a.membership_id})),purposes:purposes.map(p => ({id:p.id,name:p.name}))}};
}
