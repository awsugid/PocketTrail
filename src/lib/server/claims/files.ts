// Claim file validation and storage. Receipts and transfer proof live in the
// private DOCUMENTS bucket under `claims/…`, never public (unlike org logos),
// and are validated by magic bytes here, not by the browser's claim. The
// purpose and transaction evidence checks (`sniffDocType`) stay PDF/PNG/JPEG
// and 10 MB; this claims-only check adds WEBP and a 5 MB cap.

import { sniffDocType } from '../purposes/evidence';
import { randomHex } from '../tokens';
import { CLAIM_RECEIPT_MAX_BYTES, type ClaimReceiptContentType } from '#lib/claims.ts';
import type { R2Bucket } from '#lib/d1.ts';
import { ClaimError } from './errors';

/** An uploaded file as the services take it (a route reads `File` into this). */
export interface ClaimUpload {
	bytes: Uint8Array;
	/** The client's file name; stored for display only, never used as a path. */
	filename: string;
}

const hasAt = (bytes: Uint8Array, offset: number, text: string): boolean =>
	text.split('').every((ch, i) => bytes[offset + i] === ch.charCodeAt(0));

/**
 * PDF, PNG, JPEG (via `sniffDocType`) and WEBP (`RIFF<size>WEBP`). Anything else,
 * including a file renamed to .jpg, is null.
 */
export function sniffReceiptType(bytes: Uint8Array): ClaimReceiptContentType | null {
	if (bytes.length >= 12 && hasAt(bytes, 0, 'RIFF') && hasAt(bytes, 8, 'WEBP')) return 'image/webp';
	return sniffDocType(bytes) as ClaimReceiptContentType | null;
}

/** A file that passed `validateClaimUpload`. */
export interface ValidatedClaimUpload extends ClaimUpload {
	contentType: ClaimReceiptContentType;
}

/** 1 byte to 5 MB and a supported type; throws `ClaimError` otherwise. */
export function validateClaimUpload(upload: ClaimUpload | null | undefined): ValidatedClaimUpload {
	if (!upload) throw new ClaimError('receipt_required', 'Attach a file.');
	if (upload.bytes.length === 0) throw new ClaimError('file_empty', 'The file is empty.');
	if (upload.bytes.length > CLAIM_RECEIPT_MAX_BYTES) throw new ClaimError('file_too_large', 'The file is larger than 5 MB.');
	const contentType = sniffReceiptType(upload.bytes);
	if (contentType === null) throw new ClaimError('file_type_unsupported', 'Upload a PDF, PNG, JPEG or WEBP file.');
	return { ...upload, filename: cleanFilename(upload.filename), contentType };
}

/** Display name only: no path parts, no control characters, at most 200 characters. */
export function cleanFilename(name: string): string {
	const base = name.split(/[\\/]/).pop() ?? '';
	// eslint-disable-next-line no-control-regex
	const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
	return cleaned === '' ? 'file' : cleaned;
}

/** Lowercase hex SHA-256 of the bytes (Web Crypto, available in Workers and Node). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer);
	return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** A stored claim object ready to be referenced by a `claim_files` row. */
export interface StoredClaimFile {
	key: string;
	sha256: string;
	filename: string;
	contentType: ClaimReceiptContentType;
	sizeBytes: number;
}

/**
 * Writes the object first, then the caller commits the D1 batch; a losing
 * compare-and-swap leaves the object behind for recovery, like evidence. Never
 * delete a claim object: an approval `documents` row points at the receipt's key.
 * `claimId` is null for a first submission (the id does not exist yet).
 */
export async function storeClaimFile(bucket: R2Bucket | null, claimId: number | null, upload: ValidatedClaimUpload): Promise<StoredClaimFile> {
	if (!bucket) throw new ClaimError('storage_unavailable', 'Private document storage is not configured.');
	const key = `claims/${claimId ?? 'new'}/${randomHex(24)}`;
	const sha256 = await sha256Hex(upload.bytes);
	await bucket.put(key, upload.bytes, { httpMetadata: { contentType: upload.contentType } });
	return { key, sha256, filename: upload.filename, contentType: upload.contentType, sizeBytes: upload.bytes.length };
}
