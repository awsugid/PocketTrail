import type { Actions, PageServerLoad } from './$types';

import { requireMember, shellContext } from '#lib/server/auth.ts';
import { addMapping, deleteMapping, saveIncomeRole, settingsPageData } from '#lib/server/settings.ts';
import { intField, settingsForm } from '#lib/server/settings_actions.ts';
import { localized } from '#lib/server/settings_i18n.ts';

// Routing: statement-label mappings and the income explanation role. Saving a
// mapping moves matching expenses that still need details (applyMappingToOpen).
export const load: PageServerLoad = async (event) => {
	const ctx = await requireMember(event, event.params.slug, 'ViewTransactions');
	return {
		shell: await shellContext(ctx),
		settings: await settingsPageData(ctx, event.url)
	};
};

export const actions: Actions = {
	addMapping: async (event) => {
		const { ctx, form } = await settingsForm(event, 'ImportStatements', 'routing');
		return localized(() => addMapping(ctx, form));
	},
	deleteMapping: async (event) => {
		const { ctx, form } = await settingsForm(event, 'ImportStatements', 'routing');
		return localized(() => deleteMapping(ctx, intField(form, 'id')));
	},
	saveIncomeRole: async (event) => {
		const { ctx, form } = await settingsForm(event, 'ManageRoles', 'routing');
		return localized(() => saveIncomeRole(ctx, form));
	}
};
