<script lang="ts">
	import { goto } from '$app/navigation';
	import * as Select from './ui/select';
	import { enhanced } from '#lib/controls.svelte.ts';
	import SettingsIcon, { type SettingsIconName } from './settings/SettingsIcon.svelte';
	import * as m from '#lib/paraglide/messages.js';

	export type SettingsSection =
		| 'overview'
		| 'organization'
		| 'pockets'
		| 'routing'
		| 'people'
		| 'roles'
		| 'notifications'
		| 'email-history'
		| 'ticketing'
		| 'ai-clients';

	export interface SettingsCan {
		roles: boolean;
		members: boolean;
		mappings: boolean;
		notifications: boolean;
		aiClients?: boolean;
		emailHistory?: boolean;
		/** Organization identity (logo); same permission as roles. */
		organization?: boolean;
		/** Ticketing connection (Pretix); ManageProjects. */
		projects?: boolean;
	}

	interface Props {
		slug: string;
		current: SettingsSection;
		can: SettingsCan;
	}

	let { slug, current, can }: Props = $props();

	const items = $derived(
		(
			[
				{ key: 'overview', label: m.settings_nav_overview(), href: `/org/${slug}/settings`, icon: 'settings', show: true },
				{ key: 'organization', label: m.settings_nav_organization(), href: `/org/${slug}/settings/organization`, icon: 'org', show: can.organization ?? false },
				{ key: 'pockets', label: m.settings_nav_pockets(), href: `/org/${slug}/settings/pockets`, icon: 'pocket', show: true },
				{ key: 'routing', label: m.settings_nav_routing(), href: `/org/${slug}/settings/routing`, icon: 'routing', show: can.mappings || can.roles },
				{ key: 'people', label: m.settings_nav_people(), href: `/org/${slug}/settings/people`, icon: 'people', show: can.members },
				{ key: 'roles', label: m.settings_nav_roles(), href: `/org/${slug}/settings/roles`, icon: 'shield', show: can.roles },
				{ key: 'notifications', label: m.settings_nav_notifications(), href: `/org/${slug}/settings/notifications`, icon: 'bell', show: can.notifications },
				{ key: 'email-history', label: m.settings_nav_email_history(), href: `/org/${slug}/settings/email-history`, icon: 'mail', show: can.emailHistory ?? false },
				{ key: 'ticketing', label: m.settings_nav_ticketing(), href: `/org/${slug}/settings/ticketing`, icon: 'ticket', show: can.projects ?? false },
				{ key: 'ai-clients', label: m.settings_nav_ai_clients(), href: `/org/${slug}/settings/ai-clients`, icon: 'plug', show: can.aiClients ?? false }
			] satisfies Array<{ key: SettingsSection; label: string; href: string; icon: SettingsIconName; show: boolean }>
		).filter((item) => item.show)
	);

	const childItems = $derived(items.filter((item) => item.key !== 'overview'));
	const currentItem = $derived(items.find((item) => item.key === current) ?? items[0]);
	const isChild = $derived(current !== 'overview');

	function onSectionPick(nextKey: string) {
		const target = items.find((item) => item.key === nextKey);
		if (target && target.key !== current) {
			void goto(target.href);
		}
	}

	function tabs(nav: HTMLElement, _current?: string) {
		const sync = () => {
			nav.toggleAttribute('data-fade-start', nav.scrollLeft > 1);
			nav.toggleAttribute('data-fade-end', nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 1);
		};
		const reveal = () => {
			const tab = nav.querySelector<HTMLElement>('[aria-current="page"]');
			if (tab) nav.scrollLeft = tab.offsetLeft - nav.clientWidth / 2 + tab.offsetWidth / 2;
			sync();
		};
		const observer = new ResizeObserver(reveal);
		observer.observe(nav);
		nav.addEventListener('scroll', sync, { passive: true });
		return {
			update: reveal,
			destroy() {
				observer.disconnect();
				nav.removeEventListener('scroll', sync);
			}
		};
	}
</script>

{#if isChild}
	<nav class="settings-mobile-nav" aria-label={m.settings_nav_mobile_label()}>
		<a class="settings-back" href="/org/{slug}/settings">
			<SettingsIcon name="back" size={16} />
			<span>{m.nav_settings()}</span>
		</a>
		{#if enhanced.on}
			<div class="settings-picker">
				<Select.Root
					type="single"
					value={current}
					items={childItems.map((item) => ({ value: item.key, label: item.label }))}
					onValueChange={onSectionPick}
				>
					<Select.Trigger
						class="settings-picker__trigger"
						aria-label={m.settings_nav_jump_label()}
					>
						{currentItem?.label ?? m.nav_settings()}
					</Select.Trigger>
					<Select.Content>
						{#each childItems as item (item.key)}
							<Select.Item value={item.key} label={item.label}>{item.label}</Select.Item>
						{/each}
					</Select.Content>
				</Select.Root>
			</div>
		{/if}
	</nav>
{/if}

<nav
	class="tabs settings-tabs"
	class:settings-tabs--desktop-only={enhanced.on || !isChild}
	aria-label={m.settings_nav_sections_label()}
	use:tabs={current}
>
	{#each items as item (item.key)}
		<a href={item.href} aria-current={current === item.key ? 'page' : undefined}>
			<SettingsIcon name={item.icon} size={16} />{item.label}
		</a>
	{/each}
</nav>

<style>
	.settings-mobile-nav {
		display: none;
	}

	@media (max-width: 720px) {
		.settings-mobile-nav {
			display: flex;
			align-items: center;
			gap: 8px;
			margin-bottom: 12px;
		}

		.settings-back {
			display: inline-flex;
			align-items: center;
			justify-content: center;
			gap: 8px;
			min-height: 44px;
			padding: 0 12px;
			border: 1px solid var(--border);
			border-radius: var(--radius-control);
			background: var(--surface);
			color: var(--text);
			font-size: 14px;
			font-weight: 500;
			text-decoration: none;
			white-space: nowrap;
			flex: none;
			transition: background-color 140ms var(--ease), border-color 140ms var(--ease), transform 140ms var(--ease);
		}

		.settings-back:hover {
			background: var(--surface-2);
			border-color: var(--control-edge);
		}

		.settings-back:active {
			transform: scale(0.98);
		}

		.settings-picker {
			flex: 1;
			min-width: 0;
		}

		.settings-picker :global(.settings-picker__trigger) {
			width: 100%;
			min-height: 44px;
			height: 44px;
			padding: 0 12px;
			border-color: var(--control-edge);
			border-radius: var(--radius-control);
			background: var(--surface);
			color: var(--text);
			font-size: 14px;
			font-weight: 500;
			transition: background-color 140ms var(--ease), border-color 140ms var(--ease);
		}

		.settings-tabs--desktop-only {
			display: none;
		}
	}
</style>
