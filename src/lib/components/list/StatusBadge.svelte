<script lang="ts">
	/** Props: status is a workflow status, info, or muted; label optionally overrides its display text. */
	import Icon, { type IconName } from '../Icon.svelte';
	 import { Badge } from '#lib/components/ui/badge/index.ts';
	import { statuses, type Status } from './helpers';
	let { status, label }: { status: Status | 'info' | 'muted'; label?: string } = $props();
	const styles: Record<Status | 'info' | 'muted', { tone: string; icon: IconName }> = {
		needs_details: { tone: 'needs', icon: 'alert' }, pending_review: { tone: 'review', icon: 'history' },
		approved: { tone: 'approved', icon: 'check' }, complete: { tone: 'approved', icon: 'check' }, info: { tone: 'info', icon: 'info' }, muted: { tone: 'muted', icon: 'info' }, changes_requested: { tone: 'changes', icon: 'close' }
	};
</script>

<Badge variant="outline" class="badge--{styles[status].tone}"><Icon name={styles[status].icon} size={12} />{label ?? statuses.find(option => option.value === status)?.label ?? (status === 'info' ? 'Information' : 'Muted')}</Badge>
