// Minimal Pretix REST client (ADR 0014). Token is sent only in the Authorization header and never
// appears in errors or logs. `fetchImpl` is injectable for tests.

export type PretixErrorKind = 'unauthorized' | 'forbidden' | 'not_found' | 'rate_limited' | 'bad_response' | 'network';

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
}

export interface PretixPosition { id: number; priceMinor: number }
export interface PretixCheckinList { id: number; name: string }

interface Page<T> { next?: string | null; results?: T[] }

/** "100000.00" -> 10000000 (IDR minor = x100). Exact decimal parsing, no float math. */
export function priceToMinor(price: unknown): number {
	const text = typeof price === 'number' ? String(price) : price;
	if (typeof text !== 'string' || !/^\d{1,13}(\.\d+)?$/.test(text.trim())) throw new PretixError('bad_response', 'Pretix returned a price in an unexpected format.');
	const [whole, frac = ''] = text.trim().split('.');
	const cents = (frac + '00').slice(0, 2);
	if (/[1-9]/.test(frac.slice(2))) throw new PretixError('bad_response', 'Pretix returned a price with more than two decimals.');
	return Number(whole) * 100 + Number(cents);
}

const segment = (s: string) => encodeURIComponent(s);
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function pretixClient(cfg: PretixClientConfig) {
	const doFetch = cfg.fetchImpl ?? fetch;
	const sleep = cfg.sleep ?? defaultSleep;
	const base = cfg.baseUrl.replace(/\/+$/, '');
	const origin = new URL(base).origin;

	async function get<T>(url: string): Promise<Page<T>> {
		for (let attempt = 0; ; attempt += 1) {
			let res: Response;
			try {
				res = await doFetch(url, { headers: { Authorization: `Token ${cfg.token}`, Accept: 'application/json' } });
			} catch {
				throw new PretixError('network', 'Could not reach Pretix. Check the base URL and try again.');
			}
			if (res.ok) {
				try {
					return (await res.json()) as Page<T>;
				} catch {
					throw new PretixError('bad_response', 'Pretix returned a response that is not valid JSON.');
				}
			}
			if (res.status === 429 && attempt === 0) {
				const secs = Number(res.headers.get('Retry-After'));
				await sleep(Math.min(Number.isFinite(secs) && secs >= 0 ? secs * 1000 : 1000, cfg.maxRetryWaitMs ?? 10_000));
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
		for (let pages = 0; url && pages < 2000; pages += 1) {
			const page: Page<T> = await get<T>(url);
			out.push(...(page.results ?? []));
			// Never follow `next` off the configured host: the token would leak.
			url = page.next ? new URL(page.next, url).toString() : null;
			if (url && new URL(url).origin !== origin) throw new PretixError('bad_response', 'Pretix pagination pointed at a different host.');
		}
		return out;
	}

	const eventPath = (event: string) => `/api/v1/organizers/${segment(cfg.organizerSlug)}/events/${segment(event)}`;

	return {
		/** Positions of paid orders (canceled and pending excluded), with price in minor units. */
		async paidPositions(event: string): Promise<PretixPosition[]> {
			const rows = await all<{ id: number; price: unknown }>(`${eventPath(event)}/orderpositions/`, { order__status: 'p', page_size: '50' });
			return rows.map((r) => ({ id: r.id, priceMinor: priceToMinor(r.price) }));
		},
		/** Distinct position ids with a successful, manual exit check-in on a list. */
		async exitPositionIds(event: string, listId: number): Promise<number[]> {
			const rows = await all<{ position: number; auto_checked_in?: boolean; type?: string }>(`${eventPath(event)}/checkins/`, {
				type: 'exit', successful: 'true', list: String(listId), auto_checked_in: 'false', page_size: '50'
			});
			return [...new Set(rows.filter((r) => r.auto_checked_in !== true && (r.type === undefined || r.type === 'exit')).map((r) => r.position))];
		},
		async checkinLists(event: string): Promise<PretixCheckinList[]> {
			const rows = await all<{ id: number; name: string }>(`${eventPath(event)}/checkinlists/`, { page_size: '50' });
			return rows.map((r) => ({ id: r.id, name: r.name }));
		}
	};
}
