// "Possible duplicate" (work package B, plan §3.5): same receipt across claimants, same
// claimant + amount + date, never blocking, never leaking another claimant's claim to a viewer
// who may not open it.
import { beforeEach, describe, expect, it } from 'vitest';
import {
	duplicateFlags,
	previewDuplicates,
	relatedClaimIds,
	requestClaimChanges,
	resubmitClaim,
	sha256Hex,
	submitClaim,
	withdrawClaim
} from '../src/lib/server/claims';
import { bytesOf, claimsWorld, receipt, submit, type World } from './helpers/claims_world';

let w: World;
beforeEach(() => {
	w = claimsWorld();
});

describe('same receipt', () => {
	it('flags both claims when two claimants submit identical bytes, and warns without blocking', async () => {
		const first = await submit(w, 'c1', { salt: 42, amountMinor: 100 });
		const result = await submitClaim(w.env, w.actor('c2'), { receipt: receipt(42), amountMinor: 999, purchaseDate: '2026-11-01', description: 'again' });
		expect(result.duplicates).toEqual({ sameReceipt: true, sameDetails: false, possibleDuplicate: true });
		expect(await duplicateFlags(w.db, first)).toEqual({ sameReceipt: true, sameDetails: false, possibleDuplicate: true });
		expect(w.one<{ n: number }>('SELECT COUNT(*) n FROM claims').n).toBe(2);
	});

	it('the hash is SHA-256 of the bytes, so a different file is no duplicate', async () => {
		expect(await sha256Hex(new Uint8Array([97, 98, 99]))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
		const first = await submit(w, 'c1', { salt: 1 });
		await submit(w, 'c2', { salt: 2 });
		expect(await duplicateFlags(w.db, first)).toEqual({ sameReceipt: false, sameDetails: false, possibleDuplicate: false });
	});

	it('ignores withdrawn claims and superseded receipts', async () => {
		const first = await submit(w, 'c1', { salt: 7 });
		const second = await submit(w, 'c2', { salt: 7 });
		expect((await duplicateFlags(w.db, first)).sameReceipt).toBe(true);
		await withdrawClaim(w.env, w.actor('c2'), second);
		expect((await duplicateFlags(w.db, first)).sameReceipt).toBe(false);

		// A revision that replaces the receipt stops matching on the old bytes.
		const third = await submit(w, 'c2', { salt: 7 });
		expect((await duplicateFlags(w.db, first)).sameReceipt).toBe(true);
		await requestClaimChanges(w.env, w.actor('b1'), { claimId: third, revision: 1, orgId: 1, note: 'new photo' });
		await resubmitClaim(w.env, w.actor('c2'), { claimId: third, revision: 2, receipt: receipt(8) });
		expect((await duplicateFlags(w.db, first)).sameReceipt).toBe(false);
		expect((await duplicateFlags(w.db, third)).sameReceipt).toBe(false);
	});

	it('counts declined and expired claims, which a claimant may re-file by mistake', async () => {
		const first = await submit(w, 'c1', { salt: 11 });
		const second = await submit(w, 'c2', { salt: 11 });
		w.run("UPDATE claims SET status='declined',closed_at=1,expires_at=NULL WHERE id=?", first);
		expect((await duplicateFlags(w.db, second)).sameReceipt).toBe(true);
	});

	it('a transfer proof with identical bytes is not a duplicate receipt', async () => {
		const first = await submit(w, 'c1', { salt: 12 });
		w.run("INSERT INTO claim_files(claim_id,kind,r2_key,sha256,filename,content_type,size_bytes,uploaded_by_user_id,created_at) SELECT ?1,'transfer_proof','k-proof',sha256,'p.pdf','application/pdf',1,'a1',0 FROM claim_files WHERE claim_id=?1",first);
		expect((await duplicateFlags(w.db, first)).sameReceipt).toBe(false);
	});
});

describe('same details', () => {
	it('flags the same claimant, amount and purchase date, and nothing else', async () => {
		const base = { amountMinor: 250_000, purchaseDate: '2026-11-20' };
		const first = await submit(w, 'c1', base);
		expect((await duplicateFlags(w.db, first)).possibleDuplicate).toBe(false);
		const second = await submit(w, 'c1', base);
		expect(await duplicateFlags(w.db, second)).toEqual({ sameReceipt: false, sameDetails: true, possibleDuplicate: true });
		expect((await duplicateFlags(w.db, first)).sameDetails).toBe(true);
		const otherClaimant = await submit(w, 'c2', base); // same amount and date, different person: fine
		expect((await duplicateFlags(w.db, otherClaimant)).possibleDuplicate).toBe(false);
		const otherAmount = await submit(w, 'c1', { ...base, amountMinor: 250_001 });
		const otherDate = await submit(w, 'c1', { ...base, purchaseDate: '2026-11-21' });
		expect((await duplicateFlags(w.db, otherAmount)).possibleDuplicate).toBe(false);
		expect((await duplicateFlags(w.db, otherDate)).possibleDuplicate).toBe(false);
		expect((await duplicateFlags(w.db, 9999)).possibleDuplicate).toBe(false);
	});

	it('ignores a withdrawn twin', async () => {
		const base = { amountMinor: 250_000, purchaseDate: '2026-11-20' };
		const first = await submit(w, 'c1', base);
		const twin = await submit(w, 'c1', base);
		await withdrawClaim(w.env, w.actor('c1'), twin);
		expect((await duplicateFlags(w.db, first)).sameDetails).toBe(false);
	});
});

describe('preview before submitting', () => {
	it('warns the claimant from the uploaded bytes and the entered details', async () => {
		await submit(w, 'c1', { salt: 21, amountMinor: 700, purchaseDate: '2026-11-02' });
		const sha256 = await sha256Hex(bytesOf('jpeg', 64, 21));
		const probe = { claimantUserId: 'c1', sha256, amountMinor: 1, purchaseDate: '2026-01-01' };
		expect(await previewDuplicates(w.db, probe)).toEqual({ sameReceipt: true, sameDetails: false, possibleDuplicate: true });
		expect(await previewDuplicates(w.db, { ...probe, sha256: 'x', amountMinor: 700, purchaseDate: '2026-11-02' })).toEqual({ sameReceipt: false, sameDetails: true, possibleDuplicate: true });
		expect(await previewDuplicates(w.db, { ...probe, sha256: 'x' })).toEqual({ sameReceipt: false, sameDetails: false, possibleDuplicate: false });
		expect(await previewDuplicates(w.db, { ...probe, claimantUserId: 'c2', sha256: 'x', amountMinor: 700, purchaseDate: '2026-11-02' }).then((f) => f.sameDetails)).toBe(false);
	});

	it('a revision does not match itself', async () => {
		const id = await submit(w, 'c1', { salt: 31, amountMinor: 800, purchaseDate: '2026-11-03' });
		const sha256 = await sha256Hex(bytesOf('jpeg', 64, 31));
		const probe = { claimantUserId: 'c1', sha256, amountMinor: 800, purchaseDate: '2026-11-03' };
		expect((await previewDuplicates(w.db, probe)).possibleDuplicate).toBe(true);
		expect((await previewDuplicates(w.db, { ...probe, excludeClaimId: id })).possibleDuplicate).toBe(false);
	});
});

describe('related claims never leak', () => {
	it('lists only the other claims the viewer may already open', async () => {
		const mine = await submit(w, 'c1', { salt: 60 });
		const pooledTwin = await submit(w, 'c2', { salt: 60 });
		const ownedTwin = await submit(w, 'mc', { salt: 60 });
		await requestClaimChanges(w.env, w.actor('o1'), { claimId: ownedTwin, revision: 1, orgId: 2, note: 'fix' }); // owned by org 2
		// c1 sees only their own; they may not open the others.
		expect(await relatedClaimIds(w.db, 'c1', mine)).toEqual([]);
		// A reviewer of org 1 sees the pooled twins but not the claim owned by org 2.
		expect(await relatedClaimIds(w.db, 'b1', mine)).toEqual([pooledTwin]);
		// A reviewer in org 2 sees the pooled ones and the one owned by their organization.
		expect(await relatedClaimIds(w.db, 'o1', mine)).toEqual([pooledTwin, ownedTwin]);
		expect(await relatedClaimIds(w.db, 'z1', mine)).toEqual([]);
	});

	it('includes the claimant\'s own same-details claims for the claimant', async () => {
		const base = { amountMinor: 321, purchaseDate: '2026-11-05' };
		const first = await submit(w, 'c1', base);
		const second = await submit(w, 'c1', base);
		expect(await relatedClaimIds(w.db, 'c1', first)).toEqual([second]);
	});
});
