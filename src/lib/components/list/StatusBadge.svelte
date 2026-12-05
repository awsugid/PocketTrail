<script lang="ts">
	/** Props: status is a workflow status, info, or muted; label optionally overrides its display text. */
	import Icon, { type IconName } from '../Icon.svelte';
	 import { Badge } from '#lib/components/ui/badge/index.ts';
	import { statuses, type Status } from './helpers';
	let { status, label }: { status: Status | 'info' | 'muted'; label?: string } = $props();
	import { statusTone } from '../../review_rules';
	// Tone comes from the shared status presentation; only the icon is a UI concern.
	const icons: Record<string, IconName> = { needs: 'alert', review: 'history', approved: 'check', changes: 'close', info: 'info', muted: 'info' };
	const toneOf = (value: Status | 'info' | 'muted') => (value === 'info' || value === 'muted' ? value : statusTone(value));
</script>

<Badge variant="outline" class="badge--{toneOf(status)}"><Icon name={icons[toneOf(status)] ?? 'info'} size={12} />{label ?? statuses.find(option => option.value === status)?.label ?? (status === 'info' ? 'Information' : 'Muted')}</Badge>
