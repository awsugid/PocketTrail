<script lang="ts">
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import AccountShell from '#lib/components/AccountShell.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import OrgAvatar from '#lib/components/OrgAvatar.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import ClaimRow from '#lib/components/claims/ClaimRow.svelte';
	import { fmtMoment, fmtMoney } from '#lib/fmt.ts';
	import * as m from '#lib/paraglide/messages.js';
	import { guard, submit } from '#lib/forms.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	// No organization yet: this page is the claimant's home (Ajukan reimburse + their claims).
	const landing = $derived(data.organizations.length === 0);
	const firstName = $derived(data.user.name.trim().split(/\s+/)[0] || data.user.name);
	const needsRevision = $derived(data.claims.filter((claim) => claim.status === 'changes_requested'));
	const open = $derived(data.claims.filter((claim) => claim.status === 'waiting' || claim.status === 'changes_requested' || claim.status === 'approved'));
	const openTotal = $derived(open.reduce((sum, claim) => sum + claim.amountMinor, 0));
</script>

<svelte:head>
	<title>{landing ? m.home_tab_title() : m.orgs_heading()} · PocketTrail</title>
</svelte:head>

<AccountShell user={data.user} csrfToken={data.csrfToken}>
	{#if landing}
		<PageHead title={m.home_greeting({ name: firstName })} icon="receipt" />
	{:else}
		<PageHead title={m.orgs_heading()} icon="org" />
	{/if}

	{#if data.msg}<Notice tone="success">{data.msg}</Notice>{/if}

	<div class="stack">
		{#if landing}
			<section class="panel" aria-labelledby="landing-heading">
				<div class="panel__head">
					<Icon name="receipt" size={16} /><h2 id="landing-heading">{m.claim_list_heading()}</h2>
					{#if data.claims.length}<a class="landing__more" href="/reimburse">{m.home_claims_all()}<Icon name="chevron" size={16} /></a>{/if}
				</div>
				<div class="panel__body">
					<p class="landing__lead">{data.claims.length ? m.claim_list_open_summary({ count: open.length, amount: fmtMoney(openTotal) }) : m.home_lead()}</p>
					{#if needsRevision.length}
						<Notice tone="warning">{m.claim_list_needs_revision({ count: needsRevision.length })}</Notice>
					{/if}
					<div class="landing__cta">
						<Button id="landing-claim-new" href="/reimburse/baru"><Icon name="camera" size={16} />{m.claim_new_cta()}</Button>
					</div>
				</div>
				{#if data.claims.length}
					<ul class="rows rows--link panel__body--ruled">
						{#each data.claims.slice(0, 3) as claim (claim.id)}
							<ClaimRow {claim} href="/reimburse/{claim.id}" />
						{/each}
					</ul>
				{/if}
			</section>
		{/if}

		{#if data.invitations.length > 0}
			<section class="panel" aria-labelledby="invitations-heading">
				<div class="panel__head">
					<Icon name="mail" size={16} /><h2 id="invitations-heading">{m.orgs_invitations()}</h2>
					<span class="count">{data.invitations.length}</span>
				</div>
				<ul class="rows">
					{#each data.invitations as invitation (invitation.id)}
						<li>
							<div class="rows__main">
								<strong>{invitation.orgName}</strong>
								<span class="rows__sub">{m.orgs_invitation_line({ role: invitation.roleName, when: fmtMoment(invitation.expiresAt) })}</span>
							</div>
							<form method="POST" action="/invitations/{invitation.id}/accept" use:guard>
								<input type="hidden" name="csrf_token" value={data.csrfToken} />
								<Button type="submit" size="sm">
									<Icon name="check" size={16} />{m.orgs_accept()}<span class="visually-hidden"> {m.orgs_accept_for({ org: invitation.orgName })}</span>
								</Button>
							</form>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if data.organizations.length > 0}
			<section class="panel" aria-label={m.orgs_list_label()}>
				<ul class="rows rows--link">
					{#each data.organizations as org (org.slug)}
						<li>
							<a href="/org/{org.slug}">
								<OrgAvatar name={org.name} logoUrl={org.logoUrl} size={28} /><strong>{org.name}</strong>
								<Icon name="chevron" size={16} class="tail" />
							</a>
						</li>
					{/each}
				</ul>
			</section>
		{:else if data.invitations.length === 0 && !data.canCreate}
			<p class="muted">{m.home_join_hint()}</p>
		{/if}

		{#if data.canCreate}
			<section class="panel" aria-labelledby="create-heading">
				<div class="panel__head"><Icon name="plus" size={16} /><h2 id="create-heading">{m.orgs_new_heading()}</h2></div>
				<div class="panel__body">
					<form method="POST" action="/orgs?/create" class="form" use:submit={{ reset: true }}>
						<input type="hidden" name="csrf_token" value={data.csrfToken} />
						<div class="form-grid">
							<div class="field">
								<Label for="org-name">{m.orgs_field_name()} <span class="req" aria-hidden="true">*</span></Label>
								<Input id="org-name" name="name" required maxlength={120} />
							</div>
							<div class="field">
								<Label for="org-slug">{m.orgs_field_slug()} <span class="req" aria-hidden="true">*</span></Label>
								<Input
									id="org-slug"
									name="slug"
									required
									pattern="[a-z0-9\-]+"
									minlength={2}
									maxlength={48}
									title={m.orgs_error_slug()}
									placeholder="jakarta"
									aria-describedby="org-slug-hint"
								/>
								<p class="hint" id="org-slug-hint">{m.orgs_slug_hint()}</p>
							</div>
						</div>
						<div class="form-actions">
							<Button type="submit"><Icon name="plus" size={16} />{m.orgs_create()}</Button>
						</div>
					</form>
				</div>
			</section>
		{/if}
	</div>
</AccountShell>
