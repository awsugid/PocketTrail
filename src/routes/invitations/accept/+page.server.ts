import { error } from '@sveltejs/kit';
import * as m from '#lib/paraglide/messages.js';
import type { Actions, PageServerLoad } from './$types';

import { appConfig, bindings, UNAVAILABLE } from '#lib/server/auth.ts';
import {
	acceptByLink,
	pendingFor,
	tokenTarget,
	viewerOf
} from '#lib/server/invitations.ts';
import { nowMs } from '#lib/server/db.ts';
import { INVITE_COOKIE, startChallenge } from '#lib/server/sign_in.ts';

// GET /invitations/accept?token=... — the emailed-link page. Viewing needs no
// login; accepting requires a verified Google sign-in whose email matches.
// The token never appears in logs, audit rows, or redirects: after sign-in or
// "Switch account" it comes back through the INVITE_COOKIE instead.

/** One answer for unknown, used, expired and revoked links: which one it was
 * (and whose organization) is not revealed. */
function invalid(): never {
	throw error(404, { message: m.error_title_invite_invalid(), kind: 'invite-invalid' });
}

export const load: PageServerLoad = async (event) => {
	const token = event.url.searchParams.get('token') || event.cookies.get(INVITE_COOKIE) || '';
	if (token === '') invalid();
	const db = bindings(event.platform).DB;
	const now = nowMs();
	const target = await tokenTarget(db, token, now);
	const invitation = target ? await pendingFor(db, target.invitationId, now) : null;
	if (!invitation) {
		event.cookies.delete(INVITE_COOKIE, { path: '/invitations' });
		invalid();
	}
	const viewer = await viewerOf(event);
	let signIn: { csrfToken: string; googleConfigured: boolean; googleClientId: string } | null = null;
	if (!viewer) {
		// Signed out: sign in right here, then come straight back (the guard in
		// viewerOf remembered this page).
		const config = appConfig(event.platform);
		if (!config.secret) throw error(503, UNAVAILABLE);
		signIn = {
			csrfToken: await startChallenge(event, config.secret),
			googleConfigured: config.googleClientId !== null,
			googleClientId: config.googleClientId ?? ''
		};
	}
	return { invitation, token, viewer, signIn };
};

export const actions: Actions = {
	accept: async (event) => {
		const form = await event.request.formData();
		event.cookies.delete(INVITE_COOKIE, { path: '/invitations' });
		return acceptByLink(event, form);
	}
};
