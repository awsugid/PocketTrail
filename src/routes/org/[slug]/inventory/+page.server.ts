import { fail, redirect } from '@sveltejs/kit';
import { isoAt } from '#lib/fmt.ts';
import type { Actions, PageServerLoad } from './$types';
import * as m from '#lib/paraglide/messages.js';
import { inventoryFlash } from '#lib/server/inventory_actions.ts';

import { requireMember, shellContext, verifiedForm, type TenantContext } from '#lib/server/auth.ts';
import { updateStock } from '#lib/server/stock_action.ts';
import { maintainInventory } from '#lib/server/inventory_actions.ts';
import {
	addItemStatements,
	addLocationStatements,
	inventoryItems,
	inventoryLevels,
	inventoryLocations
} from '#lib/server/inventory.ts';

// Inventory viewing accepts ledger viewers or independent inventory maintainers;
// recording changes requires UpdateStock. Every mutation re-checks its own
// permission here — there is no layout-level gate.

/** Wire shape: `archivedAt` is an ISO-8601 instant or null (naming rules: AGENTS.md → Conventions). */
const locationView = (location: { id: number; name: string; archived_at: number | null }) => ({ id: location.id, name: location.name, archivedAt: location.archived_at === null ? null : isoAt(location.archived_at) });

export const load: PageServerLoad = async (event) => {
	const ctx = await requireMember(event, event.params.slug, ['ViewTransactions', 'UpdateStock']);
	const showArchived = event.url.searchParams.get('archived') === '1';
	const selectedItemId = Number(event.url.searchParams.get('adjust')) || null;
	const [items, levels, locations] = await Promise.all([
		inventoryItems(ctx.db, ctx.org.id, true),
		inventoryLevels(ctx.db, ctx.org.id),
		inventoryLocations(ctx.db, ctx.org.id, true)
	]);
	const byItem = new Map<number, Array<{ locationId: number; locationName: string; qty: number }>>();
	const totals = new Map<number, number>();
	for (const level of levels) {
		totals.set(level.item_id, (totals.get(level.item_id) ?? 0) + level.qty);
		const list = byItem.get(level.item_id) ?? [];
		list.push({ locationId: level.location_id, locationName: level.location_name, qty: level.qty });
		byItem.set(level.item_id, list);
	}
	return {
		shell: await shellContext(ctx),
		message: inventoryFlash(event.url.searchParams.get('msg')),
		showArchived,
		selectedItemId: items.some((item) => item.id === selectedItemId && item.archived_at === null) ? selectedItemId : null,
		stockItems: items.filter((item) => item.archived_at === null),
		items: items.filter((item) => (item.archived_at !== null) === showArchived).map((item) => ({
			id: item.id,
			name: item.name,
			variant: item.variant,
			archived: item.archived_at !== null,
			levels: byItem.get(item.id) ?? [],
			totalQty: totals.get(item.id) ?? 0
		})),
		locations: locations.filter((location) => location.archived_at === null).map(locationView),
		managedLocations: locations.filter((location) => (location.archived_at !== null) === showArchived).map(locationView),
		can: { updateStock: ctx.can('UpdateStock') }
	};
};

/** The acting user's active membership id, or null without one. */
function ownMembershipId(ctx: TenantContext): number | null {
	const own = ctx.memberRows.find((m) => m.user_id === ctx.user.id);
	return own && own.removed_at === null ? own.id : null;
}

export const actions: Actions = {
	addItem: async (event) => {
		const ctx = await requireMember(event, event.params.slug, 'UpdateStock');
		const own = ownMembershipId(ctx);
		if (own === null) return fail(403, { message: m.inventory_err_membership() });
		const form = await verifiedForm(event, ctx.session);
		const name = String(form.get('name') ?? '').trim();
		if (name === '' || name.length > 100) return fail(400, { message: m.inventory_err_item_name(), field: 'name' });
		const variant = String(form.get('variant') ?? '').trim();
		if (variant.length > 100) return fail(400, { message: m.inventory_err_variant(), field: 'variant' });
		const results = await ctx.db.batch(addItemStatements(ctx.db, ctx.org.id, ctx.user.id, own, name, variant));
		if (results[0]?.meta?.changes !== 1) return fail(400, { message: m.inventory_err_item_exists(), field: 'name' });
		throw redirect(303, `/org/${ctx.org.slug}/inventory?msg=Added`);
	},

	addLocation: async (event) => {
		const ctx = await requireMember(event, event.params.slug, 'UpdateStock');
		const form = await verifiedForm(event, ctx.session);
		const name = String(form.get('name') ?? '').trim();
		if (name === '' || name.length > 100) return fail(400, { message: m.inventory_err_location_name(), field: 'name' });
		const results = await ctx.db.batch(addLocationStatements(ctx.db, ctx.org.id, ctx.user.id, name));
		if (results[0]?.meta?.changes !== 1) return fail(400, { message: m.inventory_err_location_exists(), field: 'name' });
		throw redirect(303, `/org/${ctx.org.slug}/inventory?msg=Added`);
	},

	updateStock: (event) => updateStock(event, (slug) => `/org/${slug}/inventory?msg=Updated`),
	saveLocation: (event) => maintainInventory(event, 'location', 'save'),
	archiveLocation: (event) => maintainInventory(event, 'location', 'archive'),
	restoreLocation: (event) => maintainInventory(event, 'location', 'restore')
};
