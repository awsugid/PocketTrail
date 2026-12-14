<script lang="ts">
	/** Props: status is a workflow status, info, or muted; label optionally overrides its display text. */
	import Icon, { type IconName } from '../Icon.svelte';
	import type { Status } from './helpers';
	import { statusText } from './statusText';
	import * as m from '#lib/paraglide/messages.js';
	let { status, label }: { status: Status | 'info' | 'muted'; label?: string } = $props();
	import { statusTone } from '../../review_rules';
	// Tone comes from the shared status presentation; only the icon is a UI concern.
	const icons: Record<string, IconName> = { needs: 'alert', review: 'history', approved: 'check', changes: 'close', info: 'info', muted: 'info' };
	const toneOf = (value: Status | 'info' | 'muted') => (value === 'info' || value === 'muted' ? value : statusTone(value));
</script>

<span class="badge badge--{toneOf(status)}"><Icon name={icons[toneOf(status)] ?? 'info'} size={12} />{label ?? (status === 'info' ? m.status_info() : status === 'muted' ? m.status_muted() : statusText(status))}</span>
