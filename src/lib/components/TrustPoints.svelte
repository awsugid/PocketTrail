<script lang="ts">
	// What PocketTrail promises, shown before sign-in. Plain facts, no numbers.
	import Icon, { type IconName } from './Icon.svelte';
	import * as m from '#lib/paraglide/messages.js';

	let { class: className = '' }: { class?: string } = $props();

	const points: Array<{ icon: IconName; title: string; text: string }> = [
		{ icon: 'bank', title: m.trust_bank_title(), text: m.trust_bank_text() },
		{ icon: 'receipt', title: m.trust_receipts_title(), text: m.trust_receipts_text() },
		{ icon: 'approve', title: m.trust_approval_title(), text: m.trust_approval_text() }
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
