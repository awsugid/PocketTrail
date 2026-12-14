import { redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

import { bindings, requireMember, shellContext, verifiedForm } from '#lib/server/auth.ts';
import { LOGO_PERMISSION, orgLogoUrl, removeOrgLogo, uploadOrgLogo } from '#lib/server/org_logo.ts';
import { backPath, settingsCan } from '#lib/server/settings.ts';
import { fmtTsOrDash, isoAt } from '#lib/fmt.ts';
import { localized } from '#lib/server/settings_i18n.ts';

// Organization identity. Today that is the logo; it appears in the app shell,
// the org switcher and (absolute URL) in emails and MCP. ManageRoles only.
export const load: PageServerLoad = async (event) => {
	const ctx = await requireMember(event, event.params.slug, LOGO_PERMISSION);
	const { org } = ctx;
	const url = orgLogoUrl(org);
	return {
		shell: await shellContext(ctx),
		can: settingsCan(ctx),
		msg: event.url.searchParams.get('msg') ?? '',
		logo: org.logo_key && url
			? {
					url,
					filename: org.logo_filename ?? 'logo',
					contentType: org.logo_content_type,
					sizeBytes: org.logo_size_bytes,
					width: org.logo_width,
					height: org.logo_height,
					updatedAt: org.logo_updated_at === null ? null : isoAt(org.logo_updated_at),
					updatedAtLabel: org.logo_updated_at === null ? null : fmtTsOrDash(org.logo_updated_at),
					updatedByName: ctx.memberRows.find((member) => member.user_id === org.logo_updated_by)?.name ?? null
				}
			: null
	};
};

export const actions: Actions = {
	// Plain multipart POST: works without JavaScript; `use:submit` follows the redirect in place.
	upload: async (event) => {
		const ctx = await requireMember(event, event.params.slug, LOGO_PERMISSION);
		const form = await verifiedForm(event, ctx.session);
		return localized(async () => {
			const { warnings } = await uploadOrgLogo(ctx, bindings(event.platform).DOCUMENTS, form);
			throw redirect(303, backPath(ctx.org.slug, ['Logo saved.', ...warnings].join(' '), 'organization'));
		});
	},
	remove: async (event) => {
		const ctx = await requireMember(event, event.params.slug, LOGO_PERMISSION);
		await verifiedForm(event, ctx.session);
		await removeOrgLogo(ctx, bindings(event.platform).DOCUMENTS);
		throw redirect(303, backPath(ctx.org.slug, 'Logo removed.', 'organization'));
	}
};
