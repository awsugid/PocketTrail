// THE MCP CONTRACT: every tool's name, scope, description, input shape and output shape, in one place.
//
// - `tools/list` is generated from `TOOLS` (mcp.ts), including `inputSchema` and `outputSchema`.
// - tests/mcp_contract.test.ts calls every tool against seeded data and validates the real result against
//   its output schema, so renaming or reshaping a field fails a test.
// - Field naming follows AGENTS.md → Conventions: money is integer minor units named `…Minor`; instants are
//   ISO-8601 UTC strings named `…At`; calendar dates are `YYYY-MM-DD` named `date`/`…Date`; durations `…Ms`/`…Days`.
//   Human-formatted display strings never appear here (the `…Label` fields on web pages are stripped).
//
// Output shapes are what a client receives AFTER `mcpOutput()` (account-number masking, positive
// `amountMinor` + `direction`). Reads are wrapped as `{ actorType: 'AI', data }`; writes return their object
// directly. All objects are strict: an undeclared field is a contract violation.

import { s, type Schema } from './mcp_schema';

// --------------------------------------------------------------------------- shared vocabulary

const STATUSES_TEXT = 'Statuses: needs_details = documentation incomplete; pending_review = awaiting approval; complete = income explained (no approval required); approved = expense accepted; changes_requested = revision requested; needs_action = needs the connected member\'s action.';
export const MONEY = 'Money is integer minor units: 100 minor = Rp 1. Filter params min/max are in rupiah.';
export const STATUSES = STATUSES_TEXT;
export const ORG_NOTE = 'Multi-organization: this connection covers every organization you have joined, checked live per call (see list_organizations). Optional org (slug or numeric ID) narrows the call; unknown or inaccessible organizations return "Organization not found". Permissions are checked in each record\'s own organization.';
export const FILTERS = 'URL query string, e.g. status=needs_action&dir=out&from=2026-10-01&to=2026-10-31&tag=60&tag=66. AND across fields; OR within repeated ID fields (tag, responsible, actor, purpose). Dates inclusive; min/max compare absolute rupiah amount. Page size 50; page clamps to available pages.';
export const ORG_PARAM = s.optional(s.string({ maxLength: 100, description: 'Optional organization slug or numeric ID from list_organizations. Omit to use all accessible organizations (records are resolved to their organization by ID).' }));

/** The only decision tools: one eligible reviewer decides the whole expense. */
export const EXPENSE_REVIEW_TOOLS = ['approve_expense', 'request_expense_changes'];

const STATUS_VALUES = ['complete', 'needs_details', 'pending_review', 'approved', 'changes_requested'] as const;
const status = s.enum(STATUS_VALUES);
const tone = s.enum(['action', 'review', 'waiting', 'none']);
const statusTone = s.enum(['needs', 'review', 'approved', 'changes']);
const reviewState = s.enum(['not_required', 'needs_details', 'unknown', 'pending_review', 'no_eligible_reviewer', 'approved', 'changes_requested']);
const exclusionReason = ['responsible_for_purpose', 'formerly_responsible_for_purpose', 'responsible_for_transaction', 'formerly_responsible_for_transaction', 'claimant_of_claim_purpose'] as const;

const minor = () => s.int();
const orgRef = s.object({ id: s.int(), slug: s.string(), name: s.string() });
const member = s.object({ id: s.int(), name: s.string(), picture: s.nullable(s.string()) });
const counterparty = s.object({ name: s.string(), bankAccount: s.nullable(s.string()) });
const direction = s.enum(['in', 'out']);

const identity = { membershipId: s.int(), displayName: s.string() };
/** Whole-expense review (transaction_details, approve_expense, request_expense_changes, purpose_details). */
export const reviewSchema = s.object({
	state: reviewState,
	requestId: s.nullable(s.string()),
	revision: s.nullable(s.int()),
	requestedAt: s.nullable(s.instant()),
	requestedBy: s.nullable(s.object(identity)),
	eligibleReviewers: s.array(s.object({ ...identity, roleName: s.string(), avatarUrl: s.nullable(s.string()) })),
	excludedReviewers: s.array(s.object({ ...identity, excludedReason: s.enum(exclusionReason), purposeIds: s.array(s.int()) })),
	viewerCanDecide: s.boolean(),
	viewerIneligibleReason: s.nullable(s.enum([...exclusionReason, 'approval_permission_required', 'not_pending_review'] as const)),
	// basis 'claims': approved through approved reimbursement claims at submission (no deciding reviewer, decidedBy null).
	decision: s.nullable(s.object({ outcome: s.enum(['approved', 'changes_requested']), decidedAt: s.instant(), decidedBy: s.nullable(s.object(identity)), note: s.string(), basis: s.enum(['reviewer', 'claims']), claimIds: s.array(s.int()), transferFeeMinor: minor() }))
});
/** Compact review on list rows. */
const reviewSummary = s.object({ state: reviewState, requestedAt: s.nullable(s.instant()), firstReviewerName: s.nullable(s.string()), eligibleReviewerCount: s.int(), viewerCanDecide: s.boolean() });

const allocation = s.object({ purposeId: s.int(), purposeName: s.string(), amountMinor: minor(), status, responsibles: s.array(member) });
const transactionRow = {
	id: s.int(),
	date: s.date('Bank statement date (Asia/Jakarta).'),
	time: s.nullable(s.string({ description: 'Bank statement wall-clock time HH:MM:SS (Asia/Jakarta), when the statement has one.' })),
	counterparty,
	bankId: s.nullable(s.string()),
	amountMinor: minor(),
	direction,
	balanceMinor: s.nullable(minor()),
	status,
	statusLabel: s.string(),
	tone,
	responsibles: s.array(member),
	allocations: s.array(allocation),
	unallocatedMinor: minor(),
	suppressed: s.boolean(),
	pocketId: s.int(),
	pocketName: s.string()
};
const transactionEntry = s.object({ ...transactionRow, review: reviewSummary });
const withOrg = <T extends Record<string, Schema<any>>>(shape: T) => ({ org: orgRef, ...shape });

const counts = s.object({ needsMyAction: s.int(), all: s.int(), needsDetails: s.int(), inReview: s.int(), approved: s.int(), changesRequested: s.int(), complete: s.int() });
export const ledgerSummary = s.object({
	pocket: s.nullable(s.object({ id: s.int(), name: s.string(), balanceMinor: s.nullable(minor()), balanceReportedAt: s.nullable(s.instant('Instant of the latest transaction the balance was reported on.')) })),
	counts,
	closingBalanceMinor: s.nullable(minor()),
	incomeMinor: minor(),
	expenseMinor: minor(),
	netMinor: minor(),
	needsActionCount: s.int(),
	needsActionAmountMinor: minor(),
	pendingReviewCount: s.int(),
	changesRequestedCount: s.int()
});

const filterOptions = s.object({
	tags: s.array(s.object({ id: s.int(), name: s.string(), usageCount: s.int() })),
	members: s.array(member),
	actors: s.array(s.object({ id: s.int(), name: s.string(), pattern: s.string(), pocketId: s.int(), membershipId: s.int() })),
	purposes: s.array(s.object({ id: s.int(), name: s.string() }))
});
const pageFields = { total: s.int(), pageCount: s.int(), page: s.int(), hasNext: s.boolean() };
const listOrgBlock = { org: orgRef, total: s.int() };

const ledgerSelection = s.object({
	q: s.string(), status: s.nullable(s.string()), fromDate: s.nullable(s.date()), toDate: s.nullable(s.date()), minMinor: s.nullable(minor()), maxMinor: s.nullable(minor()),
	dir: s.nullable(direction), kind: s.nullable(s.enum(['income', 'expense'])), tag: s.array(s.int()), responsible: s.array(s.int()), actor: s.array(s.int()), purpose: s.array(s.int()), page: s.int()
});
const purposeSelection = s.object({ q: s.string(), kind: s.nullable(s.enum(['income', 'expense'])), status: s.nullable(s.string()), responsible: s.array(s.int()), tag: s.array(s.int()), minMinor: s.nullable(minor()), maxMinor: s.nullable(minor()), page: s.int() });
const purposeSummary = s.object({ totalAllocatedMinor: minor(), byStatus: s.object({ complete: s.int(), needs_details: s.int(), pending_review: s.int(), approved: s.int(), changes_requested: s.int() }), needsActionCount: s.int() });

const purposeKind = s.enum(['income', 'expense']);
const purposeEntry = s.object({
	org: orgRef, id: s.int(), name: s.string(), kind: purposeKind, totalAllocatedMinor: minor(), status, tone, responsibles: s.array(member),
	transactions: s.array(s.object({ id: s.int(), date: s.date(), counterparty: s.string(), bankId: s.nullable(s.string()), allocatedMinor: minor(), status })),
	kindLabel: s.string(), statusLabel: s.string(), statusTone, allocationCount: s.int(), url: s.string()
});

const purposeDetail = s.object({
	org: orgRef,
	expenseReviews: s.array(s.object({ transactionId: s.int(), review: reviewSchema })),
	id: s.int(), revision: s.int(), name: s.string(), kind: purposeKind, kindLabel: s.string(), notes: s.string(),
	status, statusLabel: s.string(), statusTone, tone, ready: s.boolean(), totalMinor: minor(),
	approvalNote: s.string(), approvedByName: s.nullable(s.string()), approvedAt: s.nullable(s.instant()),
	suppressed: s.boolean(), suppressedByName: s.nullable(s.string()), suppressedReason: s.string(), suppressedAt: s.nullable(s.instant()),
	createdAt: s.instant(), updatedAt: s.instant(), creatorName: s.string(),
	sourceSplit: s.nullable(s.object({ id: s.int(), label: s.string(), url: s.string() })),
	responsibles: s.array(s.object({ id: s.int(), name: s.string(), active: s.boolean() })),
	responsibleInactive: s.boolean(),
	allocations: s.array(s.object({
		txnId: s.int(), date: s.date(), time: s.string(), counterparty: s.string(), pocketName: s.string(), bankId: s.string(), isIncome: s.boolean(),
		amountMinor: minor(), direction, overrideName: s.nullable(s.string()), effectiveNames: s.array(s.string()), url: s.string()
	})),
	evidence: s.array(s.object({ id: s.string(), filename: s.string(), contentType: s.string(), sizeBytes: s.int(), note: s.string(), uploadedBy: s.string(), createdAt: s.instant(), url: s.string() })),
	messages: s.array(s.object({ id: s.int(), authorName: s.string(), authorHandle: s.string(), authorPicture: s.nullable(s.string()), bodyMd: s.string(), createdAt: s.instant(), mine: s.boolean() })),
	audit: s.array(s.object({ actionLabel: s.string(), authorName: s.string(), createdAt: s.instant(), detail: s.string() })),
	members: s.array(s.object({ id: s.int(), name: s.string(), handle: s.string() })),
	can: s.object({ editNotes: s.boolean(), upload: s.boolean(), comment: s.boolean(), assign: s.boolean() })
});

const detailFields = { ...transactionRow, review: reviewSchema, explanation: s.string(), revision: s.int(), tags: s.array(s.object({ id: s.int(), name: s.string() })) };

const read = <T>(data: Schema<T>) => s.object({ actorType: s.enum(['AI']), data });
const writeResult = <S extends Record<string, Schema<any>>>(extra: S) => s.object({ actorType: s.enum(['AI']), onBehalfOf: s.string(), org: orgRef, transactionId: s.int(), ...extra });

// ---------------------------------------------------------------------------- input pieces

const id = (what: string) => s.int({ minimum: 1, description: `${what} ID from ${what === 'Transaction' ? 'list_transactions' : 'list_purposes'}.` });
const revision = (text: string) => s.int({ minimum: 0, description: text });

// ------------------------------------------------------------------------------- the tools

export interface ToolContract {
	name: string;
	/** OAuth scope the connection needs; null = any delegated connection. */
	scope: 'finance:read' | 'purposes:read' | 'income:write' | 'tags:write' | 'purposes:write' | null;
	kind: 'read' | 'write';
	description: string;
	/** Input properties WITHOUT the optional `org` (added to every delegated tool by tools/list). */
	input: Record<string, Schema<any>>;
	/** Output of the result a delegated (OAuth) connection receives. */
	output: Schema<any>;
	/** Legacy static credentials (no user, one organization) only have two read tools, with unwrapped shapes. */
	staticOutput?: Schema<any>;
	destructive?: boolean;
	/** Which permission an organization needs for the tool to be offered at all. */
	needs?: 'ApproveTransactions' | 'DocumentTransactions';
}

const reviewNote = s.string({ maxLength: 8000, description: 'Empty allowed for approval; nonempty required to request changes.' });
const decisionDescription = 'Decide the whole expense, including all allocations. One eligible reviewer decides; first committed decision wins. Use transaction_details transaction ID and review.revision (the request revision). Approval permission and current/historical responsibility checks apply. Reload after a conflict. Result: review with ISO-8601 requestedAt / decision.decidedAt.';
const filtersInput = { filters: s.optional(s.string({ maxLength: 4000, description: FILTERS + ' ' + MONEY + ' ' + STATUSES })) };

export const TOOLS: ToolContract[] = [
	{
		name: 'finance_summary', scope: 'finance:read', kind: 'read', input: {},
		description: 'Unfiltered list_transactions summary: incomeMinor/expenseMinor positive, netMinor signed, closingBalanceMinor after latest transaction, plus action/review counts. pocket (single-pocket orgs only, else null): balanceMinor is the current pocket balance in minor units; balanceReportedAt is the ISO-8601 instant of the latest transaction (not a money value). ' + MONEY,
		output: read(s.object({ org: s.optional(orgRef), summary: s.optional(ledgerSummary), organizations: s.array(s.object({ org: orgRef, summary: ledgerSummary })) })),
		staticOutput: read(ledgerSummary)
	},
	{
		name: 'transaction_details', scope: 'finance:read', kind: 'read', input: { id: id('Transaction') },
		description: 'Read transaction ID from list_transactions: positive amountMinor with direction in/out, derived status/statusLabel, tone, responsibles, allocations, unallocatedMinor, explanation, revision, tags and full review (request revision, submitter/time, eligible and excluded reviewers, viewer eligibility and committed decision; instants are ISO-8601). Missing/other-org IDs return tool error. ' + MONEY + ' ' + STATUSES,
		output: read(s.object(withOrg(detailFields))),
		staticOutput: read(s.object(detailFields))
	},
	{
		name: 'list_transactions', scope: 'finance:read', kind: 'read', input: filtersInput,
		description: 'List transactions with compact review (state, requestedAt ISO-8601, firstReviewerName, eligibleReviewerCount, viewerCanDecide), derived status, viewer tone, responsibles, allocations and unallocatedMinor. amountMinor is positive; direction in/out identifies income/expense. Summary incomeMinor/expenseMinor positive, netMinor signed; closingBalanceMinor is balance after latest matching transaction, not current balance when filtered. Filters: q, status, from, to, min, max, dir=in|out, tag, responsible, actor, purpose, page. ' + MONEY + ' ' + STATUSES + ' ' + FILTERS,
		output: read(s.object({
			entries: s.array(s.object({ org: orgRef, ...transactionRow, review: reviewSummary })), ...pageFields, selection: ledgerSelection,
			summary: s.optional(ledgerSummary), filterOptions: s.optional(filterOptions),
			organizations: s.array(s.object({ ...listOrgBlock, summary: ledgerSummary, filterOptions }))
		}))
	},
	{
		name: 'list_purposes', scope: 'purposes:read', kind: 'read', input: filtersInput,
		description: 'List income/expense purposes, allocations and derived statuses. Positive totalAllocatedMinor; kind identifies income/expense. Filters: q, status, kind=income|expense, min, max, tag, responsible, page. ' + MONEY + ' ' + STATUSES + ' ' + FILTERS,
		output: read(s.object({
			entries: s.array(purposeEntry), ...pageFields, selection: purposeSelection,
			summary: s.optional(purposeSummary), filterOptions: s.optional(filterOptions),
			organizations: s.array(s.object({ ...listOrgBlock, summary: purposeSummary, filterOptions, canCreate: s.boolean() }))
		}))
	},
	{
		name: 'purpose_details', scope: 'purposes:read', kind: 'read', input: { id: id('Purpose') },
		description: 'Read purpose ID from list_purposes: revision, notes, allocations, evidence and review state (instants are ISO-8601). Missing/other-org IDs return tool error. Allocated amounts positive; isIncome identifies direction. ' + MONEY + ' ' + STATUSES,
		output: read(purposeDetail)
	},
	{
		name: 'list_organizations', scope: null, kind: 'read', input: {},
		description: 'List the organizations this connection covers (joined, non-removed memberships, evaluated live): id, slug, name, optional logoUrl (absolute, omitted without a logo), your role and permissions summary (permissions list; can.read/document/approve). Writes also need the matching OAuth scope. ' + ORG_NOTE,
		output: read(s.object({ organizations: s.array(s.object({ id: s.int(), slug: s.string(), name: s.string(), logoUrl: s.optional(s.string({ description: 'Absolute public URL of the organization logo (PNG, JPG, WEBP or SVG); omitted when the organization has none.' })), role: s.nullable(s.string()), permissions: s.array(s.string()), can: s.object({ read: s.boolean(), document: s.boolean(), approve: s.boolean() }) })) }))
	},
	...(['approve_expense', 'request_expense_changes'] as const).map((name): ToolContract => ({
		name, scope: 'purposes:write', kind: 'write', needs: 'ApproveTransactions', description: decisionDescription,
		input: { id: id('Transaction'), revision: revision('Current review.revision from transaction_details; reload after a conflict.'), note: reviewNote },
		output: writeResult({ review: reviewSchema })
	})),
	{
		name: 'set_income_notes', scope: 'income:write', kind: 'write', needs: 'DocumentTransactions',
		description: 'Replace income explanation with notes. Use income ID and revision from transaction_details; expenses use purposes. Requires documentation permission. Reload after revision conflict.',
		input: { id: id('Transaction'), revision: revision('Current revision from the corresponding details tool; reload after any write.'), notes: s.string({ minLength: 1, maxLength: 16000, description: 'Replacement income explanation; nonempty text.' }) },
		output: writeResult({ revision: s.int() })
	},
	{
		name: 'allocate_transaction', scope: 'purposes:write', kind: 'write', needs: 'DocumentTransactions', destructive: true,
		description: 'Replace ALL transaction allocations; empty array clears them. Use transaction_details ID/revision and purpose IDs from list_purposes. Positive amount_minor values must fit transaction magnitude. Requires documentation permission; justify responsibility changes. ' + MONEY,
		input: {
			id: id('Transaction'), revision: revision('Current revision from the corresponding details tool; reload after any write.'),
			justification: s.optional(s.string({ maxLength: 4000, description: 'Required when allocation changes responsibility.' })),
			allocations: s.describe(s.array(s.object({
				purpose_id: s.int({ minimum: 1, description: 'Existing purpose ID from list_purposes.' }),
				amount_minor: s.int({ minimum: 1, description: 'Positive integer minor units: 100 minor = Rp 1.' }),
				responsible_membership_id: s.optional(s.int({ minimum: 1, description: 'Optional responsible member ID from filterOptions.members; omit to inherit responsibility.' }))
			}), { maxItems: 100 }), 'Complete replacement allocation set; empty clears all.')
		},
		output: writeResult({ revision: s.int() })
	},
	{
		name: 'set_transaction_tag', scope: 'tags:write', kind: 'write', needs: 'DocumentTransactions',
		description: 'Add tag by name or remove assigned tag by ID; supply exactly one tag or remove_tag. Use transaction_details ID/revision and tag IDs from list_transactions filterOptions. Requires documentation permission. Reload after revision conflict.',
		input: {
			id: id('Transaction'), revision: revision('Current revision from the corresponding details tool; reload after any write.'),
			tag: s.optional(s.string({ minLength: 1, maxLength: 80, description: 'Tag name to add; mutually exclusive with remove_tag.' })),
			remove_tag: s.optional(s.int({ minimum: 1, description: 'Assigned tag ID to remove; mutually exclusive with tag.' }))
		},
		output: writeResult({ revision: s.int() })
	}
];

export const toolByName = (name: string): ToolContract | undefined => TOOLS.find((tool) => tool.name === name);
export const READ_TOOLS = TOOLS.filter((tool) => tool.kind === 'read').map((tool) => tool.name);
export const WRITE_TOOLS = TOOLS.filter((tool) => tool.kind === 'write').map((tool) => tool.name);
