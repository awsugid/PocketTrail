<script lang="ts">
	// What PocketTrail promises, shown before sign-in. Plain facts, no numbers.
	import Icon, { type IconName } from './Icon.svelte';

	let { class: className = '' }: { class?: string } = $props();

	const points: Array<{ icon: IconName; title: string; text: string }> = [
		{ icon: 'bank', title: 'Bank-backed ledger', text: 'Every entry comes from your bank statement, not from memory.' },
		{ icon: 'receipt', title: 'Receipts on every expense', text: 'Each expense carries its receipt and the purpose it paid for.' },
		{ icon: 'approve', title: 'Independent approval', text: 'Someone other than the spender approves every expense.' }
	];
</script>

<ul class="trust {className}">
	{#each points as point (point.title)}
		<li>
			<span class="trust__icon"><Icon name={point.icon} size={18} /></span>
			<span><strong>{point.title}</strong><span class="trust__text">{point.text}</span></span>
		</li>
	{/each}
</ul>
