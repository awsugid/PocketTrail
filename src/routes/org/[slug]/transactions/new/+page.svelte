<script lang="ts">
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import Select from '#lib/components/ui/FormSelect.svelte';
	import DatePicker from '#lib/components/ui/DatePicker.svelte';
	import MoneyInput from '#lib/components/ui/MoneyInput.svelte';
	import TimeField from '#lib/components/ui/TimeField.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import { enhanced, onFormReset } from '#lib/controls.svelte.ts';
	import { submit, unsavedGuard } from '#lib/forms.ts';
	import type { PageData } from './$types';

	let { data, form }: { data: PageData; form?: { message?: string } | null } = $props();

	const slug = $derived(data.shell.org.slug);
	let direction = $state<'in' | 'out'>('out');
</script>

<svelte:head>
	<title>Record manually · {data.shell.org.name}</title>
</svelte:head>

<OrgShell {...data.shell} active="transactions">
	<PageHead title="Record manually" icon="plus" back={{ href: `/org/${slug}/transactions`, label: 'Ledger' }} />

	{#if data.msg}<Notice tone="success">{data.msg}</Notice>{/if}
	{#if form?.message}<Notice tone="danger">{form.message}</Notice>{/if}
	{#if !data.canRecord}
		<Notice tone="danger">Your role cannot document transactions.</Notice>
	{:else if data.pockets.length === 0}
		<Notice tone="warning">Create a pocket in <a href="/org/{slug}/settings/pockets">Settings › Pockets</a> first.</Notice>
	{:else}
		<div class="panel record-panel">
			<div class="panel__body">
				<form method="POST" action="/org/{slug}/transactions/new" class="form" use:submit={{ reset: true }} use:unsavedGuard>
					<span hidden {@attach onFormReset(() => { direction = 'out'; })}></span>
					<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
					<div class="field">
						<Label for="new-pocket">Pocket <span class="req" aria-hidden="true">*</span></Label>
						<Select id="new-pocket" name="pocket_id" items={data.pockets.map((pocket) => ({ value: String(pocket.id), label: pocket.name }))} required />
					</div>
					<fieldset class="field direction">
						<legend>Direction</legend>
						<div class="direction-options">
							<label class:chosen={direction === 'in'}>
								<input type="radio" name="direction" value="in" bind:group={direction} />
								<span>↙ Money in</span>
							</label>
							<label class:chosen={direction === 'out'}>
								<input type="radio" name="direction" value="out" bind:group={direction} />
								<span>↗ Money out</span>
							</label>
						</div>
					</fieldset>
					<div class="field">
						<Label for="new-amount">Amount <span class="req" aria-hidden="true">*</span></Label>
						<MoneyInput id="new-amount" name="amount" required />
					</div>
					<div class="field">
						<Label for="new-date">Date <span class="req" aria-hidden="true">*</span></Label>
						<DatePicker id="new-date" name="date" value={data.today} required />
					</div>
					<div class="field">
						<Label for="new-counterparty">{direction === 'out' ? 'Paid to' : 'Received from'} <span class="req" aria-hidden="true">*</span></Label>
						<Input class="" id="new-counterparty" name="counterparty" required />
					</div>
					{#if direction === 'out'}
						<div class="field">
							<Label for="new-responsible">Responsible member <span class="req" aria-hidden="true">*</span></Label>
							<Select id="new-responsible" name="responsible_member_id" items={data.members.map((member) => ({ value: String(member.id), label: member.name }))} required={enhanced.on} />
						</div>
					{/if}
					<details class="fold bank-details">
						<summary>
							<span class="bank-details__title">Optional bank details</span>
							<span class="bank-details__hint muted">Time, type, running balance, bank notes, bank ID</span>
						</summary>
						<div class="bank-details__body">
							<div class="field"><Label for="new-time">Time</Label><TimeField id="new-time" name="time" /></div>
							<div class="field"><Label for="new-type">Type</Label><Input class="" id="new-type" name="transaction_type" placeholder="Bank transfer" /></div>
							<div class="field"><Label for="new-balance">Running balance</Label><MoneyInput id="new-balance" name="balance" /></div>
							<div class="field"><Label for="new-notes">Bank notes</Label><Input class="" id="new-notes" name="notes" /></div>
							<div class="field"><Label for="new-bank-id">Bank ID</Label><Input class="" id="new-bank-id" name="bank_id" maxlength={200} /></div>
						</div>
					</details>
					<Notice tone="info">If you later import the same movement from a statement, check for a possible manual match before confirming the import.</Notice>
					<div class="form-actions">
						<a class="btn cancel-link" href="/org/{slug}/transactions">Cancel</a>
						<Button class="" type="submit" variant="default">
							<Icon name="check" size={16} />{direction === 'out' ? 'Save and add purpose' : 'Save'}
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
	.direction { border: 0; padding: 0; margin: 0; }
	.direction legend { margin-bottom: 6px; font-size: 13px; font-weight: 600; color: var(--text); }
	.direction-options { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
	.direction-options label { position: relative; display: block; cursor: pointer; }
	.direction-options input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
	.direction-options span {
		display: flex;
		min-height: 40px;
		justify-content: center;
		align-items: center;
		border: 1px solid var(--control-edge);
		border-radius: var(--radius-control);
		background: var(--surface);
		color: var(--text);
		font-weight: 600;
		transition: background-color 120ms, border-color 120ms, color 120ms;
	}
	.direction-options label:hover span { background: var(--surface-2); }
	.direction-options input:focus-visible + span { outline: 2px solid var(--focus); outline-offset: 2px; }
	.direction-options .chosen span,
	.direction-options .chosen:hover span {
		color: var(--primary-foreground);
		background: var(--primary);
		border-color: var(--primary);
	}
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
	.cancel-link { text-decoration: none; }
	@media (max-width: 480px) {
		.record-panel :global(.panel__body) { padding: 14px; }
		.bank-details__hint { display: none; }
		.record-panel :global(.form-actions) { display: grid; grid-template-columns: auto 1fr; align-items: center; }
	}
</style>
