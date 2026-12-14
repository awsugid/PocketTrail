// Rejections of the transaction actions, put into the reader's language at the route. The
// services keep their English messages (MCP output stays English); a person on the web gets the
// Bahasa text, beside the field when one is named.
import { fail, isHttpError } from '@sveltejs/kit';
import { JUSTIFICATION_REQUIRED } from '#lib/server/txns.ts';
import * as m from '#lib/paraglide/messages.js';

interface Known {
	test: (message: string) => boolean;
	text: (message: string) => string;
	field?: string;
}

const known: Known[] = [
	{ test: (s) => s === JUSTIFICATION_REQUIRED, text: () => m.alloc_justification_required(), field: 'justification' },
	{ test: (s) => s === 'Purpose allocations exceed the bank amount.', text: () => m.alloc_error_over() },
	{ test: (s) => s === 'Each purpose can appear once per transaction.', text: () => m.alloc_error_duplicate() },
	{ test: (s) => /positive IDR (amount|magnitude)/.test(s), text: () => m.alloc_error_amount() },
	{ test: (s) => /^purpose row \d+ has an empty purpose/.test(s), text: () => m.alloc_error_empty_purpose() },
	{ test: (s) => /^A purpose named “.*” already exists/.test(s), text: (s) => m.alloc_error_exists({ name: s.match(/“(.*)”/)?.[1] ?? '' }) },
	{ test: (s) => s === 'Choose a project of this organization.', text: () => m.projects_error_choose_project() },
	{ test: (s) => s === 'Enter a valid invoice URL.' || s.startsWith('Invoice URL must be'), text: () => m.alloc_error_invoice(), field: 'quick_invoice' },
	{ test: (s) => s === 'Enter a purpose name.', text: () => m.alloc_error_quick_name(), field: 'quick_purpose' },
	{ test: (s) => s.startsWith('Access denied: your role does not include'), text: () => m.txn_error_denied() },
	{ test: (s) => s.startsWith('This form is out of date') || /changed.*(Reload|reload)/.test(s), text: () => m.txn_error_stale() },
	{ test: (s) => s === 'Transaction not found.', text: () => m.txn_error_missing() },
	{ test: (s) => s.startsWith('Supply a suppression reason'), text: () => m.txn_error_suppress_reason(), field: 'reason' },
	{ test: (s) => s.startsWith('Supply a reason of up to'), text: () => m.offset_error_reason(), field: 'reason' },
	{ test: (s) => s.startsWith('Select at least two transactions') || s.startsWith('Selected transactions must cancel out'), text: () => m.offset_error_unbalanced() },
	{ test: (s) => s.startsWith('Approved transactions cannot be ignored') || s.startsWith('Remove purpose allocations') || s.startsWith('One of the selected transactions is already ignored'), text: () => m.offset_error_ineligible() },
	{ test: (s) => s.startsWith('This transaction is ignored as an offsetting transfer'), text: () => m.offset_error_ignored() },
	{ test: (s) => s === 'Offset group not found.', text: () => m.txn_error_missing() },
	{ test: (s) => s.startsWith('Enter a tag of up to'), text: () => m.txn_error_tag(), field: 'tag' },
	{ test: (s) => s.startsWith('Purpose allocations must add up to'), text: () => m.txn_error_submit_total() },
	{ test: (s) => /needs evidence or Notes before review/.test(s), text: () => m.txn_error_submit_evidence() },
	{ test: (s) => /needs an active responsible member before review/.test(s), text: () => m.txn_error_submit_owner() }
];

/** Runs an action and answers a known rejection as a translated `fail`, naming the field when it has one. */
export async function localized<T>(run: () => Promise<T>): Promise<T | ReturnType<typeof fail>> {
	try {
		return await run();
	} catch (cause) {
		if (!isHttpError(cause)) throw cause;
		const hit = known.find((entry) => entry.test(cause.body.message));
		if (!hit) throw cause;
		return fail(cause.status, { message: hit.text(cause.body.message), ...(hit.field ? { field: hit.field } : {}) });
	}
}

const flash: Record<string, () => string> = {
	'Comment added': () => m.txn_flash_comment(),
	'Changes requested': () => m.txn_flash_changes(),
	'Expense approved': () => m.txn_flash_approved(),
	'Allocations unchanged': () => m.txn_flash_alloc_unchanged(),
	'Allocations saved': () => m.txn_flash_alloc_saved(),
	'All transaction notifications suppressed': () => m.txn_flash_suppressed(),
	'Future transaction notifications resumed': () => m.txn_flash_resumed(),
	'Expense already reviewed': () => m.txn_flash_reviewed(),
	'Documentation is ready for review': () => m.txn_flash_ready(),
	'Expense approved through reimbursement claims': () => m.txn_flash_claims(),
	'Documentation submitted for expense review': () => m.txn_flash_submitted(),
	'Documentation submitted': () => m.txn_flash_submitted(),
	'Income attachment retained; no approval required': () => m.txn_flash_income_doc(),
	'Evidence retained; transaction requires review': () => m.txn_flash_evidence(),
	'Evidence moved to purpose': () => m.txn_flash_moved(),
	'Tag added': () => m.txn_flash_tag_added(),
	'Tag removed': () => m.txn_flash_tag_removed(),
	'Income notes saved; no approval required': () => m.txn_flash_income_saved(),
	'Offsetting transfers ignored': () => m.offset_notice_ignored(),
	'Offsetting transfers restored': () => m.offset_notice_restored()
};

/** The one-line notice carried in `?msg=` after an action, in the reader's language. */
export function flashMessage(message: string | null): string | null {
	if (message === null) return null;
	return flash[message]?.() ?? message;
}
