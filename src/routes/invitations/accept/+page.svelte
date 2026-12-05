<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import AuthFrame from '#lib/components/AuthFrame.svelte';
	import GoogleSignIn from '#lib/components/GoogleSignIn.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import { initials } from '#lib/components/list/helpers.ts';
	import { fmtMoment } from '#lib/fmt.ts';
	import { guard, submit } from '#lib/forms.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const inv = $derived(data.invitation);
	const emailMatches = $derived(
		data.viewer !== null && data.viewer.email.toLowerCase() === inv.email.toLowerCase()
	);
	const daysLeft = $derived(Math.max(0, Math.ceil((Date.parse(inv.expiresAt) - Date.now()) / 86_400_000)));
	const returnHere = $derived(`/invitations/accept?token=${encodeURIComponent(data.token)}`);
</script>

<svelte:head>
	<title>Invitation · PocketTrail</title>
</svelte:head>

<AuthFrame>
	<div class="invite-hero">
		<span class="monogram" aria-hidden="true">{initials(inv.orgName)}</span>
		<p class="eyebrow">You're invited to join</p>
		<h1>{inv.orgName}</h1>
		{#if inv.inviterName}
			<p class="auth-lede">{inv.inviterName} invited you to help keep this community's books.</p>
		{/if}
	</div>

	{#if data.viewer !== null && (!data.viewer.verified || !emailMatches)}
		<Notice tone="info">
			<strong class="auth-notice-title">This invitation is for a different account</strong>
			{#if !data.viewer.verified}
				Google hasn't verified {data.viewer.email}. Sign in with {inv.email} instead.
			{:else}
				You're signed in as {data.viewer.email}. This invitation is for {inv.email}.
			{/if}
		</Notice>
	{/if}

	<dl class="facts--rows">
		<dt>Role</dt>
		<dd>{inv.roleName}</dd>
		<dt>Invited email</dt>
		<dd>{inv.email}</dd>
		{#if inv.inviterName}
			<dt>Invited by</dt>
			<dd>{inv.inviterName}{inv.inviterEmail && inv.inviterEmail !== inv.inviterName ? ` · ${inv.inviterEmail}` : ''}</dd>
		{/if}
		<dt>Expires</dt>
		<dd>in {daysLeft} {daysLeft === 1 ? 'day' : 'days'} · {fmtMoment(inv.expiresAt)}</dd>
	</dl>

	{#if data.viewer === null}
		<div class="auth-actions">
			{#if data.signIn?.googleConfigured}
				<GoogleSignIn clientId={data.signIn.googleClientId} csrfToken={data.signIn.csrfToken} text="signin_with" />
			{:else}
				<a class="btn btn--primary" href="/login"><Icon name="user" size={16} />Sign in</a>
			{/if}
		</div>
		<p class="auth-hint">Sign in with {inv.email}. Other Google accounts won't work for this invitation.</p>
	{:else if !data.viewer.verified || !emailMatches}
		<div class="auth-actions">
			<form method="POST" action="/logout" use:guard>
				<input type="hidden" name="csrf_token" value={data.viewer.csrf} />
				<input type="hidden" name="next" value={returnHere} />
				<Button type="submit" variant="default"><Icon name="refresh" size={16} />Switch account</Button>
			</form>
			<a class="btn" href="/orgs">Go to my organizations</a>
		</div>
		<p class="auth-hint">Switching keeps this invitation open: you'll come straight back here after signing in.</p>
	{:else}
		<div class="auth-actions">
			<form method="POST" action="?/accept" use:submit>
				<input type="hidden" name="csrf_token" value={data.viewer.csrf} />
				<input type="hidden" name="token" value={data.token} />
				<Button type="submit" variant="default"><Icon name="check" size={16} />Join {inv.orgName}</Button>
			</form>
		</div>
		<p class="auth-hint">You're signed in as {data.viewer.email}.</p>
	{/if}
</AuthFrame>
