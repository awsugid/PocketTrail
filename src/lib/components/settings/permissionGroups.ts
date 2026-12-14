import * as m from '#lib/paraglide/messages.js';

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

// Labels and hints are translated here (the server list is English and shared with MCP).
const LABELS: Record<string, () => string> = {
	ViewTransactions: () => m.roles_perm_view_transactions_label(),
	DocumentTransactions: () => m.roles_perm_document_transactions_label(),
	ManagePurposes: () => m.roles_perm_manage_purposes_label(),
	ManageProjects: () => m.roles_perm_manage_projects_label(),
	CommentTransactions: () => m.roles_perm_comment_transactions_label(),
	ApproveTransactions: () => m.roles_perm_approve_transactions_label(),
	ImportStatements: () => m.roles_perm_import_statements_label(),
	UpdateStock: () => m.roles_perm_update_stock_label(),
	ExplainOwnActions: () => m.roles_perm_explain_own_actions_label(),
	ManageMembers: () => m.roles_perm_manage_members_label(),
	ManageRoles: () => m.roles_perm_manage_roles_label(),
	ManageNotifications: () => m.roles_perm_manage_notifications_label(),
	ViewEmailHistory: () => m.roles_perm_view_email_history_label(),
	SuppressNotifications: () => m.roles_perm_suppress_notifications_label()
};

const HINTS: Record<string, () => string> = {
	ViewTransactions: () => m.roles_perm_view_transactions_hint(),
	DocumentTransactions: () => m.roles_perm_document_transactions_hint(),
	ManagePurposes: () => m.roles_perm_manage_purposes_hint(),
	ManageProjects: () => m.roles_perm_manage_projects_hint(),
	CommentTransactions: () => m.roles_perm_comment_transactions_hint(),
	ApproveTransactions: () => m.roles_perm_approve_transactions_hint(),
	ImportStatements: () => m.roles_perm_import_statements_hint(),
	UpdateStock: () => m.roles_perm_update_stock_hint(),
	ExplainOwnActions: () => m.roles_perm_explain_own_actions_hint(),
	ManageMembers: () => m.roles_perm_manage_members_hint(),
	ManageRoles: () => m.roles_perm_manage_roles_hint(),
	ManageNotifications: () => m.roles_perm_manage_notifications_hint(),
	ViewEmailHistory: () => m.roles_perm_view_email_history_hint(),
	SuppressNotifications: () => m.roles_perm_suppress_notifications_hint()
};

const labelOf = (perm: { id: string; label: string }) => LABELS[perm.id]?.() ?? perm.label;
const hintOf = (id: string) => HINTS[id]?.() ?? '';

/** Permissions that only work with another one (ADR 0015): the child is shown nested under its parent. */
export const NESTED_UNDER: Record<string, string> = { ManageProjects: 'ManagePurposes' };

/** True when a nested permission's parent is not granted, so its checkbox must be disabled. */
export function isParentOff(granted: Record<string, boolean> | undefined, permId: string): boolean {
	const parent = NESTED_UNDER[permId];
	return parent !== undefined && !granted?.[parent];
}

const GROUPS: Array<{ key: PermissionGroup['key']; title: () => string; ids: string[] }> = [
	{
		key: 'ledger',
		title: () => m.roles_group_ledger(),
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
		title: () => m.roles_group_people(),
		ids: ['ManageMembers', 'ManageRoles']
	},
	{
		key: 'notifications',
		title: () => m.roles_group_notifications(),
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
			items.push({ id: perm.id, label: labelOf(perm), hint: hintOf(perm.id) });
		}
		return { key: group.key, title: group.title(), permissions: items };
	}).filter((g) => g.permissions.length > 0);

	// Keep any future/unmapped permissions visible under Ledger rather than dropping them.
	const leftovers = permissions.filter((p) => !placed.has(p.id));
	if (leftovers.length > 0 && groups[0]) {
		for (const perm of leftovers) {
			groups[0].permissions.push({ id: perm.id, label: labelOf(perm), hint: hintOf(perm.id) });
		}
	}

	return groups;
}
