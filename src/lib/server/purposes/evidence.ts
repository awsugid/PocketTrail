// Purpose evidence upload and content sniffing.
import { error } from '@sveltejs/kit';
import { nowMs } from '../db';
import { randomHex } from '../tokens';
import type { TxnCtx } from '../txns';
import type { D1PreparedStatement, R2Bucket } from '#lib/d1.ts';
import { commitPurposeMutation, purposeAuditStatement } from './mutation';
import { purposeById, purposeResponsibles } from './rows';
import { byteLen, destination, formStr, me } from './shared';

const PDF_SIG = [0x25, 0x50, 0x44, 0x46, 0x2d];

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const JPEG_SIG = [0xff, 0xd8, 0xff];

const startsWith = (bytes: Uint8Array, sig: readonly number[]): boolean => sig.every((b, i) => bytes[i] === b);

/** Magic-byte content detection shared with the transaction evidence upload. */
export function sniffDocType(bytes: Uint8Array): string | null {
	if (startsWith(bytes, PDF_SIG)) return 'application/pdf';
	if (startsWith(bytes, PNG_SIG)) return 'image/png';
	if (startsWith(bytes, JPEG_SIG)) return 'image/jpeg';
	return null;
}

/** POST ?/evidence. Purpose-level supporting documents; attaching reopens. */
export async function uploadPurposeEvidence(ctx: TxnCtx, purposeId: number, form: FormData): Promise<never> {
	const p = await purposeById(ctx.db, ctx.org.id, purposeId);
	if (!p) throw error(404, 'Purpose not found.');
	const responsibleIds = await purposeResponsibles(ctx.db, p.id);
	const mine = me(ctx);
	if (!ctx.can('DocumentTransactions') && !responsibleIds.includes(mine.id)) {
		throw error(403, 'Only a responsible member or a documentation role can attach documents.');
	}
	const value = form.get('file');
	const file = value instanceof File ? value : null;
	if (file === null) throw error(400, 'Choose a supporting document.');
	if (formStr(form, 'revision') !== String(p.revision)) {
		throw error(409, 'This purpose is out of date. Reload before attaching a document.');
	}
	if (file.size === 0 || file.size > 10 * 1024 * 1024) throw error(400, 'Supporting documents must be between 1 byte and 10 MB.');
	const bytes = new Uint8Array(await file.arrayBuffer());
	const contentType = sniffDocType(bytes);
	if (contentType === null) throw error(400, 'Upload a PDF, PNG, or JPEG document.');
	const note = formStr(form, 'note');
	if (byteLen(note) > 2000) throw error(400, 'Document note must be at most 2,000 characters.');
	const bucket: R2Bucket | null = ctx.env.DOCUMENTS ?? null;
	if (!bucket) throw error(503, 'Private document storage is not configured.');
	const token = randomHex(24);
	const key = `org/${ctx.org.id}/purposes/${purposeId}/${token}`;
	await bucket.put(key, bytes);
	const reopen = p.kind === 'expense' && p.status !== 'pending';
	const statements: D1PreparedStatement[] = [
		ctx.db
			.prepare(
				`UPDATE purposes SET ${reopen ? "status='pending',approved_by_membership_id=NULL,approved_at=NULL,approval_note=''," : ''}updated_at=?1,revision=revision+1,mutation_token=?2 WHERE id=?3 AND org_id=?4 AND revision=?5`
			)
			.bind(nowMs(), token, p.id, ctx.org.id, p.revision),
		ctx.db
			.prepare(
				"INSERT INTO documents(org_id,purpose_id,kind,r2_key,filename,content_type,size_bytes,note,uploaded_by_membership_id,created_at) SELECT ?1,?2,'evidence',?3,?4,?5,?6,?7,?8,?9 WHERE EXISTS(SELECT 1 FROM purposes WHERE id=?2 AND mutation_token=?10)"
			)
			.bind(ctx.org.id, purposeId, key, file.name, contentType, bytes.length, note, mine.id, nowMs(), token),
		purposeAuditStatement(ctx, p, mine.id, 'evidence_attached', reopen ? 'pending' : p.status, { filename: file.name, note }, token)
	];
	const won = await commitPurposeMutation(ctx, purposeId, token, statements);
	if (!won) throw error(409, 'The purpose changed during upload. Reload and attach the document again.');
	return destination(ctx, purposeId, reopen ? 'Evidence attached; the purpose requires review again' : 'Evidence attached');
}
