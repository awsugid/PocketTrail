import { redirect } from '@sveltejs/kit';
import { requireOrg, actionForm, numericPathId, txnShell } from '#lib/server/txns.ts';
import { deleteProject, projectDetail, setPurposeProject, updateProject } from '#lib/server/projects.ts';
import { purposesWithoutProject } from '#lib/server/projects/links.ts';
import { softFail } from '#lib/server/projects/web.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const ctx = await requireOrg(event, event.params.slug, 'ViewTransactions');
	const project = await projectDetail(ctx, numericPathId(event.params.id));
	return {
		shell: await txnShell(ctx),
		project,
		availablePurposes: project.can.manage ? await purposesWithoutProject(ctx) : [],
		moved: event.url.searchParams.get('moved'),
		skipped: event.url.searchParams.get('skipped'),
		saved: event.url.searchParams.get('saved') === '1'
	};
};

const text = (form: FormData, key: string) => {
	const value = form.get(key);
	return typeof value === 'string' ? value : '';
};

export const actions: Actions = {
	update: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const id = numericPathId(event.params.id);
		// The edit form carries only the fields this page shows; keep the ones it does not (ticket figures, Pretix link).
		const current = await projectDetail(ctx, id);
		const result = await softFail(() =>
			updateProject(ctx, id, {
				name: text(form, 'name'), startDate: text(form, 'start_date'), endDate: text(form, 'end_date'), notes: text(form, 'notes'),
				pretixEventSlug: current.pretixEventSlug, pretixCheckinListId: current.pretixCheckinListId,
				feePerTicketMinor: current.feePerTicketMinor, ticketsSold: current.ticketsSold, checkOuts: current.checkOuts
			})
		);
		if (result) return result;
		redirect(303, `/org/${ctx.org.slug}/projects/${id}?saved=1`);
	},
	delete: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		await actionForm(event, ctx.session);
		await deleteProject(ctx, numericPathId(event.params.id));
		redirect(303, `/org/${ctx.org.slug}/projects`);
	},
	addPurpose: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const result = await softFail(() => setPurposeProject(ctx, Number(text(form, 'purpose_id')), numericPathId(event.params.id)));
		if (result) return result;
		redirect(303, `/org/${ctx.org.slug}/projects/${event.params.id}`);
	},
	removePurpose: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const result = await softFail(() => setPurposeProject(ctx, Number(text(form, 'purpose_id')), null));
		if (result) return result;
		redirect(303, `/org/${ctx.org.slug}/projects/${event.params.id}`);
	}
};
