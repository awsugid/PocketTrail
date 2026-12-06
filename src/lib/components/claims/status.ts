// How a claim status looks to people: the approved UI words (CONTEXT.md, Claim
// status) and the badge tone/icon from the shared status palette (app.css).

import type { ClaimStatus } from '#lib/claims.ts';
import type { IconName } from '#lib/components/Icon.svelte';
import * as m from '#lib/paraglide/messages.js';

export const CLAIM_STATUS_LOOK: Record<ClaimStatus, { label: () => string; tone: 'review' | 'needs' | 'info' | 'approved' | 'changes' | 'muted'; icon: IconName }> = {
	waiting: { label: m.claim_status_waiting, tone: 'review', icon: 'clock' },
	changes_requested: { label: m.claim_status_changes_requested, tone: 'needs', icon: 'pencil' },
	approved: { label: m.claim_status_approved, tone: 'info', icon: 'check' },
	paid: { label: m.claim_status_paid, tone: 'approved', icon: 'check' },
	declined: { label: m.claim_status_declined, tone: 'changes', icon: 'close' },
	expired: { label: m.claim_status_expired, tone: 'muted', icon: 'clock' },
	withdrawn: { label: m.claim_status_withdrawn, tone: 'muted', icon: 'minus' }
};
