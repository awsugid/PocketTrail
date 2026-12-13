// Encryption of the per-organization ticketing token (ADR 0014). AES-GCM with a key derived
// (HKDF-SHA-256) from the existing deployment secret SECRET_SESSION_KEY, domain-separated by
// `info`, so no new Worker secret is needed. Stored form: `v1.<base64url iv>.<base64url ciphertext>`.

const INFO = 'pockettrail:ticketing-token:v1';
const enc = new TextEncoder();

const toB64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64 = (text: string): Uint8Array<ArrayBuffer> => {
	const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
	return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
};

async function tokenKey(secret: string | undefined): Promise<CryptoKey> {
	if (!secret || secret.length < 32) throw new Error('SECRET_SESSION_KEY is not configured; the ticketing token cannot be protected.');
	const base = await crypto.subtle.importKey('raw', enc.encode(secret), 'HKDF', false, ['deriveKey']);
	return crypto.subtle.deriveKey(
		{ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode(INFO) },
		base,
		{ name: 'AES-GCM', length: 256 },
		false,
		['encrypt', 'decrypt']
	);
}

export async function encryptToken(secret: string | undefined, token: string): Promise<string> {
	const key = await tokenKey(secret);
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(token)));
	return `v1.${toB64(iv)}.${toB64(cipher)}`;
}

/** Throws when the blob is malformed, tampered with, or the secret changed. */
export async function decryptToken(secret: string | undefined, blob: string): Promise<string> {
	const [version, iv, cipher] = blob.split('.');
	if (version !== 'v1' || !iv || !cipher) throw new Error('Unrecognized ticketing token format.');
	const key = await tokenKey(secret);
	const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv) }, key, fromB64(cipher));
	return new TextDecoder().decode(plain);
}
