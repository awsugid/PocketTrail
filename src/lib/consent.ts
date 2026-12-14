// Plain-language wording for the AI-client (MCP OAuth) consent page, in the signed-in user's
// language (Paraglide). Scopes describe consent, not authority: every call is still checked
// against the member's current role in the organization it touches (ADR 0004).
import * as m from '#lib/paraglide/messages.js';

export type ConsentScope = 'finance:read' | 'purposes:read' | 'income:write' | 'tags:write' | 'purposes:write' | 'claims:read' | 'claims:write' | 'projects:read' | 'projects:write';

const SCOPE_LABELS: Record<ConsentScope, () => string> = {
	'finance:read': m.consent_scope_finance_read,
	'purposes:read': m.consent_scope_purposes_read,
	'income:write': m.consent_scope_income_write,
	'tags:write': m.consent_scope_tags_write,
	'purposes:write': m.consent_scope_purposes_write,
	'claims:read': m.consent_scope_claims_read,
	'claims:write': m.consent_scope_claims_write,
	'projects:read': m.consent_scope_projects_read,
	'projects:write': m.consent_scope_projects_write
};

/** One readable line per requested scope, in a stable reading order. */
export function scopeLabels(scopes: readonly string[]): string[] {
	const order: ConsentScope[] = ['finance:read', 'purposes:read', 'income:write', 'tags:write', 'purposes:write', 'claims:read', 'claims:write', 'projects:read', 'projects:write'];
	return order.filter((scope) => scopes.includes(scope)).map((scope) => SCOPE_LABELS[scope]());
}

/** What no AI-client connection can do, whatever it asks for. */
export const consentNever = (): string[] => [m.consent_never_members(), m.consent_never_money(), m.consent_never_claims()];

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
			title: m.consent_coverage_org_title({ org: grant.orgName }),
			body: m.consent_coverage_org_body({ org: grant.orgName, client: clientName })
		};
	}
	return {
		title: m.consent_coverage_user_title(),
		body: m.consent_coverage_user_body({ client: clientName })
	};
}

/** Fine print shown after the decision buttons. */
export const consentFinePrint = (): string => m.consent_fine_print();
