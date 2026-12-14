<script lang="ts" module>
	/** What a reviewer can do to a claim from a form: Setujui · Minta revisi · Tolak, and the owning organization's follow-ups. */
	export type ClaimDecisionKind = 'approve' | 'changes' | 'decline' | 'reject' | 'pay';
</script>

<script lang="ts">
	// One decision on one claim, posted to /reimburse/[id]?/<kind> (the services re-check
	// everything). Used in the pool's dialog and inline on the claim page, so the same
	// fields, wording and errors appear wherever a reviewer decides.
	//
	// approve  pick the organization (only the reviewer's own approver orgs), optional note,
	//          optional "Sudah ditransfer" with the transfer proof in the same step;
	// changes  pick the organization, a message is required;
	// decline  a reason is required (in the pool it closes the claim for everyone);
	// reject   take back an approval while nothing is allocated, reason required;
	// pay      transfer proof makes it "Sudah dibayar".
	import { applyAction, enhance } from '$app/forms';
	import { CLAIM_DECISION_NOTE_MAX_LENGTH } from '#lib/claims.ts';
	import Icon from '#lib/components/Icon.svelte';
	import { Textarea } from '#lib/components/ui/textarea/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import FormRadioGroup from '#lib/components/ui/FormRadioGroup.svelte';
	import LabeledCheckbox from '#lib/components/ui/LabeledCheckbox.svelte';
	import * as m from '#lib/paraglide/messages.js';
	import { reviewErrorText } from './errors';

	interface Props {
		kind: ClaimDecisionKind;
		claimId: number;
		revision: number;
		csrfToken: string;
		claimantName: string;
		/** approve / changes: where the claim goes. One entry = fixed (a resubmitted claim, or a reviewer in one org). */
		orgs?: { id: number; name: string }[];
		/** decline of a claim an organization already owns. */
		ownerOrgId?: number | null;
		/** Called with the action's data after a successful post. */
		onDone?: (data: Record<string, unknown>) => void;
		/** Shows a "Batal" button. */
		onCancel?: () => void;
		/** Unique per page. */
		idPrefix?: string;
	}

	let { kind, claimId, revision, csrfToken, claimantName, orgs = [], ownerOrgId = null, onDone, onCancel, idPrefix = `claim-${kind}` }: Props = $props();

	let orgId = $state<string>('');
	let note = $state('');
	let paid = $state(false);
	let proofName = $state('');
	let busy = $state(false);
	let error = $state<{ code?: string; field?: string } | null>(null);

	const onlyOrg = $derived(orgs.length === 1 ? orgs[0] : undefined);
	$effect.pre(() => {
		if (onlyOrg) orgId = String(onlyOrg.id);
	});
	$effect(() => {
		if (orgId !== '' && error?.field === 'org_id') error = null;
	});

	const needsOrg = $derived(kind === 'approve' || kind === 'changes');
	const noteRequired = $derived(kind === 'changes' || kind === 'decline' || kind === 'reject');
	const needsProof = $derived(kind === 'pay' || (kind === 'approve' && paid));
	const orgName = $derived(orgs.find((org) => String(org.id) === orgId)?.name ?? '');

	const submitText = $derived.by(() => {
		switch (kind) {
			case 'approve':
				return paid ? m.claim_review_approve_paid_submit() : m.claim_review_approve_submit();
			case 'changes':
				return m.claim_review_changes_submit();
			case 'decline':
				return m.claim_review_decline_submit();
			case 'reject':
				return m.claim_review_reject_submit();
			case 'pay':
				return m.claim_review_pay_submit();
		}
	});

	const noteLabel = $derived.by(() => {
		switch (kind) {
			case 'approve':
				return m.claim_review_approve_note_label({ name: claimantName });
			case 'changes':
				return m.claim_review_changes_note_label();
			case 'decline':
				return m.claim_review_decline_note_label();
			default:
				return m.claim_review_reject_note_label();
		}
	});

	const notePlaceholder = $derived(
		kind === 'changes' ? m.claim_review_changes_note_placeholder() : kind === 'approve' ? m.claim_review_approve_note_placeholder() : m.claim_review_decline_note_placeholder()
	);

	function decision(node: HTMLFormElement) {
		return enhance(node, ({ cancel }) => {
			if (busy) return cancel();
			// The same checks the server makes, before a round trip.
			if (needsOrg && orgId === '') {
				error = { code: 'org_required', field: 'org_id' };
				return cancel();
			}
			if (noteRequired && note.trim() === '') {
				error = { code: 'note_required', field: 'note' };
				return cancel();
			}
			if (needsProof && proofName === '') {
				error = { code: 'proof_required', field: 'transfer_proof' };
				return cancel();
			}
			error = null;
			busy = true;
			return async ({ result }) => {
				busy = false;
				if (result.type === 'success') {
					onDone?.(result.data ?? {});
				} else if (result.type === 'failure') {
					error = (result.data ?? {}) as { code?: string; field?: string };
				} else {
					await applyAction(result);
				}
			};
		});
	}
</script>

<form
	method="POST"
	action="/reimburse/{claimId}?/{kind}"
	enctype={needsProof || kind === 'approve' ? 'multipart/form-data' : undefined}
	class="form decision decision--{kind}"
	use:decision
	aria-busy={busy}
	novalidate
>
	<input type="hidden" name="csrf_token" value={csrfToken} />
	<input type="hidden" name="revision" value={revision} />
	{#if kind === 'decline' && ownerOrgId !== null}<input type="hidden" name="org_id" value={ownerOrgId} />{/if}

	{#if needsOrg}
		{#if onlyOrg}
			<input type="hidden" name="org_id" value={onlyOrg.id} />
			<p class="decision__org"><Icon name="org" size={16} /><span>{kind === 'approve' ? m.claim_review_into_org({ org: onlyOrg.name }) : m.claim_review_changes_into_org({ org: onlyOrg.name })}</span></p>
		{:else}
			<fieldset class="decision__orgs" data-invalid={error?.field === 'org_id' || undefined}>
				<legend>{m.claim_review_org_legend()}</legend>
				<p class="hint">{m.claim_review_org_hint()}</p>
				<FormRadioGroup name="org_id" items={orgs.map((org) => ({ value: String(org.id), name: org.name }))} bind:value={orgId} itemClass="decision__choice">
					{#snippet row(org)}<Icon name="org" size={16} /><span>{org.name}</span>{/snippet}
				</FormRadioGroup>
			</fieldset>
		{/if}
	{/if}

	{#if kind !== 'pay'}
		<div class="field">
			<label for="{idPrefix}-note">{noteLabel}{' '}{#if !noteRequired}<span class="muted">{m.claim_field_optional()}</span>{:else}<span class="req" aria-hidden="true">*</span>{/if}</label>
			<Textarea
				id="{idPrefix}-note"
				name="note"
				rows={3}
				maxlength={CLAIM_DECISION_NOTE_MAX_LENGTH}
				placeholder={notePlaceholder}
				bind:value={note}
				aria-invalid={error?.field === 'note'}
				required={noteRequired}
				oninput={() => {
					if (error?.field === 'note') error = null;
				}}
			/>
			{#if kind === 'decline'}<p class="hint">{ownerOrgId === null ? m.claim_review_decline_hint_pool({ name: claimantName }) : m.claim_review_decline_hint_org({ name: claimantName })}</p>{/if}
			{#if kind === 'changes'}<p class="hint">{m.claim_review_changes_hint({ name: claimantName })}</p>{/if}
			{#if kind === 'reject'}<p class="hint">{m.claim_review_reject_hint()}</p>{/if}
		</div>
	{/if}

	{#if kind === 'approve'}
		<LabeledCheckbox name="paid" value="1" bind:checked={paid}>{m.claim_review_paid_toggle()}</LabeledCheckbox>
	{/if}

	{#if needsProof}
		<div class="field">
			<label for="{idPrefix}-proof">{m.claim_review_proof_label()} <span class="req" aria-hidden="true">*</span></label>
			<Input
				class="decision__file"
				id="{idPrefix}-proof"
				name="transfer_proof"
				type="file"
				accept="image/*,application/pdf"
				aria-invalid={error?.field === 'transfer_proof'}
				onchange={(event) => {
					proofName = (event.currentTarget as HTMLInputElement).files?.[0]?.name ?? '';
					if (proofName && error?.field === 'transfer_proof') error = null;
				}}
			/>
			<p class="hint">{m.claim_review_proof_hint()}</p>
		</div>
	{/if}

	{#if kind === 'approve'}
		<p class="hint decision__after">{orgName ? m.claim_review_approve_hint({ org: orgName }) : m.claim_review_approve_hint_any()}</p>
	{/if}

	{#if error}<p class="form-error" role="alert">{reviewErrorText(error.code)}</p>{/if}

	<div class="form-actions decision__actions">
		{#if onCancel}<Button variant="outline" type="button" onclick={onCancel}>{m.claim_review_cancel()}</Button>{/if}
		<Button variant={kind === 'decline' || kind === 'reject' ? 'destructive' : 'default'} type="submit" disabled={busy}>
			<Icon name={kind === 'approve' || kind === 'pay' ? 'check' : kind === 'changes' ? 'pencil' : 'close'} size={16} />{busy ? m.claim_review_busy() : submitText}
		</Button>
	</div>
</form>

<style>
	.decision {
		max-width: none;
	}
	.decision__orgs {
		display: flex;
		flex-direction: column;
		gap: 8px;
		margin: 0;
		padding: 0;
		border: 0;
		min-width: 0;
	}
	.decision__orgs legend {
		padding: 0;
		font-weight: 600;
	}
	.decision__orgs .hint {
		margin: 0 0 4px;
	}
	.decision__orgs :global(.decision__choice) {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 44px;
		padding: 8px 12px;
		border: 1px solid var(--border);
		border-radius: var(--radius-control);
		background: var(--surface);
		cursor: pointer;
		overflow-wrap: anywhere;
		transition: border-color 120ms var(--ease), background-color 120ms var(--ease);
	}
	.decision__orgs :global(.decision__choice:hover) {
		border-color: var(--border-strong);
	}
	.decision__orgs :global(.decision__choice[data-checked]) {
		border-color: var(--primary);
		box-shadow: inset 0 0 0 1px var(--primary);
		background: var(--surface-2);
	}
	.decision__orgs[data-invalid] :global(.decision__choice) {
		border-color: var(--danger);
	}
	.decision__org {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 0;
		padding: 8px 12px;
		border-radius: var(--radius-control);
		background: var(--surface-2);
		font-weight: 500;
		overflow-wrap: anywhere;
	}
	.decision__after {
		margin: 0;
	}
	.decision__actions {
		justify-content: flex-end;
		flex-wrap: wrap;
	}
	@media (max-width: 520px) {
		.decision__actions :global([data-slot='button']) {
			flex: 1 1 140px;
			justify-content: center;
		}
	}
</style>
