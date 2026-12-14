<script lang="ts" module>
	import type { ClaimStatus } from '#lib/claims.ts';

	export interface ClaimRowData {
		id: number;
		status: ClaimStatus;
		amountMinor: number;
		purchaseDate: string;
		description: string;
		/** Owning organization's name; null while pooled (never named before ownership, ADR 0012 §6). */
		orgName: string | null;
		possibleDuplicate: boolean;
		receipt: { url: string; contentType: string } | null;
	}
</script>

<script lang="ts">
	// One claim in a list (`<ul class="rows rows--link">`): receipt thumbnail,
	// description, date (and organization once one owns it), amount and status.
	// Shared by the claimant's list; reviewer lists can pass `who` for the claimant.
	import { fmtDate, fmtMoney } from '#lib/fmt.ts';
	import Icon from '#lib/components/Icon.svelte';
	import * as m from '#lib/paraglide/messages.js';
	import ClaimStatusChip from './ClaimStatusChip.svelte';


	interface Props {
		claim: ClaimRowData;
		href: string;
		who?: string;
		whoEmail?: string;
		sub?: string;
		class?: string;
	}

	let { claim, href, who, whoEmail, sub, class: className = '' }: Props = $props();
	const isImage = $derived(claim.receipt !== null && claim.receipt.contentType.startsWith('image/'));
</script>

<li class="claim-row {className}">
	<a {href}>
		<span class="claim-row__thumb" aria-hidden="true">
			{#if isImage && claim.receipt}
				<img src={claim.receipt.url} alt="" loading="lazy" onerror={(event) => ((event.currentTarget as HTMLImageElement).hidden = true)} />
			{/if}
			<Icon name="receipt" size={20} />
		</span>
		<span class="rows__main">
			<strong class="claim-row__title">{claim.description}</strong>
			{#if who}
				<span class="rows__sub claim-row__who"><span class="claim-row__name">{who}</span>{#if whoEmail} <span class="claim-row__email">{whoEmail}</span>{/if}</span>
			{/if}
			<span class="rows__sub">
				{sub ?? [fmtDate(claim.purchaseDate), claim.orgName].filter(Boolean).join(' · ')}{#if claim.possibleDuplicate}<span class="claim-row__dupe">{' · '}{m.claim_duplicate_short()}</span>{/if}
			</span>
		</span>
		<span class="claim-row__end">
			<span class="claim-row__amount">{fmtMoney(claim.amountMinor)}</span>
			<ClaimStatusChip status={claim.status} />
		</span>
		<Icon name="chevron" size={16} class="tail" />
	</a>
</li>

<style>
	.claim-row__thumb {
		position: relative;
		display: grid;
		flex: none;
		place-items: center;
		width: 44px;
		height: 44px;
		overflow: hidden;
		border: 1px solid var(--border);
		border-radius: var(--radius-control);
		background: var(--surface-2);
		color: var(--text-secondary);
	}
	.claim-row__thumb img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.claim-row__title {
		display: block;
		overflow: hidden;
		font-weight: 600;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.claim-row__who {
		display: flex;
		flex-wrap: wrap;
		gap: 0 8px;
		min-width: 0;
	}
	.claim-row__name {
		color: var(--text);
		font-weight: 500;
	}
	.claim-row__email {
		overflow-wrap: anywhere;
	}
	.claim-row__dupe {
		color: var(--warning-text);
		font-weight: 600;
		white-space: nowrap;
	}
	.claim-row__end {
		display: flex;
		flex: none;
		flex-direction: column;
		align-items: flex-end;
		gap: 4px;
	}
	.claim-row__amount {
		font-variant-numeric: tabular-nums;
		font-weight: 600;
		white-space: nowrap;
	}
</style>
