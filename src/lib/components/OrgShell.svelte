<script lang="ts">
 import * as Tooltip from '#lib/components/ui/tooltip/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { page } from '$app/state';
	import { afterNavigate } from '$app/navigation';
	import type { Snippet } from 'svelte';
	import Icon, { type IconName } from './Icon.svelte';
	import Topbar from './Topbar.svelte';
	import OrgAvatar from './OrgAvatar.svelte';

	interface Props {
		user: { id: string; name: string; email: string; picture: string | null; isPlatformAdmin: boolean };
		org: { slug: string; name: string; logoUrl?: string | null; role?: string | null; canManageLogo?: boolean; notificationsEnabled: boolean; synthetic: boolean };
		organizations: Array<{ slug: string; name: string; logoUrl?: string | null; role?: string | null }>;
		access: { finance: boolean; inventory: boolean; actions?: boolean; document?: boolean };
		csrfToken: string;
		active: string;
		children: Snippet;
	}

	let { user, org, organizations, access, csrfToken, active, children }: Props = $props();

	let navOpen = $state(false);

	afterNavigate(({ shallow, type }) => {
		if (shallow && type === 'goto') return;

		navOpen = false;
		document.cookie = `pt_org_${encodeURIComponent(user.id)}=${encodeURIComponent(org.slug)}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
	});

	// At phone width the sidebar is a drawer: out of the tab order and the
	// accessibility tree while closed; while open, everything behind the scrim is
	// inert so Tab cannot escape to it.
	let narrow = $state(false);
	$effect(() => {
		const query = matchMedia('(max-width: 800px)');
		const sync = () => narrow = query.matches;
		sync();
		query.addEventListener('change', sync);
		return () => query.removeEventListener('change', sync);
	});
	const drawerOpen = $derived(narrow && navOpen);

	// Phone drawer: focus the first link on open; closing (Escape, scrim, link)
	// returns focus to the menu button unless navigation already moved on.
	// The visible menu control: the bottom-bar More (phones) or the top-bar button (768–800px drawer).
	const menuTrigger = () => [document.getElementById('bottom-more'), document.getElementById('menu-button')].find((el) => el && el.offsetParent !== null) ?? null;
	let wasOpen = false;
	$effect(() => {
		if (navOpen) document.querySelector<HTMLElement>('#org-nav a')?.focus();
		else if (wasOpen && document.activeElement?.closest('#org-nav')) menuTrigger()?.focus();
		wasOpen = navOpen;
	});
	function onKey(event: KeyboardEvent) {
		if (event.key !== 'Escape' || !navOpen) return;
		navOpen = false;
		menuTrigger()?.focus();
	}

	const nav: Array<{ key: string; label: string; path: string; icon: IconName }> = [
		{ key: 'actions', label: 'My work', path: 'actions', icon: 'actions' },
		{ key: 'transactions', label: 'Ledger', path: 'transactions', icon: 'ledger' },
		{ key: 'purposes', label: 'Purposes', path: 'purposes', icon: 'tag' },
		{ key: 'imports', label: 'Imports', path: 'imports', icon: 'imports' },
		{ key: 'inventory', label: 'Inventory', path: 'inventory', icon: 'inventory' },
		{ key: 'settings', label: 'Settings', path: 'settings', icon: 'settings' }
	];
</script>

<svelte:window onkeydown={onKey}></svelte:window>

<div class="frame">
	<Topbar
		user={user}
		csrfToken={csrfToken}
		org={org}
		organizations={organizations}
		locked={drawerOpen}
		canSearch={access.finance}
		bind:navOpen
	/>

	<div class="body">
		<nav
			class="sidebar"
			id="org-nav"
			aria-label="Organization"
			inert={narrow && !navOpen}
			data-open={navOpen ? 'true' : undefined}
		>
			{#each nav.filter((item) => item.key === 'actions'
				? access.actions ?? access.finance
				: item.key === 'inventory' ? access.inventory : access.finance) as item (item.key)}
				{#if item.key === 'settings'}<span class="sidebar__section">Organization</span>{/if}
				<Tooltip.Provider>
					<Tooltip.Root>
						<Tooltip.Trigger>
							{#snippet child({ props })}
								<a
									{...props}
									href="/org/{org.slug}/{item.path}"
									aria-current={active === item.key ? 'page' : undefined}
								>
					<Icon name={item.icon} /><span class="sidebar__label">{item.label}</span>{#if item.key === 'actions' && page.data.myWorkCount}<span class="count">{page.data.myWorkCount}</span>{/if}
				</a>{/snippet}</Tooltip.Trigger><Tooltip.Content>{item.label}</Tooltip.Content></Tooltip.Root></Tooltip.Provider>
			{/each}
			<div class="sidebar__org" role="group" aria-label="Current organization: {org.name}">
				<OrgAvatar name={org.name} logoUrl={org.logoUrl} size={36} />
				<span class="sidebar__org-text">
					<strong>{org.name}</strong>
					<span>{org.role ? `${org.role} · ` : ''}{user.name}</span>
				</span>
			</div>
		</nav>

		{#if navOpen}
			<Button
				class="scrim"
				type="button"
				tabindex={-1}
				aria-label="Close menu"
				onclick={() => {
					navOpen = false;
					menuTrigger()?.focus();
				}}
			/>
		{/if}

		<main
			class="main"
			id="main"
			tabindex="-1"
			inert={drawerOpen}
		><div class="main__inner">
					{@render children()}</div></main>
	</div>
	<nav class="bottom-nav" aria-label="Quick navigation">
		{#if access.actions ?? access.finance}<a inert={drawerOpen} href="/org/{org.slug}/actions" aria-current={active === 'actions' ? 'page' : undefined}><Icon name="actions" /><span>My work {#if page.data.myWorkCount}<span class="count">{page.data.myWorkCount}</span>{/if}</span></a>{/if}
		{#if access.finance}<a inert={drawerOpen} href="/org/{org.slug}/transactions" aria-current={active === 'transactions' ? 'page' : undefined}><Icon name="ledger" /><span>Ledger</span></a>
		{#if access.document}<a inert={drawerOpen} class="bottom-nav__add" href="/org/{org.slug}/transactions/new" aria-label="Record a movement"><Icon name="plus" size={20} /><span>Add</span></a>{/if}
		<a inert={drawerOpen} href="/org/{org.slug}/purposes" aria-current={active === 'purposes' ? 'page' : undefined}><Icon name="tag" /><span>Purposes</span></a>{/if}
		<button id="bottom-more" type="button" aria-expanded={navOpen} aria-controls="org-nav" onclick={() => navOpen = !navOpen}><Icon name="menu" /><span>More</span></button>
	</nav>
	<noscript><nav class="nojs-org-nav" aria-label="Organization navigation">{#if access.finance}<a href="/org/{org.slug}/imports">Imports</a> <a href="/org/{org.slug}/settings">Settings</a> {/if}{#if access.inventory}<a href="/org/{org.slug}/inventory">Inventory</a>{/if}</nav></noscript>
</div>

<style>
	.sidebar__org {
		display: flex;
		align-items: center;
		gap: 10px;
		margin-top: auto;
		padding: 10px;
		border-radius: var(--radius-control);
		background: var(--nav-hover);
		color: var(--nav-text);
	}

	.sidebar__org-text {
		display: flex;
		flex-direction: column;
		min-width: 0;
		font-size: 12px;
		line-height: 1.3;
	}

	.sidebar__org-text strong {
		display: -webkit-box;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		color: #fff;
		font-size: 13px;
		font-weight: 650;
		overflow-wrap: anywhere;
	}

	.sidebar__org-text span {
		overflow: hidden;
		color: var(--nav-muted);
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* The 64px rail keeps only the logo; the name stays in the top bar. */
	@media (max-width: 1100px) and (min-width: 801px) {
		.sidebar__org {
			justify-content: center;
			padding: 6px 0;
			background: none;
		}

		.sidebar__org-text {
			display: none;
		}
	}
</style>
