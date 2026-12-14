import type { Actions, PageServerLoad } from './$types';

import { bindings, requireMember, shellContext } from '#lib/server/auth.ts';
import { removeMember, restoreMember, setRole, settingsPageData } from '#lib/server/settings.ts';
import { addPerson } from '#lib/server/people.ts';
import { intField, settingsForm } from '#lib/server/settings_actions.ts';
import { localized } from '#lib/server/settings_i18n.ts';

// People: one add action selects immediate membership or a pending invitation.
// Every action re-checks ManageMembers before reading the form.
export const load: PageServerLoad = async (event) => {
	const ctx = await requireMember(event, event.params.slug, 'ViewTransactions');
	const currentMembershipId = ctx.memberRows.find((m) => m.user_id === ctx.user.id)?.id ?? null;
	return {
		shell: await shellContext(ctx),
		invitationDeliveryEnabled: bindings(event.platform).EMAIL_DELIVERY_ENABLED === 'true',
		currentMembershipId,
		settings: await settingsPageData(ctx, event.url)
	};
};

export const actions: Actions = {
	addMember: async (event) => {
		const { ctx, form } = await settingsForm(event, 'ManageMembers', 'people');
		return localized(() => addPerson(ctx, form, bindings(event.platform), event.url.origin));
	},
	setRole: async (event) => {
		const { ctx, form } = await settingsForm(event, 'ManageMembers', 'people');
		return localized(() => setRole(ctx, form, intField(form, 'id')));
	},
	removeMember: async (event) => {
		const { ctx, form } = await settingsForm(event, 'ManageMembers', 'people');
		return localized(() => removeMember(ctx, intField(form, 'id')));
	},
	restoreMember: async (event) => {
		const { ctx, form } = await settingsForm(event, 'ManageMembers', 'people');
		return localized(() => restoreMember(ctx, intField(form, 'id')));
	}
};
