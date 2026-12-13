<script lang="ts">
	import { page } from '$app/state';
	import { Button } from '#lib/components/ui/button/index.ts';
	import AuthFrame from '#lib/components/AuthFrame.svelte';
	import Icon, { type IconName } from '#lib/components/Icon.svelte';
	import { guard } from '#lib/forms.ts';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import * as m from '#lib/paraglide/messages.js';

	// Error states share the auth frame. They never name an organization: a
	// non-member must not learn what an organization URL belongs to.
	const kind = $derived(page.error?.kind);
	const titles: Record<number, () => string> = {
		400: m.error_title_400,
		403: m.error_title_403,
		404: m.error_title_404,
		409: m.error_title_409,
		503: m.error_title_503
	};
	const title = $derived(
		kind === 'no-access'
			? m.error_title_no_access()
			: kind === 'no-permission'
				? m.error_title_no_permission()
				: kind === 'oauth-invalid'
					? m.error_title_oauth_invalid()
			: kind === 'invite-invalid'
				? m.error_title_invite_invalid()
				: (titles[page.status] ?? m.error_title_default)()
	);
	const icon: IconName = $derived(kind === 'invite-invalid' ? 'clock' : page.status === 404 ? 'info' : 'alert');
	const here = $derived(`${page.url.pathname}${page.url.search}`);
	// Server messages are English; show them as details only to people reading English.
	const showDetails = $derived(getLocale() === 'en' && !!page.error?.message && page.status !== 503 && kind !== 'no-permission' && kind !== 'oauth-invalid');
</script>

<svelte:head>
	<title>{title} · PocketTrail</title>
</svelte:head>

<AuthFrame>
	<span class="auth-badge"><Icon name={icon} size={22} /></span>
	<h1>{title}</h1>

	{#if kind === 'no-access'}
		<p class="auth-lede">
			{#if page.error?.email}<span>{m.error_no_access_signed_in_as({ email: page.error.email })}</span>{' '}{/if}<span>{m.error_no_access_body()}</span>
		</p>
		<div class="auth-actions">
			<Button href="/orgs">{m.error_my_organizations()}</Button>
			{#if page.error?.csrf}
				<form method="POST" action="/logout" use:guard>
					<input type="hidden" name="csrf_token" value={page.error.csrf} />
					<input type="hidden" name="next" value={here} />
					<Button type="submit" variant="outline"><Icon name="refresh" size={16} />{m.error_switch_account()}</Button>
				</form>
			{/if}
		</div>
	{:else if kind === 'no-permission'}
		<p class="auth-lede">
			{#if page.error?.email}<span>{m.error_no_access_signed_in_as({ email: page.error.email })}</span>{' '}{/if}<span>{m.error_no_permission_body()}</span>
		</p>
		<div class="auth-actions">
			<Button href="/work">{m.nav_my_work()}</Button>
			<Button href="/orgs" variant="outline">{m.error_my_organizations()}</Button>
		</div>
	{:else if kind === 'oauth-invalid'}
		<p class="auth-lede">{m.error_oauth_invalid_body()}</p>
		<div class="auth-actions">
			<Button href="/orgs">{m.error_my_organizations()}</Button>
		</div>
	{:else if kind === 'invite-invalid'}
		<p class="auth-lede">{m.error_invite_invalid_body()}</p>
		<div class="auth-actions">
			<Button href="/login">{m.error_sign_in()}</Button>
			<Button href="/orgs" variant="outline">{m.error_go_to_orgs()}</Button>
		</div>
		<p class="auth-hint">{m.error_invite_invalid_privacy()}</p>
	{:else}
		{#if page.status === 400 || page.status === 409}
			<p class="auth-lede">{m.error_nothing_saved()}</p>
		{:else if page.status === 404}
			<p class="auth-lede">{m.error_not_found_body()}</p>
		{:else if page.status === 503}
			<p class="auth-lede">{m.error_try_again_later()}</p>
		{/if}
		{#if showDetails}
			<details class="auth-details">
				<summary>{m.error_details()}</summary>
				<p>{page.error?.message}</p>
			</details>
		{/if}
		<div class="auth-actions">
			<Button href="/orgs">{m.error_my_organizations()}</Button>
			{#if page.status === 403}<Button href="/work" variant="outline">{m.nav_my_work()}</Button>{/if}
			{#if page.status === 400 || page.status === 409}
				<Button variant="outline" onclick={() => history.back()}><Icon name="back" size={16} />{m.error_go_back()}</Button>
			{/if}
		</div>
	{/if}
	<p class="auth-status">{m.error_code({ status: page.status })}</p>
</AuthFrame>
