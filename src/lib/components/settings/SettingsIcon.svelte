<script lang="ts" module>
	import type { IconName } from '../Icon.svelte';

	const extraPaths = {
		plug: 'M12 22v-5M9 8V2M15 8V2M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z',
		refresh: 'M21 12a9 9 0 1 1-2.6-6.3L21 8M21 3v5h-5',
		search: 'M21 21l-4.3-4.3M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z',
		shield: 'M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3Z',
		ticket: 'M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2ZM13 5v2M13 17v2M13 11v2'
	} as const;

	export type SettingsIconName = IconName | keyof typeof extraPaths | 'ellipsis';
</script>

<script lang="ts">
	import Icon from '../Icon.svelte';

	interface Props {
		name: SettingsIconName;
		size?: number;
		label?: string;
		class?: string;
	}

	let { name, size = 18, label, class: className = '' }: Props = $props();
</script>

{#if name === 'ellipsis'}
	<svg
		class="icon settings-icon {className}"
		width={size}
		height={size}
		viewBox="0 0 24 24"
		fill="currentColor"
		role={label ? 'img' : undefined}
		aria-label={label}
		aria-hidden={label ? undefined : 'true'}
		focusable="false"
	>
		<circle cx="5" cy="12" r="1.6" />
		<circle cx="12" cy="12" r="1.6" />
		<circle cx="19" cy="12" r="1.6" />
	</svg>
{:else if name in extraPaths}
	<svg
		class="icon settings-icon {className}"
		width={size}
		height={size}
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		role={label ? 'img' : undefined}
		aria-label={label}
		aria-hidden={label ? undefined : 'true'}
		focusable="false"
	>
		<path d={extraPaths[name as keyof typeof extraPaths]} />
	</svg>
{:else}
	<Icon name={name as IconName} {size} {label} class="settings-icon {className}" />
{/if}

<style>
	:global(.settings-icon) {
		display: inline-block;
		flex: none;
	}
</style>
