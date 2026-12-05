import { redirect } from '@sveltejs/kit';
import {
	appConfig,
	assertFormCsrf,
	assertSameOrigin,
	sessionOf
} from '#lib/server/auth.ts';
import { SESSION_COOKIE } from '#lib/server/session.ts';
import { rememberPath, withoutInviteToken } from '#lib/server/sign_in.ts';
import { safeReturnPath } from '#lib/return_path.ts';
import type { RequestHandler } from './$types';

/** Clears the session cookie. A pre-authentication challenge session keeps the
 * same CSRF rule; an absent session still clears the cookie without error.
 *
 * "Switch account" posts a `next` path: it is remembered for after the next
 * sign-in, and an invitation page is reopened right away (it signs in inline)
 * with its token moved into the invitation cookie, never into the redirect. */
export const POST: RequestHandler = async (event) => {
	const config = appConfig(event.platform);
	const session = await sessionOf(event, config);
	let next: string | null = null;
	if (session) {
		assertSameOrigin(event.request, event.url);
		const form = await event.request.formData();
		assertFormCsrf(form.get('csrf_token'), session);
		next = safeReturnPath(form.get('next'));
	}
	event.cookies.delete(SESSION_COOKIE, { path: '/' });
	if (next) {
		rememberPath(event, next);
		if (next.startsWith('/invitations/accept')) throw redirect(303, withoutInviteToken(event, next));
		throw redirect(303, '/login');
	}
	throw redirect(303, '/login?notice=signed-out');
};
