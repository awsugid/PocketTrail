<script lang="ts">
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import Select from '#lib/components/ui/FormSelect.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import { initials } from '#lib/components/list/helpers.ts';
	import { enhanced } from '#lib/controls.svelte.ts';
	import { submit, unsavedGuard } from '#lib/forms.ts';
	import * as m from '#lib/paraglide/messages.js';

	interface Member {
		id: number;
		name: string;
		email: string;
		handle: string;
		roleId: number;
		active: boolean;
		invited: boolean;
	}

	interface Props {
		member: Member;
		roles: Array<{ id: number; name: string }>;
		csrfToken: string;
		isSelf: boolean;
	}

	let { member, roles, csrfToken, isSelf }: Props = $props();

	let roleDraft = $derived(String(member.roleId));
	const roleDirty = $derived(roleDraft !== String(member.roleId));
	let roleForm = $state<HTMLFormElement | null>(null);

	// The select is not a native control, so tell the form (and its unsaved-changes guard) about the edit.
	const markEdited = () => roleForm?.dispatchEvent(new Event('change'));
	function cancelEdit() {
		roleDraft = String(member.roleId);
		roleForm?.dispatchEvent(new Event('reset'));
	}

	const roleItems = $derived(roles.map((role) => ({ value: String(role.id), label: role.name })));
	const revokeOptions = $derived(
		member.invited
			? {
					confirm: m.member_row_withdraw_confirm(),
					confirmTitle: m.member_row_withdraw_confirm_title({ name: member.name }),
					confirmLabel: m.member_row_withdraw_confirm_label()
				}
			: {
					confirm: m.member_row_revoke_confirm({ name: member.name }),
					confirmLabel: m.member_row_revoke_confirm_label()
				}
	);
</script>

<li class="member-row" class:member-row--inactive={!member.active}>
	<div class="member-row__identity">
		<span class="member-row__avatar" aria-hidden="true">{initials(member.name)}</span>
		<div class="member-row__name-block">
			<div class="member-row__name-line">
				<strong>{member.name}</strong>
				{#if isSelf}<span class="pill-you">{m.member_row_you()}</span>{/if}
				{#if !member.active}<span class="badge badge--muted">{m.member_row_revoked()}</span>{:else if member.invited}<span class="badge badge--muted">{m.member_row_invited()}</span>{/if}
			</div>
			<span class="member-row__email-mobile">{member.email}</span>
		</div>
	</div>

	<div class="member-row__email-desktop">{member.email}</div>

	<div class="member-row__role">
		<form bind:this={roleForm} method="POST" action="?/setRole" class="role-form" use:submit use:unsavedGuard>
			<input type="hidden" name="csrf_token" value={csrfToken} />
			<input type="hidden" name="id" value={member.id} />
			<div class="field role-form__select">
				<Label class="visually-hidden" for="role-of-{member.id}">{m.member_row_role_label({ name: member.name })}</Label>
				<Select
					id="role-of-{member.id}"
					name="role_id"
					items={roleItems}
					bind:value={roleDraft}
					onchange={markEdited}
					required
				/>
			</div>
			{#if !enhanced.on || roleDirty}
				<div class="role-form__actions">
					<Button type="submit" variant="default" size="sm">
						<Icon name="check" size={14} />{m.member_row_save()}
					</Button>
					{#if enhanced.on}
						<Button type="button" variant="outline" size="sm" onclick={cancelEdit}>{m.member_row_cancel()}</Button>
					{/if}
				</div>
			{/if}
		</form>
	</div>

	<div class="member-row__action">
		{#if member.active}
			{#if isSelf}
				<span class="member-row__note">{m.member_row_self_note()}</span>
			{:else}
				<form method="POST" action="?/removeMember" use:submit={revokeOptions}>
					<input type="hidden" name="csrf_token" value={csrfToken} />
					<input type="hidden" name="id" value={member.id} />
					<Button type="submit" variant="destructive" size="sm" aria-label={member.invited ? m.member_row_withdraw_aria({ name: member.name }) : m.member_row_revoke_aria({ name: member.name })}>
						<Icon name="close" size={14} />{member.invited ? m.member_row_withdraw() : m.member_row_revoke()}
					</Button>
				</form>
			{/if}
		{:else}
			<form method="POST" action="?/restoreMember" use:submit>
				<input type="hidden" name="csrf_token" value={csrfToken} />
				<input type="hidden" name="id" value={member.id} />
				<Button type="submit" variant="outline" size="sm" aria-label={m.member_row_restore_aria({ name: member.name })}>
					<Icon name="check" size={14} />{m.member_row_restore()}
				</Button>
			</form>
		{/if}
	</div>
</li>

<style>
	.member-row {
		display: grid;
		grid-template-columns: minmax(190px, 1.35fr) minmax(180px, 1fr) minmax(170px, 240px) 150px;
		align-items: center;
		gap: 10px 16px;
		padding: 14px 16px;
		border-top: 1px solid var(--border);
	}

	.member-row:first-child {
		border-top: 0;
	}

	.member-row--inactive .member-row__identity,
	.member-row--inactive .member-row__email-desktop {
		opacity: 0.72;
	}

	.member-row__identity {
		display: flex;
		align-items: center;
		gap: 12px;
		min-width: 0;
	}

	.member-row__avatar {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 34px;
		height: 34px;
		border-radius: 999px;
		background: var(--neutral-bg);
		color: var(--text);
		font-size: 12px;
		font-weight: 600;
		flex: none;
		letter-spacing: 0.01em;
	}

	.member-row__name-block {
		min-width: 0;
		flex: 1;
	}

	.member-row__name-line {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px;
	}

	.member-row__name-line strong {
		font-weight: 600;
		color: var(--text);
		overflow-wrap: anywhere;
	}

	.pill-you {
		display: inline-flex;
		align-items: center;
		padding: 1px 8px;
		border-radius: 999px;
		background: var(--info-bg);
		color: var(--info-text);
		font-size: 12px;
		font-weight: 600;
		line-height: 1.4;
	}

	.member-row__email-desktop {
		color: var(--text-secondary);
		font-size: 14px;
		overflow-wrap: anywhere;
	}

	.member-row__email-mobile {
		display: none;
		color: var(--text-secondary);
		font-size: 13px;
		overflow-wrap: anywhere;
	}

	.member-row__role {
		min-width: 0;
	}

	.role-form {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}

	.role-form__select {
		flex: 1 1 140px;
		min-width: 0;
	}

	.role-form__actions {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}

	.member-row__action {
		justify-self: end;
		text-align: right;
	}

	.member-row__note {
		display: block;
		color: var(--text-secondary);
		font-size: 12px;
		line-height: 1.4;
	}

	@media (max-width: 720px) {
		.member-row {
			grid-template-columns: minmax(0, 1fr) auto;
			grid-template-areas:
				'identity action'
				'role role';
			gap: 12px 10px;
			padding: 16px;
		}

		.member-row__identity {
			grid-area: identity;
			align-items: flex-start;
		}

		.member-row__avatar {
			width: 40px;
			height: 40px;
			font-size: 13px;
		}

		.member-row__email-desktop {
			display: none;
		}

		.member-row__email-mobile {
			display: block;
			margin-top: 2px;
		}

		.member-row__role {
			grid-area: role;
		}

		.member-row__action {
			grid-area: action;
			align-self: start;
			max-width: 140px;
		}

		.member-row__action :global(button) {
			min-height: 44px;
		}

		.role-form__actions :global(button) {
			min-height: 44px;
		}
	}
</style>
