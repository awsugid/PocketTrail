<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import AuthFrame from '#lib/components/AuthFrame.svelte';
	import GoogleSignIn from '#lib/components/GoogleSignIn.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import TrustPoints from '#lib/components/TrustPoints.svelte';
	import { submit } from '#lib/forms.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	// Never an organization name here: this page is public, whatever the URL says.
	const heading = $derived(
		data.notice === 'signed-out' ? 'Sign in again' : data.notice || data.returnPageName ? 'Sign in to continue' : 'Welcome to PocketTrail'
	);
	const showLede = $derived(!data.notice && !data.returnPageName);
</script>

<svelte:head>
	<title>Sign in · PocketTrail</title>
</svelte:head>

<AuthFrame>
	{#if data.notice === 'expired'}
		<Notice tone="info">
			<strong class="auth-notice-title">Your session expired</strong>
			{#if data.returnPageName}
				Sign in again to return to {data.returnPageName}.
			{:else}
				For your security you're signed out after a while. Sign in again to continue.
			{/if}
		</Notice>
	{:else if data.notice === 'signed-out'}
		<Notice tone="success">
			<strong class="auth-notice-title">You've signed out of PocketTrail</strong>
			On a shared computer, also sign out of your Google account.
		</Notice>
	{:else if data.notice === 'google-failed'}
		<Notice tone="danger">
			<strong class="auth-notice-title">Google couldn't confirm your sign-in</strong>
			Try again, or use a different browser.
		</Notice>
	{:else if data.notice === 'retry'}
		<Notice tone="info">
			<strong class="auth-notice-title">The sign-in page timed out</strong>
			Nothing happened yet. Try again.
		</Notice>
	{:else if data.returnPageName}
		<Notice tone="info">Sign in to open {data.returnPageName}. You'll go straight there.</Notice>
	{/if}

	<p class="eyebrow">Sign in</p>
	<h1>{heading}</h1>
	{#if showLede}
		<p class="auth-lede">See your community's ledger, document expenses and review approvals. Access is by invitation.</p>
	{/if}

	{#if data.googleConfigured}
		<GoogleSignIn clientId={data.googleClientId} csrfToken={data.csrfToken} />
		<p class="auth-hint">Use the Google account your organization invited.</p>
	{:else}
		<Notice tone="warning">Google sign-in isn't set up on this server yet.</Notice>
	{/if}

	{#if data.devLoginEnabled}
		<section class="dev-fixtures" aria-labelledby="fixtures-heading">
			<p class="eyebrow" id="fixtures-heading"><Icon name="user" size={14} />Local fixtures · loopback only</p>
			<ul class="rows">
				{#each data.users as user (user.id)}
					<li>
						<form method="POST" action="?/dev" use:submit>
							<input type="hidden" name="csrf_token" value={data.csrfToken} />
							<input type="hidden" name="user_id" value={user.id} />
							<Button class="row-button" type="submit" variant="outline">
								<span class="rows__main"><strong>{user.name}</strong><span class="cell__sub">{user.email}</span></span>
								<Icon name="next" size={16} />
							</Button>
						</form>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	<hr class="auth-rule" />
	<TrustPoints class="auth-mobile-only" />
	<p class="auth-aside"><Icon name="lock" size={14} />New here? You can't sign up. Ask your organization's organizers to invite your email.</p>
</AuthFrame>
