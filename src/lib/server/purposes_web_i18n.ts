// Web-facing translation of the English flash messages and 4xx/5xx errors that the shared purpose and
// own-action services produce (they also serve MCP and must stay English). Route files wrap their
// loads and actions with `localized()` and run the page's `?msg=` flash through `purposeFlash()`;
// both resolve per request, so they use the request's language.

import { error, isHttpError } from '@sveltejs/kit';
import * as m from '#lib/paraglide/messages.js';

const FLASH: Record<string, () => string> = {
	'Purpose created': () => m.purpose_detail_flash_created(),
	'Notes saved': () => m.purpose_detail_flash_notes_saved(),
	'Notes saved; the expense requires review again': () => m.purpose_detail_flash_notes_saved_reopen(),
	'Notes unchanged': () => m.purpose_detail_flash_notes_unchanged(),
	'Evidence attached': () => m.purpose_detail_flash_evidence(),
	'Evidence attached; the purpose requires review again': () => m.purpose_detail_flash_evidence_reopen(),
	'Message posted': () => m.purpose_detail_flash_message(),
	'Responsibility updated': () => m.purpose_detail_flash_responsibility(),
	'Responsibility updated; the purpose requires review again': () => m.purpose_detail_flash_responsibility_reopen(),
	'Responsibility unchanged': () => m.purpose_detail_flash_responsibility_unchanged(),
	'Historical exemption recorded': () => m.purpose_detail_flash_exemption_recorded(),
	'Historical exemption removed': () => m.purpose_detail_flash_exemption_removed()
};

const ERRORS: Record<string, () => string> = {
	'Purpose access denied.': () => m.purposes_err_access_denied(),
	'Purpose not found.': () => m.purposes_err_not_found(),
	'Active organization membership required.': () => m.purposes_err_membership(),
	'Supply a purpose name of up to 300 characters.': () => m.purposes_err_name(),
	'Choose whether the purpose records income or expense.': () => m.purposes_err_kind(),
	'Choose a project of this organization.': () => m.projects_error_choose_project(),
	'Expected amount must be a positive IDR figure.': () => m.projects_error_amount_invalid(),
	'Only a responsible member or a purpose manager can edit these Notes.': () => m.purposes_err_notes_forbidden(),
	'Notes are limited to 16,000 characters.': () => m.purposes_err_notes_length(),
	'This purpose changed while you were editing. Reload and review the latest Notes.': () => m.purposes_err_notes_conflict(),
	'Write a message of up to 16,000 characters.': () => m.purposes_err_message_length(),
	'Only a responsible member or a documentation role can attach documents.': () => m.purposes_err_attach_forbidden(),
	'Choose a supporting document.': () => m.purposes_err_file_missing(),
	'This purpose is out of date. Reload before attaching a document.': () => m.purposes_err_attach_stale(),
	'Supporting documents must be between 1 byte and 10 MB.': () => m.purposes_err_file_size(),
	'Upload a PDF, PNG, or JPEG document.': () => m.purposes_err_file_type(),
	'Document note must be at most 2,000 characters.': () => m.purposes_err_file_note(),
	'Private document storage is not configured.': () => m.purposes_err_storage(),
	'The purpose changed during upload. Reload and attach the document again.': () => m.purposes_err_upload_conflict(),
	'Responsible members must be active members of this organization.': () => m.purposes_err_responsible_inactive(),
	'A reassignment justification of up to 4,000 characters is required.': () => m.purposes_err_justification(),
	'The purpose changed while reassigning. Reload and try again.': () => m.purposes_err_reassign_conflict(),
	'Assigned Action not found.': () => m.actions_err_not_found(),
	'Explanation required (maximum 10000 bytes), with current revision.': () => m.actions_err_explanation(),
	'Action changed or already answered; reload before saving.': () => m.actions_err_conflict()
};

const PATTERNS: Array<[RegExp, (match: RegExpMatchArray) => string]> = [
	[/^A (income|expense) purpose with this name already exists\.$/, (match) => (match[1] === 'income' ? m.purposes_err_exists_income() : m.purposes_err_exists_expense())],
	[/^Access denied: your role does not include “(.+)”\.$/, (match) => m.purposes_err_permission({ permission: match[1] ?? "" })]
];

/** The page's `?msg=` flash in the request language; unknown text passes through unchanged. */
export const purposeFlash = (message: string | null): string | null => (message === null ? null : (FLASH[message]?.() ?? message));

/** Runs a load or action and re-throws a known English error in the request language. */
export async function localized<T>(run: () => Promise<T>): Promise<T> {
	try {
		return await run();
	} catch (cause) {
		if (isHttpError(cause) && cause.status >= 400) {
			const text = cause.body.message;
			const translate = ERRORS[text];
			if (translate) throw error(cause.status, translate());
			for (const [pattern, build] of PATTERNS) {
				const match = text.match(pattern);
				if (match) throw error(cause.status, build(match));
			}
		}
		throw cause;
	}
}
