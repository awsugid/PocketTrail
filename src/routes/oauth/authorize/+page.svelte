<script lang="ts">
	import { page } from '$app/state';
	import { Button } from '#lib/components/ui/button/index.ts';
	import AuthFrame from '#lib/components/AuthFrame.svelte';
	import BrandMark from '#lib/components/BrandMark.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import { initials } from '#lib/components/list/helpers.ts';
	import OrgAvatar from '#lib/components/OrgAvatar.svelte';
	import { consentCoverage, consentFinePrint, consentNever, scopeLabels } from '#lib/consent.ts';
	import { guard, submit } from '#lib/forms.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const coverage = $derived(consentCoverage(data.clientName, data.grant));
	const abilities = $derived(scopeLabels(data.scopes));
	const here = $derived(`${page.url.pathname}${page.url.search}`);
</script>

<svelte:head><title>{m.consent_tab_title({ client: data.clientName })} · PocketTrail</title></svelte:head>

<AuthFrame wide>
	<div class="consent-handshake" aria-hidden="true">
		<BrandMark size={40} />
		<span class="consent-handshake__dots"><i></i><i></i><i></i><i></i></span>
		<span class="consent-handshake__client">{initials(data.clientName).slice(0, 1)}</span>
	</div>
	<h1>{m.consent_heading({ client: data.clientName })}</h1>
	<div class="consent-who">
		<span>{m.consent_signed_in_as({ who: `${data.userName}${data.userEmail && data.userEmail !== data.userName ? ` · ${data.userEmail}` : ''}` })}</span>
		<form method="POST" action="/logout" use:guard>
			<input type="hidden" name="csrf_token" value={data.csrf} />
			<input type="hidden" name="next" value={here} />
			<Button type="submit" variant="link" size="sm" class="h-auto p-0">{m.consent_switch_account()}</Button>
		</form>
	</div>

	<section class="consent-verify" aria-labelledby="verify-heading">
		<h2 id="verify-heading"><Icon name="alert" size={16} />{m.consent_verify_heading()}</h2>
		<dl>
			<dt>{m.consent_verify_app()}</dt>
			<dd>{data.clientName} <span class="muted">{m.consent_verify_self_reported()}</span></dd>
			{#if data.clientHost}<dt>{m.consent_verify_host()}</dt><dd>{data.clientHost}</dd>{/if}
			<dt>{m.consent_verify_returns_to()}</dt>
			<dd class="mono">{data.callback}</dd>
			<dt>{m.consent_verify_client_id()}</dt>
			<dd class="mono">{data.clientId}</dd>
		</dl>
	</section>

	<section class="consent-coverage" aria-labelledby="coverage-heading">
		<h2 id="coverage-heading"><span class="consent-coverage__icon"><Icon name="people" size={16} /></span>{coverage.title}</h2>
		{#if data.organizations.length}
			<ul class="consent-orgs" aria-label={m.consent_orgs_label()}>
				{#each data.organizations as org (org.slug)}
					<li><OrgAvatar name={org.name} logoUrl={org.logoUrl} size={22} />{org.name}</li>
				{/each}
			</ul>
		{:else}
			<p class="muted">{m.consent_no_orgs()}</p>
		{/if}
		<p class="consent-coverage__body">{coverage.body}</p>
	</section>

	<section class="consent-scopes" aria-labelledby="can-heading">
		<h2 id="can-heading">{m.consent_can()}</h2>
		<ul class="consent-list">
			{#each abilities as ability (ability)}
				<li><Icon name="check" size={16} class="consent-list__yes" />{ability}</li>
			{/each}
		</ul>
		<h2 id="cannot-heading" class="consent-scopes__never">{m.consent_cannot()}</h2>
		<ul class="consent-list consent-list--never" aria-labelledby="cannot-heading">
			{#each consentNever() as item (item)}
				<li><Icon name="minus" size={16} />{item}</li>
			{/each}
		</ul>
	</section>

	<form method="POST" class="consent-actions" use:submit>
		<input type="hidden" name="csrf_token" value={data.csrf} />
		<Button type="submit" name="decision" value="allow">{m.consent_allow()}</Button>
		<Button type="submit" variant="outline" name="decision" value="deny" formnovalidate>{m.consent_cancel()}</Button>
	</form>
	<p class="consent-fine">{consentFinePrint()}</p>
</AuthFrame>
