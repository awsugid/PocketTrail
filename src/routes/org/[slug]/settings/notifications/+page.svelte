<script lang="ts">
	import { Label } from '#lib/components/ui/label/index.ts';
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
	const runLabel = { ok: 'Ran', skipped: 'Skipped', error: 'Failed' } as const;

	const memberEmailByName = $derived(new Map(s.members.map((member) => [member.name, member.email])));
</script>

<svelte:head>
	<title>Notifications · {data.shell.org.name}</title>
</svelte:head>

<OrgShell {...data.shell} active="settings">
	<SettingsHeader
		title="Notifications"
		icon="bell"
		subtitle="Configure action-needed reminders and weekly digest emails"
		current="notifications"
		can={s.can}
		slug={slug}
	>
		{#snippet actions()}
			{#if s.can.emailHistory}
				<a class="btn email-history-cta" href="/org/{slug}/settings/email-history">
					<Icon name="mail" size={16} />Email history<Icon name="chevron" size={14} />
				</a>
			{/if}
		{/snippet}
	</SettingsHeader>

	{#if s.msg}<Notice tone="success">{s.msg}</Notice>{/if}

	{#if !s.can.notifications}
		<Notice tone="warning">Notification settings need the manage-notifications permission.</Notice>
	{:else}
		<div class="stack notify-root">
			<!-- Action-needed email reminders: 3-step activation flow -->
			<section class="panel" aria-labelledby="reminders-heading">
				<div class="card-head">
					<div class="card-head__text">
						<h2 id="reminders-heading">Action-needed email reminders</h2>
						<p class="card-head__sub">
							Set up automated reminders in three steps before turning delivery on.
						</p>
					</div>
					<span class="status-pill status-pill--{s.notifications.enabled ? 'approved' : 'muted'}">
						{s.notifications.enabled ? 'On' : 'Off'}
					</span>
				</div>

				<div class="delivery-banner" class:delivery-banner--disabled={!data.emailDeliveryEnabled}>
					<Icon name={data.emailDeliveryEnabled ? 'mail' : 'info'} size={15} />
					<span>
						{#if data.emailDeliveryEnabled}
							Email delivery is active — enabled notices are emailed to recipients.
						{:else}
							Email delivery is disabled — enabled notices stay in the local outbox without emailing.
						{/if}
					</span>
				</div>

				<form method="POST" action="?/saveNotifications" class="steps-form" use:submit>
					<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
					<input type="hidden" name="preview_token" value={s.previewToken} />

					<!-- Step 1: Choose a cutoff -->
					<div class="step-block">
						<div class="step-head">
							<span class="step-num step-num--done" aria-hidden="true">1</span>
							<h3>Choose a cutoff</h3>
							{#if hasValidDraft}
								<span class="status-pill status-pill--approved">Set to {fmtDate(cutoffDraft)}</span>
							{/if}
						</div>
						<div class="step-body step-cutoff">
							<div class="step-cutoff__picker">
								<Label class="visually-hidden" for="cutoff">Transaction-date cutoff</Label>
								<DatePicker id="cutoff" name="cutoff_date" bind:value={cutoffDraft} clearable />
							</div>
							<p class="step-hint">
								Only notify about transactions on or after this date so older items don't flood inboxes.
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
								<h3>Preview recipients</h3>
							</div>
							<Button
								type="submit"
								formaction="?/preview"
								variant={previewMatchesDraft ? 'outline' : 'default'}
								size="sm"
								class="step-preview-btn"
							>
								<SettingsIcon name="refresh" size={14} />
								{previewMatchesDraft ? 'Refresh preview' : 'Preview recipients'}
							</Button>
						</div>

						<div class="step-body">
							{#if previewMatchesDraft && preview}
								<div class="preview-card" role="status" aria-live="polite">
									<div class="preview-card__bar">
										<span class="preview-card__summary">
											<Icon name="people" size={15} />
											<strong>
												{preview.totalItems} unique {preview.totalItems === 1 ? 'item' : 'items'}
												· {totalAssignments} recipient {totalAssignments === 1 ? 'assignment' : 'assignments'}
											</strong>
										</span>
										<span class="preview-card__cutoff">
											Cutoff: {fmtDate(s.notificationPreviewCutoff)}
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
														{recipient.pending} {recipient.pending === 1 ? 'item' : 'items'}
													</span>
												</li>
											{/each}
										</ul>
									{:else}
										<p class="preview-empty">
											No pending items for any recipient since {fmtDate(s.notificationPreviewCutoff)}.
										</p>
									{/if}

									{#if preview.limited}
										<p class="preview-note">Latest 500 movements scanned.</p>
									{/if}
								</div>
							{:else}
								<div class="preview-stale" role="status" aria-live="polite">
									<Icon name="info" size={15} />
									<span>
										{#if hasValidDraft}
											Preview recipients for <strong>{fmtDate(cutoffDraft)}</strong> before enabling notifications.
										{:else}
											Choose a cutoff date above, then preview which organizers have open items.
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
							<h3>Enable notifications</h3>
							<span class="status-pill status-pill--{s.notifications.enabled ? 'approved' : 'muted'}">
								{s.notifications.enabled ? 'Currently on' : 'Currently off'}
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
									class="step-action-btn"
								>
									<Icon name="bell" size={16} />Enable notifications
								</Button>
								<p class="step-hint" id="enable-hint">
									{#if !previewMatchesDraft}
										{#if hasValidDraft}
											Preview recipients for {fmtDate(cutoffDraft)} in step 2 to enable.
										{:else}
											Choose a cutoff date and preview recipients before enabling.
										{/if}
									{:else}
										Enables assignment reminders and weekly digests for items on or after {fmtDate(cutoffDraft)}.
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
											class="step-action-btn"
										>
											<Icon name="check" size={16} />Update cutoff
										</Button>
									{/if}
									<Button
										type="submit"
										variant="outline"
										class="step-action-btn"
									>
										Turn off notifications
									</Button>
								</div>
								<p class="step-hint">
									{#if cutoffChangedFromSaved && !previewMatchesDraft}
										Preview recipients for {fmtDate(cutoffDraft)} before saving the new cutoff.
									{:else}
										Turning notifications off cancels queued notices in the outbox.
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
						<h2 id="digests-heading">Weekly digests</h2>
						<p class="card-head__sub">
							Queue a summary of pending details and open action items for eligible organizers.
						</p>
					</div>
				</div>

				<div class="digest-body">
					<form method="POST" action="/org/{slug}/notifications/digest" class="digest-form" use:guard>
						<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
						<Button
							class="digest-btn"
							type="submit"
							disabled={!s.notifications.enabled}
							aria-describedby="digest-why"
							variant="outline"
						>
							<Icon name="mail" size={16} />Send weekly digests
						</Button>
						{#if !s.notifications.enabled}
							<span class="hint" id="digest-why">Turn notifications on first.</span>
						{:else}
							<span class="hint" id="digest-why">Sends to organizers who are due for their weekly reminder.</span>
						{/if}
					</form>
				</div>

				{#if s.can.emailHistory}
					<div class="digest-footer">
						<span class="digest-footer__note">Want to inspect past reminders or message previews?</span>
						<a class="digest-footer__link" href="/org/{slug}/settings/email-history">
							View Email history<Icon name="chevron" size={14} />
						</a>
					</div>
				{/if}
			</section>

			<!-- Scheduled digest: did the daily cron actually run? -->
			{#if ds}
				<section class="panel" aria-labelledby="schedule-heading" data-testid="scheduled-digest">
					<div class="card-head">
						<div class="card-head__text">
							<h2 id="schedule-heading">Scheduled digest</h2>
							<p class="card-head__sub">
								Runs daily at 08:00 Jakarta (01:00 UTC); each person gets at most one digest a week.
							</p>
						</div>
						{#if ds.lastRun}
							<span class="status-pill status-pill--{runPill[ds.lastRun.status]}">
								{runLabel[ds.lastRun.status]}
							</span>
						{:else}
							<span class="status-pill status-pill--muted">No run yet</span>
						{/if}
					</div>

					{#if ds.configSummary}
						<div class="schedule-alert" role="alert">
							<Icon name="alert" size={15} />
							<span>{ds.configSummary}. Fix it in <code>wrangler.toml</code> (variables) or the Cloudflare dashboard (secrets).</span>
						</div>
					{/if}
					{#if ds.overdue}
						<div class="schedule-alert" role="alert">
							<Icon name="alert" size={15} />
							<span>The most recent scheduled run is overdue: nothing has been recorded since the last cron time.</span>
						</div>
					{/if}

					<dl class="schedule-facts">
						<div>
							<dt>Last run</dt>
							<dd>{ds.lastRun ? `${ds.lastRun.startedLabel} WIB` : 'Nothing recorded yet'}</dd>
						</div>
						<div>
							<dt>Next run</dt>
							<dd>{ds.nextRunLabel ? `${ds.nextRunLabel} WIB` : '—'}</dd>
						</div>
						{#if ds.lastRun}
							<div>
								<dt>Last result</dt>
								<dd>
									{ds.lastRun.orgs} {ds.lastRun.orgs === 1 ? 'organization' : 'organizations'} ·
									{ds.lastRun.queued} queued · {ds.lastRun.sent} sent · {ds.lastRun.failed} failed
								</dd>
							</div>
						{/if}
						{#if ds.claimsRun}
							<div>
								<dt>Claims expiry & mail</dt>
								<dd>
									{runLabel[ds.claimsRun.status]} ({ds.claimsRun.startedLabel} WIB) ·
									{ds.claimsRun.queued} expired/reminded · {ds.claimsRun.sent} sent · {ds.claimsRun.failed} failed
								</dd>
							</div>
						{/if}
					</dl>
					{#if ds.lastRun?.reason}
						<p class="schedule-reason">
							<strong>{ds.lastRun.status === 'skipped' ? 'Skipped because' : 'Details'}:</strong>
							{ds.lastRun.reason}
						</p>
					{/if}
				</section>
			{/if}

			<!-- Outbox -->
			<section class="panel" aria-labelledby="outbox-heading">
				<div class="panel__head outbox-head">
					<Icon name="inbox" size={16} />
					<h2 id="outbox-heading">Outbox</h2>
					<span class="count">{s.outbox.length}</span>
					{#if s.can.emailHistory}
						<a class="outbox-history-link" href="/org/{slug}/settings/email-history">
							Email history<Icon name="chevron" size={14} />
						</a>
					{/if}
				</div>
				{#if !s.notifications.enabled}
					<Empty icon="bell" title="Notifications are off" inline />
				{:else if s.outbox.length === 0}
					<Empty icon="inbox" title="Nothing queued" inline />
				{:else}
					<div class="table-scroll outbox-scroll">
						<table class="ledger stack" use:stack>
							<caption class="visually-hidden">Queued notifications, newest first</caption>
							<thead>
								<tr>
									<th scope="col">Kind</th>
									<th scope="col">To</th>
									<th scope="col">Subject</th>
									<th scope="col">Queued</th>
									<th scope="col">Email</th>
								</tr>
							</thead>
							<tbody>
								{#each s.outbox as row, index (index)}
									<tr>
										<td data-label="Kind">{row.kind}</td>
										<td data-label="To">{row.toName}</td>
										<td data-label="Subject">{row.subject}</td>
										<td class="cell--nowrap" data-label="Queued">{row.createdAtLabel}</td>
										<td data-label="Email">
											{data.emailDeliveryEnabled || row.deliveryLabel !== 'Queued'
												? row.deliveryLabel
												: 'Not sent (email disabled)'}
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

	.delivery-banner--disabled {
		background: var(--surface-2);
		color: var(--text-secondary);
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
		color: #fafafa;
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

	.digest-footer__link,
	.outbox-history-link {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		color: var(--text);
		font-size: 13px;
		font-weight: 600;
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	.digest-footer__link:hover,
	.outbox-history-link:hover {
		color: var(--legacy-accent);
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

	.outbox-history-link {
		margin-left: auto;
	}

	.outbox-scroll {
		position: relative;
		overflow-x: auto;
	}

	@media (max-width: 720px) {
		.email-history-cta {
			min-height: 44px;
		}

		.step-body {
			padding-left: 0;
		}

		.step-cutoff__picker {
			width: 100%;
		}

		.step-cutoff__picker :global(button),
		:global(.step-preview-btn),
		:global(.step-action-btn),
		:global(.digest-btn) {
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
