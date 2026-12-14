import { error, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

import { bindings, requireMember, shellContext } from '#lib/server/auth.ts';
import { validDate } from '#lib/fmt.ts';
import { saveNotifications, settingsPageData } from '#lib/server/settings.ts';
import { digestStatus } from '#lib/server/digest_status.ts';
import { settingsForm } from '#lib/server/settings_actions.ts';
import { deliveryText, flash, localized } from '#lib/server/roles_notify_i18n.ts';
import * as m from '#lib/paraglide/messages.js';

// Notifications: defaults, the transaction-date cutoff, recipient preview, and
// the outbox (emailed when EMAIL_DELIVERY_ENABLED). Enabling requires a
// preview of the same cutoff.
export const load: PageServerLoad = async (event) => {
	const ctx = await requireMember(event, event.params.slug, 'ViewTransactions');
	const env = bindings(event.platform);
	const settings = await settingsPageData(ctx, event.url);
	return {
		shell: await shellContext(ctx),
		emailDeliveryEnabled: env.EMAIL_DELIVERY_ENABLED === 'true',
		// Operational status (config + last cron run) is for notification managers only.
		digestStatus: settings.can.notifications ? await digestStatus(ctx.db, env) : null,
		settings: {
			...settings,
			msg: flash(settings.msg),
			outbox: settings.outbox.map((row) => ({ ...row, deliveryLabel: deliveryText(row.deliveryLabel) }))
		}
	};
};

export const actions: Actions = {
	// One cutoff control feeds both buttons: Preview carries the chosen date to the
	// page URL (so the recipient list and its token are computed for it); Save
	// posts the same field.
	preview: async (event) => {
		const { ctx, form } = await settingsForm(event, 'ManageNotifications', 'notifications');
		const cutoff = form.get('cutoff_date');
		if (typeof cutoff !== 'string' || !validDate(cutoff)) throw error(400, m.notif_error_preview_cutoff());
		throw redirect(303, `/org/${ctx.org.slug}/settings/notifications?cutoff_date=${cutoff}`);
	},
	saveNotifications: (event) =>
		localized(async () => {
			const { ctx, form } = await settingsForm(event, 'ManageNotifications', 'notifications');
			return saveNotifications(ctx, form);
		})
};
