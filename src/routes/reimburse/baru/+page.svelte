<script lang="ts">
	import { applyAction, enhance } from '$app/forms';
	import { goto, invalidateAll } from '$app/navigation';
	import { untrack } from 'svelte';
	import AccountShell from '#lib/components/AccountShell.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import ClaimFields from '#lib/components/claims/ClaimFields.svelte';
	import DuplicateNotice from '#lib/components/claims/DuplicateNotice.svelte';
	import PayoutFields from '#lib/components/claims/PayoutFields.svelte';
	import ReceiptPicker, { receiptProblem } from '#lib/components/claims/ReceiptPicker.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import Turnstile from '#lib/components/claims/Turnstile.svelte';
	import { previewDuplicates, type DuplicatePreview } from '#lib/components/claims/duplicates.ts';
	import { claimErrorText, type ClaimFormFailureData } from '#lib/components/claims/errors.ts';
	import { fmtMoney } from '#lib/fmt.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	interface Submitted {
		claimId: number;
		amountMinor: number;
		description: string;
		duplicates: { sameReceipt: boolean; sameDetails: boolean; possibleDuplicate: boolean };
	}

	// Initial values: what a no-JavaScript round trip sent back, else the defaults.
	const initial = untrack(() => (form && 'values' in form ? (form.values as ClaimFormFailureData['values']) : undefined));
	let amount = $state(initial?.amount ?? '');
	let purchaseDate = $state(initial?.purchaseDate || untrack(() => data.today));
	let description = $state(initial?.description ?? '');
	let eventNote = $state(initial?.eventNote ?? untrack(() => data.lastNote));
	let receipt = $state<File | null>(null);
	let editingPayout = $state(false);
	let token = $state('');

	let failure = $state<ClaimFormFailureData | null>(untrack(() => (form && 'code' in form ? (form as ClaimFormFailureData) : null)));
	let submitted = $state<Submitted | null>(untrack(() => (form && 'submitted' in form ? (form.submitted as Submitted) : null)));
	let busy = $state(false);
	let waitHint = $state(false);
	let dupes = $state<DuplicatePreview | null>(null);

	let picker = $state<ReturnType<typeof ReceiptPicker>>();
	let turnstile = $state<ReturnType<typeof Turnstile>>();
	let top = $state<HTMLElement>();

	const blocked = $derived(data.atCap || data.turnstileSiteKey === null);

	// "Mungkin dobel" while filling in: once a receipt is picked or amount + date are set.
	$effect(() => {
		const input = { file: receipt, amount, purchaseDate };
		if (!input.file && input.amount.trim() === '') {
			dupes = null;
			return;
		}
		const timer = setTimeout(async () => {
			dupes = await previewDuplicates(input);
		}, 400);
		return () => clearTimeout(timer);
	});

	function claimForm(node: HTMLFormElement) {
		return enhance(node, ({ cancel }) => {
			if (busy) return cancel();
			// An unsupported or oversized receipt is stopped here, with the picker's own Bahasa message.
			if (receiptProblem(receipt)) {
				failure = { code: receiptProblem(receipt) ?? undefined, field: 'receipt' };
				requestAnimationFrame(() => document.getElementById('claim-error')?.focus());
				return cancel();
			}
			if (!token) {
				waitHint = true;
				return cancel();
			}
			waitHint = false;
			failure = null;
			busy = true;
			return async ({ result }) => {
				busy = false;
				turnstile?.reset();
				if (result.type === 'success' && result.data && 'submitted' in result.data) {
					submitted = result.data.submitted as Submitted;
					editingPayout = false;
					await invalidateAll();
					top?.scrollIntoView({ block: 'start' });
					document.getElementById('claim-success')?.focus({ preventScroll: true });
				} else if (result.type === 'failure') {
					failure = (result.data ?? {}) as ClaimFormFailureData;
					await Promise.resolve();
					document.getElementById('claim-error')?.focus();
				} else if (result.type === 'redirect') {
					await goto(result.location);
				} else {
					await applyAction(result);
				}
			};
		});
	}

	/** "+ Tambah struk lain": keep the note, date and payout details; clear the rest. */
	function addAnother() {
		submitted = null;
		failure = null;
		dupes = null;
		amount = '';
		description = '';
		picker?.clear();
		requestAnimationFrame(() => document.getElementById('receipt-tap')?.focus());
	}
</script>

<svelte:head><title>{m.claim_new_tab_title()} · PocketTrail</title></svelte:head>

<AccountShell user={data.user} csrfToken={data.csrfToken}>
	<div bind:this={top}></div>
	<PageHead title={submitted ? m.claim_success_heading() : m.claim_new_heading()} icon="receipt" back={{ href: '/reimburse', label: m.claim_list_heading() }} />

	{#if submitted}
		<section class="panel claim-success" id="claim-success" tabindex="-1" aria-live="polite">
			<div class="panel__body claim-success__body">
				<span class="claim-success__mark"><Icon name="check" size={28} /></span>
				<p class="claim-success__amount">{fmtMoney(submitted.amountMinor)}</p>
				<p class="claim-success__what">{submitted.description}</p>
				<p class="muted">{m.claim_success_body()}</p>
				<DuplicateNotice sameReceipt={submitted.duplicates.sameReceipt} sameDetails={submitted.duplicates.sameDetails} />
				<div class="claim-success__actions">
					<Button href="/reimburse/baru" class="h-11" onclick={(event) => { event.preventDefault(); addAnother(); }}>{m.claim_success_add_another()}</Button>
					<Button variant="outline" class="h-11" href="/reimburse/{submitted.claimId}">{m.claim_success_view()}</Button>
				</div>
				{#if eventNote.trim()}<p class="hint">{m.claim_success_keeps({ note: eventNote.trim() })}</p>{/if}
			</div>
		</section>
	{/if}

	<!-- Kept mounted while the success screen shows, so note, date and payout survive "+ Tambah struk lain". -->
	<form method="POST" action="?/submit" enctype="multipart/form-data" class="claim-form" class:claim-form--hidden={submitted !== null} use:claimForm aria-busy={busy} novalidate>
		<input type="hidden" name="csrf_token" value={data.csrfToken} />

		{#if data.atCap}<Notice tone="warning">{m.claim_error_open_claim_cap()}</Notice>{/if}
		{#if data.turnstileSiteKey === null}<Notice tone="danger">{m.claim_error_turnstile_unavailable()}</Notice>{/if}

		<section class="panel">
			<div class="panel__body claim-form__section">
				<ReceiptPicker bind:this={picker} bind:file={receipt} invalid={failure?.field === 'receipt'} />
			</div>
		</section>

		<section class="panel">
			<div class="panel__body claim-form__section">
				<ClaimFields bind:amount bind:purchaseDate bind:description bind:eventNote invalidField={failure?.field} />
				{#if dupes?.possibleDuplicate}<DuplicateNotice sameReceipt={dupes.sameReceipt} sameDetails={dupes.sameDetails} />{/if}
			</div>
		</section>

		<section class="panel">
			<div class="panel__body claim-form__section">
				<PayoutFields payout={data.payout} defaultHolder={data.defaultHolder} invalidField={failure?.field} bind:editing={editingPayout} />
			</div>
		</section>

		{#if failure}
			<p class="form-error" id="claim-error" role="alert" tabindex="-1">{claimErrorText(failure.code)}</p>
		{/if}

		<div class="claim-form__submit">
			{#if data.turnstileSiteKey}<Turnstile bind:this={turnstile} siteKey={data.turnstileSiteKey} bind:token />{/if}
			{#if waitHint && !token}<p class="hint" role="status">{m.claim_turnstile_wait()}</p>{/if}
			<Button class="claim-form__send" type="submit" disabled={busy || blocked}>
				<Icon name="next" size={16} />{busy ? m.claim_submit_busy() : m.claim_submit()}
			</Button>
			<p class="hint">{m.claim_submit_hint()}</p>
		</div>
	</form>
</AccountShell>

<style>
	.claim-form {
		display: flex;
		flex-direction: column;
		gap: 12px;
		max-width: 560px;
	}
	.claim-form--hidden {
		display: none;
	}
	.claim-form__section {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.claim-form__submit {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.claim-success {
		max-width: 560px;
	}
	.claim-success:focus {
		outline: none;
	}
	.claim-success__body {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		padding-block: 32px;
		text-align: center;
	}
	.claim-success__body :global(.notice) {
		text-align: left;
	}
	.claim-success__mark {
		display: grid;
		place-items: center;
		width: 56px;
		height: 56px;
		margin-bottom: 8px;
		border-radius: 50%;
		background: var(--success-bg);
		color: var(--success);
	}
	.claim-success__amount {
		margin: 0;
		font-size: 28px;
		font-weight: 600;
		line-height: 1.15;
		font-variant-numeric: tabular-nums;
		letter-spacing: -0.02em;
	}
	.claim-success__what {
		margin: 0;
		font-weight: 500;
		overflow-wrap: anywhere;
	}
	.claim-success__actions {
		display: flex;
		flex-direction: column;
		gap: 8px;
		width: 100%;
		max-width: 320px;
		margin-top: 16px;
	}
	@media (min-width: 720px) {
		.claim-form__submit :global(.claim-form__send) {
			align-self: flex-start;
			min-width: 220px;
		}
	}
</style>
