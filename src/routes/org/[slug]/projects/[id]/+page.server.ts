import { fail, isHttpError, redirect } from '@sveltejs/kit';
import { requireOrg, actionForm, numericPathId, txnShell } from '#lib/server/txns.ts';
import { applyManualTicketFigures, deleteProject, linkProjectToEvent, listCheckinLists, listPretixEvents, projectDetail, setPurposeProject, syncProjectFromPretix, updateProject } from '#lib/server/projects.ts';
import { parseRupiah } from '#lib/fmt.ts';
import { purposesWithoutProject } from '#lib/server/projects/links.ts';
import { softFail } from '#lib/server/projects/web.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const ctx = await requireOrg(event, event.params.slug, 'ViewTransactions');
	const project = await projectDetail(ctx, numericPathId(event.params.id));
	const ticketing = await ticketingState(ctx, project, event.url.searchParams.get('event'));
	const line = (role: 'collected' | 'refund') => {
		const found = project.purposes.find((p) => p.ticketRole === role && p.expectedMinor !== null);
		return found ? { purposeId: found.purposeId, expectedMinor: found.expectedMinor, recordedMinor: found.recordedMinor, differenceMinor: found.differenceMinor } : null;
	};
	return {
		shell: await txnShell(ctx),
		project,
		ticketing,
		commitmentCheck: { collected: line('collected'), refund: line('refund') },
		syncResult: event.url.searchParams.get('synced') === '1' ? { paidTicketCount: Number(event.url.searchParams.get('paid') ?? 0), checkOutCount: Number(event.url.searchParams.get('outs') ?? 0) } : null,
		figuresApplied: event.url.searchParams.get('figures') === '1',
		availablePurposes: project.can.manage ? await purposesWithoutProject(ctx) : [],
		moved: event.url.searchParams.get('moved'),
		skipped: event.url.searchParams.get('skipped'),
		saved: event.url.searchParams.get('saved') === '1'
	};
};

/** Pretix events (for the picker and the linked event's name) and check-in lists; ManageProjects only.
 * Every call is bounded and never throws: a Pretix problem only disables the picker. */
async function ticketingState(ctx: Awaited<ReturnType<typeof requireOrg>>, project: { pretixEventSlug: string | null }, chosenEvent: string | null) {
	const none = { connected: false, events: [] as Awaited<ReturnType<typeof listPretixEvents>>['events'], eventsFailure: null as string | null, chosenEvent: null as string | null, checkinLists: [] as { id: number; name: string }[], checkinListsFailed: false };
	if (!ctx.can('ManageProjects')) return none;
	const pretix = await listPretixEvents(ctx);
	if (!pretix.connected) return none;
	const listFor = chosenEvent ?? project.pretixEventSlug;
	let checkinLists: { id: number; name: string }[] = [];
	let checkinListsFailed = false;
	if (listFor && !pretix.failure) {
		const lists = await listCheckinLists(ctx, listFor);
		if (lists === null) checkinListsFailed = true;
		else checkinLists = lists;
	}
	return { connected: true, events: pretix.events, eventsFailure: pretix.failure as string | null, chosenEvent, checkinLists, checkinListsFailed };
}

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
	// Links the project to a Pretix event and one of its check-in lists (also used to change only the list).
	linkEvent: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const id = numericPathId(event.params.id);
		const list = text(form, 'pretix_checkin_list_id').trim();
		const result = await softFail(() => linkProjectToEvent(ctx, id, text(form, 'event_slug').trim(), list === '' ? null : Number(list)));
		if (result) return result;
		redirect(303, `/org/${ctx.org.slug}/projects/${id}?saved=1`);
	},
	// Manual figures: saves the fee, tickets and check-outs, then recalculates the expected amounts.
	manual: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const id = numericPathId(event.params.id);
		const current = await projectDetail(ctx, id);
		const count = (key: string) => (text(form, key).trim() === '' ? null : Number(text(form, key)));
		const fee = text(form, 'fee_per_ticket').trim();
		const feeMinor = fee === '' ? null : parseRupiah(fee);
		if (fee !== '' && feeMinor === null) return fail(400, { error: 'Enter the fee per ticket in rupiah, for example 100000.', pretixKind: null });
		const result = await softFail(async () => {
			await updateProject(ctx, id, {
				name: current.name, startDate: current.startDate, endDate: current.endDate, notes: current.notes,
				pretixEventSlug: null, pretixCheckinListId: null, feePerTicketMinor: feeMinor, ticketsSold: count('tickets_sold'), checkOuts: count('check_outs')
			});
			await applyManualTicketFigures(ctx, id);
		});
		if (result) return result;
		redirect(303, `/org/${ctx.org.slug}/projects/${id}?figures=1`);
	},
	sync: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		await actionForm(event, ctx.session);
		const id = numericPathId(event.params.id);
		try {
			const r = await syncProjectFromPretix(ctx, {}, id);
			redirect(303, `/org/${ctx.org.slug}/projects/${id}?synced=1&paid=${r.paidTicketCount}&outs=${r.checkOutCount}`);
		} catch (cause) {
			if (isHttpError(cause) && (cause.status === 400 || cause.status === 502)) return fail(cause.status, { error: cause.body.message, pretixKind: cause.body.pretixKind ?? null });
			throw cause;
		}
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
