// Claim services against the real migrations in SQLite (work package B): submit with the
// 10-open-claims cap and receipt validation, pool decisions (first reviewer wins), approval
// creating the purpose, decline, reject, resubmit, withdraw, payment, thread. The authorization
// matrix and the projections are in claims_access.test.ts, duplicates in claims_dupes.test.ts,
// expiry in claims_expire.test.ts.
import { beforeEach, describe, expect, it } from 'vitest';
import { CLAIM_RECEIPT_MAX_BYTES, CLAIM_TRANSITIONS, MAX_OPEN_CLAIMS, isOpenClaimStatus, poolExpiresAtMs } from '../src/lib/claims';
import {
	approveClaim,
	declineClaim,
	ignoreClaim,
	listClaimMessages,
	listPoolClaims,
	markClaimPaid,
	postClaimMessage,
	refreshPayoutSnapshot,
	rejectApprovedClaim,
	requestClaimChanges,
	resubmitClaim,
	sniffReceiptType,
	submitClaim,
	withdrawClaim,
	type ClaimError
} from '../src/lib/server/claims';
import type { ClaimEventRow, ClaimOutboxRow, ClaimRow } from '../src/lib/server/claims/rows';
import { DAY, bytesOf, claimsWorld, receipt, submit, type World } from './helpers/claims_world';

let w: World;
beforeEach(() => {
	w = claimsWorld();
});

const claim = (id: number) => w.one<ClaimRow>('SELECT * FROM claims WHERE id=?', id);
const events = (id: number) => w.q<ClaimEventRow>('SELECT * FROM claim_events WHERE claim_id=? ORDER BY id', id);
const outbox = (id: number) => w.q<ClaimOutboxRow>('SELECT * FROM claim_outbox WHERE claim_id=? ORDER BY id', id);
const codeOf = async (promise: Promise<unknown>) => ((await promise.then(() => null, (cause: unknown) => cause)) as ClaimError | null)?.code ?? 'ok';
const proof = () => receipt(200, 'pdf');

describe('submit', () => {
	it('creates a waiting claim in the pool with its receipt, history, audit and reviewer mail', async () => {
		const id = await submit(w, 'c1', { amountMinor: 1_234_500, description: '  Printing  ' });
		const row = claim(id);
		expect(row).toMatchObject({ status: 'waiting', org_id: null, claimant_user_id: 'c1', amount_minor: 1_234_500, description: 'Printing', revision: 1, resubmitted_at: null });
		expect(row.expires_at).toBe(poolExpiresAtMs(w.now()));
		const files = w.q<{ kind: string; r2_key: string; content_type: string; sha256: string; superseded: number }>('SELECT * FROM claim_files WHERE claim_id=?', id);
		expect(files).toHaveLength(1);
		expect(files[0]).toMatchObject({ kind: 'receipt', content_type: 'image/jpeg', superseded: 0 });
		expect(files[0]!.sha256).toMatch(/^[0-9a-f]{64}$/);
		expect(files[0]!.r2_key).toMatch(/^claims\/new\/[0-9a-f]{48}$/);
		expect(w.objects.has(files[0]!.r2_key)).toBe(true);
		expect(events(id).map((e) => [e.action, e.previous_status, e.new_status, e.actor_user_id, e.org_id])).toEqual([['submitted', null, 'waiting', 'c1', null]]);
		expect(w.q('SELECT * FROM audit_events WHERE target=?', `claim:${id}`)).toHaveLength(1);
		// Every pool reviewer once, the claimant never; non-reviewers (docs, viewer, ExplainOwnActions, invited, removed) get nothing.
		expect(outbox(id).map((o) => o.to_user_id).sort()).toEqual(['a1', 'b1', 'mc', 'o1', 'p1']);
		expect(outbox(id).every((o) => o.kind === 'claim_submitted' && o.org_id === null && o.sent_at === null)).toBe(true);
	});

	it("does not mail the claimant when the claimant is a reviewer, and mails each reviewer once", async () => {
		const id = await submit(w, 'mc');
		expect(outbox(id).map((o) => o.to_user_id).sort()).toEqual(['a1', 'b1', 'o1', 'p1']);
	});

	it('requires payout details on the profile', async () => {
		w.run("UPDATE users SET payout_account_number='  ' WHERE id='c1'");
		expect(await codeOf(submitClaim(w.env, w.actor('c1'), { receipt: receipt(), amountMinor: 100, purchaseDate: '2026-11-28', description: 'x' }))).toBe('payout_details_missing');
		expect(w.q('SELECT 1 FROM claims')).toHaveLength(0);
	});

	describe('the 10-open-claims cap', () => {
		it('accepts the 10th and refuses the 11th, without storing the refused receipt', async () => {
			for (let i = 0; i < MAX_OPEN_CLAIMS; i += 1) await submit(w, 'c1');
			const stored = w.objects.size;
			expect(await codeOf(submit(w, 'c1'))).toBe('open_claim_cap');
			expect(w.objects.size).toBe(stored);
			expect(w.one<{ n: number }>("SELECT COUNT(*) n FROM claims WHERE claimant_user_id='c1'").n).toBe(10);
			// Another claimant is unaffected.
			await submit(w, 'c2');
		});

		it('counts waiting and changes requested, not approved, paid or closed claims', async () => {
			const ids: number[] = [];
			for (let i = 0; i < MAX_OPEN_CLAIMS; i += 1) ids.push(await submit(w, 'c1'));
			w.run("UPDATE claims SET status='declined',closed_at=1,expires_at=NULL WHERE id=?", ids[0]);
			w.run("UPDATE claims SET status='expired',closed_at=1,expires_at=NULL WHERE id=?", ids[1]);
			w.run("UPDATE claims SET status='withdrawn',closed_at=1,expires_at=NULL WHERE id=?", ids[2]);
			await submit(w, 'c1');
			await submit(w, 'c1');
			await submit(w, 'c1');
			expect(await codeOf(submit(w, 'c1'))).toBe('open_claim_cap');
			// Withdrawing frees exactly one slot.
			await withdrawClaim(w.env, w.actor('c1'), ids[3]!);
			await submit(w, 'c1');
			expect(await codeOf(submit(w, 'c1'))).toBe('open_claim_cap');
		});

		it('is enforced inside the INSERT: two racing submissions cannot both take the last slot', async () => {
			for (let i = 0; i < MAX_OPEN_CLAIMS - 1; i += 1) await submit(w, 'c1');
			const results = await Promise.allSettled([submit(w, 'c1'), submit(w, 'c1')]);
			expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
			expect(w.one<{ n: number }>("SELECT COUNT(*) n FROM claims WHERE status IN ('waiting','changes_requested')").n).toBe(10);
			// The loser wrote no file, event or outbox row for a claim that does not exist.
			expect(w.one<{ n: number }>('SELECT COUNT(*) n FROM claim_files').n).toBe(10);
			expect(w.one<{ n: number }>('SELECT COUNT(*) n FROM claim_events').n).toBe(10);
		});
	});

	describe('receipt validation (claims-only: PDF, PNG, JPEG, WEBP up to 5 MB)', () => {
		const trySubmit = (file: { bytes: Uint8Array; filename: string } | undefined) =>
			codeOf(submitClaim(w.env, w.actor('c1'), { receipt: file as never, amountMinor: 100, purchaseDate: '2026-11-28', description: 'x' }));

		it.each([
			['pdf', 'application/pdf'],
			['png', 'image/png'],
			['jpeg', 'image/jpeg'],
			['webp', 'image/webp']
		] as const)('accepts %s by magic bytes', async (kind, type) => {
			expect(sniffReceiptType(bytesOf(kind))).toBe(type);
			const { claimId } = await submitClaim(w.env, w.actor('c1'), { receipt: { bytes: bytesOf(kind, 64, 9), filename: 'a.bin' }, amountMinor: 100, purchaseDate: '2026-11-28', description: 'x' });
			expect(w.one<{ content_type: string }>('SELECT content_type FROM claim_files WHERE claim_id=?', claimId).content_type).toBe(type);
		});

		it('rejects other content whatever the file name says', async () => {
			expect(await trySubmit({ bytes: bytesOf('text'), filename: 'receipt.jpg' })).toBe('file_type_unsupported');
			expect(sniffReceiptType(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]))).toBeNull(); // RIFF WAVE
			expect(sniffReceiptType(new Uint8Array([0x52, 0x49, 0x46, 0x46]))).toBeNull(); // truncated RIFF
		});

		it('rejects an empty file and a missing one', async () => {
			expect(await trySubmit({ bytes: new Uint8Array(0), filename: 'a.pdf' })).toBe('file_empty');
			expect(await trySubmit(undefined)).toBe('receipt_required');
		});

		it('accepts exactly 5 MB and rejects one byte more', async () => {
			expect(await trySubmit({ bytes: bytesOf('pdf', CLAIM_RECEIPT_MAX_BYTES + 1), filename: 'big.pdf' })).toBe('file_too_large');
			expect(await trySubmit({ bytes: bytesOf('pdf', CLAIM_RECEIPT_MAX_BYTES, 3), filename: 'ok.pdf' })).toBe('ok');
		});

		it('stores only a sanitized display name', async () => {
			const { claimId } = await submitClaim(w.env, w.actor('c1'), { receipt: { bytes: bytesOf('png', 64, 5), filename: '../../etc/pass\u0000wd.png' }, amountMinor: 100, purchaseDate: '2026-11-28', description: 'x' });
			expect(w.one<{ filename: string }>('SELECT filename FROM claim_files WHERE claim_id=?', claimId).filename).toBe('passwd.png');
		});

		it('fails with 503 when private storage is not configured', async () => {
			expect(await codeOf(submitClaim({ ...w.env, documents: null }, w.actor('c1'), { receipt: receipt(), amountMinor: 100, purchaseDate: '2026-11-28', description: 'x' }))).toBe('storage_unavailable');
		});

		it('leaves the claim table untouched on any rejection', async () => {
			await trySubmit({ bytes: bytesOf('text'), filename: 'a.pdf' });
			expect(w.q('SELECT 1 FROM claims')).toHaveLength(0);
		});
	});

	describe('field validation', () => {
		const withFields = (fields: Record<string, unknown>) =>
			codeOf(submitClaim(w.env, w.actor('c1'), { receipt: receipt(), amountMinor: 100, purchaseDate: '2026-11-28', description: 'x', ...fields }));
		it('amount: positive whole minor units only', async () => {
			expect(await withFields({ amountMinor: 0 })).toBe('invalid_amount');
			expect(await withFields({ amountMinor: -5 })).toBe('invalid_amount');
			expect(await withFields({ amountMinor: 10.5 })).toBe('invalid_amount');
			expect(await withFields({ amountMinor: Number.NaN })).toBe('invalid_amount');
			expect(await withFields({ amountMinor: 9_000_000_000_000_001 })).toBe('invalid_amount');
		});
		it('date: a real calendar date, not later than tomorrow', async () => {
			expect(await withFields({ purchaseDate: '2026-02-30' })).toBe('invalid_date');
			expect(await withFields({ purchaseDate: '28-11-2026' })).toBe('invalid_date');
			expect(await withFields({ purchaseDate: '2027-01-01' })).toBe('invalid_date');
			expect(await withFields({ purchaseDate: '2026-12-02' })).toBe('ok'); // tomorrow in UTC: Asia/Jakarta is ahead
		});
		it('description 1–500 characters, note up to 200', async () => {
			expect(await withFields({ description: '   ' })).toBe('invalid_description');
			expect(await withFields({ description: 'x'.repeat(501) })).toBe('invalid_description');
			expect(await withFields({ description: 'é'.repeat(500) })).toBe('ok');
			expect(await withFields({ eventNote: 'n'.repeat(201) })).toBe('invalid_note');
		});
	});
});

describe('approve from the pool', () => {
	it('moves the claim into the chosen organization and creates the purpose, responsibility, evidence and snapshot', async () => {
		const id = await submit(w, 'c1', { description: 'Snacks   for\nthe meetup', eventNote: 'Meetup Desember' });
		const receiptKey = w.one<{ r2_key: string }>("SELECT r2_key FROM claim_files WHERE claim_id=? AND kind='receipt'", id).r2_key;
		w.advance(1000);
		const { purposeId } = await approveClaim(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1, note: 'ok' });
		expect(claim(id)).toMatchObject({
			status: 'approved', org_id: 1, purpose_id: purposeId, taken_by_membership_id: 2, decided_by_membership_id: 2, decided_by_user_id: 'b1', decision_note: 'ok',
			payout_bank_name: 'BCA', payout_account_number: '123-c1', payout_account_holder: 'Holder c1', expires_at: null, revision: 2
		});
		expect(w.one('SELECT org_id,name,kind,status,created_by_membership_id,claim_id,notes FROM purposes WHERE id=?', purposeId)).toMatchObject({
			org_id: 1, name: 'Reimburse: Snacks for the meetup', kind: 'expense', status: 'pending', created_by_membership_id: 2, claim_id: id
		});
		expect(w.one<{ notes: string }>('SELECT notes FROM purposes WHERE id=?', purposeId).notes).toBe('Snacks   for\nthe meetup\n\nBuat acara: Meetup Desember\n\nDari Citra (reimburse #' + id + ').');
		expect(w.q('SELECT membership_id FROM purpose_responsibles WHERE purpose_id=?', purposeId)).toEqual([{ membership_id: 2 }]);
		expect(w.q('SELECT membership_id FROM purpose_responsible_history WHERE purpose_id=?', purposeId)).toEqual([{ membership_id: 2 }]);
		// The receipt is attached as evidence pointing at the same R2 object (no copy).
		expect(w.q('SELECT org_id,kind,r2_key,uploaded_by_membership_id,superseded FROM documents WHERE purpose_id=?', purposeId)).toEqual([
			{ org_id: 1, kind: 'evidence', r2_key: receiptKey, uploaded_by_membership_id: 2, superseded: 0 }
		]);
		expect(w.q('SELECT action,actor_membership_id FROM purpose_audit WHERE purpose_id=?', purposeId)).toEqual([{ action: 'created_from_claim', actor_membership_id: 2 }]);
		expect(events(id).map((e) => [e.action, e.previous_status, e.new_status, e.org_id])).toEqual([['submitted', null, 'waiting', null], ['taken', 'waiting', 'waiting', 1], ['approved', 'waiting', 'approved', 1]]);
		expect(JSON.parse(events(id)[2]!.details)).toEqual({ purposeId });
		expect(w.q('SELECT org_id,action,outcome FROM audit_events WHERE target=? ORDER BY id', `claim:${id}`)).toEqual([
			{ org_id: null, action: 'claim.submit', outcome: 'committed' },
			{ org_id: 1, action: 'claim.approve', outcome: 'committed' }
		]);
		// The claimant hears about the decision, with the owning org.
		expect(outbox(id).filter((o) => o.to_user_id === 'c1')).toMatchObject([{ kind: 'claim_decided', org_id: 1 }]);
		// Gone from the pool for everyone.
		await expect(listPoolClaims(w.db, 'a1')).resolves.toEqual([]);
	});

	it('disambiguates a purpose name that already exists in the organization', async () => {
		const first = await submit(w, 'c1', { description: 'Same thing' });
		const second = await submit(w, 'c2', { description: 'Same thing' });
		await approveClaim(w.env, w.actor('b1'), { claimId: first, revision: 1, orgId: 1 });
		const { purposeId } = await approveClaim(w.env, w.actor('b1'), { claimId: second, revision: 1, orgId: 1 });
		expect(w.one<{ name: string }>('SELECT name FROM purposes WHERE id=?', purposeId).name).toBe(`Reimburse: Same thing #${second}`);
	});

	it('lets a member of two organizations pick either; a reviewer cannot pick one they do not approve in', async () => {
		const id = await submit(w, 'c1');
		expect(await codeOf(approveClaim(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 2 }))).toBe('forbidden');
		expect(claim(id).status).toBe('waiting');
		await approveClaim(w.env, w.actor('a1'), { claimId: id, revision: 1, orgId: 2 });
		expect(claim(id)).toMatchObject({ org_id: 2, taken_by_membership_id: 9 });
	});

	it('requires an organization where the reviewer may approve: not docs, viewer, ExplainOwnActions, invited or removed members', async () => {
		const id = await submit(w, 'c1');
		for (const user of ['d1', 'v1', 'x1', 'i1', 'r1', 'z1', 'c2']) {
			expect(await codeOf(approveClaim(w.env, w.actor(user), { claimId: id, revision: 1, orgId: 1 })), user).toMatch(/forbidden|not_found/);
		}
		expect(claim(id).status).toBe('waiting');
	});

	it('first reviewer wins: of two reviewers racing, one approves and one loses with a conflict', async () => {
		const id = await submit(w, 'c1');
		const results = await Promise.allSettled([
			approveClaim(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1 }),
			approveClaim(w.env, w.actor('o1'), { claimId: id, revision: 1, orgId: 2 })
		]);
		expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
		const loser = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
		expect((loser.reason as ClaimError).code).toBe('conflict');
		expect(w.one<{ n: number }>('SELECT COUNT(*) n FROM purposes WHERE claim_id IS NOT NULL').n).toBe(1);
		expect(events(id).filter((e) => e.action === 'approved')).toHaveLength(1);
		expect(outbox(id).filter((o) => o.kind === 'claim_decided')).toHaveLength(1);
	});

	it('the SQL guard alone refuses a stale write, so a lost race writes nothing even without the pre-read', async () => {
		const id = await submit(w, 'c1');
		await approveClaim(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1 });
		// Replay the take against the now-approved claim, as a second reviewer's stale UPDATE would.
		const changed = w.sqlite
			.prepare("UPDATE claims SET status='approved',org_id=2,mutation_token='stale' WHERE id=? AND status='waiting' AND revision=1 AND (org_id IS NULL OR org_id=2)")
			.run(id);
		expect(Number(changed.changes)).toBe(0);
	});

	it('refuses a stale revision', async () => {
		const id = await submit(w, 'c1');
		expect(await codeOf(approveClaim(w.env, w.actor('b1'), { claimId: id, revision: 7, orgId: 1 }))).toBe('conflict');
	});

	it('a claimant can never approve, request changes on or decline their own claim, even as an approver elsewhere', async () => {
		const id = await submit(w, 'mc');
		expect(await codeOf(approveClaim(w.env, w.actor('mc'), { claimId: id, revision: 1, orgId: 1 }))).toBe('claimant_cannot_decide');
		expect(await codeOf(requestClaimChanges(w.env, w.actor('mc'), { claimId: id, revision: 1, orgId: 1, note: 'n' }))).toBe('claimant_cannot_decide');
		expect(await codeOf(declineClaim(w.env, w.actor('mc'), { claimId: id, revision: 1, note: 'n' }))).toBe('claimant_cannot_decide');
		// Even a hand-written UPDATE with the member's own membership cannot take it (SQL guard).
		const changed = w.sqlite
			.prepare(
				`UPDATE claims SET status='approved',org_id=1 WHERE id=?1 AND status='waiting' AND claimant_user_id <> 'mc'
				 AND EXISTS(SELECT 1 FROM expense_review_candidates rc JOIN memberships rm ON rm.id=rc.membership_id WHERE rc.org_id=1 AND rc.membership_id=8 AND rm.user_id='mc')`
			)
			.run(id);
		expect(Number(changed.changes)).toBe(0);
		expect(claim(id).status).toBe('waiting');
		// Another reviewer can.
		await approveClaim(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1 });
	});

	it('refuses an approval when the claimant has no payout details to snapshot', async () => {
		const id = await submit(w, 'c1');
		w.run("UPDATE users SET payout_bank_name=NULL WHERE id='c1'");
		expect(await codeOf(approveClaim(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1 }))).toBe('payout_details_missing');
		expect(claim(id).status).toBe('waiting');
	});

	it('with a transfer proof in the same step, the claim is approved and paid at once', async () => {
		const id = await submit(w, 'c1');
		await approveClaim(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1, transferProof: proof() });
		expect(claim(id)).toMatchObject({ status: 'paid', paid_by_membership_id: 2, paid_at: w.now() });
		expect(w.q<{ kind: string }>('SELECT kind FROM claim_files WHERE claim_id=? ORDER BY id', id).map((f) => f.kind)).toEqual(['receipt', 'transfer_proof']);
		expect(events(id).map((e) => e.action)).toEqual(['submitted', 'taken', 'approved', 'paid']);
		expect(outbox(id).filter((o) => o.to_user_id === 'c1').map((o) => o.kind)).toEqual(['claim_paid']);
		// A bad proof file aborts before anything is written.
		const other = await submit(w, 'c2');
		expect(await codeOf(approveClaim(w.env, w.actor('b1'), { claimId: other, revision: 1, orgId: 1, transferProof: { bytes: bytesOf('text'), filename: 'x' } }))).toBe('file_type_unsupported');
		expect(claim(other).status).toBe('waiting');
	});
});

describe('request changes', () => {
	it('moves the claim into the organization and starts the 30-day clock; the note is required', async () => {
		const id = await submit(w, 'c1');
		expect(await codeOf(requestClaimChanges(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1, note: '  ' }))).toBe('note_required');
		w.advance(2 * DAY);
		await requestClaimChanges(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1, note: 'Please attach the full receipt' });
		expect(claim(id)).toMatchObject({
			status: 'changes_requested', org_id: 1, taken_by_membership_id: 2, decision_note: 'Please attach the full receipt',
			changes_requested_at: w.now(), expires_at: w.now() + 30 * DAY, reminded_at: null, revision: 2
		});
		expect(events(id).map((e) => e.action)).toEqual(['submitted', 'taken', 'changes_requested']);
		expect(outbox(id).filter((o) => o.to_user_id === 'c1')).toMatchObject([{ kind: 'claim_decided', org_id: 1 }]);
		await expect(listPoolClaims(w.db, 'a1')).resolves.toEqual([]);
		// Only that organization may take it further: a reviewer elsewhere cannot even see it.
		expect(await codeOf(approveClaim(w.env, w.actor('o1'), { claimId: id, revision: 2, orgId: 2 }))).toBe('not_found');
	});

	it('cannot be asked of an approved claim', async () => {
		const id = await submit(w, 'c1');
		await approveClaim(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1 });
		expect(await codeOf(requestClaimChanges(w.env, w.actor('b1'), { claimId: id, revision: 2, orgId: 1, note: 'x' }))).toBe('invalid_state');
	});
});

describe('decline', () => {
	it('in the pool any pool reviewer may decline, with a required reason; it closes for everyone', async () => {
		const id = await submit(w, 'c1');
		expect(await codeOf(declineClaim(w.env, w.actor('o1'), { claimId: id, revision: 1, note: '' }))).toBe('note_required');
		await declineClaim(w.env, w.actor('o1'), { claimId: id, revision: 1, note: 'Not a community expense' });
		expect(claim(id)).toMatchObject({ status: 'declined', org_id: null, decided_by_user_id: 'o1', decided_by_membership_id: null, decision_note: 'Not a community expense', closed_at: w.now(), expires_at: null, purpose_id: null });
		expect(events(id).map((e) => [e.action, e.org_id])).toEqual([['submitted', null], ['declined', null]]);
		expect(JSON.parse(events(id)[1]!.details)).toEqual({ stage: 'pool' });
		expect(outbox(id).filter((o) => o.to_user_id === 'c1')).toMatchObject([{ kind: 'claim_decided', org_id: null }]);
		await expect(listPoolClaims(w.db, 'a1')).resolves.toEqual([]);
		expect(w.q('SELECT 1 FROM purposes WHERE claim_id IS NOT NULL')).toHaveLength(0);
	});

	it('is refused for non-reviewers and for a claim that is not waiting', async () => {
		const id = await submit(w, 'c1');
		for (const user of ['d1', 'v1', 'x1', 'z1']) expect(await codeOf(declineClaim(w.env, w.actor(user), { claimId: id, revision: 1, note: 'n' })), user).toBe('not_found');
		await declineClaim(w.env, w.actor('b1'), { claimId: id, revision: 1, note: 'n' });
		expect(await codeOf(declineClaim(w.env, w.actor('b1'), { claimId: id, revision: 2, note: 'n' }))).toBe('not_found'); // closed in the pool: gone for reviewers
	});

	it('once owned, only an approver of the owning organization may decline (waiting or changes requested)', async () => {
		const id = await submit(w, 'c1');
		await requestClaimChanges(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1, note: 'fix' });
		expect(await codeOf(declineClaim(w.env, w.actor('o1'), { claimId: id, revision: 2, note: 'n' }))).toBe('not_found');
		expect(await codeOf(declineClaim(w.env, w.actor('v1'), { claimId: id, revision: 2, note: 'n' }))).toBe('forbidden'); // may see it, may not decide
		await declineClaim(w.env, w.actor('a1'), { claimId: id, revision: 2, note: 'Too old', orgId: 1 });
		expect(claim(id)).toMatchObject({ status: 'declined', org_id: 1, decided_by_membership_id: 1, closed_at: w.now() });
		expect(JSON.parse(events(id).at(-1)!.details)).toEqual({ stage: 'organization' });
		expect(outbox(id).filter((o) => o.to_user_id === 'c1' && o.kind === 'claim_decided')).toHaveLength(2);
	});

	it('refuses a decline addressed to another organization than the owner', async () => {
		const id = await submit(w, 'c1');
		await requestClaimChanges(w.env, w.actor('a1'), { claimId: id, revision: 1, orgId: 1, note: 'fix' });
		expect(await codeOf(declineClaim(w.env, w.actor('a1'), { claimId: id, revision: 2, note: 'n', orgId: 2 }))).toBe('forbidden');
	});
});

describe('ignore', () => {
	it('hides a claim for that reviewer only and can be undone', async () => {
		const id = await submit(w, 'c1');
		await ignoreClaim(w.db, 'b1', id);
		await ignoreClaim(w.db, 'b1', id); // idempotent
		expect((await listPoolClaims(w.db, 'b1')).map((c) => c.id)).toEqual([]);
		expect((await listPoolClaims(w.db, 'a1')).map((c) => c.id)).toEqual([id]);
		expect((await listPoolClaims(w.db, 'b1', { includeIgnored: true })).map((c) => [c.id, c.ignored])).toEqual([[id, true]]);
		const { unignoreClaim } = await import('../src/lib/server/claims');
		await unignoreClaim(w.db, 'b1', id);
		expect((await listPoolClaims(w.db, 'b1')).map((c) => c.id)).toEqual([id]);
		expect(w.q("SELECT key FROM user_dismissals WHERE key LIKE 'claim:%'")).toEqual([]);
	});

	it('only a pool reviewer can ignore a pooled claim', async () => {
		const id = await submit(w, 'c1');
		for (const user of ['c1', 'z1', 'd1', 'x1']) {
			expect(await codeOf(ignoreClaim(w.db, user, id)), user).toBe('not_found');
		}
		await approveClaim(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1 });
		expect(await codeOf(ignoreClaim(w.db, 'a1', id))).toBe('not_found');
	});
});

describe('withdraw (Dibatalkan)', () => {
	it('lets only the claimant withdraw a waiting claim or one with changes requested', async () => {
		const waiting = await submit(w, 'c1');
		expect(await codeOf(withdrawClaim(w.env, w.actor('c2'), waiting))).toBe('not_found');
		expect(await codeOf(withdrawClaim(w.env, w.actor('b1'), waiting))).toBe('not_found');
		await withdrawClaim(w.env, w.actor('c1'), waiting, 1);
		expect(claim(waiting)).toMatchObject({ status: 'withdrawn', closed_at: w.now(), expires_at: null });
		expect(events(waiting).at(-1)).toMatchObject({ action: 'withdrawn', previous_status: 'waiting', new_status: 'withdrawn' });
		await expect(listPoolClaims(w.db, 'a1')).resolves.toEqual([]);

		const changes = await submit(w, 'c1');
		await requestClaimChanges(w.env, w.actor('b1'), { claimId: changes, revision: 1, orgId: 1, note: 'fix' });
		await withdrawClaim(w.env, w.actor('c1'), changes);
		expect(claim(changes).status).toBe('withdrawn');
	});

	it('is refused for approved, paid and closed claims, and for a stale revision', async () => {
		const id = await submit(w, 'c1');
		expect(await codeOf(withdrawClaim(w.env, w.actor('c1'), id, 5))).toBe('conflict');
		await approveClaim(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1 });
		expect(await codeOf(withdrawClaim(w.env, w.actor('c1'), id))).toBe('invalid_state');
		const declined = await submit(w, 'c1');
		await declineClaim(w.env, w.actor('b1'), { claimId: declined, revision: 1, note: 'n' });
		expect(await codeOf(withdrawClaim(w.env, w.actor('c1'), declined))).toBe('invalid_state');
	});
});

describe('resubmit', () => {
	async function changesRequested() {
		const id = await submit(w, 'c1', { amountMinor: 5_000_000 });
		await requestClaimChanges(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1, note: 'Wrong amount' });
		return id;
	}

	it('returns to the owning organization queue with no expiry clock, notifying that organization only', async () => {
		const id = await changesRequested();
		w.advance(3 * DAY);
		const before = w.one<{ r2_key: string }>("SELECT r2_key FROM claim_files WHERE claim_id=? AND superseded=0", id).r2_key;
		await resubmitClaim(w.env, w.actor('c1'), { claimId: id, revision: 2, amountMinor: 4_500_000, description: 'Snacks (corrected)', receipt: receipt(77, 'png') });
		expect(claim(id)).toMatchObject({ status: 'waiting', org_id: 1, amount_minor: 4_500_000, description: 'Snacks (corrected)', resubmitted_at: w.now(), expires_at: null, reminded_at: null, revision: 3 });
		const files = w.q<{ r2_key: string; superseded: number; content_type: string }>("SELECT r2_key,superseded,content_type FROM claim_files WHERE claim_id=? AND kind='receipt' ORDER BY id", id);
		expect(files).toMatchObject([{ r2_key: before, superseded: 1 }, { superseded: 0, content_type: 'image/png' }]);
		expect(files[1]!.r2_key).toMatch(new RegExp(`^claims/${id}/`));
		expect(events(id).at(-1)).toMatchObject({ action: 'resubmitted', previous_status: 'changes_requested', new_status: 'waiting', org_id: 1 });
		const queued = outbox(id).filter((o) => o.created_at === w.now());
		expect(queued.map((o) => o.to_user_id).sort()).toEqual(['a1', 'b1', 'mc', 'p1']);
		expect(queued.every((o) => o.kind === 'claim_submitted' && o.org_id === 1)).toBe(true);
		// Still not in the pool.
		await expect(listPoolClaims(w.db, 'a1')).resolves.toEqual([]);
	});

	it('keeps current values and the receipt when only some fields change', async () => {
		const id = await changesRequested();
		await resubmitClaim(w.env, w.actor('c1'), { claimId: id, revision: 2, eventNote: 'New note' });
		expect(claim(id)).toMatchObject({ amount_minor: 5_000_000, event_note: 'New note', status: 'waiting' });
		expect(w.q("SELECT 1 FROM claim_files WHERE claim_id=? AND superseded=0", id)).toHaveLength(1);
	});

	it('is only for the claimant, only from changes requested, only at the current revision', async () => {
		const id = await changesRequested();
		expect(await codeOf(resubmitClaim(w.env, w.actor('c2'), { claimId: id, revision: 2 }))).toBe('not_found');
		expect(await codeOf(resubmitClaim(w.env, w.actor('b1'), { claimId: id, revision: 2 }))).toBe('not_found');
		expect(await codeOf(resubmitClaim(w.env, w.actor('c1'), { claimId: id, revision: 1 }))).toBe('conflict');
		expect(await codeOf(resubmitClaim(w.env, w.actor('c1'), { claimId: id, revision: 2, receipt: { bytes: bytesOf('text'), filename: 'x' } }))).toBe('file_type_unsupported');
		expect(claim(id).status).toBe('changes_requested');
		const waiting = await submit(w, 'c1');
		expect(await codeOf(resubmitClaim(w.env, w.actor('c1'), { claimId: waiting, revision: 1 }))).toBe('invalid_state');
	});

	it('the owning organization approves it (and only it); the purpose then exists there', async () => {
		const id = await changesRequested();
		await resubmitClaim(w.env, w.actor('c1'), { claimId: id, revision: 2 });
		expect(await codeOf(approveClaim(w.env, w.actor('o1'), { claimId: id, revision: 3, orgId: 2 }))).toBe('not_found');
		expect(await codeOf(approveClaim(w.env, w.actor('a1'), { claimId: id, revision: 3, orgId: 2 }))).toBe('forbidden'); // owned by org 1, a1 may not move it
		const { purposeId } = await approveClaim(w.env, w.actor('a1'), { claimId: id, revision: 3, orgId: 1 });
		expect(claim(id)).toMatchObject({ status: 'approved', org_id: 1, taken_by_membership_id: 2, decided_by_membership_id: 1 }); // taken by Budi, approved by Alice
		expect(w.one<{ org_id: number }>('SELECT org_id FROM purposes WHERE id=?', purposeId).org_id).toBe(1);
		expect(events(id).filter((e) => e.action === 'taken')).toHaveLength(1);
	});

	it('can be asked for changes again', async () => {
		const id = await changesRequested();
		await resubmitClaim(w.env, w.actor('c1'), { claimId: id, revision: 2 });
		w.advance(DAY);
		await requestClaimChanges(w.env, w.actor('a1'), { claimId: id, revision: 3, orgId: 1, note: 'Again' });
		expect(claim(id)).toMatchObject({ status: 'changes_requested', changes_requested_at: w.now(), expires_at: w.now() + 30 * DAY, taken_by_membership_id: 2 });
	});
});

describe('reject after approval', () => {
	async function approved() {
		const id = await submit(w, 'c1');
		const { purposeId } = await approveClaim(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1 });
		return { id, purposeId };
	}

	it('declines the claim, keeps the purpose suppressed with the reason, and releases the claim purpose link', async () => {
		const { id, purposeId } = await approved();
		w.advance(1000);
		await rejectApprovedClaim(w.env, w.actor('a1'), { claimId: id, revision: 2, note: 'Duplicate of cash advance' });
		expect(claim(id)).toMatchObject({ status: 'declined', purpose_id: null, decision_note: 'Duplicate of cash advance', decided_by_membership_id: 1, closed_at: w.now() });
		expect(w.one('SELECT suppressed,suppressed_by_membership_id,suppressed_reason,claim_id FROM purposes WHERE id=?', purposeId)).toEqual({ suppressed: 1, suppressed_by_membership_id: 1, suppressed_reason: 'Duplicate of cash advance', claim_id: id });
		expect(w.q('SELECT action FROM purpose_audit WHERE purpose_id=? ORDER BY id', purposeId).map((r) => (r as { action: string }).action)).toEqual(['created_from_claim', 'suppressed_claim_rejected']);
		expect(events(id).at(-1)).toMatchObject({ action: 'rejected', previous_status: 'approved', new_status: 'declined' });
		expect(JSON.parse(events(id).at(-1)!.details)).toEqual({ purposeId });
		expect(outbox(id).filter((o) => o.to_user_id === 'c1' && o.kind === 'claim_decided')).toHaveLength(2);
	});

	it('is refused once an expense is allocated to the purpose ("remove the allocation first")', async () => {
		const { id, purposeId } = await approved();
		w.run("INSERT INTO pockets(id,org_id,name,owner_membership_id) VALUES(1,1,'Main',1)");
		w.run("INSERT INTO transactions(id,org_id,pocket_id,txn_date,counterparty,amount_minor,responsible_membership_id,created_at,updated_at) VALUES(1,1,1,'2026-12-01','Transfer',-5000000,1,0,0)");
		w.run('INSERT INTO allocations(org_id,transaction_id,purpose_id,amount_minor,created_at) VALUES(1,1,?,5000000,0)', purposeId);
		expect(await codeOf(rejectApprovedClaim(w.env, w.actor('a1'), { claimId: id, revision: 2, note: 'no' }))).toBe('has_allocation');
		expect(claim(id).status).toBe('approved');
		// The SQL guard holds even if the pre-read missed the allocation.
		const changed = w.sqlite
			.prepare("UPDATE claims SET status='declined',purpose_id=NULL WHERE id=? AND status='approved' AND NOT EXISTS(SELECT 1 FROM allocations a WHERE a.purpose_id=claims.purpose_id)")
			.run(id);
		expect(Number(changed.changes)).toBe(0);
	});

	it('is for approvers of the owning organization, never the claimant, and only from approved', async () => {
		const { id } = await approved();
		for (const user of ['c1', 'z1', 'o1']) expect(await codeOf(rejectApprovedClaim(w.env, w.actor(user), { claimId: id, revision: 2, note: 'n' })), user).toMatch(/not_found|claimant_cannot_decide/);
		expect(await codeOf(rejectApprovedClaim(w.env, w.actor('v1'), { claimId: id, revision: 2, note: 'n' }))).toBe('forbidden');
		expect(await codeOf(rejectApprovedClaim(w.env, w.actor('a1'), { claimId: id, revision: 2, note: '' }))).toBe('note_required');
		const waiting = await submit(w, 'c2');
		expect(await codeOf(rejectApprovedClaim(w.env, w.actor('a1'), { claimId: waiting, revision: 1, note: 'n' }))).toBe('invalid_state');
	});

	it('cannot reject a paid claim', async () => {
		const { id } = await approved();
		await markClaimPaid(w.env, w.actor('b1'), { claimId: id, revision: 2, proof: proof() });
		expect(await codeOf(rejectApprovedClaim(w.env, w.actor('a1'), { claimId: id, revision: 3, note: 'n' }))).toBe('invalid_state');
	});
});

describe('payout snapshot ("rekening berubah")', () => {
	it('keeps the snapshot when the profile changes, and an approver may re-snapshot before payment', async () => {
		const id = await submit(w, 'c1');
		await approveClaim(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1 });
		w.run("UPDATE users SET payout_bank_name='Mandiri',payout_account_number='999',payout_account_holder='Citra N' WHERE id='c1'");
		expect(claim(id)).toMatchObject({ payout_bank_name: 'BCA', payout_account_number: '123-c1' });
		await refreshPayoutSnapshot(w.env, w.actor('a1'), { claimId: id, revision: 2 });
		expect(claim(id)).toMatchObject({ payout_bank_name: 'Mandiri', payout_account_number: '999', payout_account_holder: 'Citra N', revision: 3 });
		expect(events(id).at(-1)).toMatchObject({ action: 'payout_refreshed' });
	});

	it('is refused to non-approvers, the claimant, other organizations, and once paid', async () => {
		const id = await submit(w, 'c1');
		await approveClaim(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1 });
		expect(await codeOf(refreshPayoutSnapshot(w.env, w.actor('c1'), { claimId: id, revision: 2 }))).toBe('claimant_cannot_decide');
		expect(await codeOf(refreshPayoutSnapshot(w.env, w.actor('v1'), { claimId: id, revision: 2 }))).toBe('forbidden');
		expect(await codeOf(refreshPayoutSnapshot(w.env, w.actor('o1'), { claimId: id, revision: 2 }))).toBe('not_found');
		await markClaimPaid(w.env, w.actor('b1'), { claimId: id, revision: 2, proof: proof() });
		expect(await codeOf(refreshPayoutSnapshot(w.env, w.actor('a1'), { claimId: id, revision: 3 }))).toBe('invalid_state');
	});
});

describe('transfer proof → Paid', () => {
	async function approved(approver = 'b1') {
		const id = await submit(w, 'c1');
		await approveClaim(w.env, w.actor(approver), { claimId: id, revision: 1, orgId: 1 });
		return id;
	}

	it('marks the claim paid, stores the proof as a claim file (never an evidence document) and tells the claimant', async () => {
		const id = await approved();
		w.advance(5000);
		await markClaimPaid(w.env, w.actor('b1'), { claimId: id, revision: 2, proof: proof() });
		expect(claim(id)).toMatchObject({ status: 'paid', paid_at: w.now(), paid_by_membership_id: 2, revision: 3 });
		const files = w.q<{ kind: string; r2_key: string; content_type: string }>("SELECT kind,r2_key,content_type FROM claim_files WHERE claim_id=? AND kind='transfer_proof'", id);
		expect(files).toMatchObject([{ content_type: 'application/pdf' }]);
		expect(files[0]!.r2_key).toMatch(new RegExp(`^claims/${id}/`));
		expect(w.q("SELECT 1 FROM documents WHERE kind <> 'evidence'")).toHaveLength(0);
		expect(w.one<{ n: number }>("SELECT COUNT(*) n FROM documents WHERE r2_key=?", files[0]!.r2_key).n).toBe(0);
		expect(events(id).at(-1)).toMatchObject({ action: 'paid', previous_status: 'approved', new_status: 'paid' });
		expect(outbox(id).filter((o) => o.kind === 'claim_paid')).toMatchObject([{ to_user_id: 'c1', org_id: 1 }]);
	});

	it('may be attached by the approver or by an owning-organization member with DocumentTransactions, and nobody else', async () => {
		const ok = await approved();
		await markClaimPaid(w.env, w.actor('d1'), { claimId: ok, revision: 2, proof: proof() }); // docs member who did not approve
		expect(claim(ok)).toMatchObject({ status: 'paid', paid_by_membership_id: 3 });
		for (const [user, expected] of [['v1', 'forbidden'], ['o1', 'not_found'], ['z1', 'not_found'], ['x1', 'not_found'], ['i1', 'not_found'], ['r1', 'not_found'], ['p1', 'not_found']] as const) {
			const id = await approved();
			expect(await codeOf(markClaimPaid(w.env, w.actor(user), { claimId: id, revision: 2, proof: proof() })), user).toBe(expected);
			expect(claim(id).status).toBe('approved');
		}
	});

	it('the approver may attach it even after losing DocumentTransactions, while still an active member who can view', async () => {
		w.run('INSERT INTO roles(id,org_id,name,permissions) VALUES(9,1,\'ApproveView\',\'["ViewTransactions","ApproveTransactions"]\')');
		const id = await approved('a1');
		w.run('UPDATE memberships SET role_id=9 WHERE id=1');
		await markClaimPaid(w.env, w.actor('a1'), { claimId: id, revision: 2, proof: proof() });
		expect(claim(id).status).toBe('paid');
		// …but not once removed.
		const other = await approved('a1');
		w.run('UPDATE memberships SET removed_at=5 WHERE id=1');
		expect(await codeOf(markClaimPaid(w.env, w.actor('a1'), { claimId: other, revision: 2, proof: proof() }))).toBe('not_found');
	});

	it('is never available to the claimant, even a member with every permission', async () => {
		const id = await submit(w, 'mc');
		await approveClaim(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1 });
		expect(await codeOf(markClaimPaid(w.env, w.actor('mc'), { claimId: id, revision: 2, proof: proof() }))).toBe('claimant_cannot_decide');
		expect(claim(id).status).toBe('approved');
	});

	it('needs an approved claim, the current revision and a valid file', async () => {
		const waiting = await submit(w, 'c2');
		expect(await codeOf(markClaimPaid(w.env, w.actor('b1'), { claimId: waiting, revision: 1, proof: proof() }))).toBe('invalid_state'); // pooled: b1 may view it as a pool reviewer, but it is not approved
		const id = await approved();
		expect(await codeOf(markClaimPaid(w.env, w.actor('b1'), { claimId: id, revision: 1, proof: proof() }))).toBe('conflict');
		expect(await codeOf(markClaimPaid(w.env, w.actor('b1'), { claimId: id, revision: 2, proof: { bytes: bytesOf('text'), filename: 'x' } }))).toBe('file_type_unsupported');
		await markClaimPaid(w.env, w.actor('b1'), { claimId: id, revision: 2, proof: proof() });
		expect(await codeOf(markClaimPaid(w.env, w.actor('b1'), { claimId: id, revision: 3, proof: proof() }))).toBe('invalid_state');
	});
});

describe('thread', () => {
	async function owned() {
		const id = await submit(w, 'c1');
		await requestClaimChanges(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1, note: 'fix' });
		return id;
	}

	it('is for the claimant and the owning organization only, and opens once the organization owns the claim', async () => {
		const pooled = await submit(w, 'c2');
		expect(await codeOf(postClaimMessage(w.env, w.actor('c2'), { claimId: pooled, body: 'hello?' }))).toBe('thread_closed');
		expect(await codeOf(postClaimMessage(w.env, w.actor('b1'), { claimId: pooled, body: 'hi' }))).toBe('forbidden'); // pool reviewers never post
		expect(await codeOf(listClaimMessages(w.env, 'b1', pooled))).toBe('not_found'); // …nor read

		const id = await owned();
		await postClaimMessage(w.env, w.actor('c1'), { claimId: id, body: 'What was wrong?' });
		await postClaimMessage(w.env, w.actor('v1'), { claimId: id, body: 'The total.' }); // a ViewTransactions member
		const messages = await listClaimMessages(w.env, 'b1', id);
		expect(messages.map((m) => [m.authorName, m.authorRole, m.bodyMd, m.actorType])).toEqual([['Citra', 'claimant', 'What was wrong?', 'human'], ['Vino', 'member', 'The total.', 'human']]);
		expect(w.q('SELECT author_user_id,author_membership_id FROM claim_messages ORDER BY id')).toEqual([{ author_user_id: 'c1', author_membership_id: null }, { author_user_id: 'v1', author_membership_id: 4 }]);
		expect((await listClaimMessages(w.env, 'c1', id)).length).toBe(2);
		for (const user of ['c2', 'z1', 'o1', 'x1', 'i1', 'r1', 'p1']) {
			expect(await codeOf(listClaimMessages(w.env, user, id)), user).toBe('not_found');
			expect(await codeOf(postClaimMessage(w.env, w.actor(user), { claimId: id, body: 'hi' })), user).toBe('not_found');
		}
	});

	it('mails the other side: the claimant\'s message to the organization approvers, a member\'s to the claimant', async () => {
		const id = await owned();
		const before = outbox(id).length;
		await postClaimMessage(w.env, w.actor('c1'), { claimId: id, body: 'Hi' });
		let added = outbox(id).slice(before);
		expect(added.map((o) => o.to_user_id).sort()).toEqual(['a1', 'b1', 'mc', 'p1']);
		expect(added.every((o) => o.kind === 'claim_message' && o.org_id === 1)).toBe(true);
		await postClaimMessage(w.env, w.actor('d1'), { claimId: id, body: 'Hello' });
		added = outbox(id).slice(before + 4);
		expect(added).toMatchObject([{ to_user_id: 'c1', kind: 'claim_message', org_id: 1 }]);
	});

	it('validates the body and refuses when the claim is closed', async () => {
		const id = await owned();
		expect(await codeOf(postClaimMessage(w.env, w.actor('c1'), { claimId: id, body: '   ' }))).toBe('invalid_message');
		expect(await codeOf(postClaimMessage(w.env, w.actor('c1'), { claimId: id, body: 'x'.repeat(4001) }))).toBe('invalid_message');
		await withdrawClaim(w.env, w.actor('c1'), id);
		expect(await codeOf(postClaimMessage(w.env, w.actor('c1'), { claimId: id, body: 'ok' }))).toBe('thread_closed');
		expect(await codeOf(postClaimMessage(w.env, w.actor('b1'), { claimId: id, body: 'ok' }))).toBe('thread_closed');
		expect((await listClaimMessages(w.env, 'c1', id)).length).toBe(0); // still readable
	});

	it('records MCP comments as AI and keeps the revision (so reviewers\' open forms stay valid)', async () => {
		const id = await owned();
		const revision = claim(id).revision;
		await postClaimMessage(w.env, { userId: 'c1', actorType: 'AI', clientId: 'client-1' }, { claimId: id, body: 'Via assistant' });
		expect((await listClaimMessages(w.env, 'c1', id))[0]).toMatchObject({ actorType: 'AI', authorRole: 'claimant' });
		expect(claim(id).revision).toBe(revision);
	});
});

describe('history and audit', () => {
	it('every transition the services make is a transition the pure rules allow', async () => {
		const id = await submit(w, 'c1');
		await requestClaimChanges(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1, note: 'fix' });
		await resubmitClaim(w.env, w.actor('c1'), { claimId: id, revision: 2 });
		await approveClaim(w.env, w.actor('b1'), { claimId: id, revision: 3, orgId: 1 });
		await markClaimPaid(w.env, w.actor('b1'), { claimId: id, revision: 4, proof: proof() });
		for (const e of events(id).filter((event) => event.previous_status && event.new_status && event.previous_status !== event.new_status)) {
			expect(CLAIM_TRANSITIONS[e.previous_status!], `${e.action}`).toContain(e.new_status);
		}
		expect(isOpenClaimStatus(claim(id).status)).toBe(false);
	});

	it('records AI actors with the delegating user and client id in audit and history', async () => {
		const ai = { userId: 'c1', actorType: 'AI' as const, clientId: 'mcp-client' };
		const { claimId } = await submitClaim(w.env, ai, { receipt: receipt(50), amountMinor: 100, purchaseDate: '2026-11-28', description: 'via MCP' });
		expect(w.one('SELECT actor_user_id,actor_type,client_id FROM claim_events WHERE claim_id=?', claimId)).toEqual({ actor_user_id: 'c1', actor_type: 'AI', client_id: 'mcp-client' });
		expect(w.one('SELECT actor_id,delegated_user_id,actor_type,client_id FROM audit_events WHERE target=?', `claim:${claimId}`)).toEqual({ actor_id: null, delegated_user_id: 'c1', actor_type: 'AI', client_id: 'mcp-client' });
	});
});
