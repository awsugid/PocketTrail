<script lang="ts" module>
	/** The pool-safe fields of a claim (ADR 0012 §3): what `PoolClaim` carries, nothing more. */
	export interface PoolCardData {
		id: number;
		claimant: { name: string; avatarUrl: string | null; emailDomain: string; approvedClaimCount: number };
		amountMinor: number;
		purchaseDate: string;
		description: string;
		eventNote: string;
		receipt: { url: string; contentType: string } | null;
		possibleDuplicate: boolean;
		duplicateReasons: string[];
		submittedAt: string;
		expiresAt: string | null;
		isOwn: boolean;
		ignored: boolean;
	}
</script>

<script lang="ts">
	// One pooled claim as a card in "Reimburse masuk" (and at the top of a pool reviewer's
	// claim page): who (name, avatar, @domain, how many of their claims were approved before),
	// the receipt, amount, date, what it was and what it was for, "Mungkin dobel".
	import type { Snippet } from 'svelte';
	import Icon from '#lib/components/Icon.svelte';
	import { fmtDate, fmtMoment, fmtMoney, instantMs } from '#lib/fmt.ts';
	import * as m from '#lib/paraglide/messages.js';

	interface Props {
		claim: PoolCardData;
		/** Link of the title (the claim page); omit on the claim page itself. */
		href?: string;
		/** Days before it lapses, when known. */
		expiresInDays?: number | null;
		actions?: Snippet;
	}

	let { claim, href, expiresInDays = null, actions }: Props = $props();

	const isImage = $derived(claim.receipt !== null && claim.receipt.contentType.startsWith('image/'));
	const initials = $derived(
		claim.claimant.name
			.replace(/\(.*?\)/g, '')
			.trim()
			.split(/\s+/)
			.slice(0, 2)
			.map((part) => part.charAt(0).toUpperCase())
			.join('') || '?'
	);
	const daysLeft = $derived(expiresInDays ?? (claim.expiresAt === null ? null : Math.max(0, Math.ceil((instantMs(claim.expiresAt) - Date.now()) / 86_400_000))));
	let avatarFailed = $state(false);
</script>

<article class="pool-card" class:pool-card--own={claim.isOwn} data-claim-id={claim.id} aria-labelledby="pool-card-{claim.id}-title">
	<header class="pool-card__who">
		<span class="pool-card__avatar" aria-hidden="true">
			{#if claim.claimant.avatarUrl && !avatarFailed}
				<img src={claim.claimant.avatarUrl} alt="" referrerpolicy="no-referrer" loading="lazy" onerror={() => (avatarFailed = true)} />
			{:else}{initials}{/if}
		</span>
		<span class="pool-card__person">
			<strong>{claim.claimant.name}</strong>
			<span class="pool-card__domain">@{claim.claimant.emailDomain.replace(/^@/, '')}</span>
		</span>
		<span class="pool-card__track" class:pool-card__track--new={claim.claimant.approvedClaimCount === 0}>
			{claim.claimant.approvedClaimCount === 0 ? m.claim_pool_first_claim() : m.claim_pool_approved_count({ count: claim.claimant.approvedClaimCount })}
		</span>
	</header>

	<div class="pool-card__body">
		{#if claim.receipt}
			<a class="pool-card__receipt" href={claim.receipt.url} target="_blank" rel="noopener" aria-label={m.claim_pool_open_receipt()}>
				{#if isImage}
					<img src={claim.receipt.url} alt="" loading="lazy" onerror={(event) => ((event.currentTarget as HTMLImageElement).hidden = true)} />
				{/if}
				<span class="pool-card__receipt-fallback"><Icon name="receipt" size={20} />{claim.receipt.contentType === 'application/pdf' ? 'PDF' : ''}</span>
			</a>
		{:else}
			<span class="pool-card__receipt pool-card__receipt--none"><Icon name="receipt" size={20} /></span>
		{/if}

		<div class="pool-card__main">
			<div class="pool-card__top">
				<h3 id="pool-card-{claim.id}-title" class="pool-card__title">
					{#if href}<a {href}>{claim.description}</a>{:else}{claim.description}{/if}
				</h3>
				<p class="pool-card__amount">{fmtMoney(claim.amountMinor)}</p>
			</div>
			{#if claim.eventNote}
				<p class="pool-card__note"><span class="pool-card__note-label">{m.claim_field_note_label()}</span> {claim.eventNote}</p>
			{/if}
			<p class="pool-card__facts">
				<span><Icon name="calendar" size={14} />{m.claim_pool_bought_on({ date: fmtDate(claim.purchaseDate) })}</span>
				{#if instantMs(claim.submittedAt) > 0}<span><Icon name="clock" size={14} />{m.claim_pool_sent_at({ when: fmtMoment(claim.submittedAt) })}</span>{/if}
			</p>
			<p class="pool-card__flags">
				{#if claim.possibleDuplicate}
					<span class="badge badge--needs" title={claim.duplicateReasons.includes('same_receipt') ? m.claim_duplicate_same_receipt() : m.claim_pool_duplicate_details()}><Icon name="alert" size={12} />{m.claim_duplicate_title()}</span>
				{/if}
				{#if claim.isOwn}<span class="badge badge--info"><Icon name="user" size={12} />{m.claim_pool_own()}</span>{/if}
				{#if claim.ignored}<span class="badge badge--muted"><Icon name="minus" size={12} />{m.claim_pool_ignored_badge()}</span>{/if}
				{#if daysLeft !== null && daysLeft <= 7}<span class="badge badge--changes"><Icon name="clock" size={12} />{m.claim_pool_expires_soon({ count: daysLeft })}</span>{/if}
			</p>
		</div>
	</div>

	{#if actions}
		<footer class="pool-card__actions">{@render actions()}</footer>
	{/if}
</article>

<style>
	.pool-card {
		display: flex;
		flex-direction: column;
		border: 1px solid var(--border);
		border-radius: var(--radius-panel, 12px);
		background: var(--surface);
		overflow: hidden;
	}
	.pool-card--own {
		background: var(--surface-2);
	}
	.pool-card__who {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 16px 16px 0;
		min-width: 0;
	}
	.pool-card__avatar {
		display: grid;
		flex: none;
		place-items: center;
		width: 32px;
		height: 32px;
		overflow: hidden;
		border-radius: 50%;
		background: var(--neutral-bg);
		color: var(--text-secondary);
		font-size: 12px;
		font-weight: 600;
	}
	.pool-card__avatar img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.pool-card__person {
		display: flex;
		flex: 1 1 auto;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0 8px;
		min-width: 0;
		line-height: 1.35;
	}
	.pool-card__person strong {
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.pool-card__domain {
		color: var(--text-secondary);
		font-size: 13px;
	}
	.pool-card__track {
		flex: none;
		padding: 2px 8px;
		border-radius: var(--radius-badge, 5px);
		background: var(--success-bg);
		color: var(--success);
		font-size: 12px;
		font-weight: 500;
		white-space: nowrap;
	}
	.pool-card__track--new {
		background: var(--neutral-bg);
		color: var(--text-secondary);
	}
	.pool-card__body {
		display: flex;
		gap: 16px;
		padding: 12px 16px 16px;
	}
	.pool-card__receipt {
		position: relative;
		display: grid;
		flex: none;
		place-items: center;
		width: 76px;
		height: 100px;
		overflow: hidden;
		border: 1px solid var(--border);
		border-radius: var(--radius-control);
		background: var(--surface-2);
		color: var(--text-secondary);
		text-decoration: none;
		transition: border-color 120ms var(--ease);
	}
	a.pool-card__receipt:hover {
		border-color: var(--border-strong);
	}
	.pool-card__receipt img {
		position: absolute;
		inset: 0;
		z-index: 1;
		width: 100%;
		height: 100%;
		object-fit: cover;
		background: var(--surface);
	}
	.pool-card__receipt-fallback {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		font-size: 12px;
		font-weight: 600;
	}
	.pool-card__main {
		display: flex;
		flex: 1 1 auto;
		flex-direction: column;
		gap: 8px;
		min-width: 0;
	}
	.pool-card__top {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 4px 12px;
	}
	.pool-card__title {
		flex: 1 1 200px;
		margin: 0;
		font-size: 15px;
		font-weight: 600;
		line-height: 1.35;
		overflow-wrap: anywhere;
	}
	.pool-card__title a {
		color: inherit;
		text-decoration: none;
	}
	.pool-card__title a:hover {
		text-decoration: underline;
	}
	.pool-card__amount {
		margin: 0;
		font-size: 16px;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.pool-card__note {
		margin: 0;
		overflow-wrap: anywhere;
	}
	.pool-card__note-label {
		color: var(--text-secondary);
		font-size: 13px;
	}
	.pool-card__facts {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 12px;
		margin: 0;
		color: var(--text-secondary);
		font-size: 13px;
	}
	.pool-card__facts span {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	.pool-card__flags {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin: 0;
	}
	.pool-card__flags:empty {
		display: none;
	}
	.pool-card__actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		padding: 12px 16px;
		border-top: 1px solid var(--border);
		background: var(--surface-2);
	}
	.pool-card--own .pool-card__actions {
		background: transparent;
	}
</style>
