<script lang="ts">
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
	import { fmtDate, fmtMoney } from '#lib/fmt.ts';
	import { submit, unsavedGuard } from '#lib/forms.ts';
	import { stack } from '#lib/table.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form?: ActionData } = $props();
	const project = $derived(data.project);
	const slug = $derived(data.shell.org.slug);
	let addPurposeId = $state('');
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
	{#if form && 'error' in form && form.error}<Notice tone="danger">{form.error}</Notice>{/if}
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
						<th scope="col">{m.projects_col_purpose()}</th><th scope="col">{m.projects_col_kind()}</th><th scope="col" class="cell--num">{m.projects_col_recorded()}</th>
						{#if project.can.manage}<th scope="col"><span class="visually-hidden">{m.projects_col_actions()}</span></th>{/if}
					</tr></thead>
					<tbody>
						{#each project.purposes as line (line.purposeId)}
							<tr>
								<td data-label={m.projects_col_purpose()} class="row-identity"><a href="/org/{slug}/purposes/{line.purposeId}">{line.name}</a></td>
								<td data-label={m.projects_col_kind()}>{line.kind === 'income' ? m.projects_kind_income() : m.projects_kind_expense()}</td>
								<td data-label={m.projects_col_recorded()} class="cell--num">{fmtMoney(line.recordedMinor)}</td>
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
