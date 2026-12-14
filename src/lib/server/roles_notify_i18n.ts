// Web-facing translation of the English flash messages and 4xx errors that the shared settings
// services produce for Roles and Notifications (they also serve MCP and must stay English).
// Route files wrap their actions with `localized()` and run the page's `?msg=` flash through
// `flash()`; both resolve per request, so they use the request's language.

import { error, isHttpError } from '@sveltejs/kit';
import * as m from '#lib/paraglide/messages.js';

const FLASH: Record<string, () => string> = {
	'Role saved': () => m.roles_flash_role_saved(),
	'Roles saved': () => m.roles_flash_roles_saved(),
	'Notification settings saved; notifications are off and queued notices were cancelled': () => m.notif_flash_saved_off(),
	'Notification settings saved; notices are emailed to recipients': () => m.notif_flash_saved_emailed(),
	'Notification settings saved; email delivery is disabled, so notices stay in the outbox': () => m.notif_flash_saved_outbox(),
	'Eligible weekly digests queued and being emailed': () => m.notif_flash_digest_emailed(),
	'Eligible weekly digests queued; email delivery is disabled, so no email was sent': () => m.notif_flash_digest_outbox()
};

const ERRORS: Record<string, () => string> = {
	'Role name must be 1–100 characters.': () => m.roles_error_name_length(),
	'An organization role already uses that name.': () => m.roles_error_name_taken(),
	'An organization role already uses that name. Rename it or create the role manually.': () => m.roles_error_template_name_taken(),
	'Unknown application permission.': () => m.roles_error_unknown_permission(),
	'Finance and settings permissions require View transactions. Inventory-only roles can use Update stock alone.': () => m.roles_error_needs_view(),
	'Role template not found.': () => m.roles_error_template_missing(),
	'Choose a valid transaction-date cutoff before enabling notifications.': () => m.notif_error_cutoff_invalid(),
	'Preview recipients for the selected cutoff before enabling notifications.': () => m.notif_error_preview_first(),
	'Organization notifications are disabled.': () => m.notif_error_disabled()
};

/** The page's `?msg=` flash in the request language; unknown text passes through unchanged. */
export const flash = (message: string): string => FLASH[message]?.() ?? message;

/** Runs an action or endpoint and re-throws a known English 4xx message in the request language. */
export async function localized<T>(run: () => Promise<T>): Promise<T> {
	try {
		return await run();
	} catch (cause) {
		if (isHttpError(cause) && cause.status >= 400 && cause.status < 500) {
			const translate = ERRORS[cause.body.message];
			if (translate) throw error(cause.status, translate());
		}
		throw cause;
	}
}

/** Delivery state of an outbox row (`deliveryLabel` in settings.ts) in the request language. */
export function deliveryText(label: string): string {
	if (label === 'Queued') return m.notif_delivery_queued();
	if (label === 'Sending') return m.notif_delivery_sending();
	if (label.startsWith('Emailed ')) return m.notif_delivery_emailed({ at: label.slice('Emailed '.length) });
	if (label.startsWith('Failed: ')) return m.notif_delivery_failed({ reason: label.slice('Failed: '.length) });
	if (label.startsWith('Retrying: ')) return m.notif_delivery_retrying({ reason: label.slice('Retrying: '.length) });
	return label;
}
