<script lang="ts">
	import { goto } from '$app/navigation';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import MoneyInput from '#lib/components/ui/MoneyInput.svelte';
	import Select from '#lib/components/ui/FormSelect.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import { fmtMoney, fmtMoment, parseRupiah, rupiahInput } from '#lib/fmt.ts';
	import { submit, unsavedGuard } from '#lib/forms.ts';
	import * as m from '#lib/paraglide/messages.js';
	import EventPicker from './EventPicker.svelte';
	import { datesLabel, pretixErrorText } from './helpers.ts';

	interface PickerEvent { slug: string; name: string; startDate: string | null; endDate: string | null; currency: string; live: boolean; linkedProject: { id: number; name: string } | null }
	interface Props {
		csrfToken: string;
		slug: string;
		project: {
			id: number; startDate: string | null; endDate: string | null; updatedAt: string; syncedAt: string | null;
			pretixEventSlug: string | null; pretixCheckinListId: number | null; pretixCheckinType: 'exit' | 'entry'; feePerTicketMinor: number | null; ticketsSold: number | null; checkOuts: number | null;
			can: { manage: boolean };
		};
		ticketing: { connected: boolean; events: PickerEvent[]; eventsFailure: string | null; chosenEvent: string | null; changing?: boolean; checkinLists: { id: number; name: string }[]; checkinListsFailed: boolean };
		collectedMinor: number | null;
		refundMinor: number | null;
		syncNotice: { paid: number; outs: number } | null;
		syncWarning?: string | null;
		figuresNotice: boolean;
	}
	let { csrfToken, slug, project, ticketing, collectedMinor, refundMinor, syncNotice, syncWarning = null, figuresNotice }: Props = $props();

	const manage = $derived(project.can.manage);
	const linked = $derived(project.pretixEventSlug !== null);
	const hasManual = $derived(project.feePerTicketMinor !== null || project.ticketsSold !== null || project.checkOuts !== null);
	let override = $state<'pick' | 'manual' | null>(null);
	// A saved change (new updatedAt) puts the panel back to its natural state.
	$effect.pre(() => {
		void project.updatedAt;
		override = null;
	});
	const mode = $derived.by((): 'view' | 'summary' | 'pick' | 'manual' => {
		if (!manage) return 'view';
		if (override) return override;
		if (ticketing.chosenEvent || ticketing.changing) return 'pick';
		if (linked) return 'summary';
		return hasManual ? 'manual' : 'pick';
	});

	let pickedSlug = $state('');
	let listId = $state('');
	let scanType = $state<'exit' | 'entry'>('exit');
	$effect.pre(() => {
		pickedSlug = ticketing.chosenEvent ?? project.pretixEventSlug ?? '';
		const lists = ticketing.checkinLists;
		const activeSlug = ticketing.chosenEvent ?? (ticketing.changing ? project.pretixEventSlug : null);
		const sameEvent = !activeSlug || activeSlug === project.pretixEventSlug;
		listId = lists.length === 1 ? String(lists[0]!.id) : sameEvent && project.pretixCheckinListId !== null ? String(project.pretixCheckinListId) : '';
		scanType = sameEvent ? project.pretixCheckinType : 'exit';
	});
	const scanTypeItems = $derived([
		{ value: 'exit', label: m.projects_tix_scan_exit() },
		{ value: 'entry', label: m.projects_tix_scan_entry() }
	]);

	let fee = $state('');
	let tickets = $state('');
	let outs = $state('');
	$effect.pre(() => {
		fee = project.feePerTicketMinor === null ? '' : rupiahInput(project.feePerTicketMinor);
		tickets = project.ticketsSold === null ? '' : String(project.ticketsSold);
		outs = project.checkOuts === null ? '' : String(project.checkOuts);
	});
	// A number input binds a number (or null when empty), so normalise to text first.
	const count = (value: unknown) => { const text = String(value ?? '').trim(); return /^\d{1,9}$/.test(text) ? Number(text) : null; };
	const preview = $derived.by(() => {
		const feeMinor = parseRupiah(fee);
		const sold = count(tickets);
		if (feeMinor === null || feeMinor < 0 || sold === null) return null;
		const out = count(outs) ?? 0;
		return { collected: feeMinor * sold, refund: feeMinor * out, forfeited: feeMinor * (sold - out) };
	});

	const event = $derived(ticketing.events.find((e) => e.slug === project.pretixEventSlug) ?? null);
	const listName = $derived(project.pretixCheckinListId === null ? null : (ticketing.checkinLists.find((l) => l.id === project.pretixCheckinListId)?.name ?? `#${project.pretixCheckinListId}`));
	const datesDiffer = $derived(event !== null && (event.startDate !== project.startDate || event.endDate !== project.endDate));
	const forfeitedMinor = $derived(collectedMinor !== null && refundMinor !== null ? collectedMinor - refundMinor : null);
	const moneySigned = (minor: number | null, dir: 'in' | 'out' | 'net') => {
		if (minor === null) return '—';
		if (minor === 0) return fmtMoney(0);
		if (dir === 'in') return `+${fmtMoney(Math.abs(minor))}`;
		if (dir === 'out') return `-${fmtMoney(Math.abs(minor))}`;
		return minor > 0 ? `+${fmtMoney(minor)}` : fmtMoney(minor);
	};
	const stats = $derived([
		...(project.pretixEventSlug ? [{ key: 'paid', label: m.projects_tix_stat_paid(), value: project.ticketsSold === null ? '—' : String(project.ticketsSold), tone: '' }, { key: 'outs', label: m.projects_tix_stat_outs(), value: project.checkOuts === null ? '—' : String(project.checkOuts), tone: '' }] : [
			{ key: 'paid', label: m.projects_ticketing_tickets_sold(), value: project.ticketsSold === null ? '—' : String(project.ticketsSold), tone: '' }, { key: 'outs', label: m.projects_ticketing_check_outs(), value: project.checkOuts === null ? '—' : String(project.checkOuts), tone: '' }
		]),
		{ key: 'collected', label: m.projects_tix_stat_collected(), value: moneySigned(collectedMinor, 'in'), tone: collectedMinor ? 'in' : '' },
		{ key: 'refund', label: m.projects_tix_stat_refund(), value: moneySigned(refundMinor, 'out'), tone: refundMinor ? 'out' : '' },
		{ key: 'forfeited', label: m.projects_tix_stat_forfeited(), value: moneySigned(forfeitedMinor, 'net'), tone: forfeitedMinor ? (forfeitedMinor > 0 ? 'in' : 'out') : '' }
	]);
	const pickable = $derived(ticketing.events.filter((e) => e.currency.toUpperCase() === 'IDR' && (e.linkedProject === null || e.linkedProject.id === project.id)));
	const pickError = $derived(ticketing.eventsFailure ? pretixErrorText(ticketing.eventsFailure) : null);
	const activeEventSlug = $derived(ticketing.chosenEvent ?? (ticketing.changing && linked ? project.pretixEventSlug : null));
	const choose = (value: string) => goto(`?event=${encodeURIComponent(value)}`, { replace: true, reset: false });
</script>

{#snippet statGrid()}
	<dl class="tix-stats" data-ticket-figures>
		{#each stats as stat (stat.key)}<div data-stat={stat.key} data-tone={stat.tone || undefined}><dt>{stat.label}</dt><dd>{stat.value}</dd></div>{/each}
	</dl>
{/snippet}

<section class="panel" aria-labelledby="ticketing-heading" data-ticketing-panel>
	<div class="panel__head">
		<Icon name="receipt" size={16} />
		<h2 id="ticketing-heading">{m.projects_ticketing_heading()}</h2>
		{#if mode === 'summary'}
			<div class="tix-head-actions">
				<Button type="button" variant="ghost" size="sm" onclick={() => void goto('?change=1', { replace: true, reset: false })} data-change-event>{m.projects_tix_change_event()}</Button>
				<form method="POST" action="?/sync" use:submit>
					<input type="hidden" name="csrf_token" value={csrfToken} />
					<Button type="submit" variant="default" size="sm" disabled={project.pretixCheckinListId === null}><Icon name="refresh" size={14} />{m.projects_ticketing_sync()}</Button>
				</form>
			</div>
		{/if}
	</div>
	<div class="panel__body stack tix-body">
		{#if syncNotice}<Notice tone="success">{m.projects_ticketing_synced_notice({ paid: syncNotice.paid, outs: syncNotice.outs })}</Notice>{/if}
		{#if syncWarning}<Notice tone="warning"><span data-auto-sync-warning>{m.projects_ticketing_auto_sync_warning({ reason: pretixErrorText(syncWarning) ?? m.projects_ticketing_auto_sync_failed_reason() })}</span></Notice>{/if}
		{#if figuresNotice}<Notice tone="success">{m.projects_ticketing_figures_notice()}</Notice>{/if}

		{#if mode === 'view'}
			<div class="stack" data-ticketing-readonly>
				{#if !linked && !hasManual}<p class="muted" data-ticketing-none>{m.projects_tix_none_viewer()}</p>{/if}
				{#if linked}
					<p><strong>{project.pretixEventSlug}</strong>{#if listName} · {m.projects_ticketing_checkin_list()}: {listName}{/if}</p>
				{/if}
				{#if linked || hasManual}
					<p class="hint" data-synced-at>{project.syncedAt ? m.projects_ticketing_last_synced({ at: fmtMoment(project.syncedAt) }) : m.projects_ticketing_never_synced()}</p>
					{#if project.feePerTicketMinor !== null}<p class="hint">{m.projects_ticketing_fee()}: {fmtMoney(project.feePerTicketMinor)}</p>{/if}
					{@render statGrid()}
				{/if}
			</div>

		{:else if mode === 'summary'}
			<div class="tix-meta">
				<div class="tix-title-row">
					<strong data-event-name>{event?.name ?? project.pretixEventSlug}</strong>
					{#if event && !event.live}<span class="badge badge--muted">{m.projects_event_draft()}</span>{/if}
				</div>
				<p class="hint tix-meta-line">
					{#if event || project.startDate || project.endDate}
						<span>{event ? datesLabel(event.startDate, event.endDate) : datesLabel(project.startDate, project.endDate)}{#if datesDiffer} · <span data-dates-differ>{m.projects_tix_dates_differ()}</span>{/if}</span>
					{/if}
					{#if project.pretixCheckinListId !== null}
						<span data-checkin-list>{m.projects_ticketing_checkin_list()}: <strong>{listName}</strong>{#if project.pretixCheckinType === 'entry'} ({m.projects_tix_scan_entry_badge()}){/if}</span>
					{/if}
					<span data-synced-at>{project.syncedAt ? m.projects_ticketing_last_synced({ at: fmtMoment(project.syncedAt) }) : m.projects_ticketing_never_synced()}</span>
				</p>
			</div>
			{#if ticketing.eventsFailure}<Notice tone="warning">{m.projects_events_failed()} {pickError}</Notice>{/if}
			{#if project.pretixCheckinListId === null}
				<form method="POST" action="?/linkEvent" class="form form--inline" use:submit>
					<input type="hidden" name="csrf_token" value={csrfToken} />
					<input type="hidden" name="event_slug" value={project.pretixEventSlug} />
					<div class="field">
						<Label for="summary-list">{m.projects_ticketing_checkin_list()}</Label>
						{#if ticketing.checkinLists.length > 0}
							<Select id="summary-list" name="pretix_checkin_list_id" required placeholder={m.projects_ticketing_choose_list()} items={ticketing.checkinLists.map((l) => ({ value: String(l.id), label: l.name }))} bind:value={listId} />
						{:else}
							<p class="hint" data-lists-failed>{ticketing.checkinListsFailed ? m.projects_ticketing_lists_failed() : m.projects_tix_no_lists()}</p>
						{/if}
					</div>
					{#if ticketing.checkinLists.length > 0}
						<div class="field">
							<Label for="summary-scan-type">{m.projects_tix_scan_label()}</Label>
							<Select id="summary-scan-type" name="pretix_checkin_type" items={scanTypeItems} bind:value={scanType} />
						</div>
						<Button type="submit" variant="outline">{m.projects_tix_list_save()}</Button>
					{/if}
				</form>
				<p class="hint">{m.projects_tix_need_list()}</p>
			{/if}
			{@render statGrid()}

		{:else if mode === 'pick'}
			{#if !ticketing.connected}
				<div data-no-connection>
					<Notice tone="info">{m.projects_tix_no_connection()} <a href="/org/{slug}/settings/ticketing">{m.projects_tix_connect_button()}</a></Notice>
				</div>
			{:else if ticketing.eventsFailure}
				<Notice tone="warning"><span data-events-failed>{m.projects_events_failed()} {pickError}</span></Notice>
			{:else}
				<form method="GET" action="" class="form" data-event-form>
					<div class="field">
						<Label for="event-picker">{m.projects_tix_event_label()}</Label>
						<EventPicker id="event-picker" name="event" events={ticketing.events} projectId={project.id} bind:value={pickedSlug} onpick={choose} />
						{#if pickable.length === 0}<p class="hint">{m.projects_tix_no_pickable()}</p>{/if}
					</div>
					<noscript><Button type="submit" variant="outline">{m.projects_tix_pick_submit()}</Button></noscript>
				</form>
				{#if activeEventSlug}
					<form method="POST" action="?/linkEvent" class="form" use:submit>
						<input type="hidden" name="csrf_token" value={csrfToken} />
						<input type="hidden" name="event_slug" value={activeEventSlug} />
						<div class="field">
							<Label for="link-list">{m.projects_ticketing_checkin_list()}</Label>
							{#if ticketing.checkinLists.length > 0}
								<Select id="link-list" name="pretix_checkin_list_id" placeholder={m.projects_ticketing_choose_list()} items={ticketing.checkinLists.map((l) => ({ value: String(l.id), label: l.name }))} bind:value={listId} />
							{:else}
								<p class="hint" data-lists-failed>{ticketing.checkinListsFailed ? m.projects_ticketing_lists_failed() : m.projects_tix_no_lists()}</p>
							{/if}
						</div>
						<div class="field">
							<Label for="link-scan-type">{m.projects_tix_scan_label()}</Label>
							<Select id="link-scan-type" name="pretix_checkin_type" items={scanTypeItems} bind:value={scanType} />
							<p class="hint">{m.projects_tix_scan_hint()}</p>
						</div>
						<div class="form-actions"><Button type="submit" variant="default"><Icon name="check" size={16} />{m.projects_tix_link_submit()}</Button></div>
					</form>
				{/if}
			{/if}
			<p class="tix-links">
				<Button type="button" variant="link" size="sm" class="h-auto px-0" onclick={() => (override = 'manual')} data-manual-link>{m.projects_tix_manual_link()}</Button>
				{#if linked}<Button type="button" variant="ghost" size="sm" onclick={() => {
					override = null;
					if (ticketing.changing || ticketing.chosenEvent) void goto('?', { replace: true, reset: false });
				}}>{m.projects_cancel()}</Button>{/if}
			</p>

		{:else}
			<form method="POST" action="?/manual" class="form" use:submit={linked ? { confirm: m.projects_tix_manual_unlink_confirm(), confirmLabel: m.projects_tix_manual_unlink_confirm_label() } : {}} use:unsavedGuard data-manual-form>
				<input type="hidden" name="csrf_token" value={csrfToken} />
				{#if linked}
					<Notice tone="warning"><span data-manual-unlink-warning>{m.projects_tix_manual_unlink_warning()}</span></Notice>
				{/if}
				<div class="form-grid">
					<div class="field field--wide"><Label for="ticket-fee">{m.projects_ticketing_fee()}</Label><MoneyInput id="ticket-fee" name="fee_per_ticket" bind:value={fee} /></div>
					<div class="field"><Label for="tickets-sold">{m.projects_ticketing_tickets_sold()}</Label><Input id="tickets-sold" name="tickets_sold" type="number" min="0" bind:value={tickets} /></div>
					<div class="field"><Label for="check-outs">{m.projects_ticketing_check_outs()}</Label><Input id="check-outs" name="check_outs" type="number" min="0" bind:value={outs} /></div>
				</div>
				<dl class="tix-stats" data-manual-preview aria-live="polite">
					<div data-tone={preview && preview.collected > 0 ? 'in' : undefined}><dt>{m.projects_tix_stat_collected()}</dt><dd data-preview="collected">{preview ? moneySigned(preview.collected, 'in') : '—'}</dd></div>
					<div data-tone={preview && preview.refund > 0 ? 'out' : undefined}><dt>{m.projects_tix_stat_refund()}</dt><dd data-preview="refund">{preview ? moneySigned(preview.refund, 'out') : '—'}</dd></div>
					<div data-tone={preview && preview.forfeited !== 0 ? (preview.forfeited > 0 ? 'in' : 'out') : undefined}><dt>{m.projects_tix_stat_forfeited()}</dt><dd data-preview="forfeited">{preview ? moneySigned(preview.forfeited, 'net') : '—'}</dd></div>
				</dl>
				<p class="hint">{m.projects_tix_preview_hint()}</p>
				<div class="form-actions">
					<Button type="submit" variant="default"><Icon name="check" size={16} />{m.projects_tix_manual_save()}</Button>
					{#if ticketing.connected}<Button type="button" variant="ghost" onclick={() => (override = 'pick')}>{m.projects_tix_pick_link()}</Button>{/if}
					{#if linked}<Button type="button" variant="ghost" onclick={() => (override = null)}>{m.projects_cancel()}</Button>{/if}
				</div>
			</form>
			<p class="hint" data-synced-at>{project.syncedAt ? m.projects_ticketing_last_synced({ at: fmtMoment(project.syncedAt) }) : m.projects_ticketing_never_synced()}</p>
		{/if}

		{#if manage}<p class="hint" data-cash-hint>{m.projects_ticketing_cash_help()}</p>{/if}
	</div>
</section>

<style>
	.tix-body :global(.notice) { margin-bottom: 0; }
	.tix-head-actions { margin-left: auto; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
	.tix-meta { display: flex; flex-direction: column; gap: 4px; }
	.tix-title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
	.tix-meta-line { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; margin: 0; }
	.tix-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 130px), 1fr)); gap: 12px; margin: 0; }
	.tix-stats > div { padding: 12px 16px; border: 1px solid var(--border); border-radius: var(--radius-control); background: var(--surface-2); min-width: 0; }
	.tix-stats dt { margin: 0; color: var(--text-secondary); font-size: 12px; }
	.tix-stats dd { margin: 4px 0 0; font-weight: 600; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
	.tix-stats > div[data-tone='in'] dd { color: var(--success); }
	.tix-stats > div[data-tone='out'] dd { color: var(--danger); }
	.tix-links { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0; }
	.form-actions { align-items: center; }
</style>
