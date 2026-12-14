<script lang="ts">
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Textarea } from '#lib/components/ui/textarea/index.ts';
	import DatePicker from '#lib/components/ui/DatePicker.svelte';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import MarkdownView from '#lib/components/MarkdownView.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import Select from '#lib/components/ui/FormSelect.svelte';
	import TicketingPanel from '#lib/components/projects/TicketingPanel.svelte';
	import { datesLabel, pretixErrorText } from '#lib/components/projects/helpers.ts';
	import { fmtMoney } from '#lib/fmt.ts';
	import { submit } from '#lib/forms.ts';
	import { stack } from '#lib/table.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form?: ActionData } = $props();
	const project = $derived(data.project);
	const slug = $derived(data.shell.org.slug);
	let addPurposeId = $state('');
	let editOpen = $state(false);
	// A saved change (new updatedAt) closes the edit dialog.
	$effect.pre(() => {
		void project.updatedAt;
		editOpen = false;
	});
	let startDate = $state('');
	let endDate = $state('');
	$effect.pre(() => {
		startDate = project.startDate ?? '';
		endDate = project.endDate ?? '';
	});
	const hasExpected = $derived(project.purposes.some((l) => l.expectedMinor !== null));
	const errorText = $derived(form && 'error' in form && form.error ? (pretixErrorText('pretixKind' in form ? (form.pretixKind as string | null) : null) ?? form.error) : null);
	const cards = $derived([
		{ key: 'in', label: m.projects_money_in(), value: fmtMoney(project.moneyInMinor), tone: 'income' },
		{ key: 'out', label: m.projects_money_out(), value: fmtMoney(project.moneyOutMinor), tone: '' },
		{ key: 'net', label: m.projects_net(), value: fmtMoney(project.netMinor), tone: project.netMinor < 0 ? 'negative' : '' }
	]);
</script>

<svelte:head><title>{project.name} · {data.shell.org.name}</title></svelte:head>

<OrgShell {...data.shell} active="projects">
	<PageHead title={project.name} icon="folder" back={{ href: `/org/${slug}/projects`, label: m.projects_title() }}>
		{#snippet meta()}<span data-project-dates>{datesLabel(project.startDate, project.endDate)}</span>{/snippet}
		{#snippet actions()}
			{#if project.can.manage}
				<Button type="button" variant="outline" size="sm" onclick={() => (editOpen = true)}><Icon name="pencil" size={14} />{m.projects_edit_heading()}</Button>
				<form method="POST" action="?/delete" use:submit={{ confirm: m.projects_delete_confirm_text({ name: project.name }), confirmLabel: m.projects_delete_confirm() }}>
					<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
					<Button type="submit" variant="destructive" size="sm"><Icon name="trash" size={14} />{m.projects_delete_submit()}</Button>
				</form>
			{/if}
		{/snippet}
	</PageHead>

	<div class="stack">
		{#if errorText}<Notice tone="danger">{errorText}</Notice>{/if}
		{#if data.saved}<Notice tone="success">{m.projects_saved()}</Notice>{/if}
		{#if data.moved !== null}<Notice tone="success">{m.projects_moved_notice({ moved: Number(data.moved), skipped: Number(data.skipped ?? 0) })}</Notice>{/if}

		{#if project.notes}<MarkdownView source={project.notes} />{/if}

		<dl class="stat-cards" aria-label={m.projects_summary_title()} data-project-stats>
			{#each cards as card (card.key)}<div data-tone={card.tone}><dt>{card.label}</dt><dd>{card.value}</dd></div>{/each}
		</dl>

		<section class="panel" aria-labelledby="breakdown-heading">
			<div class="panel__head"><Icon name="ledger" size={16} /><h2 id="breakdown-heading">{m.projects_breakdown_heading()}</h2></div>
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
										<td class="cell--action">
											<form method="POST" action="?/removePurpose" use:submit={{ confirm: m.projects_remove_confirm_text({ name: line.name }), confirmLabel: m.projects_remove() }}>
												<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
												<input type="hidden" name="purpose_id" value={line.purposeId} />
												<Button type="submit" variant="destructive" size="sm" aria-label={m.projects_remove_aria({ name: line.name })}>{m.projects_remove()}</Button>
											</form>
										</td>
									{/if}
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{:else}
				<Empty icon="ledger" title={m.projects_breakdown_empty()} />
			{/if}
		</section>

		<TicketingPanel
				csrfToken={data.shell.csrfToken}
				{slug}
				{project}
				ticketing={data.ticketing}
				collectedMinor={data.commitmentCheck.collected?.expectedMinor ?? null}
				refundMinor={data.commitmentCheck.refund?.expectedMinor ?? null}
				syncNotice={data.syncResult ? { paid: data.syncResult.paidTicketCount, outs: data.syncResult.checkOutCount } : null}
				figuresNotice={data.figuresApplied}
			/>

		{#if project.can.manage}
			<section class="panel" aria-labelledby="add-purpose-heading">
				<div class="panel__head"><Icon name="plus" size={16} /><h2 id="add-purpose-heading">{m.projects_add_heading()}</h2></div>
				<div class="panel__body">
					{#if data.availablePurposes.length === 0}
						<Empty inline icon="folder" title={m.projects_add_none()} />
					{:else}
						<form method="POST" action="?/addPurpose" class="form form--inline" use:submit>
							<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
							<div class="field"><Label for="add-purpose">{m.projects_col_purpose()}</Label>
								<Select id="add-purpose" name="purpose_id" required placeholder={m.projects_add_choose()} items={data.availablePurposes.map((p) => ({ value: String(p.id), label: `${p.name} (${p.kind === 'income' ? m.projects_kind_income() : m.projects_kind_expense()})` }))} bind:value={addPurposeId} /></div>
							<Button type="submit" variant="default"><Icon name="plus" size={16} />{m.projects_add_submit()}</Button>
						</form>
					{/if}
				</div>
			</section>

		{/if}
	</div>
	{#if project.can.manage}
		<Dialog.Root bind:open={editOpen}>
			<Dialog.Content class="sm:max-w-xl" data-edit-project>
				<Dialog.Header>
					<Dialog.Title>{m.projects_edit_heading()}</Dialog.Title>
					<Dialog.Description>{m.projects_edit_hint()}</Dialog.Description>
				</Dialog.Header>
				<form method="POST" action="?/update" class="form" use:submit>
					<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
					<div class="form-grid">
						<div class="field field--wide"><Label for="edit-name">{m.projects_field_name()}</Label><Input id="edit-name" name="name" required maxlength={300} value={project.name} /></div>
						<div class="field"><Label for="edit-start">{m.projects_field_start()}</Label><DatePicker id="edit-start" name="start_date" clearable bind:value={startDate} /></div>
						<div class="field"><Label for="edit-end">{m.projects_field_end()}</Label><DatePicker id="edit-end" name="end_date" clearable bind:value={endDate} /></div>
						<div class="field field--wide"><Label for="edit-notes">{m.projects_field_notes()}</Label><Textarea id="edit-notes" name="notes" rows={4} maxlength={16000} value={project.notes} /></div>
					</div>
					<div class="form-actions">
						<Button type="submit" variant="default"><Icon name="check" size={16} />{m.projects_edit_save()}</Button>
						<Button type="button" variant="ghost" onclick={() => (editOpen = false)}>{m.projects_cancel()}</Button>
					</div>
				</form>
			</Dialog.Content>
		</Dialog.Root>
	{/if}
</OrgShell>

<style>
	.stat-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr)); gap: 12px; margin: 0; }
	.stat-cards > div { padding: 14px 16px; border: 1px solid var(--border); border-radius: var(--radius-panel); background: var(--surface); min-width: 0; }
	.stat-cards dt { margin: 0; color: var(--text-secondary); font-size: 12px; }
	.stat-cards dd { margin: 4px 0 0; font-size: 20px; font-weight: 650; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
	.stat-cards [data-tone='income'] dd { color: var(--success); }
	.stat-cards [data-tone='negative'] dd { color: var(--danger); }
	.diff-off { color: var(--danger); font-weight: 600; background: var(--danger-bg); }
	.cell--action { text-align: right; vertical-align: middle; }
</style>
