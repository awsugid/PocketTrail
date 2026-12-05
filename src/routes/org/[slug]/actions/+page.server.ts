import { requireMember, shellContext } from '#lib/server/auth.ts';
import { myWork } from '#lib/server/my_work.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
 const ctx=await requireMember(event,event.params.slug,['ViewTransactions','ExplainOwnActions']);
 return {shell:await shellContext(ctx),...await myWork(ctx)};
};
