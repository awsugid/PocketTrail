<script lang="ts">
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import Select from '#lib/components/ui/FormSelect.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import SettingsHeader from '#lib/components/settings/SettingsHeader.svelte';
	import SettingsIcon from '#lib/components/settings/SettingsIcon.svelte';
	import MemberRow from '#lib/components/settings/MemberRow.svelte';
	import { guard, submit } from '#lib/forms.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const s = $derived(data.settings);
	const slug = $derived(data.shell.org.slug);

	let filterQuery = $state('');
	const activeCount = $derived(s.members.filter((member) => member.active && !member.invited).length);
	const invitedCount = $derived(s.members.filter((member) => member.active && member.invited).length);

	const filteredMembers = $derived.by(() => {
		const q = filterQuery.trim().toLowerCase();
		if (!q) return s.members;
		return s.members.filter(
			(member) =>
				member.name.toLowerCase().includes(q) ||
				member.email.toLowerCase().includes(q) ||
				member.handle.toLowerCase().includes(q)
		);
	});

	function focusInvite() {
		const target = document.getElementById('member-identity');
		target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
		target?.focus({ preventScroll: true });
	}
</script>

<svelte:head>
	<title>People · {data.shell.org.name}</title>
</svelte:head>

<OrgShell {...data.shell} active="settings">
	<SettingsHeader
		title="People"
		icon="people"
		subtitle="Manage organization members and their access levels"
		current="people"
		can={s.can}
		slug={slug}
	>
		{#snippet actions()}
			{#if s.can.members}
				<a
					class="btn btn--primary invite-cta"
					href="#invite-person"
					onclick={(event) => {
						event.preventDefault();
						focusInvite();
					}}
				>
					<Icon name="plus" size={16} />
					<span class="invite-cta__full">Invite person</span>
					<span class="invite-cta__short">Invite</span>
				</a>
			{/if}
		{/snippet}
	</SettingsHeader>

	{#if s.msg}<Notice tone="success">{s.msg}</Notice>{/if}

	{#if !s.can.members}
		<Notice tone="warning">Managing members needs the manage-members permission.</Notice>
	{:else}
		<div class="stack">
			<div class="people-bar">
				<div class="people-bar__title">
					<h2 id="members-heading">People</h2>
					<span class="count-pill">
						{activeCount} active{#if invitedCount > 0} · {invitedCount} invited{/if}
					</span>
				</div>
				<div class="people-bar__search">
					<Label class="visually-hidden" for="people-filter">Filter people</Label>
					<span class="people-bar__search-icon" aria-hidden="true">
						<SettingsIcon name="search" size={15} />
					</span>
					<Input
						id="people-filter"
						type="search"
						placeholder="Filter people…"
						bind:value={filterQuery}
						class="people-bar__search-input"
					/>
				</div>
			</div>

			<section class="panel members-panel" aria-labelledby="members-heading">
				<div class="members-head" aria-hidden="true">
					<span>Member</span>
					<span>Email</span>
					<span>Role</span>
					<span></span>
				</div>
				{#if filteredMembers.length === 0}
					<p class="members-empty">No members match “{filterQuery.trim()}”.</p>
				{:else}
					<ul class="member-list">
						{#each filteredMembers as member (member.id)}
							<MemberRow
								{member}
								roles={s.roles}
								csrfToken={data.shell.csrfToken}
								isSelf={member.id === data.currentMembershipId}
							/>
						{/each}
					</ul>
				{/if}
			</section>

			<p class="people-footnote">
				<Icon name="mail" size={14} class="people-footnote__icon" />
				<span>
					People sign in with Google.
					{#if s.can.notifications}
						Email delivery is managed under <a href="/org/{slug}/settings/notifications">Notifications</a>.
					{:else}
						Email delivery is managed under Notifications.
					{/if}
					{#if !data.invitationDeliveryEnabled}
						Email delivery is disabled; no email is sent.
					{/if}
				</span>
			</p>

			<section class="panel" aria-labelledby="invitations-heading">
				<div class="invitations-head">
					<div class="invitations-head__text">
						<h2 id="invitations-heading">Pending invitations</h2>
						<p class="invitations-head__sub">
							Invited people can join {data.shell.org.name} the next time they sign in with Google.
						</p>
					</div>
					<span class="count-pill">{s.invitations.length} pending</span>
				</div>
				{#if s.invitations.length > 0}
					<ul class="rows">
						{#each s.invitations as invitation (invitation.id)}
							<li class="invite-row">
								<div class="rows__main">
									<strong>{invitation.email}</strong>
									<span class="rows__sub">
										Mail {invitation.mail_status ?? 'not sent'} · {invitation.mail_attempts ?? 0} attempts
										{#if invitation.mail_error} · {invitation.mail_error}{/if}
									</span>
								</div>
								<div class="rows__actions invite-row__actions">
									<form method="POST" action="/org/{slug}/settings/invitations/{invitation.id}/resend" use:guard>
										<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
										<Button class="invite-row__btn" type="submit" variant="outline" size="sm">
											<Icon name="mail" size={14} />Resend<span class="visually-hidden"> to {invitation.email}</span>
										</Button>
									</form>
									<form
										method="POST"
										action="/org/{slug}/settings/invitations/{invitation.id}/revoke"
										use:guard={{
											confirm: `Revoke invite? The link stops working, their mappings are removed, and their open transactions return to the pocket owner.`,
											confirmLabel: 'Revoke'
										}}
									>
										<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
										<Button class="invite-row__btn" type="submit" variant="destructive" size="sm">
											<Icon name="close" size={14} />Revoke<span class="visually-hidden"> invitation for {invitation.email}</span>
										</Button>
									</form>
								</div>
							</li>
						{/each}
					</ul>
				{/if}
			</section>

			<section class="panel" id="invite-person" aria-labelledby="invite-heading">
				<div class="panel__head">
					<Icon name="plus" size={16} /><h2 id="invite-heading">Invite person</h2>
				</div>
				<div class="panel__body">
					<form method="POST" action="?/addMember" class="form" use:submit={{ reset: true }}>
						<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
						<div class="form-grid">
							<div class="field">
								<Label for="member-identity">Email <span class="req" aria-hidden="true">*</span></Label>
								<Input class="invite-input" id="member-identity" name="email" type="email" required />
							</div>
							<div class="field">
								<Label for="member-role">Role <span class="req" aria-hidden="true">*</span></Label>
								<div class="invite-select">
									<Select id="member-role" name="role_id" items={s.roles.map((role) => ({ value: String(role.id), label: role.name }))} required />
								</div>
							</div>
						</div>
						<div class="form-actions">
							<Button class="invite-submit" type="submit" variant="default"><Icon name="plus" size={16} />Add person</Button>
						</div>
						<p class="hint">
							Existing users get access immediately. New users accept an invitation after signing in with Google.{#if !data.invitationDeliveryEnabled}{' '}Email delivery is disabled; no email is sent.{/if}
						</p>
					</form>
				</div>
			</section>
		</div>
	{/if}
</OrgShell>

<style>
	.invite-cta__short {
		display: none;
	}

	.people-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 10px 16px;
	}

	.people-bar__title {
		display: inline-flex;
		align-items: center;
		gap: 10px;
	}

	.people-bar__title h2 {
		margin: 0;
		font-size: 16px;
		font-weight: 650;
		letter-spacing: -0.015em;
	}

	.count-pill {
		display: inline-flex;
		align-items: center;
		padding: 3px 10px;
		border-radius: 999px;
		background: var(--neutral-bg);
		color: var(--text-secondary);
		font-size: 12px;
		font-weight: 600;
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}

	.people-bar__search {
		position: relative;
		width: min(100%, 260px);
	}

	.people-bar__search-icon {
		position: absolute;
		inset: 0 auto 0 11px;
		display: inline-flex;
		align-items: center;
		color: var(--text-secondary);
		pointer-events: none;
	}

	.people-bar__search :global(.people-bar__search-input) {
		padding-left: 34px;
		border-color: var(--control-edge);
		background: var(--surface);
	}

	.members-panel {
		overflow: visible;
	}

	.members-head {
		display: grid;
		grid-template-columns: minmax(190px, 1.35fr) minmax(180px, 1fr) minmax(170px, 240px) 40px;
		gap: 10px 16px;
		padding: 10px 16px;
		border-bottom: 1px solid var(--border);
		border-radius: var(--radius-panel) var(--radius-panel) 0 0;
		background: var(--surface-2);
		color: var(--text-secondary);
		font-size: 12px;
		font-weight: 600;
	}

	.member-list {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.members-empty {
		margin: 0;
		padding: 20px 16px;
		color: var(--text-secondary);
		font-size: 14px;
	}

	.people-footnote {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		margin: -4px 0 4px;
		color: var(--text-secondary);
		font-size: 13px;
		line-height: 1.5;
	}

	.people-footnote :global(.people-footnote__icon) {
		display: inline-block;
		margin-top: 3px;
		flex: none;
	}

	.people-footnote a {
		color: var(--text);
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	.invitations-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 14px 16px;
	}

	.invitations-head__text {
		min-width: 0;
	}

	.invitations-head h2 {
		margin: 0;
		font-size: 15px;
		font-weight: 650;
	}

	.invitations-head__sub {
		margin: 2px 0 0;
		color: var(--text-secondary);
		font-size: 13px;
	}

	.invite-select :global([data-slot='select-trigger']),
	.invite-select :global(select),
	:global(.invite-input) {
		border-color: var(--control-edge);
	}

	@media (max-width: 720px) {
		.invite-cta {
			min-height: 44px;
			padding-inline: 14px;
		}

		.invite-cta__full {
			display: none;
		}

		.invite-cta__short {
			display: inline;
		}

		.people-bar__search {
			width: 100%;
		}

		.people-bar__search :global(.people-bar__search-input) {
			min-height: 44px;
			height: 44px;
		}

		.members-head {
			display: none;
		}

		.invite-row__actions :global(.invite-row__btn) {
			min-height: 44px;
			padding-inline: 14px;
		}

		.invite-select :global([data-slot='select-trigger']),
		.invite-select :global(select),
		:global(.invite-input),
		:global(.invite-submit) {
			min-height: 44px;
		}
	}
</style>
