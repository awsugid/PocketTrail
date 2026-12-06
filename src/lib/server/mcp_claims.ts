// MCP adapter for reimbursement claims (work package D). Four tools, all calling the claim services in
// ./claims (no rule is re-implemented here): list_claims, claim_details (read, `claims:read`) and
// submit_claim, comment_on_claim (write, `claims:write`). There is deliberately no approve, decline,
// request-changes, pay or link tool: reviewers decide in the web app (docs/mcp.md).
//
// Claims are not organization-scoped records, so these tools do not use `recordOrg()` / the `org` argument.
// They authorize per user, like the web pages: claimant of the claim, pool reviewer, or a member of the
// owning organization, each evaluated live by the claim services. Only user-wide connections (all_orgs
// grants) get them; a legacy org-bound grant (ADR 0005) never does.
//
// Known limitation: a claimant with no membership cannot connect an MCP client at all (mcp_grants.org_id is
// NOT NULL and the consent flow anchors every grant to a membership); see docs/mcp.md.

import { error, type RequestEvent } from '@sveltejs/kit';
import { CLAIM_RECEIPT_MAX_BYTES, type ClaimStatus } from '#lib/claims.ts';
import { bindings } from './auth';
import { exec, nowMs, qOne } from './db';
import {
	claimDetail,
	isClaimError,
	isPoolReviewer,
	listClaimMessages,
	listOrgClaims,
	listOwnClaims,
	listPoolClaims,
	memberAccess,
	postClaimMessage,
	scheduleClaimDelivery,
	submitClaim,
	type ClaimActor,
	type ClaimMessageRecord,
	type ClaimPayoutRecord,
	type ClaimRecord,
	type ClaimsEnv
} from './claims';
import { orgRef } from './mcp_orgs';
import { toolByName } from './mcp_contract';
import type { Credential } from './mcp';
import type { TxnCtx } from './txns';

const DEFAULT_LIMIT = 50;

/** Domain failures become tool errors with the service's own status and English message. */
function failure(cause: unknown): never {
	if (isClaimError(cause)) throw error(cause.status, cause.message);
	throw cause;
}

function only(args: Record<string, unknown>, allowed: string[]) {
	const unknown = Object.keys(args).find((key) => !allowed.includes(key));
	if (unknown !== undefined) throw error(400, `Unknown argument ${unknown}. Accepted: ${allowed.join(', ')}.`);
}
const text = (value: unknown, what: string, max: number): string => {
	if (typeof value !== 'string' || value.length > max) throw error(400, `${what} must be a string of at most ${max} characters.`);
	return value;
};
function idArg(args: Record<string, unknown>): number {
	if (!Number.isSafeInteger(args.id) || Number(args.id) < 1) throw error(400, 'Valid claim ID required.');
	return Number(args.id);
}

/** Standard base64 (whitespace tolerated) to bytes; the size is bounded before decoding. */
export function decodeReceipt(value: unknown): Uint8Array {
	if (typeof value !== 'string' || value === '') throw error(400, 'receipt_base64 is required.');
	const clean = value.replace(/\s+/g, '');
	if (clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) throw error(400, 'receipt_base64 must be standard base64 without a data: prefix.');
	if (Math.floor((clean.length * 3) / 4) > CLAIM_RECEIPT_MAX_BYTES + 2) throw error(413, 'The file is larger than 5 MB.');
	const binary = atob(clean);
	const bytes = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
	return bytes;
}

/** Last four digits only: bank details never leave the server in full. */
function maskedPayout(payout: ClaimPayoutRecord | null) {
	if (!payout) return null;
	const digits = payout.accountNumber.replace(/\D/g, '');
	return { bankName: payout.bankName, accountHolder: payout.accountHolder, accountNumberMasked: digits.length >= 4 ? `•••• ${digits.slice(-4)}` : '••••' };
}

/** The claim fields every view shares; internal ids (claimant, organization, purpose) are added per view. */
const claimFields = (claim: ClaimRecord) => ({
	id: claim.id,
	status: claim.status,
	amountMinor: claim.amountMinor,
	purchaseDate: claim.purchaseDate,
	description: claim.description,
	eventNote: claim.eventNote,
	submittedAt: claim.submittedAt,
	resubmittedAt: claim.resubmittedAt,
	changesRequestedAt: claim.changesRequestedAt,
	decidedAt: claim.decidedAt,
	decisionNote: claim.decisionNote,
	paidAt: claim.paidAt,
	closedAt: claim.closedAt,
	expiresAt: claim.expiresAt
});
const messageView = (message: ClaimMessageRecord) => ({ id: message.id, authorName: message.authorName, authorRole: message.authorRole, bodyMd: message.bodyMd, actorType: message.actorType, createdAt: message.createdAt });

/** Fail closed: no claim data without durable machine attribution (one audit row per organization touched; NULL for own and pool claims). */
async function auditRead(env: ClaimsEnv, c: Credential, tool: string, orgIds: Array<number | null>) {
	for (const orgId of orgIds) {
		await exec(env.db, `INSERT INTO audit_events(actor_id,org_id,action,target,outcome,created_at,actor_type,delegated_user_id,client_id) VALUES(NULL,?1,'ai.mcp.read',?2,'committed',?3,'AI',?4,?5)`, [orgId, tool, nowMs(), c.userId!, c.clientId]);
	}
}

async function listClaims(env: ClaimsEnv, c: Credential, orgs: TxnCtx[], args: Record<string, unknown>) {
	only(args, ['status', 'limit']);
	const userId = c.userId!;
	const statuses: readonly ClaimStatus[] | undefined = args.status === undefined ? undefined : [args.status as ClaimStatus];
	if (args.status !== undefined && !['waiting', 'changes_requested', 'approved', 'paid', 'declined', 'expired', 'withdrawn'].includes(String(args.status))) throw error(400, 'Unknown claim status.');
	if (args.limit !== undefined && (!Number.isSafeInteger(args.limit) || Number(args.limit) < 1 || Number(args.limit) > 200)) throw error(400, 'limit must be an integer from 1 to 200.');
	const limit = Number(args.limit ?? DEFAULT_LIMIT);

	const mine = (await listOwnClaims(env.db, userId))
		.filter((own) => !statuses || statuses.includes(own.claim.status))
		.slice(0, limit)
		.map((own) => ({ ...claimFields(own.claim), orgName: own.orgName, receipt: own.receipt, possibleDuplicate: own.possibleDuplicate, duplicateReasons: own.duplicateReasons }));

	// The pool is only ever waiting claims, through the same redacting projection as the web pool page.
	const pool = (!statuses || statuses.includes('waiting')) && (await isPoolReviewer(env.db, userId)) ? await listPoolClaims(env.db, userId, { limit }) : [];

	const organizations = [];
	for (const ctx of orgs) {
		try {
			const claims = await listOrgClaims(env.db, userId, ctx.org.id, { ...(statuses ? { statuses } : {}), limit });
			organizations.push({
				org: orgRef(ctx),
				claims: claims.map((entry) => ({
					...claimFields(entry.claim),
					purposeId: entry.claim.purposeId,
					claimant: { name: entry.claimant.name, avatarUrl: entry.claimant.avatarUrl, emailDomain: entry.claimant.emailDomain, approvedClaimCount: entry.claimant.approvedClaimCount, email: entry.claimant.email },
					receipt: entry.receipt,
					possibleDuplicate: entry.possibleDuplicate,
					duplicateReasons: entry.duplicateReasons
				}))
			});
		} catch (cause) {
			if (!isClaimError(cause) || cause.code !== 'forbidden') throw cause;
		}
	}
	await auditRead(env, c, 'list_claims', [null, ...organizations.map((entry) => entry.org.id)]);
	return { actorType: 'AI', data: { mine, pool, organizations } };
}

async function claimDetails(env: ClaimsEnv, c: Credential, args: Record<string, unknown>) {
	only(args, ['id']);
	const userId = c.userId!;
	const detail = await claimDetail(env.db, userId, idArg(args));
	if (!detail) throw error(404, 'Claim not found.');
	const orgId = detail.claim?.orgId ?? null;
	// Bank details: the claimant's own, or the owning organization's approvers (never other members, never the pool).
	let payoutVisible = detail.role === 'claimant';
	if (detail.role === 'owner' && orgId !== null) payoutVisible = !!(await memberAccess(env.db, userId, orgId))?.permissions.has('ApproveTransactions');
	const claimant = detail.claimant
		? { name: detail.claimant.name, avatarUrl: detail.claimant.avatarUrl, emailDomain: detail.claimant.emailDomain, approvedClaimCount: detail.claimant.approvedClaimCount, email: detail.claimant.email }
		: null;
	await auditRead(env, c, 'claim_details', [detail.role === 'owner' ? orgId : null]);
	return {
		actorType: 'AI',
		data: {
			role: detail.role,
			claim: detail.claim ? claimFields(detail.claim) : null,
			pool: detail.pool,
			claimant,
			org: detail.org,
			files: detail.files.map((file) => ({ id: file.id, kind: file.kind, filename: file.filename, contentType: file.contentType, sizeBytes: file.sizeBytes, superseded: file.superseded, url: file.url, createdAt: file.createdAt })),
			messages: detail.messages.map(messageView),
			events: detail.events.map((event) => ({ id: event.id, action: event.action, previousStatus: event.previousStatus, newStatus: event.newStatus, actorName: event.actorName, actorType: event.actorType, createdAt: event.createdAt })),
			payout: payoutVisible ? maskedPayout(detail.payout) : null,
			changedPayout: payoutVisible ? maskedPayout(detail.changedPayout) : null,
			duplicates: detail.duplicates,
			purpose: detail.purpose,
			canComment: detail.capabilities.canPostMessage
		}
	};
}

async function userName(env: ClaimsEnv, userId: string): Promise<string> {
	return (await qOne<{ name: string }>(env.db, 'SELECT name FROM users WHERE id = ?1', [userId]))?.name ?? '';
}

async function submit(event: RequestEvent, env: ClaimsEnv, actor: ClaimActor, args: Record<string, unknown>) {
	only(args, ['amount_minor', 'purchase_date', 'description', 'event_note', 'receipt_filename', 'receipt_base64']);
	if (!Number.isSafeInteger(args.amount_minor)) throw error(400, 'amount_minor must be an integer in minor units (100 minor = Rp 1).');
	const fields = {
		amountMinor: Number(args.amount_minor),
		purchaseDate: text(args.purchase_date, 'purchase_date', 10),
		description: text(args.description, 'description', 2000),
		eventNote: args.event_note === undefined ? '' : text(args.event_note, 'event_note', 1000)
	};
	const filename = text(args.receipt_filename, 'receipt_filename', 200);
	const bytes = decodeReceipt(args.receipt_base64);
	try {
		const result = await submitClaim(env, actor, { ...fields, receipt: { bytes, filename } });
		await scheduleClaimDelivery(event, env.db);
		return { actorType: 'AI', onBehalfOf: await userName(env, actor.userId), claimId: result.claimId, status: 'waiting', duplicates: result.duplicates };
	} catch (cause) {
		return failure(cause);
	}
}

async function comment(event: RequestEvent, env: ClaimsEnv, actor: ClaimActor, args: Record<string, unknown>) {
	only(args, ['id', 'body']);
	const claimId = idArg(args);
	const body = text(args.body, 'body', 20000);
	try {
		await postClaimMessage(env, actor, { claimId, body });
		await scheduleClaimDelivery(event, env.db);
		const posted = (await listClaimMessages(env, actor.userId, claimId)).filter((message) => message.authorUserId === actor.userId).at(-1);
		if (!posted) throw error(409, 'The message was not recorded.');
		// Attribution beyond the message's own actor_type; the message is already durable, so a failure here is logged, not retried.
		await exec(env.db, `INSERT INTO audit_events(actor_id,org_id,action,target,outcome,created_at,actor_type,delegated_user_id,client_id) SELECT NULL,org_id,'ai.mcp.claim_comment','claim:'||id,'committed',?2,'AI',?3,?4 FROM claims WHERE id=?1`, [claimId, nowMs(), actor.userId, actor.clientId ?? null]).catch((cause) => console.warn('claim comment audit failed', cause instanceof Error ? cause.message : cause));
		return { actorType: 'AI', onBehalfOf: await userName(env, actor.userId), claimId, message: messageView(posted) };
	} catch (cause) {
		return failure(cause);
	}
}

/**
 * Runs one claims tool. Returns the payload exactly as the contract describes it (before `mcpOutput()`):
 * reads wrapped as `{ actorType: 'AI', data }`, writes as their own object.
 * `orgs` is the connection's live accessible organization set (used only to list owning-organization claims).
 */
export async function mcpClaims(event: RequestEvent, c: Credential, orgs: TxnCtx[], name: string, args: Record<string, unknown>): Promise<unknown> {
	const tool = toolByName(name);
	if (!tool?.scope?.startsWith('claims:') || !c.userId) throw error(404, 'Unknown tool.');
	if (!c.allOrgs) throw error(403, 'Claim tools need a user-wide connection; reconnect your AI client.');
	if (!c.scopes?.includes(tool.scope)) throw error(403, 'Delegated scope denied.');
	const platform = bindings(event.platform);
	const env: ClaimsEnv = { db: platform.DB, documents: platform.DOCUMENTS ?? null };
	const actor: ClaimActor = { userId: c.userId, actorType: 'AI', clientId: c.clientId };
	try {
		if (name === 'list_claims') return await listClaims(env, c, orgs, args);
		if (name === 'claim_details') return await claimDetails(env, c, args);
		if (name === 'submit_claim') return await submit(event, env, actor, args);
		if (name === 'comment_on_claim') return await comment(event, env, actor, args);
	} catch (cause) {
		return failure(cause);
	}
	throw error(404, 'Unknown tool.');
}
