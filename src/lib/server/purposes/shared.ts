// Small helpers shared by the purpose handlers.
import { error, redirect } from '@sveltejs/kit';
import { memActive, type MemRow } from '../rows';
import type { TxnCtx } from '../txns';
import { PERMISSION_LABELS, type Permission } from '#lib/domain.ts';

export const byteLen = (s: string): number => new TextEncoder().encode(s).length;

export function me(ctx: TxnCtx): MemRow {
	const row = ctx.memberRows.find((m) => m.user_id === ctx.user.id);
	if (!row || !memActive(row)) throw error(403, 'Active organization membership required.');
	return row;
}

export const memName = (ctx: TxnCtx, id: number | null | undefined): string | null =>
	id === null || id === undefined ? null : (ctx.memberRows.find((m) => m.id === id)?.name ?? null);

export const purposeUrl = (ctx: TxnCtx, id: number) => `/org/${ctx.org.slug}/purposes/${id}`;

export function requirePermission(ctx: TxnCtx, permission: Permission): void {
	if (!ctx.can(permission)) {
		throw error(403, `Access denied: your role does not include “${PERMISSION_LABELS[permission]}”.`);
	}
}

export const formStr = (form: FormData, key: string): string => {
	const value = form.get(key);
	return typeof value === 'string' ? value : '';
};

export function destination(ctx: TxnCtx, id: number, message: string): never {
	redirect(303, `/org/${ctx.org.slug}/purposes/${id}?msg=${encodeURIComponent(message)}`);
}
