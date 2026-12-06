// The signed-in user's profile. Chrome here is the account shell (no organization),
// so the page works for platform administrators with no memberships too.

import type { Actions, PageServerLoad } from './$types';
import { requireLogin } from '#lib/server/auth.ts';
import { accountPageData, saveLanguage, saveNotifications } from '#lib/server/account.ts';
import { savePayoutForm } from '#lib/server/claims/claimant.ts';

export const load: PageServerLoad = async (event) => await accountPageData(await requireLogin(event), event.url);

export const actions: Actions = {
	language: async (event) => saveLanguage(event, await requireLogin(event)),
	notifications: async (event) => saveNotifications(event, await requireLogin(event)),
	payout: async (event) => savePayoutForm(event, await requireLogin(event))
};
