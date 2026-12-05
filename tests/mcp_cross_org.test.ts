import { it, expect } from 'vitest';
import { POST } from '../src/routes/mcp/+server';
import { testDatabase } from './helpers/sqlite';
import { hashToken } from '../src/lib/server/tokens';

const SCOPES = ['finance:read', 'purposes:read', 'income:write', 'tags:write', 'purposes:write'];

async function setup() {
	const { db } = testDatabase(), url = new URL('https://finance.example.test/mcp');
	const env = { DB: db, SECRET_SESSION_KEY: 'test-session-key-with-at-least-32-characters', MCP_OAUTH_CLIENTS: JSON.stringify([{ clientId: 'AI', name: 'Test', redirectUris: ['https://client.example.test/callback'], scopes: SCOPES }]) };
	const sql = [
		"INSERT INTO users(id,email,name,created_at) VALUES('u','u@example.test','User',0),('x','x@example.test','Other',0)",
		"INSERT INTO organizations(id,slug,name,created_at) VALUES(1,'alpha','Alpha',0),(2,'beta','Beta',0),(3,'gamma','Gamma',0)",
		`INSERT INTO roles(id,org_id,name,permissions) VALUES(1,1,'Approver','["ViewTransactions","DocumentTransactions","ApproveTransactions"]'),(2,2,'Member','["ViewTransactions"]'),(3,3,'Admin','["ViewTransactions","DocumentTransactions","ApproveTransactions"]')`,
		"INSERT INTO memberships(id,org_id,user_id,role_id,handle,created_at) VALUES(1,1,'u',1,'u',0),(2,2,'u',2,'u',0),(3,3,'x',3,'x',0),(5,2,'x',2,'x',0),(6,1,'x',1,'x',0)",
		"INSERT INTO pockets(id,org_id,name,owner_membership_id) VALUES(1,1,'A pocket',6),(2,2,'B pocket',5),(3,3,'C pocket',3)",
		"INSERT INTO transactions(id,org_id,pocket_id,txn_date,amount_minor,responsible_membership_id,created_at,updated_at) VALUES(1,1,1,'2026-01-02',-100,1,0,0),(2,1,1,'2026-01-01',200,1,0,0),(3,2,2,'2026-01-03',300,2,0,0),(4,3,3,'2026-01-05',400,3,0,0)",
		"INSERT INTO purposes(id,org_id,name,kind,created_by_membership_id,created_at,updated_at) VALUES(1,1,'Alpha purpose','expense',1,0,0),(2,2,'Beta purpose','income',2,0,0),(3,3,'Gamma purpose','income',3,0,0)",
		`INSERT INTO mcp_grants(id,user_id,org_id,client_id,scope,scope_json,created_at,all_orgs) VALUES('gAll','u',1,'AI','${SCOPES.join(' ')}','${JSON.stringify(SCOPES)}',${Date.now()},1),('gLegacy','u',2,'AI','${SCOPES.join(' ')}','${JSON.stringify(SCOPES)}',${Date.now()},0)`
	];
	for (const s of sql) await db.prepare(s).run();
	const tokens: Record<string, string> = { all: 'a'.repeat(43), legacy: 'l'.repeat(43) };
	await db.prepare('INSERT INTO mcp_tokens(token_hash,grant_id,resource,expires_at) VALUES(?1,?2,?3,?4),(?5,?6,?3,?4)').bind(hashToken(tokens.all!), 'gAll', url.href, Date.now() + 600000, hashToken(tokens.legacy!), 'gLegacy').run();
	const post = (token: string, body: unknown, headers: Record<string, string> = {}) =>
		POST({ url, platform: { env }, request: new Request(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(body) }) } as any);
	async function client(which: 'all' | 'legacy') {
		const token = tokens[which]!;
		const init = await post(token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'AI', version: '1' } } });
		const headers = { 'mcp-session-id': init.headers.get('mcp-session-id')!, 'mcp-protocol-version': '2025-11-25' };
		await post(token, { jsonrpc: '2.0', method: 'notifications/initialized' }, headers);
		let id = 2;
		const rpc = async (method: string, params?: unknown) => post(token, { jsonrpc: '2.0', id: id++, method, params }, headers);
		const call = async (name: string, args: unknown = {}) => (await (await rpc('tools/call', { name, arguments: args })).json()).result;
		const data = async (name: string, args: unknown = {}) => { const r = await call(name, args); expect(r.isError, r.content[0].text).toBe(false); return JSON.parse(r.content[0].text).data; };
		const text = async (name: string, args: unknown = {}) => { const r = await call(name, args); expect(r.isError).toBe(true); return r.content[0].text as string; };
		const tools = async () => (await (await rpc('tools/list')).json()).result.tools as any[];
		const written = async (name: string, args: unknown) => { const r = await call(name, args); expect(r.isError, r.content[0].text).toBe(false); return JSON.parse(r.content[0].text); };
		return { rpc, call, data, text, tools, written };
	}
	return { db, client };
}

it('lists organizations with role and permission summary, live per request', async () => {
	const { db, client } = await setup(), c = await client('all');
	const orgs = (await c.data('list_organizations')).organizations;
	expect(orgs.map((o: any) => o.slug)).toEqual(['alpha', 'beta']);
	expect(orgs[0]).toMatchObject({ id: 1, name: 'Alpha', role: 'Approver', can: { read: true, document: true, approve: true } });
	expect(orgs[1]).toMatchObject({ id: 2, role: 'Member', permissions: ['ViewTransactions'], can: { read: true, document: false, approve: false } });
	// Joining another organization later grants it without reconnecting.
	await db.prepare("INSERT INTO memberships(id,org_id,user_id,role_id,handle,created_at) VALUES(4,3,'u',3,'u',0)").run();
	expect((await c.data('list_organizations')).organizations.map((o: any) => o.slug)).toEqual(['alpha', 'beta', 'gamma']);
	// Removal revokes immediately.
	await db.prepare('UPDATE memberships SET removed_at=1 WHERE id IN (2,4)').run();
	expect((await c.data('list_organizations')).organizations.map((o: any) => o.slug)).toEqual(['alpha']);
	expect(await c.text('transaction_details', { id: 3 })).toBe('Transaction not found');
	expect(await c.text('set_transaction_tag', { id: 3, revision: 0, tag: 'x' })).toBe('Transaction not found.');
	// Invited-but-not-accepted memberships grant nothing.
	await db.prepare('UPDATE memberships SET removed_at=NULL,invited=1 WHERE id=2').run();
	expect((await c.data('list_organizations')).organizations.map((o: any) => o.slug)).toEqual(['alpha']);
});

it('list tools span organizations with an org field on every item and no combined totals', async () => {
	const { client } = await setup(), c = await client('all');
	const txns = await c.data('list_transactions');
	expect(txns.entries.map((e: any) => [e.id, e.org.slug])).toEqual([[3, 'beta'], [1, 'alpha'], [2, 'alpha']]);
	expect(txns.entries[0].org).toEqual({ id: 2, slug: 'beta', name: 'Beta' });
	expect(txns).toMatchObject({ total: 3, page: 1, hasNext: false });
	expect(txns).not.toHaveProperty('summary');
	expect(txns).not.toHaveProperty('filterOptions');
	expect(txns.organizations.map((o: any) => [o.org.slug, o.total])).toEqual([['alpha', 2], ['beta', 1]]);
	const purposes = await c.data('list_purposes');
	expect(purposes.entries.map((e: any) => [e.id, e.org.slug])).toEqual([[1, 'alpha'], [2, 'beta']]);
	expect(purposes).not.toHaveProperty('summary');
	const summary = await c.data('finance_summary');
	expect(summary).not.toHaveProperty('summary');
	expect(JSON.stringify(summary)).not.toMatch(/combined|total_all/);
	expect(summary.organizations.map((o: any) => o.org.slug)).toEqual(['alpha', 'beta']);
	expect(summary.organizations[1].summary).toMatchObject({ incomeMinor: 300, expenseMinor: 0 });
	// org narrows by slug or id.
	expect((await c.data('list_transactions', { org: 'alpha' })).entries.map((e: any) => e.id)).toEqual([1, 2]);
	expect((await c.data('list_transactions', { org: '2' })).entries.map((e: any) => e.id)).toEqual([3]);
	const scoped = await c.data('finance_summary', { org: 'beta' });
	expect(scoped.organizations).toHaveLength(1);
	expect(scoped).toMatchObject({ org: { slug: 'beta' }, summary: { incomeMinor: 300 } });
	expect((await c.data('list_transactions', { org: 'beta' })).summary).toEqual(scoped.summary);
	// ID filters are organization-specific.
	expect(await c.text('list_transactions', { filters: 'purpose=1' })).toMatch(/organization-specific/);
	expect((await c.data('list_transactions', { org: 'alpha', filters: 'purpose=1' })).total).toBe(0);
});

it('merged pages are deterministic and clamp', async () => {
	const { db, client } = await setup(), c = await client('all');
	for (let i = 0; i < 60; i++) await db.prepare("INSERT INTO transactions(id,org_id,pocket_id,txn_date,amount_minor,created_at,updated_at) VALUES(?1,?2,?3,'2025-06-01',100,0,0)").bind(100 + i, 1 + (i % 2), 1 + (i % 2)).run();
	const one = await c.data('list_transactions'), two = await c.data('list_transactions', { filters: 'page=2' }), clamped = await c.data('list_transactions', { filters: 'page=99' });
	expect(one.entries).toHaveLength(50);
	expect(one).toMatchObject({ total: 63, pageCount: 2, hasNext: true });
	expect(two.entries).toHaveLength(13);
	expect(clamped.page).toBe(2);
	const ids = [...one.entries, ...two.entries].map((e: any) => `${e.org.id}:${e.id}`);
	expect(new Set(ids).size).toBe(63);
	expect(ids).toEqual((await c.data('list_transactions')).entries.concat((await c.data('list_transactions', { filters: 'page=2' })).entries).map((e: any) => `${e.org.id}:${e.id}`));
});

it('detail tools resolve the organization from the record; foreign and unknown are indistinguishable', async () => {
	const { client } = await setup(), c = await client('all');
	expect(await c.data('transaction_details', { id: 3 })).toMatchObject({ id: 3, org: { slug: 'beta' }, direction: 'in', amountMinor: 300 });
	expect(await c.data('purpose_details', { id: 1 })).toMatchObject({ id: 1, org: { slug: 'alpha' } });
	expect(await c.text('transaction_details', { id: 3, org: 'alpha' })).toBe('Transaction not found');
	// Record of an organization the user does not belong to behaves like a missing one.
	const foreignTxn = await c.text('transaction_details', { id: 4 }), missingTxn = await c.text('transaction_details', { id: 99999 });
	expect(foreignTxn).toBe(missingTxn);
	expect(await c.text('purpose_details', { id: 3 })).toBe(await c.text('purpose_details', { id: 99999 }));
	// Unknown and foreign org params give the identical answer.
	const unknownOrg = await c.text('list_transactions', { org: 'nope' });
	expect(unknownOrg).toBe('Organization not found.');
	for (const org of ['gamma', '3', 3]) expect(await c.text('list_transactions', { org })).toBe(unknownOrg);
	expect(await c.text('transaction_details', { id: 4, org: 'gamma' })).toBe(unknownOrg);
	expect(await c.text('finance_summary', { org: 'gamma' })).toBe(unknownOrg);
});

it('writes resolve the record organization and authorize with the role there only', async () => {
	const { db, client } = await setup(), c = await client('all');
	// Approver/documenter in alpha, plain member in beta.
	expect((await c.tools()).map((t) => t.name)).toEqual(expect.arrayContaining(['list_organizations', 'set_transaction_tag', 'approve_expense']));
	expect(await c.text('set_transaction_tag', { id: 3, revision: 0, tag: 'Leak' })).toBe('Documentation access denied.');
	expect(await c.text('set_income_notes', { id: 3, revision: 0, notes: 'Leak' })).toBe('Documentation access denied.');
	expect(await c.text('approve_expense', { id: 3, revision: 0, note: '' })).toBe('Documentation access denied.');
	expect(await c.text('set_transaction_tag', { id: 3, revision: 0, org: 'alpha', tag: 'Leak' })).toBe('Transaction not found.');
	expect(await db.prepare("SELECT COUNT(*) AS n FROM tags WHERE name='Leak'").first()).toEqual({ n: 0 });
	const ok = await c.written('set_transaction_tag', { id: 1, revision: 0, tag: 'Fine' });
	expect(ok).toMatchObject({ actorType: 'AI', org: { slug: 'alpha' }, transactionId: 1 });
	expect(await db.prepare("SELECT org_id FROM tags WHERE name='Fine'").first()).toEqual({ org_id: 1 });
	expect(await db.prepare("SELECT org_id,actor_type,delegated_user_id FROM audit_events WHERE action='transaction.tags_updated'").first()).toEqual({ org_id: 1, actor_type: 'AI', delegated_user_id: 'u' });
	// Foreign organization's record: not found, no write.
	expect(await c.text('set_transaction_tag', { id: 4, revision: 0, tag: 'Foreign' })).toBe('Transaction not found.');
	// Upgrading beta later is evaluated live.
	await db.prepare('UPDATE roles SET permissions=\'["ViewTransactions","DocumentTransactions"]\' WHERE id=2').run();
	expect((await c.written('set_transaction_tag', { id: 3, revision: 0, tag: 'Beta tag' })).org.slug).toBe('beta');
	expect(await db.prepare("SELECT org_id FROM tags WHERE name='Beta tag'").first()).toEqual({ org_id: 2 });
});

it('legacy org-bound grants keep covering only their own organization', async () => {
	const { client } = await setup(), c = await client('legacy');
	expect((await c.data('list_organizations')).organizations.map((o: any) => o.slug)).toEqual(['beta']);
	expect((await c.data('list_transactions')).entries.map((e: any) => [e.id, e.org.slug])).toEqual([[3, 'beta']]);
	expect(await c.text('transaction_details', { id: 1 })).toBe('Transaction not found');
	expect(await c.text('list_transactions', { org: 'alpha' })).toBe('Organization not found.');
	expect(await c.text('set_transaction_tag', { id: 1, revision: 0, tag: 'x' })).toBe('Transaction not found.');
	expect(await c.text('set_transaction_tag', { id: 3, revision: 0, tag: 'x' })).toBe('Documentation access denied.');
});

it('consent creates a user-wide grant that survives leaving the organization it was created from', async () => {
	const { issueCode, pkce } = await import('../src/lib/server/mcp_oauth');
	const { POST: exchange } = await import('../src/routes/oauth/token/+server');
	const { newSession, encodeCookie } = await import('../src/lib/server/session');
	const { db } = await setup();
	const secret = 'test-session-key-with-at-least-32-characters', origin = 'https://finance.example.test', verifier = 'v'.repeat(43);
	const env = { DB: db, SECRET_SESSION_KEY: secret, MCP_OAUTH_CLIENTS: JSON.stringify([{ clientId: 'AI', name: 'Test', redirectUris: ['http://127.0.0.1:123/callback'], scopes: SCOPES }]) };
	const cookie = await encodeCookie(secret, await newSession(secret, 'u', Math.floor(Date.now() / 1000)));
	const url = new URL(origin + '/oauth/authorize');
	for (const [k, v] of Object.entries({ client_id: 'AI', redirect_uri: 'http://127.0.0.1:123/callback', response_type: 'code', resource: origin + '/mcp', state: 's'.repeat(20), code_challenge: pkce(verifier), code_challenge_method: 'S256', scope: 'finance:read' })) url.searchParams.set(k, v);
	const event = { url, platform: { env }, cookies: { get: () => cookie }, request: new Request(url) } as any;
	// No organization chosen: anchored to the first usable org, covering all of them.
	const code = new URL(await issueCode(event)).searchParams.get('code')!;
	const grant = await db.prepare("SELECT id,org_id,all_orgs FROM mcp_grants WHERE all_orgs=1 AND scope='finance:read'").first<{ id: string; org_id: number; all_orgs: number }>();
	expect(grant).toMatchObject({ org_id: 1, all_orgs: 1 });
	// The anchor organization is left; another remains. The exchange still works.
	await db.prepare('UPDATE memberships SET removed_at=1 WHERE id=1').run();
	const token = await exchange({ url: new URL(origin + '/oauth/token'), platform: { env }, request: new Request(origin + '/oauth/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', client_id: 'AI', redirect_uri: 'http://127.0.0.1:123/callback', resource: origin + '/mcp', code, code_verifier: verifier }) }) } as any);
	expect(token.status).toBe(200);
	// Leaving every organization revokes the exchange.
	await db.prepare('UPDATE memberships SET removed_at=1 WHERE id=2').run();
	const refreshed = await exchange({ url: new URL(origin + '/oauth/token'), platform: { env }, request: new Request(origin + '/oauth/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', client_id: 'AI', refresh_token: (await token.json()).refresh_token, resource: origin + '/mcp' }) }) } as any);
	expect(refreshed.status).toBe(400);
});
