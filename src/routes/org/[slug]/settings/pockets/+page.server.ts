import type { Actions, PageServerLoad } from './$types';

import { requireMember, shellContext } from '#lib/server/auth.ts';
import { addPocket, setPocketOwner, settingsPageData } from '#lib/server/settings.ts';
import { intField, settingsForm } from '#lib/server/settings_actions.ts';
import { localized } from '#lib/server/settings_i18n.ts';

// Pockets: names, opening balances and the active owner each pocket requires.
export const load: PageServerLoad = async (event) => {
	const ctx = await requireMember(event, event.params.slug, 'ViewTransactions');
	return {
		shell: await shellContext(ctx),
		settings: await settingsPageData(ctx, event.url)
	};
};

export const actions: Actions = {
	addPocket: async (event) => {
		const { ctx, form } = await settingsForm(event, 'ImportStatements', 'pockets');
		return localized(() => addPocket(ctx, form));
	},
	setPocketOwner: async (event) => {
		const { ctx, form } = await settingsForm(event, 'ImportStatements', 'pockets');
		return localized(() => setPocketOwner(ctx, form, intField(form, 'id')));
	}
};
