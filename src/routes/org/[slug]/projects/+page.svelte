<script lang="ts">
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Textarea } from '#lib/components/ui/textarea/index.ts';
	import DatePicker from '#lib/components/ui/DatePicker.svelte';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import Select from '#lib/components/ui/FormSelect.svelte';
	import { datesLabel, pretixErrorText } from '#lib/components/projects/helpers.ts';
	import { fmtMoney } from '#lib/fmt.ts';
	import { submit } from '#lib/forms.ts';
	import { stack } from '#lib/table.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form?: ActionData } = $props();
	const slug = $derived(data.shell.org.slug);
	const preview = $derived(form && 'preview' in form ? form.preview : null);
	const error = $derived(form && 'error' in form ? (pretixErrorText('pretixKind' in form ? (form.pretixKind as string | null) : null) ?? form.error) : null);
	const previewName = $derived(form && 'fromTagName' in form ? (form.fromTagName ?? '') : '');
	let createOpen = $state(false);
	let fromTagOpen = $state(false);
	$effect.pre(() => {
		if (preview) fromTagOpen = true;
	});
	let selectedTag = $state('');
	let startDate = $state('');
	let endDate = $state('');
	const nonIdr = (currency: string) => currency.toUpperCase() !== 'IDR';
	const hasQuickSync = $derived(data.canManage && data.projects.some((p) => p.pretixEventSlug !== null && p.pretixCheckinListId !== null));

	function syncBadge(project: (typeof data.projects)[number]) {
		if (project.pretixEventSlug !== null) {
			if (project.pretixCheckinListId === null) return { tone: 'review', status: 'choose-list', label: m.projects_sync_badge_choose_list() };
			if (project.syncedAt !== null) return { tone: 'approved', status: 'synced', label: m.projects_sync_badge_synced({ count: project.ticketsSold ?? 0 }) };
			return { tone: 'needs', status: 'unsynced', label: m.projects_sync_badge_unsynced() };
		}
		if (project.expectedCollectedMinor !== null || project.ticketsSold !== null) {
			return { tone: 'muted', status: 'manual', label: m.projects_sync_badge_manual() };
		}
		return null;
	}
</script>

<svelte:head><title>{m.projects_title()} · {data.shell.org.name}</title></svelte:head>

<OrgShell {...data.shell} active="projects">
	<PageHead title={m.projects_title()} icon="folder">
		{#snippet actions()}
			{#if data.canManage}
				<Button type="button" variant="default" onclick={() => (createOpen = true)} data-open-create-project>
					<Icon name="plus" size={16} />{m.projects_create_submit()}
				</Button>
				{#if data.tags.length > 0}
					<Button type="button" variant="outline" onclick={() => (fromTagOpen = true)} data-open-from-tag>
						<Icon name="tag" size={16} />{m.projects_from_tag_button()}
					</Button>
				{/if}
			{/if}
		{/snippet}
	</PageHead>
	{#if error}<Notice tone="danger">{error}</Notice>{/if}
	{#if data.syncResult}<Notice tone="success">{m.projects_ticketing_synced_notice({ paid: data.syncResult.paidTicketCount, outs: data.syncResult.checkOutCount })}</Notice>{/if}
	<div class="stack">

		{#if data.projects.length > 0}
			<div class="panel"><!-- svelte-ignore a11y_no_noninteractive_tabindex (Scrollable table needs keyboard access.) -->
				<div class="table-scroll" tabindex="0" role="region" aria-label={m.projects_table_label()}>
					<table class="ledger list-table stack" use:stack data-projects-table>
						<caption class="visually-hidden">{m.projects_table_caption()}</caption>
						<thead><tr>
							<th scope="col">{m.projects_col_name()}</th><th scope="col">{m.projects_col_dates()}</th><th scope="col">{m.projects_col_ticketing()}</th>
							<th scope="col" class="cell--num">{m.projects_money_in()}</th><th scope="col" class="cell--num">{m.projects_money_out()}</th><th scope="col" class="cell--num">{m.projects_net()}</th>
							{#if hasQuickSync}<th scope="col"><span class="visually-hidden">{m.projects_col_actions()}</span></th>{/if}
						</tr></thead>
						<tbody>
							{#each data.projects as project (project.id)}
								{@const badge = syncBadge(project)}
								<tr>
									<td data-label={m.projects_col_name()} class="row-identity"><a href="/org/{slug}/projects/{project.id}">{project.name}</a><span class="cell__sub">{m.projects_purpose_count({ count: project.purposeCount })}</span></td>
									<td data-label={m.projects_col_dates()}>{datesLabel(project.startDate, project.endDate)}</td>
									<td data-label={m.projects_col_ticketing()}>
										{#if badge}
											<span class="badge badge--{badge.tone}" data-sync-status={badge.status}>{badge.label}</span>
										{:else}
											<span class="muted">—</span>
										{/if}
									</td>
									<td data-label={m.projects_money_in()} class="cell--num">{fmtMoney(project.moneyInMinor)}</td>
									<td data-label={m.projects_money_out()} class="cell--num">{fmtMoney(project.moneyOutMinor)}</td>
									<td data-label={m.projects_net()} class="cell--num">{fmtMoney(project.netMinor)}</td>
									{#if hasQuickSync}
										<td class="cell--action">
											{#if project.pretixEventSlug !== null && project.pretixCheckinListId !== null}
												<form method="POST" action="?/sync" class="max-sm:w-full" use:submit>
													<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
													<input type="hidden" name="project_id" value={project.id} />
													<Button type="submit" variant="outline" size="sm" class="min-w-28 max-sm:w-full" aria-label={m.projects_quick_sync_aria({ name: project.name })} data-quick-sync={project.id}>
														<Icon name="refresh" size={14} />{m.projects_quick_sync()}
													</Button>
												</form>
											{/if}
										</td>
									{/if}
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</div>
		{:else}
			<div class="panel"><Empty icon="folder" title={m.projects_empty_title()}><p class="muted">{m.projects_empty_hint()}</p></Empty></div>
		{/if}

		{#if data.canManage && data.pretixEvents}
			<section class="panel" aria-labelledby="pretix-events-heading" data-pretix-events>
				<div class="panel__head"><Icon name="calendar" size={16} /><h2 id="pretix-events-heading">{m.projects_events_heading()}</h2></div>
				{#if data.pretixEvents.failure}
					<div class="panel__body">
						<Notice tone="warning"><span data-events-failed>{m.projects_events_failed()} {pretixErrorText(data.pretixEvents.failure)}</span></Notice>
					</div>
				{:else if data.pretixEvents.events.length === 0}
					<div class="panel__body"><Empty inline icon="calendar" title={m.projects_events_empty()} /></div>
				{:else}
					<div class="panel__body"><p class="hint">{m.projects_events_hint()}</p></div>
					<ul class="rows" aria-label={m.projects_events_list_label()}>
						{#each data.pretixEvents.events as event (event.slug)}
							<li data-event-row={event.slug}>
								<div class="rows__main">
									<strong>{event.name}</strong>
									{#if !event.live}<span class="badge badge--muted">{m.projects_event_draft()}</span>{/if}
									<span class="rows__sub">{datesLabel(event.startDate, event.endDate)}{#if nonIdr(event.currency)} · {m.projects_event_non_idr({ currency: event.currency })}{/if}</span>
								</div>
								<form method="POST" action="?/fromEvent" class="rows__actions" use:submit>
									<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
									<input type="hidden" name="event_slug" value={event.slug} />
									<Button type="submit" variant="outline" size="sm" disabled={nonIdr(event.currency)} aria-label={m.projects_events_make_aria({ name: event.name })}>{m.projects_events_make()}</Button>
								</form>
							</li>
						{/each}
					</ul>
				{/if}
			</section>
		{/if}
	</div>

	{#if data.canManage}
		<Dialog.Root bind:open={createOpen}>
			<Dialog.Content class="sm:max-w-xl" data-create-project-dialog>
				<Dialog.Header>
					<Dialog.Title>{m.projects_new_heading()}</Dialog.Title>
					<Dialog.Description>{m.projects_empty_hint()}</Dialog.Description>
				</Dialog.Header>
				<form method="POST" action="?/create" class="form" use:submit>
					<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
					<div class="form-grid">
						<div class="field field--wide"><Label for="project-name">{m.projects_field_name()}</Label><Input id="project-name" name="name" required maxlength={300} /></div>
						<div class="field"><Label for="project-start">{m.projects_field_start()}</Label><DatePicker id="project-start" name="start_date" clearable bind:value={startDate} /></div>
						<div class="field"><Label for="project-end">{m.projects_field_end()}</Label><DatePicker id="project-end" name="end_date" clearable bind:value={endDate} /></div>
						<div class="field field--wide"><Label for="project-notes">{m.projects_field_notes()}</Label><Textarea id="project-notes" name="notes" rows={3} maxlength={16000} /></div>
					</div>
					<div class="form-actions">
						<Button type="submit" variant="default"><Icon name="plus" size={16} />{m.projects_create_submit()}</Button>
						<Button type="button" variant="ghost" onclick={() => (createOpen = false)}>{m.projects_cancel()}</Button>
					</div>
				</form>
			</Dialog.Content>
		</Dialog.Root>

		{#if data.tags.length > 0}
			<Dialog.Root bind:open={fromTagOpen}>
				<Dialog.Content class="sm:max-w-2xl" data-from-tag-dialog>
					<Dialog.Header>
						<Dialog.Title>{m.projects_from_tag_heading()}</Dialog.Title>
						<Dialog.Description>{m.projects_from_tag_hint()}</Dialog.Description>
					</Dialog.Header>
					<div class="stack">
						<form method="POST" action="?/fromTagPreview" class="form" use:submit data-from-tag-step="1">
							<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
							<div class="form-grid">
								<div class="field">
									<Label for="from-tag-tag">{m.projects_from_tag_tag()}</Label>
									<Select id="from-tag-tag" name="tag_id" required placeholder={m.projects_from_tag_pick()} items={data.tags.map((tag) => ({ value: String(tag.id), label: m.projects_from_tag_option({ name: tag.name, count: tag.transactionCount }) }))} bind:value={selectedTag} />
								</div>
								<div class="field"><Label for="from-tag-name">{m.projects_field_name()}</Label><Input id="from-tag-name" name="name" required maxlength={300} /></div>
							</div>
							<div class="form-actions">
								<Button type="submit" variant="outline">{m.projects_from_tag_preview_submit()}</Button>
								<Button type="button" variant="ghost" onclick={() => (fromTagOpen = false)}>{m.projects_cancel()}</Button>
							</div>
						</form>

						{#if preview}
							<div class="from-tag-preview stack" data-from-tag-step="2">
								<h3>{m.projects_from_tag_preview_heading({ name: previewName })}</h3>
								{#if preview.lines.length === 0}
									<p class="muted">{m.projects_from_tag_empty({ tag: preview.tag.name })}</p>
								{:else}
									<p>{m.projects_from_tag_intro({ tag: preview.tag.name, name: previewName })}</p>
									<!-- svelte-ignore a11y_no_noninteractive_tabindex (Scrollable table needs keyboard access.) -->
									<div class="table-scroll from-tag-scroll" tabindex="0" role="region" aria-label={m.projects_from_tag_table_label()}>
										<table class="ledger stack from-tag-table" use:stack>
											<thead><tr>
												<th scope="col">{m.projects_col_purpose()}</th><th scope="col" class="cell--num">{m.projects_from_tag_col_tagged()}</th>
												<th scope="col" class="cell--num">{m.projects_from_tag_col_untagged()}</th><th scope="col">{m.projects_from_tag_col_result()}</th>
											</tr></thead>
											<tbody>
												{#each preview.lines as line (line.purposeId)}
													<tr data-will-move={line.willMove}>
														<td data-label={m.projects_col_purpose()} class="row-identity"><a href="/org/{slug}/purposes/{line.purposeId}">{line.name}</a><span class="cell__sub">{line.kind === 'income' ? m.projects_kind_income() : m.projects_kind_expense()}</span></td>
														<td data-label={m.projects_from_tag_col_tagged()} class="cell--num">{fmtMoney(line.taggedMinor)}</td>
														<td data-label={m.projects_from_tag_col_untagged()} class="cell--num">{fmtMoney(line.untaggedMinor)}</td>
														<td data-label={m.projects_from_tag_col_result()}>{line.willMove ? m.projects_from_tag_will_move() : m.projects_from_tag_will_skip({ project: line.currentProjectName ?? '' })}</td>
													</tr>
												{/each}
											</tbody>
										</table>
									</div>
								{/if}
								{#if preview.moveCount > 0}
									<form method="POST" action="?/fromTagConfirm" class="form" use:submit>
										<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
										<input type="hidden" name="tag_id" value={preview.tag.id} />
										<input type="hidden" name="name" value={previewName} />
										<div class="form-actions"><Button type="submit" variant="default"><Icon name="check" size={16} />{m.projects_from_tag_confirm({ count: preview.moveCount })}</Button></div>
									</form>
								{:else if preview.lines.length > 0}
									<p class="muted">{m.projects_from_tag_nothing()}</p>
								{/if}
							</div>
						{/if}
					</div>
				</Dialog.Content>
			</Dialog.Root>
		{/if}
	{/if}
</OrgShell>

<style>
	.cell--action { text-align: right; vertical-align: middle; white-space: nowrap; }
	.from-tag-preview { min-width: 0; }
	.from-tag-scroll { min-width: 0; border: 1px solid var(--border); border-radius: var(--radius-control); }
	.from-tag-table { min-width: 0; }
</style>
