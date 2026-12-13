// "Create project from tag" (web-only, docs/projects.md): a tag labels transactions; the purposes those
// transactions are allocated to become a new project's breakdown lines. The preview also shows money the
// same purposes carry from transactions WITHOUT the tag, so nobody is surprised by what moves.
// Purposes already in another project are listed and skipped: a purpose has at most one project.
import { error } from '@sveltejs/kit';
import { qAll, qOne } from '../db';
import type { TxnCtx } from '../txns';
import { requirePermission } from '../purposes/shared';
import { createProject, setPurposeProject } from './service';

export interface FromTagLine {
	purposeId: number;
	name: string;
	kind: 'income' | 'expense';
	/** Allocated from transactions that carry the tag. */
	taggedMinor: number;
	/** Allocated from transactions that do not carry the tag. */
	untaggedMinor: number;
	currentProjectId: number | null;
	currentProjectName: string | null;
	/** False when the purpose already belongs to a project: it is skipped, not moved. */
	willMove: boolean;
}

export interface FromTagPreview {
	tag: { id: number; name: string };
	lines: FromTagLine[];
	moveCount: number;
	skipCount: number;
}

export interface ProjectTagOption {
	id: number;
	name: string;
	transactionCount: number;
}

/** Tags of the organization with how many transactions carry each (empty tags are left out). */
export async function projectTagOptions(ctx: TxnCtx): Promise<ProjectTagOption[]> {
	requirePermission(ctx, 'ManageProjects');
	return qAll<ProjectTagOption>(
		ctx.db,
		`SELECT g.id, g.name, COUNT(tt.transaction_id) AS transactionCount
		 FROM tags g JOIN transaction_tags tt ON tt.tag_id = g.id AND tt.org_id = g.org_id
		 WHERE g.org_id = ?1 GROUP BY g.id ORDER BY g.name COLLATE NOCASE, g.id`,
		[ctx.org.id]
	);
}

export async function previewProjectFromTag(ctx: TxnCtx, tagId: number): Promise<FromTagPreview> {
	requirePermission(ctx, 'ManageProjects');
	const tag = await qOne<{ id: number; name: string }>(ctx.db, 'SELECT id, name FROM tags WHERE id = ?1 AND org_id = ?2', [tagId, ctx.org.id]);
	if (!tag) throw error(400, 'Choose a tag of this organization.');
	const rows = await qAll<{ id: number; name: string; kind: 'income' | 'expense'; project_id: number | null; project_name: string | null; tagged: number; untagged: number }>(
		ctx.db,
		`SELECT p.id, p.name, p.kind, p.project_id, pr.name AS project_name,
		        COALESCE(SUM(CASE WHEN EXISTS (SELECT 1 FROM transaction_tags tt WHERE tt.org_id = a.org_id AND tt.transaction_id = a.transaction_id AND tt.tag_id = ?2) THEN a.amount_minor ELSE 0 END), 0) AS tagged,
		        COALESCE(SUM(CASE WHEN EXISTS (SELECT 1 FROM transaction_tags tt WHERE tt.org_id = a.org_id AND tt.transaction_id = a.transaction_id AND tt.tag_id = ?2) THEN 0 ELSE a.amount_minor END), 0) AS untagged
		 FROM purposes p
		 JOIN allocations a ON a.purpose_id = p.id AND a.org_id = p.org_id
		 LEFT JOIN projects pr ON pr.id = p.project_id AND pr.org_id = p.org_id
		 WHERE p.org_id = ?1
		   AND p.id IN (SELECT a2.purpose_id FROM allocations a2 JOIN transaction_tags t2 ON t2.transaction_id = a2.transaction_id AND t2.org_id = a2.org_id WHERE a2.org_id = ?1 AND t2.tag_id = ?2)
		 GROUP BY p.id ORDER BY p.kind DESC, p.name COLLATE NOCASE, p.id`,
		[ctx.org.id, tagId]
	);
	const lines: FromTagLine[] = rows.map((r) => ({
		purposeId: r.id, name: r.name, kind: r.kind, taggedMinor: r.tagged, untaggedMinor: r.untagged,
		currentProjectId: r.project_id, currentProjectName: r.project_name, willMove: r.project_id === null
	}));
	const moveCount = lines.filter((l) => l.willMove).length;
	return { tag, lines, moveCount, skipCount: lines.length - moveCount };
}

/** Creates the project and moves the movable purposes into it; the preview is recomputed here, never trusted from the client. */
export async function createProjectFromTag(ctx: TxnCtx, tagId: number, name: string): Promise<{ projectId: number; moved: number; skipped: number }> {
	requirePermission(ctx, 'ManageProjects');
	const preview = await previewProjectFromTag(ctx, tagId);
	if (preview.moveCount === 0) throw error(400, 'No purposes of this tag can be moved into a new project.');
	const projectId = await createProject(ctx, { name });
	for (const line of preview.lines) if (line.willMove) await setPurposeProject(ctx, line.purposeId, projectId);
	return { projectId, moved: preview.moveCount, skipped: preview.skipCount };
}
