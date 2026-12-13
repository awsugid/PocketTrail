// Shared display helpers for the Projects and ticketing screens.
import { fmtDate } from '#lib/fmt.ts';
import * as m from '#lib/paraglide/messages.js';

/** "10 Jun 2025 – 12 Jun 2025", "Mulai …", "Sampai …" or "Tanpa tanggal". */
export function datesLabel(start: string | null, end: string | null): string {
	return start && end ? m.projects_dates_range({ from: fmtDate(start), to: fmtDate(end) }) : start ? m.projects_dates_from({ from: fmtDate(start) }) : end ? m.projects_dates_until({ to: fmtDate(end) }) : m.projects_dates_none();
}

const pretixErrors = {
	unauthorized: () => m.projects_ticketing_error_unauthorized(),
	forbidden: () => m.projects_ticketing_error_forbidden(),
	not_found: () => m.projects_ticketing_error_not_found(),
	rate_limited: () => m.projects_ticketing_error_rate_limited(),
	bad_response: () => m.projects_ticketing_error_bad_response(),
	network: () => m.projects_ticketing_error_network(),
	currency: () => m.projects_ticketing_error_currency()
} as const;

/** The translated message for a Pretix failure kind, or null for an unknown kind. */
export function pretixErrorText(kind: string | null | undefined): string | null {
	return kind && kind in pretixErrors ? pretixErrors[kind as keyof typeof pretixErrors]() : null;
}
