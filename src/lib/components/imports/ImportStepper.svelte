<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import * as m from '#lib/paraglide/messages.js';

	interface Props {
		step: 1 | 2 | 3;
	}

	let { step }: Props = $props();

	const steps = $derived([
		{ num: 1, label: m.import_choose_pdf() },
		{ num: 2, label: m.import_step_review() },
		{ num: 3, label: m.import_step_import() }
	] as const);
</script>

<ol class="import-steps" aria-label={m.import_steps_label()}>
	{#each steps as item, index (item.num)}
		{#if index > 0}
			<li class="import-steps__sep" aria-hidden="true"></li>
		{/if}
		<li
			class="import-steps__item"
			class:is-done={step > item.num}
			aria-current={step === item.num ? 'step' : undefined}
		>
			<span class="import-steps__num" aria-hidden="true">
				{#if step > item.num}<Icon name="check" size={14} />{:else}{item.num}{/if}
			</span>
			<span>{item.label}</span>
		</li>
	{/each}
</ol>

<style>
	.import-steps {
		display: flex;
		align-items: center;
		gap: 12px;
		list-style: none;
		padding: 0;
		margin: 0 0 16px;
		color: var(--text-secondary);
		font-size: 13px;
		font-weight: 500;
	}
	.import-steps__item {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		white-space: nowrap;
	}
	.import-steps__num {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		border: 1px solid var(--border-strong);
		border-radius: 50%;
		background: var(--surface-2);
		color: var(--text-secondary);
		font-size: 12px;
		font-variant-numeric: tabular-nums;
	}
	.import-steps__item[aria-current='step'] {
		color: var(--text);
		font-weight: 600;
	}
	.import-steps__item[aria-current='step'] .import-steps__num {
		color: var(--primary-foreground);
		background: var(--primary);
		border-color: var(--primary);
	}
	.import-steps__item.is-done {
		color: var(--text);
	}
	.import-steps__item.is-done .import-steps__num {
		color: var(--success);
		background: var(--success-bg);
		border-color: var(--success);
	}
	.import-steps__sep {
		width: 32px;
		height: 1px;
		background: var(--border);
		flex-shrink: 1;
	}
	@media (max-width: 480px) {
		.import-steps {
			justify-content: space-between;
			gap: 8px;
			font-size: 12px;
		}
		.import-steps__item {
			gap: 8px;
		}
		.import-steps__num {
			width: 24px;
			height: 24px;
		}
		.import-steps__sep {
			width: 16px;
		}
	}
</style>
