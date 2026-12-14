// The settings routes share server modules with MCP, so their errors are English. Web routes wrap
// their actions in `localized`, which swaps a known message for the request's language and, for a
// 400, returns it as `fail({ message, field })` so the form shows it beside the field.
import { error, fail, isHttpError, isRedirect } from '@sveltejs/kit';
import * as m from '#lib/paraglide/messages.js';

type Rule = [test: string | RegExp, text: (match: string[]) => string, field?: string];

const RULES: Rule[] = [
	['Enter a valid email address.', () => m.people_error_email(), 'email'],
	['Choose a role belonging to this organization.', () => m.people_error_role(), 'role_id'],
	['Choose an organization role.', () => m.people_error_role(), 'role_id'],
	['The user must sign in with Google once before membership can be granted.', () => m.people_error_needs_signin(), 'email'],
	['Membership already exists. Change its role or restore it instead.', () => m.people_error_member_exists(), 'email'],
	['This person is already an active member.', () => m.people_error_already_active(), 'email'],
	['Membership not found.', () => m.people_error_member_not_found()],
	['Transfer pocket ownership before deactivating this member.', () => m.people_error_owns_pocket()],
	['Ask another membership manager to remove your membership.', () => m.people_error_remove_self()],
	['Invitation not found.', () => m.people_error_invite_not_found()],
	['Invitation is no longer open.', () => m.people_error_invite_closed()],
	['Supply an opening balance in IDR.', () => m.pockets_error_opening(), 'opening_balance'],
	['Pocket name must be 1–120 characters.', () => m.pockets_error_name(), 'name'],
	['A pocket already uses that name.', () => m.pockets_error_name_taken(), 'name'],
	['Choose an active pocket owner who has joined the organization.', () => m.pockets_error_owner(), 'owner_membership_id'],
	['Pocket not found.', () => m.pockets_error_not_found()],
	['Choose a pocket in this organization.', () => m.routing_error_pocket(), 'pocket_id'],
	['Supply a statement label and an active member of this organization.', () => m.routing_error_label_member(), 'pattern'],
	['This label already has a mapping. Remove it before assigning another member.', () => m.routing_error_label_taken(), 'pattern'],
	['Choose a role in this organization.', () => m.routing_error_income_role(), 'income_explanation_role_id'],
	[/^Choose a logo \(.*\)\.$/, () => m.org_settings_error_choose()],
	['The logo must be 1 MB or smaller.', () => m.org_settings_error_too_big()],
	['That file is empty.', () => m.org_settings_error_empty()],
	['That image has no readable size.', () => m.org_settings_error_no_size()],
	[/^Upload a .* image\.$/, () => m.org_settings_error_format()],
	[/^This SVG can't be used because it contains (.*)\. Export a plain SVG without scripts or external links\.$/, (x) => m.org_settings_error_svg({ reason: x[1] ?? '' })],
	[/^The logo is too large in pixels; keep each side under (\d+) px\.$/, (x) => m.org_settings_error_pixels({ side: x[1] ?? '' })]
];

export function translateError(message: string): { text: string; field?: string } | null {
	for (const [test, text, field] of RULES) {
		if (typeof test === 'string') {
			if (message === test) return { text: text([]), field };
		} else {
			const match = message.match(test);
			if (match) return { text: text([...match]), field };
		}
	}
	return null;
}

/** Runs a form action and translates a known 4xx message; a 400 becomes a `fail` naming the field. */
export async function localized<T>(run: () => Promise<T>) {
	try {
		return await run();
	} catch (thrown) {
		if (isRedirect(thrown) || !isHttpError(thrown) || thrown.status >= 500) throw thrown;
		const hit = translateError(thrown.body.message);
		if (!hit) throw thrown;
		if (thrown.status === 400) return fail(400, { message: hit.text, ...(hit.field ? { field: hit.field } : {}) });
		throw error(thrown.status, hit.text);
	}
}

/** Same for plain endpoints (`+server.ts`): only the message changes. */
export async function localizedEndpoint<T>(run: () => Promise<T>): Promise<T> {
	try {
		return await run();
	} catch (thrown) {
		if (isRedirect(thrown) || !isHttpError(thrown) || thrown.status >= 500) throw thrown;
		const hit = translateError(thrown.body.message);
		if (!hit) throw thrown;
		throw error(thrown.status, hit.text);
	}
}
