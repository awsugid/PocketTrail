<script lang="ts">
	import { page } from '$app/state';
	import { Button } from '#lib/components/ui/button/index.ts';
	import AuthFrame from '#lib/components/AuthFrame.svelte';
	import Icon, { type IconName } from '#lib/components/Icon.svelte';
	import { guard } from '#lib/forms.ts';

	// Error states share the auth frame. They never name an organization: a
	// non-member must not learn what an organization URL belongs to.
	const kind = $derived(page.error?.kind);
	const titles: Record<number, string> = {
		400: "That didn't save",
		403: "You don't have access to this page",
		404: 'Page not found',
		409: 'Someone else changed this',
		503: 'PocketTrail is temporarily unavailable'
	};
	const title = $derived(
		kind === 'no-access'
			? "You don't have access to this organization"
			: kind === 'invite-invalid'
				? 'This invitation link no longer works'
				: (titles[page.status] ?? 'Something went wrong')
	);
	const icon: IconName = $derived(kind === 'invite-invalid' ? 'clock' : page.status === 404 ? 'info' : 'alert');
	const here = $derived(`${page.url.pathname}${page.url.search}`);
</script>

<svelte:head>
	<title>{title} · PocketTrail</title>
</svelte:head>

<AuthFrame>
	<span class="auth-badge"><Icon name={icon} size={22} /></span>
	<h1>{title}</h1>

	{#if kind === 'no-access'}
		<p class="auth-lede">
			{#if page.error?.email}<span>You're signed in as <strong>{page.error.email}</strong>.</span>{' '}{/if}<span>You may have been removed,
			or you used a different Google account. If this is a mistake, ask an organizer to invite you again.</span>
		</p>
		<div class="auth-actions">
			<a class="btn btn--primary" href="/orgs">My organizations</a>
			{#if page.error?.csrf}
				<form method="POST" action="/logout" use:guard>
					<input type="hidden" name="csrf_token" value={page.error.csrf} />
					<input type="hidden" name="next" value={here} />
					<Button type="submit" variant="outline"><Icon name="refresh" size={16} />Switch account</Button>
				</form>
			{/if}
		</div>
	{:else if kind === 'invite-invalid'}
		<p class="auth-lede">Invitations work once and expire after 7 days. Ask the organizer who invited you to send a new one.</p>
		<div class="auth-actions">
			<a class="btn btn--primary" href="/login">Sign in</a>
			<a class="btn" href="/orgs">Go to my organizations</a>
		</div>
		<p class="auth-hint">For your privacy we don't say which organization this was for, or whether the link was used, expired or revoked.</p>
	{:else}
		{#if page.status === 400 || page.status === 409}
			<p class="auth-lede">Nothing was saved. Go back to keep what you typed.</p>
		{:else if page.status === 404}
			<p class="auth-lede">The link may be old, or the page may have moved.</p>
		{:else if page.status === 503}
			<p class="auth-lede">Try again in a few minutes.</p>
		{/if}
		{#if page.error?.message && page.status !== 503}
			<details class="auth-details">
				<summary>Details</summary>
				<p>{page.error.message}</p>
			</details>
		{/if}
		<div class="auth-actions">
			<a class="btn btn--primary" href="/orgs">My organizations</a>
			{#if page.status === 400 || page.status === 409}
				<button type="button" class="btn" onclick={() => history.back()}><Icon name="back" size={16} />Go back</button>
			{/if}
		</div>
	{/if}
	<p class="auth-status">Error {page.status}</p>
</AuthFrame>
