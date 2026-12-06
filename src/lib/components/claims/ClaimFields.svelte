<script lang="ts">
	// The four claim fields after the receipt: amount (typed in rupiah, stored in
	// minor units by the server), purchase date (defaults to today), a short
	// description, and the optional "Buat acara apa?" note.
	import { CLAIM_DESCRIPTION_MAX_LENGTH, CLAIM_EVENT_NOTE_MAX_LENGTH } from '#lib/claims.ts';
	import { parseClaimAmount } from '#lib/claim_form.ts';
	import { fmtMoney } from '#lib/fmt.ts';
	import DatePicker from '#lib/components/ui/DatePicker.svelte';
	import MoneyInput from '#lib/components/ui/MoneyInput.svelte';
	import { Input } from '#lib/components/ui/input/index.ts';
	import * as m from '#lib/paraglide/messages.js';

	interface Props {
		amount?: string;
		purchaseDate?: string;
		description?: string;
		eventNote?: string;
		/** The field the server rejected. */
		invalidField?: string;
		/** Prefix for element ids (two forms never share a page, but keep them unique). */
		idPrefix?: string;
	}

	let { amount = $bindable(''), purchaseDate = $bindable(''), description = $bindable(''), eventNote = $bindable(''), invalidField, idPrefix = 'claim' }: Props = $props();

	const parsed = $derived(amount.trim() === '' ? null : parseClaimAmount(amount));
</script>

<div class="field">
	<label for="{idPrefix}-amount">{m.claim_field_amount_label()}</label>
	<MoneyInput id="{idPrefix}-amount" name="amount" bind:value={amount} inputmode="numeric" placeholder="50.000" aria-invalid={invalidField === 'amount' || undefined} aria-describedby="{idPrefix}-amount-hint" />
	<p class="hint" id="{idPrefix}-amount-hint" aria-live="polite">
		{#if amount.trim() !== '' && parsed === null}<span class="claim-fields__bad">{m.claim_error_invalid_amount()}</span>{:else if parsed !== null}{m.claim_field_amount_reads({ amount: fmtMoney(parsed) })}{:else}{m.claim_field_amount_hint()}{/if}
	</p>
</div>

<div class="field">
	<label for="{idPrefix}-date">{m.claim_field_date_label()}</label>
	<DatePicker id="{idPrefix}-date" name="purchase_date" bind:value={purchaseDate} required />
</div>

<div class="field">
	<label for="{idPrefix}-description">{m.claim_field_description_label()}</label>
	<Input id="{idPrefix}-description" name="description" bind:value={description} maxlength={CLAIM_DESCRIPTION_MAX_LENGTH} placeholder={m.claim_field_description_placeholder()} autocomplete="off" aria-invalid={invalidField === 'description' || undefined} />
</div>

<div class="field">
	<label for="{idPrefix}-note">{m.claim_field_note_label()} <span class="claim-fields__optional">{m.claim_field_optional()}</span></label>
	<Input id="{idPrefix}-note" name="event_note" bind:value={eventNote} maxlength={CLAIM_EVENT_NOTE_MAX_LENGTH} placeholder={m.claim_field_note_placeholder()} autocomplete="off" aria-invalid={invalidField === 'event_note' || undefined} aria-describedby="{idPrefix}-note-hint" />
	<p class="hint" id="{idPrefix}-note-hint">{m.claim_field_note_hint()}</p>
</div>

<style>
	.claim-fields__optional {
		color: var(--text-secondary);
		font-weight: 400;
	}
	.claim-fields__bad {
		color: var(--danger);
	}
</style>
