<script lang="ts">
	// Payout details ("Rekening buat transfer") on the claim form. First claim: the
	// three fields, saved to the profile with the claim. After that: one compact
	// line with "Ubah", which opens the fields prefilled (posted with
	// payout_edit=1, saved to the profile too). Without JavaScript, "Ubah" goes to
	// the Profile page's payout section.
	import { untrack } from 'svelte';
	import { enhanced } from '#lib/controls.svelte.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import Icon from '#lib/components/Icon.svelte';
	import * as m from '#lib/paraglide/messages.js';

	interface Payout {
		bankName: string;
		accountNumber: string;
		accountHolder: string;
	}

	interface Props {
		/** What the profile holds; null before the first claim. */
		payout: Payout | null;
		/** Prefill for the holder on first entry (the account name). */
		defaultHolder?: string;
		/** The field the server rejected (payout_bank_name, …). */
		invalidField?: string;
		/** The fields are open (first time, or after "Ubah"). */
		editing?: boolean;
	}

	let { payout, defaultHolder = '', invalidField, editing = $bindable(false) }: Props = $props();

	const open = $derived(payout === null || editing);
	let bankName = $state('');
	let accountNumber = $state('');
	let accountHolder = $state(untrack(() => (payout === null ? defaultHolder : '')));

	function startEditing() {
		bankName = payout?.bankName ?? '';
		accountNumber = payout?.accountNumber ?? '';
		accountHolder = payout?.accountHolder ?? defaultHolder;
		editing = true;
	}

	// A server-side rejection of a payout field opens the fields again.
	$effect(() => {
		if (invalidField?.startsWith('payout_') && payout !== null && !editing) startEditing();
	});
</script>

{#if !open && payout}
	<div class="payout-line">
		<span class="payout-line__icon"><Icon name="bank" size={18} /></span>
		<div class="payout-line__main">
			<span class="payout-line__label">{m.claim_payout_transfer_to()}</span>
			<strong>{payout.bankName} · <span class="mono">{payout.accountNumber}</span></strong>
			<span class="hint">{m.claim_payout_holder_line({ name: payout.accountHolder })}</span>
		</div>
		{#if enhanced.on}
			<Button variant="link" size="sm" type="button" onclick={startEditing}>{m.claim_payout_change()}</Button>
		{:else}
			<Button variant="link" size="sm" href="/account#payout">{m.claim_payout_change()}</Button>
		{/if}
	</div>
{:else}
	<fieldset class="payout-fields">
		<legend>{m.claim_payout_heading()}</legend>
		<p class="hint">{payout === null ? m.claim_payout_first_hint() : m.claim_payout_edit_hint()}</p>
		<input type="hidden" name="payout_edit" value="1" />
		<div class="field">
			<label for="payout-bank">{m.claim_payout_bank_label()}</label>
			<Input id="payout-bank" name="payout_bank_name" bind:value={bankName} autocomplete="off" placeholder={m.claim_payout_bank_placeholder()} maxlength={60} aria-invalid={invalidField === 'payout_bank_name' || undefined} />
		</div>
		<div class="field">
			<label for="payout-number">{m.claim_payout_number_label()}</label>
			<Input id="payout-number" name="payout_account_number" bind:value={accountNumber} inputmode="numeric" autocomplete="off" class="mono" maxlength={40} aria-invalid={invalidField === 'payout_account_number' || undefined} />
		</div>
		<div class="field">
			<label for="payout-holder">{m.claim_payout_holder_label()}</label>
			<Input id="payout-holder" name="payout_account_holder" bind:value={accountHolder} autocomplete="name" maxlength={100} aria-invalid={invalidField === 'payout_account_holder' || undefined} />
		</div>
		{#if payout !== null}
			<Button variant="link" size="sm" type="button" class="payout-fields__cancel" onclick={() => (editing = false)}>{m.claim_payout_keep()}</Button>
		{/if}
	</fieldset>
{/if}

<style>
	.payout-line {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 12px;
		border: 1px solid var(--border);
		border-radius: var(--radius-control);
		background: var(--surface-2);
	}
	.payout-line__icon {
		display: grid;
		flex: none;
		place-items: center;
		width: 36px;
		height: 36px;
		border: 1px solid var(--border);
		border-radius: 50%;
		background: var(--surface);
		color: var(--text-secondary);
	}
	.payout-line__main {
		display: flex;
		flex: 1;
		flex-direction: column;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.payout-line__main strong {
		font-weight: 600;
	}
	.payout-line__label {
		color: var(--text-secondary);
		font-size: 12px;
	}
	.payout-fields {
		display: flex;
		flex-direction: column;
		gap: 12px;
		margin: 0;
		padding: 0;
		border: 0;
	}
	.payout-fields legend {
		margin-bottom: 4px;
		padding: 0;
	}
	.payout-fields :global(.payout-fields__cancel) {
		align-self: flex-start;
	}
</style>
