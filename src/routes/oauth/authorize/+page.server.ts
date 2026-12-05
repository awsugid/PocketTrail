import { redirect } from '@sveltejs/kit';
import { requireLogin, orgsOfUser, verifiedForm } from '#lib/server/auth.ts';
import { authorizationRequest, issueCode } from '#lib/server/mcp_oauth.ts';
import type { PageServerLoad, Actions } from './$types';

// Signed out, requireLogin remembers this exact request and resumes it after
// sign-in (src/lib/server/sign_in.ts).
export const load: PageServerLoad = async (event) => {
	const request = await authorizationRequest(event);
	const login = await requireLogin(event);
	return {
		clientName: request.client.name,
		clientHost: request.client.clientId.startsWith('https://') ? new URL(request.client.clientId).host : null,
		clientId: request.client.clientId,
		callback: request.redirectUri,
		callbackOrigin: new URL(request.redirectUri).origin,
		scopes: request.scopes,
		organizations: await orgsOfUser(login.db, login.user.id),
		// Every grant issued here is user-wide (ADR 0004); legacy org-bound grants
		// are never created by this page any more.
		grant: { kind: 'user' as const },
		csrf: login.session.csrf,
		userName: login.user.name,
		userEmail: login.user.email
	};
};

export const actions: Actions = {
	default: async (event) => {
		const login = await requireLogin(event), form = await verifiedForm(event, login.session);
		if (form.get('decision') !== 'allow') {
			const r = await authorizationRequest(event), url = new URL(r.redirectUri);
			url.searchParams.set('error', 'access_denied');
			url.searchParams.set('state', r.state);
			redirect(303, url.href, { external: true });
		}
		redirect(303, await issueCode(event, String(form.get('org_slug') ?? '') || undefined), { external: true });
	}
};
