// Turns a service's validation error (HTTP 400, or 502 when Pretix is unreachable) into a form failure so the page keeps its inputs and shows the message.
// The services speak English (they are shared with MCP); this route-layer helper translates what a person sees, per request locale,
// and names the field a message belongs to so `use:submit` renders it right beside that control.
import { fail, isHttpError } from '@sveltejs/kit';
import { pretixErrorText } from '#lib/components/projects/helpers.ts';
import * as m from '#lib/paraglide/messages.js';

interface Mapped { message: string; field?: string }

const exact: Record<string, () => Mapped> = {
	'Supply a project name of up to 300 characters.': () => ({ message: m.projects_error_name(), field: 'name' }),
	'The end date cannot be before the start date.': () => ({ message: m.projects_error_end_before_start(), field: 'end_date' }),
	'A project with this name already exists.': () => ({ message: m.projects_error_name_taken(), field: 'name' }),
	'Choose a project of this organization.': () => ({ message: m.projects_error_choose_project() }),
	'Choose a tag of this organization.': () => ({ message: m.projects_error_choose_tag(), field: 'tag_id' }),
	'No purposes of this tag can be moved into a new project.': () => ({ message: m.projects_error_nothing_to_move() }),
	'Connect Pretix in the organization settings first.': () => ({ message: m.projects_error_connect_first() }),
	'Enter the fee per ticket and tickets sold first.': () => ({ message: m.projects_error_fee_and_tickets_first() }),
	'Set the Pretix event slug and check-in list on this project first.': () => ({ message: m.projects_error_event_and_list_first() }),
	'Enter the Pretix base URL, for example https://tickets.example.org.': () => ({ message: m.ticketing_error_base_url(), field: 'base_url' }),
	'The Pretix base URL must use https.': () => ({ message: m.ticketing_error_base_url_https(), field: 'base_url' }),
	'Do not put credentials in the base URL.': () => ({ message: m.ticketing_error_base_url_credentials(), field: 'base_url' }),
	'Enter the Pretix organizer slug (letters, digits, dash, underscore).': () => ({ message: m.ticketing_error_organizer(), field: 'organizer_slug' }),
	'The Pretix API token looks too long.': () => ({ message: m.ticketing_error_token_long(), field: 'token' }),
	'Enter the fee per ticket in rupiah, for example 100000.': () => ({ message: m.projects_error_fee_format(), field: 'fee_per_ticket' }),
	'Expected amount must be a positive IDR figure.': () => ({ message: m.projects_error_amount_invalid(), field: 'expected_amount' }),
	'Amount must be a positive IDR figure.': () => ({ message: m.projects_error_amount_invalid(), field: 'amount' }),
	'Supply a purpose name of up to 300 characters.': () => ({ message: m.purposes_err_name(), field: 'name' }),
	'Choose whether the purpose records income or expense.': () => ({ message: m.purposes_err_kind(), field: 'kind' }),
	'Project not found.': () => ({ message: m.projects_error_not_found() })
};

const fieldOfLabel: Record<string, string> = { 'Start date': 'start_date', 'End date': 'end_date', 'Fee per ticket': 'fee_per_ticket', 'Tickets sold': 'tickets_sold', 'Check-outs': 'check_outs' };

/** Maps a service message to its translation (and field), or null when it is not a known one. */
export function translateProjectError(message: string, kind: string | null = null): Mapped | null {
	if (kind === 'token_required') return { message: m.ticketing_error_token_required(), field: 'token' };
	if (kind === 'token_required_changed') return { message: m.ticketing_error_token_required_changed(), field: 'token' };
	const pretix = pretixErrorText(kind);
	if (pretix) return { message: kind === 'bad_response' && message ? `${pretix} (${message})` : pretix };
	if (exact[message]) return exact[message]();
	let hit = /^(Start date|End date) must be a valid date/.exec(message);
	if (hit) return { message: m.projects_error_date_invalid(), field: fieldOfLabel[hit[1]!] };
	hit = /^(Fee per ticket|Tickets sold|Check-outs) must be a whole number/.exec(message);
	if (hit) return { message: m.projects_error_count_invalid(), field: fieldOfLabel[hit[1]!] };
	hit = /^This event is already linked to the project “(.+)”\.$/.exec(message);
	if (hit) return { message: m.projects_error_event_linked({ name: hit[1]! }) };
	hit = /^A (income|expense) purpose named “(.+)” already exists outside this project/.exec(message);
	if (hit) return { message: m.projects_error_purpose_clash({ kind: hit[1] === 'income' ? m.projects_kind_income() : m.projects_kind_expense(), name: hit[2]! }) };
	hit = /^A (income|expense) purpose with this name already exists\.$/.exec(message);
	if (hit) return { message: hit[1] === 'income' ? m.purposes_err_exists_income() : m.purposes_err_exists_expense(), field: 'name' };
	return null;
}

/** A form failure for the page: `error` and `pretixKind` for the no-JS render, `message` (+ `field`) for the inline one. */
export function projectFailure(status: number, message: string, kind: string | null = null) {
	const mapped = translateProjectError(message, kind) ?? { message };
	return fail(status, { error: mapped.message, pretixKind: kind, message: mapped.message, field: mapped.field });
}

/** Page-level failure without `message` so `use:submit` delegates to the page's top Notice instead of stuffing text inside a compact row form. */
export function pageProjectFailure(status: number, message: string, kind: string | null = null) {
	const mapped = translateProjectError(message, kind) ?? { message };
	return fail(status, { error: mapped.message, pretixKind: kind });
}

async function runSoftFail<T, F>(run: () => Promise<T>, build: (status: number, message: string, kind: string | null) => F): Promise<T | F> {
	try {
		return await run();
	} catch (cause) {
		if (isHttpError(cause) && (cause.status === 400 || cause.status === 502)) return build(cause.status, cause.body.message, cause.body.pretixKind ?? null);
		throw cause;
	}
}

export const softFail = <T>(run: () => Promise<T>) => runSoftFail(run, projectFailure);
export const softFailPage = <T>(run: () => Promise<T>) => runSoftFail(run, pageProjectFailure);
