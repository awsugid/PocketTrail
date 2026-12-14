import { redirect } from '@sveltejs/kit';
import { requireMember, shellContext, verifiedForm } from '#lib/server/auth.ts';
import { ownAction, explainOwnAction } from '#lib/server/own_actions.ts';
import { numericPathId } from '#lib/server/txns.ts';
import { localized } from '#lib/server/purposes_web_i18n.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const ctx = await requireMember(event, event.params.slug, 'ExplainOwnActions');
	return { shell: await shellContext(ctx), task: await localized(() => ownAction(ctx, numericPathId(event.params.id))) };
};
export const actions: Actions = {
	default: async (event) => {
		const ctx = await requireMember(event, event.params.slug, 'ExplainOwnActions');
		const form = await verifiedForm(event, ctx.session);
		await localized(() => explainOwnAction(ctx, numericPathId(event.params.id), form));
		redirect(303, `/org/${ctx.org.slug}/actions`);
	}
};
