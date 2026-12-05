// Purpose rows and the read queries over them (allocations, responsibles, evidence, messages, audit).
import { qAll, qOne } from '../db';
import type { PurposeKind } from '#lib/purposes.ts';
import type { D1Database } from '#lib/d1.ts';

export interface PurposeRow {
	id: number;
	org_id: number;
	name: string;
	kind: PurposeKind;
	notes: string;
	status: string;
	approved_by_membership_id: number | null;
	approved_at: number | null;
	approval_note: string;
	suppressed: number;
	suppressed_by_membership_id: number | null;
	suppressed_reason: string;
	suppressed_at: number | null;
	created_by_membership_id: number;
	source_split_id: number | null;
	created_at: number;
	updated_at: number;
	revision: number;
	mutation_token: string;
}

export interface AllocationRow {
	id: number;
	org_id: number;
	purpose_id: number;
	transaction_id: number;
	amount_minor: number;
	responsible_membership_id: number | null;
	created_at: number;
}

/** Allocation joined with its purpose, as the transaction view needs it. */
export interface TxnAllocationView {
	id: number;
	purpose_id: number;
	transaction_id: number;
	amount_minor: number;
	responsible_membership_id: number | null;
	purpose_name: string;
	purpose_kind: PurposeKind;
	purpose_status: string;
	purpose_revision: number;
	purpose_notes: string;
}

export async function purposeById(db: D1Database, orgId: number, id: number): Promise<PurposeRow | null> {
	return qOne<PurposeRow>(db, 'SELECT * FROM purposes WHERE id = ?1 AND org_id = ?2', [id, orgId]);
}

export async function allocationsOfTxn(db: D1Database, txnId: number): Promise<TxnAllocationView[]> {
	return qAll<TxnAllocationView>(
		db,
		`SELECT a.id, a.purpose_id, a.transaction_id, a.amount_minor, a.responsible_membership_id,
		        p.name AS purpose_name, p.kind AS purpose_kind, p.status AS purpose_status, p.revision AS purpose_revision, p.notes AS purpose_notes
		 FROM allocations a JOIN purposes p ON p.id = a.purpose_id
		 WHERE a.transaction_id = ?1 ORDER BY a.id`,
		[txnId]
	);
}

export interface PurposeAllocationView {
	id: number;
	transaction_id: number;
	amount_minor: number;
	responsible_membership_id: number | null;
	txn_date: string;
	txn_time: string | null;
	counterparty: string;
	bank_id: string | null;
	amount_minor_signed: number;
	pocket_name: string;
}

export async function allocationsOfPurpose(db: D1Database, purposeId: number): Promise<PurposeAllocationView[]> {
	return qAll<PurposeAllocationView>(
		db,
		`SELECT a.id, a.transaction_id, a.amount_minor, a.responsible_membership_id,
		        t.txn_date, t.txn_time, t.counterparty, t.bank_id, t.amount_minor AS amount_minor_signed,
		        p.name AS pocket_name
		 FROM allocations a
		 JOIN transactions t ON t.id = a.transaction_id
		 JOIN pockets p ON p.id = t.pocket_id
		 WHERE a.purpose_id = ?1 ORDER BY t.txn_date DESC, t.id DESC`,
		[purposeId]
	);
}

export async function purposeResponsibles(db: D1Database, purposeId: number): Promise<number[]> {
	const rows = await qAll<{ membership_id: number }>(db, 'SELECT membership_id FROM purpose_responsibles WHERE purpose_id = ?1 ORDER BY membership_id', [purposeId]);
	return rows.map((r) => r.membership_id);
}

export async function purposeResponsibleHistory(db: D1Database, purposeId: number): Promise<number[]> {
	const rows = await qAll<{ membership_id: number }>(db, 'SELECT membership_id FROM purpose_responsible_history WHERE purpose_id = ?1 ORDER BY membership_id', [purposeId]);
	return rows.map((r) => r.membership_id);
}

export interface PurposeMessageRow {
	id: number;
	body_md: string;
	created_at: number;
	author_name: string;
	author_handle: string;
	author_picture: string | null;
	author_membership_id: number;
}

export async function messagesOf(db: D1Database, purposeId: number): Promise<PurposeMessageRow[]> {
	return qAll<PurposeMessageRow>(
		db,
		`SELECT m.id, m.body_md, m.created_at, m.author_membership_id,
		        u.name AS author_name, m2.handle AS author_handle, u.picture AS author_picture
		 FROM purpose_messages m
		 JOIN memberships m2 ON m2.id = m.author_membership_id
		 JOIN users u ON u.id = m2.user_id
		 WHERE m.purpose_id = ?1 ORDER BY m.id`,
		[purposeId]
	);
}

export async function purposeEvidenceOf(db: D1Database, purposeId: number) {
	return qAll<{ id: number; filename: string; content_type: string; size_bytes: number; note: string; created_at: number; uploader_name: string }>(
		db,
		"SELECT d.id, d.filename, d.content_type, d.size_bytes, d.note, d.created_at, u.name AS uploader_name FROM documents d JOIN memberships m ON m.id = d.uploaded_by_membership_id JOIN users u ON u.id = m.user_id WHERE d.purpose_id = ?1 AND d.kind = 'evidence' AND d.superseded = 0 ORDER BY d.id",
		[purposeId]
	);
}

export interface PurposeAuditRow {
	action: string;
	previous_status: string | null;
	new_status: string | null;
	details: string;
	created_at: number;
	author_name: string;
}

export async function purposeAuditOf(db: D1Database, purposeId: number): Promise<PurposeAuditRow[]> {
	return qAll<PurposeAuditRow>(
		db,
		`SELECT a.action, a.previous_status, a.new_status, a.details, a.created_at, u.name AS author_name
		 FROM purpose_audit a JOIN memberships m ON m.id = a.actor_membership_id JOIN users u ON u.id = m.user_id
		 WHERE a.purpose_id = ?1 ORDER BY a.id DESC LIMIT 100`,
		[purposeId]
	);
}

export async function purposesOfKind(db: D1Database, orgId: number, kind: PurposeKind | null): Promise<Array<{ id: number; name: string; kind: PurposeKind }>> {
	return qAll(
		db,
		kind === null
			? 'SELECT id, name, kind FROM purposes WHERE org_id = ?1 ORDER BY kind, lower(name)'
			: 'SELECT id, name, kind FROM purposes WHERE org_id = ?1 AND kind = ?2 ORDER BY lower(name)',
		kind === null ? [orgId] : [orgId, kind]
	);
}
