<script lang="ts">
	// The owning organization's view of /reimburse/[id] (ViewTransactions members): the
	// claimant's email, the payout snapshot ("rekening berubah" when their profile changed),
	// the purpose it became, the thread, and, by capability, decide a resubmitted claim,
	// mark it paid with transfer proof, or take back an approval while nothing is allocated.
	import { applyAction, enhance } from '$app/forms';
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import AccountShell from '#lib/components/AccountShell.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import MarkdownView from '#lib/components/MarkdownView.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import { Textarea } from '#lib/components/ui/textarea/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import ClaimDecisionForm, { type ClaimDecisionKind } from '#lib/components/claims/ClaimDecisionForm.svelte';
	import ClaimStatusChip from '#lib/components/claims/ClaimStatusChip.svelte';
	import DuplicateNotice from '#lib/components/claims/DuplicateNotice.svelte';
	import { reviewErrorText } from '#lib/components/claims/errors.ts';
	import { CLAIM_MESSAGE_MAX_LENGTH } from '#lib/claims.ts';
	import { fmtDate, fmtMoment, fmtMoney } from '#lib/fmt.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { PageData } from './$types';

	let { data }: { data: Extract<PageData, { view: 'owner' }> } = $props();

	const name = $derived(data.claimant?.name ?? '');
	const org = $derived(data.org.name);
	type Done = 'approve' | 'changes' | 'decline' | 'reject' | 'pay' | 'refresh' | 'message';
	const FROM_PARAM: Record<string, Done> = { setujui: 'approve', revisi: 'changes' };
	let done = $state<Done | null>(FROM_PARAM[page.url.searchParams.get('selesai') ?? ''] ?? null);
	let choice = $state<ClaimDecisionKind | null>(null);
	let failure = $state<{ which: 'refresh' | 'message'; text: string } | null>(null);
	let busy = $state<'refresh' | 'message' | null>(null);
	let messageBody = $state('');
	let avatarFailed = $state(false);

	const decisions = $derived(
		[
			data.can.approve ? { kind: 'approve' as const, label: m.claim_review_approve(), icon: 'check' as const } : null,
			data.can.requestChanges ? { kind: 'changes' as const, label: m.claim_review_changes(), icon: 'pencil' as const } : null,
			data.can.decline ? { kind: 'decline' as const, label: m.claim_review_decline(), icon: 'close' as const } : null
		].filter((item) => item !== null)
	);

	const statusText = $derived.by(() => {
		switch (data.claim.status) {
			case 'waiting':
				return m.claim_owner_status_waiting({ name });
			case 'changes_requested':
				return m.claim_owner_status_changes({ name });
			case 'approved':
				return m.claim_owner_status_approved();
			case 'paid':
				return m.claim_owner_status_paid({ when: data.claim.paidAt ? fmtMoment(data.claim.paidAt) : '' });
			case 'declined':
				return m.claim_owner_status_declined();
			case 'expired':
				return m.claim_owner_status_expired();
			case 'withdrawn':
				return m.claim_owner_status_withdrawn({ name });
		}
	});

	const doneText = $derived.by(() => {
		switch (done) {
			case 'approve':
				return m.claim_owner_done_approved({ org });
			case 'changes':
				return m.claim_owner_done_changes({ name });
			case 'decline':
				return m.claim_owner_done_declined({ name });
			case 'reject':
				return m.claim_owner_done_rejected({ name });
			case 'pay':
				return m.claim_owner_done_paid({ name });
			case 'refresh':
				return m.claim_owner_done_refreshed();
			default:
				return null;
		}
	});

	const eventText: Record<string, () => string> = {
		submitted: m.claim_owner_event_submitted,
		taken: m.claim_owner_event_taken,
		changes_requested: m.claim_event_changes_requested,
		resubmitted: m.claim_event_resubmitted,
		approved: m.claim_event_approved,
		paid: m.claim_event_paid,
		declined: m.claim_event_declined,
		rejected: m.claim_event_rejected,
		expired: m.claim_event_expired,
		withdrawn: m.claim_owner_event_withdrawn,
		reminded: m.claim_event_reminded,
		payout_refreshed: m.claim_event_payout_refreshed
	};

	async function decided(kind: ClaimDecisionKind) {
		choice = null;
		done = kind;
		// Drop a stale ?selesai / ?aksi so a reload does not repeat the notice.
		if (page.url.search) await goto(page.url.pathname, { replace: true, invalidateAll: true });
		else await invalidateAll();
	}

	function small(node: HTMLFormElement, which: 'refresh' | 'message') {
		return enhance(node, ({ cancel }) => {
			if (busy) return cancel();
			if (which === 'message' && messageBody.trim() === '') {
				failure = { which, text: reviewErrorText('invalid_message') };
				return cancel();
			}
			busy = which;
			failure = null;
			return async ({ result }) => {
				busy = null;
				if (result.type === 'success') {
					if (which === 'message') messageBody = '';
					else done = 'refresh';
					await invalidateAll();
				} else if (result.type === 'failure') {
					failure = { which, text: reviewErrorText((result.data as { code?: string } | undefined)?.code) };
				} else {
					await applyAction(result);
				}
			};
		});
	}

	const isImage = (contentType: string) => contentType.startsWith('image/');
	const initials = (text: string) =>
		text
			.replace(/\(.*?\)/g, '')
			.trim()
			.split(/\s+/)
			.slice(0, 2)
			.map((part) => part.charAt(0).toUpperCase())
			.join('') || '?';
</script>

<svelte:head><title>{m.claim_detail_tab_title()} · {org}</title></svelte:head>

<AccountShell user={data.user} csrfToken={data.csrfToken} wide>
	<PageHead title={data.claim.description} back={{ href: `/org/${data.org.slug}/reimburse`, label: m.claim_queue_back({ org }) }}>
		{#snippet meta()}<ClaimStatusChip status={data.claim.status} /><span class="owner-amount">{fmtMoney(data.claim.amountMinor)}</span><span>{m.claim_owner_from({ name })}</span><span>{org}</span>{/snippet}
	</PageHead>

	<div class="owner">
		<div class="owner__main stack">
			{#if doneText}<Notice tone="success">{doneText}{#if done === 'approve' && data.purpose}{' '}<a href={data.purpose.url}>{m.claim_owner_open_purpose()}</a>{/if}</Notice>{/if}

			<section class="panel owner-status owner-status--{data.claim.status}" aria-labelledby="status-heading">
				<div class="panel__head"><Icon name={data.claim.status === 'paid' ? 'check' : data.claim.status === 'approved' ? 'bank' : 'approve'} size={16} /><h2 id="status-heading">{m.claim_owner_next_heading()}</h2></div>
				<div class="panel__body stack">
					<p class="owner-status__text">{statusText}</p>
					{#if data.claim.decisionNote && data.claim.status !== 'paid'}
						<blockquote class="owner-status__note"><span class="hint">{data.claim.status === 'approved' ? m.claim_owner_note_approved() : m.claim_owner_note_label()}</span>{data.claim.decisionNote}</blockquote>
					{/if}
					{#if data.claim.status === 'approved' && data.payout}
						<p class="owner-status__payout"><Icon name="bank" size={16} /><span>{data.payout.bankName} · <span class="mono owner-status__number">{data.payout.accountNumber}</span> · {m.claim_payout_holder_line({ name: data.payout.accountHolder })}</span></p>
					{/if}
					{#if data.changedPayout}
						<p class="owner-status__changed"><Icon name="alert" size={16} /><a href="#payout-heading">{m.claim_owner_payout_changed_jump()}</a></p>
					{/if}
					{#if data.claim.expiresInDays !== null && data.claim.status === 'changes_requested'}
						<p class="hint">{m.claim_owner_changes_days_left({ count: data.claim.expiresInDays })}</p>
					{/if}

					{#if decisions.length}
						<div class="owner-choices" role="group" aria-label={m.claim_review_decide_heading()}>
							{#each decisions as item (item.kind)}
								<Button type="button" variant={choice === item.kind ? 'default' : 'outline'} aria-pressed={choice === item.kind} onclick={() => (choice = choice === item.kind ? null : item.kind)}><Icon name={item.icon} size={16} />{item.label}</Button>
							{/each}
						</div>
						{#if choice === 'approve' || choice === 'changes' || choice === 'decline'}
							{#key choice}
								<ClaimDecisionForm kind={choice} claimId={data.claim.id} revision={data.claim.revision} csrfToken={data.csrfToken} claimantName={name} orgs={[{ id: data.org.id, name: org }]} ownerOrgId={data.org.id} idPrefix="owner-{choice}" onDone={() => decided(choice!)} onCancel={() => (choice = null)} />
							{/key}
						{/if}
					{/if}

					{#if data.can.attachProof}
						<div class="owner-pay">
							<h3 class="owner__sub">{m.claim_owner_pay_heading()}</h3>
							<ClaimDecisionForm kind="pay" claimId={data.claim.id} revision={data.claim.revision} csrfToken={data.csrfToken} claimantName={name} idPrefix="owner-pay" onDone={() => decided('pay')} />
						</div>
					{/if}

					{#if data.can.reject}
						<details class="fold owner-reject" open={choice === 'reject'}>
							<summary>{m.claim_owner_reject_summary()}</summary>
							<ClaimDecisionForm kind="reject" claimId={data.claim.id} revision={data.claim.revision} csrfToken={data.csrfToken} claimantName={name} idPrefix="owner-reject" onDone={() => decided('reject')} />
						</details>
					{/if}
				</div>
			</section>

			<DuplicateNotice sameReceipt={data.duplicates.sameReceipt} sameDetails={data.duplicates.sameDetails} />
			{#if data.duplicates.relatedClaimIds.length}
				<p class="hint owner-related">{m.claim_review_related()} {#each data.duplicates.relatedClaimIds as id, index}{#if index > 0}, {/if}<a href="/reimburse/{id}">#{id}</a>{/each}</p>
			{/if}

			<section class="panel" aria-labelledby="receipt-heading">
				<div class="panel__head"><Icon name="receipt" size={16} /><h2 id="receipt-heading">{m.claim_detail_receipt_heading()}</h2></div>
				<div class="panel__body">
					{#if data.receipt}
						<a class="owner-receipt" href={data.receipt.url} target="_blank" rel="noopener">
							{#if isImage(data.receipt.contentType)}
								<img src={data.receipt.url} alt={m.claim_detail_receipt_alt()} onerror={(event) => ((event.currentTarget as HTMLImageElement).hidden = true)} />
							{/if}
							<span class="owner-file"><Icon name="file" size={16} />{data.receipt.filename}</span>
						</a>
					{:else}
						<p class="muted">{m.claim_detail_no_receipt()}</p>
					{/if}
					{#if data.oldReceipts.length}
						<details class="fold gap-top">
							<summary>{m.claim_detail_old_receipts({ count: data.oldReceipts.length })}</summary>
							<ul class="owner-files">
								{#each data.oldReceipts as file (file.id)}<li><a class="owner-file" href={file.url} target="_blank" rel="noopener">{file.filename}</a> <span class="hint">{fmtMoment(file.createdAt)}</span></li>{/each}
							</ul>
						</details>
					{/if}
					{#if data.transferProofs.length}
						<h3 class="owner__sub">{m.claim_detail_transfer_proof()}</h3>
						<ul class="owner-files">
							{#each data.transferProofs as file (file.id)}<li><a class="owner-file" href={file.url} target="_blank" rel="noopener"><Icon name="file" size={16} />{file.filename}</a> <span class="hint">{fmtMoment(file.createdAt)}</span></li>{/each}
						</ul>
					{/if}
				</div>
			</section>

			{#if data.can.readThread}
				<section class="panel" aria-labelledby="thread-heading">
					<div class="panel__head"><Icon name="comment" size={16} /><h2 id="thread-heading">{m.claim_owner_thread_heading({ name })}</h2></div>
					<div class="panel__body owner-thread">
						{#if data.messages.length}
							<ol class="chat">
								{#each data.messages as message (message.id)}
									<li class="chat__item" class:chat__item--mine={message.mine}>
										<div class="chat__body">
											<p class="chat__meta"><strong>{message.mine ? m.claim_thread_you() : message.authorName}</strong>{#if message.fromClaimant} <span class="badge badge--muted">{m.claim_owner_claimant_badge()}</span>{/if} · {fmtMoment(message.createdAt)}</p>
											<MarkdownView source={message.bodyMd} />
										</div>
									</li>
								{/each}
							</ol>
						{:else}
							<p class="muted">{m.claim_owner_thread_empty({ name })}</p>
						{/if}
						{#if data.can.postMessage}
							<form method="POST" action="?/message" class="form owner-thread__form" use:small={'message'} aria-busy={busy === 'message'}>
								<input type="hidden" name="csrf_token" value={data.csrfToken} />
								<label class="visually-hidden" for="owner-message">{m.claim_thread_label()}</label>
								<Textarea id="owner-message" name="body" bind:value={messageBody} rows={3} maxlength={CLAIM_MESSAGE_MAX_LENGTH} placeholder={m.claim_owner_thread_placeholder({ name })} aria-invalid={failure?.which === 'message' || undefined} oninput={() => { if (failure?.which === 'message') failure = null; }} />
								{#if failure?.which === 'message'}<p class="form-error" role="alert">{failure.text}</p>{/if}
								<div class="form-actions"><Button type="submit" variant="outline" disabled={busy !== null}><Icon name="comment" size={16} />{m.claim_thread_send()}</Button></div>
							</form>
						{:else}
							<p class="hint">{m.claim_thread_closed()}</p>
						{/if}
					</div>
				</section>
			{/if}
		</div>

		<aside class="owner__side stack">
			{#if data.claimant}
				<section class="panel" aria-labelledby="claimant-heading">
					<div class="panel__head"><Icon name="user" size={16} /><h2 id="claimant-heading">{m.claim_owner_claimant_heading()}</h2></div>
					<div class="panel__body owner-person">
						<span class="owner-person__avatar" aria-hidden="true">
							{#if data.claimant.avatarUrl && !avatarFailed}<img src={data.claimant.avatarUrl} alt="" referrerpolicy="no-referrer" onerror={() => (avatarFailed = true)} />{:else}{initials(name)}{/if}
						</span>
						<div class="owner-person__text">
							<strong>{name}</strong>
							<a class="owner-person__email" href="mailto:{data.claimant.email}">{data.claimant.email}</a>
							<span class="hint">{data.claimant.approvedClaimCount === 0 ? m.claim_pool_first_claim() : m.claim_pool_approved_count({ count: data.claimant.approvedClaimCount })}</span>
						</div>
					</div>
				</section>
			{/if}

			<section class="panel" aria-labelledby="payout-heading">
				<div class="panel__head"><Icon name="bank" size={16} /><h2 id="payout-heading">{m.claim_owner_payout_heading()}</h2></div>
				<div class="panel__body stack owner-payout">
					{#if data.payout}
						<dl class="facts--rows">
							<dt>{m.claim_payout_bank_label()}</dt><dd>{data.payout.bankName}</dd>
							<dt>{m.claim_payout_number_label()}</dt><dd class="mono owner-payout__number">{data.payout.accountNumber}</dd>
							<dt>{m.claim_payout_holder_label()}</dt><dd>{data.payout.accountHolder}</dd>
						</dl>
					{:else}
						<p class="muted">{m.claim_owner_payout_later()}</p>
					{/if}
					{#if data.changedPayout}
						<div class="owner-changed" role="status">
							<p class="owner-changed__title"><Icon name="alert" size={16} /><strong>{m.claim_owner_payout_changed_title()}</strong></p>
							<p>{m.claim_owner_payout_changed_body({ name })}</p>
							<p class="owner-changed__new">{data.changedPayout.bankName} · <span class="mono">{data.changedPayout.accountNumber}</span><br /><span class="hint">{m.claim_payout_holder_line({ name: data.changedPayout.accountHolder })}</span></p>
							{#if data.can.refreshPayout}
								<form method="POST" action="?/refreshPayout" use:small={'refresh'}>
									<input type="hidden" name="csrf_token" value={data.csrfToken} />
									<input type="hidden" name="revision" value={data.claim.revision} />
									<Button type="submit" variant="outline" disabled={busy !== null}><Icon name="refresh" size={16} />{m.claim_owner_payout_use_new()}</Button>
								</form>
								<p class="hint">{m.claim_owner_payout_keep_hint()}</p>
							{/if}
							{#if failure?.which === 'refresh'}<p class="form-error" role="alert">{failure.text}</p>{/if}
						</div>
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
						{#if data.claim.resubmittedAt}<dt>{m.claim_owner_resubmitted_at()}</dt><dd>{fmtMoment(data.claim.resubmittedAt)}</dd>{/if}
						{#if data.purpose}
							<dt>{m.claim_owner_purpose()}</dt><dd><a href={data.purpose.url}>{data.purpose.name}</a></dd>
						{/if}
					</dl>
				</div>
			</section>

			<section class="panel" aria-labelledby="history-heading">
				<div class="panel__head"><Icon name="history" size={16} /><h2 id="history-heading">{m.claim_detail_history_heading()}</h2></div>
				<div class="panel__body">
					<ol class="timeline">
						{#each data.events as item (item.id)}
							<li><p><strong>{(eventText[item.action] ?? m.claim_event_other)()}</strong>{#if item.actorName}<span class="muted">{' · '}{item.actorName}</span>{/if}</p><p class="hint">{fmtMoment(item.createdAt)}</p></li>
						{/each}
					</ol>
				</div>
			</section>
		</aside>
	</div>
</AccountShell>

<style>
	.owner {
		display: grid;
		gap: 16px;
	}
	@media (min-width: 980px) {
		.owner {
			grid-template-columns: minmax(0, 1fr) minmax(300px, 380px);
			align-items: start;
		}
	}
	.owner :global(.facts--rows) {
		margin: 0;
	}
	.owner :global(.facts--rows) > :global(:nth-last-child(-n + 2)) {
		border-bottom: 0;
	}
	.owner-amount {
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}
	.owner__sub {
		margin: 0 0 8px;
		font-size: 14px;
	}
	.owner-status__text {
		margin: 0;
		font-size: 15px;
		font-weight: 500;
	}
	.owner-status--waiting {
		border-left: 3px solid var(--attention-text);
	}
	.owner-status__note {
		display: flex;
		flex-direction: column;
		gap: 4px;
		margin: 0;
		padding: 8px 12px;
		border-left: 2px solid var(--border-strong);
		background: var(--surface-2);
		border-radius: 0 var(--radius-control) var(--radius-control) 0;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.owner-status__payout {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		margin: 0;
		padding: 8px 12px;
		border-radius: var(--radius-control);
		background: var(--info-bg);
		color: var(--info-text);
		overflow-wrap: anywhere;
	}
	.owner-status__payout :global(.icon) {
		flex: none;
		margin-top: 3px;
	}
	.owner-status__changed {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 0;
		color: var(--warning-text);
		font-weight: 600;
	}
	.owner-choices {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.owner-pay {
		padding-top: 12px;
		border-top: 1px solid var(--border);
	}
	.owner-reject {
		padding-top: 12px;
		border-top: 1px solid var(--border);
	}
	.owner-reject summary {
		color: var(--danger);
		font-weight: 600;
		cursor: pointer;
	}
	.owner-reject :global(form) {
		margin-top: 12px;
	}
	.owner-related {
		margin: 0;
	}
	.owner-receipt {
		display: flex;
		flex-direction: column;
		gap: 8px;
		color: inherit;
		text-decoration: none;
	}
	.owner-receipt img {
		width: 100%;
		max-height: 460px;
		object-fit: contain;
		border: 1px solid var(--border);
		border-radius: var(--radius-control);
		background: var(--surface-2);
		transition: border-color 120ms var(--ease);
	}
	.owner-receipt:hover img {
		border-color: var(--border-strong);
	}
	.owner-file {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		overflow-wrap: anywhere;
	}
	.owner-files {
		display: flex;
		flex-direction: column;
		gap: 8px;
		margin: 8px 0 0;
		padding: 0;
		list-style: none;
	}
	.owner-thread {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.owner-thread__form {
		max-width: none;
	}
	.owner-person {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.owner-person__avatar {
		display: grid;
		flex: none;
		place-items: center;
		width: 44px;
		height: 44px;
		overflow: hidden;
		border-radius: 50%;
		background: var(--neutral-bg);
		color: var(--text-secondary);
		font-weight: 600;
	}
	.owner-person__avatar img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.owner-person__text {
		display: flex;
		flex-direction: column;
		min-width: 0;
		line-height: 1.4;
	}
	.owner-person__email {
		overflow-wrap: anywhere;
	}
	.owner-payout__number {
		user-select: all;
		font-size: 15px;
		letter-spacing: 0.02em;
	}
	.owner-changed {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 12px;
		border: 1px solid color-mix(in srgb, var(--warning-text) 28%, transparent);
		border-left: 3px solid var(--warning-text);
		border-radius: var(--radius-control);
		background: var(--warning-bg);
		color: var(--text);
	}
	.owner-changed p {
		margin: 0;
	}
	.owner-changed__title {
		display: flex;
		align-items: center;
		gap: 8px;
		color: var(--warning-text);
	}
	.owner-changed__new {
		padding: 8px 12px;
		border-radius: var(--radius-control);
		background: var(--surface);
	}
</style>
