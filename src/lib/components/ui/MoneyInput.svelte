<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';
	 import { Input } from './input';
	import * as m from '#lib/paraglide/messages.js';

	// IDR amount field. The "Rp" prefix is a visual affordance only: the value
	// posts exactly as typed (whole IDR or `.` decimals), and the server turns it
	// into minor units. The pattern rejects anything `parseRupiah` would reject, so the form's
	// validation (validation.ts) shows the Bahasa message beside the field, not the server.
	let { value = $bindable(''), ...rest }: Omit<HTMLInputAttributes, 'type' | 'value' | 'files'> & { value?: string } = $props();
</script>

<span class="money-input">
	<span class="money-input__unit" aria-hidden="true">Rp</span>
	<Input class="pl-9 tabular-nums" inputmode="decimal" autocomplete="off" pattern={'-?[0-9]+([.][0-9]{1,2})?'} title={m.validation_money()} bind:value {...rest} type="text" />
</span>
