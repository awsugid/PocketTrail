import { error } from '@sveltejs/kit';
import type { D1Database, D1PreparedStatement } from '#lib/d1.ts';
import { nowMs, qAll, qOne } from './db';
import { randomHex } from './tokens';
import type { TxnCtx } from './txns';
import { isIncome } from '#lib/domain.ts';
import { isoAt } from '#lib/fmt.ts';
import { isPendingReview, type ReviewState } from '#lib/review_rules.ts';
import { CLAIM_TRANSFER_FEE_MAX_MINOR, type ReviewBasis } from '#lib/claims.ts';

export type ReviewExclusionReason = 'responsible_for_purpose' | 'formerly_responsible_for_purpose' | 'responsible_for_transaction' | 'formerly_responsible_for_transaction' | 'claimant_of_claim_purpose';
/** Exclusion shown when several apply: current responsibility first, then the claimant, then history. */
export const REVIEW_EXCLUSION_PRIORITY: readonly ReviewExclusionReason[] = ['responsible_for_purpose', 'responsible_for_transaction', 'claimant_of_claim_purpose', 'formerly_responsible_for_purpose', 'formerly_responsible_for_transaction'];
export interface ReviewIdentity { membershipId: number; displayName: string }
export interface EligibleReviewer extends ReviewIdentity { roleName: string; avatarUrl: string | null }
export interface ExpenseReview {
 state: ReviewState;
 requestId: string | null;
 revision: number | null;
 /** ISO-8601 UTC instant the request was opened; null before submission. */
 requestedAt: string | null;
 requestedBy: ReviewIdentity | null;
 eligibleReviewers: EligibleReviewer[];
 excludedReviewers: (ReviewIdentity & { excludedReason: ReviewExclusionReason; purposeIds: number[] })[];
 viewerCanDecide: boolean;
 viewerIneligibleReason: ReviewExclusionReason | 'approval_permission_required' | 'not_pending_review' | null;
 decision: ReviewDecision | null;
}
/**
 * The one decision of a round. `basis='reviewer'`: an eligible reviewer decided (`decidedBy` set).
 * `basis='claims'`: approved through the approved reimbursement claims in `claimIds` at submission
 * (rule 5); nobody decided the payout itself, so `decidedBy` is null and `transferFeeMinor` is the
 * accepted transfer fee (0..650000).
 */
export interface ReviewDecision {
 outcome: 'approved' | 'changes_requested';
 decidedAt: string;
 decidedBy: ReviewIdentity | null;
 note: string;
 basis: ReviewBasis;
 claimIds: number[];
 transferFeeMinor: number;
}
export interface ExpenseReviewSummary {
 state: ExpenseReview['state']; requestedAt: string | null; firstReviewerName: string | null;
 eligibleReviewerCount: number; viewerCanDecide: boolean;
}
interface RequestRow {
 id: string; transaction_id: number; revision: number; requested_at: number; requested_by_membership_id: number;
 outcome: 'approved' | 'changes_requested' | null; decided_at: number | null; decided_by_membership_id: number | null; note: string;
 basis: ReviewBasis; transfer_fee_minor: number; claim_ids_json: string;
}
interface CandidateRow { membership_id: number; display_name: string; role_name: string; avatar_url: string | null }
interface ConflictRow { transaction_id: number; membership_id: number; reason: ReviewExclusionReason; purpose_id: number | null }

/**
 * SERVICE OF RECORD for whole-expense review. Product rules (authoritative):
 *  1. Approval is per WHOLE expense: one bank transaction = one review request = one decision.
 *  2. Anyone who is, or ever was, responsible for the expense (directly, or via any purpose it was ever
 *     allocated to) cannot approve it. Approval permission alone is never enough.
 *  3. Zero eligible reviewers = BLOCKED (`no_eligible_reviewer`), never waived or auto-approved.
 *  4. Income never needs approval (`not_required`).
 *  5. An approved reimbursement claim covers its payout (ADR 0001 amendment, ADR 0012). A payout whose
 *     allocations all go to purposes created from approved/paid claims of this organization, each
 *     allocation equal to its claim's amount, no other expense allocated to those purposes, and the bank
 *     amount equal to the allocations' total or above it by at most Rp 6,500 (the transfer fee,
 *     `CLAIM_TRANSFER_FEE_MAX_MINOR`), is approved THROUGH THE CLAIMS at submission: one round with
 *     `basis='claims'`, `outcome='approved'`, no deciding reviewer, its claims linked in
 *     `expense_review_claims` and the fee in `transfer_fee_minor`. Anything else gets a normal round in
 *     which claim approvers (responsible for the claim purposes) and a claimant who is a member are
 *     excluded. The claim approver may also be the payout's responsible member (accepted risk).
 *
 * Where each rule lives (TypeScript here, SQL in migrations; nothing else may re-decide them):
 *  - Eligibility + review state projection ........ `expenseReviews()` below, over the SQL views.
 *  - Atomic decision (first committed wins) ........ `decideExpense()` below; its UPDATE re-checks the views.
 *  - Approval through claims (rule 5) .............. `claimCoverage()` (read, with reasons) and
 *    `approveThroughClaimsStatements()` (write; re-checks `CLAIM_COVERAGE_SQL` in the batch). Called only by
 *    submission (`txns/submission.ts`), which relaxes its exact-allocation check only when covered; never
 *    by MCP. The transaction page's submit gate (`txns/queries.ts`) asks `claimCoverage()` too.
 *  - Status / label / tone / "needs your action" ... `$lib/review_rules.ts` (pure; fed by this projection).
 *  - Legacy documentation-owed predicate ........... `$lib/domain.ts` `legacyDocumentationOwed()`.
 *  - Callers are adapters only: ledger/list (`list_data.ts`), transaction detail (`txns/queries.ts`),
 *    My work (`my_work.ts`), MCP (`mcp_read.ts`, `mcp_write.ts`), page actions (`txns/review.ts`).
 *
 * SQL THAT ENFORCES REVIEW RULES (migrations `0023_expense_reviews.sql`, `0028_reimbursement_claims.sql`,
 * `0029_claim_review_conflicts.sql`; not rewritten, only documented — see also docs/expense-review-rules.md).
 * Changing a rule means changing BOTH this file and the migration-defined object, in a new migration:
 *  - table `expense_review_requests` + unique index `expense_review_active` .. one active round per
 *      transaction; decisions are kept after invalidation (history).
 *  - trigger `expense_review_scope` (BEFORE INSERT) .. rule 4: a request can only exist for an expense
 *      (amount_minor<0) and a member of the same organization.
 *  - view `expense_review_candidates` .. who may review at all: active, non-invited member whose role has
 *      ApproveTransactions and not ExplainOwnActions. (No submitter exclusion, no assignment.)
 *  - views `expense_review_transaction_conflicts` + `expense_review_purpose_conflicts` (0029) +
 *      `expense_review_conflicts` (rebuilt by 0029 as their union) .. rule 2: current and former
 *      transaction responsibles (incl. legacy splits), allocation overrides, current and former members of
 *      every purpose the expense is or was allocated to; rule 5: every membership (any state) of the
 *      claimant of a claim purpose the expense is allocated to, reason `claimant_of_claim_purpose`.
 *  - table `expense_purpose_responsible_history` + triggers `expense_purpose_responsible_snapshot_delete` /
 *      `_update` .. when an allocation is removed or re-pointed, snapshot the purpose's responsibles so
 *      reallocation cannot launder conflicts (rule 2 survives reallocation).
 *  - view `expense_responsibility_gaps` .. approval (not change requests) is refused while a responsible is
 *      no longer active and nobody active remains for an allocation; `decideExpense` reads it too.
 *  - triggers `expense_review_invalidated`, `expense_review_txn_edit`, `expense_review_purpose_edit`,
 *      `expense_review_allocations_{insert,update,delete}`, `expense_review_purpose_responsibles_*`,
 *      `expense_review_purpose_responsible_history_*`, `expense_review_responsible_history_*`,
 *      `expense_review_transaction_splits_*`, `expense_review_documents_{insert,update,delete}` ..
 *      invalidate the active round (stamping `invalidated_at`) on any material change: explanation,
 *      evidence reason, amount, responsibility, allocations, purpose name/notes/kind, or evidence set;
 *      `expense_review_invalidated` then resets the transaction and its expense purposes to `pending`
 *      and bumps the revision so stale forms fail. Comments and non-material row touches do not.
 *  - `purposes.status` is a CACHE of the funded expenses' review outcomes: written by `decideExpense`
 *      (the UPDATE purposes statement), by submission (`txns/submission.ts`, 'submitted') and reset by
 *      `expense_review_invalidated`. Historical purpose-level decisions remain readable in `purpose_audit`
 *      and `purposes.approval_*`; they are never promoted to an expense decision.
 *  - `expense_review_requests.basis` / `transfer_fee_minor` (CHECK 0..650000) + table
 *      `expense_review_claims` + `purposes.claim_id` + `claims` (0028) .. rule 5: a claims-basis round
 *      records the claims it relied on and the accepted transfer fee; existing rounds are 'reviewer'.
 *      A claims round is invalidated by the same triggers as any other round.
 *  - `mcp_write_guard` (migration 0019) .. delegated (AI) writes re-check grant, token, scope and role
 *      inside the same batch as the decision; also the abort guard of a fee-bearing claims approval.
 */

/** One authoritative eligibility projection. No submitter exclusion or reviewer assignment. */
export async function expenseReviews(db: D1Database, orgId: number, viewerMembershipIds: readonly number[] = [], onlyTransactionId: number | null = null): Promise<Map<number, ExpenseReview>> {
 // A single-expense read (detail page, decision, submission) never loads the whole org.
 const only = onlyTransactionId === null ? ['',[orgId]] as const : [' AND t.id=?2',[orgId,onlyTransactionId]] as const;
 const onlyRequest = onlyTransactionId === null ? '' : ' AND transaction_id=?2';
 const [txns, requests, candidates, conflicts, identities] = await Promise.all([
  qAll<{id:number;amount_minor:number;legacy_submitted:number}>(db,`SELECT t.id,t.amount_minor,EXISTS(SELECT 1 FROM allocations a JOIN purposes p ON p.id=a.purpose_id WHERE a.transaction_id=t.id AND p.status='submitted') AS legacy_submitted FROM transactions t WHERE t.org_id=?1${only[0]}`,[...only[1]]),
  qAll<RequestRow>(db,`SELECT r.*,(SELECT json_group_array(claim_id) FROM (SELECT claim_id FROM expense_review_claims WHERE request_id=r.id ORDER BY claim_id)) AS claim_ids_json FROM expense_review_requests r WHERE org_id=?1 AND invalidated_at IS NULL${onlyRequest}`,[...only[1]]),
  qAll<CandidateRow>(db,'SELECT * FROM expense_review_candidates WHERE org_id=?1 ORDER BY display_name COLLATE NOCASE,membership_id',[orgId]),
  qAll<ConflictRow>(db,`SELECT * FROM expense_review_conflicts WHERE org_id=?1${onlyRequest}`,[...only[1]]),
  qAll<{membership_id:number;display_name:string}>(db,'SELECT m.id AS membership_id,u.name AS display_name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=?1',[orgId])
 ]);
 const names = new Map(identities.map(m=>[m.membership_id,m.display_name]));
 const identity = (id:number):ReviewIdentity => ({membershipId:id,displayName:names.get(id) ?? 'Former member'});
 const byTxn = new Map(requests.map(r=>[r.transaction_id,r]));
 const conflictMap = new Map<number,ConflictRow[]>();
 for(const conflict of conflicts) conflictMap.set(conflict.transaction_id,[...(conflictMap.get(conflict.transaction_id) ?? []),conflict]);
 const result = new Map<number,ExpenseReview>();
 for(const t of txns) {
  const r=byTxn.get(t.id);
  const excludedReviewers:ExpenseReview['excludedReviewers']=[];
  const eligibleReviewers:EligibleReviewer[]=[];
  if(!isIncome(t.amount_minor)) for(const candidate of candidates) {
   const reasons=(conflictMap.get(t.id) ?? []).filter(c=>c.membership_id===candidate.membership_id);
   if(reasons.length) {
    // Prefer current responsibility over history, and attach all affected purposes.
    excludedReviewers.push({...identity(candidate.membership_id),excludedReason:REVIEW_EXCLUSION_PRIORITY.find(reason=>reasons.some(r=>r.reason===reason))!,purposeIds:[...new Set(reasons.flatMap(r=>r.purpose_id===null?[]:[r.purpose_id]))].sort((a,b)=>a-b)});
   } else eligibleReviewers.push({...identity(candidate.membership_id),roleName:candidate.role_name,avatarUrl:candidate.avatar_url});
  }
  const pending=!isIncome(t.amount_minor) && !!r && !r.outcome;
  const state:ReviewState=isIncome(t.amount_minor)?'not_required':r?.outcome ?? (pending?(eligibleReviewers.length?'pending_review':'no_eligible_reviewer'):t.legacy_submitted?'unknown':'needs_details');
  const excluded=excludedReviewers.find(c=>viewerMembershipIds.includes(c.membershipId));
  const eligible=eligibleReviewers.some(c=>viewerMembershipIds.includes(c.membershipId));
  result.set(t.id,{state,requestId:r?.id ?? null,revision:r?.revision ?? null,requestedAt:r ? isoAt(r.requested_at) : null,requestedBy:r?identity(r.requested_by_membership_id):null,eligibleReviewers,excludedReviewers,
   viewerCanDecide:pending && eligible,viewerIneligibleReason:isIncome(t.amount_minor)?null:excluded?.excludedReason ?? (!eligible?'approval_permission_required':!pending?'not_pending_review':null),
   decision:r?.outcome?{outcome:r.outcome,decidedAt:isoAt(r.decided_at!),decidedBy:r.decided_by_membership_id===null?null:identity(r.decided_by_membership_id),note:r.note,
    basis:r.basis,claimIds:(JSON.parse(r.claim_ids_json) as number[]),transferFeeMinor:r.transfer_fee_minor}:null});
 }
 return result;
}

export async function expenseReview(db:D1Database,orgId:number,transactionId:number,viewerMembershipIds:readonly number[]=[]):Promise<ExpenseReview> {
 const review=(await expenseReviews(db,orgId,viewerMembershipIds,transactionId)).get(transactionId);
 if(!review) throw error(404,'Transaction not found.');
 return review;
}
export function compactReview(review:ExpenseReview):ExpenseReviewSummary {
 return {state:review.state,requestedAt:review.requestedAt,firstReviewerName:review.eligibleReviewers[0]?.displayName ?? null,eligibleReviewerCount:review.eligibleReviewers.length,viewerCanDecide:review.viewerCanDecide};
}

/** Append after the transaction submission CAS; subsequent status-only purpose writes preserve the request. */
export function openExpenseReviewStatements(ctx:TxnCtx,transactionId:number,token:string,id=randomHex(24)):D1PreparedStatement[] {
 const now=nowMs();
 return [
  ctx.db.prepare('UPDATE expense_review_requests SET invalidated_at=?1 WHERE transaction_id=?2 AND invalidated_at IS NULL AND EXISTS(SELECT 1 FROM transactions WHERE id=?2 AND org_id=?3 AND mutation_token=?4)').bind(now,transactionId,ctx.org.id,token),
  ctx.db.prepare(`INSERT INTO expense_review_requests(id,org_id,transaction_id,revision,requested_at,requested_by_membership_id) SELECT ?1,org_id,id,revision,?2,?3 FROM transactions WHERE id=?4 AND org_id=?5 AND mutation_token=?6`).bind(id,now,ctx.memberRows.find(m=>m.user_id===ctx.user.id && m.removed_at===null && !m.invited)!.id,transactionId,ctx.org.id,token)
 ];
}

/** First committed decision wins. Eligibility and delegation are rechecked in the write itself. */
export async function decideExpense(ctx:TxnCtx,transactionId:number,revision:number,note:string,changes:boolean):Promise<ExpenseReview> {
 if(!ctx.can('ApproveTransactions')) throw error(403,'Approval permission required.');
 if(!Number.isSafeInteger(revision) || revision<0) throw error(400,'Current review request revision required.');
 note=note.trim();
 if(new TextEncoder().encode(note).length>8000 || (changes && !note)) throw error(400,'Supply a review note of up to 8,000 characters.');
 const mine=ctx.memberRows.find(m=>m.user_id===ctx.user.id && m.removed_at===null && !m.invited);
 if(!mine) throw error(403,'Active membership required.');
 const review=await expenseReview(ctx.db,ctx.org.id,transactionId,[mine.id]);
 if(review.state==='not_required') throw error(400,'Income notes require no approval or change request.');
 if(review.revision!==revision || !review.requestId || review.decision) throw error(409,'The review changed. Reload before deciding.');
 if(!review.viewerCanDecide) throw error(403,'A member responsible for this expense, now or before, cannot approve it.');
 const live=await qOne<{suppressed:number;offset_group_id:number|null;gap:number}>(ctx.db,'SELECT t.suppressed,t.offset_group_id,EXISTS(SELECT 1 FROM expense_responsibility_gaps g WHERE g.org_id=t.org_id AND g.transaction_id=t.id) AS gap FROM transactions t WHERE t.id=?1 AND t.org_id=?2',[transactionId,ctx.org.id]);
 if(!live || live.suppressed) throw error(409,'This transaction is suppressed. Unsuppress it before deciding.');
 if(live.offset_group_id !== null) throw error(409,'This transaction is ignored as an offsetting transfer. Restore the pair first.');
 if(!changes && live.gap) throw error(400,'A responsible member for this expense is no longer active. Reassign responsibility before approving.');
 const token=randomHex(24), now=nowMs(), outcome=changes?'changes_requested':'approved';
 const statements:D1PreparedStatement[]=[];
 if(ctx.delegation) statements.push(ctx.db.prepare(`INSERT INTO mcp_write_guard(valid) SELECT CASE WHEN EXISTS(
  SELECT 1 FROM mcp_grants g JOIN mcp_tokens t ON t.grant_id=g.id
  WHERE g.id=?1 AND g.user_id=?2 AND (g.org_id=?3 OR g.all_orgs=1) AND g.client_id=?4 AND g.revoked_at IS NULL
  AND t.token_hash=?5 AND t.expires_at>?6 AND EXISTS(SELECT 1 FROM json_each(g.scope_json) WHERE value='purposes:write')
  AND EXISTS(SELECT 1 FROM memberships m JOIN roles r ON r.id=m.role_id AND r.org_id=m.org_id WHERE m.id=?7 AND m.user_id=g.user_id AND m.org_id=?3 AND m.invited=0 AND m.removed_at IS NULL AND EXISTS(SELECT 1 FROM json_each(r.permissions) WHERE value='ViewTransactions'))
 ) THEN 1 ELSE 0 END`).bind(ctx.delegation.grantId,ctx.user.id,ctx.org.id,ctx.delegation.clientId,ctx.delegation.tokenHash,now,mine.id));
 statements.push(
  ctx.db.prepare(`UPDATE expense_review_requests SET outcome=?1,decided_at=?2,decided_by_membership_id=?3,note=?4,mutation_token=?5
   WHERE id=?6 AND transaction_id=?7 AND org_id=?8 AND revision=?9 AND invalidated_at IS NULL AND outcome IS NULL
   AND EXISTS(SELECT 1 FROM expense_review_candidates WHERE org_id=?8 AND membership_id=?3)
   AND NOT EXISTS(SELECT 1 FROM expense_review_conflicts WHERE org_id=?8 AND transaction_id=?7 AND membership_id=?3)
   AND EXISTS(SELECT 1 FROM transactions WHERE id=?7 AND org_id=?8 AND suppressed=0 AND offset_group_id IS NULL)
   AND (?10=1 OR NOT EXISTS(SELECT 1 FROM expense_responsibility_gaps WHERE org_id=?8 AND transaction_id=?7))`)
   .bind(outcome,now,mine.id,note,token,review.requestId,transactionId,ctx.org.id,revision,changes?1:0),
  ctx.db.prepare(`UPDATE transactions SET status=?1,approved_by_membership_id=?2,approved_at=CASE WHEN ?1='approved' THEN ?3 ELSE NULL END,approval_note=?4,updated_at=?3,revision=revision+1,mutation_token=?5
   WHERE id=?6 AND org_id=?7 AND EXISTS(SELECT 1 FROM expense_review_requests WHERE id=?8 AND mutation_token=?5)`)
   .bind(outcome,changes?null:mine.id,now,note,token,transactionId,ctx.org.id,review.requestId),
  purposeStatusStatement(ctx,transactionId,outcome,changes?null:mine.id,now,note,review.requestId,token),
  ctx.db.prepare(`INSERT INTO purpose_audit(org_id,purpose_id,actor_membership_id,action,previous_status,new_status,details,created_at)
   SELECT p.org_id,p.id,?1,?2,'submitted',p.status,?3,?4 FROM purposes p JOIN allocations a ON a.purpose_id=p.id
   WHERE a.transaction_id=?5 AND p.org_id=?6 AND EXISTS(SELECT 1 FROM expense_review_requests WHERE id=?7 AND mutation_token=?8)`)
   .bind(mine.id,`expense_${outcome}`,JSON.stringify({transactionId,requestId:review.requestId,note}),now,transactionId,ctx.org.id,review.requestId,token),
  ctx.db.prepare(`INSERT INTO transaction_audit(org_id,transaction_id,actor_membership_id,action,previous_status,new_status,details,created_at,actor_type,client_id)
   SELECT ?1,?2,?3,?4,'submitted',?4,?5,?6,?7,?8 WHERE EXISTS(SELECT 1 FROM expense_review_requests WHERE id=?9 AND mutation_token=?10)`)
   .bind(ctx.org.id,transactionId,mine.id,outcome,JSON.stringify({requestId:review.requestId,revision,note}),now,ctx.delegation?'AI':'human',ctx.delegation?.clientId ?? null,review.requestId,token),
  ctx.db.prepare(`INSERT INTO audit_events(actor_id,org_id,action,target,outcome,created_at,actor_type,delegated_user_id,client_id)
   SELECT ?1,?2,?3,?4,'committed',?5,?6,?7,?8 WHERE EXISTS(SELECT 1 FROM expense_review_requests WHERE id=?9 AND mutation_token=?10)`)
   .bind(ctx.delegation?null:ctx.user.id,ctx.org.id,`transaction.${outcome}`,`transaction:${transactionId}`,now,ctx.delegation?'AI':'human',ctx.delegation?ctx.user.id:null,ctx.delegation?.clientId ?? null,review.requestId,token),
  ctx.db.prepare('SELECT mutation_token=?1 AS won FROM expense_review_requests WHERE id=?2').bind(token,review.requestId)
 );
 const results=await ctx.db.batch<{won:number}>(statements);
 if(results.at(-1)?.results[0]?.won!==1) throw error(409,'The review or eligibility changed. Reload before deciding.');
 return {...review,state:outcome,viewerCanDecide:false,viewerIneligibleReason:'not_pending_review',decision:{outcome,decidedAt:isoAt(now),decidedBy:{membershipId:mine.id,displayName:mine.name},note,basis:'reviewer',claimIds:[],transferFeeMinor:0}};
}

/** Recompute the `purposes.status` cache of the expense purposes this transaction funds, after its
 * request `requestId` took `outcome` (guarded by the request's mutation token). */
function purposeStatusStatement(ctx:TxnCtx,transactionId:number,outcome:'approved'|'changes_requested',approverId:number|null,now:number,note:string,requestId:string,token:string):D1PreparedStatement {
 return ctx.db.prepare(`UPDATE purposes SET status=CASE
   WHEN EXISTS(SELECT 1 FROM allocations a JOIN expense_review_requests r ON r.transaction_id=a.transaction_id AND r.invalidated_at IS NULL WHERE a.purpose_id=purposes.id AND r.outcome='changes_requested') THEN 'changes_requested'
   WHEN NOT EXISTS(SELECT 1 FROM allocations a LEFT JOIN expense_review_requests r ON r.transaction_id=a.transaction_id AND r.invalidated_at IS NULL WHERE a.purpose_id=purposes.id AND (r.id IS NULL OR r.outcome IS NOT 'approved')) THEN 'approved'
   WHEN EXISTS(SELECT 1 FROM allocations a LEFT JOIN expense_review_requests r ON r.transaction_id=a.transaction_id AND r.invalidated_at IS NULL WHERE a.purpose_id=purposes.id AND r.id IS NULL) THEN 'pending'
   ELSE 'submitted' END,
   approved_by_membership_id=CASE WHEN ?1='approved' AND NOT EXISTS(SELECT 1 FROM allocations a LEFT JOIN expense_review_requests r ON r.transaction_id=a.transaction_id AND r.invalidated_at IS NULL WHERE a.purpose_id=purposes.id AND (r.id IS NULL OR r.outcome IS NOT 'approved')) THEN ?2 ELSE NULL END,
   approved_at=CASE WHEN ?1='approved' AND NOT EXISTS(SELECT 1 FROM allocations a LEFT JOIN expense_review_requests r ON r.transaction_id=a.transaction_id AND r.invalidated_at IS NULL WHERE a.purpose_id=purposes.id AND (r.id IS NULL OR r.outcome IS NOT 'approved')) THEN ?3 ELSE NULL END,
   approval_note=?4,updated_at=?5,revision=revision+1
   WHERE org_id=?6 AND kind='expense' AND id IN (SELECT purpose_id FROM allocations WHERE transaction_id=?7)
   AND EXISTS(SELECT 1 FROM expense_review_requests WHERE id=?8 AND mutation_token=?9)`)
   .bind(outcome,approverId,outcome==='approved'?now:null,note,now,ctx.org.id,transactionId,requestId,token);
}

/** Why a payout is or is not covered by approved reimbursement claims (rule 5). */
export type ClaimCoverageReason = 'covered' | 'not_expense' | 'no_allocations' | 'suppressed' | 'responsibility_gap' | 'non_claim_purpose' | 'claim_not_approved' | 'amount_mismatch' | 'purpose_shared' | 'below_claims_total' | 'fee_too_high';
export interface ClaimCoverage {
 covered: boolean;
 reason: ClaimCoverageReason;
 /** Claims behind the allocated purposes (sorted), whether covered or not. */
 claimIds: number[];
 /** Bank amount minus the allocations' total; the accepted transfer fee when covered (0..650000). */
 transferFeeMinor: number;
}

/**
 * Rule 5 in SQL, over transaction `?T` of organization `?O` (placeholders are replaced by the caller's
 * parameter numbers). Mirrors `claimCoverage()`; the write re-checks it so a race cannot approve a payout
 * whose allocations, claims or amounts changed after the read.
 */
function claimCoverageSql(T:string,O:string):string {
 return `EXISTS(SELECT 1 FROM transactions t WHERE t.id=${T} AND t.org_id=${O} AND t.amount_minor<0 AND t.suppressed=0)
  AND NOT EXISTS(SELECT 1 FROM expense_responsibility_gaps g WHERE g.org_id=${O} AND g.transaction_id=${T})
  AND EXISTS(SELECT 1 FROM allocations a WHERE a.transaction_id=${T})
  AND NOT EXISTS(SELECT 1 FROM allocations a JOIN purposes p ON p.id=a.purpose_id LEFT JOIN claims c ON c.id=p.claim_id
   WHERE a.transaction_id=${T} AND (c.id IS NULL OR p.org_id<>${O} OR p.kind<>'expense' OR p.suppressed<>0 OR c.org_id IS NOT ${O}
    OR c.status NOT IN ('approved','paid') OR a.amount_minor<>c.amount_minor
    OR EXISTS(SELECT 1 FROM allocations o WHERE o.purpose_id=a.purpose_id AND o.transaction_id<>a.transaction_id)))
  AND (SELECT -t.amount_minor-(SELECT COALESCE(SUM(a.amount_minor),0) FROM allocations a WHERE a.transaction_id=t.id) FROM transactions t WHERE t.id=${T}) BETWEEN 0 AND ${CLAIM_TRANSFER_FEE_MAX_MINOR}`;
}

/** Rule 5 read: is this payout approved through its claims if submitted now? Same conditions as
 * `claimCoverageSql`, with the first failing reason for UI and tests. */
export async function claimCoverage(db:D1Database,orgId:number,transactionId:number):Promise<ClaimCoverage> {
 const [t,rows]=await Promise.all([
  qOne<{amount_minor:number;suppressed:number;gap:number}>(db,'SELECT t.amount_minor,t.suppressed,EXISTS(SELECT 1 FROM expense_responsibility_gaps g WHERE g.org_id=t.org_id AND g.transaction_id=t.id) AS gap FROM transactions t WHERE t.id=?1 AND t.org_id=?2',[transactionId,orgId]),
  qAll<{amount_minor:number;purpose_org_id:number;kind:string;purpose_suppressed:number;claim_id:number|null;claim_org_id:number|null;claim_status:string|null;claim_amount_minor:number|null;shared:number}>(db,
   `SELECT a.amount_minor,p.org_id AS purpose_org_id,p.kind,p.suppressed AS purpose_suppressed,c.id AS claim_id,c.org_id AS claim_org_id,c.status AS claim_status,c.amount_minor AS claim_amount_minor,
     EXISTS(SELECT 1 FROM allocations o WHERE o.purpose_id=a.purpose_id AND o.transaction_id<>a.transaction_id) AS shared
    FROM allocations a JOIN purposes p ON p.id=a.purpose_id LEFT JOIN claims c ON c.id=p.claim_id WHERE a.transaction_id=?1 ORDER BY a.id`,[transactionId])
 ]);
 const claimIds=[...new Set(rows.flatMap(r=>r.claim_id===null?[]:[r.claim_id]))].sort((a,b)=>a-b);
 const transferFeeMinor=t?Math.abs(t.amount_minor)-rows.reduce((sum,r)=>sum+r.amount_minor,0):0;
 const result=(reason:ClaimCoverageReason):ClaimCoverage=>({covered:reason==='covered',reason,claimIds,transferFeeMinor});
 if(!t || isIncome(t.amount_minor)) return result('not_expense');
 if(!rows.length) return result('no_allocations');
 if(t.suppressed) return result('suppressed');
 if(t.gap) return result('responsibility_gap');
 if(rows.some(r=>r.claim_id===null || r.purpose_org_id!==orgId || r.kind!=='expense' || r.purpose_suppressed)) return result('non_claim_purpose');
 if(rows.some(r=>r.claim_org_id!==orgId || (r.claim_status!=='approved' && r.claim_status!=='paid'))) return result('claim_not_approved');
 if(rows.some(r=>r.amount_minor!==r.claim_amount_minor)) return result('amount_mismatch');
 if(rows.some(r=>r.shared)) return result('purpose_shared');
 if(transferFeeMinor<0) return result('below_claims_total');
 if(transferFeeMinor>CLAIM_TRANSFER_FEE_MAX_MINOR) return result('fee_too_high');
 return result('covered');
}

/**
 * Rule 5 write: statements that open this submission's round and approve it through `coverage.claimIds`
 * in the same batch. Append after the transaction submission CAS (token `token`) and after the
 * submission's purpose 'submitted' writes. The round is opened like any other, then converted to
 * `basis='claims'`/`approved` only if `claimCoverageSql` still holds with the same claims and fee; every
 * later write is guarded by the conversion's own token. A fee-bearing submission (allocations below the
 * bank amount) skipped the exact-allocation check, so if the conversion did not happen the batch aborts
 * through `mcp_write_guard` instead of leaving an inexact round open.
 * The claim approver may also be the payout's submitter or responsible member (accepted, ADR 0001
 * amendment); nobody is recorded as the decider (`decided_by_membership_id` NULL).
 */
export function approveThroughClaimsStatements(ctx:TxnCtx,transactionId:number,token:string,coverage:ClaimCoverage):D1PreparedStatement[] {
 if(!coverage.covered || !coverage.claimIds.length) throw new Error('approveThroughClaimsStatements needs a covered payout.');
 const requestId=randomHex(24), claimsToken=randomHex(24), now=nowMs();
 const mine=ctx.memberRows.find(m=>m.user_id===ctx.user.id && m.removed_at===null && !m.invited)!;
 const claimIds=JSON.stringify(coverage.claimIds), fee=coverage.transferFeeMinor;
 const won=`EXISTS(SELECT 1 FROM expense_review_requests WHERE id=?R AND mutation_token=?K)`;
 const details=JSON.stringify({transactionId,requestId,basis:'claims',claimIds:coverage.claimIds,transferFeeMinor:fee});
 const statements=[
  ...openExpenseReviewStatements(ctx,transactionId,token,requestId),
  ctx.db.prepare(`UPDATE expense_review_requests SET basis='claims',outcome='approved',decided_at=?1,decided_by_membership_id=NULL,note='',transfer_fee_minor=?2,mutation_token=?3
   WHERE id=?4 AND transaction_id=?5 AND org_id=?6 AND invalidated_at IS NULL AND outcome IS NULL
   AND EXISTS(SELECT 1 FROM transactions WHERE id=?5 AND org_id=?6 AND mutation_token=?7)
   AND ${claimCoverageSql('?5','?6')}
   AND (SELECT -t.amount_minor-(SELECT COALESCE(SUM(a.amount_minor),0) FROM allocations a WHERE a.transaction_id=t.id) FROM transactions t WHERE t.id=?5)=?2
   AND (SELECT json_group_array(claim_id) FROM (SELECT DISTINCT p.claim_id FROM allocations a JOIN purposes p ON p.id=a.purpose_id WHERE a.transaction_id=?5 ORDER BY p.claim_id))=?8`)
   .bind(now,fee,claimsToken,requestId,transactionId,ctx.org.id,token,claimIds),
  ctx.db.prepare(`INSERT INTO expense_review_claims(request_id,claim_id) SELECT ?1,value FROM json_each(?2) WHERE ${won.replace('?R','?1').replace('?K','?3')}`).bind(requestId,claimIds,claimsToken),
  ctx.db.prepare(`UPDATE transactions SET status='approved',approved_by_membership_id=NULL,approved_at=?1,approval_note='',updated_at=?1,revision=revision+1,mutation_token=?2
   WHERE id=?3 AND org_id=?4 AND ${won.replace('?R','?5').replace('?K','?6')}`).bind(now,token,transactionId,ctx.org.id,requestId,claimsToken),
  purposeStatusStatement(ctx,transactionId,'approved',null,now,'',requestId,claimsToken),
  ctx.db.prepare(`INSERT INTO purpose_audit(org_id,purpose_id,actor_membership_id,action,previous_status,new_status,details,created_at)
   SELECT p.org_id,p.id,?1,'expense_approved','submitted',p.status,?2,?3 FROM purposes p JOIN allocations a ON a.purpose_id=p.id
   WHERE a.transaction_id=?4 AND p.org_id=?5 AND ${won.replace('?R','?6').replace('?K','?7')}`).bind(mine.id,details,now,transactionId,ctx.org.id,requestId,claimsToken),
  ctx.db.prepare(`INSERT INTO transaction_audit(org_id,transaction_id,actor_membership_id,action,previous_status,new_status,details,created_at,actor_type,client_id)
   SELECT ?1,?2,?3,'approved','submitted','approved',?4,?5,?6,?7 WHERE ${won.replace('?R','?8').replace('?K','?9')}`)
   .bind(ctx.org.id,transactionId,mine.id,details,now,ctx.delegation?'AI':'human',ctx.delegation?.clientId ?? null,requestId,claimsToken),
  ctx.db.prepare(`INSERT INTO audit_events(actor_id,org_id,action,target,outcome,created_at,actor_type,delegated_user_id,client_id)
   SELECT ?1,?2,'transaction.approved_through_claims',?3,'committed',?4,?5,?6,?7 WHERE ${won.replace('?R','?8').replace('?K','?9')}`)
   .bind(ctx.delegation?null:ctx.user.id,ctx.org.id,`transaction:${transactionId}`,now,ctx.delegation?'AI':'human',ctx.delegation?ctx.user.id:null,ctx.delegation?.clientId ?? null,requestId,claimsToken)
 ];
 // Only a submission that skipped exactness must not fall back to an open round.
 if(fee>0) statements.push(ctx.db.prepare(`INSERT INTO mcp_write_guard(valid) SELECT CASE WHEN ${won.replace('?R','?1').replace('?K','?2')} THEN 1 ELSE 0 END
  WHERE EXISTS(SELECT 1 FROM transactions WHERE id=?3 AND mutation_token=?4)`).bind(requestId,claimsToken,transactionId,token));
 return statements;
}

/** Reviews the viewer can decide, as My work "review" items. `rows` are unsuppressed transactions. */
export function reviewQueueEntries<T extends { id: number; txn_date: string; counterparty: string; pocket_name: string; amount_minor: number }>(rows:readonly T[],reviews:ReadonlyMap<number,ExpenseReview>) {
 return rows.filter(t=>!isIncome(t.amount_minor) && reviews.get(t.id)?.viewerCanDecide).map(t=>({txnId:t.id,txnDate:t.txn_date,counterparty:t.counterparty,pocketName:t.pocket_name,amountMinor:t.amount_minor,purposeId:undefined as number|undefined,purposeName:undefined as string|undefined,review:reviews.get(t.id)!}));
}

/** The viewer's own expense is pending review and they cannot decide it (they submitted it or are
 * responsible for it): "waiting on someone else" in My work. Blocked reviews (nobody eligible) wait too. */
export function waitingOnOthers(review:ExpenseReview,viewerMembershipId:number,responsible:boolean):boolean {
 return isPendingReview(review.state) && !review.viewerCanDecide && (responsible || review.requestedBy?.membershipId===viewerMembershipId);
}

export async function expenseReviewQueue(db:D1Database,orgId:number,viewerMembershipIds:readonly number[]) {
 const reviews=await expenseReviews(db,orgId,viewerMembershipIds);
 const rows=await qAll<{id:number;txn_date:string;counterparty:string;pocket_name:string;amount_minor:number}>(db,`SELECT t.id,t.txn_date,t.counterparty,p.name AS pocket_name,t.amount_minor FROM transactions t JOIN pockets p ON p.id=t.pocket_id WHERE t.org_id=?1 AND t.suppressed=0 AND t.offset_group_id IS NULL ORDER BY t.txn_date,t.id`,[orgId]);
 return reviewQueueEntries(rows,reviews);
}
