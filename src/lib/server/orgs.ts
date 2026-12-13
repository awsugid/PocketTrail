// Organization listing and creation, ported from src/web/orgs.rs. Creating an
// organization is a platform-admin capability; the creator becomes its first
// Admin member and pocket owner in one atomic batch.

import { error, fail, redirect, type ActionFailure } from '@sveltejs/kit';
import * as m from '#lib/paraglide/messages.js';
import { ALL_PERMISSIONS } from '#lib/domain.ts';
import {
	assertFormCsrf,
	assertSameOrigin,
	orgsOfUser,
	requireLogin,
	type CtxEvent,
	type LoginState
} from './auth';
import { nowMs, qOne } from './db';
import { pendingInvitations, type PendingInvitation } from './invitations';

/** Lowercase letters/digits/hyphens, 2-48 chars, no leading/trailing hyphen. */
export function validSlug(s: string): boolean {
	if (s.length < 2 || s.length > 48) return false;
	if (!/^[a-z0-9-]+$/.test(s)) return false;
	return !s.startsWith('-') && !s.endsWith('-');
}

export async function orgsPageData(login: LoginState, url: URL) {
	const organizations = await orgsOfUser(login.db, login.user.id);
	const invitations = await pendingInvitations(login.db, login.user.email);
	return {
		user: {
			name: login.user.name,
			email: login.user.email,
			isPlatformAdmin: login.user.is_platform_admin !== 0
		},
		organizations,
		invitations,
		canCreate: login.user.is_platform_admin !== 0,
		csrfToken: login.session.csrf,
		msg: url.searchParams.get('msg') ?? ''
	};
}

function str(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
}

/** Validation problems come back as a failure naming the field, so the form shows them beside it, in the user's language. */
export async function createOrg(event: CtxEvent, login: LoginState, form: FormData): Promise<ActionFailure<{ message: string; field: string }>> {
	if (login.user.is_platform_admin === 0) {
		throw error(403, m.orgs_error_admin_only());
	}
	assertSameOrigin(event.request, event.url);
	assertFormCsrf(form.get('csrf_token'), login.session);
	const name = str(form, 'name').trim();
	const slug = str(form, 'slug').trim();
	if (name === '' || name.length > 120) {
		return fail(400, { message: m.orgs_error_name(), field: 'name' });
	}
	if (!validSlug(slug)) {
		return fail(400, { message: m.orgs_error_slug(), field: 'slug' });
	}
	const exists = await qOne(login.db, 'SELECT id FROM organizations WHERE slug = ?1', [slug]);
	if (exists) return fail(400, { message: m.orgs_error_slug_taken(), field: 'slug' });
	const now = nowMs();
	// Admin role with all permissions; creator becomes its first member.
	const all: string[] = ALL_PERMISSIONS.filter((permission) => permission !== 'ExplainOwnActions');
	// Org, Admin role, first membership, Main Pocket, and the audit row commit
	// in one batch; the org id is resolved by its unique slug in SQL.
	const orgId = '(SELECT id FROM organizations WHERE slug = ?1)';
	await login.db.batch([
		login.db
			.prepare(
				// New organizations notify by default; existing organizations keep
				// their explicitly chosen setting.
				'INSERT INTO organizations (slug, name, is_synthetic, notifications_enabled, created_at) VALUES (?1, ?2, 0, 1, ?3)'
			)
			.bind(slug, name, now),
		login.db
			.prepare(`INSERT INTO roles (org_id, name, permissions) VALUES (${orgId}, 'Admin', ?2)`)
			.bind(slug, JSON.stringify(all)),
		login.db.prepare(`INSERT INTO roles (org_id, name, permissions) VALUES (${orgId}, 'Assigned Actions only', '["ExplainOwnActions"]')`).bind(slug),
		login.db
			.prepare(`INSERT INTO roles (org_id, name, permissions) VALUES (${orgId}, 'Inventory Maintainer', '["UpdateStock"]')`)
			.bind(slug),
		login.db
			.prepare(
				`INSERT INTO memberships (org_id, user_id, role_id, handle, created_at) SELECT ${orgId}, ?2, id, ?2, ?3 FROM roles WHERE org_id = ${orgId} AND name = 'Admin'`
			)
			.bind(slug, login.user.id, now),
		login.db
			.prepare(
				`INSERT INTO pockets (org_id, name, opening_balance_minor, owner_membership_id) SELECT ${orgId}, 'Main Pocket', 0, id FROM memberships WHERE org_id=${orgId} AND user_id=?2`
			)
			.bind(slug, login.user.id),
		login.db
			.prepare(
				`UPDATE organizations SET creator_membership_id=(SELECT id FROM memberships WHERE org_id=${orgId} AND user_id=?2) WHERE id=${orgId}`
			)
			.bind(slug, login.user.id),
		login.db
			.prepare(
				`INSERT INTO audit_events(actor_id,org_id,action,target,outcome,created_at) SELECT ?2, ${orgId}, 'org.created', ?3, 'committed', ?4 WHERE EXISTS(SELECT 1 FROM organizations WHERE slug = ?1)`
			)
			.bind(slug, login.user.id, `organization:${slug}`, now)
	]);
	return redirect(303, `/org/${slug}/transactions`);
}

/** Convenience wrapper used by the /orgs route action. */
export async function createOrgAction(event: CtxEvent) {
	const login = await requireLogin(event);
	const form = await event.request.formData();
	return createOrg(event, login, form);
}

export type { PendingInvitation };
