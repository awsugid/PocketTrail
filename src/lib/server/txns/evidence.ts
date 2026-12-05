import { isIncome } from '#lib/domain.ts';
// Transaction evidence: upload, move to a purpose, authenticated download.
import { error } from '@sveltejs/kit';
import { nowMs, qOne } from '../db';
import { randomHex } from '../tokens';
import { docById, txnById } from '../rows';
import { sniffDocType } from '../purposes';
import { isoAt, fmtSize } from '#lib/fmt.ts';
import { r2Bytes, type R2Bucket } from '#lib/d1.ts';
import { incomeRecipientsOf, mayDocument } from './access';
import { me } from './context';
import type { TxnCtx } from './context';
import { byteLen, formInt, formStr } from './forms';
import { auditEventStatement, auditStatement, commitMutation, destination, requireRevision } from './mutation';

export function evidenceItem(d: import('../rows').DocRow, slug: string, uploadedBy: string | null): EvidenceItem {
	return { id: String(d.id), url: `/org/${slug}/documents/${d.id}`, filename: d.filename, contentType: d.content_type, sizeBytes: d.size_bytes, sizeDisplay: fmtSize(d.size_bytes), note: d.note, uploadedBy, createdAt: isoAt(d.created_at) };
}

export interface EvidenceItem { id: string; url: string; filename: string; contentType: string | null; sizeBytes?: number | null; note?: string | null; uploadedBy?: string | null; /** ISO-8601 UTC instant. */ createdAt?: string | null; sizeDisplay: string }

/** POST ?/document. Magic-byte content detection; the R2 object is written
 * first, and on a losing CAS it is retained for recovery rather than deleted. */
export async function uploadDocument(ctx: TxnCtx, txnId: number, form: FormData): Promise<never> {
	const t = await txnById(ctx.db, ctx.org.id, txnId);
	if (!t) throw error(404, 'Transaction not found.');
	if (!isIncome(t.amount_minor) || !(await mayDocument(ctx, t))) throw error(403, 'Income documentation access denied.');
	const value = form.get('file');
	const file = value instanceof File ? value : null;
	if (file === null) throw error(400, 'Choose a supporting document.');
	requireRevision(form, t);
	if (file.size === 0 || file.size > 10 * 1024 * 1024) {
		throw error(400, 'Supporting documents must be between 1 byte and 10 MB.');
	}
	const bytes = new Uint8Array(await file.arrayBuffer());
	const contentType = sniffDocType(bytes);
	if (contentType === null) throw error(400, 'Upload a PDF, PNG, or JPEG document.');
	const note = formStr(form, 'note');
	if (byteLen(note) > 2000) {
		throw error(400, 'Document note must be at most 2,000 characters.');
	}
	const bucket: R2Bucket | null = ctx.env.DOCUMENTS ?? null;
	if (!bucket) throw error(503, 'Private document storage is not configured.');
	const token = randomHex(24);
	const key = `org/${ctx.org.id}/transactions/${txnId}/${token}`;
	await bucket.put(key, bytes);
	const now = nowMs();
	// Income keeps its approval history untouched; only expenses reopen.
	const update = ctx.db
		.prepare(
			"UPDATE transactions SET status=CASE WHEN amount_minor>0 THEN status ELSE 'pending' END,approved_at=CASE WHEN amount_minor>0 THEN approved_at ELSE NULL END,approved_by_membership_id=CASE WHEN amount_minor>0 THEN approved_by_membership_id ELSE NULL END,approval_note=CASE WHEN amount_minor>0 THEN approval_note ELSE '' END,updated_at=?1,revision=revision+1,mutation_token=?2 WHERE id=?3 AND org_id=?4 AND revision=?5"
		)
		.bind(now, token, txnId, ctx.org.id, t.revision);
	const insert = ctx.db
		.prepare(
			"INSERT INTO documents(org_id,transaction_id,kind,r2_key,filename,content_type,size_bytes,note,uploaded_by_membership_id,created_at) SELECT ?1,?2,'evidence',?3,?4,?5,?6,?7,?8,?9 WHERE EXISTS(SELECT 1 FROM transactions WHERE id=?2 AND mutation_token=?10)"
		)
		.bind(ctx.org.id, txnId, key, file.name, contentType, bytes.length, note, me(ctx).id, now, token);
	const won = await commitMutation(ctx, txnId, token, [
		update,
		insert,
		auditStatement(ctx, t, 'evidence_attached', isIncome(t.amount_minor) ? t.status : 'pending', { filename: file.name, note }, token),
		auditEventStatement(ctx, txnId, 'transaction.evidence_attached', token)
	]);
	if (!won) {
		// Retain the unattached private object for recovery rather than delete evidence.
		throw error(409, 'The transaction changed during upload. Reload and attach the document again.');
	}
	return destination(ctx, txnId, isIncome(t.amount_minor) ? 'Income attachment retained; no approval required' : 'Evidence retained; transaction requires review');
}

/** Move legacy transaction evidence to one allocated purpose atomically. */
export async function moveEvidence(ctx: TxnCtx, txnId: number, form: FormData): Promise<never> {
	const t = await txnById(ctx.db, ctx.org.id, txnId);
	if (!t) throw error(404, 'Transaction not found.');
	if (isIncome(t.amount_minor) || !ctx.can('DocumentTransactions')) throw error(403, 'Documentation access denied.');
	requireRevision(form, t);
	const documentId = formInt(form, 'documentId');
	const purposeId = formInt(form, 'purposeId');
	if (documentId === null || purposeId === null) throw error(400, 'Choose evidence and a purpose.');
	const document = await docById(ctx.db, ctx.org.id, documentId);
	if (!document || document.transaction_id !== txnId || document.purpose_id !== null || document.kind !== 'evidence' || document.superseded !== 0) throw error(404, 'Unassigned evidence not found.');
	const allocation = await qOne<{ id: number }>(ctx.db, 'SELECT id FROM allocations WHERE org_id=?1 AND transaction_id=?2 AND purpose_id=?3', [ctx.org.id, txnId, purposeId]);
	if (!allocation) throw error(400, 'Choose a purpose allocated to this transaction.');
	const token = randomHex(24);
	const won = await commitMutation(ctx, txnId, token, [
		ctx.db.prepare('UPDATE transactions SET updated_at=?1,revision=revision+1,mutation_token=?2 WHERE id=?3 AND org_id=?4 AND revision=?5').bind(nowMs(), token, txnId, ctx.org.id, t.revision),
		ctx.db.prepare("UPDATE documents SET purpose_id=?1,transaction_id=NULL WHERE id=?2 AND org_id=?3 AND transaction_id=?4 AND purpose_id IS NULL AND kind='evidence' AND superseded=0 AND EXISTS(SELECT 1 FROM transactions WHERE id=?4 AND mutation_token=?5) AND EXISTS(SELECT 1 FROM allocations WHERE org_id=?3 AND transaction_id=?4 AND purpose_id=?1)").bind(purposeId, documentId, ctx.org.id, txnId, token),
		auditStatement(ctx, t, 'evidence_attached', t.status, { filename: document.filename, purposeId }, token),
		auditEventStatement(ctx, txnId, 'transaction.evidence_attached', token)
	]);
	if (!won) throw error(409, 'The transaction changed. Reload before moving evidence.');
	return destination(ctx, txnId, 'Evidence moved to purpose');
}

/** GET /org/:slug/documents/:id. Same-org lookup first; without
 * ViewTransactions only income recipients of the tied income transaction may
 * download (purpose evidence requires ViewTransactions). Missing bucket
 * content reports 404 while the metadata row stays. */
export async function downloadDocument(ctx: TxnCtx, documentId: number, download = false): Promise<Response> {
	const document = await docById(ctx.db, ctx.org.id, documentId);
	if (!document) throw error(404, 'Document not found.');
	if (!ctx.can('ViewTransactions')) {
		if (document.transaction_id === null) throw error(403, 'Document access denied.');
		const t = await txnById(ctx.db, ctx.org.id, document.transaction_id);
		if (!t) throw error(404, 'Transaction not found.');
		if (!isIncome(t.amount_minor) || !(await incomeRecipientsOf(ctx, t)).includes(me(ctx).id)) {
			throw error(403, 'Document access denied.');
		}
	}
	const bucket: R2Bucket | null = ctx.env.DOCUMENTS ?? null;
	if (!bucket) throw error(503, 'Private document storage unavailable.');
	const object = await bucket.get(document.r2_key);
	if (!object) throw error(404, 'Document content is unavailable; its historical record is retained.');
	const bytes = await r2Bytes(object);
	const filename = [...document.filename]
		.filter((c) => /[A-Za-z0-9._\- ]/.test(c))
		.slice(0, 160)
		.join('');
	const allowed = ['application/pdf', 'image/png', 'image/jpeg'].includes(document.content_type);
	return new Response(bytes, {
		headers: {
			'Content-Type': allowed ? document.content_type : 'application/octet-stream',
			'Content-Disposition': `${download || !allowed ? 'attachment' : 'inline'}; filename="${filename === '' ? 'document' : filename}"`,
			'Cache-Control': 'private, no-store',
			'X-Content-Type-Options': 'nosniff',
			'Content-Security-Policy': "frame-ancestors 'self'"
		}
	});
}
