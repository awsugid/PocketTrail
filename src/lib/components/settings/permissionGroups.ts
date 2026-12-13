export interface PermissionMeta {
	id: string;
	label: string;
	hint: string;
}

export interface PermissionGroup {
	key: 'ledger' | 'people' | 'notifications';
	title: string;
	permissions: PermissionMeta[];
}

const HINTS: Record<string, string> = {
	ViewTransactions: 'Read transactions, receipts, and allocations (not needed for inventory-only roles)',
	DocumentTransactions: 'Update notes, allocate to purposes, and upload supporting evidence',
	ManagePurposes: 'Create purposes, edit their notes and set responsible members',
	ManageProjects: 'Create projects, move purposes into them and connect ticketing',
	CommentTransactions: 'Post comments and @mentions on transactions',
	ApproveTransactions: 'Review and approve submitted expenses (excluding own)',
	ImportStatements: 'Upload Jago PDF statements and manage label routing',
	UpdateStock: 'Adjust inventory stock levels, items, and locations',
	ExplainOwnActions: 'Restricted invitee access for assigned items only',
	ManageMembers: 'Invite, assign roles, and revoke workspace access',
	ManageRoles: 'Create roles and modify this permission matrix',
	ManageNotifications: 'Change cutoff dates, enable reminders, and send digests',
	ViewEmailHistory: 'Inspect delivery status and previews of sent emails',
	SuppressNotifications: 'Suppress automated reminders on individual transactions'
};

/** Permissions that only work with another one (ADR 0015): the child is shown nested under its parent. */
export const NESTED_UNDER: Record<string, string> = { ManageProjects: 'ManagePurposes' };

/** True when a nested permission's parent is not granted, so its checkbox must be disabled. */
export function isParentOff(granted: Record<string, boolean> | undefined, permId: string): boolean {
	const parent = NESTED_UNDER[permId];
	return parent !== undefined && !granted?.[parent];
}

const GROUPS: Array<{ key: PermissionGroup['key']; title: string; ids: string[] }> = [
	{
		key: 'ledger',
		title: 'Ledger',
		ids: [
			'ViewTransactions',
			'DocumentTransactions',
			'ManagePurposes',
			'ManageProjects',
			'CommentTransactions',
			'ApproveTransactions',
			'ImportStatements',
			'UpdateStock',
			'ExplainOwnActions'
		]
	},
	{
		key: 'people',
		title: 'People',
		ids: ['ManageMembers', 'ManageRoles']
	},
	{
		key: 'notifications',
		title: 'Notifications',
		ids: ['ManageNotifications', 'ViewEmailHistory', 'SuppressNotifications']
	}
];

/** Groups the server-provided permission list into Ledger, People, and Notifications. */
export function groupPermissions(permissions: ReadonlyArray<{ id: string; label: string }>): PermissionGroup[] {
	const byId = new Map(permissions.map((p) => [p.id, p]));
	const placed = new Set<string>();

	const groups: PermissionGroup[] = GROUPS.map((group) => {
		const items: PermissionMeta[] = [];
		for (const id of group.ids) {
			const perm = byId.get(id);
			if (!perm) continue;
			placed.add(id);
			items.push({ id: perm.id, label: perm.label, hint: HINTS[perm.id] ?? '' });
		}
		return { key: group.key, title: group.title, permissions: items };
	}).filter((g) => g.permissions.length > 0);

	// Keep any future/unmapped permissions visible under Ledger rather than dropping them.
	const leftovers = permissions.filter((p) => !placed.has(p.id));
	if (leftovers.length > 0 && groups[0]) {
		for (const perm of leftovers) {
			groups[0].permissions.push({ id: perm.id, label: perm.label, hint: HINTS[perm.id] ?? '' });
		}
	}

	return groups;
}
