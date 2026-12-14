// Ledger read model: the filtered page + summary behind the transactions list and the MCP list tools.
//
// Statuses, tones and "needs your action" are NOT derived here: readListData() computes them once from
// the whole-expense review projection (expense_reviews.ts + $lib/review_rules.ts); this module only
// filters, paginates and counts those entries. (The former SQL status ledger, with its own
// draft/submitted derivation, was removed in the single-source consolidation.)

import type { D1Database } from '#lib/d1.ts';
import { isIncome } from '#lib/domain.ts';
import { fmtMoney } from '#lib/money.ts';
import { needsAction, statusLabel } from '#lib/review_rules.ts';
import { qAll, qOne } from './db';
import { readListData, type ListViewer } from './list_data';
import { intersects, matchesCommon, paginate, type ListFilters } from './list_filters';

export interface CounterpartyDisplay {
	name: string;
	bankAccount: string | null;
}

/** Ports counterparty_display from crates/jago-parser: split a trailing
 * ` / Jago <digits>` account suffix off the statement label. */
export function counterpartyDisplay(counterparty: string): CounterpartyDisplay {
	const index = counterparty.lastIndexOf(' / ');
	if (index > 0) {
		const name = counterparty.slice(0, index);
		const suffix = counterparty.slice(index + 3);
		const account = suffix.startsWith('Jago ') ? suffix.slice('Jago '.length) : null;
		if (name.trim() !== '' && account !== null && account !== '' && /^[0-9]+$/.test(account)) {
			return { name, bankAccount: account };
		}
	}
	return { name: counterparty, bankAccount: null };
}

/** `take` returns the first `take` rows instead of one 50-row page (cross-org merges re-page themselves). */
export async function filteredLedgerPage(db: D1Database, orgId: number, selection: ListFilters, viewer: ListViewer, take?: number) {
 const data = await readListData(db, orgId, viewer);
 const scopeRows = data.entries.filter(t => matchesCommon({...selection,status:null},t,Math.abs(t.amountMinor),data.tagIds.get(t.id) ?? [])
 && (!selection.q || [t.counterparty,t.bankId ?? '',...t.allocations.map(a => a.purposeName)].some(s => s.toLowerCase().includes(selection.q.toLowerCase())))
 && (!selection.fromDate || t.date >= selection.fromDate) && (!selection.toDate || t.date <= selection.toDate)
 && (!selection.dir || (selection.dir === 'in') === isIncome(t.amountMinor))
 && intersects(selection.actor,data.actorIds.get(t.id) ?? []) && intersects(selection.purpose,t.allocations.map(a => a.purposeId))
 && intersects(selection.project,t.allocations.flatMap(a => { const project = data.purposeProject.get(a.purposeId); return project ? [project.id] : []; })));
 const activeScopeRows = scopeRows.filter(t => !t.ignored);
 const ignoredScopeRows = scopeRows.filter(t => t.ignored);
 const rows = selection.status === 'ignored'
  ? ignoredScopeRows
  : activeScopeRows.filter(t => matchesCommon(selection,t,Math.abs(t.amountMinor),data.tagIds.get(t.id) ?? []));
 const pockets=await qAll<{id:number;name:string;opening_balance_minor:number}>(db,'SELECT id,name,opening_balance_minor FROM pockets WHERE org_id=?1 ORDER BY id',[orgId]);
 const scopedIds=[...new Set(scopeRows.map(t=>t.pocketId))];
 const selectedPocket=scopedIds.length===1?pockets.find(p=>p.id===scopedIds[0]):scopedIds.length===0 && pockets.length===1?pockets[0]:undefined;
 /** balanceMinor: pocket's current balance (minor units). balanceReportedAt: ISO instant of the latest transaction it was reported on (NOT a money value). */
 let pocket:{id:number;name:string;balanceMinor:number|null;balanceReportedAt:string|null}|null=null;
 if(selectedPocket) {
  const latest=await qOne<{balance_minor:number|null;txn_date:string;txn_time:string|null}>(db,`SELECT balance_minor,txn_date,txn_time FROM transactions WHERE org_id=?1 AND pocket_id=?2 ORDER BY txn_date DESC,COALESCE(txn_time,'') DESC,id DESC LIMIT 1`,[orgId,selectedPocket.id]);
  const parsed=latest?Date.parse(`${latest.txn_date}T${latest.txn_time || '00:00:00'}+07:00`):NaN;
  pocket={id:selectedPocket.id,name:selectedPocket.name,balanceMinor:latest?latest.balance_minor:selectedPocket.opening_balance_minor,balanceReportedAt:Number.isFinite(parsed)?new Date(parsed).toISOString():null};
 }
 const counts={needsMyAction:activeScopeRows.filter(t=>needsAction(t.tone)).length,all:activeScopeRows.length,needsDetails:activeScopeRows.filter(t=>t.status==='needs_details').length,inReview:activeScopeRows.filter(t=>t.status==='pending_review').length,approved:activeScopeRows.filter(t=>t.status==='approved').length,changesRequested:activeScopeRows.filter(t=>t.status==='changes_requested').length,complete:activeScopeRows.filter(t=>t.status==='complete').length,ignored:ignoredScopeRows.length};
 const income = rows.reduce((s,t) => s+Math.max(0,t.amountMinor),0), expense = rows.reduce((s,t) => s+Math.max(0,-t.amountMinor),0);
 const actionRows = rows.filter(t => needsAction(t.tone));
 const summary = {pocket,counts,closingBalanceMinor:rows[0]?.balanceMinor ?? null,incomeMinor:income,expenseMinor:expense,netMinor:income-expense,needsActionCount:actionRows.length,needsActionAmountMinor:actionRows.reduce((s,t) => s+Math.abs(t.amountMinor),0),pendingReviewCount:rows.filter(t => t.status === 'pending_review').length,changesRequestedCount:rows.filter(t => t.status === 'changes_requested').length};
 const paged = take===undefined ? paginate(rows,selection.page) : {entries:rows.slice(0,take),total:rows.length,pageCount:Math.max(1,Math.ceil(rows.length/50)),page:1,hasNext:false};
 return {...paged, entries:paged.entries.map(t => ({...t,counterparty:counterpartyDisplay(t.counterparty),amountLabel:fmtMoney(t.amountMinor),balanceLabel:t.balanceMinor === null ? '—' : fmtMoney(t.balanceMinor),statusLabel:statusLabel(t.status)})),summary,selection:{...selection,page:paged.page},filterOptions:data.filterOptions,projectOptions:data.projectOptions};
}
