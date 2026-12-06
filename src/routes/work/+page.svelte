<script lang="ts">
	import AccountShell from '#lib/components/AccountShell.svelte';
	import Empty from '#lib/components/Empty.svelte';
	import OrgAvatar from '#lib/components/OrgAvatar.svelte';
	import Icon, { type IconName } from '#lib/components/Icon.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import { fmtDate } from '#lib/fmt.ts';
	import { fmtMoney } from '#lib/money.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const hasClaims = $derived(data.claims.needsRevision.length > 0 || data.claims.poolCount > 0);

	const kinds: Record<string, { label: string; icon: IconName }> = {
		explain: { label: 'Explain', icon: 'comment' },
		ready: { label: 'Document', icon: 'file' },
		review: { label: 'Review', icon: 'approve' },
		import: { label: 'Import', icon: 'imports' },
		waiting: { label: 'Waiting', icon: 'clock' }
	};
</script>

<svelte:head><title>My work · PocketTrail</title></svelte:head>

<AccountShell user={data.user} csrfToken={data.csrfToken}>
	<PageHead title="My work" icon="actions" />
	<p class="muted work-lede">
		{data.total === 0 ? 'Nothing is waiting for you' : `${data.total} ${data.total === 1 ? 'item is' : 'items are'} waiting for you`} across your organizations.
	</p>

	<div class="stack">
		{#if hasClaims}
			<section class="panel" aria-labelledby="claims-work">
				<div class="panel__head work-org">
					<Icon name="receipt" size={20} />
					<h2 id="claims-work">{m.work_claims_heading()}</h2>
					<span class="count" aria-label={m.nav_claims_waiting({ count: data.claims.count })}>{data.claims.count}</span>
					<a class="work-org__open" href="/reimburse">{m.claim_list_heading()}<Icon name="chevron" size={16} /></a>
				</div>
				<ul class="rows rows--link">
					{#each data.claims.needsRevision as claim (claim.id)}
						<li>
							<a href={claim.href}>
								<span class="work-kind work-kind--claim"><Icon name="comment" size={14} />{m.claim_status_changes_requested()}</span>
								<span class="rows__main">
									<strong>{claim.title}</strong>
									<span class="rows__sub">{[fmtDate(claim.purchaseDate), claim.orgName].filter(Boolean).join(' · ')}</span>
								</span>
								<span class="work-amount">{fmtMoney(claim.amountMinor)}</span>
								<Icon name="chevron" size={16} class="tail" />
							</a>
						</li>
					{/each}
					{#if data.claims.poolCount > 0}
						<li>
							<a href="/reimburse/masuk">
								<span class="work-kind work-kind--claim"><Icon name="clock" size={14} />{m.claim_status_waiting()}</span>
								<span class="rows__main">
									<strong>{m.nav_claims_inbox()}</strong>
									<span class="rows__sub">{m.work_claims_inbox_waiting({ count: data.claims.poolCount })}</span>
								</span>
								<Icon name="chevron" size={16} class="tail" />
							</a>
						</li>
					{/if}
				</ul>
			</section>
		{/if}
		{#each data.groups as group (group.org.id)}
			<section class="panel" aria-labelledby="org-{group.org.id}">
				<div class="panel__head work-org">
					<OrgAvatar name={group.org.name} logoUrl={group.org.logoUrl} size={26} />
					<h2 id="org-{group.org.id}">{group.org.name}</h2>
					<span class="count" aria-label="{group.myWorkCount} waiting">{group.myWorkCount}</span>
					<a class="work-org__open" href="/org/{group.org.slug}/actions">Open<span class="visually-hidden"> My work in {group.org.name}</span><Icon name="chevron" size={16} /></a>
				</div>
				{#if group.items.length}
					<ul class="rows rows--link">
						{#each group.items as item (item.href + item.kind)}
							<li>
								<a href={item.href}>
									<span class="work-kind work-kind--{item.kind}"><Icon name={kinds[item.kind]?.icon ?? 'actions'} size={14} />{kinds[item.kind]?.label ?? item.kind}</span>
									<span class="rows__main">
										<strong>{item.title}</strong>
										<span class="rows__sub">{[item.subtitle, item.date ? fmtDate(item.date) : ''].filter(Boolean).join(' · ')}</span>
									</span>
									{#if item.amountMinor !== null}<span class="work-amount">{fmtMoney(item.amountMinor)}</span>{/if}
									<Icon name="chevron" size={16} class="tail" />
								</a>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="panel__body muted">Nothing waiting here.</p>
				{/if}
			</section>
		{:else}
			{#if !hasClaims}
				<div class="panel">
					<Empty icon="org" title="You're not in an organization yet">
						<p>Ask an organizer to invite your Google account.</p>
						<a class="btn btn--primary" href="/reimburse/baru"><Icon name="camera" size={16} />{m.claim_new_cta()}</a>
					</Empty>
				</div>
			{/if}
		{/each}
	</div>
</AccountShell>
