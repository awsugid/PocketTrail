import { redirect } from '@sveltejs/kit';
import { requireMember } from '#lib/server/auth.ts';
import type { PageServerLoad } from './$types';
export const load: PageServerLoad = async (event) => {
 await requireMember(event,event.params.slug,'ViewTransactions');
 redirect(303, `/org/${event.params.slug}/actions#review`);
};
