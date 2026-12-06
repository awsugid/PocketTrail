<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import AuthFrame from '#lib/components/AuthFrame.svelte';
	import GoogleSignIn from '#lib/components/GoogleSignIn.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import TrustPoints from '#lib/components/TrustPoints.svelte';
	import { submit } from '#lib/forms.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	// Never an organization name here: this page is public, whatever the URL says.
	const heading = $derived(
		data.notice === 'signed-out' ? m.login_heading_again() : data.notice || data.returnPageName ? m.login_heading_continue() : m.login_heading_welcome()
	);
	const showLede = $derived(!data.notice && !data.returnPageName);
</script>

<svelte:head>
	<title>{m.login_tab_title()} · PocketTrail</title>
</svelte:head>

<AuthFrame>
	{#if data.notice === 'expired'}
		<Notice tone="info">
			<strong class="auth-notice-title">{m.login_notice_expired_title()}</strong>
			{#if data.returnPageName}
				{m.login_notice_expired_return({ pageName: data.returnPageName })}
			{:else}
				{m.login_notice_expired_plain()}
			{/if}
		</Notice>
	{:else if data.notice === 'signed-out'}
		<Notice tone="success">
			<strong class="auth-notice-title">{m.login_notice_signed_out_title()}</strong>
			{m.login_notice_signed_out_body()}
		</Notice>
	{:else if data.notice === 'google-failed'}
		<Notice tone="danger">
			<strong class="auth-notice-title">{m.login_notice_google_failed_title()}</strong>
			{m.login_notice_google_failed_body()}
		</Notice>
	{:else if data.notice === 'retry'}
		<Notice tone="info">
			<strong class="auth-notice-title">{m.login_notice_retry_title()}</strong>
			{m.login_notice_retry_body()}
		</Notice>
	{:else if data.returnPageName}
		<Notice tone="info">{m.login_notice_return({ pageName: data.returnPageName })}</Notice>
	{/if}

	<p class="eyebrow">{m.login_eyebrow()}</p>
	<h1>{heading}</h1>
	{#if showLede}
		<p class="auth-lede">{m.login_lede()}</p>
	{/if}

	{#if data.googleConfigured}
		<GoogleSignIn clientId={data.googleClientId} csrfToken={data.csrfToken} />
		<p class="auth-hint">{m.login_hint_google_account()}</p>
	{:else}
		<Notice tone="warning">{m.login_google_not_configured()}</Notice>
	{/if}

	{#if data.devLoginEnabled}
		<section class="dev-fixtures" aria-labelledby="fixtures-heading">
			<p class="eyebrow" id="fixtures-heading"><Icon name="user" size={14} />{m.login_fixtures_eyebrow()}</p>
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
	<p class="auth-aside"><Icon name="lock" size={14} />{m.login_new_here()}</p>
</AuthFrame>
