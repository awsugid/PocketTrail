<script lang="ts">
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import Select from '#lib/components/ui/FormSelect.svelte';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import SettingsHeader from '#lib/components/settings/SettingsHeader.svelte';
	import SettingsIcon from '#lib/components/settings/SettingsIcon.svelte';
	import MemberRow from '#lib/components/settings/MemberRow.svelte';
	import { flashText } from '#lib/components/settings/flash.ts';
	import { guard, submit } from '#lib/forms.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form?: ActionData } = $props();

	const s = $derived(data.settings);
	const slug = $derived(data.shell.org.slug);

	let filterQuery = $state('');
	const peopleMembers = $derived(s.members.filter((member) => !member.invited));
	const activeCount = $derived(peopleMembers.filter((member) => member.active).length);

	const invitedRoleByEmail = $derived.by(() => {
		const rolesById = new Map(s.roles.map((role) => [role.id, role.name]));
		const map = new Map<string, string>();
		for (const member of s.members) {
			if (!member.invited) continue;
			const roleName = rolesById.get(member.roleId);
			if (roleName) map.set(member.email.toLowerCase(), roleName);
		}
		return map;
	});

	const filteredMembers = $derived.by(() => {
		const q = filterQuery.trim().toLowerCase();
		if (!q) return peopleMembers;
		return peopleMembers.filter(
			(member) =>
				member.name.toLowerCase().includes(q) ||
				member.email.toLowerCase().includes(q) ||
				member.handle.toLowerCase().includes(q)
		);
	});

	// Without JavaScript a rejected form reloads the page with its message here.
	const failure = $derived(form && 'message' in form ? String(form.message) : '');

	const mailStatuses: Record<string, () => string> = {
		sent: () => m.people_mail_status_sent(),
		failed: () => m.people_mail_status_failed(),
		pending: () => m.people_mail_status_pending(),
		superseded: () => m.people_mail_status_superseded()
	};
	const mailLine = (status: string | null, attempts: number) => {
		const label = status === null ? m.people_mail_status_none() : (mailStatuses[status]?.() ?? status);
		return attempts === 1 ? m.people_mail_line_one({ status: label, count: 1 }) : m.people_mail_line_other({ status: label, count: attempts });
	};
	const disabledMailErrors = new Set([
		'Email delivery is disabled in this environment.',
		'Email delivery is disabled (EMAIL_DELIVERY_ENABLED).'
	]);
	const displayMailError = (errorText: string | null) => {
		if (!errorText) return null;
		return disabledMailErrors.has(errorText) ? m.people_mail_disabled() : errorText;
	};
</script>

<svelte:head>
	<title>{m.settings_nav_people()} · {data.shell.org.name}</title>
</svelte:head>

<OrgShell {...data.shell} active="settings">
	<SettingsHeader
		title={m.settings_nav_people()}
		icon="people"
		subtitle={m.people_subtitle()}
		current="people"
		can={s.can}
		slug={slug}
	/>

	{#if s.msg}<Notice tone="success">{flashText(s.msg)}</Notice>{/if}
	{#if failure}<Notice tone="danger">{failure}</Notice>{/if}

	{#if !s.can.members}
		<Notice tone="warning">{m.people_needs_permission()}</Notice>
	{:else}
		<div class="stack">
			<section class="panel" id="invite-person" aria-labelledby="invite-heading">
				<div class="panel__head">
					<Icon name="plus" size={16} /><h2 id="invite-heading">{m.people_invite_heading()}</h2>
				</div>
				<div class="panel__body">
					<form method="POST" action="?/addMember" class="form" use:submit={{ reset: true }}>
						<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
						<div class="form-grid">
							<div class="field">
								<Label for="member-identity">{m.people_field_email()} <span class="req" aria-hidden="true">*</span></Label>
								<Input class="invite-input" id="member-identity" name="email" type="email" required />
							</div>
							<div class="field">
								<Label for="member-role">{m.people_field_role()} <span class="req" aria-hidden="true">*</span></Label>
								<div class="invite-select">
									<Select id="member-role" name="role_id" items={s.roles.map((role) => ({ value: String(role.id), label: role.name }))} required />
								</div>
							</div>
						</div>
						<div class="form-actions">
							<Button class="invite-submit" type="submit" variant="default"><Icon name="plus" size={16} />{m.people_add()}</Button>
						</div>
						<p class="hint">
							{m.people_invite_hint()}{#if !data.invitationDeliveryEnabled}{' '}{m.people_delivery_disabled()}{/if}
						</p>
					</form>
				</div>
			</section>

			<div class="people-bar">
				<div class="people-bar__title">
					<h2 id="members-heading">{m.settings_nav_people()}</h2>
					<span class="count-pill">
						{m.people_count_active({ count: activeCount })}
					</span>
				</div>
				<div class="people-bar__search">
					<Label class="visually-hidden" for="people-filter">{m.people_filter_label()}</Label>
					<span class="people-bar__search-icon" aria-hidden="true">
						<SettingsIcon name="search" size={15} />
					</span>
					<Input
						id="people-filter"
						type="search"
						placeholder={m.people_filter_placeholder()}
						bind:value={filterQuery}
						class="people-bar__search-input"
					/>
				</div>
			</div>

			<section class="panel members-panel" aria-labelledby="members-heading">
				<div class="members-head" aria-hidden="true">
					<span>{m.people_col_member()}</span>
					<span>{m.people_col_email()}</span>
					<span>{m.people_col_role()}</span>
					<span></span>
				</div>
				{#if filteredMembers.length === 0}
					<Empty icon="people" title={m.people_no_match({ query: filterQuery.trim() })} inline />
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
					{m.people_footnote_google()}
					{#if s.can.notifications}
						<a href="/org/{slug}/settings/notifications">{m.people_footnote_manage_link()}</a>
					{:else}
						{m.people_footnote_manage_plain()}
					{/if}
					{#if !data.invitationDeliveryEnabled}
						{m.people_delivery_disabled()}
					{/if}
				</span>
			</p>

			<section class="panel" aria-labelledby="invitations-heading">
				<div class="invitations-head">
					<div class="invitations-head__text">
						<h2 id="invitations-heading">{m.people_invites_heading()}</h2>
						<p class="invitations-head__sub">
							{m.people_invites_sub({ org: data.shell.org.name })}
						</p>
					</div>
					<span class="count-pill">{m.people_invites_count({ count: s.invitations.length })}</span>
				</div>
				{#if s.invitations.length > 0}
					<ul class="rows">
						{#each s.invitations as invitation (invitation.id)}
							{@const invitedRole = invitedRoleByEmail.get(invitation.email.toLowerCase())}
							{@const mailError = displayMailError(invitation.mail_error)}
							<li class="invite-row">
								<div class="rows__main">
									<div class="invite-row__title">
										<strong>{invitation.email}</strong>
										<span class="badge badge--muted">{m.member_row_invited()}</span>
										{#if invitedRole}<span class="badge badge--info">{invitedRole}</span>{/if}
									</div>
									<span class="rows__sub">
										{mailLine(invitation.mail_status, invitation.mail_attempts ?? 0)}
										{#if mailError} · {mailError}{/if}
									</span>
								</div>
								<div class="rows__actions invite-row__actions">
									<form method="POST" action="/org/{slug}/settings/invitations/{invitation.id}/resend" use:guard>
										<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
										<Button class="invite-row__btn" type="submit" variant="outline" size="sm" aria-label={m.people_resend_aria({ email: invitation.email })}>
											<Icon name="mail" size={14} />{m.people_resend()}
										</Button>
									</form>
									<form
										method="POST"
										action="/org/{slug}/settings/invitations/{invitation.id}/revoke"
										use:guard={{
											confirm: m.people_revoke_confirm(),
											confirmLabel: m.people_revoke_confirm_label()
										}}
									>
										<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
										<Button class="invite-row__btn" type="submit" variant="destructive" size="sm" aria-label={m.people_revoke_aria({ email: invitation.email })}>
											<Icon name="close" size={14} />{m.people_revoke()}
										</Button>
									</form>
								</div>
							</li>
						{/each}
					</ul>
				{:else}
					<Empty icon="mail" title={m.people_invites_empty()} inline />
				{/if}
			</section>
		</div>
	{/if}
</OrgShell>

<style>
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
		grid-template-columns: minmax(190px, 1.35fr) minmax(180px, 1fr) minmax(170px, 240px) 150px;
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

	.invite-row__title {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px;
	}

	.invite-select :global([data-slot='select-trigger']),
	.invite-select :global(select),
	:global(.invite-input) {
		border-color: var(--control-edge);
	}

	@media (max-width: 720px) {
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
