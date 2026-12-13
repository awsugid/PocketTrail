<script lang="ts">
	const pretixErrors = {
		unauthorized: () => m.projects_ticketing_error_unauthorized(),
		forbidden: () => m.projects_ticketing_error_forbidden(),
		not_found: () => m.projects_ticketing_error_not_found(),
		rate_limited: () => m.projects_ticketing_error_rate_limited(),
		bad_response: () => m.projects_ticketing_error_bad_response(),
		network: () => m.projects_ticketing_error_network(),
		currency: () => m.projects_ticketing_error_currency()
	} as const;
	function pretixError(f: object): string | null {
		const kind = 'pretixKind' in f ? (f.pretixKind as keyof typeof pretixErrors | null) : null;
		return kind && kind in pretixErrors ? pretixErrors[kind]() : null;
	}
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Textarea } from '#lib/components/ui/textarea/index.ts';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import MarkdownView from '#lib/components/MarkdownView.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import Select from '#lib/components/ui/FormSelect.svelte';
	import SummaryStrip from '#lib/components/list/SummaryStrip.svelte';
	import { fmtDate, fmtMoment, fmtMoney } from '#lib/fmt.ts';
	import { submit, unsavedGuard } from '#lib/forms.ts';
	import { stack } from '#lib/table.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form?: ActionData } = $props();
	const project = $derived(data.project);
	const slug = $derived(data.shell.org.slug);
	let addPurposeId = $state('');
	let source = $state<'pretix' | 'manual'>('manual');
	let checkinListId = $state('');
	$effect.pre(() => {
		source = project.pretixEventSlug ? 'pretix' : 'manual';
		checkinListId = project.pretixCheckinListId === null ? '' : String(project.pretixCheckinListId);
	});
	const hasExpected = $derived(project.purposes.some((l) => l.expectedMinor !== null));
	const rupiah = (minor: number | null) => (minor === null ? '' : String(minor / 100));
	const check = $derived([
		{ key: 'collected', label: m.projects_check_collected(), line: data.commitmentCheck.collected },
		{ key: 'refund', label: m.projects_check_refund(), line: data.commitmentCheck.refund }
	]);
	const hasTicketFigures = $derived(project.pretixEventSlug !== null || project.feePerTicketMinor !== null || project.ticketsSold !== null || project.checkOuts !== null);
	const dates = $derived(
		project.startDate && project.endDate
			? m.projects_dates_range({ from: fmtDate(project.startDate), to: fmtDate(project.endDate) })
			: project.startDate
				? m.projects_dates_from({ from: fmtDate(project.startDate) })
				: project.endDate
					? m.projects_dates_until({ to: fmtDate(project.endDate) })
					: m.projects_dates_none()
	);
	const cards = $derived([
		{ label: m.projects_money_in(), value: fmtMoney(project.moneyInMinor), tone: 'income' },
		{ label: m.projects_money_out(), value: fmtMoney(project.moneyOutMinor) },
		{ label: m.projects_net(), value: fmtMoney(project.netMinor) }
	]);
</script>

<svelte:head><title>{project.name} · {data.shell.org.name}</title></svelte:head>

<OrgShell {...data.shell} active="projects">
	<PageHead title={project.name} icon="folder" back={{ href: `/org/${slug}/projects`, label: m.projects_title() }}>
		{#snippet meta()}<span data-project-dates>{dates}</span>{/snippet}
	</PageHead>
	{#if form && 'error' in form && form.error}<Notice tone="danger">{pretixError(form) ?? form.error}</Notice>{/if}
	{#if data.saved}<Notice tone="success">{m.projects_saved()}</Notice>{/if}
	{#if data.moved !== null}<Notice tone="success">{m.projects_moved_notice({ moved: Number(data.moved), skipped: Number(data.skipped ?? 0) })}</Notice>{/if}

	{#if project.notes}<MarkdownView source={project.notes} />{/if}
	<SummaryStrip title={m.projects_summary_title()} items={cards} />

	<section class="panel" aria-labelledby="breakdown-heading">
		<div class="panel__head"><Icon name="tag" size={16} /><h2 id="breakdown-heading">{m.projects_breakdown_heading()}</h2></div>
		{#if project.purposes.length > 0}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex (Scrollable table needs keyboard access.) -->
			<div class="table-scroll" tabindex="0" role="region" aria-label={m.projects_breakdown_heading()}>
				<table class="ledger list-table stack" use:stack data-breakdown-table>
					<thead><tr>
						<th scope="col">{m.projects_col_purpose()}</th><th scope="col">{m.projects_col_kind()}</th>{#if hasExpected}<th scope="col" class="cell--num">{m.projects_col_expected()}</th>{/if}<th scope="col" class="cell--num">{m.projects_col_recorded()}</th>{#if hasExpected}<th scope="col" class="cell--num">{m.projects_col_difference()}</th>{/if}
						{#if project.can.manage}<th scope="col"><span class="visually-hidden">{m.projects_col_actions()}</span></th>{/if}
					</tr></thead>
					<tbody>
						{#each project.purposes as line (line.purposeId)}
							<tr>
								<td data-label={m.projects_col_purpose()} class="row-identity"><a href="/org/{slug}/purposes/{line.purposeId}">{line.name}</a></td>
								<td data-label={m.projects_col_kind()}>{line.kind === 'income' ? m.projects_kind_income() : m.projects_kind_expense()}</td>
								{#if hasExpected}<td data-label={m.projects_col_expected()} class="cell--num" data-expected>{line.expectedMinor === null ? '—' : fmtMoney(line.expectedMinor)}</td>{/if}
								<td data-label={m.projects_col_recorded()} class="cell--num">{fmtMoney(line.recordedMinor)}</td>
								{#if hasExpected}<td data-label={m.projects_col_difference()} class="cell--num" data-difference class:diff-off={line.differenceMinor !== null && line.differenceMinor !== 0}>{line.differenceMinor === null ? '—' : fmtMoney(line.differenceMinor)}</td>{/if}
								{#if project.can.manage}
									<td>
										<form method="POST" action="?/removePurpose" use:submit>
											<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
											<input type="hidden" name="purpose_id" value={line.purposeId} />
											<Button class="" type="submit" variant="ghost" size="sm" aria-label={m.projects_remove_aria({ name: line.name })}>{m.projects_remove()}</Button>
										</form>
									</td>
								{/if}
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else}
			<Empty icon="tag" title={m.projects_breakdown_empty()} />
		{/if}
	</section>

	{#if hasExpected}
		<section class="panel" aria-labelledby="check-heading" data-commitment-check>
			<div class="panel__head"><Icon name="check" size={16} /><h2 id="check-heading">{m.projects_check_heading()}</h2></div>
			<div class="panel__body">
				<ul class="check-list">
					{#each check as row (row.key)}
						{#if row.line}
							<li data-check={row.key} class:diff-off={row.line.differenceMinor !== 0}>
								<strong>{row.label}</strong>:
								{m.projects_check_line({ expected: fmtMoney(row.line.expectedMinor ?? 0), recorded: fmtMoney(row.line.recordedMinor) })}
								{#if row.line.differenceMinor === 0}<span>{m.projects_check_match()}</span>{:else}<span>{m.projects_check_gap({ difference: fmtMoney(row.line.differenceMinor ?? 0) })}</span>{/if}
							</li>
						{/if}
					{/each}
				</ul>
			</div>
		</section>
	{/if}

	{#if project.can.manage || hasTicketFigures}
		<section class="panel" aria-labelledby="ticketing-heading" data-ticketing-panel>
			<div class="panel__head"><Icon name="tag" size={16} /><h2 id="ticketing-heading">{m.projects_ticketing_heading()}</h2></div>
			<div class="panel__body">
				{#if data.syncResult}<Notice tone="success">{m.projects_ticketing_synced_notice({ paid: data.syncResult.paidTicketCount, outs: data.syncResult.checkOutCount })}</Notice>{/if}
				{#if data.figuresApplied}<Notice tone="success">{m.projects_ticketing_figures_notice()}</Notice>{/if}
				<p data-synced-at>{project.syncedAt ? m.projects_ticketing_last_synced({ at: fmtMoment(project.syncedAt) }) : m.projects_ticketing_never_synced()}</p>
				{#if !project.can.manage}
					<dl class="kv" data-ticketing-readonly>
						{#if project.pretixEventSlug}<dt>{m.projects_ticketing_event_slug()}</dt><dd>{project.pretixEventSlug}</dd>{/if}
						{#if project.feePerTicketMinor !== null}<dt>{m.projects_ticketing_fee()}</dt><dd>{fmtMoney(project.feePerTicketMinor)}</dd>{/if}
						{#if project.ticketsSold !== null}<dt>{m.projects_ticketing_tickets_sold()}</dt><dd>{project.ticketsSold}</dd>{/if}
						{#if project.checkOuts !== null}<dt>{m.projects_ticketing_check_outs()}</dt><dd>{project.checkOuts}</dd>{/if}
					</dl>
				{:else}
					<form method="POST" action="?/ticketing" class="form" use:submit use:unsavedGuard>
						<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
						<fieldset class="field">
							<legend>{m.projects_ticketing_source()}</legend>
							<label><input type="radio" name="source" value="pretix" bind:group={source} /> {m.projects_ticketing_source_pretix()}</label>
							<label><input type="radio" name="source" value="manual" bind:group={source} /> {m.projects_ticketing_source_manual()}</label>
						</fieldset>
						{#if source === 'pretix'}
							{#if !data.ticketing.connected}<Notice tone="warning">{m.projects_ticketing_no_connection()} <a href="/org/{slug}/settings/ticketing">{m.projects_ticketing_connect_link()}</a></Notice>{/if}
							<div class="field"><Label for="pretix-event">{m.projects_ticketing_event_slug()}</Label><Input class="" id="pretix-event" name="pretix_event_slug" maxlength={100} value={project.pretixEventSlug ?? ''} /></div>
							<div class="field">
								<Label for="pretix-list">{m.projects_ticketing_checkin_list()}</Label>
								{#if data.ticketing.checkinLists.length > 0}
									<Select id="pretix-list" name="pretix_checkin_list_id" placeholder={m.projects_ticketing_choose_list()} items={data.ticketing.checkinLists.map((l) => ({ value: String(l.id), label: `${l.name} (#${l.id})` }))} bind:value={checkinListId} />
								{:else}
									<Input class="" id="pretix-list" name="pretix_checkin_list_id" type="number" min="1" inputmode="numeric" value={project.pretixCheckinListId ?? ''} />
									{#if data.ticketing.checkinListsFailed}<p class="muted" data-lists-failed>{m.projects_ticketing_lists_failed()}</p>{/if}
								{/if}
							</div>
						{:else}
							<div class="field"><Label for="ticket-fee">{m.projects_ticketing_fee()}</Label><Input class="" id="ticket-fee" name="fee_per_ticket" inputmode="decimal" value={rupiah(project.feePerTicketMinor)} /></div>
							<div class="field"><Label for="tickets-sold">{m.projects_ticketing_tickets_sold()}</Label><Input class="" id="tickets-sold" name="tickets_sold" type="number" min="0" value={project.ticketsSold ?? ''} /></div>
							<div class="field"><Label for="check-outs">{m.projects_ticketing_check_outs()}</Label><Input class="" id="check-outs" name="check_outs" type="number" min="0" value={project.checkOuts ?? ''} /></div>
						{/if}
						<Button class="" type="submit" variant="default"><Icon name="check" size={16} />{m.projects_ticketing_save()}</Button>
					</form>
					<div class="ticket-actions">
						{#if project.pretixEventSlug && project.pretixCheckinListId !== null}
							<form method="POST" action="?/sync" use:submit>
								<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
								<Button class="" type="submit" variant="outline" disabled={!data.ticketing.connected}>{m.projects_ticketing_sync()}</Button>
							</form>
						{/if}
						{#if project.feePerTicketMinor !== null && project.ticketsSold !== null}
							<form method="POST" action="?/compute" use:submit>
								<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
								<Button class="" type="submit" variant="outline">{m.projects_ticketing_compute()}</Button>
							</form>
						{/if}
					</div>
					<p class="muted">{m.projects_ticketing_cash_help()}</p>
				{/if}
			</div>
		</section>
	{/if}

	{#if project.can.manage}
		<section class="panel" aria-labelledby="add-purpose-heading">
			<div class="panel__head"><Icon name="plus" size={16} /><h2 id="add-purpose-heading">{m.projects_add_heading()}</h2></div>
			<div class="panel__body">
				{#if data.availablePurposes.length === 0}
					<p class="muted">{m.projects_add_none()}</p>
				{:else}
					<form method="POST" action="?/addPurpose" class="form form--inline" use:submit>
						<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
						<div class="field"><Label for="add-purpose">{m.projects_col_purpose()}</Label>
							<Select id="add-purpose" name="purpose_id" required placeholder={m.projects_add_choose()} items={data.availablePurposes.map((p) => ({ value: String(p.id), label: `${p.name} (${p.kind === 'income' ? m.projects_kind_income() : m.projects_kind_expense()})` }))} bind:value={addPurposeId} /></div>
						<Button class="" type="submit" variant="default"><Icon name="plus" size={16} />{m.projects_add_submit()}</Button>
					</form>
				{/if}
			</div>
		</section>

		<section class="panel" aria-labelledby="edit-project-heading">
			<div class="panel__head"><Icon name="pencil" size={16} /><h2 id="edit-project-heading">{m.projects_edit_heading()}</h2></div>
			<div class="panel__body">
				<form method="POST" action="?/update" class="form" use:submit use:unsavedGuard>
					<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
					<div class="field"><Label for="edit-name">{m.projects_field_name()}</Label><Input class="" id="edit-name" name="name" required maxlength={300} value={project.name} /></div>
					<div class="field"><Label for="edit-start">{m.projects_field_start()}</Label><Input class="" id="edit-start" name="start_date" type="date" value={project.startDate ?? ''} /></div>
					<div class="field"><Label for="edit-end">{m.projects_field_end()}</Label><Input class="" id="edit-end" name="end_date" type="date" value={project.endDate ?? ''} /></div>
					<div class="field"><Label for="edit-notes">{m.projects_field_notes()}</Label><Textarea id="edit-notes" name="notes" rows={4} maxlength={16000} value={project.notes} /></div>
					<Button class="" type="submit" variant="default"><Icon name="check" size={16} />{m.projects_edit_save()}</Button>
				</form>
			</div>
		</section>

		<section class="panel" aria-labelledby="delete-project-heading">
			<div class="panel__head"><Icon name="trash" size={16} /><h2 id="delete-project-heading">{m.projects_delete_heading()}</h2></div>
			<div class="panel__body">
				<p class="muted">{m.projects_delete_warning()}</p>
				<form method="POST" action="?/delete" use:submit={{ confirm: m.projects_delete_confirm_text({ name: project.name }), confirmLabel: m.projects_delete_confirm() }}>
					<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
					<Button class="" type="submit" variant="outline"><Icon name="trash" size={16} />{m.projects_delete_submit()}</Button>
				</form>
			</div>
		</section>
	{/if}
</OrgShell>

<style>
	.diff-off { color: var(--danger); font-weight: 600; }
	.check-list { list-style: none; padding: 0; margin: 0; display: grid; gap: 8px; }
	.ticket-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 12px; }
</style>
