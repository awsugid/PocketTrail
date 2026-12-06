import { appConfig, bindings, sessionOf } from '#lib/server/auth.ts';
import { claimNav } from '#lib/server/claims/nav.ts';
import type { LayoutServerLoad } from './$types';

// Shell data for the reimbursement entries (nav links, pool badge). Chrome only:
// reads the signed session cookie without redirecting, so signed-out pages get
// `null` and every claim page still authorizes itself. Reading the pathname
// re-runs this on each navigation, so the badge follows what the viewer just did.
export const load: LayoutServerLoad = async (event) => {
	void event.url.pathname;
	const session = await sessionOf(event, appConfig(event.platform));
	if (!session || session.uid.startsWith('preauth:')) return { claimNav: null };
	return { claimNav: await claimNav(bindings(event.platform).DB, session.uid) };
};
