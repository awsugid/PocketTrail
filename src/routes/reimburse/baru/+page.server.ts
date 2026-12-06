// "Ajukan reimburse": receipt first, then amount, date, description and the
// optional "Buat acara apa?" note (prefilled from the last claim), payout
// details only the first time, Turnstile, submit. Any signed-in user.

import type { Actions, PageServerLoad } from './$types';
import { MAX_OPEN_CLAIMS } from '#lib/claims.ts';
import { jakartaToday } from '#lib/claim_form.ts';
import { bindings, requireLogin } from '#lib/server/auth.ts';
import { qOne } from '#lib/server/db.ts';
import { lastEventNote, profilePayoutOf, shellUserOf, submitClaimForm } from '#lib/server/claims/claimant.ts';
import { turnstileConfig } from '#lib/server/claims/turnstile.ts';

export const load: PageServerLoad = async (event) => {
	const login = await requireLogin(event);
	const [payout, note, open] = await Promise.all([
		profilePayoutOf(login),
		lastEventNote(login),
		qOne<{ n: number }>(login.db, "SELECT COUNT(*) AS n FROM claims WHERE claimant_user_id = ?1 AND status IN ('waiting','changes_requested')", [login.user.id])
	]);
	return {
		user: shellUserOf(login),
		csrfToken: login.session.csrf,
		payout,
		defaultHolder: login.user.name,
		lastNote: note,
		today: jakartaToday(Date.now()),
		atCap: (open?.n ?? 0) >= MAX_OPEN_CLAIMS,
		turnstileSiteKey: turnstileConfig(bindings(event.platform))?.siteKey ?? null
	};
};

export const actions: Actions = {
	submit: async (event) => submitClaimForm(event, await requireLogin(event))
};
