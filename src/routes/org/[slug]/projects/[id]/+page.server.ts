import { fail, isHttpError, redirect } from '@sveltejs/kit';
import { requireOrg, actionForm, numericPathId, txnShell } from '#lib/server/txns.ts';
import { applyManualTicketFigures, deleteProject, pretixClient, projectDetail, readTicketingToken, setPurposeProject, syncProjectFromPretix, ticketingConnection, updateProject } from '#lib/server/projects.ts';
import { parseRupiah } from '#lib/fmt.ts';
import { purposesWithoutProject } from '#lib/server/projects/links.ts';
import { softFail } from '#lib/server/projects/web.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const ctx = await requireOrg(event, event.params.slug, 'ViewTransactions');
	const project = await projectDetail(ctx, numericPathId(event.params.id));
	const ticketing = await ticketingState(ctx, project);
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

/** Connection and check-in list picker for the ticketing panel; ManageProjects only. A Pretix failure only disables the picker. */
async function ticketingState(ctx: Awaited<ReturnType<typeof requireOrg>>, project: { pretixEventSlug: string | null }) {
	if (!ctx.can('ManageProjects')) return { connected: false, checkinLists: [] as { id: number; name: string }[], checkinListsFailed: false };
	const connection = await ticketingConnection(ctx);
	let checkinLists: { id: number; name: string }[] = [];
	let checkinListsFailed = false;
	if (connection && project.pretixEventSlug) {
		try {
			const conn = await readTicketingToken(ctx);
			if (conn) checkinLists = await pretixClient({ baseUrl: conn.baseUrl, organizerSlug: conn.organizerSlug, token: conn.token }).checkinLists(project.pretixEventSlug);
		} catch {
			checkinListsFailed = true;
		}
	}
	return { connected: connection !== null, checkinLists, checkinListsFailed };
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
	ticketing: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const id = numericPathId(event.params.id);
		const current = await projectDetail(ctx, id);
		const source = text(form, 'source');
		const count = (key: string) => (text(form, key).trim() === '' ? null : Number(text(form, key)));
		let link: { pretixEventSlug: string | null; pretixCheckinListId: number | null; feePerTicketMinor: number | null; ticketsSold: number | null; checkOuts: number | null };
		if (source === 'pretix') {
			link = { pretixEventSlug: text(form, 'pretix_event_slug').trim() || null, pretixCheckinListId: count('pretix_checkin_list_id'), feePerTicketMinor: null, ticketsSold: null, checkOuts: null };
		} else {
			const fee = text(form, 'fee_per_ticket').trim();
			const feeMinor = fee === '' ? null : parseRupiah(fee);
			if (fee !== '' && feeMinor === null) return fail(400, { error: 'Enter the fee per ticket in rupiah, for example 100000.' });
			link = { pretixEventSlug: null, pretixCheckinListId: null, feePerTicketMinor: feeMinor, ticketsSold: count('tickets_sold'), checkOuts: count('check_outs') };
		}
		const result = await softFail(() =>
			updateProject(ctx, id, { name: current.name, startDate: current.startDate, endDate: current.endDate, notes: current.notes, ...link })
		);
		if (result) return result;
		redirect(303, `/org/${ctx.org.slug}/projects/${id}?saved=1`);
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
	compute: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		await actionForm(event, ctx.session);
		const id = numericPathId(event.params.id);
		const result = await softFail(() => applyManualTicketFigures(ctx, id));
		if ('status' in result) return result;
		redirect(303, `/org/${ctx.org.slug}/projects/${id}?figures=1`);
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
