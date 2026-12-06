<script lang="ts">
	// One claim status as a badge: Menunggu · Perlu revisi · Disetujui · Sudah dibayar · Ditolak · Hangus · Dibatalkan.
	import type { ClaimStatus } from '#lib/claims.ts';
	import Icon from '#lib/components/Icon.svelte';
	import { CLAIM_STATUS_LOOK } from './status';

	let { status }: { status: ClaimStatus } = $props();
	const look = $derived(CLAIM_STATUS_LOOK[status]);
</script>

<span class="badge badge--{look.tone} claim-status" data-status={status}><Icon name={look.icon} size={12} />{look.label()}</span>
