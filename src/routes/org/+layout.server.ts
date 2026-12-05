import { requireLogin } from '#lib/server/auth.ts';
import { crossOrgWorkOnce } from '#lib/server/cross_org_work.ts';
import type { LayoutServerLoad } from './$types';

// Org switcher data for every /org/<slug> screen: each joined organization with
// its own My work count. Chrome only: every child route still authorizes itself.
export const load: LayoutServerLoad = async (event) => {
	const login = await requireLogin(event);
	return { orgSwitcher: (await crossOrgWorkOnce(event, login)).orgs };
};
