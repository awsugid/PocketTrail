import { requireMember } from '#lib/server/auth.ts';
import { myWorkCount } from '#lib/server/my_work.ts';
import { showMcpBanner } from '#lib/server/announcements.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async (event) => {
	const ctx = await requireMember(event, event.params.slug, ['ViewTransactions', 'UpdateStock', 'ExplainOwnActions', 'DocumentTransactions']);
	// The org layout already computed every joined org's count with this same pipeline.
	const { orgSwitcher } = await event.parent();
	const switcherCount = orgSwitcher.find((org) => org.id === ctx.org.id)?.myWorkCount;
	return { myWorkCount: switcherCount ?? await myWorkCount(ctx), showMcpBanner: await showMcpBanner(ctx.db, ctx.user.id, ctx.can('DocumentTransactions')) };
};
