// Read helpers that show a purpose's project on purpose and transaction pages and feed the project pickers.
import { qAll } from '../db';
import type { TxnCtx } from '../txns';

export interface ProjectRef {
	id: number;
	name: string;
}

export async function projectRefs(ctx: TxnCtx): Promise<ProjectRef[]> {
	return qAll<ProjectRef>(ctx.db, 'SELECT id, name FROM projects WHERE org_id = ?1 ORDER BY name COLLATE NOCASE, id', [ctx.org.id]);
}

/** purposeId -> project, for the given purposes that belong to a project. */
export async function projectsOfPurposes(ctx: TxnCtx, purposeIds: readonly number[]): Promise<Record<number, ProjectRef>> {
	if (purposeIds.length === 0) return {};
	const rows = await qAll<{ purpose_id: number; id: number; name: string }>(
		ctx.db,
		`SELECT p.id AS purpose_id, pr.id, pr.name FROM purposes p JOIN projects pr ON pr.id = p.project_id AND pr.org_id = p.org_id
		 WHERE p.org_id = ?1 AND p.id IN (${purposeIds.map((_, i) => `?${i + 2}`).join(',')})`,
		[ctx.org.id, ...purposeIds]
	);
	return Object.fromEntries(rows.map((r) => [r.purpose_id, { id: r.id, name: r.name }]));
}

/** Purposes not in any project, for the "add purpose" picker. */
export async function purposesWithoutProject(ctx: TxnCtx): Promise<{ id: number; name: string; kind: 'income' | 'expense' }[]> {
	return qAll(ctx.db, 'SELECT id, name, kind FROM purposes WHERE org_id = ?1 AND project_id IS NULL ORDER BY name COLLATE NOCASE, id', [ctx.org.id]);
}
