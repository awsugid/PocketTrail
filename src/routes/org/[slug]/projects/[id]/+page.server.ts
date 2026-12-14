import { isHttpError, redirect } from '@sveltejs/kit';
import { requireOrg, actionForm, numericPathId, txnShell } from '#lib/server/txns.ts';
import {
	applyManualTicketFigures, applyProjectAutoAllocation, createProjectPurpose, deleteProject, linkProjectToEvent,
	linkProjectTransaction, listCheckinLists, listLinkableTransactions, listPretixEvents, projectDetail,
	projectPoolSummary, setPurposeProject, syncProjectFromPretix, ticketingConnection, unlinkProjectTransaction,
	updateProject, updateProjectPurposeExpected
} from '#lib/server/projects.ts';
import { parseRupiah } from '#lib/fmt.ts';
import { purposesWithoutProject } from '#lib/server/projects/links.ts';
import { projectFailure, softFail } from '#lib/server/projects/web.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const ctx = await requireOrg(event, event.params.slug, 'ViewTransactions');
	const project = await projectDetail(ctx, numericPathId(event.params.id));
	const chosenEvent = event.url.searchParams.get('event');
	const changing = event.url.searchParams.get('change') === '1';
	const ticketing = await ticketingState(ctx, project, chosenEvent, changing);
	const line = (role: 'collected' | 'refund') => {
		const found = project.purposes.find((p) => p.ticketRole === role && p.expectedMinor !== null);
		return found ? { purposeId: found.purposeId, expectedMinor: found.expectedMinor, recordedMinor: found.recordedMinor, differenceMinor: found.differenceMinor } : null;
	};
	const canPool = project.can.manage && ctx.can('DocumentTransactions');
	const pool = await projectPoolSummary(ctx, project.id);
	const linkableTxns = canPool ? await listLinkableTransactions(ctx, project.id) : [];
	const allocatedParam = event.url.searchParams.get('allocated');
	return {
		shell: await txnShell(ctx),
		project,
		ticketing,
		pool,
		linkableTxns,
		canPool,
		allocatedNotice: allocatedParam ? { allocations: Number(allocatedParam), transactions: Number(event.url.searchParams.get('allocated_txns') ?? 0) } : null,
		amountSaved: event.url.searchParams.get('amount_saved') === '1',
		commitmentCheck: { collected: line('collected'), refund: line('refund') },
		syncResult: event.url.searchParams.get('synced') === '1' ? { paidTicketCount: Number(event.url.searchParams.get('paid') ?? 0), checkOutCount: Number(event.url.searchParams.get('outs') ?? 0) } : null,
		syncWarning: event.url.searchParams.get('sync_warn'),
		figuresApplied: event.url.searchParams.get('figures') === '1',
		availablePurposes: project.can.manage ? await purposesWithoutProject(ctx) : [],
		canCreatePurpose: project.can.manage && ctx.can('ManagePurposes'),
		moved: event.url.searchParams.get('moved'),
		skipped: event.url.searchParams.get('skipped'),
		saved: event.url.searchParams.get('saved') === '1'
	};
};

/** Pretix events and check-in lists; ManageProjects only.
 * Only hits Pretix when opening the picker (`change=1` or `?event=...`), when no event is linked yet,
 * or directly for check-in lists when an event is linked without a check-in list. Never blocks summary load. */
async function ticketingState(
	ctx: Awaited<ReturnType<typeof requireOrg>>,
	project: { pretixEventSlug: string | null; pretixCheckinListId: number | null },
	chosenEvent: string | null,
	changing: boolean
) {
	const none = { connected: false, events: [] as Awaited<ReturnType<typeof listPretixEvents>>['events'], eventsFailure: null as string | null, chosenEvent: null as string | null, changing: false, checkinLists: [] as { id: number; name: string }[], checkinListsFailed: false };
	if (!ctx.can('ManageProjects')) return none;
	if (!(await ticketingConnection(ctx))) return none;
	const needEvents = !project.pretixEventSlug || changing || chosenEvent !== null;
	const pretix = needEvents ? await listPretixEvents(ctx) : null;
	if (pretix && !pretix.connected) return none;
	const listFor = chosenEvent ?? (project.pretixEventSlug && (project.pretixCheckinListId === null || changing) ? project.pretixEventSlug : null);
	let checkinLists: { id: number; name: string }[] = [];
	let checkinListsFailed = false;
	if (listFor) {
		if (pretix?.failure) {
			checkinListsFailed = true;
		} else {
			const lists = await listCheckinLists(ctx, listFor);
			if (lists === null) checkinListsFailed = true;
			else checkinLists = lists;
		}
	}
	return {
		connected: true,
		events: pretix?.events ?? [],
		eventsFailure: (pretix?.failure as string | null) ?? null,
		chosenEvent,
		changing,
		checkinLists,
		checkinListsFailed
	};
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
	// Links the project to a Pretix event and one of its check-in lists (also used to change only the list), syncing best-effort when a list is picked.
	linkEvent: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const id = numericPathId(event.params.id);
		const list = text(form, 'pretix_checkin_list_id').trim();
		const outcome = await softFail(() => linkProjectToEvent(ctx, id, text(form, 'event_slug').trim(), list === '' ? null : Number(list)));
		if (outcome && !('synced' in outcome)) return outcome;
		const params = new URLSearchParams({ saved: '1' });
		if (outcome?.synced) {
			params.set('synced', '1');
			params.set('paid', String(outcome.synced.paidTicketCount));
			params.set('outs', String(outcome.synced.checkOutCount));
		} else if (outcome && outcome.syncFailureKind !== null) {
			params.set('sync_warn', outcome.syncFailureKind);
		}
		redirect(303, `/org/${ctx.org.slug}/projects/${id}?${params.toString()}`);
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
		if (fee !== '' && feeMinor === null) return projectFailure(400, 'Enter the fee per ticket in rupiah, for example 100000.');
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
			if (isHttpError(cause) && (cause.status === 400 || cause.status === 502)) return projectFailure(cause.status, cause.body.message, cause.body.pretixKind ?? null);
			throw cause;
		}
	},
	delete: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		await actionForm(event, ctx.session);
		await deleteProject(ctx, numericPathId(event.params.id));
		redirect(303, `/org/${ctx.org.slug}/projects`);
	},
	createPurpose: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const id = numericPathId(event.params.id);
		const rawAmount = text(form, 'expected_amount').trim();
		const expectedMinor = rawAmount === '' ? null : parseRupiah(rawAmount);
		if (rawAmount !== '' && (expectedMinor === null || expectedMinor <= 0)) {
			return projectFailure(400, 'Expected amount must be a positive IDR figure.');
		}
		const created = await softFail(() => createProjectPurpose(ctx, id, { name: text(form, 'name'), kind: text(form, 'kind'), expectedMinor }));
		if (typeof created !== 'number') return created;
		redirect(303, `/org/${ctx.org.slug}/projects/${id}`);
	},
	setExpected: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const id = numericPathId(event.params.id);
		const purposeId = Number(text(form, 'purpose_id'));
		const rawAmount = text(form, 'expected_amount').trim();
		const expectedMinor = rawAmount === '' ? null : parseRupiah(rawAmount);
		if (rawAmount !== '' && (expectedMinor === null || expectedMinor <= 0)) {
			return projectFailure(400, 'Expected amount must be a positive IDR figure.');
		}
		const result = await softFail(() => updateProjectPurposeExpected(ctx, id, purposeId, expectedMinor));
		if (result) return result;
		redirect(303, `/org/${ctx.org.slug}/projects/${id}?amount_saved=1`);
	},
	linkTransaction: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const id = numericPathId(event.params.id);
		const txnId = Number(text(form, 'transaction_id'));
		const rawAmount = text(form, 'amount').trim();
		const amountMinor = rawAmount === '' ? null : parseRupiah(rawAmount);
		if (rawAmount !== '' && (amountMinor === null || amountMinor <= 0)) {
			return projectFailure(400, 'Amount must be a positive IDR figure.');
		}
		const result = await softFail(() => linkProjectTransaction(ctx, id, txnId, amountMinor));
		if (result) return result;
		redirect(303, `/org/${ctx.org.slug}/projects/${id}`);
	},
	unlinkTransaction: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const id = numericPathId(event.params.id);
		const result = await softFail(() => unlinkProjectTransaction(ctx, id, Number(text(form, 'transaction_id'))));
		if (result) return result;
		redirect(303, `/org/${ctx.org.slug}/projects/${id}`);
	},
	autoAllocate: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const id = numericPathId(event.params.id);
		const kind = text(form, 'kind') === 'income' ? 'income' : 'expense';
		const mode = text(form, 'mode') === 'exact' ? 'exact' : 'reconcile';
		const outcome = await softFail(() => applyProjectAutoAllocation(ctx, id, kind, mode));
		if (outcome && !('allocationsCreated' in outcome)) return outcome;
		redirect(303, `/org/${ctx.org.slug}/projects/${id}?allocated=${outcome?.allocationsCreated ?? 0}&allocated_txns=${outcome?.transactionsUpdated ?? 0}`);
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
