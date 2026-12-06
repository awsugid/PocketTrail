import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { testDatabase } from './helpers/sqlite';
import {
	CATEGORY_OF_KIND,
	NOTIFICATION_CATEGORIES,
	cancelOptedOutRows,
	claimCategory,
	isNotificationCategory,
	isOptedOut,
	notOptedOutSql,
	optOutsOf,
	optedOut,
	optedOutUserIds,
	saveNotificationPreferences
} from '#lib/server/notification_prefs.ts';
import { deliverOutbox } from '#lib/server/notification_mail.ts';
import { INSERT_PURPOSE_NOTICE_SQL } from '#lib/server/purposes/notices.ts';
import { insertRow, queueDigest } from '#lib/server/settings.ts';
import { sendSmtp } from '#lib/server/smtp.ts';
import { membersOfOrg } from '#lib/server/auth.ts';
import type { OrgRow } from '#lib/server/rows.ts';

vi.mock('cloudflare:sockets', () => ({ connect: vi.fn() }));
vi.mock('#lib/server/smtp.ts', async (original) => {
	const real = await original<typeof import('#lib/server/smtp.ts')>();
	return { ...real, sendSmtp: vi.fn() };
});

const env = {
	EMAIL_DELIVERY_ENABLED: 'true',
	SMTP_HOST: 'mail.example.test', SMTP_PORT: '587', SMTP_USERNAME: 'sender@example.test',
	SMTP_PASSWORD: 'synthetic-password', SMTP_FROM: 'sender@example.test'
};
const base = 'https://pocket.example.test';
let database: ReturnType<typeof testDatabase>;
const NOW = Date.now();

beforeEach(() => {
	vi.mocked(sendSmtp).mockReset().mockResolvedValue();
	database = testDatabase();
	database.sqlite.exec(`
		INSERT INTO users(id,email,name,google_sub,created_at) VALUES('alice','alice@example.test','Alice','g-alice',0),('bob','bob@example.test','Bob','g-bob',0);
		INSERT INTO organizations(id,slug,name,notifications_enabled,notification_cutoff_date,created_at) VALUES(1,'synthetic','Synthetic Org',1,'2025-01-01',0),(2,'second','Second Org',1,'2025-01-01',0);
		INSERT INTO roles(id,org_id,name,permissions) VALUES(1,1,'Member','["ViewTransactions"]'),(2,2,'Member','["ViewTransactions"]');
		INSERT INTO memberships(id,org_id,user_id,role_id,handle,created_at,invited) VALUES(1,1,'alice',1,'alice',0,0),(2,1,'bob',1,'bob',0,0),(3,2,'bob',2,'bob',0,0);
		INSERT INTO pockets(id,org_id,name,owner_membership_id) VALUES(1,1,'Main',1),(2,2,'Main',3);
		INSERT INTO transactions(id,org_id,pocket_id,txn_date,counterparty,amount_minor,responsible_membership_id,created_at,updated_at) VALUES(1,1,1,'2025-03-04','Toko',-1500000,2,0,0),(2,2,2,'2025-03-04','Toko',-1500000,3,0,0);
		INSERT INTO purposes(id,org_id,name,kind,created_by_membership_id,created_at,updated_at) VALUES(1,1,'Purpose','expense',1,0,0);
	`);
});
afterEach(() => database.sqlite.close());

const outboxRows = () => database.sqlite.prepare('SELECT kind,to_membership_id,cancelled_at,sent_at FROM notification_outbox ORDER BY id').all() as Array<{ kind: string; to_membership_id: number; cancelled_at: number | null; sent_at: number | null }>;
function outbox(kind: string, to: number, orgId = 1, txnId: number | null = 1) {
	database.sqlite.prepare('INSERT INTO notification_outbox(org_id,kind,to_membership_id,transaction_id,subject,body,created_at) VALUES(?,?,?,?,?,?,?)')
		.run(orgId, kind, to, txnId, `Subject ${kind}`, kind === 'digest' ? `/org/${orgId === 1 ? 'synthetic' : 'second'}/transactions/${txnId}\n` : 'body', NOW);
}
const optOut = (user: string, category: string) => database.sqlite.prepare('INSERT INTO user_notification_optouts(user_id,category,created_at) VALUES(?,?,?)').run(user, category, 1);
const recipients = () => vi.mocked(sendSmtp).mock.calls.map((call) => call[1].to).sort();

describe('notification preference rule', () => {
	it('has the six categories and maps every outbox kind to one', () => {
		expect([...NOTIFICATION_CATEGORIES]).toEqual(['claim_pool', 'claim_updates', 'claim_queue', 'digest', 'mentions', 'assignments']);
		expect(CATEGORY_OF_KIND).toEqual({ digest: 'digest', mention: 'mentions', assignment: 'assignments', purpose: 'assignments' });
		expect(isNotificationCategory('digest')).toBe(true);
		expect(isNotificationCategory('invitation')).toBe(false);
		expect(isOptedOut(new Set(['digest']), 'digest')).toBe(true);
		expect(isOptedOut(new Set(['digest']), 'mentions')).toBe(false);
	});

	it('maps claim emails to a category by audience; unlisted kinds are not opt-out-able', () => {
		expect(claimCategory('claim_submitted', 'pool_reviewer')).toBe('claim_pool');
		expect(claimCategory('claim_submitted', 'org_approver')).toBe('claim_queue');
		expect(claimCategory('claim_message', 'org_approver')).toBe('claim_queue');
		for (const kind of ['claim_decided', 'claim_paid', 'claim_reminder', 'claim_expired', 'claim_message']) {
			expect(claimCategory(kind, 'claimant')).toBe('claim_updates');
		}
		expect(claimCategory('claim_submitted', 'claimant')).toBeNull();
		expect(claimCategory('invitation', 'claimant')).toBeNull();
	});

	it('is on by default and stores only opt-outs', async () => {
		expect(await optOutsOf(database.db, 'alice')).toEqual(new Set());
		expect(await optedOut(database.db, 'alice', 'digest')).toBe(false);
		await saveNotificationPreferences(database.db, 'alice', new Set(['claim_pool', 'claim_updates', 'claim_queue', 'mentions', 'assignments']));
		expect(await optedOut(database.db, 'alice', 'digest')).toBe(true);
		expect(await optedOut(database.db, 'alice', 'mentions')).toBe(false);
		expect(await optedOut(database.db, 'bob', 'digest')).toBe(false);
		expect(database.sqlite.prepare('SELECT COUNT(*) AS n FROM user_notification_optouts').get()).toEqual({ n: 1 });
		await saveNotificationPreferences(database.db, 'alice', new Set(['digest', 'bogus']));
		expect(await optOutsOf(database.db, 'alice')).toEqual(new Set(['claim_pool', 'claim_updates', 'claim_queue', 'mentions', 'assignments']));
		await saveNotificationPreferences(database.db, 'alice', new Set(NOTIFICATION_CATEGORIES));
		expect(await optOutsOf(database.db, 'alice')).toEqual(new Set());
	});

	it('rejects an unknown category in storage', () => {
		expect(() => optOut('alice', 'everything')).toThrow();
	});

	it('finds which of several users opted out of a category', async () => {
		optOut('alice', 'digest'); optOut('bob', 'mentions');
		expect(await optedOutUserIds(database.db, ['alice', 'bob'], 'digest')).toEqual(new Set(['alice']));
		expect(await optedOutUserIds(database.db, [], 'digest')).toEqual(new Set());
	});

	it('never filters a kind without a category', () => {
		optOut('alice', 'digest'); optOut('alice', 'mentions'); optOut('alice', 'assignments');
		const probe = (kind: string) => database.sqlite.prepare(`SELECT ${notOptedOutSql("'alice'", '?')} AS ok`).get(kind);
		expect(probe('invitation')).toEqual({ ok: 1 });
		expect(probe('digest')).toEqual({ ok: 0 });
	});
});

describe('at queue time', () => {
	it('insertRow writes no row for an opted-out recipient and still writes it for others', async () => {
		optOut('bob', 'assignments'); optOut('alice', 'digest');
		expect(await insertRow(database.db, 1, 'assignment', 2, 1, 's', 'b', NOW, null)).toBe(0);
		expect(await insertRow(database.db, 1, 'assignment', 1, 1, 's', 'b', NOW, null)).toBe(1);
		expect(await insertRow(database.db, 1, 'digest', 1, null, 's', 'b', NOW, null)).toBe(0);
		expect(await insertRow(database.db, 1, 'digest', 2, null, 's', 'b', NOW, null)).toBe(1);
		expect(await insertRow(database.db, 1, 'mention', 2, 1, 's', 'b', NOW, null)).toBe(1);
		expect(outboxRows().map((row) => `${row.kind}:${row.to_membership_id}`)).toEqual(['assignment:1', 'digest:2', 'mention:2']);
	});

	it('one category does not silence another', async () => {
		optOut('bob', 'mentions');
		expect(await insertRow(database.db, 1, 'assignment', 2, 1, 's', 'b', NOW, null)).toBe(1);
		expect(await insertRow(database.db, 1, 'mention', 2, 1, 's', 'b', NOW, null)).toBe(0);
	});

	it('purpose notices: discussion is "mentions", assignment is "assignments"', () => {
		optOut('bob', 'mentions');
		const run = (kind: string) => Number(database.sqlite.prepare(INSERT_PURPOSE_NOTICE_SQL.replace(/\?(\d)/g, '?$1')).run(1, kind, 2, 1, 's', 'b', NOW).changes);
		expect(run('mention')).toBe(0);
		expect(run('purpose')).toBe(1);
		optOut('bob', 'assignments');
		expect(run('purpose')).toBe(0);
	});

	it('the digest skips opted-out members without touching the others', async () => {
		database.sqlite.exec("UPDATE transactions SET responsible_membership_id=2 WHERE id=1");
		database.sqlite.prepare('INSERT INTO transactions(id,org_id,pocket_id,txn_date,counterparty,amount_minor,responsible_membership_id,created_at,updated_at) VALUES(3,1,1,?,?,?,1,0,0)').run('2025-03-05', 'Toko B', -100000);
		// Read the organization after the inserts: they bump notification_revision, which queueDigest pins.
		const org = database.sqlite.prepare('SELECT * FROM organizations WHERE id=1').get() as unknown as OrgRow;
		optOut('bob', 'digest');
		const queued = await queueDigest(database.db, org, await membersOfOrg(database.db, 1));
		expect(queued).toBe(1);
		expect(outboxRows().map((row) => `${row.kind}:${row.to_membership_id}`)).toEqual(['digest:1']);
	});
});

describe('at send time', () => {
	it('cancels rows queued before the user opted out; they are never sent or retried', async () => {
		outbox('assignment', 1); outbox('mention', 2); outbox('digest', 2, 1, 1); outbox('assignment', 2);
		optOut('bob', 'mentions'); optOut('bob', 'digest');
		const result = await deliverOutbox(env, database.db, 1, base);
		expect(result.failed).toBe(0);
		expect(recipients()).toEqual(['alice@example.test', 'bob@example.test']); // alice's assignment, bob's assignment
		const rows = outboxRows();
		expect(rows.map((row) => [row.kind, row.to_membership_id, row.cancelled_at !== null, row.sent_at !== null])).toEqual([
			['assignment', 1, false, true],
			['mention', 2, true, false],
			['digest', 2, true, false],
			['assignment', 2, false, true]
		]);
		vi.mocked(sendSmtp).mockClear();
		await deliverOutbox(env, database.db, 1, base);
		expect(sendSmtp).not.toHaveBeenCalled();
	});

	it('applies across organizations and without regard to the organization setting', async () => {
		outbox('mention', 3, 2, 2);
		optOut('bob', 'mentions');
		await deliverOutbox(env, database.db, 2, base);
		expect(sendSmtp).not.toHaveBeenCalled();
		expect(outboxRows()[0]!.cancelled_at).not.toBeNull();
	});

	it('turning a category back on delivers rows queued afterwards', async () => {
		optOut('bob', 'mentions');
		await saveNotificationPreferences(database.db, 'bob', new Set(NOTIFICATION_CATEGORIES));
		outbox('mention', 2);
		await deliverOutbox(env, database.db, 1, base);
		expect(recipients()).toEqual(['bob@example.test']);
	});

	it('cancelOptedOutRows leaves sent and already cancelled rows alone and reports the count', async () => {
		outbox('mention', 2); outbox('mention', 2);
		database.sqlite.exec('UPDATE notification_outbox SET sent_at=5 WHERE id=1');
		optOut('bob', 'mentions');
		expect(await cancelOptedOutRows(database.db, 1, 99)).toBe(1);
		expect(await cancelOptedOutRows(database.db, 1, 99)).toBe(0);
		expect(outboxRows().map((row) => row.cancelled_at)).toEqual([null, 99]);
	});

	it('every email footer links to the preferences section', async () => {
		outbox('assignment', 1);
		await deliverOutbox(env, database.db, 1, base);
		const message = vi.mocked(sendSmtp).mock.calls[0]![1];
		expect(message.body).toContain(`${base}/account#notifications`);
		expect(message.html).toContain(`href="${base}/account#notifications"`);
	});
});
