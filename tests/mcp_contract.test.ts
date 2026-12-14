// Contract tests for every MCP tool: call each tool against seeded data and validate the REAL result
// against the output schema in src/lib/server/mcp_contract.ts. Renaming or reshaping a field in any
// service the tools read from fails here. Three connection kinds are covered:
//   - multi-organization OAuth connection (all_orgs grant),
//   - legacy single-organization OAuth grant (all_orgs=0),
//   - legacy static credential (no user; only finance_summary and transaction_details, unwrapped shapes).

import { describe, it, expect } from 'vitest';
import { POST } from '../src/routes/mcp/+server';
import { mcpMessage, type Credential } from '../src/lib/server/mcp';
import { TOOLS, READ_TOOLS, WRITE_TOOLS, RECEIPT_BASE64_MAX_LENGTH, toolByName } from '../src/lib/server/mcp_contract';
import { s, validate, type Schema } from '../src/lib/server/mcp_schema';
import { hashToken } from '../src/lib/server/tokens';
import { listPoolClaims } from '../src/lib/server/claims';
import { fakeBucket } from './helpers/claims_world';
import { testDatabase } from './helpers/sqlite';

const FINANCE_SCOPES = ['finance:read', 'purposes:read', 'income:write', 'tags:write', 'purposes:write'];
const SCOPES = [...FINANCE_SCOPES, 'claims:read', 'claims:write', 'projects:read', 'projects:write'];
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

async function setup() {
	const { db } = testDatabase(), url = new URL('https://finance.example.test/mcp');
	const { bucket, objects } = fakeBucket();
	const env = { DB: db, DOCUMENTS: bucket, APP_ORIGIN: 'https://finance.example.test', SECRET_SESSION_KEY: 'test-session-key-with-at-least-32-characters', MCP_OAUTH_CLIENTS: JSON.stringify([{ clientId: 'AI', name: 'Test', redirectUris: ['https://client.example.test/callback'], scopes: SCOPES }]) };
	const T0 = Date.parse('2026-01-05T03:00:00Z');
	const sql = [
		"INSERT INTO users(id,email,name,created_at) VALUES('u','u@example.test','User',0),('x','x@example.test','Other',0)",
		"INSERT INTO organizations(id,slug,name,created_at) VALUES(1,'alpha','Alpha',0),(2,'beta','Beta',0),(3,'gamma','Gamma',0)",
		`UPDATE organizations SET logo_key='org-logos/1/${'ab'.repeat(32)}.png' WHERE id=1`,
		`INSERT INTO roles(id,org_id,name,permissions) VALUES(1,1,'Approver','["ViewTransactions","DocumentTransactions","ApproveTransactions","ManagePurposes","ManageProjects"]'),(2,2,'Member','["ViewTransactions"]'),(3,3,'Admin','["ViewTransactions","DocumentTransactions","ApproveTransactions"]')`,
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
		"INSERT INTO projects(id,org_id,name,start_date,end_date,notes,fee_per_ticket_minor,tickets_sold,check_outs,created_at,updated_at) VALUES(1,1,'Retreat','2026-02-01','2026-02-03','Notes',5000000,10,4,0,0),(2,2,'Beta project',NULL,NULL,'',NULL,NULL,NULL,0,0)",
		"UPDATE purposes SET project_id=1 WHERE id IN (1,4)",
		"INSERT INTO transaction_tags(org_id,transaction_id,tag_id) VALUES(1,1,1)",
		`INSERT INTO purpose_messages(id,org_id,purpose_id,author_membership_id,body_md,created_at) VALUES(1,1,1,1,'Receipt attached',${T0})`,
		`INSERT INTO purpose_audit(id,org_id,purpose_id,actor_membership_id,action,details,created_at) VALUES(1,1,1,1,'created','{}',${T0})`,
		`INSERT INTO documents(id,org_id,kind,r2_key,filename,content_type,size_bytes,note,uploaded_by_membership_id,created_at,purpose_id) VALUES(1,1,'evidence','k1','receipt.pdf','application/pdf',1234,'Receipt',1,${T0},1)`,
		`INSERT INTO expense_review_requests(id,org_id,transaction_id,revision,requested_at,requested_by_membership_id) VALUES('rq1',1,1,0,${T0},6)`,
		// reimbursement claims: 1 x pool; 2 u pool (own); 3 x alpha approved (u approves there); 4 x beta waiting, 5 x beta approved (u is a plain Member in beta);
		// 6 u's own claim in beta, approved
		"UPDATE users SET picture='https://lh3.googleusercontent.com/a/x' WHERE id='x'",
		"UPDATE users SET payout_bank_name='BCA',payout_account_number='1234567890',payout_account_holder='User Holder',payout_updated_at=0 WHERE id='u'",
		"UPDATE users SET payout_bank_name='BNI',payout_account_number='9876543210',payout_account_holder='X Holder',payout_updated_at=0 WHERE id='x'",
		`INSERT INTO claims(id,claimant_user_id,amount_minor,purchase_date,description,event_note,status,org_id,decided_by_membership_id,decided_at,decision_note,payout_bank_name,payout_account_number,payout_account_holder,submitted_at,expires_at,created_at,updated_at) VALUES
		 (1,'x',12500,'2026-01-04','Printer paper','Meetup Januari','waiting',NULL,NULL,NULL,'',NULL,NULL,NULL,${T0},${T0 + 2592000000},${T0},${T0}),
		 (2,'u',8000,'2026-01-03','Taxi','','waiting',NULL,NULL,NULL,'',NULL,NULL,NULL,${T0 + 1000},${T0 + 2592001000},${T0},${T0}),
		 (3,'x',30000,'2026-01-02','Banner','Workshop','approved',1,1,${T0 + 5000},'',  'BNI','9876543210','X Holder',${T0 + 2000},NULL,${T0},${T0}),
		 (4,'x',7000,'2026-01-02','Snacks','','waiting',2,NULL,NULL,'',NULL,NULL,NULL,${T0 + 3000},NULL,${T0},${T0}),
		 (5,'x',9000,'2026-01-01','Stickers','','approved',2,2,${T0 + 6000},'Thanks','BNI','9876543210','X Holder',${T0 + 4000},NULL,${T0},${T0}),
		 (6,'u',4000,'2025-12-30','Parking','','approved',2,5,${T0 + 7000},'OK','BCA','1234567890','User Holder',${T0 + 5000},NULL,${T0},${T0})`,
		`INSERT INTO claim_files(id,claim_id,kind,r2_key,sha256,filename,content_type,size_bytes,uploaded_by_user_id,created_at) VALUES
		 (1,1,'receipt','claims/1/k1','${'1'.repeat(64)}','paper.jpg','image/jpeg',64,'x',${T0}),(2,2,'receipt','claims/2/k2','${'2'.repeat(64)}','taxi.pdf','application/pdf',64,'u',${T0}),
		 (3,3,'receipt','claims/3/k3','${'3'.repeat(64)}','banner.png','image/png',64,'x',${T0}),(4,5,'receipt','claims/5/k5','${'5'.repeat(64)}','stickers.jpg','image/jpeg',64,'x',${T0}),(5,6,'receipt','claims/6/k6','${'6'.repeat(64)}','parking.jpg','image/jpeg',64,'u',${T0})`,
		`INSERT INTO claim_messages(id,claim_id,author_user_id,author_membership_id,body_md,actor_type,created_at) VALUES(1,3,'x',NULL,'Receipt is the blue one',  'human',${T0 + 1000}),(2,3,'u',1,'Approved, will transfer','human',${T0 + 2000})`,
		`INSERT INTO claim_events(id,claim_id,actor_user_id,org_id,action,previous_status,new_status,details,actor_type,created_at) VALUES
		 (1,3,'x',NULL,'submitted',NULL,'waiting','{}','human',${T0}),(2,3,'u',1,'approved','waiting','approved','{"purposeId":9}','human',${T0 + 5000}),(3,6,'u',NULL,'submitted',NULL,'waiting','{}','human',${T0}),(4,6,'x',2,'approved','waiting','approved','{}','human',${T0 + 7000})`,
		`INSERT INTO mcp_grants(id,user_id,org_id,client_id,scope,scope_json,created_at,all_orgs) VALUES('gAll','u',1,'AI','${SCOPES.join(' ')}','${JSON.stringify(SCOPES)}',${Date.now()},1),('gLegacy','u',2,'AI','${SCOPES.join(' ')}','${JSON.stringify(SCOPES)}',${Date.now()},0),
		 ('gOld','u',1,'AI','${FINANCE_SCOPES.join(' ')}','${JSON.stringify(FINANCE_SCOPES)}',${Date.now()},1),('gRead','u',1,'AI','finance:read claims:read','["finance:read","claims:read"]',${Date.now()},1)`
	];
	for (const statement of sql) await db.prepare(statement).run();
	const tokens = { all: 'a'.repeat(43), legacy: 'l'.repeat(43), old: 'o'.repeat(43), read: 'r'.repeat(43) };
	for (const [which, grant] of [['all', 'gAll'], ['legacy', 'gLegacy'], ['old', 'gOld'], ['read', 'gRead']] as const) {
		await db.prepare('INSERT INTO mcp_tokens(token_hash,grant_id,resource,expires_at) VALUES(?1,?2,?3,?4)').bind(hashToken(tokens[which]), grant, url.href, Date.now() + 600000).run();
	}
	const post = (token: string, body: unknown, headers: Record<string, string> = {}) =>
		POST({ url, platform: { env }, request: new Request(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(body) }) } as any);
	async function client(which: keyof typeof tokens) {
		const token = tokens[which];
		const init = await post(token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'AI', version: '1' } } });
		const headers = { 'mcp-session-id': init.headers.get('mcp-session-id')!, 'mcp-protocol-version': '2025-11-25' };
		await post(token, { jsonrpc: '2.0', method: 'notifications/initialized' }, headers);
		let id = 2;
		const rpc = async (method: string, params?: unknown) => (await (await post(token, { jsonrpc: '2.0', id: id++, method, params }, headers)).json()).result;
		const call = async (name: string, args: unknown = {}) => rpc('tools/call', { name, arguments: args });
		return { rpc, call, tools: async () => (await rpc('tools/list')).tools as any[] };
	}
	return { db, client, objects, post, tokens };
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
		expect(names.sort()).toEqual(['allocate_transaction', 'approve_expense', 'claim_details', 'comment_on_claim', 'create_project', 'create_purpose', 'finance_summary', 'list_claims', 'list_organizations', 'list_projects', 'list_purposes', 'list_transactions', 'project_details', 'purpose_details', 'request_expense_changes', 'set_income_notes', 'set_purpose_project', 'set_transaction_tag', 'submit_claim', 'sync_project_ticketing', 'transaction_details', 'update_project']);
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
			"INSERT INTO claims(id,claimant_user_id,amount_minor,purchase_date,description,status,org_id,decided_by_membership_id,submitted_at,created_at,updated_at) VALUES(9,'x',7000,'2026-01-04','Snacks','paid',1,1,0,0,0)",
			"INSERT INTO purposes(id,org_id,name,kind,notes,created_by_membership_id,created_at,updated_at,claim_id) VALUES(5,1,'Reimburse: Snacks','expense','Snacks',1,0,0,9)",
			"UPDATE claims SET purpose_id=5 WHERE id=9",
			"INSERT INTO purpose_responsibles(purpose_id,membership_id,since) VALUES(5,1,0)",
			"INSERT INTO transactions(id,org_id,pocket_id,txn_date,counterparty,amount_minor,responsible_membership_id,status,created_at,updated_at) VALUES(6,1,1,'2026-01-06','x payout',-9500,1,'approved',0,0),(7,1,1,'2026-01-07','x payout 2',-100,1,'pending',0,0)",
			"INSERT INTO allocations(id,org_id,purpose_id,transaction_id,amount_minor,created_at) VALUES(3,1,5,6,7000,0),(4,1,5,7,100,0)",
			"INSERT INTO expense_review_requests(id,org_id,transaction_id,revision,requested_at,requested_by_membership_id,outcome,decided_at,basis,transfer_fee_minor) VALUES('rq6',1,6,0,1000,1,'approved',2000,'claims',2500),('rq7',1,7,0,1000,1,NULL,NULL,'reviewer',0)",
			"INSERT INTO expense_review_claims(request_id,claim_id) VALUES('rq6',9)"
		]) await db.prepare(statement).run();
		const approved = await callValid(c, 'transaction_details', { id: 6 });
		expect(approved.data.review).toMatchObject({ state: 'approved', decision: { outcome: 'approved', decidedBy: null, basis: 'claims', claimIds: [9], transferFeeMinor: 2500, decidedAt: new Date(2000).toISOString() } });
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

describe('project tools (multi-organization connection)', () => {
	const failed = async (c: Client, name: string, args: unknown) => { const result = await c.call(name, args); expect(result.isError, name).toBe(true); expect(result.structuredContent).toBeUndefined(); return result.content[0].text as string; };

	it('list_projects and project_details satisfy the contract and report totals, breakdown and ticketing', async () => {
		const { client } = await setup(), c = await client('all');
		const listed = await callValid(c, 'list_projects');
		expect(listed.data.entries).toEqual([
			{ org: { id: 1, slug: 'alpha', name: 'Alpha' }, id: 1, name: 'Retreat', startDate: '2026-02-01', endDate: '2026-02-03', moneyInMinor: 20000, moneyOutMinor: 10000, netMinor: 10000, purposeCount: 2, pretixEventSlug: null, pretixCheckinListId: null, syncedAt: null, ticketsSold: 10, expectedCollectedMinor: null, expectedRefundMinor: null },
			{ org: { id: 2, slug: 'beta', name: 'Beta' }, id: 2, name: 'Beta project', startDate: null, endDate: null, moneyInMinor: 0, moneyOutMinor: 0, netMinor: 0, purposeCount: 0, pretixEventSlug: null, pretixCheckinListId: null, syncedAt: null, ticketsSold: null, expectedCollectedMinor: null, expectedRefundMinor: null }
		]);
		expect(listed.data.organizations.map((o: any) => [o.org.slug, o.total, o.canManage])).toEqual([['alpha', 1, true], ['beta', 1, false]]);
		const narrowed = await callValid(c, 'list_projects', { org: 'beta' });
		expect(narrowed.data.entries.map((e: any) => e.id)).toEqual([2]);
		const detail = await callValid(c, 'project_details', { id: 1 });
		expect(detail.data).toMatchObject({ org: { slug: 'alpha' }, name: 'Retreat', notes: 'Notes', moneyInMinor: 20000, moneyOutMinor: 10000, netMinor: 10000, can: { manage: true }, ticketing: { source: 'manual', pretixEventSlug: null, pretixCheckinListId: null, feePerTicketMinor: 5000000, ticketsSold: 10, checkOuts: 4, syncedAt: null } });
		expect(detail.data.purposes.map((l: any) => [l.purposeId, l.kind, l.recordedMinor, l.expectedMinor, l.differenceMinor])).toEqual([[4, 'income', 20000, null, null], [1, 'expense', 10000, null, null]]);
		expect(JSON.stringify(detail)).not.toMatch(/token/i);
		expectNamingRules(listed.data); expectNamingRules(narrowed.data); expectNamingRules(detail.data);
		expect(await failed(c, 'project_details', { id: 999 })).toBe('Project not found.');
		// A project in another organization the user cannot reach is indistinguishable from a missing one.
		expect(await failed(c, 'project_details', { id: 1, org: 'beta' })).toBe('Project not found.');
	});

	it('create_project, update_project, set_purpose_project, create_purpose and sync_project_ticketing satisfy their output schemas', async () => {
		const { db, client } = await setup(), c = await client('all');
		const created = await callValid(c, 'create_project', { org: 'alpha', name: 'Camp', start_date: '2026-03-01', fee_per_ticket_minor: 2500000, tickets_sold: 3, check_outs: 1 });
		expect(created).toMatchObject({ actorType: 'AI', onBehalfOf: 'User', org: { slug: 'alpha' }, projectId: expect.any(Number) });
		const updated = await callValid(c, 'update_project', { id: created.projectId, end_date: '2026-03-04', notes: 'Updated', start_date: null });
		expect(updated.projectId).toBe(created.projectId);
		const after = (await callValid(c, 'project_details', { id: created.projectId })).data;
		expect(after).toMatchObject({ name: 'Camp', startDate: null, endDate: '2026-03-04', notes: 'Updated', ticketing: { source: 'manual', feePerTicketMinor: 2500000, ticketsSold: 3, checkOuts: 1 } });

		const purpose = await callValid(c, 'create_purpose', { org: 'alpha', name: 'Camp food', kind: 'expense', project_id: created.projectId });
		expect(purpose).toMatchObject({ actorType: 'AI', org: { slug: 'alpha' }, projectId: created.projectId });
		const plain = await callValid(c, 'create_purpose', { org: 'alpha', name: 'Loose income', kind: 'income' });
		expect(plain.projectId).toBeNull();
		const moved = await callValid(c, 'set_purpose_project', { purpose_id: plain.purposeId, project_id: created.projectId });
		expect(moved).toMatchObject({ purposeId: plain.purposeId, projectId: created.projectId });
		const removed = await callValid(c, 'set_purpose_project', { purpose_id: plain.purposeId, project_id: null });
		expect(removed.projectId).toBeNull();

		const synced = await callValid(c, 'sync_project_ticketing', { id: created.projectId });
		expect(synced).toMatchObject({ projectId: created.projectId, source: 'manual', collectedMinor: 7500000, refundOwedMinor: 2500000, paidTicketCount: null, checkOutCount: null, syncedAt: null });
		const synced2 = (await callValid(c, 'project_details', { id: created.projectId })).data;
		expect(synced2.purposes.filter((l: any) => l.expectedMinor !== null).map((l: any) => [l.kind, l.expectedMinor, l.expectedSource, l.ticketRole]).sort()).toEqual([['expense', 2500000, 'manual', 'refund'], ['income', 7500000, 'manual', 'collected']]);
		for (const payload of [created, updated, purpose, plain, moved, removed, synced]) expectNamingRules(payload);
		// Every write is attributed to AI on the client's behalf.
		expect((await db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action LIKE 'ai.mcp.project_%' OR action LIKE 'ai.mcp.purpose_%'").first<{ n: number }>())!.n).toBe(0);
		const rows = (await db.prepare("SELECT action,actor_type,delegated_user_id,client_id,actor_id FROM audit_events WHERE action LIKE 'project.%' OR action LIKE 'purpose.%'").all<any>()).results;
		expect(rows.map((r) => r.action).sort()).toEqual(['project.created', 'project.purpose_moved', 'project.purpose_moved', 'project.purpose_moved', 'project.ticket_figures_set', 'project.updated', 'purpose.created', 'purpose.created']);
		for (const r of rows) expect(r).toMatchObject({ actor_type: 'AI', delegated_user_id: 'u', client_id: 'AI', actor_id: null });
	});

	it('syncs from Pretix when the project has an event and check-in list; the token never reaches any output', async () => {
		const { db, client } = await setup(), c = await client('all');
		const { encryptToken } = await import('../src/lib/server/projects/crypto');
		const secret = 'pretix-secret-token-1234567890';
		await db.prepare('INSERT INTO org_ticketing_connections(org_id,base_url,organizer_slug,token_encrypted,updated_at) VALUES(1,?1,?2,?3,0)').bind('https://tickets.example.test', 'org', await encryptToken('test-session-key-with-at-least-32-characters', secret)).run();
		const page = (results: unknown[]) => new Response(JSON.stringify({ count: results.length, next: null, results }), { headers: { 'content-type': 'application/json' } });
		const seen: string[] = [];
		const original = globalThis.fetch;
		globalThis.fetch = (async (input: any, init?: any) => {
			const url = String(input?.url ?? input);
			seen.push(`${url}|${new Headers(init?.headers).get('authorization')}`);
			if (/\/events\/retreat-2026\/$/.test(url)) return new Response(JSON.stringify({ currency: 'IDR' }));
			if (url.includes('orderpositions')) return page([{ id: 11, price: '50000.00', order: 'A' }, { id: 12, price: '50000.00', order: 'B' }]);
			if (url.includes('checkins')) return page([{ position: 11, type: 'exit', successful: true, auto_checked_in: false }]);
			return new Response('{}', { status: 404 });
		}) as typeof fetch;
		try {
			await callValid(c, 'update_project', { id: 1, pretix_event_slug: 'retreat-2026', pretix_checkin_list_id: 7 });
			const synced = await callValid(c, 'sync_project_ticketing', { id: 1 });
			expect(synced).toMatchObject({ source: 'pretix', collectedMinor: 10000000, refundOwedMinor: 5000000, paidTicketCount: 2, checkOutCount: 1, syncedAt: expect.stringMatching(ISO) });
			expect(seen.length).toBeGreaterThan(0);
			expect(seen.every((entry) => entry.endsWith(`|Token ${secret}`))).toBe(true);
			const detail = await callValid(c, 'project_details', { id: 1 });
			expect(detail.data.ticketing).toMatchObject({ source: 'pretix', pretixEventSlug: 'retreat-2026', pretixCheckinListId: 7, syncedAt: expect.stringMatching(ISO) });
			expect(await db.prepare("SELECT actor_type,actor_id,delegated_user_id FROM audit_events WHERE action='project.ticket_synced'").first()).toEqual({ actor_type: 'AI', actor_id: null, delegated_user_id: 'u' });
			expectNamingRules(synced); expectNamingRules(detail.data);
			// The token is in no tool result and no audit row.
			for (const text of [JSON.stringify(synced), JSON.stringify(detail), JSON.stringify(await callValid(c, 'list_projects'))]) expect(text).not.toContain(secret);
			expect(JSON.stringify(await db.prepare('SELECT * FROM audit_events').all())).not.toContain(secret);
		} finally { globalThis.fetch = original; }
		// A failed Pretix call is a plain tool error without the token.
		await db.prepare('DELETE FROM org_ticketing_connections').run();
		expect(await failed(c, 'sync_project_ticketing', { id: 1 })).toMatch(/Connect Pretix/);
	});

	it('list_transactions and list_purposes filter by project and report each purpose\'s project', async () => {
		const { client } = await setup(), c = await client('all');
		const unfiltered = await callValid(c, 'list_purposes', { org: 'alpha' });
		expect(unfiltered.data.entries.map((e: any) => [e.id, e.project])).toEqual([[1, { id: 1, name: 'Retreat' }], [4, { id: 1, name: 'Retreat' }]]);
		const none = await callValid(c, 'list_purposes');
		expect(none.data.entries.find((e: any) => e.id === 2).project).toBeNull();
		const filtered = await callValid(c, 'list_purposes', { org: 'alpha', filters: 'project=1' });
		expect(filtered.data.selection.project).toEqual([1]);
		expect(filtered.data.entries.map((e: any) => e.id)).toEqual([1, 4]);
		const empty = await callValid(c, 'list_purposes', { org: 'beta', filters: 'project=1' });
		expect(empty.data.entries).toEqual([]);
		const txns = await callValid(c, 'list_transactions', { org: 'alpha', filters: 'project=1' });
		expect(txns.data.selection.project).toEqual([1]);
		expect(txns.data.entries.map((e: any) => e.id).sort()).toEqual([1, 2]);
		const detail = await callValid(c, 'purpose_details', { id: 1 });
		expect(detail.data.project).toEqual({ id: 1, name: 'Retreat' });
		expect((await callValid(c, 'purpose_details', { id: 2 })).data.project).toBeNull();
		// ID filters need org when several organizations are accessible.
		expect(await failed(c, 'list_transactions', { filters: 'project=1' })).toMatch(/pass org/);
	});

	it('denies writes without ManageProjects / ManagePurposes in the record\'s organization', async () => {
		const { db, client } = await setup(), c = await client('all');
		// u is a plain Member in beta: sees projects, cannot change anything there.
		expect((await callValid(c, 'project_details', { id: 2 })).data.can.manage).toBe(false);
		expect(await failed(c, 'update_project', { id: 2, name: 'Renamed' })).toMatch(/denied/);
		expect(await failed(c, 'sync_project_ticketing', { id: 2 })).toMatch(/denied/);
		expect(await failed(c, 'set_purpose_project', { purpose_id: 2, project_id: 2 })).toMatch(/Access denied/);
		expect(await failed(c, 'create_project', { org: 'beta', name: 'Nope' })).toMatch(/denied/);
		expect(await failed(c, 'create_purpose', { org: 'beta', name: 'Nope', kind: 'income' })).toMatch(/denied/);
		expect(await db.prepare("SELECT name FROM projects WHERE id=2").first()).toEqual({ name: 'Beta project' });
		// Without an org argument the only organization that allows it is used; ManagePurposes alone cannot assign a project.
		const roles = JSON.stringify(['ViewTransactions', 'DocumentTransactions', 'ApproveTransactions', 'ManagePurposes']);
		await db.prepare('UPDATE roles SET permissions=?1 WHERE id=1').bind(roles).run();
		expect(await failed(c, 'create_project', { name: 'No permission' })).toMatch(/denied/);
		expect(await failed(c, 'create_purpose', { org: 'alpha', name: 'Tied', kind: 'income', project_id: 1 })).toMatch(/denied/);
		expect((await callValid(c, 'create_purpose', { name: 'Free', kind: 'income' })).projectId).toBeNull();
		expect(await failed(c, 'set_purpose_project', { purpose_id: 1, project_id: null })).toMatch(/Access denied/);
		expect(await db.prepare("SELECT project_id FROM purposes WHERE id=1").first()).toEqual({ project_id: 1 });
		// Tools are offered only where the member can use them: alpha now has no ManageProjects, so the project writes disappear; create_purpose stays.
		const names = (await c.tools()).map((tool) => tool.name);
		expect(names).not.toContain('create_project');
		expect(names).toContain('create_purpose');
		expect(names).toContain('list_projects');
	});

	it('requires the projects scopes: a grant without them neither sees nor runs the tools', async () => {
		const { client } = await setup(), old = await client('old'), reader = await client('read');
		const names = (await old.tools()).map((tool) => tool.name);
		for (const name of ['list_projects', 'project_details', 'create_project', 'update_project', 'set_purpose_project', 'sync_project_ticketing']) {
			expect(names, name).not.toContain(name);
			expect(await old.call(name, { id: 1, purpose_id: 1, project_id: null, name: 'x' }), name).toMatchObject({ isError: true, content: [{ type: 'text', text: 'Delegated scope denied.' }] });
		}
		// purposes:write (old grant) covers create_purpose, but without the organization permission... alpha's role holds ManagePurposes.
		expect(names).toContain('create_purpose');
		expect(await reader.call('create_purpose', { name: 'x', kind: 'income' })).toMatchObject({ isError: true, content: [{ type: 'text', text: 'Delegated scope denied.' }] });
		expect(await reader.call('list_projects', {})).toMatchObject({ isError: true, content: [{ type: 'text', text: 'Delegated scope denied.' }] });
	});

	it('rejects malformed input as plain tool errors', async () => {
		const { client } = await setup(), c = await client('all');
		expect(await failed(c, 'create_project', { org: 'alpha', name: '   ' })).toMatch(/project name/);
		expect(await failed(c, 'create_project', { org: 'alpha', name: 'X', pretix_token: 'abc' })).toMatch(/Unknown argument pretix_token/);
		expect(await failed(c, 'create_project', { org: 'alpha', name: 'X', start_date: '2026-05-01', end_date: '2026-04-01' })).toMatch(/end date/);
		expect(await failed(c, 'create_project', { org: 'alpha', name: 'Retreat' })).toMatch(/already exists/);
		expect(await failed(c, 'set_purpose_project', { purpose_id: 1 })).toMatch(/project_id is required/);
		expect(await failed(c, 'set_purpose_project', { purpose_id: 1, project_id: 2 })).toMatch(/Choose a project/);
		expect(await failed(c, 'create_purpose', { org: 'alpha', name: 'Grant', kind: 'income' })).toMatch(/already exists/);
		expect(await failed(c, 'sync_project_ticketing', { id: 1, extra: 1 })).toMatch(/Unknown argument extra/);
	});
});

describe('reimbursement claim tools (multi-organization connection)', () => {
	const jpeg = (salt: number) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Array(60).fill(salt)]).toString('base64');

	it('list_claims returns own, pool (redacted like the web pool) and owning-organization claims', async () => {
		const { db, client } = await setup(), c = await client('all');
		const listed = await callValid(c, 'list_claims');
		const { mine, pool, organizations } = listed.data;
		expect(mine.map((claim: any) => [claim.id, claim.status, claim.orgName])).toEqual([[6, 'approved', 'Beta'], [2, 'waiting', null]]);
		// Pooled claims: the exact key set of the web pool projection, and nothing identifying beyond it.
		const web = await listPoolClaims(db, 'u');
		expect(pool.map((claim: any) => claim.id)).toEqual(web.map((claim) => claim.id));
		for (const [index, claim] of pool.entries()) {
			expect(Object.keys(claim).sort()).toEqual(Object.keys(web[index]!).sort());
			expect(Object.keys(claim.claimant).sort()).toEqual(['approvedClaimCount', 'avatarUrl', 'emailDomain', 'name']);
		}
		expect(pool[0]).toMatchObject({ id: 1, amountMinor: 12500, claimant: { name: 'Other', emailDomain: '@example.test', approvedClaimCount: 2 }, isOwn: false, receipt: { contentType: 'image/jpeg' } });
		expect(pool[1]).toMatchObject({ id: 2, isOwn: true });
		const poolJson = JSON.stringify(pool);
		for (const secret of ['x@example.test', 'X Holder', '9876543210', 'Alpha', 'Beta', 'paper.jpg']) expect(poolJson).not.toContain(secret);
		// Organizations u may view; the owning organization sees the claimant's email.
		expect(organizations.map((entry: any) => [entry.org.slug, entry.claims.map((claim: any) => claim.id)])).toEqual([['alpha', [3]], ['beta', [6, 5, 4]]]);
		expect(organizations[0].claims[0]).toMatchObject({ status: 'approved', amountMinor: 30000, claimant: { email: 'x@example.test', name: 'Other' } });
		// Pool and filters.
		const waiting = await callValid(c, 'list_claims', { status: 'waiting', limit: 1 });
		expect(waiting.data.mine.map((claim: any) => claim.id)).toEqual([2]);
		expect(waiting.data.pool).toHaveLength(1);
		const approved = await callValid(c, 'list_claims', { status: 'approved' });
		expect(approved.data.pool).toEqual([]);
		expect(approved.data.mine.map((claim: any) => claim.id)).toEqual([6]);
		for (const payload of [listed, waiting, approved]) expectNamingRules(payload.data);
		expect((await db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action='ai.mcp.read' AND target='list_claims' AND actor_type='AI'").first<{ n: number }>())!.n).toBe(9);
	});

	it('claim_details is shaped by the viewer: pool reviewer, claimant, owning member (payout only for approvers)', async () => {
		const { client } = await setup(), c = await client('all');
		const pooled = (await callValid(c, 'claim_details', { id: 1 })).data;
		expect(pooled).toMatchObject({ role: 'pool_reviewer', claim: null, claimant: null, org: null, files: [], messages: [], payout: null, purpose: null, canComment: false, pool: { id: 1, claimant: { emailDomain: '@example.test' } } });
		const own = (await callValid(c, 'claim_details', { id: 6 })).data;
		expect(own).toMatchObject({ role: 'claimant', pool: null, claimant: null, org: { id: 2, name: 'Beta', slug: null }, claim: { id: 6, status: 'approved', decisionNote: 'OK' }, payout: { bankName: 'BCA', accountHolder: 'User Holder', accountNumberMasked: '•••• 7890' }, canComment: true });
		// A claimant never learns who reviewed: other actors' names are hidden.
		expect(own.events.map((event: any) => [event.action, event.actorName])).toEqual([['submitted', 'User'], ['approved', null]]);
		const owned = (await callValid(c, 'claim_details', { id: 3 })).data;
		expect(owned).toMatchObject({ role: 'owner', org: { id: 1, name: 'Alpha', slug: 'alpha' }, claimant: { name: 'Other', email: 'x@example.test' }, payout: { bankName: 'BNI', accountNumberMasked: '•••• 3210' }, changedPayout: null, canComment: true });
		expect(owned.messages.map((m: any) => [m.authorRole, m.bodyMd])).toEqual([['claimant', 'Receipt is the blue one'], ['member', 'Approved, will transfer']]);
		expect(owned.files).toMatchObject([{ kind: 'receipt', filename: 'banner.png', superseded: false }]);
		expect(JSON.stringify(owned)).not.toContain('9876543210');
		// u is only a Member (no ApproveTransactions) in beta: sees the claim, not the bank details.
		const member = (await callValid(c, 'claim_details', { id: 5 })).data;
		expect(member).toMatchObject({ role: 'owner', claimant: { email: 'x@example.test' }, payout: null, changedPayout: null });
		for (const payload of [pooled, own, owned, member]) expectNamingRules(payload);
		// A claim u may not see (not pooled, not owned by an organization u views, not own) is "not found".
		for (const id of [999]) expect(await c.call('claim_details', { id })).toMatchObject({ isError: true, content: [{ type: 'text', text: 'Claim not found.' }] });
	});

	it('submit_claim files an AI-attributed claim in the pool; comment_on_claim posts an AI-attributed message', async () => {
		const { db, client, objects } = await setup(), c = await client('all');
		const submitted = await callValid(c, 'submit_claim', { amount_minor: 45000, purchase_date: '2026-01-05', description: '  Lunch for volunteers  ', event_note: 'Workshop', receipt_filename: 'lunch.jpg', receipt_base64: jpeg(7) });
		expect(submitted).toMatchObject({ actorType: 'AI', onBehalfOf: 'User', claimId: 7, status: 'waiting', duplicates: { sameReceipt: false, sameDetails: false, possibleDuplicate: false } });
		expect(await db.prepare('SELECT status,org_id,description,amount_minor,claimant_user_id FROM claims WHERE id=7').first()).toEqual({ status: 'waiting', org_id: null, description: 'Lunch for volunteers', amount_minor: 45000, claimant_user_id: 'u' });
		expect(objects.size).toBe(1);
		expect(await db.prepare("SELECT actor_type,client_id,actor_user_id FROM claim_events WHERE claim_id=7").first()).toEqual({ actor_type: 'AI', client_id: 'AI', actor_user_id: 'u' });
		expect(await db.prepare("SELECT actor_type,delegated_user_id,client_id,actor_id FROM audit_events WHERE target='claim:7' AND action='claim.submit'").first()).toEqual({ actor_type: 'AI', delegated_user_id: 'u', client_id: 'AI', actor_id: null });
		expect((await callValid(c, 'claim_details', { id: 7 })).data).toMatchObject({ role: 'claimant', claim: { id: 7, amountMinor: 45000, eventNote: 'Workshop' } });
		// Same amount and date again: a warning, not a block.
		const again = await callValid(c, 'submit_claim', { amount_minor: 45000, purchase_date: '2026-01-05', description: 'Same', receipt_filename: 'again.jpg', receipt_base64: jpeg(8) });
		expect(again.duplicates).toMatchObject({ sameDetails: true, possibleDuplicate: true });

		const commented = await callValid(c, 'comment_on_claim', { id: 3, body: 'Transfer scheduled for Friday' });
		expect(commented).toMatchObject({ actorType: 'AI', onBehalfOf: 'User', claimId: 3, message: { authorName: 'User', authorRole: 'member', bodyMd: 'Transfer scheduled for Friday', actorType: 'AI' } });
		expect(await db.prepare("SELECT actor_type,author_membership_id FROM claim_messages WHERE id=?1").bind(commented.message.id).first()).toEqual({ actor_type: 'AI', author_membership_id: 1 });
		expect(await db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action='ai.mcp.claim_comment' AND target='claim:3' AND actor_type='AI'").first()).toEqual({ n: 1 });
		const thread = (await callValid(c, 'claim_details', { id: 3 })).data.messages;
		expect(thread.at(-1)).toMatchObject({ bodyMd: 'Transfer scheduled for Friday', actorType: 'AI' });
		for (const payload of [submitted, again, commented]) expectNamingRules(payload);
	});

	it('domain failures are plain tool errors with the service status text', async () => {
		const { db, client } = await setup(), c = await client('all');
		const failed = async (name: string, args: unknown) => { const result = await c.call(name, args); expect(result.isError, name).toBe(true); expect(result.structuredContent).toBeUndefined(); return result.content[0].text as string; };
		const good = { amount_minor: 1000, purchase_date: '2026-01-05', description: 'x', receipt_filename: 'r.jpg', receipt_base64: jpeg(1) };
		expect(await failed('submit_claim', { ...good, receipt_base64: Buffer.from('plain text, not an image').toString('base64') })).toMatch(/PDF, PNG, JPEG or WEBP/);
		expect(await failed('submit_claim', { ...good, receipt_base64: 'data:image/jpeg;base64,/9j/' })).toMatch(/standard base64/);
		expect(await failed('submit_claim', { ...good, receipt_base64: 'A'.repeat(RECEIPT_BASE64_MAX_LENGTH + 8) })).toMatch(/larger than 5 MB/);
		expect(await failed('submit_claim', { ...good, amount_minor: 0 })).toMatch(/positive whole number/);
		expect(await failed('submit_claim', { ...good, purchase_date: '2999-01-01' })).toMatch(/not in the future/);
		expect(await failed('submit_claim', { ...good, extra: 1 })).toMatch(/Unknown argument extra/);
		expect(await failed('comment_on_claim', { id: 1, body: 'pool claims have no thread' })).toMatch(/thread/);
		expect(await failed('comment_on_claim', { id: 999, body: 'x' })).toBe('Claim not found.');
		expect(await failed('list_claims', { org: 'alpha' })).toMatch(/Unknown argument org/);
		// The 10-open-claims cap protects submit_claim (no Turnstile over MCP).
		for (let salt = 20; salt < 29; salt += 1) await callValid(c, 'submit_claim', { ...good, receipt_base64: jpeg(salt) });
		expect((await db.prepare("SELECT COUNT(*) AS n FROM claims WHERE claimant_user_id='u' AND status IN ('waiting','changes_requested')").first<{ n: number }>())!.n).toBe(10);
		expect(await failed('submit_claim', { ...good, receipt_base64: jpeg(40) })).toMatch(/at most 10 open claims/);
		// A user without saved payout details cannot submit.
		await db.prepare("UPDATE users SET payout_account_number=NULL WHERE id='u'").run();
		await db.prepare("UPDATE claims SET status='withdrawn',closed_at=0,expires_at=NULL WHERE claimant_user_id='u' AND id>6").run();
		expect(await failed('submit_claim', good)).toMatch(/bank name, account number and account holder/);
	});

	it('advertises claim tools without an org argument, with strict schemas', async () => {
		const { client } = await setup(), tools = await (await client('all')).tools();
		for (const name of ['list_claims', 'claim_details', 'submit_claim', 'comment_on_claim']) {
			const tool = tools.find((entry) => entry.name === name);
			expect(tool.inputSchema.properties.org, name).toBeUndefined();
			expect(tool.inputSchema.additionalProperties, name).toBe(false);
			for (const property of Object.values(tool.inputSchema.properties) as any[]) expect(property.description, name).toBeTruthy();
			expect(tool.annotations.readOnlyHint, name).toBe(name === 'list_claims' || name === 'claim_details');
			expect(tool.annotations.destructiveHint, name).toBe(false);
		}
		// Decisions are web-only: no tool approves, declines, requests changes on, pays or links a claim.
		expect(tools.map((tool) => tool.name).filter((name) => /claim/.test(name)).sort()).toEqual(['claim_details', 'comment_on_claim', 'list_claims', 'submit_claim']);
	});

	it('existing grants do not gain claim tools; a read-only claims grant cannot write', async () => {
		const { client } = await setup();
		const old = await client('old');
		expect((await old.tools()).map((tool) => tool.name)).not.toEqual(expect.arrayContaining(['list_claims']));
		expect(await old.call('list_claims', {})).toMatchObject({ isError: true, content: [{ type: 'text', text: 'Delegated scope denied.' }] });
		expect(await old.call('submit_claim', { amount_minor: 1, purchase_date: '2026-01-05', description: 'x', receipt_filename: 'r.jpg', receipt_base64: jpeg(1) })).toMatchObject({ isError: true });
		const reader = await client('read');
		expect((await reader.tools()).map((tool) => tool.name).filter((name) => /claim/.test(name)).sort()).toEqual(['claim_details', 'list_claims']);
		expect(await reader.call('comment_on_claim', { id: 3, body: 'x' })).toMatchObject({ isError: true, content: [{ type: 'text', text: 'Delegated scope denied.' }] });
		await callValid(reader, 'list_claims');
	});

	it('known limitation: a claimant without any membership cannot connect an MCP client', async () => {
		const { db, post } = await setup();
		await db.prepare("INSERT INTO users(id,email,name,created_at) VALUES('z','z@example.test','Claimant only',0)").run();
		await db.prepare("INSERT INTO mcp_grants(id,user_id,org_id,client_id,scope,scope_json,created_at,all_orgs) VALUES('gZ','z',1,'AI','claims:read claims:write','[\"claims:read\",\"claims:write\"]',?1,1)").bind(Date.now()).run();
		await db.prepare('INSERT INTO mcp_tokens(token_hash,grant_id,resource,expires_at) VALUES(?1,?2,?3,?4)').bind(hashToken('z'.repeat(43)), 'gZ', 'https://finance.example.test/mcp', Date.now() + 600000).run();
		expect((await post('z'.repeat(43), { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(401);
	});

	it('only a connection with claims:write may exceed the 16 KB message limit', async () => {
		const { post, tokens } = await setup();
		const big = (name: string, token: string) => post(token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { padding: 'x'.repeat(20000) } } });
		await expect(big('list_claims', tokens.old)).rejects.toMatchObject({ status: 413 });
		await expect(big('list_claims', tokens.read)).rejects.toMatchObject({ status: 413 });
		// Past the size check; no session yet, so the transport answers 400 (not 413).
		expect((await big('list_claims', tokens.all)).status).toBe(400);
		await expect(post(tokens.all, { jsonrpc: '2.0', id: 1, method: 'ping', params: { padding: 'x'.repeat(RECEIPT_BASE64_MAX_LENGTH + 5000) } })).rejects.toMatchObject({ status: 413 });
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
		const projects = await callValid(c, 'list_projects');
		expect(projects.data.entries.map((e: any) => [e.org.slug, e.id])).toEqual([['beta', 2]]);
		await callValid(c, 'project_details', { id: 2 });
		expect(await c.call('project_details', { id: 1 })).toMatchObject({ isError: true, content: [{ type: 'text', text: 'Project not found.' }] });
		expect(await c.call('update_project', { id: 2, name: 'Renamed' })).toMatchObject({ isError: true });
		for (const payload of [organizations, summary, transactions, detail, projects]) expectNamingRules(payload.data);
	});
	it('offers only the tools its organization role allows (member: no writes)', async () => {
		const { client } = await setup(), c = await client('legacy');
		const names = (await c.tools()).map((tool) => tool.name);
		expect(names).toEqual(['finance_summary', 'transaction_details', 'list_transactions', 'list_purposes', 'purpose_details', 'list_organizations', 'list_projects', 'project_details']);
	});
	it('never gets claim tools, even when the grant carries claim scopes (ADR 0005: legacy grants stay org-bound)', async () => {
		const { client } = await setup(), c = await client('legacy');
		expect((await c.tools()).map((tool) => tool.name)).not.toEqual(expect.arrayContaining(['list_claims']));
		for (const name of ['list_claims', 'claim_details', 'submit_claim', 'comment_on_claim']) {
			expect(await c.call(name, { id: 1 }), name).toMatchObject({ isError: true, content: [{ type: 'text', text: expect.stringContaining('user-wide connection') }] });
		}
	});
});

describe('legacy static credential (no user, one organization)', () => {
	const credential: Credential = { orgSlug: 'alpha', clientId: 'legacy', tokenHash: '', expiresAt: Date.now() + 60000, audience: 'https://finance.example.test/mcp' };
	it('exposes finance_summary and transaction_details with unwrapped shapes that satisfy staticOutput', async () => {
		const { db } = await setup();
		const call = async (name: string, args = {}) => (await mcpMessage(db, credential, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) as any).result;
		const list = (await mcpMessage(db, credential, { jsonrpc: '2.0', id: 1, method: 'tools/list' }) as any).result.tools;
		expect(list.map((tool: any) => tool.name)).toEqual(['finance_summary', 'transaction_details']);
		// Claim tools are for user-wide OAuth connections only.
		const claims = (await mcpMessage(db, credential, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_claims', arguments: {} } }) as any).result;
		expect(claims.isError).toBe(true);
		for (const name of ['list_projects', 'project_details', 'create_project', 'create_purpose', 'sync_project_ticketing']) {
			const reply = await mcpMessage(db, credential, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { id: 1 } } }) as any;
			expect(reply.result?.isError ?? !!reply.error, name).toBe(true);
		}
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
