import { error, redirect } from '@sveltejs/kit';
import { requireOrg, actionForm, txnShell } from '#lib/server/txns.ts';
import { createProject, createProjectFromEvent, listPretixEvents, listProjects } from '#lib/server/projects.ts';
import { createProjectFromTag, previewProjectFromTag, projectTagOptions } from '#lib/server/projects/from_tag.ts';
import { softFail } from '#lib/server/projects/web.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const ctx = await requireOrg(event, event.params.slug, 'ViewTransactions');
	const canManage = ctx.can('ManageProjects');
	// Bounded and never throws: a Pretix problem only becomes an inline notice on the page.
	const pretix = canManage ? await listPretixEvents(ctx) : null;
	return {
		shell: await txnShell(ctx),
		projects: await listProjects(ctx),
		canManage,
		tags: canManage ? await projectTagOptions(ctx) : [],
		pretixEvents: pretix && pretix.connected ? { failure: pretix.failure, events: pretix.events.filter((e) => e.linkedProject === null) } : null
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
	// One click: a project with the event's name and dates, linked to the event.
	fromEvent: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const created = await softFail(() => createProjectFromEvent(ctx, text(form, 'event_slug')));
		if (typeof created !== 'number') return created;
		redirect(303, `/org/${ctx.org.slug}/projects/${created}`);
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
