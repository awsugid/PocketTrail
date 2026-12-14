import { requireOrg, actionForm, numericPathId, txnShell } from '#lib/server/txns.ts';
import {
	purposeDetail,
	postPurposeMessage,
	savePurposeNotes,
	setPurposeResponsibles,
	uploadPurposeEvidence
} from '#lib/server/purposes.ts';
import { error, fail, redirect } from '@sveltejs/kit';
import { qOne, nowMs } from '#lib/server/db.ts';
import { committedIfChanged } from '#lib/server/audit.ts';
import { purposeClaim } from '#lib/server/claims/reviewer.ts';
import { setPurposeProject } from '#lib/server/projects.ts';
import { projectRefs, projectsOfPurposes } from '#lib/server/projects/links.ts';
import { softFail } from '#lib/server/projects/web.ts';
import { localized, purposeFlash } from '#lib/server/purposes_web_i18n.ts';
import * as m from '#lib/paraglide/messages.js';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const ctx = await requireOrg(event, event.params.slug, 'ViewTransactions');
	const purpose = await localized(() => purposeDetail(ctx, numericPathId(event.params.id)));
	return {
		shell: await txnShell(ctx),
		purpose,
		project: (await projectsOfPurposes(ctx, [purpose.id]))[purpose.id] ?? null,
		canManageProjects: ctx.can('ManageProjects'),
		projectChoices: ctx.can('ManageProjects') ? await projectRefs(ctx) : [],
		historicalAdmin: ctx.can('ManageRoles') && ctx.can('ApproveTransactions'),
		// A purpose created from a reimbursement claim shows that claim (package G).
		claim: await purposeClaim(ctx.db, ctx.org.id, purpose.id),
		exemption: await qOne<{id:number;source_reference:string;reason:string}>(ctx.db,'SELECT id,source_reference,reason FROM historical_approval_exemptions WHERE org_id=?1 AND purpose_id=?2 AND revoked_at IS NULL',[ctx.org.id,numericPathId(event.params.id)]),
		msg: purposeFlash(event.url.searchParams.get('msg')),
		projectSaved: event.url.searchParams.get('projectSaved') === '1'
	};
};

export const actions: Actions = {
	project: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		const raw = form.get('project_id');
		const projectId = typeof raw === 'string' && raw !== '' ? Number(raw) : null;
		const result = await softFail(() => setPurposeProject(ctx, numericPathId(event.params.id), projectId));
		if (result) return result;
		redirect(303, `${event.url.pathname}?projectSaved=1`);
	},
	exempt: async (event) => {
		const ctx=await requireOrg(event,event.params.slug,'ManageRoles');
		if(!ctx.can('ApproveTransactions') || !ctx.can('ViewTransactions')) throw error(403,m.purpose_detail_err_admin_required());
		const form=await actionForm(event,ctx.session), id=numericPathId(event.params.id);
		const purpose=await qOne<{revision:number}>(ctx.db,'SELECT revision FROM purposes WHERE id=?1 AND org_id=?2',[id,ctx.org.id]);
		if(!purpose) throw error(404,m.purposes_err_not_found());
		const source=form.get('source_reference'),reason=form.get('reason');
		if(typeof source!=='string' || !source.trim() || source.length>2000 || typeof reason!=='string' || !reason.trim() || reason.length>2000 || form.get('confirmed')!=='yes') return fail(400,{historicalError:m.purpose_detail_err_exempt_incomplete(),source:typeof source==='string'?source:'',reason:typeof reason==='string'?reason:''});
		if(String(purpose.revision)!==form.get('revision')) return fail(409,{historicalError:m.purpose_detail_err_exempt_stale(),source,reason});
		const results=await ctx.db.batch([
			ctx.db.prepare(`INSERT INTO historical_approval_exemptions(org_id,purpose_id,source_reference,reason,actor_id,created_at) SELECT ?1,id,?3,?4,?5,?6 FROM purposes WHERE id=?2 AND org_id=?1 AND revision=?7 AND NOT EXISTS(SELECT 1 FROM historical_approval_exemptions WHERE org_id=?1 AND purpose_id=?2 AND revoked_at IS NULL)`).bind(ctx.org.id,id,source.trim(),reason.trim(),ctx.user.id,nowMs(),purpose.revision),
			committedIfChanged(ctx.db,ctx.org.id,ctx.user.id,'approval.historical_exemption',event.url.pathname)
		]);
		if(!results[0]?.meta?.changes) return fail(409,{historicalError:m.purpose_detail_err_exempt_conflict(),source,reason});
		redirect(303,`${event.url.pathname}?msg=Historical+exemption+recorded`);
	},
	revokeExemption: async (event) => {
		const ctx=await requireOrg(event,event.params.slug,'ManageRoles');
		if(!ctx.can('ApproveTransactions') || !ctx.can('ViewTransactions')) throw error(403,m.purpose_detail_err_admin_required());
		await actionForm(event,ctx.session);
		const id=numericPathId(event.params.id);
		const exemption=await qOne<{id:number}>(ctx.db,'SELECT id FROM historical_approval_exemptions WHERE org_id=?1 AND purpose_id=?2 AND revoked_at IS NULL',[ctx.org.id,id]);
		if(!exemption) throw error(404,m.purpose_detail_err_exemption_missing());
		await ctx.db.batch([
			ctx.db.prepare('UPDATE historical_approval_exemptions SET revoked_at=?1,revoked_by=?2 WHERE id=?3 AND org_id=?4 AND purpose_id=?5 AND revoked_at IS NULL').bind(nowMs(),ctx.user.id,exemption.id,ctx.org.id,id),
			committedIfChanged(ctx.db,ctx.org.id,ctx.user.id,'approval.exemption_revoked',`${event.url.pathname}/exemptions/${exemption.id}`)
		]);
		redirect(303,`${event.url.pathname}?msg=Historical+exemption+removed`);
	},
	notes: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		return localized(() => savePurposeNotes(ctx, numericPathId(event.params.id), form));
	},
	evidence: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		return localized(() => uploadPurposeEvidence(ctx, numericPathId(event.params.id), form));
	},
	message: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		return localized(() => postPurposeMessage(ctx, numericPathId(event.params.id), form));
	},
	responsibles: async (event) => {
		const ctx = await requireOrg(event, event.params.slug);
		const form = await actionForm(event, ctx.session);
		return localized(() => setPurposeResponsibles(ctx, numericPathId(event.params.id), form));
	}
};
