<script lang="ts">
	import { Label } from '#lib/components/ui/label/index.ts';
	import * as Alert from '#lib/components/ui/alert/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import DatePicker from '#lib/components/ui/DatePicker.svelte';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import SettingsHeader from '#lib/components/settings/SettingsHeader.svelte';
	import SettingsIcon from '#lib/components/settings/SettingsIcon.svelte';
	import { initials } from '#lib/components/list/helpers.ts';
	import { enhanced } from '#lib/controls.svelte.ts';
	import { fmtDate, validDate } from '#lib/fmt.ts';
	import { guard, submit } from '#lib/forms.ts';
	import { confirmDialog } from '#lib/confirm.ts';
	import * as m from '#lib/paraglide/messages.js';
	import { stack } from '#lib/table.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const s = $derived(data.settings);
	const slug = $derived(data.shell.org.slug);
	const preview = $derived(s.notificationPreview);

	let cutoffDraft = $derived(s.notificationPreviewCutoff);

	const hasValidDraft = $derived(validDate(cutoffDraft));
	const previewMatchesDraft = $derived(
		hasValidDraft &&
			cutoffDraft === s.notificationPreviewCutoff &&
			s.previewToken !== '' &&
			preview !== null
	);
	const cutoffChangedFromSaved = $derived(cutoffDraft !== (s.notifications.cutoffDate ?? ''));

	const totalAssignments = $derived(
		preview ? preview.recipients.reduce((sum, recipient) => sum + recipient.pending, 0) : 0
	);

	const ds = $derived(data.digestStatus);
	const runPill = { ok: 'approved', skipped: 'review', error: 'danger' } as const;
	const runLabel = { ok: () => m.notif_run_ok(), skipped: () => m.notif_run_skipped(), error: () => m.notif_run_error() } as const;
	const kindLabel = (kind: string) => {
		const labels: Record<string, () => string> = {
			assignment: () => m.notif_kind_assignment(),
			mention: () => m.notif_kind_mention(),
			digest: () => m.notif_kind_digest(),
			purpose: () => m.notif_kind_purpose()
		};
		return labels[kind]?.() ?? kind;
	};
	const queuedLabel = m.notif_delivery_queued();

	let notifForm = $state<HTMLFormElement | null>(null);
	// Turning off cancels queued notices, so it asks first; without JavaScript the button posts directly.
	async function confirmTurnOff(event: MouseEvent) {
		event.preventDefault();
		const ok = await confirmDialog({
			title: m.notif_turn_off_confirm_title(),
			description: m.notif_turn_off_confirm_body(),
			confirmLabel: m.notif_turn_off_confirm_label(),
			tone: 'danger'
		});
		if (ok) notifForm?.requestSubmit();
	}

	const memberEmailByName = $derived(new Map(s.members.map((member) => [member.name, member.email])));
</script>

<svelte:head>
	<title>{m.settings_nav_notifications()} · {data.shell.org.name}</title>
</svelte:head>

<OrgShell {...data.shell} active="settings">
	<SettingsHeader
		title={m.settings_nav_notifications()}
		icon="bell"
		subtitle={m.notif_subtitle()}
		current="notifications"
		can={s.can}
		slug={slug}
	>
		{#snippet actions()}
			{#if s.can.emailHistory}
				<Button variant="outline" href="/org/{slug}/settings/email-history">
					<Icon name="mail" size={16} />{m.settings_nav_email_history()}<Icon name="chevron" size={14} />
				</Button>
			{/if}
		{/snippet}
	</SettingsHeader>

	{#if s.msg}<Notice tone="success">{s.msg}</Notice>{/if}

	{#if !s.can.notifications}
		<Notice tone="warning">{m.notif_need_permission()}</Notice>
	{:else}
		<div class="stack notify-root">
			{#if !data.emailDeliveryEnabled}
				<Alert.Root class="delivery-alert" data-testid="delivery-disabled">
					<Icon name="alert" size={16} />
					<Alert.Title>{m.notif_delivery_off_title()}</Alert.Title>
					<Alert.Description>{m.notif_delivery_off_body()}</Alert.Description>
				</Alert.Root>
			{/if}

			<!-- Action-needed email reminders: 3-step activation flow -->
			<section class="panel" aria-labelledby="reminders-heading">
				<div class="card-head">
					<div class="card-head__text">
						<h2 id="reminders-heading">{m.notif_reminders_heading()}</h2>
						<p class="card-head__sub">
							{m.notif_reminders_sub()}
						</p>
					</div>
					<span class="status-pill status-pill--{s.notifications.enabled ? 'approved' : 'muted'}">
						{s.notifications.enabled ? m.notif_on() : m.notif_off()}
					</span>
				</div>

				{#if data.emailDeliveryEnabled}
					<div class="delivery-banner">
						<Icon name="mail" size={15} />
						<span>{m.notif_delivery_on()}</span>
					</div>
				{/if}

				<form bind:this={notifForm} method="POST" action="?/saveNotifications" class="steps-form" use:submit>
					<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
					<input type="hidden" name="preview_token" value={s.previewToken} />

					<!-- Step 1: Choose a cutoff -->
					<div class="step-block">
						<div class="step-head">
							<span class="step-num step-num--done" aria-hidden="true">1</span>
							<h3>{m.notif_step1_title()}</h3>
							{#if hasValidDraft}
								<span class="status-pill status-pill--approved">{m.notif_step1_set({ date: fmtDate(cutoffDraft) })}</span>
							{/if}
						</div>
						<div class="step-body step-cutoff">
							<div class="step-cutoff__picker">
								<Label class="visually-hidden" for="cutoff">{m.notif_cutoff_label()}</Label>
								<DatePicker id="cutoff" name="cutoff_date" bind:value={cutoffDraft} clearable />
							</div>
							<p class="step-hint">
								{m.notif_cutoff_hint()}
							</p>
						</div>
					</div>

					<!-- Step 2: Preview recipients -->
					<div class="step-block">
						<div class="step-head step-head--split">
							<div class="step-head__left">
								<span
									class="step-num"
									class:step-num--done={previewMatchesDraft}
									aria-hidden="true"
								>2</span>
								<h3>{m.notif_preview_recipients()}</h3>
							</div>
							<Button
								type="submit"
								formaction="?/preview"
								variant={previewMatchesDraft ? 'outline' : 'default'}
								size="sm"
							>
								<SettingsIcon name="refresh" size={14} />
								{previewMatchesDraft ? m.notif_preview_refresh() : m.notif_preview_recipients()}
							</Button>
						</div>

						<div class="step-body">
							{#if previewMatchesDraft && preview}
								<div class="preview-card" role="status" aria-live="polite">
									<div class="preview-card__bar">
										<span class="preview-card__summary">
											<Icon name="people" size={15} />
											<strong>
												{preview.totalItems === 1 ? m.notif_preview_items_one({ count: preview.totalItems }) : m.notif_preview_items_other({ count: preview.totalItems })}
												· {totalAssignments === 1 ? m.notif_preview_assignments_one({ count: totalAssignments }) : m.notif_preview_assignments_other({ count: totalAssignments })}
											</strong>
										</span>
										<span class="preview-card__cutoff">
											{m.notif_preview_cutoff({ date: fmtDate(s.notificationPreviewCutoff) })}
										</span>
									</div>

									{#if preview.recipients.length > 0}
										<ul class="preview-list">
											{#each preview.recipients as recipient (recipient.name)}
												{@const email = memberEmailByName.get(recipient.name)}
												<li class="preview-row">
													<span class="preview-row__avatar" aria-hidden="true">
														{initials(recipient.name)}
													</span>
													<div class="preview-row__who">
														<strong>{recipient.name}</strong>
														{#if email}<span class="preview-row__email">{email}</span>{/if}
													</div>
													<span class="status-pill status-pill--review">
														{recipient.pending === 1 ? m.notif_recipient_items_one({ count: recipient.pending }) : m.notif_recipient_items_other({ count: recipient.pending })}
													</span>
												</li>
											{/each}
										</ul>
									{:else}
										<p class="preview-empty">
											{m.notif_preview_none({ date: fmtDate(s.notificationPreviewCutoff) })}
										</p>
									{/if}

									{#if preview.limited}
										<p class="preview-note">{m.notif_preview_limited()}</p>
									{/if}
								</div>
							{:else}
								<div class="preview-stale" role="status" aria-live="polite">
									<Icon name="info" size={15} />
									<span>
										{#if hasValidDraft}
											{m.notif_preview_stale_date({ date: fmtDate(cutoffDraft) })}
										{:else}
											{m.notif_preview_stale_choose()}
										{/if}
									</span>
								</div>
							{/if}
						</div>
					</div>

					<!-- Step 3: Enable notifications -->
					<div class="step-block">
						<div class="step-head">
							<span
								class="step-num"
								class:step-num--done={s.notifications.enabled}
								aria-hidden="true"
							>3</span>
							<h3>{m.notif_enable()}</h3>
							<span class="status-pill status-pill--{s.notifications.enabled ? 'approved' : 'muted'}">
								{s.notifications.enabled ? m.notif_currently_on() : m.notif_currently_off()}
							</span>
						</div>

						<div class="step-body step-enable">
							{#if !s.notifications.enabled}
								<Button
									type="submit"
									name="enabled"
									value="on"
									variant="default"
									disabled={enhanced.on && !previewMatchesDraft}
									aria-describedby="enable-hint"
								>
									<Icon name="bell" size={16} />{m.notif_enable()}
								</Button>
								<p class="step-hint" id="enable-hint">
									{#if !previewMatchesDraft}
										{#if hasValidDraft}
											{m.notif_enable_hint_preview_date({ date: fmtDate(cutoffDraft) })}
										{:else}
											{m.notif_enable_hint_choose()}
										{/if}
									{:else}
										{m.notif_enable_hint_ready({ date: fmtDate(cutoffDraft) })}
									{/if}
								</p>
							{:else}
								<div class="step-enable__buttons">
									{#if cutoffChangedFromSaved}
										<Button
											type="submit"
											name="enabled"
											value="on"
											variant="default"
											disabled={enhanced.on && !previewMatchesDraft}
										>
											<Icon name="check" size={16} />{m.notif_update_cutoff()}
										</Button>
									{/if}
									<Button
										type="submit"
										variant="outline"
										onclick={confirmTurnOff}
									>
										{m.notif_turn_off()}
									</Button>
								</div>
								<p class="step-hint">
									{#if cutoffChangedFromSaved && !previewMatchesDraft}
										{m.notif_update_hint_preview({ date: fmtDate(cutoffDraft) })}
									{:else}
										{m.notif_turn_off_hint()}
									{/if}
								</p>
							{/if}
						</div>
					</div>
				</form>
			</section>

			<!-- Weekly digests: separate section -->
			<section class="panel" aria-labelledby="digests-heading">
				<div class="card-head">
					<div class="card-head__text">
						<h2 id="digests-heading">{m.notif_digests_heading()}</h2>
						<p class="card-head__sub">
							{m.notif_digests_sub()}
						</p>
					</div>
				</div>

				<div class="digest-body">
					<form method="POST" action="/org/{slug}/notifications/digest" class="digest-form" use:guard>
						<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
						<Button
							type="submit"
							disabled={!s.notifications.enabled}
							aria-describedby="digest-why"
							variant="outline"
						>
							<Icon name="mail" size={16} />{m.notif_digest_send()}
						</Button>
						{#if !s.notifications.enabled}
							<span class="hint" id="digest-why">{m.notif_digest_need_on()}</span>
						{:else}
							<span class="hint" id="digest-why">{m.notif_digest_hint()}</span>
						{/if}
					</form>
				</div>

				{#if s.can.emailHistory}
					<div class="digest-footer">
						<span class="digest-footer__note">{m.notif_history_prompt()}</span>
						<Button variant="link" size="sm" href="/org/{slug}/settings/email-history">
							{m.notif_history_link()}<Icon name="chevron" size={14} />
						</Button>
					</div>
				{/if}
			</section>

			<!-- Scheduled digest: did the daily cron actually run? -->
			{#if ds}
				<section class="panel" aria-labelledby="schedule-heading" data-testid="scheduled-digest">
					<div class="card-head">
						<div class="card-head__text">
							<h2 id="schedule-heading">{m.notif_sched_heading()}</h2>
							<p class="card-head__sub">
								{m.notif_sched_sub()}
							</p>
						</div>
						{#if ds.lastRun}
							<span class="status-pill status-pill--{runPill[ds.lastRun.status]}">
								{runLabel[ds.lastRun.status]()}
							</span>
						{:else}
							<span class="status-pill status-pill--muted">{m.notif_run_none()}</span>
						{/if}
					</div>

					{#if ds.configSummary}
						<div class="schedule-alert" role="alert">
							<Icon name="alert" size={15} />
							<span>{m.notif_sched_config_fix({ problem: ds.configSummary })}</span>
						</div>
					{/if}
					{#if ds.overdue}
						<div class="schedule-alert" role="alert">
							<Icon name="alert" size={15} />
							<span>{m.notif_sched_overdue()}</span>
						</div>
					{/if}

					<dl class="schedule-facts">
						<div>
							<dt>{m.notif_fact_last_run()}</dt>
							<dd>{ds.lastRun ? m.notif_at_wib({ at: ds.lastRun.startedLabel }) : m.notif_fact_nothing()}</dd>
						</div>
						<div>
							<dt>{m.notif_fact_next_run()}</dt>
							<dd>{ds.nextRunLabel ? m.notif_at_wib({ at: ds.nextRunLabel }) : '—'}</dd>
						</div>
						{#if ds.lastRun}
							<div>
								<dt>{m.notif_fact_last_result()}</dt>
								<dd>
									{#if ds.lastRun.orgs === 1}
										{m.notif_result_one({ orgs: ds.lastRun.orgs, queued: ds.lastRun.queued, sent: ds.lastRun.sent, failed: ds.lastRun.failed })}
									{:else}
										{m.notif_result_other({ orgs: ds.lastRun.orgs, queued: ds.lastRun.queued, sent: ds.lastRun.sent, failed: ds.lastRun.failed })}
									{/if}
								</dd>
							</div>
						{/if}
						{#if ds.claimsRun}
							<div>
								<dt>{m.notif_fact_claims()}</dt>
								<dd>
									{m.notif_claims_summary({ status: runLabel[ds.claimsRun.status](), at: ds.claimsRun.startedLabel, queued: ds.claimsRun.queued, sent: ds.claimsRun.sent, failed: ds.claimsRun.failed })}
								</dd>
							</div>
						{/if}
					</dl>
					{#if ds.lastRun?.reason}
						<p class="schedule-reason">
							{ds.lastRun.status === 'skipped' ? m.notif_reason_skipped({ reason: ds.lastRun.reason }) : m.notif_reason_details({ reason: ds.lastRun.reason })}
						</p>
					{/if}
				</section>
			{/if}

			<!-- Outbox -->
			<section class="panel" aria-labelledby="outbox-heading">
				<div class="panel__head outbox-head">
					<Icon name="inbox" size={16} />
					<h2 id="outbox-heading">{m.notif_outbox_heading()}</h2>
					<span class="count">{s.outbox.length}</span>
					{#if s.can.emailHistory}
						<Button class="ml-auto" variant="link" size="sm" href="/org/{slug}/settings/email-history">
							{m.settings_nav_email_history()}<Icon name="chevron" size={14} />
						</Button>
					{/if}
				</div>
				{#if !s.notifications.enabled}
					<Empty icon="bell" title={m.notif_outbox_off()} inline />
				{:else if s.outbox.length === 0}
					<Empty icon="inbox" title={m.notif_outbox_empty()} inline />
				{:else}
					<div class="table-scroll outbox-scroll">
						<table class="ledger stack" use:stack>
							<caption class="visually-hidden">{m.notif_outbox_caption()}</caption>
							<thead>
								<tr>
									<th scope="col">{m.notif_col_kind()}</th>
									<th scope="col">{m.notif_col_to()}</th>
									<th scope="col">{m.notif_col_subject()}</th>
									<th scope="col">{m.notif_col_queued()}</th>
									<th scope="col">{m.notif_col_email()}</th>
								</tr>
							</thead>
							<tbody>
								{#each s.outbox as row, index (index)}
									<tr>
										<td data-label={m.notif_col_kind()}>{kindLabel(row.kind)}</td>
										<td data-label={m.notif_col_to()}>{row.toName}</td>
										<td data-label={m.notif_col_subject()}>{row.subject}</td>
										<td class="cell--nowrap" data-label={m.notif_col_queued()}>{row.createdAtLabel}</td>
										<td data-label={m.notif_col_email()}>
											{data.emailDeliveryEnabled || row.deliveryLabel !== queuedLabel
												? row.deliveryLabel
												: m.notif_not_sent()}
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{/if}
			</section>
		</div>
	{/if}
</OrgShell>

<style>
	.notify-root {
		max-width: 100%;
	}

	.card-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
		padding: 16px;
		border-bottom: 1px solid var(--border);
	}

	.card-head__text {
		min-width: 0;
	}

	.card-head h2 {
		margin: 0;
		font-size: 16px;
		font-weight: 650;
		letter-spacing: -0.015em;
	}

	.card-head__sub {
		margin: 3px 0 0;
		color: var(--text-secondary);
		font-size: 13px;
	}

	.delivery-banner {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 10px 16px;
		border-bottom: 1px solid var(--border);
		background: var(--info-bg);
		color: var(--info-text);
		font-size: 13px;
	}

	:global(.delivery-alert) {
		border-color: var(--warning-text);
		background: var(--warning-bg);
		color: var(--warning-text);
	}

	:global(.delivery-alert [data-slot='alert-description']) {
		color: inherit;
	}

	.steps-form {
		display: flex;
		flex-direction: column;
	}

	.step-block {
		padding: 18px 16px;
		border-top: 1px solid var(--border);
	}

	.step-block:first-of-type {
		border-top: 0;
	}

	.step-head {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 10px;
	}

	.step-head--split {
		justify-content: space-between;
	}

	.step-head__left {
		display: inline-flex;
		align-items: center;
		gap: 10px;
	}

	.step-head h3 {
		margin: 0;
		font-size: 14px;
		font-weight: 650;
		color: var(--text);
	}

	.step-num {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		border-radius: 999px;
		background: var(--neutral-bg);
		color: var(--text-secondary);
		font-size: 12px;
		font-weight: 700;
		flex: none;
	}

	.step-num--done {
		background: var(--primary);
		color: var(--primary-foreground);
	}

	.step-body {
		margin-top: 12px;
		padding-left: 34px;
	}

	.step-cutoff {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px 14px;
	}

	.step-cutoff__picker {
		position: relative;
		width: 210px;
		max-width: 100%;
	}

	.step-cutoff__picker :global(button),
	.step-cutoff__picker :global(input:not(.visually-hidden)) {
		border-color: var(--control-edge);
		background: var(--surface);
	}

	.step-hint {
		margin: 0;
		color: var(--text-secondary);
		font-size: 13px;
		line-height: 1.45;
	}

	.preview-card {
		border: 1px solid var(--border);
		border-radius: 10px;
		overflow: hidden;
		background: var(--surface);
	}

	.preview-card__bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 6px 12px;
		padding: 10px 14px;
		background: var(--info-bg);
		color: var(--info-text);
		font-size: 13px;
		border-bottom: 1px solid var(--border);
	}

	.preview-card__summary {
		display: inline-flex;
		align-items: center;
		gap: 8px;
	}

	.preview-card__cutoff {
		font-size: 12px;
		font-weight: 550;
		opacity: 0.9;
	}

	.preview-list {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.preview-row {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 10px 14px;
		border-top: 1px solid var(--border);
	}

	.preview-row:first-child {
		border-top: 0;
	}

	.preview-row__avatar {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		border-radius: 999px;
		background: var(--neutral-bg);
		color: var(--text);
		font-size: 11px;
		font-weight: 650;
		flex: none;
	}

	.preview-row__who {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 2px 10px;
		flex: 1;
		min-width: 0;
	}

	.preview-row__who strong {
		font-size: 14px;
		font-weight: 600;
		color: var(--text);
	}

	.preview-row__email {
		color: var(--text-secondary);
		font-size: 13px;
		overflow-wrap: anywhere;
	}

	.preview-empty,
	.preview-note {
		margin: 0;
		padding: 12px 14px;
		color: var(--text-secondary);
		font-size: 13px;
	}

	.preview-note {
		border-top: 1px solid var(--border);
		background: var(--surface-2);
		font-size: 12px;
	}

	.preview-stale {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 12px 14px;
		border: 1px dashed var(--border-strong);
		border-radius: 8px;
		background: var(--surface-2);
		color: var(--text-secondary);
		font-size: 13px;
	}

	.step-enable {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px 14px;
	}

	.step-enable__buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.status-pill {
		display: inline-flex;
		align-items: center;
		padding: 2px 10px;
		border-radius: 999px;
		font-size: 12px;
		font-weight: 600;
		white-space: nowrap;
	}

	.status-pill--approved {
		background: var(--success-bg);
		color: var(--success);
	}

	.status-pill--muted {
		background: var(--neutral-bg);
		color: var(--text-secondary);
	}

	.status-pill--danger {
		background: var(--danger-bg);
		color: var(--danger);
	}

	.status-pill--review {
		background: var(--warning-bg);
		color: var(--warning-text);
	}

	/* Weekly digests section */
	.digest-body {
		padding: 16px;
	}

	.digest-form {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 6px;
	}

	.digest-footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 8px 16px;
		padding: 12px 16px;
		border-top: 1px solid var(--border);
		background: var(--surface-2);
		border-radius: 0 0 var(--radius-panel) var(--radius-panel);
		font-size: 13px;
	}

	.digest-footer__note {
		color: var(--text-secondary);
	}

	/* Scheduled digest status */
	.schedule-alert {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		padding: 10px 16px;
		border-bottom: 1px solid var(--border);
		background: var(--danger-bg);
		color: var(--danger);
		font-size: 13px;
	}

	.schedule-facts {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
		gap: 12px 16px;
		margin: 0;
		padding: 16px;
	}

	.schedule-facts dt {
		color: var(--text-secondary);
		font-size: 12px;
		font-weight: 600;
	}

	.schedule-facts dd {
		margin: 2px 0 0;
		font-size: 14px;
		color: var(--text);
	}

	.schedule-reason {
		margin: 0;
		padding: 10px 16px;
		border-top: 1px solid var(--border);
		background: var(--surface-2);
		color: var(--text-secondary);
		font-size: 13px;
		overflow-wrap: anywhere;
	}

	.outbox-head {
		display: flex;
		align-items: center;
	}

	.outbox-head :global(.count) {
		margin-left: 0;
	}

	.outbox-scroll {
		position: relative;
		overflow-x: auto;
	}

	@media (max-width: 720px) {
		.step-body {
			padding-left: 0;
		}

		.step-cutoff__picker {
			width: 100%;
		}

		.step-cutoff__picker :global(button) {
			min-height: 44px;
		}

		.step-enable {
			flex-direction: column;
			align-items: stretch;
		}

		.digest-form {
			align-items: stretch;
		}
	}
</style>
