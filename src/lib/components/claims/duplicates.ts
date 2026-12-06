// The "Mungkin dobel" preview while a claim form is being filled in: hashes the
// picked receipt in the browser (Web Crypto; the file is not uploaded for this)
// and asks /reimburse/baru/cek. Non-blocking: any failure just shows no warning.

export interface DuplicatePreview {
	sameReceipt: boolean;
	sameDetails: boolean;
	possibleDuplicate: boolean;
}

const hashes = new WeakMap<File, Promise<string>>();

async function sha256Of(file: File): Promise<string> {
	let pending = hashes.get(file);
	if (!pending) {
		pending = file.arrayBuffer().then(async (buffer) => {
			const digest = await crypto.subtle.digest('SHA-256', buffer);
			return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
		});
		hashes.set(file, pending);
	}
	return pending;
}

export async function previewDuplicates(input: { file: File | null; amount: string; purchaseDate: string; excludeClaimId?: number }): Promise<DuplicatePreview | null> {
	try {
		const params = new URLSearchParams({ amount: input.amount, date: input.purchaseDate });
		if (input.file && input.file.size <= 5 * 1024 * 1024 && crypto.subtle) params.set('sha256', await sha256Of(input.file));
		if (input.excludeClaimId) params.set('exclude', String(input.excludeClaimId));
		const response = await fetch(`/reimburse/baru/cek?${params}`, { headers: { accept: 'application/json' } });
		return response.ok ? ((await response.json()) as DuplicatePreview) : null;
	} catch {
		return null;
	}
}
