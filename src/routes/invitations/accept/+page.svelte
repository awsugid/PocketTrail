<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import AuthFrame from '#lib/components/AuthFrame.svelte';
	import GoogleSignIn from '#lib/components/GoogleSignIn.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import { initials } from '#lib/components/list/helpers.ts';
	import { fmtMoment } from '#lib/fmt.ts';
	import { guard, submit } from '#lib/forms.ts';
	import * as m from '#lib/paraglide/messages.js';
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
	<title>{m.invite_tab_title()} · PocketTrail</title>
</svelte:head>

<AuthFrame>
	<div class="invite-hero">
		<span class="monogram" aria-hidden="true">{initials(inv.orgName)}</span>
		<p class="eyebrow">{m.invite_eyebrow()}</p>
		<h1>{inv.orgName}</h1>
		{#if inv.inviterName}
			<p class="auth-lede">{m.invite_lede({ name: inv.inviterName })}</p>
		{/if}
	</div>

	{#if data.viewer !== null && (!data.viewer.verified || !emailMatches)}
		<Notice tone="info">
			<strong class="auth-notice-title">{m.invite_wrong_account_title()}</strong>
			{#if !data.viewer.verified}
				{m.invite_unverified({ viewer: data.viewer.email, invited: inv.email })}
			{:else}
				{m.invite_wrong_account({ viewer: data.viewer.email, invited: inv.email })}
			{/if}
		</Notice>
	{/if}

	<dl class="facts--rows">
		<dt>{m.invite_role()}</dt>
		<dd>{inv.roleName}</dd>
		<dt>{m.invite_email()}</dt>
		<dd>{inv.email}</dd>
		{#if inv.inviterName}
			<dt>{m.invite_by()}</dt>
			<dd>{inv.inviterName}{inv.inviterEmail && inv.inviterEmail !== inv.inviterName ? ` · ${inv.inviterEmail}` : ''}</dd>
		{/if}
		<dt>{m.invite_expires()}</dt>
		<dd>{m.invite_expires_in({ count: daysLeft, when: fmtMoment(inv.expiresAt) })}</dd>
	</dl>

	{#if data.viewer === null}
		<div class="auth-actions">
			{#if data.signIn?.googleConfigured}
				<GoogleSignIn clientId={data.signIn.googleClientId} csrfToken={data.signIn.csrfToken} text="signin_with" />
			{:else}
				<Button href="/login"><Icon name="user" size={16} />{m.invite_sign_in()}</Button>
			{/if}
		</div>
		<p class="auth-hint">{m.invite_sign_in_hint({ invited: inv.email })}</p>
	{:else if !data.viewer.verified || !emailMatches}
		<div class="auth-actions">
			<form method="POST" action="/logout" use:guard>
				<input type="hidden" name="csrf_token" value={data.viewer.csrf} />
				<input type="hidden" name="next" value={returnHere} />
				<Button type="submit" variant="default"><Icon name="refresh" size={16} />{m.invite_switch_account()}</Button>
			</form>
			<Button variant="outline" href="/orgs">{m.error_go_to_orgs()}</Button>
		</div>
		<p class="auth-hint">{m.invite_switch_hint()}</p>
	{:else}
		<div class="auth-actions">
			<form method="POST" action="?/accept" use:submit>
				<input type="hidden" name="csrf_token" value={data.viewer.csrf} />
				<input type="hidden" name="token" value={data.token} />
				<Button type="submit" variant="default"><Icon name="check" size={16} />{m.invite_join({ org: inv.orgName })}</Button>
			</form>
		</div>
		<p class="auth-hint">{m.invite_signed_in_as({ email: data.viewer.email })}</p>
	{/if}
</AuthFrame>
