import { redirect } from '@sveltejs/kit';
import { requireOrg, actionForm, txnShell } from '#lib/server/txns.ts';
import { removeTicketingConnection, saveTicketingConnection, testTicketingConnection, ticketingConnection } from '#lib/server/projects.ts';
import { softFail } from '#lib/server/projects/web.ts';
import { settingsCan } from '#lib/server/settings.ts';
import type { Actions, PageServerLoad } from './$types';

// Pretix ticketing connection (ADR 0014). ManageProjects only; the token is write-only and never reaches page data.
export const load: PageServerLoad = async (event) => {
	const ctx = await requireOrg(event, event.params.slug, 'ManageProjects');
	return {
		shell: await txnShell(ctx),
		can: settingsCan(ctx),
		connection: await ticketingConnection(ctx),
		saved: event.url.searchParams.get('saved') === '1',
		removed: event.url.searchParams.get('removed') === '1'
	};
};

const text = (form: FormData, key: string) => {
	const value = form.get(key);
	return typeof value === 'string' ? value : '';
};

export const actions: Actions = {
	save: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const result = await softFail(() => saveTicketingConnection(ctx, { baseUrl: text(form, 'base_url'), organizerSlug: text(form, 'organizer_slug'), token: text(form, 'token') }));
		if ('status' in result) return result;
		redirect(303, `/org/${ctx.org.slug}/settings/ticketing?saved=1`);
	},
	// "Tes koneksi": reads the events endpoint; reports the organizer and event count or a translated failure.
	test: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		await actionForm(event, ctx.session);
		const result = await softFail(() => testTicketingConnection(ctx));
		if ('status' in result) return result;
		return { tested: result };
	},
	remove: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		await actionForm(event, ctx.session);
		await removeTicketingConnection(ctx);
		redirect(303, `/org/${ctx.org.slug}/settings/ticketing?removed=1`);
	}
};
