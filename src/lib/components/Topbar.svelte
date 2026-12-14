<script lang="ts">
 import * as Tooltip from '#lib/components/ui/tooltip/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { LOCALES } from '#lib/i18n.ts';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { guard } from '#lib/forms.ts';
	import { menu } from '#lib/menu.ts';
	import Icon from './Icon.svelte';
	import BrandMark from './BrandMark.svelte';
	import SearchIcon from '@lucide/svelte/icons/search';
	import { initials } from './list/helpers';
	import * as m from '#lib/paraglide/messages.js';
	import OrgAvatar from './OrgAvatar.svelte';
	import { page } from '$app/state';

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


	// One-click language switch: posts the same action the Profile page uses (a full page load, so
	// the new language shows at once, with or without JavaScript).
	const locale = getLocale();
	const LANGUAGE_NAMES = { id: 'Indonesia', en: 'English' } as const;
	const otherLocale = LOCALES.find((code) => code !== locale) ?? locale;

	// Reimbursement entries (root layout data; null when signed out).
	const claimNav = $derived(page.data.claimNav as { reviewer: boolean; poolCount: number } | null | undefined);
	const onInbox = $derived(page.url.pathname.startsWith('/reimburse/masuk'));
	const onClaims = $derived(page.url.pathname.startsWith('/reimburse') && !onInbox);

	// The initials always render; the photo fades in only once it has loaded,
	// so a blocked or expired picture never shows a broken-image icon.
	function photo(img: HTMLImageElement) {
		const show = () => (img.naturalWidth > 0 ? img.setAttribute('data-loaded', '') : undefined);
		if (img.complete) show();
		img.addEventListener('load', show);
		return { destroy: () => img.removeEventListener('load', show) };
	}
</script>

<header class="topbar" class:topbar--account={!org}>
	{#if org}
		<Button
			id="menu-button"
			variant="ghost"
			class="menu-button"
			type="button"
			aria-expanded={navOpen}
			aria-controls="org-nav"
			aria-label={m.topbar_menu()}
			onclick={() => (navOpen = !navOpen)}
		>
			<Icon name={navOpen ? 'close' : 'menu'} />
		</Button>
	{/if}
	<a class="brand" href="/orgs" inert={locked} aria-label={m.topbar_brand_label()}>
		<BrandMark size={28} class="brand__mark" />
		<span class="brand__text">PocketTrail</span>
	</a>

	{#if org}
		<details class="menu" use:menu inert={locked}>
			<summary class="menu__trigger menu__trigger--bordered" aria-label={m.topbar_switch_org({ name: org.name })}>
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
							{#if candidate.role}<span class="menu__sub">{candidate.slug === org.slug && !candidate.logoUrl ? m.topbar_role_no_logo({ role: candidate.role }) : candidate.role}</span>{/if}
						</span>
						{#if candidate.slug === org.slug}<Icon name="check" size={16} class="icon--check" />{/if}
					</a>
				{/each}
				<div class="menu__sep"></div>
				{#if org.canManageLogo && !org.logoUrl}
					<a class="menu__item" href="/org/{org.slug}/settings/organization"><Icon name="upload" size={16} />{m.topbar_add_logo({ name: org.name })}</a>
				{/if}
				<a class="menu__item" href="/orgs"><Icon name="inventory" size={16} />{m.topbar_all_orgs()}</a>
			</div>
		</details>
	{/if}

	{#if !org}
		<nav class="topbar-nav" aria-label={m.nav_claims_label()} inert={locked}>
			<a href="/reimburse" aria-current={onClaims ? 'page' : undefined}><Icon name="receipt" size={16} /><span>{m.nav_claims()}</span></a>
			{#if claimNav?.reviewer}
				<a href="/reimburse/masuk" aria-current={onInbox ? 'page' : undefined}>
					<Icon name="inbox" size={16} /><span>{m.nav_claims_inbox()}</span>
					{#if claimNav.poolCount}<span class="badge-count" aria-label={m.nav_claims_waiting({ count: claimNav.poolCount })}>{claimNav.poolCount}</span>{/if}
				</a>
			{/if}
		</nav>
	{/if}

	<span class="topbar__spacer"></span>
	{#if org && canSearch}<form inert={locked} class="topbar-search" action="/org/{org.slug}/transactions" role="search"><SearchIcon size={16} /><Input name="q" class="h-auto min-h-0 border-0 bg-transparent p-0 shadow-none hover:border-0" aria-label={m.topbar_search_label()} placeholder={m.topbar_search_placeholder()} /></form>{/if}

	{#if org?.synthetic}
		<Tooltip.Provider><Tooltip.Root><Tooltip.Trigger>{#snippet child({ props })}<span {...props} inert={locked} class="badge badge--info topbar__chip" role="status"><Icon name="info" size={12} /><span>{m.topbar_synthetic()}</span></span>{/snippet}</Tooltip.Trigger><Tooltip.Content>{m.topbar_synthetic_tip()}</Tooltip.Content></Tooltip.Root></Tooltip.Provider>
	{/if}

	<details class="menu" use:menu inert={locked}>
		<summary class="menu__trigger" aria-label={m.topbar_account_label({ name: user.name })}>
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
			<a class="menu__item" href="/account"><Icon name="user" size={16} />{m.topbar_profile()}</a>
			<a class="menu__item" href="/reimburse/baru"><Icon name="camera" size={16} />{m.topbar_claim_new()}</a>
			<a class="menu__item" href="/reimburse"><Icon name="receipt" size={16} />{m.topbar_claims()}</a>
			{#if user.isPlatformAdmin}
				<a class="menu__item" href="/platform"><Icon name="platform" size={16} />{m.topbar_platform_admin()}</a>
			{/if}
			<form method="POST" action="/account?/language" class="menu__language">
				<input type="hidden" name="csrf_token" value={csrfToken} />
				<input type="hidden" name="language" value={otherLocale} />
				<Button class="menu__item" type="submit" variant="ghost" aria-label={m.topbar_language_switch({ name: LANGUAGE_NAMES[otherLocale] })}>
					<Icon name="language" size={16} />
					<span>{m.topbar_language()}: {#each LOCALES as code, index (code)}{#if index > 0} / {/if}<span lang={code} class:font-semibold={code === locale}>{LANGUAGE_NAMES[code]}</span>{/each}</span>
				</Button>
			</form>
			<form method="POST" action="/logout" use:guard>
				<input type="hidden" name="csrf_token" value={csrfToken} />
				<Button class="menu__item" type="submit" variant="outline"><Icon name="logout" size={16} />{m.topbar_sign_out()}</Button>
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
