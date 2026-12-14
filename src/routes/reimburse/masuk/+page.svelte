<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import AccountShell from '#lib/components/AccountShell.svelte';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import Notice from '#lib/components/Notice.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import ClaimDecisionForm, { type ClaimDecisionKind } from '#lib/components/claims/ClaimDecisionForm.svelte';
	import PoolClaimCard from '#lib/components/claims/PoolClaimCard.svelte';
	import { reviewErrorText } from '#lib/components/claims/errors.ts';
	import { fmtMoney } from '#lib/fmt.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	type Claim = PageData['claims'][number];
	type PoolKind = Extract<ClaimDecisionKind, 'approve' | 'changes' | 'decline'>;

	let open = $state(false);
	let active = $state<{ claim: Claim; kind: PoolKind } | null>(null);
	// After a decline on a claim's own page the reviewer lands here (?selesai=tolak).
	let notice = $state<{ text: string; href?: string; linkText?: string; undoId?: number } | null>(
		page.url.searchParams.get('selesai') === 'tolak' ? { text: m.claim_pool_done_declined_plain() } : null
	);
	let failure = $state<string | null>(null);
	let busyId = $state<number | null>(null);

	function start(claim: Claim, kind: PoolKind, event: MouseEvent) {
		event.preventDefault();
		active = { claim, kind };
		open = true;
	}

	const orgName = (id: unknown) => data.orgs.find((org) => org.id === id)?.name ?? '';

	async function done(result: Record<string, unknown>) {
		const current = active;
		open = false;
		if (!current) return;
		const name = current.claim.claimant.name;
		await invalidateAll();
		if (current.kind === 'approve') {
			const approved = result.approved as { claimId: number; orgId: number; paid: boolean };
			notice = {
				text: approved.paid ? m.claim_pool_done_approved_paid({ org: orgName(approved.orgId) }) : m.claim_pool_done_approved({ org: orgName(approved.orgId) }),
				href: `/reimburse/${approved.claimId}`,
				linkText: m.claim_pool_done_open()
			};
		} else if (current.kind === 'changes') {
			const sent = result.changesRequested as { claimId: number; orgId: number };
			notice = { text: m.claim_pool_done_changes({ name, org: orgName(sent.orgId) }), href: `/reimburse/${sent.claimId}`, linkText: m.claim_pool_done_open() };
		} else {
			notice = { text: m.claim_pool_done_declined({ name }) };
		}
	}

	function skip(node: HTMLFormElement, { claimId, undo = false }: { claimId: number; undo?: boolean }) {
		return enhance(node, ({ cancel }) => {
				if (busyId !== null) return cancel();
				busyId = claimId;
				failure = null;
				return async ({ result }) => {
					busyId = null;
					if (result.type === 'failure') {
						failure = reviewErrorText((result.data as { code?: string } | undefined)?.code);
						return;
					}
					await invalidateAll();
					notice = undo ? { text: m.claim_pool_done_unignored() } : { text: m.claim_pool_done_ignored(), undoId: claimId };
				};
			});
	}

	const dialogTitle = $derived(
		active?.kind === 'approve' ? m.claim_review_approve_title() : active?.kind === 'changes' ? m.claim_review_changes_title() : m.claim_review_decline_title()
	);
</script>

<svelte:head><title>{m.claim_pool_tab_title()} · PocketTrail</title></svelte:head>

<AccountShell user={data.user} csrfToken={data.csrfToken} wide>
	<PageHead title={m.claim_pool_heading()} icon="inbox">
		{#snippet meta()}
			{#if data.counts.open > 0}<span>{m.claim_pool_summary({ count: data.counts.open, amount: fmtMoney(data.totalMinor) })}</span>{:else}<span>{m.claim_pool_summary_none()}</span>{/if}
		{/snippet}
		{#snippet actions()}
			{#if data.orgs[0]}
				{@const first = data.orgs[0]}
				<Button variant="outline" href="/org/{first.slug}/reimburse"><Icon name="org" size={16} />{data.orgs.length === 1 ? m.claim_pool_queue_link_one({ org: first.name }) : m.claim_pool_queue_link()}</Button>
			{/if}
		{/snippet}
	</PageHead>

	<p class="pool-lede">{m.claim_pool_lede()}</p>

	<nav class="tabs pool-tabs" aria-label={m.claim_pool_tabs_label()}>
		<a href="/reimburse/masuk" aria-current={data.showIgnored ? undefined : 'page'} data-sveltekit-noscroll>{m.claim_pool_tab_open()} <span class="count">{data.counts.open}</span></a>
		<a href="/reimburse/masuk?dilewati=1" aria-current={data.showIgnored ? 'page' : undefined} data-sveltekit-noscroll>{m.claim_pool_tab_ignored()} <span class="count">{data.counts.ignored}</span></a>
	</nav>

	{#if notice}
		<div class="pool-notice">
			<Notice tone="success">
				<span>{notice.text}</span>
				{#if notice.href}<a href={notice.href}>{notice.linkText}</a>{/if}
				{#if notice.undoId}
					<form method="POST" action="/reimburse/{notice.undoId}?/unignore&kembali=1" class="pool-notice__undo" use:skip={{ claimId: notice.undoId, undo: true }}>
						<input type="hidden" name="csrf_token" value={data.csrfToken} />
						<Button variant="link" size="sm" type="submit" class="h-auto p-0">{m.claim_pool_undo()}</Button>
					</form>
				{/if}
			</Notice>
		</div>
	{/if}
	{#if failure}<Notice tone="danger">{failure}</Notice>{/if}

	{#if data.claims.length === 0}
		<div class="panel">
			{#if data.showIgnored}
				<Empty icon="inbox" title={m.claim_pool_empty_ignored_title()}><p>{m.claim_pool_empty_ignored_body()}</p></Empty>
			{:else}
				<Empty icon="check" title={m.claim_pool_empty_title()}><p>{m.claim_pool_empty_body()}</p></Empty>
			{/if}
		</div>
	{:else}
		<ul class="pool-list" aria-label={m.claim_pool_heading()}>
			{#each data.claims as claim (claim.id)}
				<li>
					<PoolClaimCard {claim} href="/reimburse/{claim.id}">
						{#snippet actions()}
							{#if claim.isOwn}
								<p class="pool-own">{m.claim_pool_own_hint()}</p>
							{:else}
								{#if claim.ignored}
									<form method="POST" action="/reimburse/{claim.id}?/unignore&kembali=1" use:skip={{ claimId: claim.id, undo: true }}>
										<input type="hidden" name="csrf_token" value={data.csrfToken} />
										<Button variant="ghost" class="pool-act pool-act--quiet" type="submit" disabled={busyId === claim.id}><Icon name="refresh" size={16} />{m.claim_pool_unignore()}</Button>
									</form>
								{:else}
									<form method="POST" action="/reimburse/{claim.id}?/ignore&kembali=1" use:skip={{ claimId: claim.id }}>
										<input type="hidden" name="csrf_token" value={data.csrfToken} />
										<Button variant="ghost" class="pool-act pool-act--quiet" type="submit" disabled={busyId === claim.id} title={m.claim_pool_ignore_hint()}><Icon name="minus" size={16} />{m.claim_review_ignore()}</Button>
									</form>
								{/if}
								<span class="pool-act__gap" aria-hidden="true"></span>
								<Button variant="destructive" class="pool-act pool-act--decline" href="/reimburse/{claim.id}?aksi=tolak" onclick={(event: MouseEvent) => start(claim, 'decline', event)}><Icon name="close" size={16} />{m.claim_review_decline()}</Button>
								<Button variant="outline" class="pool-act" href="/reimburse/{claim.id}?aksi=revisi" onclick={(event: MouseEvent) => start(claim, 'changes', event)}><Icon name="pencil" size={16} />{m.claim_review_changes()}</Button>
								<Button class="pool-act pool-act--main" href="/reimburse/{claim.id}?aksi=setujui" onclick={(event: MouseEvent) => start(claim, 'approve', event)}><Icon name="check" size={16} />{m.claim_review_approve()}</Button>
							{/if}
						{/snippet}
					</PoolClaimCard>
				</li>
			{/each}
		</ul>
	{/if}
</AccountShell>

<Dialog.Root bind:open>
	<Dialog.Content class="pool-dialog" showCloseButton={false}>
		{#if active}
			<Dialog.Header>
				<Dialog.Title class="pool-dialog__title">{dialogTitle}</Dialog.Title>
				<Dialog.Description class="pool-dialog__summary">
					<span class="pool-dialog__what">{active.claim.description}</span>
					<span class="pool-dialog__meta">{m.claim_pool_dialog_from({ name: active.claim.claimant.name })} · <strong>{fmtMoney(active.claim.amountMinor)}</strong></span>
				</Dialog.Description>
			</Dialog.Header>
			{#key `${active.claim.id}-${active.kind}`}
				<ClaimDecisionForm
					kind={active.kind}
					claimId={active.claim.id}
					revision={active.claim.revision}
					csrfToken={data.csrfToken}
					claimantName={active.claim.claimant.name}
					orgs={data.orgs}
					idPrefix="pool-{active.kind}"
					onDone={done}
					onCancel={() => (open = false)}
				/>
			{/key}
		{/if}
	</Dialog.Content>
</Dialog.Root>

<style>
	.pool-lede {
		max-width: 72ch;
		margin: -4px 0 16px;
		color: var(--text-secondary);
	}
	.pool-notice :global(.notice > div) {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 12px;
	}
	.pool-notice a {
		font-weight: 600;
	}
	.pool-notice__undo {
		display: inline;
	}
	.pool-list {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 520px), 1fr));
		align-items: start;
		gap: 16px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.pool-act__gap {
		flex: 1 1 auto;
	}
	.pool-list :global(.pool-act--quiet) {
		color: var(--text-secondary);
	}
	.pool-list :global(.pool-act--quiet:hover) {
		color: var(--text);
	}
	.pool-own {
		margin: 0;
		color: var(--text-secondary);
		font-size: 13px;
	}
	@media (max-width: 560px) {
		/* Phone: Setujui gets the full row; Minta revisi and Tolak share the next; Lewati sits last. */
		.pool-list :global(.pool-card__actions) {
			display: grid;
			grid-template-columns: 1fr 1fr;
		}
		.pool-act__gap {
			display: none;
		}
		.pool-list :global(.pool-act) {
			justify-content: center;
		}
		.pool-list :global(.pool-act--main) {
			grid-column: 1 / -1;
			grid-row: 1;
		}
		.pool-list :global(.pool-act--decline) {
			grid-column: 2;
			grid-row: 2;
		}
		.pool-list :global(.pool-card__actions form) {
			grid-column: 1 / -1;
			grid-row: 3;
		}
		.pool-list :global(.pool-card__actions form [data-slot='button']) {
			width: 100%;
			justify-content: center;
		}
	}
	:global(.pool-dialog) {
		max-height: calc(100dvh - 2rem);
		overflow-y: auto;
		gap: 14px !important;
		padding: 20px !important;
		background: var(--surface) !important;
	}
	@media (min-width: 640px) {
		:global(.pool-dialog) {
			max-width: 480px !important;
		}
	}
	:global(.pool-dialog__title) {
		font-size: 17px !important;
		font-weight: 650;
		letter-spacing: -0.015em;
	}
	:global(.pool-dialog__summary) {
		display: flex;
		flex-direction: column;
		gap: 2px;
		margin-top: 2px;
	}
	.pool-dialog__what {
		color: var(--text);
		font-weight: 550;
		overflow-wrap: anywhere;
	}
	.pool-dialog__meta {
		color: var(--text-secondary);
	}
</style>
