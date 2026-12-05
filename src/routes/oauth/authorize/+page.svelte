<script lang="ts">
	import { page } from '$app/state';
	import { Button } from '#lib/components/ui/button/index.ts';
	import AuthFrame from '#lib/components/AuthFrame.svelte';
	import BrandMark from '#lib/components/BrandMark.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import { initials } from '#lib/components/list/helpers.ts';
	import OrgAvatar from '#lib/components/OrgAvatar.svelte';
	import { CONSENT_FINE_PRINT, CONSENT_NEVER, consentCoverage, scopeLabels } from '#lib/consent.ts';
	import { guard, submit } from '#lib/forms.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const coverage = $derived(consentCoverage(data.clientName, data.grant));
	const abilities = $derived(scopeLabels(data.scopes));
	const here = $derived(`${page.url.pathname}${page.url.search}`);
</script>

<svelte:head><title>Connect {data.clientName} · PocketTrail</title></svelte:head>

<AuthFrame wide>
	<div class="consent-handshake" aria-hidden="true">
		<BrandMark size={40} />
		<span class="consent-handshake__dots"><i></i><i></i><i></i><i></i></span>
		<span class="consent-handshake__client">{initials(data.clientName).slice(0, 1)}</span>
	</div>
	<h1>Connect {data.clientName} to PocketTrail</h1>
	<div class="consent-who">
		<span>Signed in as {data.userName}{data.userEmail && data.userEmail !== data.userName ? ` · ${data.userEmail}` : ''}</span>
		<form method="POST" action="/logout" use:guard>
			<input type="hidden" name="csrf_token" value={data.csrf} />
			<input type="hidden" name="next" value={here} />
			<button type="submit" class="link-button">Switch account</button>
		</form>
	</div>

	<section class="consent-verify" aria-labelledby="verify-heading">
		<h2 id="verify-heading"><Icon name="alert" size={16} />Check this is the app you meant to connect</h2>
		<dl>
			<dt>App</dt>
			<dd>{data.clientName} <span class="muted">(name is self-reported)</span></dd>
			{#if data.clientHost}<dt>Client host</dt><dd>{data.clientHost}</dd>{/if}
			<dt>Returns to</dt>
			<dd class="mono">{data.callback}</dd>
			<dt>Client ID</dt>
			<dd class="mono">{data.clientId}</dd>
		</dl>
	</section>

	<section class="consent-coverage" aria-labelledby="coverage-heading">
		<h2 id="coverage-heading"><span class="consent-coverage__icon"><Icon name="people" size={16} /></span>{coverage.title}</h2>
		{#if data.organizations.length}
			<ul class="consent-orgs" aria-label="Your organizations today">
				{#each data.organizations as org (org.slug)}
					<li><OrgAvatar name={org.name} logoUrl={org.logoUrl} size={22} />{org.name}</li>
				{/each}
			</ul>
		{:else}
			<p class="muted">You don't belong to any organization yet.</p>
		{/if}
		<p class="consent-coverage__body">{coverage.body}</p>
	</section>

	<section class="consent-scopes" aria-labelledby="can-heading">
		<h2 id="can-heading">It will be able to</h2>
		<ul class="consent-list">
			{#each abilities as ability (ability)}
				<li><Icon name="check" size={16} class="consent-list__yes" />{ability}</li>
			{/each}
		</ul>
		<h2 id="cannot-heading" class="consent-scopes__never">It won't be able to</h2>
		<ul class="consent-list consent-list--never" aria-labelledby="cannot-heading">
			{#each CONSENT_NEVER as item (item)}
				<li><Icon name="minus" size={16} />{item}</li>
			{/each}
		</ul>
	</section>

	<form method="POST" class="consent-actions" use:submit>
		<input type="hidden" name="csrf_token" value={data.csrf} />
		<Button type="submit" name="decision" value="allow">Allow access</Button>
		<Button type="submit" variant="outline" name="decision" value="deny" formnovalidate>Cancel</Button>
	</form>
	<p class="consent-fine">{CONSENT_FINE_PRINT}</p>
</AuthFrame>
