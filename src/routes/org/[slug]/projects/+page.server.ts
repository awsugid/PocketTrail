import { error, redirect } from '@sveltejs/kit';
import { requireOrg, actionForm, txnShell } from '#lib/server/txns.ts';
import { createProject, createProjectFromEvent, listPretixEvents, listProjects, syncProjectFromPretix } from '#lib/server/projects.ts';
import { createProjectFromTag, previewProjectFromTag, projectTagOptions } from '#lib/server/projects/from_tag.ts';
import { softFail, softFailPage } from '#lib/server/projects/web.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const ctx = await requireOrg(event, event.params.slug, 'ViewTransactions');
	const canManage = ctx.can('ManageProjects');
	// Bounded and never throws: a Pretix problem only becomes an inline notice on the page.
	const pretix = canManage ? await listPretixEvents(ctx) : null;
	const syncedId = event.url.searchParams.get('synced');
	return {
		shell: await txnShell(ctx),
		projects: await listProjects(ctx),
		canManage,
		tags: canManage ? await projectTagOptions(ctx) : [],
		pretixEvents: pretix && pretix.connected ? { failure: pretix.failure, events: pretix.events.filter((e) => e.linkedProject === null) } : null,
		syncResult: syncedId ? { projectId: Number(syncedId), paidTicketCount: Number(event.url.searchParams.get('paid') ?? 0), checkOutCount: Number(event.url.searchParams.get('outs') ?? 0) } : null
	};
};

const text = (form: FormData, key: string) => {
	const value = form.get(key);
	return typeof value === 'string' ? value : '';
};

export const actions: Actions = {
	create: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const created = await softFail(() =>
			createProject(ctx, { name: text(form, 'name'), startDate: text(form, 'start_date'), endDate: text(form, 'end_date'), notes: text(form, 'notes') })
		);
		if (typeof created !== 'number') return created;
		redirect(303, `/org/${ctx.org.slug}/projects/${created}`);
	},
	// One click: a project with the event's name and dates, linked to the event (and synced best-effort when one check-in list exists).
	fromEvent: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const created = await softFailPage(() => createProjectFromEvent(ctx, text(form, 'event_slug')));
		if (!created || !('projectId' in created)) return created;
		const params = new URLSearchParams();
		if (created.synced) {
			params.set('synced', '1');
			params.set('paid', String(created.synced.paidTicketCount));
			params.set('outs', String(created.synced.checkOutCount));
		} else if (created.syncFailureKind !== null) {
			params.set('sync_warn', created.syncFailureKind);
		}
		const qs = params.toString();
		redirect(303, `/org/${ctx.org.slug}/projects/${created.projectId}${qs ? `?${qs}` : ''}`);
	},
	sync: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const projectId = Number(text(form, 'project_id'));
		if (!Number.isSafeInteger(projectId) || projectId < 1) throw error(404, 'Project not found.');
		const synced = await softFailPage(() => syncProjectFromPretix(ctx, {}, projectId));
		if (!synced || !('paidTicketCount' in synced)) return synced;
		redirect(303, `/org/${ctx.org.slug}/projects?synced=${projectId}&paid=${synced.paidTicketCount}&outs=${synced.checkOutCount}`);
	},
	// Step 1 of "Buat proyek dari tag": returns the preview; nothing is written.
	fromTagPreview: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const name = text(form, 'name').trim();
		const result = await softFail(async () => {
			if (name === '') throw error(400, 'Supply a project name of up to 300 characters.');
			return previewProjectFromTag(ctx, Number(text(form, 'tag_id')));
		});
		if (!('lines' in result)) return result;
		return { preview: result, fromTagName: name };
	},
	// Step 2: recomputes the preview on the server and moves the purposes.
	fromTagConfirm: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const created = await softFail(() => createProjectFromTag(ctx, Number(text(form, 'tag_id')), text(form, 'name')));
		if (!('projectId' in created)) return created;
		redirect(303, `/org/${ctx.org.slug}/projects/${created.projectId}?moved=${created.moved}&skipped=${created.skipped}`);
	}
};
