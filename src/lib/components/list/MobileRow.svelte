<script lang="ts">
 /** Props: tone controls row highlighting; children renders table cells; entry-name/date/amount/status/owner/balance/expand classes position ledger-style fields. */
 import type { Snippet } from 'svelte';
 let { tone, children }: { tone?: string; children: Snippet } = $props();
</script>
<!-- svelte-ignore a11y_no_redundant_roles (Mobile CSS changes table display, so preserve its role.) -->
<tr role="row" class="mobile-row" data-tone={tone}>{@render children()}</tr>
