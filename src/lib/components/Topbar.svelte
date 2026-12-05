<script lang="ts">
 import * as Tooltip from '#lib/components/ui/tooltip/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { guard } from '#lib/forms.ts';
	import { menu } from '#lib/menu.ts';
	import Icon from './Icon.svelte';
	import BrandMark from './BrandMark.svelte';
	import SearchIcon from '@lucide/svelte/icons/search';
	import { initials } from './list/helpers';
	import OrgAvatar from './OrgAvatar.svelte';

	interface Props {
		user: { name: string; email?: string; picture?: string | null; isPlatformAdmin: boolean };
		csrfToken: string;
		org?: { slug: string; name: string; logoUrl?: string | null; canManageLogo?: boolean; synthetic?: boolean };
		organizations?: Array<{ slug: string; name: string; logoUrl?: string | null; role?: string | null }>;
		/** Bound by OrgShell so the phone menu button can open the sidebar. */
		navOpen?: boolean;
		/** The phone drawer is open: everything but the menu button is inert. */
		locked?: boolean;
		canSearch?: boolean;
	}

	let { user, csrfToken, org, organizations = [], navOpen = $bindable(false), locked = false, canSearch = true }: Props = $props();


	// The initials always render; the photo fades in only once it has loaded,
	// so a blocked or expired picture never shows a broken-image icon.
	function photo(img: HTMLImageElement) {
		const show = () => (img.naturalWidth > 0 ? img.setAttribute('data-loaded', '') : undefined);
		if (img.complete) show();
		img.addEventListener('load', show);
		return { destroy: () => img.removeEventListener('load', show) };
	}
</script>

<header class="topbar">
	{#if org}
		<Button
			id="menu-button"
			variant="ghost"
			class="menu-button"
			type="button"
			aria-expanded={navOpen}
			aria-controls="org-nav"
			aria-label="Menu"
			onclick={() => (navOpen = !navOpen)}
		>
			<Icon name={navOpen ? 'close' : 'menu'} />
		</Button>
	{/if}
	<a class="brand" href="/orgs" inert={locked} aria-label="PocketTrail, all organizations">
		<BrandMark size={28} class="brand__mark" />
		<span class="brand__text">PocketTrail</span>
	</a>

	{#if org}
		<details class="menu" use:menu inert={locked}>
			<summary class="menu__trigger menu__trigger--bordered" aria-label="Switch organization, current: {org.name}">
				<OrgAvatar name={org.name} logoUrl={org.logoUrl} size={24} />
				<span class="menu__label">{org.name}</span>
				<Icon name="caret" size={14} class="caret" />
			</summary>
			<div class="menu__panel">
				{#each organizations as candidate (candidate.slug)}
					<a
						class="menu__item"
						href="/org/{candidate.slug}"
						aria-current={candidate.slug === org.slug ? 'true' : undefined}
					>
						<OrgAvatar name={candidate.name} logoUrl={candidate.logoUrl} size={30} />
						<span class="menu__org">
							<span class="menu__label">{candidate.name}</span>
							{#if candidate.role}<span class="menu__sub">{candidate.role + (candidate.slug === org.slug && !candidate.logoUrl ? ' · no logo yet' : '')}</span>{/if}
						</span>
						{#if candidate.slug === org.slug}<Icon name="check" size={16} class="icon--check" />{/if}
					</a>
				{/each}
				<div class="menu__sep"></div>
				{#if org.canManageLogo && !org.logoUrl}
					<a class="menu__item" href="/org/{org.slug}/settings/organization"><Icon name="upload" size={16} />Add a logo for {org.name}</a>
				{/if}
				<a class="menu__item" href="/orgs"><Icon name="inventory" size={16} />All organizations</a>
			</div>
		</details>
	{/if}

	<span class="topbar__spacer"></span>
	{#if org && canSearch}<form inert={locked} class="topbar-search" action="/org/{org.slug}/transactions" role="search"><SearchIcon size={16} /><input name="q" aria-label="Search transactions" placeholder="Search transactions…" /></form>{/if}

	{#if org?.synthetic}
		<Tooltip.Provider><Tooltip.Root><Tooltip.Trigger>{#snippet child({ props })}<span {...props} inert={locked} class="badge badge--info topbar__chip" role="status"><Icon name="info" size={12} /><span>Synthetic data</span></span>{/snippet}</Tooltip.Trigger><Tooltip.Content>Synthetic demo data, not real records</Tooltip.Content></Tooltip.Root></Tooltip.Provider>
	{/if}

	<details class="menu" use:menu inert={locked}>
		<summary class="menu__trigger" aria-label="Account: {user.name}">
			<span class="avatar" aria-hidden="true">
				{initials(user.name)}
				{#if user.picture}
					<img use:photo src={user.picture} alt="" referrerpolicy="no-referrer" />
				{/if}
			</span>
		</summary>
		<div class="menu__panel menu__panel--end">
			<div class="menu__head">
				<strong>{user.name}</strong>
				{#if user.email}<span>{user.email}</span>{/if}
			</div>
			{#if user.isPlatformAdmin}
				<a class="menu__item" href="/platform"><Icon name="platform" size={16} />Platform admin</a>
			{/if}
			<form method="POST" action="/logout" use:guard>
				<input type="hidden" name="csrf_token" value={csrfToken} />
				<Button class="menu__item" type="submit" variant="outline"><Icon name="logout" size={16} />Sign out</Button>
			</form>
		</div>
	</details>
</header>

<style>
	.menu__org {
		display: flex;
		flex-direction: column;
		min-width: 0;
		line-height: 1.25;
	}

	.menu__sub {
		overflow: hidden;
		color: var(--text-secondary);
		font-size: 12px;
		font-weight: 400;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
