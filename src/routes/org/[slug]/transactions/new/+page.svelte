<script lang="ts">
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import Select from '#lib/components/ui/FormSelect.svelte';
	import DatePicker from '#lib/components/ui/DatePicker.svelte';
	import MoneyInput from '#lib/components/ui/MoneyInput.svelte';
	import TimeField from '#lib/components/ui/TimeField.svelte';
	import * as RadioGroup from '#lib/components/ui/radio-group/index.ts';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import { enhanced, onFormReset } from '#lib/controls.svelte.ts';
	import { submit, unsavedGuard } from '#lib/forms.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { PageData } from './$types';

	let { data, form }: { data: PageData; form?: { message?: string } | null } = $props();

	const slug = $derived(data.shell.org.slug);
	let direction = $state<'in' | 'out'>('out');
</script>

<svelte:head>
	<title>{m.ledger_record()} · {data.shell.org.name}</title>
</svelte:head>

<OrgShell {...data.shell} active="transactions">
	<PageHead title={m.ledger_record()} icon="plus" back={{ href: `/org/${slug}/transactions`, label: m.nav_ledger() }} />

	{#if data.msg}<Notice tone="success">{data.msg}</Notice>{/if}
	{#if form?.message}<Notice tone="danger">{form.message}</Notice>{/if}
	{#if !data.canRecord}
		<Notice tone="danger">{m.new_no_permission()}</Notice>
	{:else if data.pockets.length === 0}
		<Notice tone="warning">{m.new_no_pocket_before()}<a href="/org/{slug}/settings/pockets">{m.new_no_pocket_link()}</a>{m.new_no_pocket_after()}</Notice>
	{:else}
		<div class="panel record-panel">
			<div class="panel__body">
				<form method="POST" action="/org/{slug}/transactions/new" class="form" use:submit={{ reset: true }} use:unsavedGuard>
					<span hidden {@attach onFormReset(() => { direction = 'out'; })}></span>
					<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
					<div class="field">
						<Label for="new-pocket">{m.new_pocket()} <span class="req" aria-hidden="true">*</span></Label>
						<Select id="new-pocket" name="pocket_id" items={data.pockets.map((pocket) => ({ value: String(pocket.id), label: pocket.name }))} required />
					</div>
					<div class="field direction">
						<Label id="new-direction-label">{m.new_direction()}</Label>
						{#if enhanced.on}
							<RadioGroup.Root bind:value={direction} name="direction" aria-labelledby="new-direction-label" class="direction-options">
								<div class="direction-option" class:chosen={direction === 'in'}>
									<RadioGroup.Item id="new-direction-in" value="in" />
									<Label for="new-direction-in">{m.new_direction_in()}</Label>
								</div>
								<div class="direction-option" class:chosen={direction === 'out'}>
									<RadioGroup.Item id="new-direction-out" value="out" />
									<Label for="new-direction-out">{m.new_direction_out()}</Label>
								</div>
							</RadioGroup.Root>
						{:else}
							<div class="grid direction-options" role="radiogroup" aria-labelledby="new-direction-label">
								<label class="direction-option" class:chosen={direction === 'in'}>
									<input type="radio" name="direction" value="in" checked={direction === 'in'} />
									<span>{m.new_direction_in()}</span>
								</label>
								<label class="direction-option" class:chosen={direction === 'out'}>
									<input type="radio" name="direction" value="out" checked={direction === 'out'} />
									<span>{m.new_direction_out()}</span>
								</label>
							</div>
						{/if}
					</div>
					<div class="field">
						<Label for="new-amount">{m.new_amount()} <span class="req" aria-hidden="true">*</span></Label>
						<MoneyInput id="new-amount" name="amount" required />
					</div>
					<div class="field">
						<Label for="new-date">{m.new_date()} <span class="req" aria-hidden="true">*</span></Label>
						<DatePicker id="new-date" name="date" value={data.today} required />
					</div>
					<div class="field">
						<Label for="new-counterparty">{direction === 'out' ? m.new_paid_to() : m.new_received_from()} <span class="req" aria-hidden="true">*</span></Label>
						<Input class="" id="new-counterparty" name="counterparty" required />
					</div>
					{#if direction === 'out'}
						<div class="field">
							<Label for="new-responsible">{m.new_responsible()} <span class="req" aria-hidden="true">*</span></Label>
							<Select id="new-responsible" name="responsible_member_id" items={data.members.map((member) => ({ value: String(member.id), label: member.name }))} required={enhanced.on} />
						</div>
					{/if}
					<details class="fold bank-details">
						<summary>
							<span class="bank-details__title">{m.new_bank_details()}</span>
							<span class="bank-details__hint muted">{m.new_bank_details_hint()}</span>
						</summary>
						<div class="bank-details__body">
							<div class="field"><Label for="new-time">{m.new_time()}</Label><TimeField id="new-time" name="time" /></div>
							<div class="field"><Label for="new-type">{m.new_type()}</Label><Input class="" id="new-type" name="transaction_type" placeholder={m.new_type_placeholder()} /></div>
							<div class="field"><Label for="new-balance">{m.new_balance()}</Label><MoneyInput id="new-balance" name="balance" /></div>
							<div class="field"><Label for="new-notes">{m.new_notes()}</Label><Input class="" id="new-notes" name="notes" /></div>
							<div class="field"><Label for="new-bank-id">{m.new_bank_id()}</Label><Input class="" id="new-bank-id" name="bank_id" maxlength={200} /></div>
						</div>
					</details>
					<Notice tone="info">{m.new_import_note()}</Notice>
					<div class="form-actions">
						<Button variant="outline" href="/org/{slug}/transactions">{m.alloc_cancel()}</Button>
						<Button class="" type="submit" variant="default">
							<Icon name="check" size={16} />{direction === 'out' ? m.new_save_add_purpose() : m.new_save()}
						</Button>
					</div>
				</form>
			</div>
		</div>
	{/if}
</OrgShell>

<style>
	.record-panel { max-width: 640px; }
	.record-panel :global(.panel__body) { padding: 20px; }
	.direction { border: 0; padding: 0; margin: 0; display: grid; gap: 6px; }
	.direction :global(.direction-options) { grid-template-columns: 1fr 1fr; gap: 6px; }
	.direction-option {
		display: flex;
		min-height: 40px;
		align-items: center;
		gap: 10px;
		padding: 0 12px;
		border: 1px solid var(--control-edge);
		border-radius: var(--radius-control);
		background: var(--surface);
	}
	.direction-option :global(label) { flex: 1; align-self: stretch; cursor: pointer; font-weight: 600; }
	.direction-option.chosen { border-color: var(--primary); background: var(--surface-2); }
	.bank-details {
		border: 1px solid var(--border);
		border-radius: var(--radius-control);
		background: var(--bg);
	}
	.bank-details summary {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 10px 12px;
		margin: 0;
		cursor: pointer;
		color: var(--text);
		font-weight: 600;
	}
	.bank-details[open] summary {
		margin: 0;
		border-bottom: 1px solid var(--border);
	}
	.bank-details__hint {
		margin-left: auto;
		font-size: 12px;
		font-weight: 400;
		text-align: right;
	}
	.bank-details__body { display: grid; gap: 14px; padding: 14px 12px; }
	@media (max-width: 480px) {
		.record-panel :global(.panel__body) { padding: 14px; }
		.bank-details__hint { display: none; }
		.record-panel :global(.form-actions) { display: grid; grid-template-columns: auto 1fr; align-items: center; }
	}
</style>
