// The signed-in user's profile. Chrome here is the account shell (no organization),
// so the page works for platform administrators with no memberships too.

import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { claimErrorText } from '#lib/components/claims/errors.ts';
import { requireLogin } from '#lib/server/auth.ts';
import { accountPageData, saveLanguage, saveNotifications } from '#lib/server/account.ts';
import { savePayoutForm } from '#lib/server/claims/claimant.ts';

export const load: PageServerLoad = async (event) => await accountPageData(await requireLogin(event), event.url);

export const actions: Actions = {
	language: async (event) => saveLanguage(event, await requireLogin(event)),
	notifications: async (event) => saveNotifications(event, await requireLogin(event)),
	payout: async (event) => {
		const result = await savePayoutForm(event, await requireLogin(event));
		// A rejected payout field shows its Bahasa message beside that field (use:submit).
		if ('data' in result && result.data && 'code' in result.data) {
			const { code, field } = result.data as { code: string; field?: string };
			return fail(result.status, { message: claimErrorText(code), field });
		}
		return result;
	}
};
