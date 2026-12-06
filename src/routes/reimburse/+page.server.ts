// "Reimburse kamu": the signed-in user's own claims. Any signed-in user, member
// of an organization or not (ADR 0012 §1); the owning organization is named only
// once it owns the claim (ADR 0012 §6, done by listOwnClaims).

import type { PageServerLoad } from './$types';
import { requireLogin } from '#lib/server/auth.ts';
import { listOwnClaims } from '#lib/server/claims/pool.ts';
import { shellUserOf } from '#lib/server/claims/claimant.ts';

export const load: PageServerLoad = async (event) => {
	const login = await requireLogin(event);
	const claims = await listOwnClaims(login.db, login.user.id);
	return {
		user: shellUserOf(login),
		csrfToken: login.session.csrf,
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
