import { requireMember, shellContext } from '#lib/server/auth.ts';
import { filteredLedgerPage } from '#lib/server/ledger.ts';
import { listViewer } from '#lib/server/list_data.ts';
import { parseListFilters } from '#lib/server/list_filters.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
 const ctx = await requireMember(event, event.params.slug, 'ViewTransactions');
 const selection = parseListFilters(event.url.searchParams);
 const result = await filteredLedgerPage(ctx.db,ctx.org.id,selection,listViewer(ctx));
 return {shell:await shellContext(ctx),canImport:ctx.can('ImportStatements'),canDocument:ctx.can('DocumentTransactions'),...result};
};
