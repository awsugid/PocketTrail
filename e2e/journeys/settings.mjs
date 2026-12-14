// Settings and platform journey: per-section permissions, role/member/pocket/
// mapping mutations, invitation lifecycle, notification opt-in gated by a
// preview token, local outbox, and platform administration guards.
import { Client } from '../harness.mjs';
import { csrfFrom, signIn } from './_util.mjs';

export async function checks(ctx) {
	const { extractCsrf } = ctx;
	let failures = 0;
	const check = (name, condition, detail = '') => {
		if (condition) process.stdout.write(`  ok   ${name}\n`);
		else {
			failures += 1;
			process.stdout.write(`  FAIL ${name}${detail ? ` — ${detail}` : ''}\n`);
		}
	};

	const alice = new Client();
	const bob = new Client();
	const dana = new Client();
	const admin = new Client();
	await signIn(alice, extractCsrf, 'alice');
	await signIn(bob, extractCsrf, 'bob');
	await signIn(dana, extractCsrf, 'dana');
	await signIn(admin, extractCsrf, 'admin');

	const settings = await alice.get('/org/demo-jakarta/settings');
	const html = await settings.text();
	const csrf = csrfFrom(html) ?? '';
	check('settings render for a member', settings.status === 200, String(settings.status));
	const sectionPages = ['pockets', 'routing', 'people', 'roles', 'notifications', 'email-history', 'ai-clients'];
	for (const section of sectionPages) {
		const page = await alice.get(`/org/demo-jakarta/settings/${section}`);
		check(`settings/${section} renders its own page`, page.status === 200, String(page.status));
	}
	check(
		'the settings index links every focused section',
		sectionPages.every((section) => html.includes(`/settings/${section}`)),
		'section link missing'
	);
	const tabsBlock = html.match(/<nav[^>]*aria-label="Bagian pengaturan"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? '';
	const tabOrder = ['Ringkasan', 'Kantong', 'Pemetaan', 'Anggota', 'Peran', 'Notifikasi', 'Riwayat email', 'Klien AI'];
	const tabPositions = tabOrder.map((label) => tabsBlock.indexOf(label));
	check(
		'settings tabs follow the Overview-first canonical order',
		tabPositions.every((pos, idx) => pos >= 0 && (idx === 0 || pos > tabPositions[idx - 1])),
		JSON.stringify(tabPositions)
	);
	check(
		'settings index includes the compact AI-assistants callout',
		html.includes('PocketTrail bisa dipakai bareng asisten AI') && html.includes('Lihat klien AI')
	);
	const bobSettings = await bob.get('/org/demo-jakarta/settings');
	const bobCsrf = csrfFrom(await bobSettings.text()) ?? '';
	check('a read-only approver still sees settings', bobSettings.status === 200, String(bobSettings.status));
	check('a member without ledger access is denied settings', (await dana.get('/org/demo-jakarta/settings')).status === 403);

	// ------------------------------------------------------------------- roles
	const roleWithoutView = await alice.postForm('/org/demo-jakarta/settings/roles?/createRole', {
		csrf_token: csrf,
		name: 'Broken role',
		perm: 'DocumentTransactions'
	});
	check('a working role without View transactions is refused', roleWithoutView.status === 400, String(roleWithoutView.status));
	const roleCreated = await alice.postForm('/org/demo-jakarta/settings/roles?/createRole', {
		csrf_token: csrf,
		name: 'Synthetic reviewer',
		perm: 'ViewTransactions'
	});
	check('a well-formed role is created', roleCreated.status === 303, String(roleCreated.status));
	const duplicateRole = await alice.postForm('/org/demo-jakarta/settings/roles?/createRole', {
		csrf_token: csrf,
		name: 'Synthetic reviewer',
		perm: 'ViewTransactions'
	});
	check('a duplicate role name is refused', duplicateRole.status === 400, String(duplicateRole.status));
	const bobRoleWrite = await bob.postForm('/org/demo-jakarta/settings/roles?/createRole', {
		csrf_token: bobCsrf,
		name: 'Unauthorized role',
		perm: 'ViewTransactions'
	});
	check('managing roles needs the permission', bobRoleWrite.status === 403, String(bobRoleWrite.status));

	// ----------------------------------------------------------------- pockets
	const pocket = await alice.postForm('/org/demo-jakarta/settings/pockets?/addPocket', {
		csrf_token: csrf,
		name: 'DEMO savings pocket',
		opening_balance: '250000',
		owner_membership_id: '1'
	});
	check('a pocket is created', pocket.status === 303, String(pocket.status));
	const duplicatePocket = await alice.postForm('/org/demo-jakarta/settings/pockets?/addPocket', {
		csrf_token: csrf,
		name: 'DEMO savings pocket',
		opening_balance: '0',
		owner_membership_id: '1'
	});
	check('a duplicate pocket name is refused', duplicatePocket.status === 400, String(duplicatePocket.status));
	const badOwner = await alice.postForm('/org/demo-jakarta/settings/pockets?/setPocketOwner', {
		csrf_token: csrf,
		id: '1',
		owner_membership_id: '999'
	});
	check('a pocket owner must be an active member', badOwner.status === 400, String(badOwner.status));

	// ---------------------------------------------------------------- mappings
	const mapping = await alice.postForm('/org/demo-jakarta/settings/routing?/addMapping', {
		csrf_token: csrf,
		pattern: 'Synthetic Vendor',
		pocket_id: '1',
		member_id: '2'
	});
	check('a statement label can be mapped', mapping.status === 303, String(mapping.status));
	const duplicateMapping = await alice.postForm('/org/demo-jakarta/settings/routing?/addMapping', {
		csrf_token: csrf,
		pattern: 'synthetic vendor',
		pocket_id: '1',
		member_id: '1'
	});
	check('a normalized duplicate mapping is refused', duplicateMapping.status === 400, String(duplicateMapping.status));

	// ------------------------------------------------------------------ people
	const unknownMember = await alice.postForm('/org/demo-jakarta/settings/people?/addMember', {
		csrf_token: csrf,
		email: 'nobody@example.test',
		role_id: '4'
	});
	check('a new email is invited without a previous sign-in', unknownMember.status === 303, String(unknownMember.status));
	const pendingPeople = await (await alice.get('/org/demo-jakarta/settings/people')).text();
	check('the new email appears as a pending invitation', pendingPeople.includes('nobody@example.test'));
	const malformedPerson = await alice.postForm('/org/demo-jakarta/settings/people?/addMember', {
		csrf_token: csrf, email: 'not-an-email', role_id: '4'
	});
	check('an invalid email is rejected', malformedPerson.status === 400);
	const duplicateMember = await alice.postForm('/org/demo-jakarta/settings/people?/addMember', {
		csrf_token: csrf,
		email: 'dana@example.test',
		role_id: '4'
	});
	check('adding an existing membership is refused', duplicateMember.status === 400, String(duplicateMember.status));
	const addedMember = await alice.postForm('/org/demo-jakarta/settings/people?/addMember', {
		csrf_token: csrf,
		email: ' ADMIN@example.test ',
		role_id: '4'
	});
	check('a signed-in identity can be granted membership', addedMember.status === 303, String(addedMember.status));
	const peopleAfterAdd = await (await alice.get('/org/demo-jakarta/settings/people')).text();
	check('an existing account is added directly, not invited', !/settings\/invitations[^]*?<strong>admin@example.test/.test(peopleAfterAdd));

	// Independent module access: a role with UpdateStock alone is valid.
	const inventoryRole = await alice.postForm('/org/demo-jakarta/settings/roles?/createRole', {
		csrf_token: csrf, name: 'Inventory Maintainer', perm: 'UpdateStock'
	});
	check('an inventory-only role can be created', inventoryRole.status === 303);
	const rolesHtml = await (await alice.get('/org/demo-jakarta/settings/roles')).text();
	const inventoryRoleId = rolesHtml.match(/(?=[^>]*value="Inventory Maintainer")[^>]*id="role-name-(\d+)"/)?.[1];
	check('the inventory role is available for assignment', Boolean(inventoryRoleId));
	if (inventoryRoleId) {
		const assigned = await alice.postForm('/org/demo-jakarta/settings/people?/setRole', {
			csrf_token: csrf, id: '4', role_id: inventoryRoleId
		});
		check('the inventory role can be assigned', assigned.status === 303);
		const stockPage = await dana.get('/org/demo-jakarta/inventory');
		const stockHtml = await stockPage.text();
		const stockCsrf = csrfFrom(stockHtml) ?? '';
		check('inventory-only members can view inventory and item history',
			stockPage.status === 200 && (await dana.get('/org/demo-jakarta/inventory/1')).status === 200);
		check('inventory-only navigation hides financial and settings links',
			!/<a[^>]*href="\/org\/demo-jakarta\/(?:transactions|imports|settings|actions)"/.test(stockHtml));
		const landing = await dana.get('/org/demo-jakarta');
		check('organization entry opens inventory', landing.headers.get('location') === '/org/demo-jakarta/inventory');
		for (const path of ['transactions', 'imports', 'settings', 'actions']) {
			check(`inventory-only member cannot open ${path}`, (await dana.get(`/org/demo-jakarta/${path}`)).status === 403);
		}
		for (const [action, fields] of [
			['addItem', { name: 'Synthetic stock-only item' }],
			['addLocation', { name: 'Synthetic stock-only location' }],
			['updateStock', { item_id: '1', location_id: '1', delta: '1', reason: 'Synthetic inventory-only adjustment' }]
		]) {
			const result = await dana.postForm(`/org/demo-jakarta/inventory?/${action}`, { csrf_token: stockCsrf, ...fields });
			check(`inventory-only member can ${action}`, result.status === 303, String(result.status));
		}
		check('inventory-only member cannot mutate roles', (await dana.postForm('/org/demo-jakarta/settings/roles?/createRole', {
			csrf_token: stockCsrf, name: 'Unauthorized', perm: 'ViewTransactions'
		})).status === 403);
	}

	const revoked = await alice.postForm('/org/demo-jakarta/settings/people?/removeMember', {
		csrf_token: csrf,
		id: '4'
	});
	check('access can be revoked', revoked.status === 303, String(revoked.status));
	const danaAfter = await dana.get('/org/demo-jakarta/transactions');
	check('revoked access is effective immediately', danaAfter.status === 403, String(danaAfter.status));
	check('revoking inventory-only membership removes inventory access', (await dana.get('/org/demo-jakarta/inventory')).status === 403);
	const restore = await alice.postForm('/org/demo-jakarta/settings/people?/restoreMember', {
		csrf_token: csrf,
		id: '4'
	});
	check('a membership can be restored', restore.status === 303, String(restore.status));
	const selfRemoval = await alice.postForm('/org/demo-jakarta/settings/people?/removeMember', {
		csrf_token: csrf,
		id: '1'
	});
	check('a member cannot remove their own membership', selfRemoval.status === 400, String(selfRemoval.status));

	// ----------------------------------------------------------- invitations
	const invited = await alice.postForm('/org/demo-jakarta/settings/invitations', {
		csrf_token: csrf,
		email: 'invitee@example.test',
		role_id: '4'
	});
	check('an invitation can be created', invited.status === 303, String(invited.status));
	const withInvite = await (await alice.get('/org/demo-jakarta/settings/people')).text();
	check('the pending invitation is listed', withInvite.includes('invitee@example.test'));
	check('invitation mail delivery is reported as local-only', /no email is sent|nggak ada email yang dikirim/i.test(withInvite));
	const invitationId = withInvite.match(/settings\/invitations\/([0-9a-f]{32,64})\/revoke/)?.[1];
	check('the invitation exposes a revoke control', Boolean(invitationId), 'no invitation id');
	if (invitationId) {
		const revokedInvite = await alice.postForm(`/org/demo-jakarta/settings/invitations/${invitationId}/revoke`, {
			csrf_token: csrf
		});
		check('an invitation can be revoked', revokedInvite.status === 303, String(revokedInvite.status));
		const afterRevoke = await (await alice.get('/org/demo-jakarta/settings/people')).text();
		check('a revoked invitation leaves the pending list', !(afterRevoke.split('invitations-heading')[1] ?? '').includes('invitee@example.test'));
	}
	const linkPage = await alice.get('/invitations/accept?token=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
	check('an unknown invitation token is not found', linkPage.status === 404, String(linkPage.status));

	// ---------------------------------------------------------- notifications
	const noPreview = await alice.postForm('/org/demo-jakarta/settings/notifications?/saveNotifications', {
		csrf_token: csrf,
		enabled: 'on',
		cutoff_date: '2025-01-01',
		preview_token: ''
	});
	check('enabling notifications needs a fresh preview', noPreview.status === 400, String(noPreview.status));
	const previewPage = await alice.get('/org/demo-jakarta/settings/notifications?cutoff_date=2025-01-01');
	const previewHtml = await previewPage.text();
	const previewToken = previewHtml.match(/name="preview_token"\s+value="([0-9a-f]+)"/)?.[1] ?? '';
	check(
		'the preview lists unique items and recipient assignments for the cutoff',
		/item unik/.test(previewHtml) && /penugasan penerima/.test(previewHtml) && previewToken !== '',
		'no preview token or summary'
	);
	// Alice (a digest recipient in the seed) switches the digest off on her profile:
	// enabling notifications and a capture then queue nothing for her; turning it back on queues the digest again.
	const aliceAccountCsrf = csrfFrom(await (await alice.get('/account')).text()) ?? '';
	const notificationFields = (categories) => [['csrf_token', aliceAccountCsrf], ...categories.map((category) => ['category', category])];
	const othersOn = ['claim_pool', 'claim_updates', 'claim_queue', 'mentions', 'assignments'];
	const optOutDigest = await alice.postForm('/account?/notifications', notificationFields(othersOn));
	check('a member can turn the weekly digest off on their profile', optOutDigest.status === 303, String(optOutDigest.status));
	const enabled = await alice.postForm('/org/demo-jakarta/settings/notifications?/saveNotifications', {
		csrf_token: csrf,
		enabled: 'on',
		cutoff_date: '2025-01-01',
		preview_token: previewToken
	});
	check('notifications can be enabled with a previewed cutoff', enabled.status === 303, String(enabled.status));
	const optedOutCapture = await alice.postForm('/org/demo-jakarta/notifications/digest', { csrf_token: csrf });
	check('a digest capture is accepted when a recipient opted out', optedOutCapture.status === 303, String(optedOutCapture.status));
	const optedOutOutbox = await (await alice.get('/org/demo-jakarta/settings/notifications')).text();
	const digestFor = (html, name) => new RegExp(`<td data-label="Jenis">Rangkuman mingguan</td><td data-label="Untuk">${name}`).test(html);
	check('an opted-out member gets no digest in the outbox', !digestFor(optedOutOutbox, 'Alice \\(fixture\\)'));
	await alice.postForm('/account?/notifications', notificationFields([...othersOn, 'digest']));
	const digest = await alice.postForm('/org/demo-jakarta/notifications/digest', { csrf_token: csrf });
	check('a digest capture is accepted', digest.status === 303, String(digest.status));
	const afterDigest = await (await alice.get('/org/demo-jakarta/settings/notifications')).text();
	check('the outbox is shown', /Outbox/.test(afterDigest));
	check('turning the digest back on queues it for the member again', digestFor(afterDigest, 'Alice \\(fixture\\)'));
	check('disabled email delivery is reported, not claimed', /Pengiriman email belum aktif/.test(afterDigest));
	const bobNotify = await bob.postForm('/org/demo-jakarta/settings/notifications?/saveNotifications', {
		csrf_token: bobCsrf,
		enabled: 'on',
		cutoff_date: '2025-01-01',
		preview_token: ''
	});
	check('changing notification settings needs the permission', bobNotify.status === 403, String(bobNotify.status));

	// ----------------------------------------------------------------- platform
	const platform = await admin.get('/platform');
	check('a platform administrator sees the platform page', platform.status === 200, String(platform.status));
	const platformHtml = await platform.text();
	const adminCsrf = csrfFrom(platformHtml) ?? '';
	check(
		'platform administration shows no organization finances',
		!/Demo Cloud Provider|Demo Venue|Rp\s?\d/.test(platformHtml)
	);
	check('a non-administrator is denied the platform page', (await bob.get('/platform')).status === 403);
	const selfAdmin = await admin.postForm('/platform/users/admin', {
		csrf_token: adminCsrf,
		user_id: 'admin',
		admin: 'true'
	});
	check('an administrator cannot change their own access', selfAdmin.status === 400, String(selfAdmin.status));
	const grant = await admin.postForm('/platform/users/admin', {
		csrf_token: adminCsrf,
		user_id: 'bob',
		admin: 'true'
	});
	check('platform access can be granted to another account', grant.status === 303, String(grant.status));
	const bobPlatform = await bob.get('/platform');
	check('the granted account can open the platform page', bobPlatform.status === 200, String(bobPlatform.status));
	const revoke = await admin.postForm('/platform/users/admin', {
		csrf_token: adminCsrf,
		user_id: 'bob',
		admin: 'false'
	});
	check('platform access can be revoked', revoke.status === 303, String(revoke.status));
	check('a revoked administrator loses the platform page', (await bob.get('/platform')).status === 403);

	const template = await admin.postForm('/platform/role-templates', {
		csrf_token: adminCsrf,
		name: 'Synthetic template',
		perm: 'ViewTransactions'
	});
	check('a platform role template is saved', template.status === 303, String(template.status));

	return failures;
}
