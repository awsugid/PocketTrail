import { requireLogin } from '#lib/server/auth.ts';
import { crossOrgWorkOnce } from '#lib/server/cross_org_work.ts';
import { googlePicture } from '#lib/server/profile.ts';
import type { PageServerLoad } from './$types';

// Combined My work across all joined organizations. Items are evaluated per
// organization with the viewer's membership in that organization.
export const load: PageServerLoad = async (event) => {
	const login = await requireLogin(event);
	const { groups, orgs, total } = await crossOrgWorkOnce(event, login);
	return {
		user: {
			name: login.user.name,
			email: login.user.email,
			picture: login.user.picture ? googlePicture(login.user.picture) : null,
			isPlatformAdmin: login.user.is_platform_admin !== 0
		},
		csrfToken: login.session.csrf,
		orgSwitcher: orgs,
		total,
		groups: groups.map(({ org, myWorkCount, items }) => ({ org, myWorkCount, items }))
	};
};
