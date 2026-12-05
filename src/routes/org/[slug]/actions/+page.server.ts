import { requireMember, shellContext } from '#lib/server/auth.ts';
import { myWork } from '#lib/server/my_work.ts';
import { actionForm } from '#lib/server/txns.ts';
import { dismissMcpBanner } from '#lib/server/announcements.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
 const ctx=await requireMember(event,event.params.slug,['ViewTransactions','ExplainOwnActions']);
 return {shell:await shellContext(ctx),...await myWork(ctx)};
};
export const actions: Actions = {
 dismissAssist: async event => {
  const ctx = await requireMember(event, event.params.slug, ['ViewTransactions', 'ExplainOwnActions']);
  await actionForm(event, ctx.session);
  await dismissMcpBanner(ctx.db, ctx.user.id);
  return { success: true };
 }
};
