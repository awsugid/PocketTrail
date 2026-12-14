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
	import MoneyInput from '#lib/components/ui/MoneyInput.svelte';
	import ProjectPoolPanel from '#lib/components/projects/ProjectPoolPanel.svelte';
	import TicketingPanel from '#lib/components/projects/TicketingPanel.svelte';
	import { datesLabel } from '#lib/components/projects/helpers.ts';
	import { fmtMoney, rupiahInput } from '#lib/fmt.ts';
	import { submit } from '#lib/forms.ts';
	import { stack } from '#lib/table.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form?: ActionData } = $props();
	const project = $derived(data.project);
	const slug = $derived(data.shell.org.slug);
	let addPurposeId = $state('');
	let newPurposeKind = $state('expense');
	let newPurposeAmount = $state('');
	let purposeDialogOpen = $state(false);
	let purposeTab = $state<'create' | 'attach'>('create');
	let editOpen = $state(false);
	let editAmountTarget = $state<{ purposeId: number; name: string; value: string } | null>(null);
	const purposeSignature = $derived(project.purposes.map((p) => `${p.purposeId}:${p.expectedMinor ?? ''}`).join(','));
	// A saved change closes the dialogs.
	$effect.pre(() => {
		void project.updatedAt;
		editOpen = false;
	});
	$effect.pre(() => {
		void purposeSignature;
		purposeDialogOpen = false;
		editAmountTarget = null;
	});
	function openPurposeDialog(tab: 'create' | 'attach' = data.canCreatePurpose ? 'create' : 'attach') {
		purposeTab = tab;
		newPurposeAmount = '';
		purposeDialogOpen = true;
	}
	let startDate = $state('');
	let endDate = $state('');
	$effect.pre(() => {
		startDate = project.startDate ?? '';
		endDate = project.endDate ?? '';
	});
	const hasExpected = $derived(project.purposes.some((l) => l.expectedMinor !== null));
	const errorText = $derived(form && 'error' in form && form.error ? form.error : null);
	const fmtSignedKind = (kind: string, minor: number) =>
		minor === 0 ? fmtMoney(0) : kind === 'income' ? `+${fmtMoney(minor)}` : `-${fmtMoney(minor)}`;
	const kindClass = (kind: string, minor: number) =>
		minor === 0 ? '' : kind === 'income' ? 'amount--in' : 'amount--out';
	const cards = $derived([
		{
			key: 'in',
			label: m.projects_money_in(),
			value: fmtMoney(project.moneyInMinor),
			tone: 'income',
			sub: project.recordedMoneyInMinor !== project.moneyInMinor ? m.projects_stat_recorded({ amount: fmtMoney(project.recordedMoneyInMinor) }) : null
		},
		{
			key: 'out',
			label: m.projects_money_out(),
			value: fmtMoney(project.moneyOutMinor),
			tone: '',
			sub: project.recordedMoneyOutMinor !== project.moneyOutMinor ? m.projects_stat_recorded({ amount: fmtMoney(project.recordedMoneyOutMinor) }) : null
		},
		{
			key: 'net',
			label: m.projects_net(),
			value: fmtMoney(project.netMinor),
			tone: project.netMinor < 0 ? 'negative' : project.netMinor > 0 ? 'income' : '',
			sub: project.recordedNetMinor !== project.netMinor ? m.projects_stat_recorded({ amount: fmtMoney(project.recordedNetMinor) }) : null
		}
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
		{#if data.amountSaved}<Notice tone="success">{m.projects_purpose_amount_saved()}</Notice>{/if}
		{#if data.moved !== null}<Notice tone="success">{m.projects_moved_notice({ moved: Number(data.moved), skipped: Number(data.skipped ?? 0) })}</Notice>{/if}

		{#if project.notes}<MarkdownView source={project.notes} />{/if}

		<dl class="stat-cards" aria-label={m.projects_summary_title()} data-project-stats>
			{#each cards as card (card.key)}
				<div data-tone={card.tone}>
					<dt>{card.label}</dt>
					<dd>{card.value}</dd>
					{#if card.sub}<p class="stat-sub">{card.sub}</p>{/if}
				</div>
			{/each}
		</dl>

		<section class="panel" aria-labelledby="breakdown-heading">
			<div class="panel__head">
				<Icon name="ledger" size={16} />
				<h2 id="breakdown-heading">{m.projects_breakdown_heading()}</h2>
				{#if project.can.manage}
					<Button type="button" variant="default" size="sm" class="ml-auto" onclick={() => openPurposeDialog()} data-open-add-purpose>
						<Icon name="plus" size={14} />{m.projects_add_purpose_button()}
					</Button>
				{/if}
			</div>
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
								{@const unallocated = line.differenceMinor !== null && line.differenceMinor !== 0 && line.recordedMinor === 0}
								{@const mismatched = line.differenceMinor !== null && line.differenceMinor !== 0 && line.recordedMinor !== 0}
								<tr>
									<td data-label={m.projects_col_purpose()} class="row-identity"><a href="/org/{slug}/purposes/{line.purposeId}">{line.name}</a></td>
									<td data-label={m.projects_col_kind()}>{line.kind === 'income' ? m.projects_kind_income() : m.projects_kind_expense()}</td>
									{#if hasExpected}<td data-label={m.projects_col_expected()} class="cell--num {line.expectedMinor === null ? '' : kindClass(line.kind, line.expectedMinor)}" data-expected>{line.expectedMinor === null ? '—' : fmtSignedKind(line.kind, line.expectedMinor)}</td>{/if}
									<td data-label={m.projects_col_recorded()} class="cell--num {kindClass(line.kind, line.recordedMinor)}">{fmtSignedKind(line.kind, line.recordedMinor)}</td>
									{#if hasExpected}
										<td data-label={m.projects_col_difference()} class="cell--num" data-difference class:diff-pending={unallocated} class:diff-off={mismatched}>
											{#if line.differenceMinor === null}
												—
											{:else if unallocated}
												<span>{fmtMoney(Math.abs(line.differenceMinor))}</span>
												<span class="cell__sub">{m.projects_diff_unallocated()}</span>
											{:else if line.differenceMinor === 0}
												<span>{fmtMoney(0)}</span>
												<span class="cell__sub">{m.projects_diff_matched()}</span>
											{:else if line.differenceMinor < 0}
												<span>{m.projects_diff_short({ amount: fmtMoney(Math.abs(line.differenceMinor)) })}</span>
											{:else}
												<span>{m.projects_diff_over({ amount: fmtMoney(line.differenceMinor) })}</span>
											{/if}
										</td>
									{/if}
									{#if project.can.manage}
										<td class="cell--action">
											<div class="row-actions">
												<Button
													type="button"
													variant="ghost"
													size="sm"
													aria-label={m.projects_purpose_amount_edit_aria({ name: line.name })}
													onclick={() => (editAmountTarget = { purposeId: line.purposeId, name: line.name, value: line.expectedMinor === null ? '' : rupiahInput(line.expectedMinor) })}
													data-edit-expected={line.purposeId}
												>
													<Icon name="pencil" size={14} />{m.projects_purpose_amount_edit()}
												</Button>
												<form method="POST" action="?/removePurpose" use:submit={{ confirm: m.projects_remove_confirm_text({ name: line.name }), confirmLabel: m.projects_remove() }}>
													<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
													<input type="hidden" name="purpose_id" value={line.purposeId} />
													<Button type="submit" variant="ghost" size="sm" aria-label={m.projects_remove_aria({ name: line.name })}>{m.projects_remove()}</Button>
												</form>
											</div>
										</td>
									{/if}
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{:else}
				<Empty icon="ledger" title={m.projects_breakdown_empty()}>
					{#if project.can.manage}
						<Button type="button" variant="default" size="sm" onclick={() => openPurposeDialog()} data-empty-add-purpose>
							<Icon name="plus" size={14} />{m.projects_add_purpose_button()}
						</Button>
					{/if}
				</Empty>
			{/if}
		</section>

		<ProjectPoolPanel
			csrfToken={data.shell.csrfToken}
			{slug}
			pool={data.pool}
			linkableTxns={data.linkableTxns}
			canPool={data.canPool}
			allocatedNotice={data.allocatedNotice}
		/>

		<TicketingPanel
				csrfToken={data.shell.csrfToken}
				{slug}
				{project}
				ticketing={data.ticketing}
				collectedMinor={data.commitmentCheck.collected?.expectedMinor ?? null}
				refundMinor={data.commitmentCheck.refund?.expectedMinor ?? null}
				syncNotice={data.syncResult ? { paid: data.syncResult.paidTicketCount, outs: data.syncResult.checkOutCount } : null}
				syncWarning={data.syncWarning}
				figuresNotice={data.figuresApplied}
			/>
	</div>
	{#if project.can.manage}
		<Dialog.Root bind:open={purposeDialogOpen}>
			<Dialog.Content class="sm:max-w-lg" data-purpose-dialog>
				<Dialog.Header>
					<Dialog.Title>{m.projects_purpose_dialog_title()}</Dialog.Title>
					<Dialog.Description>{m.projects_purpose_dialog_hint()}</Dialog.Description>
				</Dialog.Header>
				{#if data.canCreatePurpose}
					<div class="dialog-tabs" role="tablist" aria-label={m.projects_purpose_dialog_title()}>
						<Button type="button" role="tab" aria-selected={purposeTab === 'create'} variant={purposeTab === 'create' ? 'default' : 'ghost'} size="sm" onclick={() => (purposeTab = 'create')} data-purpose-tab="create">
							{m.projects_purpose_tab_create()}
						</Button>
						<Button type="button" role="tab" aria-selected={purposeTab === 'attach'} variant={purposeTab === 'attach' ? 'default' : 'ghost'} size="sm" onclick={() => (purposeTab = 'attach')} data-purpose-tab="attach">
							{m.projects_purpose_tab_attach()}
						</Button>
					</div>
				{/if}

				{#if purposeTab === 'create' && data.canCreatePurpose}
					<form method="POST" action="?/createPurpose" class="form" use:submit data-create-purpose-form>
						<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
						<div class="form-grid">
							<div class="field field--wide">
								<Label for="project-purpose-name">{m.purposes_field_name()}</Label>
								<Input id="project-purpose-name" name="name" required maxlength={300} placeholder={m.purposes_placeholder_name()} />
							</div>
							<div class="field field--wide">
								<Label for="project-purpose-kind">{m.purposes_field_kind()}</Label>
								<Select id="project-purpose-kind" name="kind" required items={[{ value: 'expense', label: m.projects_kind_expense() }, { value: 'income', label: m.projects_kind_income() }]} bind:value={newPurposeKind} />
							</div>
							<div class="field field--wide">
								<Label for="project-purpose-amount">{m.projects_purpose_amount_label()}</Label>
								<MoneyInput id="project-purpose-amount" name="expected_amount" required bind:value={newPurposeAmount} />
								<p class="hint">{m.projects_purpose_amount_hint()}</p>
							</div>
						</div>
						<div class="form-actions">
							<Button type="submit" variant="default"><Icon name="plus" size={16} />{m.projects_create_purpose_submit()}</Button>
							<Button type="button" variant="ghost" onclick={() => (purposeDialogOpen = false)}>{m.projects_cancel()}</Button>
						</div>
					</form>
				{:else if data.availablePurposes.length === 0}
					<div class="stack">
						<Empty inline icon="folder" title={m.projects_add_none()}>
							<Button href="/org/{slug}/purposes" variant="outline" size="sm">{m.projects_add_manage_link()}</Button>
						</Empty>
						<div class="form-actions">
							<Button type="button" variant="ghost" onclick={() => (purposeDialogOpen = false)}>{m.projects_cancel()}</Button>
						</div>
					</div>
				{:else}
					<form method="POST" action="?/addPurpose" class="form" use:submit data-attach-purpose-form>
						<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
						<div class="field">
							<Label for="add-purpose">{m.projects_col_purpose()}</Label>
							<Select id="add-purpose" name="purpose_id" required placeholder={m.projects_add_choose()} items={data.availablePurposes.map((p) => ({ value: String(p.id), label: `${p.name} (${p.kind === 'income' ? m.projects_kind_income() : m.projects_kind_expense()})` }))} bind:value={addPurposeId} />
						</div>
						<div class="form-actions">
							<Button type="submit" variant="default"><Icon name="plus" size={16} />{m.projects_add_submit()}</Button>
							<Button type="button" variant="ghost" onclick={() => (purposeDialogOpen = false)}>{m.projects_cancel()}</Button>
						</div>
					</form>
				{/if}
			</Dialog.Content>
		</Dialog.Root>

		<Dialog.Root open={editAmountTarget !== null} onOpenChange={(open) => { if (!open) editAmountTarget = null; }}>
			<Dialog.Content class="sm:max-w-md" data-edit-amount-dialog>
				{#if editAmountTarget}
					<Dialog.Header>
						<Dialog.Title>{m.projects_purpose_amount_dialog_title()}</Dialog.Title>
						<Dialog.Description>{editAmountTarget.name}</Dialog.Description>
					</Dialog.Header>
					<form method="POST" action="?/setExpected" class="form" use:submit>
						<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
						<input type="hidden" name="purpose_id" value={editAmountTarget.purposeId} />
						<div class="field">
							<Label for="edit-expected-amount">{m.projects_purpose_amount_label()}</Label>
							<MoneyInput id="edit-expected-amount" name="expected_amount" required bind:value={editAmountTarget.value} />
							<p class="hint">{m.projects_purpose_amount_dialog_hint()}</p>
						</div>
						<div class="form-actions">
							<Button type="submit" variant="default"><Icon name="check" size={16} />{m.projects_purpose_amount_save()}</Button>
							<Button type="button" variant="ghost" onclick={() => (editAmountTarget = null)}>{m.projects_cancel()}</Button>
						</div>
					</form>
				{/if}
			</Dialog.Content>
		</Dialog.Root>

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
	.stat-sub { margin: 4px 0 0; color: var(--text-secondary); font-size: 12px; font-variant-numeric: tabular-nums; }
	.diff-pending { color: var(--warning-text); background: var(--warning-bg); }
	.diff-off { color: var(--danger); font-weight: 600; background: var(--danger-bg); }
	.row-actions { display: inline-flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 4px; }
	.cell--action { text-align: right; vertical-align: middle; }
	.dialog-tabs { display: flex; gap: 6px; padding-bottom: 8px; border-bottom: 1px solid var(--border); }
</style>
