// The organization's single ticketing (Pretix) connection (ADR 0014). The token is encrypted at
// rest, write-only for users: nothing here returns it except `readTicketingToken`, which is for
// server-side sync code and must never be passed to page data, MCP output, logs or audit text.
import { error } from '@sveltejs/kit';
import { qOne, nowMs } from '../db';
import { committedBy } from '../audit';
import type { TxnCtx } from '../txns';
import { isoAt } from '#lib/fmt.ts';
import { requirePermission } from '../purposes/shared';
import { decryptToken, encryptToken } from './crypto';

export interface TicketingConnectionView {
	baseUrl: string;
	organizerSlug: string;
	tokenSet: true;
	updatedAt: string;
}

export interface TicketingConnectionInput {
	baseUrl: string;
	organizerSlug: string;
	/** Blank keeps the stored token only while the base URL and organizer slug are unchanged; changing either needs a new token. */
	token?: string | null;
}

interface ConnectionRow { org_id: number; base_url: string; organizer_slug: string; token_encrypted: string; updated_at: number }

function cleanBaseUrl(raw: string): string {
	let url: URL;
	try {
		url = new URL(raw.trim());
	} catch {
		throw error(400, 'Enter the Pretix base URL, for example https://tickets.example.org.');
	}
	if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') throw error(400, 'The Pretix base URL must use https.');
	if (url.username || url.password) throw error(400, 'Do not put credentials in the base URL.');
	return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

/** Connection metadata for the settings UI; ManageProjects only. Never includes the token. */
export async function ticketingConnection(ctx: TxnCtx): Promise<TicketingConnectionView | null> {
	requirePermission(ctx, 'ManageProjects');
	const row = await qOne<ConnectionRow>(ctx.db, 'SELECT * FROM org_ticketing_connections WHERE org_id = ?1', [ctx.org.id]);
	return row ? { baseUrl: row.base_url, organizerSlug: row.organizer_slug, tokenSet: true, updatedAt: isoAt(row.updated_at) } : null;
}

export async function saveTicketingConnection(ctx: TxnCtx, input: TicketingConnectionInput): Promise<TicketingConnectionView> {
	requirePermission(ctx, 'ManageProjects');
	const baseUrl = cleanBaseUrl(input.baseUrl ?? '');
	const organizerSlug = (input.organizerSlug ?? '').trim();
	if (!/^[A-Za-z0-9_.-]{1,100}$/.test(organizerSlug)) throw error(400, 'Enter the Pretix organizer slug (letters, digits, dash, underscore).');
	const existing = await qOne<ConnectionRow>(ctx.db, 'SELECT * FROM org_ticketing_connections WHERE org_id = ?1', [ctx.org.id]);
	const token = (input.token ?? '').trim();
	if (token === '' && !existing) throw error(400, { message: 'Enter the Pretix API token.', pretixKind: 'token_required' });
	// The stored token must never follow a changed destination: it would be sent to the new host.
	if (token === '' && existing && (existing.base_url !== baseUrl || existing.organizer_slug !== organizerSlug)) {
		throw error(400, { message: 'Changing the base URL or organizer needs a new API token. Enter the token for the new connection.', pretixKind: 'token_required_changed' });
	}
	if (token.length > 500) throw error(400, 'The Pretix API token looks too long.');
	const encrypted = token === '' ? existing!.token_encrypted : await encryptToken(ctx.env.SECRET_SESSION_KEY, token);
	const now = nowMs();
	await ctx.db.batch([
		ctx.db
			.prepare(
				`INSERT INTO org_ticketing_connections (org_id,base_url,organizer_slug,token_encrypted,updated_at) VALUES (?1,?2,?3,?4,?5)
				 ON CONFLICT(org_id) DO UPDATE SET base_url=excluded.base_url, organizer_slug=excluded.organizer_slug, token_encrypted=excluded.token_encrypted, updated_at=excluded.updated_at`
			)
			.bind(ctx.org.id, baseUrl, organizerSlug, encrypted, now),
		committedBy(ctx, token === '' ? 'ticketing.updated' : 'ticketing.token_set', `organizer:${organizerSlug}`)
	]);
	return { baseUrl, organizerSlug, tokenSet: true, updatedAt: isoAt(now) };
}

export async function removeTicketingConnection(ctx: TxnCtx): Promise<void> {
	requirePermission(ctx, 'ManageProjects');
	await ctx.db.batch([
		ctx.db.prepare('DELETE FROM org_ticketing_connections WHERE org_id = ?1').bind(ctx.org.id),
		committedBy(ctx, 'ticketing.removed', `org:${ctx.org.id}`)
	]);
}

/** Server-side only: the decrypted connection for the sync client. Requires ManageProjects. */
export async function readTicketingToken(ctx: TxnCtx): Promise<{ baseUrl: string; organizerSlug: string; token: string } | null> {
	requirePermission(ctx, 'ManageProjects');
	const row = await qOne<ConnectionRow>(ctx.db, 'SELECT * FROM org_ticketing_connections WHERE org_id = ?1', [ctx.org.id]);
	if (!row) return null;
	return { baseUrl: row.base_url, organizerSlug: row.organizer_slug, token: await decryptToken(ctx.env.SECRET_SESSION_KEY, row.token_encrypted) };
}
