<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { IconName } from '../Icon.svelte';
	import PageHead from '../PageHead.svelte';
	import SettingsNav, { type SettingsCan, type SettingsSection } from '../SettingsNav.svelte';

	interface Props {
		title: string;
		icon?: IconName;
		subtitle?: string;
		slug: string;
		current: SettingsSection;
		can: SettingsCan;
		meta?: Snippet;
		actions?: Snippet;
	}

	let { title, icon, subtitle, slug, current, can, meta: extraMeta, actions }: Props = $props();
</script>

<div class="settings-header" class:settings-header--child={current !== 'overview'}>
	<div class="settings-header__head">
		{#if subtitle || extraMeta}
			<PageHead {title} {icon} {actions}>
				{#snippet meta()}
					{#if subtitle}<span>{subtitle}</span>{/if}
					{#if extraMeta}{@render extraMeta()}{/if}
				{/snippet}
			</PageHead>
		{:else}
			<PageHead {title} {icon} {actions} />
		{/if}
	</div>
	<div class="settings-header__nav">
		<SettingsNav {current} {can} {slug} />
	</div>
</div>

<style>
	.settings-header {
		display: flex;
		flex-direction: column;
	}

	.settings-header__head :global(.page-head) {
		margin-bottom: 12px;
	}

	.settings-header__nav :global(.tabs) {
		overflow-y: hidden;
		scrollbar-width: none;
	}

	.settings-header__nav :global(.tabs::-webkit-scrollbar) {
		display: none;
	}

	.settings-header__nav :global(.tabs a) {
		gap: 6px;
		padding: 0 10px;
		margin-bottom: 0;
		font-size: 13px;
	}

	@media (max-width: 720px) {
		.settings-header--child .settings-header__nav {
			order: -1;
		}

		.settings-header--child .settings-header__head :global(.page-head) {
			margin-bottom: 14px;
		}
	}
</style>
