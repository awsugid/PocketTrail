<script lang="ts">
	import { tick } from 'svelte';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import Select from '#lib/components/ui/FormSelect.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import SettingsIcon from './SettingsIcon.svelte';
	import { initials } from '#lib/components/list/helpers.ts';
	import { enhanced } from '#lib/controls.svelte.ts';
	import { submit } from '#lib/forms.ts';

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

	let menuOpen = $state(false);
	let confirming = $state(false);
	let menuRef = $state<HTMLDivElement | null>(null);
	let triggerRef = $state<HTMLButtonElement | null>(null);
	let cancelRef = $state<HTMLButtonElement | null>(null);
	let confirmBoxRef = $state<HTMLDivElement | null>(null);

	const confirmMessage = $derived(
		member.invited
			? `Withdraw the invitation for ${member.name}? Their mappings are removed and their open transactions return to the pocket owner.`
			: `Revoke ${member.name}? Access and notifications end now.`
	);

	// Close overflow menu on Escape or outside click.
	$effect(() => {
		if (!menuOpen) return;
		const onPointerDown = (event: PointerEvent) => {
			if (menuRef && !menuRef.contains(event.target as Node)) {
				menuOpen = false;
			}
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === 'Escape') {
				menuOpen = false;
				triggerRef?.focus();
			}
		};
		document.addEventListener('pointerdown', onPointerDown);
		document.addEventListener('keydown', onKeyDown);
		return () => {
			document.removeEventListener('pointerdown', onPointerDown);
			document.removeEventListener('keydown', onKeyDown);
		};
	});

	// Inline confirm: focus Cancel, auto-revert after 5s when focus is outside.
	let revertTimer: ReturnType<typeof setTimeout> | undefined;
	function armRevert() {
		clearTimeout(revertTimer);
		revertTimer = setTimeout(() => {
			if (!confirming) return;
			if (confirmBoxRef && confirmBoxRef.contains(document.activeElement)) {
				armRevert();
			} else {
				confirming = false;
			}
		}, 5000);
	}

	async function startConfirm() {
		menuOpen = false;
		confirming = true;
		await tick();
		cancelRef?.focus();
		armRevert();
	}

	function cancelConfirm(refocus = true) {
		clearTimeout(revertTimer);
		confirming = false;
		if (refocus) triggerRef?.focus();
	}

	$effect(() => {
		if (!confirming || !confirmBoxRef) return;
		const node = confirmBoxRef;
		const onKey = (event: KeyboardEvent) => {
			if (event.key === 'Escape') {
				event.stopPropagation();
				cancelConfirm(true);
			} else {
				armRevert();
			}
		};
		node.addEventListener('keydown', onKey);
		node.addEventListener('pointermove', armRevert);
		node.addEventListener('pointerdown', armRevert);
		return () => {
			clearTimeout(revertTimer);
			node.removeEventListener('keydown', onKey);
			node.removeEventListener('pointermove', armRevert);
			node.removeEventListener('pointerdown', armRevert);
		};
	});

	const roleItems = $derived(roles.map((role) => ({ value: String(role.id), label: role.name })));
</script>

<li class="member-row" class:member-row--inactive={!member.active}>
	<div class="member-row__identity">
		<span class="member-row__avatar" aria-hidden="true">{initials(member.name)}</span>
		<div class="member-row__name-block">
			<div class="member-row__name-line">
				<strong>{member.name}</strong>
				{#if isSelf}<span class="pill-you">You</span>{/if}
				{#if !member.active}<span class="badge badge--muted">Revoked</span>{:else if member.invited}<span class="badge badge--muted">Invited</span>{/if}
			</div>
			<span class="member-row__email-mobile">{member.email}</span>
		</div>
	</div>

	<div class="member-row__email-desktop">{member.email}</div>

	<div class="member-row__role">
		<form method="POST" action="?/setRole" class="role-form" use:submit>
			<input type="hidden" name="csrf_token" value={csrfToken} />
			<input type="hidden" name="id" value={member.id} />
			<Label class="visually-hidden" for="role-of-{member.id}">Role for {member.name}</Label>
			<div class="role-form__select">
				<Select
					id="role-of-{member.id}"
					name="role_id"
					items={roleItems}
					bind:value={roleDraft}
					required
				/>
			</div>
			{#if !enhanced.on || roleDirty}
				<div class="role-form__actions">
					<Button type="submit" variant="default" size="sm" class="role-form__btn">
						<Icon name="check" size={14} />Save
					</Button>
					{#if enhanced.on}
						<Button
							type="button"
							variant="outline"
							size="sm"
							class="role-form__btn"
							onclick={() => (roleDraft = String(member.roleId))}
						>
							Cancel
						</Button>
					{/if}
				</div>
			{/if}
		</form>
	</div>

	<div class="member-row__overflow" bind:this={menuRef}>
		{#if !enhanced.on}
			<details class="overflow-details">
				<summary class="overflow-trigger" aria-label="More actions for {member.name}">
					<SettingsIcon name="ellipsis" size={16} />
				</summary>
				<div class="overflow-popover">
					{#if member.active}
						{#if isSelf}
							<span class="overflow-note">Another manager must revoke your access.</span>
						{:else}
							<form method="POST" action="?/removeMember">
								<input type="hidden" name="csrf_token" value={csrfToken} />
								<input type="hidden" name="id" value={member.id} />
								<button type="submit" class="overflow-item overflow-item--danger">
									<Icon name="close" size={14} />Revoke access<span class="visually-hidden"> for {member.name}</span>
								</button>
							</form>
						{/if}
					{:else}
						<form method="POST" action="?/restoreMember">
							<input type="hidden" name="csrf_token" value={csrfToken} />
							<input type="hidden" name="id" value={member.id} />
							<button type="submit" class="overflow-item">
								<Icon name="check" size={14} />Restore access<span class="visually-hidden"> for {member.name}</span>
							</button>
						</form>
					{/if}
				</div>
			</details>
		{:else}
			<button
				bind:this={triggerRef}
				type="button"
				class="overflow-trigger"
				aria-haspopup="menu"
				aria-expanded={menuOpen}
				aria-label="More actions for {member.name}"
				onclick={() => (menuOpen = !menuOpen)}
			>
				<SettingsIcon name="ellipsis" size={16} />
			</button>

			{#if menuOpen}
				<div class="overflow-popover" role="menu" aria-label="Actions for {member.name}">
					{#if member.active}
						{#if isSelf}
							<span class="overflow-note" role="menuitem" aria-disabled="true">
								Ask another manager to revoke your access
							</span>
						{:else}
							<button
								type="button"
								role="menuitem"
								class="overflow-item overflow-item--danger"
								onclick={startConfirm}
							>
								<Icon name="close" size={14} />Revoke access<span class="visually-hidden"> for {member.name}</span>
							</button>
						{/if}
					{:else}
						<form method="POST" action="?/restoreMember" use:submit>
							<input type="hidden" name="csrf_token" value={csrfToken} />
							<input type="hidden" name="id" value={member.id} />
							<button
								type="submit"
								role="menuitem"
								class="overflow-item"
								onclick={() => (menuOpen = false)}
							>
								<Icon name="check" size={14} />Restore access<span class="visually-hidden"> for {member.name}</span>
							</button>
						</form>
					{/if}
				</div>
			{/if}
		{/if}
	</div>

	{#if confirming}
		<div
			bind:this={confirmBoxRef}
			class="confirm member-row__confirm"
			role="group"
			aria-labelledby="confirm-member-{member.id}"
		>
			<span id="confirm-member-{member.id}" class="confirm__text" role="status" aria-live="polite">
				{confirmMessage}
			</span>
			<div class="member-row__confirm-actions">
				<button
					bind:this={cancelRef}
					type="button"
					class="btn btn--sm member-row__confirm-btn"
					onclick={() => cancelConfirm(true)}
				>
					Cancel
				</button>
				<form method="POST" action="?/removeMember" use:submit>
					<input type="hidden" name="csrf_token" value={csrfToken} />
					<input type="hidden" name="id" value={member.id} />
					<button type="submit" class="btn btn--sm btn--danger btn--solid member-row__confirm-btn">
						Revoke
					</button>
				</form>
			</div>
		</div>
	{/if}
</li>

<style>
	.member-row {
		display: grid;
		grid-template-columns: minmax(190px, 1.35fr) minmax(180px, 1fr) minmax(170px, 240px) 40px;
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

	.role-form__select :global([data-slot='select-trigger']),
	.role-form__select :global(select) {
		width: 100%;
		min-height: 36px;
		border-color: var(--control-edge);
		background: var(--surface);
	}

	.role-form__actions {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}

	.member-row__overflow {
		position: relative;
		justify-self: end;
	}

	.overflow-details {
		position: relative;
	}

	.overflow-details > summary {
		list-style: none;
	}

	.overflow-details > summary::-webkit-details-marker {
		display: none;
	}

	.overflow-trigger {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 36px;
		height: 36px;
		border: 1px solid var(--border);
		border-radius: var(--radius-control);
		background: var(--surface);
		color: var(--text-secondary);
		cursor: pointer;
		transition: background-color 120ms, border-color 120ms, color 120ms;
	}

	.overflow-trigger:hover {
		background: var(--surface-2);
		border-color: var(--control-edge);
		color: var(--text);
	}

	.overflow-popover {
		position: absolute;
		top: calc(100% + 6px);
		right: 0;
		z-index: 30;
		min-width: 184px;
		padding: 6px;
		border: 1px solid var(--border);
		border-radius: 10px;
		background: var(--surface);
		box-shadow: var(--shadow-menu);
	}

	.overflow-item {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		min-height: 36px;
		padding: 6px 10px;
		border: 0;
		border-radius: 6px;
		background: transparent;
		color: var(--text);
		font: inherit;
		font-size: 13px;
		font-weight: 550;
		text-align: left;
		cursor: pointer;
		transition: background-color 120ms;
	}

	.overflow-item:hover {
		background: var(--surface-2);
	}

	.overflow-item--danger {
		color: var(--danger);
	}

	.overflow-item--danger:hover {
		background: var(--danger-bg);
	}

	.overflow-note {
		display: block;
		padding: 6px 10px;
		color: var(--text-secondary);
		font-size: 12px;
		line-height: 1.4;
	}

	.member-row__confirm {
		grid-column: 1 / -1;
		padding-top: 10px;
		border-top: 1px dashed var(--border);
		justify-content: space-between;
	}

	.member-row__confirm-actions {
		display: inline-flex;
		align-items: center;
		gap: 8px;
	}

	@media (max-width: 720px) {
		.member-row {
			grid-template-columns: minmax(0, 1fr) 44px;
			grid-template-areas:
				'identity overflow'
				'role role'
				'confirm confirm';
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

		.role-form__select :global([data-slot='select-trigger']),
		.role-form__select :global(select) {
			min-height: 44px;
			height: 44px;
			border-radius: 8px;
			font-size: 15px;
		}

		.role-form__actions :global(.role-form__btn) {
			min-height: 44px;
		}

		.member-row__overflow {
			grid-area: overflow;
			align-self: start;
		}

		.overflow-trigger {
			width: 44px;
			height: 44px;
			border-radius: 8px;
		}

		.overflow-item {
			min-height: 44px;
			font-size: 14px;
		}

		.member-row__confirm {
			grid-area: confirm;
		}

		.member-row__confirm-btn {
			min-height: 44px;
			padding-inline: 16px;
		}
	}
</style>
