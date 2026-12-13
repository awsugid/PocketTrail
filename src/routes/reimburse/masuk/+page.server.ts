// "Reimburse masuk": the cross-organization claim pool (ADR 0012 §2–4) for anyone who
// can approve transactions in at least one organization. Every claim here comes through
// the single pool projection (`poolClaim`): name, avatar, email domain and approved-claim
// count, never the full email or payout details. Decisions post to /reimburse/[id].
// `?dilewati=1` lists the claims this reviewer skipped ("Lewati").

import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import * as m from '#lib/paraglide/messages.js';
import { requireLogin } from '#lib/server/auth.ts';
import { isPoolReviewer } from '#lib/server/claims/access.ts';
import { listPoolClaims, reviewerOrgChoices } from '#lib/server/claims/pool.ts';
import { shellUserOf } from '#lib/server/claims/claimant.ts';

export const load: PageServerLoad = async (event) => {
	const login = await requireLogin(event);
	// Not a reviewer anywhere: the same 404 as any page that is not theirs.
	if (!(await isPoolReviewer(login.db, login.user.id))) throw error(404, m.error_title_404());
	const [claims, orgs] = await Promise.all([listPoolClaims(login.db, login.user.id, { includeIgnored: true }), reviewerOrgChoices(login.db, login.user.id)]);
	const showIgnored = event.url.searchParams.get('dilewati') === '1';
	const ignored = claims.filter((claim) => claim.ignored);
	const open = claims.filter((claim) => !claim.ignored);
	return {
		user: shellUserOf(login),
		csrfToken: login.session.csrf,
		showIgnored,
		claims: showIgnored ? ignored : open,
		counts: { open: open.filter((claim) => !claim.isOwn).length, own: open.filter((claim) => claim.isOwn).length, ignored: ignored.length },
		totalMinor: open.filter((claim) => !claim.isOwn).reduce((sum, claim) => sum + claim.amountMinor, 0),
		orgs: orgs.map((org) => ({ id: org.id, name: org.name, slug: org.slug }))
	};
};
