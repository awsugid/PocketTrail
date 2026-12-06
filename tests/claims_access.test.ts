// Who may see and do what (work package B, plan §3.2, ADR 0012): the capability matrix, pool
// visibility, the pool projection's exact key set and redaction, organization-stage projections,
// file authorization, and the claimant/owner/pool-reviewer detail views.
import { beforeEach, describe, expect, it } from 'vitest';
import { poolExpiresAtMs } from '../src/lib/claims';
import {
	approveClaim,
	authorizeClaimFile,
	claimCapabilities,
	claimDetail,
	isPoolReviewer,
	listOrgClaims,
	listOwnClaims,
	listPoolClaims,
	memberAccess,
	poolClaim,
	poolClaimCount,
	poolReviewerOrgs,
	poolReviewerUserIds,
	requestClaimChanges,
	visibleClaimIds,
	type ClaimFacts,
	type ClaimViewer,
	type MemberAccess,
	type PoolClaim
} from '../src/lib/server/claims';
import type { Permission } from '../src/lib/server/permissions';
import { claimsWorld, submit, type World } from './helpers/claims_world';

let w: World;
beforeEach(() => {
	w = claimsWorld();
});

const perms = (...list: Permission[]): ReadonlySet<Permission> => new Set(list);
const owner = (orgId: number, membershipId: number, ...list: Permission[]): MemberAccess => ({ orgId, membershipId, permissions: perms(...list) });

describe('capability matrix (pure)', () => {
	const pooled: ClaimFacts = { status: 'waiting', orgId: null, decidedByMembershipId: null };
	const ownedBy = (status: ClaimFacts['status'], decidedBy: number | null = 2): ClaimFacts => ({ status, orgId: 1, decidedByMembershipId: decidedBy });
	const stranger: ClaimViewer = { isClaimant: false, isPoolReviewer: false, owner: null };
	const caps = (claim: ClaimFacts, viewer: Partial<ClaimViewer>) => claimCapabilities(claim, { ...stranger, ...viewer });
	const truthy = (c: ReturnType<typeof claimCapabilities>) => Object.entries(c).filter(([key, value]) => key !== 'role' && value === true).map(([key]) => key).sort();

	it('a stranger sees nothing, in the pool or in an organization', () => {
		for (const claim of [pooled, ownedBy('waiting'), ownedBy('approved'), ownedBy('paid'), { ...pooled, status: 'declined' as const }]) {
			expect(caps(claim, {})).toMatchObject({ role: null, canView: false });
			expect(truthy(caps(claim, {}))).toEqual([]);
		}
	});

	it('a pool reviewer sees only waiting pooled claims, redacted, and may decide or ignore them — never read the thread or the email', () => {
		const c = caps(pooled, { isPoolReviewer: true });
		expect(c.role).toBe('pool_reviewer');
		expect(truthy(c)).toEqual(['canApprove', 'canDecline', 'canIgnore', 'canRequestChanges', 'canView']);
		expect(c.canSeeClaimantEmail || c.canSeePayout || c.canReadThread || c.canPostMessage).toBe(false);
		for (const status of ['declined', 'expired', 'withdrawn'] as const) expect(caps({ ...pooled, status }, { isPoolReviewer: true }).canView).toBe(false);
		// Once an organization owns it, being a pool reviewer grants nothing.
		expect(caps(ownedBy('waiting'), { isPoolReviewer: true }).canView).toBe(false);
	});

	it('the claimant is only ever the claimant: withdraw, resubmit, thread — no organization power, even as an approver member', () => {
		const approver = owner(1, 8, 'ViewTransactions', 'ApproveTransactions', 'DocumentTransactions', 'CommentTransactions');
		expect(truthy(caps(pooled, { isClaimant: true }))).toEqual(['canSeePayout', 'canView', 'canWithdraw']);
		expect(truthy(caps(ownedBy('waiting'), { isClaimant: true, owner: approver }))).toEqual(['canPostMessage', 'canReadThread', 'canSeePayout', 'canView', 'canWithdraw']);
		expect(truthy(caps(ownedBy('changes_requested'), { isClaimant: true, owner: approver }))).toEqual(['canPostMessage', 'canReadThread', 'canResubmit', 'canSeePayout', 'canView', 'canWithdraw']);
		for (const status of ['approved', 'paid'] as const) {
			const c = caps(ownedBy(status), { isClaimant: true, owner: approver });
			expect(c).toMatchObject({ canApprove: false, canRequestChanges: false, canDecline: false, canReject: false, canAttachProof: false, canRefreshPayout: false, canWithdraw: false });
			expect(c.canPostMessage).toBe(true);
		}
		for (const status of ['declined', 'expired', 'withdrawn'] as const) {
			const c = caps({ ...ownedBy(status), orgId: 1 }, { isClaimant: true });
			expect(c).toMatchObject({ canView: true, canPostMessage: false, canReadThread: true, canWithdraw: false });
		}
	});

	it('owning organization: view needs ViewTransactions; deciding needs ApproveTransactions; email and payout need only view', () => {
		const viewer = caps(ownedBy('waiting'), { owner: owner(1, 4, 'ViewTransactions') });
		expect(truthy(viewer)).toEqual(['canPostMessage', 'canReadThread', 'canSeeClaimantEmail', 'canSeePayout', 'canView']);
		const approver = caps(ownedBy('waiting'), { owner: owner(1, 1, 'ViewTransactions', 'ApproveTransactions') });
		expect(truthy(approver)).toEqual(['canApprove', 'canDecline', 'canPostMessage', 'canReadThread', 'canRequestChanges', 'canSeeClaimantEmail', 'canSeePayout', 'canView']);
		expect(caps(ownedBy('waiting'), { owner: owner(1, 1, 'ApproveTransactions') }).canView).toBe(false); // approve without view: nothing
		expect(caps(ownedBy('waiting'), { owner: owner(2, 9, 'ViewTransactions', 'ApproveTransactions') }).canView).toBe(false); // another organization
		expect(caps(ownedBy('waiting'), { owner: owner(1, 5) }).canView).toBe(false); // no permissions (ExplainOwnActions collapses to none of these)
	});

	it('by status: approve and request changes only while waiting; decline while open; reject and refresh only while approved; proof only while approved', () => {
		const viewer = { owner: owner(1, 2, 'ViewTransactions', 'ApproveTransactions') }; // membership 2 is the approver of ownedBy()
		const flags = (status: ClaimFacts['status']) => {
			const c = caps(ownedBy(status), viewer);
			return [c.canApprove, c.canRequestChanges, c.canDecline, c.canReject, c.canAttachProof, c.canRefreshPayout];
		};
		expect(flags('waiting')).toEqual([true, true, true, false, false, false]);
		expect(flags('changes_requested')).toEqual([false, false, true, false, false, false]);
		expect(flags('approved')).toEqual([false, false, false, true, true, true]);
		expect(flags('paid')).toEqual([false, false, false, false, false, false]);
		for (const status of ['declined', 'expired', 'withdrawn'] as const) expect(flags(status)).toEqual([false, false, false, false, false, false]);
	});

	it('transfer proof: the approver (while viewing) or a DocumentTransactions member', () => {
		const claim = ownedBy('approved', 2);
		expect(caps(claim, { owner: owner(1, 2, 'ViewTransactions', 'ApproveTransactions') }).canAttachProof).toBe(true); // the approver
		expect(caps(claim, { owner: owner(1, 3, 'ViewTransactions', 'DocumentTransactions') }).canAttachProof).toBe(true); // docs member
		expect(caps(claim, { owner: owner(1, 1, 'ViewTransactions', 'ApproveTransactions') }).canAttachProof).toBe(false); // another approver, no docs permission
		expect(caps(claim, { owner: owner(1, 4, 'ViewTransactions') }).canAttachProof).toBe(false);
	});

	it('messages need an open thread: not for closed claims', () => {
		const viewer = { owner: owner(1, 4, 'ViewTransactions') };
		expect(caps(ownedBy('paid'), viewer).canPostMessage).toBe(true);
		for (const status of ['declined', 'expired', 'withdrawn'] as const) expect(caps(ownedBy(status), viewer)).toMatchObject({ canReadThread: true, canPostMessage: false });
	});
});

describe('who can see the pool', () => {
	it('every user with ApproveTransactions through an active, joined membership whose role is not ExplainOwnActions', async () => {
		const visible: string[] = [];
		for (const user of ['a1', 'b1', 'c1', 'c2', 'd1', 'i1', 'mc', 'o1', 'p1', 'r1', 'v1', 'x1', 'z1']) if (await isPoolReviewer(w.db, user)) visible.push(user);
		expect(visible).toEqual(['a1', 'b1', 'mc', 'o1', 'p1']);
		expect(await poolReviewerUserIds(w.db, 'nobody')).toEqual(['a1', 'b1', 'mc', 'o1', 'p1']);
		expect(await poolReviewerUserIds(w.db, 'mc')).toEqual(['a1', 'b1', 'o1', 'p1']);
	});

	it('the org picker lists exactly the organizations where the user may approve', async () => {
		expect((await poolReviewerOrgs(w.db, 'a1')).map((o) => [o.id, o.slug, o.membershipId])).toEqual([[1, 'one', 1], [2, 'two', 9]]);
		expect((await poolReviewerOrgs(w.db, 'o1')).map((o) => o.id)).toEqual([2]);
		for (const user of ['d1', 'v1', 'x1', 'i1', 'r1', 'z1', 'c1']) expect(await poolReviewerOrgs(w.db, user), user).toEqual([]);
	});

	it('a role change takes effect on the next request: access is computed live', async () => {
		expect(await isPoolReviewer(w.db, 'b1')).toBe(true);
		w.run('UPDATE memberships SET role_id=3 WHERE id=2'); // Viewer
		expect(await isPoolReviewer(w.db, 'b1')).toBe(false);
		w.run('UPDATE memberships SET role_id=1,removed_at=9 WHERE id=2');
		expect(await isPoolReviewer(w.db, 'b1')).toBe(false);
		w.run('UPDATE memberships SET removed_at=NULL WHERE id=2');
		expect(await isPoolReviewer(w.db, 'b1')).toBe(true);
	});

	it('memberAccess collapses ExplainOwnActions and ignores invited and removed memberships', async () => {
		expect((await memberAccess(w.db, 'b1', 1))?.permissions.has('ApproveTransactions')).toBe(true);
		expect([...(await memberAccess(w.db, 'x1', 1))!.permissions]).toEqual(['ExplainOwnActions']);
		expect(await memberAccess(w.db, 'i1', 1)).toBeNull();
		expect(await memberAccess(w.db, 'r1', 1)).toBeNull();
		expect(await memberAccess(w.db, 'b1', 2)).toBeNull(); // permissions never cross organizations
	});

	it('listing the pool throws for anyone who cannot see it', async () => {
		await submit(w, 'c1');
		for (const user of ['c1', 'z1', 'd1', 'v1', 'x1', 'i1', 'r1']) {
			await expect(listPoolClaims(w.db, user), user).rejects.toMatchObject({ code: 'forbidden' });
		}
		expect(await poolClaimCount(w.db, 'z1')).toBe(0);
		expect(await poolClaimCount(w.db, 'a1')).toBe(1);
		expect(await poolClaimCount(w.db, 'c1')).toBe(0);
	});
});

describe('pool projection (privacy contract)', () => {
	it('exposes exactly the pool-safe key set', async () => {
		await submit(w, 'c1');
		const [item] = (await listPoolClaims(w.db, 'a1')) as [PoolClaim];
		expect(Object.keys(item).sort()).toEqual([
			'amountMinor', 'claimant', 'description', 'duplicateReasons', 'eventNote', 'expiresAt', 'id', 'ignored', 'isOwn', 'possibleDuplicate',
			'purchaseDate', 'receipt', 'revision', 'submittedAt'
		]);
		expect(Object.keys(item.claimant).sort()).toEqual(['approvedClaimCount', 'avatarUrl', 'emailDomain', 'name']);
		expect(Object.keys(item.receipt!).sort()).toEqual(['contentType', 'url']);
	});

	it('shows avatar, name, email domain only and the count of previously approved claims', async () => {
		const first = await submit(w, 'c1');
		await approveClaim(w.env, w.actor('b1'), { claimId: first, revision: 1, orgId: 1 });
		const paid = await submit(w, 'c1');
		await approveClaim(w.env, w.actor('b1'), { claimId: paid, revision: 1, orgId: 1 });
		w.run("UPDATE claims SET status='paid' WHERE id=?", paid);
		const declined = await submit(w, 'c1');
		w.run("UPDATE claims SET status='declined',closed_at=1,expires_at=NULL WHERE id=?", declined);
		const id = await submit(w, 'c1');
		w.advance(1000);
		const [item] = (await listPoolClaims(w.db, 'a1')) as [PoolClaim];
		expect(item).toMatchObject({
			id,
			claimant: { name: 'Citra', avatarUrl: 'https://lh3.googleusercontent.com/a/citra', emailDomain: '@gmail.com', approvedClaimCount: 2 },
			amountMinor: 5_000_000, purchaseDate: '2026-11-28', description: 'Snacks for the meetup', eventNote: 'Meetup Desember', isOwn: false, ignored: false,
			submittedAt: new Date(w.now() - 1000).toISOString(), expiresAt: new Date(poolExpiresAtMs(w.now() - 1000)).toISOString()
		});
		expect(item.receipt).toMatchObject({ contentType: 'image/jpeg' });
		expect(item.receipt!.url).toMatch(/^\/reimburse\/files\/\d+$/);
	});

	it('never carries the full email, payout details, filename, bank or organization anywhere in the serialized pool', async () => {
		const id = await submit(w, 'c1');
		await submit(w, 'c2');
		const pool = await listPoolClaims(w.db, 'b1', { includeIgnored: true });
		const text = JSON.stringify(pool);
		for (const secret of ['citra@gmail.com', 'cahya@yahoo.co.id', '123-c1', '123-c2', 'Holder', 'BCA', 'struk-', 'Org One', 'Org Two', 'payout', 'mutation']) expect(text, secret).not.toContain(secret);
		expect(text).toContain('@gmail.com');
		expect(text).toContain('@yahoo.co.id');
		// Same for the single-claim detail a pool reviewer gets.
		const detail = await claimDetail(w.db, 'b1', id);
		expect(detail).toMatchObject({ role: 'pool_reviewer', claim: null, claimant: null, org: null, files: [], messages: [], events: [], payout: null, purpose: null });
		const detailText = JSON.stringify(detail);
		for (const secret of ['citra@gmail.com', '123-c1', 'Holder', 'BCA', 'struk-', 'Org One']) expect(detailText, secret).not.toContain(secret);
	});

	it('an avatar that is not a Google image host is dropped', () => {
		const row = {
			id: 1, revision: 1, claimant_user_id: 'u', claimant_name: 'U', claimant_picture: 'https://evil.example/x.png', claimant_email: 'U@Example.COM', approved_count: 0,
			amount_minor: 1, purchase_date: '2026-01-01', description: 'd', event_note: '', receipt_file_id: null, receipt_content_type: null, same_receipt: 0, same_details: 0,
			submitted_at: 0, expires_at: null, ignored: 0
		};
		expect(poolClaim(row, 'v').claimant).toMatchObject({ avatarUrl: null, emailDomain: '@example.com' });
		expect(poolClaim({ ...row, claimant_email: 'odd' }, 'v').claimant.emailDomain).toBe('');
		expect(poolClaim({ ...row, claimant_picture: null }, 'v').claimant.avatarUrl).toBeNull();
	});

	it('lists the viewer\'s own claim read-only and flags duplicates by reason without naming the other claimant', async () => {
		const mine = await submit(w, 'mc', { salt: 500 });
		await submit(w, 'c1', { salt: 500 }); // same receipt as mine
		const pool = await listPoolClaims(w.db, 'mc');
		expect(pool.find((c) => c.id === mine)).toMatchObject({ isOwn: true, possibleDuplicate: true, duplicateReasons: ['same_receipt'] });
		expect(pool.find((c) => c.id !== mine)).toMatchObject({ isOwn: false, possibleDuplicate: true });
		expect(JSON.stringify(pool.filter((c) => !c.isOwn))).not.toContain('Mira');
	});
});

describe('organization-stage projections add the email, and only for the owning organization', () => {
	async function owned() {
		const id = await submit(w, 'c1');
		await requestClaimChanges(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1, note: 'fix' });
		return id;
	}

	it('lists the queue for ViewTransactions members with the full email; others are refused', async () => {
		const id = await owned();
		const queue = await listOrgClaims(w.db, 'v1', 1);
		expect(queue.map((c) => c.claim.id)).toEqual([id]);
		expect(queue[0]!.claimant).toMatchObject({ name: 'Citra', email: 'citra@gmail.com', emailDomain: '@gmail.com', userId: 'c1' });
		expect(queue[0]!.claim).toMatchObject({ status: 'changes_requested', orgId: 1 });
		for (const user of ['x1', 'i1', 'r1', 'p1', 'o1', 'z1', 'c1']) await expect(listOrgClaims(w.db, user, 1), user).rejects.toMatchObject({ code: 'forbidden' });
		expect(await listOrgClaims(w.db, 'o1', 2)).toEqual([]);
	});

	it('filters by status', async () => {
		await owned();
		expect(await listOrgClaims(w.db, 'b1', 1, { statuses: ['approved'] })).toEqual([]);
	});

	it('detail: the owner sees email, bank snapshot and purpose; the claimant sees the org name but not the slug or reviewers', async () => {
		const id = await submit(w, 'c1');
		const { purposeId } = await approveClaim(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1 });
		const asOwner = (await claimDetail(w.db, 'v1', id))!;
		expect(asOwner).toMatchObject({
			role: 'owner', claimant: { email: 'citra@gmail.com', name: 'Citra' }, org: { id: 1, name: 'Org One', slug: 'one' },
			payout: { bankName: 'BCA', accountNumber: '123-c1', accountHolder: 'Holder c1' }, purpose: { id: purposeId, name: 'Reimburse: Snacks for the meetup' }, changedPayout: null
		});
		expect(asOwner.events.map((e) => [e.action, e.actorName])).toEqual([['submitted', 'Citra'], ['taken', 'Budi'], ['approved', 'Budi']]);
		const asClaimant = (await claimDetail(w.db, 'c1', id))!;
		expect(asClaimant).toMatchObject({ role: 'claimant', claimant: null, org: { name: 'Org One', slug: null }, payout: { accountNumber: '123-c1' }, purpose: null });
		expect(asClaimant.events.map((e) => [e.action, e.actorName, e.actorUserId, e.details])).toEqual([['submitted', 'Citra', 'c1', {}], ['taken', null, null, {}], ['approved', null, null, {}]]);
		expect(JSON.stringify(asClaimant)).not.toMatch(/Budi|"slug":"one"/);
		// "rekening berubah": the live profile differs from the snapshot.
		w.run("UPDATE users SET payout_account_number='555' WHERE id='c1'");
		expect((await claimDetail(w.db, 'b1', id))!.changedPayout).toEqual({ bankName: 'BCA', accountNumber: '555', accountHolder: 'Holder c1' });
		expect((await claimDetail(w.db, 'c1', id))!.changedPayout).toBeNull();
	});

	it('detail is a uniform null for everyone else', async () => {
		const pooled = await submit(w, 'c1');
		const id = await owned();
		for (const user of ['c2', 'z1', 'o1', 'x1', 'i1', 'r1', 'p1', 'a1-nobody']) expect(await claimDetail(w.db, user, id), user).toBeNull();
		// A pool reviewer loses sight of the claim the moment it is taken.
		expect(await claimDetail(w.db, 'o1', pooled)).not.toBeNull();
		await approveClaim(w.env, w.actor('b1'), { claimId: pooled, revision: 1, orgId: 1 });
		expect(await claimDetail(w.db, 'o1', pooled)).toBeNull();
		expect(await claimDetail(w.db, 'b1', 9999)).toBeNull();
	});
});

describe('the claimant\'s own list', () => {
	it('names the owning organization only once it owns the claim (ADR 0012 §6)', async () => {
		const pooled = await submit(w, 'c1');
		const taken = await submit(w, 'c1');
		await requestClaimChanges(w.env, w.actor('b1'), { claimId: taken, revision: 1, orgId: 1, note: 'fix' });
		await submit(w, 'c2');
		const list = await listOwnClaims(w.db, 'c1');
		expect(list.map((item) => [item.claim.id, item.orgName])).toEqual([[taken, 'Org One'], [pooled, null]]);
		expect(list.every((item) => item.claim.claimantUserId === 'c1')).toBe(true);
		expect(JSON.stringify(list)).not.toContain('payout');
		expect(await listOwnClaims(w.db, 'z1')).toEqual([]);
	});
});

describe('file authorization', () => {
	/** The claim's first file (its receipt). */
	async function firstFile(id: number) {
		return w.one<{ id: number; kind: string }>('SELECT id,kind FROM claim_files WHERE claim_id=? ORDER BY id LIMIT 1', id);
	}

	it('pooled claim: the claimant and pool reviewers (receipt only); nobody else', async () => {
		const id = await submit(w, 'c1');
		const receipt = await firstFile(id);
		for (const user of ['c1', 'a1', 'b1', 'o1', 'mc', 'p1']) expect(await authorizeClaimFile(w.db, user, receipt.id), user).not.toBeNull();
		for (const user of ['c2', 'z1', 'd1', 'v1', 'x1', 'i1', 'r1']) expect(await authorizeClaimFile(w.db, user, receipt.id), user).toBeNull();
		expect(await authorizeClaimFile(w.db, 'a1', 9999)).toBeNull();
	});

	it('once owned: the claimant and ViewTransactions members of the owner; pool reviewers elsewhere lose access', async () => {
		const id = await submit(w, 'c1');
		const receipt = await firstFile(id);
		await approveClaim(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1 });
		for (const user of ['c1', 'b1', 'a1', 'd1', 'v1', 'mc']) expect(await authorizeClaimFile(w.db, user, receipt.id), user).not.toBeNull();
		for (const user of ['o1', 'c2', 'z1', 'x1', 'i1', 'r1', 'p1']) expect(await authorizeClaimFile(w.db, user, receipt.id), user).toBeNull();
	});

	it('transfer proof and superseded receipts are never shown to pool reviewers', async () => {
		const id = await submit(w, 'c1');
		const oldReceipt = await firstFile(id);
		await requestClaimChanges(w.env, w.actor('b1'), { claimId: id, revision: 1, orgId: 1, note: 'fix' });
		const { resubmitClaim } = await import('../src/lib/server/claims');
		await resubmitClaim(w.env, w.actor('c1'), { claimId: id, revision: 2, receipt: { bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3, 4]), filename: 'new.pdf' } });
		// The claimant and the owner still see the old, superseded receipt.
		expect(await authorizeClaimFile(w.db, 'c1', oldReceipt.id)).not.toBeNull();
		expect(await authorizeClaimFile(w.db, 'v1', oldReceipt.id)).not.toBeNull();
		// A pool reviewer sees only live receipts of pooled waiting claims.
		const other = await submit(w, 'c2');
		const pooled = await firstFile(other);
		expect(await authorizeClaimFile(w.db, 'o1', pooled.id)).not.toBeNull();
		w.run("UPDATE claim_files SET superseded=1 WHERE id=?", pooled.id);
		expect(await authorizeClaimFile(w.db, 'o1', pooled.id)).toBeNull();
		w.run("UPDATE claim_files SET superseded=0,kind='transfer_proof' WHERE id=?", pooled.id);
		expect(await authorizeClaimFile(w.db, 'o1', pooled.id)).toBeNull();
		expect(await authorizeClaimFile(w.db, 'c2', pooled.id)).not.toBeNull();
	});
});

describe('visibleClaimIds', () => {
	it('keeps only the claims the user may open', async () => {
		const pooled = await submit(w, 'c1');
		const ownedOne = await submit(w, 'c2');
		await requestClaimChanges(w.env, w.actor('b1'), { claimId: ownedOne, revision: 1, orgId: 1, note: 'fix' });
		const ownedTwo = await submit(w, 'c2');
		await requestClaimChanges(w.env, w.actor('o1'), { claimId: ownedTwo, revision: 1, orgId: 2, note: 'fix' });
		const ids = [pooled, ownedOne, ownedTwo];
		expect(await visibleClaimIds(w.db, 'c1', ids)).toEqual([pooled]);
		expect(await visibleClaimIds(w.db, 'c2', ids)).toEqual([ownedOne, ownedTwo]);
		expect(await visibleClaimIds(w.db, 'o1', ids)).toEqual([pooled, ownedTwo]);
		expect(await visibleClaimIds(w.db, 'b1', ids)).toEqual([pooled, ownedOne]);
		expect(await visibleClaimIds(w.db, 'v1', ids)).toEqual([ownedOne]);
		expect(await visibleClaimIds(w.db, 'z1', ids)).toEqual([]);
		expect(await visibleClaimIds(w.db, 'b1', [])).toEqual([]);
	});
});
