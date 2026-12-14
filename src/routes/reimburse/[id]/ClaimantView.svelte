<script lang="ts">
	import { applyAction, enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { untrack } from 'svelte';
	import AccountShell from '#lib/components/AccountShell.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import MarkdownView from '#lib/components/MarkdownView.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import { Textarea } from '#lib/components/ui/textarea/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { confirmDialog } from '#lib/confirm.ts';
	import ClaimFields from '#lib/components/claims/ClaimFields.svelte';
	import ClaimStatusChip from '#lib/components/claims/ClaimStatusChip.svelte';
	import DuplicateNotice from '#lib/components/claims/DuplicateNotice.svelte';
	import ReceiptPicker from '#lib/components/claims/ReceiptPicker.svelte';
	import Turnstile from '#lib/components/claims/Turnstile.svelte';
	import { claimErrorText, type ClaimFormFailureData } from '#lib/components/claims/errors.ts';
	import { CLAIM_MESSAGE_MAX_LENGTH } from '#lib/claims.ts';
	import { fmtDate, fmtMoment, fmtMoney } from '#lib/fmt.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { ActionData, PageData } from './$types';

	// The claimant's view of /reimburse/[id] (package F), chosen by +page.svelte.
	let { data, form }: { data: Extract<PageData, { view: 'claimant' }>; form: ActionData } = $props();

	type Which = 'resubmit' | 'withdraw' | 'message';
	const initialForm = untrack(() => form as (ClaimFormFailureData & { resubmitted?: unknown; withdrawn?: unknown; messagePosted?: unknown }) | null);
	let failure = $state<{ which: Which; data: ClaimFormFailureData } | null>(null);
	let done = $state<Which | null>(initialForm?.resubmitted ? 'resubmit' : initialForm?.withdrawn ? 'withdraw' : null);
	let busy = $state<Which | null>(null);

	async function askWithdraw(event: MouseEvent) {
		event.preventDefault();
		const form = (event.currentTarget as HTMLButtonElement).form;
		const ok = await confirmDialog({ title: m.claim_withdraw_confirm(), confirmLabel: m.claim_withdraw_yes(), cancelLabel: m.claim_withdraw_keep(), tone: 'danger' });
		if (ok) form?.requestSubmit();
	}

	// Revise form state, prefilled from the claim (or what a no-JS round trip sent back).
	const sentBack = untrack(() => initialForm?.values);
	let amount = $state(sentBack?.amount ?? untrack(() => data.claim.amountInput));
	let purchaseDate = $state(sentBack?.purchaseDate ?? untrack(() => data.claim.purchaseDate));
	let description = $state(sentBack?.description ?? untrack(() => data.claim.description));
	let eventNote = $state(sentBack?.eventNote ?? untrack(() => data.claim.eventNote));
	let newReceipt = $state<File | null>(null);
	let token = $state('');
	let messageBody = $state('');
	let turnstile = $state<ReturnType<typeof Turnstile>>();

	const statusText = $derived.by(() => {
		const org = data.orgName ?? '';
		switch (data.claim.status) {
			case 'waiting':
				return org ? m.claim_detail_status_waiting_org({ org }) : m.claim_detail_status_waiting_pool();
			case 'changes_requested':
				return m.claim_detail_status_changes({ org });
			case 'approved':
				return m.claim_detail_status_approved({ org });
			case 'paid':
				return m.claim_detail_status_paid({ org });
			case 'declined':
				return m.claim_detail_status_declined();
			case 'expired':
				return m.claim_detail_status_expired();
			case 'withdrawn':
				return m.claim_detail_status_withdrawn();
		}
	});

	const eventText: Record<string, () => string> = {
		submitted: m.claim_event_submitted,
		taken: m.claim_event_taken,
		changes_requested: m.claim_event_changes_requested,
		resubmitted: m.claim_event_resubmitted,
		approved: m.claim_event_approved,
		paid: m.claim_event_paid,
		declined: m.claim_event_declined,
		rejected: m.claim_event_rejected,
		expired: m.claim_event_expired,
		withdrawn: m.claim_event_withdrawn,
		reminded: m.claim_event_reminded,
		payout_refreshed: m.claim_event_payout_refreshed
	};

	interface ActionOptions {
		which: Which;
		needsToken?: boolean;
		/** Returns a failure code to show inline (and stop the post), or null when the form may go. */
		check?: () => string | null;
		after?: () => void;
	}

	function claimAction(node: HTMLFormElement, options: ActionOptions) {
		const which = options.which;
		return enhance(node, ({ cancel }) => {
				if (busy) return cancel();
				const problem = options.check?.() ?? null;
				if (problem) {
					failure = { which, data: { code: problem } };
					return cancel();
				}
				if (options.needsToken && !token) {
					failure = { which, data: { code: 'turnstile_wait' } };
					return cancel();
				}
				failure = null;
				done = null;
				busy = which;
				return async ({ result }) => {
					busy = null;
					if (options.needsToken) turnstile?.reset();
					if (result.type === 'success') {
						done = which;
						options.after?.();
						await invalidateAll();
					} else if (result.type === 'failure') {
						failure = { which, data: (result.data ?? {}) as ClaimFormFailureData };
					} else {
						await applyAction(result);
					}
				};
			});
	}

	const errorText = (code: string | undefined) => (code === 'turnstile_wait' ? m.claim_turnstile_wait() : claimErrorText(code));
	const isImage = (contentType: string) => contentType.startsWith('image/');
</script>

<svelte:head><title>{m.claim_detail_tab_title()} · PocketTrail</title></svelte:head>

<AccountShell user={data.user} csrfToken={data.csrfToken}>
	<PageHead title={data.claim.description} back={{ href: '/reimburse', label: m.claim_list_heading() }}>
		{#snippet meta()}<ClaimStatusChip status={data.claim.status} /><span>{fmtMoney(data.claim.amountMinor)}</span>{#if data.orgName}<span>{data.orgName}</span>{/if}{/snippet}
	</PageHead>

	<div class="stack claim-detail">
		{#if done === 'resubmit'}<Notice tone="success">{m.claim_resubmitted_notice()}</Notice>{/if}
		{#if done === 'withdraw'}<Notice tone="success">{m.claim_withdrawn_notice()}</Notice>{/if}

		<section class="panel claim-status claim-status--{data.claim.status}">
			<div class="panel__body">
				<p class="claim-status__text">{statusText}</p>
				{#if data.claim.decisionNote && (data.claim.status === 'changes_requested' || data.claim.status === 'declined')}
					<blockquote class="claim-status__note"><span class="hint">{m.claim_detail_reviewer_note()}</span>{data.claim.decisionNote}</blockquote>
				{/if}
				{#if data.claim.expiresInDays !== null && data.claim.expiresInDays <= 30 && (data.claim.status === 'waiting' || data.claim.status === 'changes_requested')}
					<p class="hint">{m.claim_detail_days_left({ count: data.claim.expiresInDays })}</p>
				{/if}
			</div>
		</section>

		<DuplicateNotice sameReceipt={data.duplicates.sameReceipt} sameDetails={data.duplicates.sameDetails} />

		{#if data.can.resubmit}
			<section class="panel" aria-labelledby="revise-heading">
				<div class="panel__head"><Icon name="pencil" size={16} /><h2 id="revise-heading">{m.claim_revise_heading()}</h2></div>
				<div class="panel__body">
					<form method="POST" action="?/resubmit" enctype="multipart/form-data" class="form claim-revise" use:claimAction={{ which: 'resubmit', needsToken: true }} aria-busy={busy === 'resubmit'} novalidate>
						<input type="hidden" name="csrf_token" value={data.csrfToken} />
						<input type="hidden" name="revision" value={data.claim.revision} />
						<p class="hint">{m.claim_revise_hint()}</p>
						<ReceiptPicker id="revise-receipt" bind:file={newReceipt} replacing invalid={failure?.which === 'resubmit' && failure.data.field === 'receipt'} />
						<ClaimFields idPrefix="revise" bind:amount bind:purchaseDate bind:description bind:eventNote invalidField={failure?.which === 'resubmit' ? failure.data.field : undefined} />
						{#if failure?.which === 'resubmit'}<p class="form-error" role="alert">{errorText(failure.data.code)}</p>{/if}
						{#if data.turnstileSiteKey}
							<Turnstile bind:this={turnstile} siteKey={data.turnstileSiteKey} bind:token />
						{:else}
							<Notice tone="danger">{m.claim_error_turnstile_unavailable()}</Notice>
						{/if}
						<div class="form-actions">
							<Button type="submit" disabled={busy !== null || !data.turnstileSiteKey}><Icon name="next" size={16} />{busy === 'resubmit' ? m.claim_submit_busy() : m.claim_revise_submit()}</Button>
						</div>
					</form>
				</div>
			</section>
		{/if}

		<div class="claim-detail__grid">
			<section class="panel" aria-labelledby="receipt-heading">
				<div class="panel__head"><Icon name="receipt" size={16} /><h2 id="receipt-heading">{m.claim_detail_receipt_heading()}</h2></div>
				<div class="panel__body">
					{#if data.receipt}
						<a class="claim-receipt" href={data.receipt.url} target="_blank" rel="noopener">
							{#if isImage(data.receipt.contentType)}
								<img src={data.receipt.url} alt={m.claim_detail_receipt_alt()} onerror={(event) => ((event.currentTarget as HTMLImageElement).hidden = true)} />
							{/if}
							<span class="claim-receipt__file"><Icon name="file" size={16} />{data.receipt.filename}</span>
						</a>
					{:else}
						<p class="muted">{m.claim_detail_no_receipt()}</p>
					{/if}
					{#if data.oldReceipts.length}
						<details class="fold gap-top">
							<summary>{m.claim_detail_old_receipts({ count: data.oldReceipts.length })}</summary>
							<ul class="claim-files">
								{#each data.oldReceipts as file (file.id)}<li><a href={file.url} target="_blank" rel="noopener">{file.filename}</a> <span class="hint">{fmtMoment(file.createdAt)}</span></li>{/each}
							</ul>
						</details>
					{/if}
					{#if data.transferProofs.length}
						<h3 class="claim-detail__sub">{m.claim_detail_transfer_proof()}</h3>
						<ul class="claim-files">
							{#each data.transferProofs as file (file.id)}<li><a href={file.url} target="_blank" rel="noopener"><Icon name="file" size={16} />{file.filename}</a></li>{/each}
						</ul>
					{/if}
				</div>
			</section>

			<section class="panel" aria-labelledby="facts-heading">
				<div class="panel__head"><Icon name="info" size={16} /><h2 id="facts-heading">{m.claim_detail_facts_heading()}</h2></div>
				<div class="panel__body">
					<dl class="facts--rows">
						<dt>{m.claim_field_amount_label()}</dt><dd>{fmtMoney(data.claim.amountMinor)}</dd>
						<dt>{m.claim_field_date_label()}</dt><dd>{fmtDate(data.claim.purchaseDate)}</dd>
						<dt>{m.claim_field_note_label()}</dt><dd>{data.claim.eventNote || '—'}</dd>
						<dt>{m.claim_detail_submitted_at()}</dt><dd>{fmtMoment(data.claim.submittedAt)}</dd>
						<dt>{m.claim_detail_org()}</dt><dd>{data.orgName ?? m.claim_detail_org_pending()}</dd>
						{#if data.payout}
							<dt>{m.claim_payout_transfer_to()}</dt><dd>{data.payout.bankName} · <span class="mono">{data.payout.accountNumber}</span><br /><span class="hint">{m.claim_payout_holder_line({ name: data.payout.accountHolder })}</span></dd>
						{/if}
					</dl>
				</div>
			</section>
		</div>

		{#if data.can.readThread}
			<section class="panel" aria-labelledby="thread-heading">
				<div class="panel__head"><Icon name="comment" size={16} /><h2 id="thread-heading">{m.claim_thread_heading({ org: data.orgName ?? '' })}</h2></div>
				<div class="panel__body claim-thread">
					{#if data.messages.length}
						<ol class="chat">
							{#each data.messages as message (message.id)}
								<li class="chat__item" class:chat__item--mine={message.mine}>
									<div class="chat__body">
										<p class="chat__meta"><strong>{message.mine ? m.claim_thread_you() : message.authorName}</strong> · {fmtMoment(message.createdAt)}</p>
										<MarkdownView source={message.bodyMd} />
									</div>
								</li>
							{/each}
						</ol>
					{:else}
						<p class="muted">{m.claim_thread_empty()}</p>
					{/if}
					{#if data.can.postMessage}
						<form method="POST" action="?/message" class="form claim-thread__form" use:claimAction={{ which: 'message', check: () => (messageBody.trim() === '' ? 'invalid_message' : null), after: () => (messageBody = '') }} aria-busy={busy === 'message'}>
							<input type="hidden" name="csrf_token" value={data.csrfToken} />
							<label class="visually-hidden" for="claim-message">{m.claim_thread_label()}</label>
							<Textarea id="claim-message" name="body" bind:value={messageBody} rows={3} maxlength={CLAIM_MESSAGE_MAX_LENGTH} placeholder={m.claim_thread_placeholder()} aria-invalid={failure?.which === 'message' || undefined} oninput={() => { if (failure?.which === 'message') failure = null; }} />
							{#if failure?.which === 'message'}<p class="form-error" role="alert">{errorText(failure.data.code)}</p>{/if}
							<div class="form-actions"><Button type="submit" variant="outline" disabled={busy !== null}><Icon name="comment" size={16} />{m.claim_thread_send()}</Button></div>
						</form>
					{:else}
						<p class="hint">{m.claim_thread_closed()}</p>
					{/if}
				</div>
			</section>
		{/if}

		<section class="panel" aria-labelledby="history-heading">
			<div class="panel__head"><Icon name="history" size={16} /><h2 id="history-heading">{m.claim_detail_history_heading()}</h2></div>
			<div class="panel__body">
				<ol class="timeline">
					{#each data.events as item (item.id)}
						<li><p><strong>{(eventText[item.action] ?? m.claim_event_other)()}</strong></p><p class="hint">{fmtMoment(item.createdAt)}</p></li>
					{/each}
				</ol>
			</div>
		</section>

		{#if data.can.withdraw}
			<section class="panel claim-withdraw">
				<div class="panel__body">
					<form method="POST" action="?/withdraw" class="claim-withdraw__form" use:claimAction={{ which: 'withdraw' }}>
						<input type="hidden" name="csrf_token" value={data.csrfToken} />
						<input type="hidden" name="revision" value={data.claim.revision} />
						<div class="claim-withdraw__text">
							<strong>{m.claim_withdraw_heading()}</strong>
							<p class="hint">{m.claim_withdraw_hint()}</p>
						</div>
						<!-- Without JavaScript this button submits directly; with it, a dialog asks first. -->
						<Button type="submit" variant="destructive" disabled={busy !== null} onclick={askWithdraw}>{m.claim_withdraw_button()}</Button>
						{#if failure?.which === 'withdraw'}<p class="form-error" role="alert">{errorText(failure.data.code)}</p>{/if}
					</form>
				</div>
			</section>
		{/if}
	</div>
</AccountShell>

<style>
	.claim-detail {
		max-width: 880px;
	}
	.claim-detail :global(.facts--rows) {
		margin: 0;
	}
	.claim-detail :global(.facts--rows) > :global(:nth-last-child(-n + 2)) {
		border-bottom: 0;
	}
	.claim-status__text {
		margin: 0;
		font-size: 15px;
		font-weight: 500;
	}
	.claim-status--changes_requested {
		border-left: 3px solid var(--attention-text);
	}
	.claim-status__note {
		display: flex;
		flex-direction: column;
		gap: 4px;
		margin: 12px 0 0;
		padding: 8px 12px;
		border-left: 2px solid var(--border-strong);
		background: var(--surface-2);
		border-radius: 0 var(--radius-control) var(--radius-control) 0;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.claim-detail__grid {
		display: grid;
		gap: 16px;
	}
	@media (min-width: 900px) {
		.claim-detail__grid {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
			align-items: start;
		}
	}
	.claim-receipt {
		display: flex;
		flex-direction: column;
		gap: 8px;
		color: inherit;
		text-decoration: none;
	}
	.claim-receipt img {
		width: 100%;
		max-height: 420px;
		object-fit: contain;
		border: 1px solid var(--border);
		border-radius: var(--radius-control);
		background: var(--surface-2);
		transition: border-color 120ms var(--ease);
	}
	.claim-receipt:hover img {
		border-color: var(--border-strong);
	}
	.claim-receipt__file,
	.claim-files a {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		overflow-wrap: anywhere;
	}
	.claim-receipt__file {
		text-decoration: underline;
		text-decoration-color: var(--border-strong);
	}
	.claim-files {
		margin: 8px 0 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.claim-detail__sub {
		margin: 16px 0 0;
		font-size: 13px;
	}
	.claim-thread {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.claim-thread__form {
		max-width: none;
	}
	.claim-withdraw__form {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px 16px;
	}
	.claim-withdraw__text {
		flex: 1 1 240px;
	}
	.claim-withdraw__text p {
		margin: 4px 0 0;
	}
	.claim-withdraw__form .form-error {
		flex-basis: 100%;
	}
	.claim-revise {
		max-width: 560px;
	}
</style>
