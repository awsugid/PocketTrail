// Minimal Pretix REST client (ADR 0014). Token is sent only in the Authorization header and never
// appears in errors or logs. `fetchImpl` is injectable for tests.

export type PretixErrorKind = 'unauthorized' | 'forbidden' | 'not_found' | 'rate_limited' | 'bad_response' | 'network' | 'currency';

export class PretixError extends Error {
	constructor(readonly kind: PretixErrorKind, message: string, readonly status: number | null = null) {
		super(message);
		this.name = 'PretixError';
	}
}

export interface PretixClientConfig {
	baseUrl: string;
	organizerSlug: string;
	token: string;
	fetchImpl?: typeof fetch;
	/** Cap on a single Retry-After wait; default 10 s. */
	maxRetryWaitMs?: number;
	sleep?: (ms: number) => Promise<void>;
	/** Per-request timeout; default 10 s. A timeout surfaces as a `network` error. */
	timeoutMs?: number;
	/** Overall budget for one client operation across pages and retries; default 45 s. */
	deadlineMs?: number;
	/** Page cap for one listing; default 500 pages (25 000 rows at 50 per page). */
	maxPages?: number;
}

export interface PretixPosition { id: number; priceMinor: number }
export interface PretixCheckinList { id: number; name: string }
export type PretixScanType = 'exit' | 'entry';

/** An event of the organizer. Dates are Asia/Jakarta calendar dates (`…Date`); `live` is false for drafts. */
export interface PretixEvent { slug: string; name: string; startDate: string | null; endDate: string | null; currency: string; live: boolean }

interface Page<T> { next?: string | null; results?: T[] }

/** "100000.00" -> 10000000 (IDR minor = x100). Exact decimal parsing, no float math; accepts negative adjustments. */
export function priceToMinor(price: unknown): number {
	const text = typeof price === 'number' ? String(price) : price;
	if (typeof text !== 'string') throw new PretixError('bad_response', 'Pretix returned a price in an unexpected format.');
	const trimmed = text.trim();
	const negative = trimmed.startsWith('-');
	const unsigned = negative ? trimmed.slice(1) : trimmed;
	if (!/^\d{1,13}(\.\d+)?$/.test(unsigned)) throw new PretixError('bad_response', 'Pretix returned a price in an unexpected format.');
	const [whole, frac = ''] = unsigned.split('.');
	const cents = (frac + '00').slice(0, 2);
	if (/[1-9]/.test(frac.slice(2))) throw new PretixError('bad_response', 'Pretix returned a price with more than two decimals.');
	const minor = Number(whole) * 100 + Number(cents);
	return negative && minor > 0 ? -minor : minor;
}

/** Pretix names are an i18n dict (`{"en": "…", "id": "…"}`) or a plain string: prefer id, then en, then the first. */
export function pickI18nName(name: unknown): string {
	if (typeof name === 'string') return name;
	if (name && typeof name === 'object') {
		const dict = name as Record<string, unknown>;
		for (const key of ['id', 'en']) if (typeof dict[key] === 'string' && dict[key]) return dict[key] as string;
		for (const value of Object.values(dict)) if (typeof value === 'string' && value) return value;
	}
	return '';
}

/** ISO datetime from Pretix -> Asia/Jakarta calendar date (`YYYY-MM-DD`), or null when unset or unparseable. */
export function jakartaDate(iso: unknown): string | null {
	if (typeof iso !== 'string') return null;
	const ms = Date.parse(iso);
	return Number.isFinite(ms) ? new Date(ms + 7 * 3600_000).toISOString().slice(0, 10) : null;
}

function toEvent(row: { slug?: unknown; name?: unknown; date_from?: unknown; date_to?: unknown; currency?: unknown; live?: unknown }): PretixEvent {
	if (typeof row.slug !== 'string' || row.slug === '' || typeof row.currency !== 'string') throw new PretixError('bad_response', 'Pretix returned an event in an unexpected format.');
	return { slug: row.slug, name: pickI18nName(row.name) || row.slug, startDate: jakartaDate(row.date_from), endDate: jakartaDate(row.date_to), currency: row.currency, live: row.live === true };
}

const segment = (s: string) => encodeURIComponent(s);
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function pretixClient(cfg: PretixClientConfig) {
	const doFetch = cfg.fetchImpl ?? fetch;
	const sleep = cfg.sleep ?? defaultSleep;
	const base = cfg.baseUrl.replace(/\/+$/, '');
	const baseUrl = new URL(base);
	const origin = baseUrl.origin;
	const timeoutMs = cfg.timeoutMs ?? 10_000;
	const deadlineMs = cfg.deadlineMs ?? 45_000;
	const maxPages = cfg.maxPages ?? 500;
	// Reset at the start of each public operation; checked before every request.
	let deadline = Date.now() + deadlineMs;
	const startOperation = () => { deadline = Date.now() + deadlineMs; };

	async function get<T>(url: string): Promise<T> {
		for (let attempt = 0; ; attempt += 1) {
			if (Date.now() > deadline) throw new PretixError('network', 'Pretix took too long to answer. Try again later.');
			let res: Response;
			try {
				// `redirect: manual`: a redirect would re-send the token to wherever it points.
				res = await doFetch(url, { headers: { Authorization: `Token ${cfg.token}`, Accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
			} catch (cause) {
				const detail = cause instanceof Error && /subrequest/i.test(cause.message)
					? 'Pretix event has too many pages to fetch in one sync.'
					: 'Could not reach Pretix. Check the base URL and try again.';
				throw new PretixError('network', detail);
			}
			if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
				throw new PretixError('bad_response', 'Pretix redirected the request. Use the final base URL (https) in the organization settings.', res.status || null);
			}
			if (res.ok) {
				try {
					return (await res.json()) as T;
				} catch {
					throw new PretixError('bad_response', 'Pretix returned a response that is not valid JSON.');
				}
			}
			if (res.status === 429 && attempt === 0) {
				const secs = Number(res.headers.get('Retry-After'));
				await sleep(Math.min(Number.isFinite(secs) && secs >= 0 ? secs * 1000 : 1000, cfg.maxRetryWaitMs ?? 10_000));
				continue;
			}
			if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt === 0) {
				await sleep(Math.min(1000, cfg.maxRetryWaitMs ?? 10_000));
				continue;
			}
			if (res.status === 401) throw new PretixError('unauthorized', 'Pretix rejected the API token (401). Save a valid token in the organization settings.', 401);
			if (res.status === 403) throw new PretixError('forbidden', 'The Pretix API token does not have permission for this organizer or event (403).', 403);
			if (res.status === 404) throw new PretixError('not_found', 'Pretix could not find the organizer, event or check-in list (404). Check the slugs and list.', 404);
			if (res.status === 429) throw new PretixError('rate_limited', 'Pretix is rate limiting requests (429). Try again in a minute.', 429);
			throw new PretixError('bad_response', `Pretix returned an unexpected error (${res.status}).`, res.status);
		}
	}

	async function all<T>(path: string, query: Record<string, string>): Promise<T[]> {
		const first = new URL(`${base}${path}`);
		for (const [k, v] of Object.entries(query)) first.searchParams.set(k, v);
		let url: string | null = first.toString();
		const out: T[] = [];
		let pages = 0;
		while (url) {
			if (pages >= maxPages) throw new PretixError('bad_response', 'Pretix returned too many pages to sync.');
			pages += 1;
			const page: Page<T> = await get<Page<T>>(url);
			out.push(...(page.results ?? []));
			// Never follow `next` off the configured host: the token would leak.
			// Self-hosted Pretix behind a reverse proxy often emits `http://` in pagination
			// links even when accessed over `https://`; upgrade scheme only for the exact same host.
			if (page.next) {
				const nextUrl: URL = new URL(page.next, url);
				const sameDefaultHost =
					baseUrl.protocol === 'https:' &&
					nextUrl.protocol === 'http:' &&
					nextUrl.hostname === baseUrl.hostname &&
					(nextUrl.port === '' || nextUrl.port === '80') &&
					(baseUrl.port === '' || baseUrl.port === '443');
				if (sameDefaultHost) {
					nextUrl.protocol = 'https:';
					nextUrl.port = baseUrl.port;
				}
				if (nextUrl.origin !== origin) throw new PretixError('bad_response', 'Pretix pagination pointed at a different host.');
				url = nextUrl.toString();
			} else {
				url = null;
			}
		}
		return out;
	}

	const eventPath = (event: string) => `/api/v1/organizers/${segment(cfg.organizerSlug)}/events/${segment(event)}`;

	return {
		/** All events of the organizer (drafts and past ones included), newest first. Bounded by the page cap. */
		async events(): Promise<PretixEvent[]> {
			startOperation();
			const rows = await all<Parameters<typeof toEvent>[0]>('/api/v1/organizers/' + segment(cfg.organizerSlug) + '/events/', { page_size: '50', ordering: '-date_from' });
			return rows.map(toEvent);
		},
		/** One event, for its name and dates. */
		async event(event: string): Promise<PretixEvent> {
			startOperation();
			return toEvent({ slug: event, ...(await get<Parameters<typeof toEvent>[0]>(`${base}${eventPath(event)}/`)) });
		},
		/** The event's currency code, for the IDR check before amounts are stored as IDR minor units. */
		async eventCurrency(event: string): Promise<string> {
			startOperation();
			const ev = await get<{ currency?: unknown }>(`${base}${eventPath(event)}/`);
			if (typeof ev.currency !== 'string') throw new PretixError('bad_response', 'Pretix did not return the event currency.');
			return ev.currency;
		},
		/** Positions of paid orders (canceled and pending excluded), with price in minor units. */
		async paidPositions(event: string): Promise<PretixPosition[]> {
			startOperation();
			const rows = await all<{ id: number; price: unknown }>(`${eventPath(event)}/orderpositions/`, { order__status: 'p', page_size: '50' });
			return rows.map((r) => ({ id: r.id, priceMinor: priceToMinor(r.price) }));
		},
		/** Distinct position ids with a successful, manual scan (exit by default, or entry for a separate check-out list). */
		async exitPositionIds(event: string, listId: number, scanType: PretixScanType = 'exit'): Promise<number[]> {
			startOperation();
			const rows = await all<{ position: number; auto_checked_in?: boolean; type?: string }>(`${eventPath(event)}/checkins/`, {
				type: scanType, successful: 'true', list: String(listId), auto_checked_in: 'false', page_size: '50'
			});
			return [...new Set(rows.filter((r) => r.auto_checked_in !== true && (r.type === undefined || r.type === scanType)).map((r) => r.position))];
		},
		async checkinLists(event: string): Promise<PretixCheckinList[]> {
			startOperation();
			const rows = await all<{ id: number; name: string }>(`${eventPath(event)}/checkinlists/`, { page_size: '50' });
			return rows.map((r) => ({ id: r.id, name: r.name }));
		}
	};
}
