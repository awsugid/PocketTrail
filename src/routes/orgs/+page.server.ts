// Organization selection hub: active memberships, pending invitations for the
// signed-in email, and (platform administrators only) organization creation.
// Ported from list/create in src/web/orgs.rs.

import type { Actions, PageServerLoad } from './$types';
import { requireLogin } from '#lib/server/auth.ts';
import { createOrg, orgsPageData } from '#lib/server/orgs.ts';
import { listOwnClaims } from '#lib/server/claims/pool.ts';
import { shellUserOf } from '#lib/server/claims/claimant.ts';

export const load: PageServerLoad = async (event) => {
	const login = await requireLogin(event);
	const page = await orgsPageData(login, event.url);
	// Someone with no organization lands on their claims instead of a dead end.
	const claims = page.organizations.length === 0 ? await listOwnClaims(login.db, login.user.id) : [];
	return {
		...page,
		user: shellUserOf(login),
		claims: claims.map(({ claim, orgName, receipt, possibleDuplicate }) => ({
			id: claim.id,
			status: claim.status,
			amountMinor: claim.amountMinor,
			purchaseDate: claim.purchaseDate,
			description: claim.description,
			orgName,
			possibleDuplicate,
			receipt
		}))
	};
};

export const actions: Actions = {
	create: async (event) => {
		const login = await requireLogin(event);
		const form = await event.request.formData();
		return createOrg(event, login, form);
	}
};
