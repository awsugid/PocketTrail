// Documentation still owed on allocated expenses (My work, digests, reminders).
import { qAll } from '../db';
import { effectiveResponsibles, purposeReady } from '#lib/purposes.ts';
import type { D1Database } from '#lib/d1.ts';

/** One expense purpose allocation that still needs documentation work.
 * `effective` resolves the allocation override → purpose members → the
 * transaction's inherited member. */
export interface OwedPurposeTask {
	txnId: number;
	txnDate: string;
	purposeId: number;
	purposeName: string;
	counterparty: string;
	pocketName: string;
	status: string;
	ready: boolean;
	effective: number[];
}

/** Purpose-derived documentation state for the action list, digests, and
 * reminders: work still owed on allocated expense transactions. A purpose is
 * owed when its evidence-or-Notes gate is unmet or changes were requested; a
 * transaction with an unallocated remainder is owed by its inherited member.
 * Legacy status/explanation predicates never apply to allocated expenses. */
export async function owedPurposeState(
	db: D1Database,
	orgId: number
): Promise<{
	owedPurposes: OwedPurposeTask[];
		remainders: Array<{ txnId: number; txnDate: string; counterparty: string; pocketName: string; remainderMinor: number; responsibleId: number | null }>;
		allocatedTxnIds: number[];
	}> {
	const rows = await qAll<{
		transaction_id: number;
		txn_date: string;
		counterparty: string;
		pocket_name: string;
		txn_responsible: number | null;
		purpose_id: number;
		purpose_name: string;
		purpose_status: string;
		notes: string;
		override_id: number | null;
		evidence_count: number;
		purpose_resp: string | null;
	}>(
		db,
		`SELECT a.transaction_id, t.txn_date, t.counterparty, p2.name AS pocket_name, t.responsible_membership_id AS txn_responsible,
		        a.purpose_id, pu.name AS purpose_name, pu.status AS purpose_status, pu.notes,
		        a.responsible_membership_id AS override_id,
		        (SELECT COUNT(*) FROM documents d WHERE d.purpose_id = pu.id AND d.kind = 'evidence' AND d.superseded = 0) AS evidence_count,
		        (SELECT GROUP_CONCAT(pr.membership_id) FROM purpose_responsibles pr WHERE pr.purpose_id = pu.id) AS purpose_resp
		 FROM allocations a
		 JOIN transactions t ON t.id = a.transaction_id AND t.org_id = ?1 AND t.suppressed = 0 AND t.amount_minor < 0
		 JOIN pockets p2 ON p2.id = t.pocket_id
		 JOIN purposes pu ON pu.id = a.purpose_id AND pu.kind = 'expense'
		 ORDER BY t.txn_date, t.id, a.id`,
		[orgId]
	);
	const owedPurposes: OwedPurposeTask[] = [];
	for (const row of rows) {
		const ready = purposeReady('expense', row.notes, row.evidence_count);
		if (ready && row.purpose_status !== 'changes_requested') continue;
		const purposeResp = (row.purpose_resp ?? '')
			.split(',')
			.map((id) => Number(id))
			.filter((id) => Number.isInteger(id) && id > 0);
		owedPurposes.push({
			txnId: row.transaction_id,
			txnDate: row.txn_date,
			purposeId: row.purpose_id,
			purposeName: row.purpose_name,
			counterparty: row.counterparty,
			pocketName: row.pocket_name,
			status: row.purpose_status,
			ready,
			effective: effectiveResponsibles(row.override_id, purposeResp, row.txn_responsible)
		});
	}
	const remainderRows = await qAll<{
		id: number;
		txn_date: string;
		counterparty: string;
		pocket_name: string;
		responsible_membership_id: number | null;
		remainder: number;
	}>(
		db,
		`SELECT t.id, t.txn_date, t.counterparty, p2.name AS pocket_name, t.responsible_membership_id, abs(t.amount_minor) - (SELECT COALESCE(SUM(a2.amount_minor), 0) FROM allocations a2 WHERE a2.transaction_id = t.id) AS remainder
		 FROM transactions t JOIN pockets p2 ON p2.id = t.pocket_id
		 WHERE t.org_id = ?1 AND t.suppressed = 0 AND t.amount_minor < 0
		   AND EXISTS (SELECT 1 FROM allocations a3 WHERE a3.transaction_id = t.id)
		   AND abs(t.amount_minor) <> (SELECT COALESCE(SUM(a4.amount_minor), 0) FROM allocations a4 WHERE a4.transaction_id = t.id)
		 ORDER BY t.txn_date, t.id`,
		[orgId]
	);
	return {
		owedPurposes,
		remainders: remainderRows.map((row) => ({
			txnId: row.id,
			txnDate: row.txn_date,
			counterparty: row.counterparty,
			pocketName: row.pocket_name,
			remainderMinor: row.remainder,
			responsibleId: row.responsible_membership_id
		})),
		allocatedTxnIds: [...new Set(rows.map((row) => row.transaction_id))]
	};
}

/** One submitted expense purpose awaiting an independent reviewer. */
