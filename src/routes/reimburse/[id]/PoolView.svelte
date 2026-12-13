<script lang="ts">
	// A pool reviewer's view of /reimburse/[id]: only the redacted pool projection
	// (ADR 0012 §3) and the four pool actions. Setujui and Minta revisi move the claim into
	// the organization picked here; afterwards this page becomes that organization's view.
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import AccountShell from '#lib/components/AccountShell.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import Notice from '#lib/components/Notice.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import ClaimDecisionForm from '#lib/components/claims/ClaimDecisionForm.svelte';
	import DuplicateNotice from '#lib/components/claims/DuplicateNotice.svelte';
	import PoolClaimCard from '#lib/components/claims/PoolClaimCard.svelte';
	import { reviewErrorText } from '#lib/components/claims/errors.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { PageData } from './$types';

	let { data }: { data: Extract<PageData, { view: 'pool' }> } = $props();

	type Choice = 'approve' | 'changes' | 'decline';
	const FROM_PARAM: Record<string, Choice> = { setujui: 'approve', revisi: 'changes', tolak: 'decline' };
	let choice = $state<Choice | null>(FROM_PARAM[page.url.searchParams.get('aksi') ?? ''] ?? null);
	let failure = $state<string | null>(null);

	const choices: { kind: Choice; label: () => string; icon: 'check' | 'pencil' | 'close' }[] = [
		{ kind: 'approve', label: m.claim_review_approve, icon: 'check' },
		{ kind: 'changes', label: m.claim_review_changes, icon: 'pencil' },
		{ kind: 'decline', label: m.claim_review_decline, icon: 'close' }
	];

	async function done(kind: Choice) {
		if (kind === 'decline') await goto('/reimburse/masuk?selesai=tolak', { invalidateAll: true });
		else await goto(`/reimburse/${data.claim.id}?selesai=${kind === 'approve' ? 'setujui' : 'revisi'}`, { invalidateAll: true, replace: true });
	}

	function ignore(node: HTMLFormElement) {
		return enhance(node, () => {
			failure = null;
			return async ({ result }) => {
				if (result.type === 'failure') failure = reviewErrorText((result.data as { code?: string } | undefined)?.code);
				else await goto(result.type === 'success' && data.claim.ignored ? `/reimburse/${data.claim.id}` : '/reimburse/masuk', { invalidateAll: true });
			};
		});
	}
</script>

<svelte:head><title>{m.claim_detail_tab_title()} · PocketTrail</title></svelte:head>

<AccountShell user={data.user} csrfToken={data.csrfToken}>
	<PageHead title={data.claim.description} back={{ href: '/reimburse/masuk', label: m.claim_pool_heading() }}>
		{#snippet meta()}<span class="badge badge--review"><Icon name="inbox" size={12} />{m.claim_pool_in_pool()}</span>{/snippet}
	</PageHead>

	<div class="stack pool-view">
		<PoolClaimCard claim={data.claim} expiresInDays={data.expiresInDays} />

		{#if data.claim.possibleDuplicate}
			<div>
				<DuplicateNotice sameReceipt={data.claim.duplicateReasons.includes('same_receipt')} sameDetails={false} />
				{#if data.claim.duplicateReasons.includes('same_details')}<p class="hint">{m.claim_pool_duplicate_details()}</p>{/if}
				{#if data.relatedClaimIds.length}
					<p class="hint">{m.claim_review_related()} {#each data.relatedClaimIds as id, index}{#if index > 0}, {/if}<a href="/reimburse/{id}">#{id}</a>{/each}</p>
				{/if}
			</div>
		{/if}

		{#if data.claim.isOwn}
			<Notice>{m.claim_pool_own_hint()}</Notice>
		{:else}
			<section class="panel" aria-labelledby="decide-heading">
				<div class="panel__head"><Icon name="approve" size={16} /><h2 id="decide-heading">{m.claim_review_decide_heading()}</h2></div>
				<div class="panel__body stack">
					<div class="decide-choices" role="group" aria-label={m.claim_review_decide_heading()}>
						{#each choices as item (item.kind)}
							<Button
								type="button"
								class="decide-choice"
								variant={choice === item.kind ? 'default' : 'outline'}
								aria-pressed={choice === item.kind}
								onclick={() => (choice = item.kind)}
							><Icon name={item.icon} size={16} />{item.label()}</Button>
						{/each}
						<form method="POST" action="?/{data.claim.ignored ? 'unignore' : 'ignore'}&kembali=1" use:ignore class="decide-skip">
							<input type="hidden" name="csrf_token" value={data.csrfToken} />
							<Button type="submit" variant="outline"><Icon name={data.claim.ignored ? 'refresh' : 'minus'} size={16} />{data.claim.ignored ? m.claim_pool_unignore() : m.claim_review_ignore()}</Button>
						</form>
					</div>
					{#if failure}<p class="form-error" role="alert">{failure}</p>{/if}
					{#if choice}
						{#key choice}
							<ClaimDecisionForm
								kind={choice}
								claimId={data.claim.id}
								revision={data.claim.revision}
								csrfToken={data.csrfToken}
								claimantName={data.claim.claimant.name}
								orgs={data.orgs}
								idPrefix="detail-{choice}"
								onDone={() => done(choice!)}
							/>
						{/key}
					{:else}
						<p class="hint">{m.claim_review_decide_hint()}</p>
					{/if}
				</div>
			</section>
		{/if}
	</div>
</AccountShell>

<style>
	.pool-view {
		max-width: 720px;
	}
	.decide-choices {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.decide-skip {
		margin-left: auto;
	}
	@media (max-width: 560px) {
		.decide-choices {
			display: grid;
			grid-template-columns: 1fr 1fr 1fr;
		}
		.decide-choices :global(.decide-choice) {
			justify-content: center;
			padding-inline: 6px;
		}
		.decide-skip {
			grid-column: 1 / -1;
			margin: 0;
		}
		.decide-skip :global([data-slot='button']) {
			width: 100%;
			justify-content: center;
		}
	}
</style>
