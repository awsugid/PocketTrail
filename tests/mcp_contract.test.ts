// Contract tests for every MCP tool: call each tool against seeded data and validate the REAL result
// against the output schema in src/lib/server/mcp_contract.ts. Renaming or reshaping a field in any
// service the tools read from fails here. Three connection kinds are covered:
//   - multi-organization OAuth connection (all_orgs grant),
//   - legacy single-organization OAuth grant (all_orgs=0),
//   - legacy static credential (no user; only finance_summary and transaction_details, unwrapped shapes).

import { describe, it, expect } from 'vitest';
import { POST } from '../src/routes/mcp/+server';
import { mcpMessage, type Credential } from '../src/lib/server/mcp';
import { TOOLS, READ_TOOLS, WRITE_TOOLS, toolByName } from '../src/lib/server/mcp_contract';
import { s, validate, type Schema } from '../src/lib/server/mcp_schema';
import { hashToken } from '../src/lib/server/tokens';
import { testDatabase } from './helpers/sqlite';

const SCOPES = ['finance:read', 'purposes:read', 'income:write', 'tags:write', 'purposes:write'];
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

async function setup() {
	const { db } = testDatabase(), url = new URL('https://finance.example.test/mcp');
	const env = { DB: db, APP_ORIGIN: 'https://finance.example.test', SECRET_SESSION_KEY: 'test-session-key-with-at-least-32-characters', MCP_OAUTH_CLIENTS: JSON.stringify([{ clientId: 'AI', name: 'Test', redirectUris: ['https://client.example.test/callback'], scopes: SCOPES }]) };
	const T0 = Date.parse('2026-01-05T03:00:00Z');
	const sql = [
		"INSERT INTO users(id,email,name,created_at) VALUES('u','u@example.test','User',0),('x','x@example.test','Other',0)",
		"INSERT INTO organizations(id,slug,name,created_at) VALUES(1,'alpha','Alpha',0),(2,'beta','Beta',0),(3,'gamma','Gamma',0)",
		`UPDATE organizations SET logo_key='org-logos/1/${'ab'.repeat(32)}.png' WHERE id=1`,
		`INSERT INTO roles(id,org_id,name,permissions) VALUES(1,1,'Approver','["ViewTransactions","DocumentTransactions","ApproveTransactions"]'),(2,2,'Member','["ViewTransactions"]'),(3,3,'Admin','["ViewTransactions","DocumentTransactions","ApproveTransactions"]')`,
		"INSERT INTO memberships(id,org_id,user_id,role_id,handle,created_at) VALUES(1,1,'u',1,'u',0),(2,2,'u',2,'u',0),(3,3,'x',3,'x',0),(5,2,'x',2,'x',0),(6,1,'x',1,'x',0)",
		"INSERT INTO pockets(id,org_id,name,opening_balance_minor,owner_membership_id) VALUES(1,1,'A pocket',5000,6),(2,2,'B pocket',0,5),(3,3,'C pocket',0,3)",
		// alpha: expense 1 (responsible x, allocated, tagged, in review), income 2, expense 4 (needs details); beta: income 3
		`INSERT INTO transactions(id,org_id,pocket_id,txn_date,txn_time,counterparty,bank_id,amount_minor,balance_minor,explanation,responsible_membership_id,created_at,updated_at) VALUES
		 (1,1,1,'2026-01-02','09:15:00','Vendor / Jago 1234567890','B1',-10000,40000,'Paid for supplies',6,0,0),
		 (2,1,1,'2026-01-01',NULL,'Sponsor','B2',20000,50000,'',1,0,0),
		 (4,1,1,'2026-01-03','10:00:00','Cafe','B4',-5000,35000,'',6,0,0),
		 (3,2,2,'2026-01-03',NULL,'Beta customer','B3',300,300,'',2,0,0),
		 (5,3,3,'2026-01-05',NULL,'Gamma only','B5',400,400,'',3,0,0)`,
		"INSERT INTO purposes(id,org_id,name,kind,notes,created_by_membership_id,created_at,updated_at) VALUES(1,1,'Supplies','expense','Printer paper',1,0,0),(2,2,'Beta purpose','income','done',2,0,0),(3,3,'Gamma purpose','income','',3,0,0),(4,1,'Grant','income','Received',1,0,0)",
		"INSERT INTO purpose_responsibles(purpose_id,membership_id,since) VALUES(1,6,0)",
		"INSERT INTO allocations(id,org_id,purpose_id,transaction_id,amount_minor,created_at) VALUES(1,1,1,1,10000,0),(2,1,4,2,20000,0)",
		"INSERT INTO tags(id,org_id,name) VALUES(1,1,'Office')",
		"INSERT INTO transaction_tags(org_id,transaction_id,tag_id) VALUES(1,1,1)",
		`INSERT INTO purpose_messages(id,org_id,purpose_id,author_membership_id,body_md,created_at) VALUES(1,1,1,1,'Receipt attached',${T0})`,
		`INSERT INTO purpose_audit(id,org_id,purpose_id,actor_membership_id,action,details,created_at) VALUES(1,1,1,1,'created','{}',${T0})`,
		`INSERT INTO documents(id,org_id,kind,r2_key,filename,content_type,size_bytes,note,uploaded_by_membership_id,created_at,purpose_id) VALUES(1,1,'evidence','k1','receipt.pdf','application/pdf',1234,'Receipt',1,${T0},1)`,
		`INSERT INTO expense_review_requests(id,org_id,transaction_id,revision,requested_at,requested_by_membership_id) VALUES('rq1',1,1,0,${T0},6)`,
		`INSERT INTO mcp_grants(id,user_id,org_id,client_id,scope,scope_json,created_at,all_orgs) VALUES('gAll','u',1,'AI','${SCOPES.join(' ')}','${JSON.stringify(SCOPES)}',${Date.now()},1),('gLegacy','u',2,'AI','${SCOPES.join(' ')}','${JSON.stringify(SCOPES)}',${Date.now()},0)`
	];
	for (const statement of sql) await db.prepare(statement).run();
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
		const rpc = async (method: string, params?: unknown) => (await (await post(token, { jsonrpc: '2.0', id: id++, method, params }, headers)).json()).result;
		const call = async (name: string, args: unknown = {}) => rpc('tools/call', { name, arguments: args });
		return { rpc, call, tools: async () => (await rpc('tools/list')).tools as any[] };
	}
	return { db, client };
}

/** Calls a tool, asserts success, and validates BOTH the text payload and structuredContent against the contract. */
type Client = Awaited<ReturnType<Awaited<ReturnType<typeof setup>>['client']>>;
async function callValid(c: Client, name: string, args: unknown = {}) {
	const result = await c.call(name, args);
	expect(result.isError, result.content?.[0]?.text).toBe(false);
	const payload = JSON.parse(result.content[0].text);
	expect(result.structuredContent).toEqual(payload);
	const errors = validate(toolByName(name)!.output, payload);
	expect(errors, `${name} output violates its contract`).toEqual([]);
	return payload;
}

/** Every `…At` key in a payload is an ISO-8601 instant; every `…Minor` key is an integer; no epoch numbers, no bare money names. */
function expectNamingRules(value: unknown, path = '$') {
	if (Array.isArray(value)) return value.forEach((item, index) => expectNamingRules(item, `${path}[${index}]`));
	if (!value || typeof value !== 'object') return;
	for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
		if (/At$/.test(key) && item !== null) expect(typeof item === 'string' && ISO.test(item), `${path}.${key} must be an ISO-8601 instant, got ${JSON.stringify(item)}`).toBe(true);
		if (/Minor$/.test(key) && item !== null) expect(Number.isSafeInteger(item), `${path}.${key} must be an integer`).toBe(true);
		expect(['amount', 'balance', 'income', 'expense', 'net', 'price'], `${path}.${key} is a bare money name; money ends in Minor`).not.toContain(key);
		expectNamingRules(item, `${path}.${key}`);
	}
}

describe('schema kit', () => {
	it('is strict: missing, unexpected and mistyped fields are all reported, and instants must be ISO', () => {
		const schema = s.object({ id: s.int(), at: s.instant(), maybe: s.optional(s.string()), kind: s.enum(['a', 'b']), rows: s.array(s.object({ amountMinor: s.int() })) });
		expect(validate(schema, { id: 1, at: '2026-01-01T00:00:00.000Z', kind: 'a', rows: [{ amountMinor: 5 }] })).toEqual([]);
		expect(validate(schema, { id: 1.5, at: 1700000000000, kind: 'c', rows: [{ amountMinor: '5' }], extra: 1 })).toEqual(expect.arrayContaining([
			expect.stringContaining('$.id'), expect.stringContaining('$.at'), expect.stringContaining('$.kind'), expect.stringContaining('$.rows[0].amountMinor'), '$.extra: unexpected field'
		]));
		expect(validate(schema, { id: 1 })).toEqual(expect.arrayContaining(['$.at: missing', '$.kind: missing', '$.rows: missing']));
	});
	it('emits JSON Schema', () => {
		expect(s.object({ id: s.int({ minimum: 1 }), tag: s.optional(s.nullable(s.string())) }).json).toEqual({
			type: 'object', properties: { id: { type: 'integer', minimum: 1 }, tag: { anyOf: [{ type: 'string' }, { type: 'null' }] } }, required: ['id'], additionalProperties: false
		});
	});
});

describe('tool registry', () => {
	it('declares every tool once, with an input and an output schema', () => {
		const names = TOOLS.map((tool) => tool.name);
		expect(new Set(names).size).toBe(names.length);
		expect(names.sort()).toEqual(['allocate_transaction', 'approve_expense', 'finance_summary', 'list_organizations', 'list_purposes', 'list_transactions', 'purpose_details', 'request_expense_changes', 'set_income_notes', 'set_transaction_tag', 'transaction_details']);
		expect(READ_TOOLS.length + WRITE_TOOLS.length).toBe(names.length);
	});
	it('names every input and output field by the unit rules', () => {
		const json = JSON.stringify(TOOLS.map((tool) => [tool.output.json, tool.staticOutput?.json]));
		expect(json).not.toMatch(/"(amount|balance|income|expense|net|closingBalance|balanceAsOf|balanceAfter)":/);
	});
});

describe('multi-organization OAuth connection', () => {
	it('tools/list advertises an inputSchema and outputSchema for every tool', async () => {
		const { client } = await setup(), c = await client('all'), tools = await c.tools();
		expect(tools.map((tool) => tool.name).sort()).toEqual(TOOLS.map((tool) => tool.name).sort());
		for (const tool of tools) {
			expect(tool.inputSchema.type, tool.name).toBe('object');
			expect(tool.outputSchema.type, tool.name).toBe('object');
			expect(tool.outputSchema.additionalProperties, tool.name).toBe(false);
		}
		expect(tools.find((tool) => tool.name === 'list_transactions').outputSchema.properties.data.properties.entries.items.properties.review.properties.requestedAt).toEqual({ anyOf: [{ type: 'string', format: 'date-time' }, { type: 'null' }] });
	});

	it('every read tool returns data that satisfies its output schema', async () => {
		const { client } = await setup(), c = await client('all');
		const organizations = await callValid(c, 'list_organizations');
		expect(organizations.data.organizations.map((o: any) => o.slug)).toEqual(['alpha', 'beta']);
		// logoUrl is optional and absolute: present only for the organization that has a logo.
		expect(organizations.data.organizations.map((o: any) => o.logoUrl)).toEqual([`https://finance.example.test/org-logo/1/${'ab'.repeat(32)}.png`, undefined]);

		const summary = await callValid(c, 'finance_summary');
		expect(summary.data.organizations.map((o: any) => o.org.slug)).toEqual(['alpha', 'beta']);
		expect(summary.data.organizations[0].summary).toMatchObject({ incomeMinor: 20000, expenseMinor: 15000, netMinor: 5000, closingBalanceMinor: 35000, needsActionAmountMinor: expect.any(Number) });
		expect(summary.data.organizations[0].summary.pocket).toMatchObject({ id: 1, balanceMinor: 35000 });
		expect(summary.data.organizations[0].summary.pocket.balanceReportedAt).toBe('2026-01-03T03:00:00.000Z');
		const narrowed = await callValid(c, 'finance_summary', { org: 'alpha' });
		expect(narrowed.data).toMatchObject({ org: { slug: 'alpha' }, summary: { incomeMinor: 20000 } });

		const transactions = await callValid(c, 'list_transactions');
		expect(transactions.data.entries.map((e: any) => [e.org.slug, e.id])).toEqual([['alpha', 4], ['beta', 3], ['alpha', 1], ['alpha', 2]]);
		const first = transactions.data.entries.find((e: any) => e.id === 1);
		expect(first).toMatchObject({ amountMinor: 10000, direction: 'out', counterparty: { name: 'Vendor', bankAccount: '•••• 7890' }, status: 'pending_review', review: { state: 'pending_review', requestedAt: '2026-01-05T03:00:00.000Z', eligibleReviewerCount: 1, viewerCanDecide: true }, allocations: [{ purposeName: 'Supplies', amountMinor: 10000 }] });
		const single = await callValid(c, 'list_transactions', { org: 'alpha', filters: 'dir=out&min=50&from=2026-01-01&to=2026-01-31' });
		expect(single.data.selection).toMatchObject({ dir: 'out', minMinor: 5000, fromDate: '2026-01-01', toDate: '2026-01-31', maxMinor: null });
		expect(single.data.summary).toBeDefined();
		expect(single.data.filterOptions.tags).toEqual([{ id: 1, name: 'Office', usageCount: 1 }]);

		const detail = await callValid(c, 'transaction_details', { id: 1 });
		expect(detail.data).toMatchObject({ org: { slug: 'alpha' }, revision: 0, explanation: 'Paid for supplies', tags: [{ id: 1, name: 'Office' }], review: { state: 'pending_review', decision: null, requestedBy: { membershipId: 6 }, eligibleReviewers: [{ membershipId: 1 }] } });
		const income = await callValid(c, 'transaction_details', { id: 2 });
		expect(income.data).toMatchObject({ direction: 'in', status: 'needs_details', review: { state: 'not_required' } });

		const purposes = await callValid(c, 'list_purposes');
		expect(purposes.data.entries.map((e: any) => [e.org.slug, e.id])).toEqual([['alpha', 1], ['beta', 2], ['alpha', 4]]);
		await callValid(c, 'list_purposes', { org: 'alpha', filters: 'kind=expense' });

		const purpose = await callValid(c, 'purpose_details', { id: 1 });
		expect(purpose.data).toMatchObject({ org: { slug: 'alpha' }, createdAt: '1970-01-01T00:00:00.000Z', messages: [{ createdAt: '2026-01-05T03:00:00.000Z' }], evidence: [{ filename: 'receipt.pdf', createdAt: '2026-01-05T03:00:00.000Z' }], audit: [{ createdAt: '2026-01-05T03:00:00.000Z' }], totalMinor: 10000 });
		expect(purpose.data.expenseReviews[0].review.requestedAt).toBe('2026-01-05T03:00:00.000Z');

		for (const payload of [organizations, summary, narrowed, transactions, single, detail, income, purposes, purpose]) expectNamingRules(payload.data);
	});

	it('every write tool returns a result that satisfies its output schema', async () => {
		const { client } = await setup(), c = await client('all');
		const tagged = await callValid(c, 'set_transaction_tag', { id: 1, revision: 0, tag: 'Fresh' });
		expect(tagged).toMatchObject({ actorType: 'AI', onBehalfOf: 'User', org: { slug: 'alpha' }, transactionId: 1 });
		const removed = await callValid(c, 'set_transaction_tag', { id: 1, revision: tagged.revision, remove_tag: 1 });
		const income = await callValid(c, 'set_income_notes', { id: 2, revision: 0, notes: 'Donation from sponsor' });
		expect(income.revision).toBeGreaterThan(0);
		const allocated = await callValid(c, 'allocate_transaction', { id: 4, revision: 0, justification: 'Belongs to supplies', allocations: [{ purpose_id: 1, amount_minor: 5000 }] });
		expect(allocated.transactionId).toBe(4);
		// The approver must be independent of the expense: transaction 1 is x's, u decides.
		const detail = (await callValid(c, 'transaction_details', { id: 1 })).data;
		const decided = await callValid(c, 'request_expense_changes', { id: 1, revision: detail.review.revision, note: 'Please attach the receipt' });
		expect(decided.review).toMatchObject({ state: 'changes_requested', decision: { outcome: 'changes_requested', note: 'Please attach the receipt', decidedBy: { membershipId: 1 } } });
		expectNamingRules(decided); expectNamingRules(tagged); expectNamingRules(removed); expectNamingRules(allocated);
		// The decision is read back through the read contract too.
		const after = await callValid(c, 'transaction_details', { id: 1 });
		expect(after.data.review.decision).toMatchObject({ outcome: 'changes_requested' });
		expect(after.data.review.decision.decidedAt).toMatch(ISO);
		await callValid(c, 'purpose_details', { id: 1 });
	});

	it('a claims-basis decision (no decider, transfer fee) and a claimant exclusion satisfy the review contract', async () => {
		const { db, client } = await setup(), c = await client('all');
		for (const statement of [
			// x (membership 6) is the claimant; u approved the claim. Transaction 6 was approved through it with a Rp 25 fee;
			// transaction 7 is a mismatched payout of the same purpose in a normal round, x excluded as claimant.
			"INSERT INTO claims(id,claimant_user_id,amount_minor,purchase_date,description,status,org_id,decided_by_membership_id,submitted_at,created_at,updated_at) VALUES(1,'x',7000,'2026-01-04','Snacks','paid',1,1,0,0,0)",
			"INSERT INTO purposes(id,org_id,name,kind,notes,created_by_membership_id,created_at,updated_at,claim_id) VALUES(5,1,'Reimburse: Snacks','expense','Snacks',1,0,0,1)",
			"UPDATE claims SET purpose_id=5 WHERE id=1",
			"INSERT INTO purpose_responsibles(purpose_id,membership_id,since) VALUES(5,1,0)",
			"INSERT INTO transactions(id,org_id,pocket_id,txn_date,counterparty,amount_minor,responsible_membership_id,status,created_at,updated_at) VALUES(6,1,1,'2026-01-06','x payout',-9500,1,'approved',0,0),(7,1,1,'2026-01-07','x payout 2',-100,1,'pending',0,0)",
			"INSERT INTO allocations(id,org_id,purpose_id,transaction_id,amount_minor,created_at) VALUES(3,1,5,6,7000,0),(4,1,5,7,100,0)",
			"INSERT INTO expense_review_requests(id,org_id,transaction_id,revision,requested_at,requested_by_membership_id,outcome,decided_at,basis,transfer_fee_minor) VALUES('rq6',1,6,0,1000,1,'approved',2000,'claims',2500),('rq7',1,7,0,1000,1,NULL,NULL,'reviewer',0)",
			"INSERT INTO expense_review_claims(request_id,claim_id) VALUES('rq6',1)"
		]) await db.prepare(statement).run();
		const approved = await callValid(c, 'transaction_details', { id: 6 });
		expect(approved.data.review).toMatchObject({ state: 'approved', decision: { outcome: 'approved', decidedBy: null, basis: 'claims', claimIds: [1], transferFeeMinor: 2500, decidedAt: new Date(2000).toISOString() } });
		const pending = await callValid(c, 'transaction_details', { id: 7 });
		expect(pending.data.review.excludedReviewers).toEqual(expect.arrayContaining([expect.objectContaining({ membershipId: 6, excludedReason: 'claimant_of_claim_purpose', purposeIds: [5] })]));
		await callValid(c, 'purpose_details', { id: 5 });
		expectNamingRules(approved.data); expectNamingRules(pending.data);
	});

	it('errors are plain text results, never structured output', async () => {
		const { client } = await setup(), c = await client('all');
		const missing = await c.call('transaction_details', { id: 999 });
		expect(missing).toMatchObject({ isError: true, content: [{ type: 'text', text: 'Transaction not found' }] });
		expect(missing.structuredContent).toBeUndefined();
	});
});

describe('legacy single-organization OAuth grant', () => {
	it('returns the same shapes, limited to its own organization', async () => {
		const { client } = await setup(), c = await client('legacy');
		const organizations = await callValid(c, 'list_organizations');
		expect(organizations.data.organizations.map((o: any) => o.slug)).toEqual(['beta']);
		const summary = await callValid(c, 'finance_summary');
		expect(summary.data).toMatchObject({ org: { slug: 'beta' }, summary: { incomeMinor: 300 } });
		const transactions = await callValid(c, 'list_transactions');
		expect(transactions.data.entries.map((e: any) => [e.org.slug, e.id])).toEqual([['beta', 3]]);
		const detail = await callValid(c, 'transaction_details', { id: 3 });
		expect(detail.data).toMatchObject({ direction: 'in', amountMinor: 300 });
		await callValid(c, 'list_purposes');
		await callValid(c, 'purpose_details', { id: 2 });
		for (const payload of [organizations, summary, transactions, detail]) expectNamingRules(payload.data);
	});
	it('offers only the tools its organization role allows (member: no writes)', async () => {
		const { client } = await setup(), c = await client('legacy');
		const names = (await c.tools()).map((tool) => tool.name);
		expect(names).toEqual(['finance_summary', 'transaction_details', 'list_transactions', 'list_purposes', 'purpose_details', 'list_organizations']);
	});
});

describe('legacy static credential (no user, one organization)', () => {
	const credential: Credential = { orgSlug: 'alpha', clientId: 'legacy', tokenHash: '', expiresAt: Date.now() + 60000, audience: 'https://finance.example.test/mcp' };
	it('exposes finance_summary and transaction_details with unwrapped shapes that satisfy staticOutput', async () => {
		const { db } = await setup();
		const call = async (name: string, args = {}) => (await mcpMessage(db, credential, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) as any).result;
		const list = (await mcpMessage(db, credential, { jsonrpc: '2.0', id: 1, method: 'tools/list' }) as any).result.tools;
		expect(list.map((tool: any) => tool.name)).toEqual(['finance_summary', 'transaction_details']);
		for (const tool of list) { expect(tool.outputSchema.type).toBe('object'); expect(tool.inputSchema.properties.org).toBeUndefined(); }
		for (const [name, args] of [['finance_summary', {}], ['transaction_details', { id: 1 }]] as const) {
			const result = await call(name, args);
			expect(result.isError, result.content[0].text).toBe(false);
			const payload = JSON.parse(result.content[0].text);
			expect(validate(toolByName(name)!.staticOutput as Schema<unknown>, payload), name).toEqual([]);
			expect(result.structuredContent).toEqual(payload);
			expectNamingRules(payload.data);
		}
	});
});
