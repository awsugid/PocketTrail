import { redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

import { dismissMcpBanner, showMcpBanner } from '#lib/server/announcements.ts';
import { requireMember, shellContext, verifiedForm } from '#lib/server/auth.ts';
import { nowMs, qOne } from '#lib/server/db.ts';
import { settingsPageData } from '#lib/server/settings.ts';
import { actions as aiClientActions } from './ai-clients/+page.server';

// Settings index: one page per focused section. This route summarizes live
// counts/status and links out; every section mutation lives on its own route.
export const load: PageServerLoad = async (event) => {
	const ctx = await requireMember(event, event.params.slug, 'ViewTransactions');
	const canEmailHistory = ctx.can('ViewEmailHistory');
	const canAiClients = ctx.can('DocumentTransactions');
	const canProjects = ctx.can('ManageProjects');

	const [shell, settings, emailCounts, aiClientCount, ticketingConnection, showAiCallout] = await Promise.all([
		shellContext(ctx),
		settingsPageData(ctx, event.url),
		canEmailHistory
			? qOne<{ total: number; sent: number | null; failed: number | null }>(
					ctx.db,
					`SELECT COUNT(*) AS total,
					        SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent,
					        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed
					 FROM email_log WHERE org_id = ?1`,
					[ctx.org.id]
				)
			: Promise.resolve(null),
		canAiClients
			? qOne<{ total: number }>(
					ctx.db,
					`SELECT COUNT(*) AS total FROM mcp_grants
					 WHERE (org_id = ?1 OR all_orgs = 1) AND user_id = ?2 AND revoked_at IS NULL
					   AND (EXISTS(SELECT 1 FROM mcp_tokens t WHERE t.grant_id = mcp_grants.id AND t.expires_at > ?3)
					     OR (created_at + 7776000000 > ?3 AND EXISTS(SELECT 1 FROM mcp_refresh_tokens r WHERE r.grant_id = mcp_grants.id AND r.expires_at > ?3 AND r.used_at IS NULL)))`,
					[ctx.org.id, ctx.user.id, nowMs()]
				)
			: Promise.resolve(null),
		canProjects
			? qOne<{ organizer_slug: string }>(
					ctx.db,
					'SELECT organizer_slug FROM org_ticketing_connections WHERE org_id = ?1',
					[ctx.org.id]
				)
			: Promise.resolve(null),
		showMcpBanner(ctx.db, ctx.user.id, canAiClients)
	]);

	return {
		shell,
		settings,
		emailCounts: {
			total: emailCounts?.total ?? 0,
			sent: emailCounts?.sent ?? 0,
			failed: emailCounts?.failed ?? 0
		},
		aiClientsCount: aiClientCount?.total ?? 0,
		ticketingConnected: ticketingConnection !== null,
		showAiCallout
	};
};

export const actions: Actions = {
	...aiClientActions,
	dismissMcp: async (event) => {
		const ctx = await requireMember(event, event.params.slug, 'DocumentTransactions');
		await verifiedForm(event, ctx.session);
		await dismissMcpBanner(ctx.db, ctx.user.id);
		if (event.request.headers.get('accept')?.includes('application/json')) {
			return { dismissed: true };
		}
		throw redirect(303, `/org/${ctx.org.slug}/settings`);
	}
};
