// Plain-language wording for the AI-client (MCP OAuth) consent page. Scopes
// describe consent, not authority: every call is still checked against the
// member's current role in the organization it touches (ADR 0004).

export type ConsentScope = 'finance:read' | 'purposes:read' | 'income:write' | 'tags:write' | 'purposes:write' | 'claims:read' | 'claims:write' | 'projects:read' | 'projects:write';

const SCOPE_LABELS: Record<ConsentScope, string> = {
	'finance:read': 'Read transactions, receipt status and finance summaries',
	'purposes:read': 'Read purposes and what each expense paid for',
	'income:write': 'Add notes to income',
	'tags:write': 'Tag transactions',
	'purposes:write':
		"Create purposes, allocate expenses to purposes, approve expenses or request changes: only where your role allows, never for expenses you're responsible for",
	'claims:read':
		"Read reimbursement claims: your own, the claim pool without claimants' emails or bank details (only if you may approve expenses), and your organizations' claims",
	'claims:write': 'Submit reimbursement claims for you and post messages on claim threads: it cannot approve, decline or pay any claim',
	'projects:read': 'Read projects: their purposes, recorded and expected amounts, and ticket figures (never the ticketing token)',
	'projects:write': 'Create and edit projects, move purposes into or out of projects, and refresh ticket figures: only where your role allows project management'
};

/** One readable line per requested scope, in a stable reading order. */
export function scopeLabels(scopes: readonly string[]): string[] {
	const order: ConsentScope[] = ['finance:read', 'purposes:read', 'income:write', 'tags:write', 'purposes:write', 'claims:read', 'claims:write', 'projects:read', 'projects:write'];
	return order.filter((scope) => scopes.includes(scope)).map((scope) => SCOPE_LABELS[scope]);
}

/** What no AI-client connection can do, whatever it asks for. */
export const CONSENT_NEVER = ['Manage members, roles or invitations', 'Move money or make payments', 'Approve, decline or pay reimbursement claims'] as const;

export interface Coverage {
	title: string;
	body: string;
}

/**
 * Which organizations a grant reaches. User-wide grants (every grant issued
 * today) follow membership live; legacy grants stay bound to one organization.
 */
export function consentCoverage(clientName: string, grant: { kind: 'user' } | { kind: 'org'; orgName: string }): Coverage {
	if (grant.kind === 'org') {
		return {
			title: `Covers only ${grant.orgName}`,
			body: `This older connection stays limited to ${grant.orgName}. There, ${clientName} can do only what your role allows.`
		};
	}
	return {
		title: 'Covers every organization you belong to, now and in future',
		body: `Organizations you join later are included automatically. Leaving an organization removes access to it immediately. In each one, ${clientName} can do only what your role there allows.`
	};
}

/** Fine print shown after the decision buttons. */
export const CONSENT_FINE_PRINT =
	'Access tokens last 15 minutes; refresh access lasts up to 30 days between uses and at most 90 days in total. Every call is recorded as made by an AI client on your behalf, never as your own action. Disconnect any time in Settings → AI clients.';
