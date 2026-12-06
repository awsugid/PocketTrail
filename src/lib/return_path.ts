// Where to send someone after they sign in. A return path is a same-origin,
// root-relative URL path (with optional query) that PocketTrail itself issued:
// a deep link a signed-out visitor opened, an invitation link, or an MCP
// consent request. Anything else (absolute or protocol-relative URLs,
// backslash tricks, control characters, sign-in/out pages) is rejected, so a
// crafted link can never bounce a fresh session to another site.

/** Longest accepted return path; OAuth consent URLs carry a long `state`. */
export const RETURN_PATH_MAX = 3500;

/** Paths that must never be resumed (would loop or sign the user out). */
const NEVER_RESUME = ['/login', '/logout'];

const PROBE_ORIGIN = 'http://return.invalid';

/** A validated same-origin relative path, or `null`. */
export function safeReturnPath(raw: unknown): string | null {
	if (typeof raw !== 'string') return null;
	if (raw.length === 0 || raw.length > RETURN_PATH_MAX) return null;
	if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return null;
	// Control characters, whitespace and backslashes have no place in a path we issue.
	if (/[\u0000- \u007f\\]/.test(raw)) return null;
	let url: URL;
	try {
		url = new URL(raw, PROBE_ORIGIN);
	} catch {
		return null;
	}
	if (url.origin !== PROBE_ORIGIN) return null;
	if (NEVER_RESUME.some((path) => url.pathname === path || url.pathname.startsWith(`${path}/`))) return null;
	if (url.pathname.includes('__data.json')) return null;
	const path = `${url.pathname}${url.search}`;
	return path === '/' ? null : path;
}

const ORG_SECTIONS: Record<string, string> = {
	actions: 'My work',
	approval: 'My work',
	transactions: 'Ledger',
	purposes: 'Purposes',
	imports: 'Imports',
	inventory: 'Inventory',
	settings: 'Settings',
	notifications: 'Notifications',
	documents: 'Ledger'
};

/**
 * The page's name for "Sign in again to return to …". Only fixed labels: never
 * an organization name, a record title or an amount, because the login page is
 * public and the path may belong to someone else's link.
 */
export function returnPageName(path: string | null): string | null {
	if (!path) return null;
	const { pathname } = new URL(path, PROBE_ORIGIN);
	const parts = pathname.split('/').filter(Boolean);
	if (parts[0] === 'org' && parts.length >= 2) {
		if (parts.length === 2) return 'your organization';
		const section = ORG_SECTIONS[parts[2]!];
		if (!section) return 'your organization';
		if (parts[2] === 'transactions' && parts.length >= 4 && /^\d+$/.test(parts[3]!)) return 'the transaction';
		if (parts[2] === 'purposes' && parts.length >= 4 && /^\d+$/.test(parts[3]!)) return 'the purpose';
		return `the ${section} page`;
	}
	switch (parts[0]) {
		case 'orgs':
			return 'the Organizations page';
		case 'work':
			return 'the My work page';
		case 'platform':
			return 'the Platform page';
		case 'invitations':
			return 'your invitation';
		case 'reimburse':
			return 'your reimbursement claims';
		case 'oauth':
			return 'the AI client connection';
		default:
			return null;
	}
}
