// The signed-in user's profile. Chrome here is the account shell (no organization),
// so the page works for platform administrators with no memberships too.

import type { Actions, PageServerLoad } from './$types';
import { requireLogin } from '#lib/server/auth.ts';
import { accountPageData, saveLanguage } from '#lib/server/account.ts';

export const load: PageServerLoad = async (event) => accountPageData(await requireLogin(event), event.url);

export const actions: Actions = {
	language: async (event) => saveLanguage(event, await requireLogin(event))
};
