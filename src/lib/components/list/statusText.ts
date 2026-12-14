// Status wording for web pages, in the reader's language. The English labels in review_rules.ts
// stay for MCP and emails; screens use these.
import * as m from '#lib/paraglide/messages.js';
import type { TransactionStatus } from '../../review_rules';

export function statusText(status: TransactionStatus): string {
	switch (status) {
		case 'complete': return m.status_complete();
		case 'needs_details': return m.status_needs_details();
		case 'pending_review': return m.status_pending_review();
		case 'approved': return m.status_approved();
		case 'changes_requested': return m.status_changes_requested();
	}
}

/** The same wording from a status tone (purpose allocations carry a tone and a ready flag). */
export function toneText(tone: string, ready = false): string {
	switch (tone) {
		case 'review': return m.status_pending_review();
		case 'approved': return m.status_approved();
		case 'changes': return m.status_changes_requested();
		default: return ready ? m.status_ready_to_submit() : m.status_needs_details();
	}
}
