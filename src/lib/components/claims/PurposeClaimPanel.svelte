<script lang="ts">
	// On a purpose created from a reimbursement claim: who claimed it, how much, the
	// receipt, where the claim stands (Disetujui · Sudah dibayar · Ditolak) and the
	// transfer proof, with a link to the claim, where paying and the thread live.
	import Icon from '#lib/components/Icon.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { fmtDate, fmtMoment, fmtMoney } from '#lib/fmt.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { ClaimStatus } from '#lib/claims.ts';
	import ClaimStatusChip from './ClaimStatusChip.svelte';

	interface Props {
		claim: {
			id: number;
			status: ClaimStatus;
			amountMinor: number;
			purchaseDate: string;
			eventNote: string;
			claimant: { name: string; email: string; avatarUrl: string | null };
			receipt: { url: string; contentType: string; filename: string } | null;
			transferProofs: { url: string; filename: string; createdAt: string }[];
			paidAt: string | null;
		};
	}

	let { claim }: Props = $props();
	const isImage = $derived(claim.receipt !== null && claim.receipt.contentType.startsWith('image/'));
</script>

<section class="panel purpose-claim" aria-labelledby="purpose-claim-heading">
	<div class="panel__head">
		<Icon name="receipt" size={16} />
		<h2 id="purpose-claim-heading">{m.claim_purpose_heading({ id: claim.id })}</h2>
		<ClaimStatusChip status={claim.status} />
	</div>
	<div class="panel__body purpose-claim__body">
		{#if claim.receipt}
			<a class="purpose-claim__receipt" href={claim.receipt.url} target="_blank" rel="noopener" aria-label={m.claim_pool_open_receipt()}>
				{#if isImage}<img src={claim.receipt.url} alt="" loading="lazy" onerror={(event) => ((event.currentTarget as HTMLImageElement).hidden = true)} />{/if}
				<Icon name="receipt" size={20} />
			</a>
		{/if}
		<div class="purpose-claim__text">
			<p class="purpose-claim__line"><strong>{claim.claimant.name}</strong> <span class="purpose-claim__email">{claim.claimant.email}</span></p>
			<p class="purpose-claim__line"><span class="purpose-claim__amount">{fmtMoney(claim.amountMinor)}</span> · {m.claim_pool_bought_on({ date: fmtDate(claim.purchaseDate) })}{#if claim.eventNote} · {claim.eventNote}{/if}</p>
			{#if claim.status === 'paid'}
				<p class="purpose-claim__line">
					{m.claim_purpose_paid({ when: claim.paidAt ? fmtMoment(claim.paidAt) : '' })}
					{#each claim.transferProofs as proof (proof.url)} · <a href={proof.url} target="_blank" rel="noopener">{m.claim_detail_transfer_proof()}</a>{/each}
				</p>
			{:else if claim.status === 'approved'}
				<p class="purpose-claim__line hint">{m.claim_purpose_unpaid()}</p>
			{:else if claim.status === 'declined'}
				<p class="purpose-claim__line hint">{m.claim_purpose_declined()}</p>
			{/if}
		</div>
		<Button variant="outline" size="sm" class="purpose-claim__open" href="/reimburse/{claim.id}">{m.claim_purpose_open()}<Icon name="next" size={14} /></Button>
	</div>
</section>

<style>
	.purpose-claim {
		max-width: 760px;
		margin-top: 16px;
	}
	.purpose-claim .panel__head :global(.claim-status) {
		margin-left: auto;
	}
	.purpose-claim__body {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px;
	}
	.purpose-claim__receipt {
		position: relative;
		display: grid;
		flex: none;
		place-items: center;
		width: 52px;
		height: 64px;
		overflow: hidden;
		border: 1px solid var(--border);
		border-radius: var(--radius-control);
		background: var(--surface-2);
		color: var(--text-secondary);
		transition: border-color 120ms var(--ease);
	}
	.purpose-claim__receipt:hover {
		border-color: var(--border-strong);
	}
	.purpose-claim__receipt img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.purpose-claim__text {
		display: flex;
		flex: 1 1 220px;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}
	.purpose-claim__line {
		margin: 0;
		overflow-wrap: anywhere;
	}
	.purpose-claim__email {
		color: var(--text-secondary);
	}
	.purpose-claim__amount {
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}
	.purpose-claim :global(.purpose-claim__open) {
		flex: none;
	}
</style>
