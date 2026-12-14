<script lang="ts">
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import FormSelect from '#lib/components/ui/FormSelect.svelte';
	import DatePicker from '#lib/components/ui/DatePicker.svelte';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import * as m from '#lib/paraglide/messages.js';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import SettingsHeader from '#lib/components/settings/SettingsHeader.svelte';
	import SettingsIcon from '#lib/components/settings/SettingsIcon.svelte';
	import { fmtDate, fmtMoment } from '#lib/fmt.ts';
	import { stack } from '#lib/table.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	let mode = $state<'html' | 'text'>('html');
	const slug = $derived(data.shell.org.slug);
	const base = $derived(`/org/${slug}/settings/email-history`);

	let qValue = $derived(data.filters.q);
	let kindValue = $derived(data.filters.kind);
	let statusValue = $derived(data.filters.status);
	let fromValue = $derived(data.filters.from);
	let toValue = $derived(data.filters.to);

	const hasFilters = $derived(Object.values(data.filters).some(Boolean));

	const KINDS: Record<string, () => string> = {
		assignment: () => m.notif_kind_assignment(),
		mention: () => m.notif_kind_mention(),
		digest: () => m.notif_kind_digest(),
		purpose: () => m.notif_kind_purpose()
	};
	const kindLabel = (kind: string) => KINDS[kind]?.() ?? kind.charAt(0).toUpperCase() + kind.slice(1).replaceAll('_', ' ');
	const statusLabel = (status: string) => (status === 'sent' ? m.emailhist_status_sent() : m.emailhist_status_failed());

	const kindItems = $derived([
		{ value: '', label: m.emailhist_all_kinds() },
		...data.kinds.map(({ kind }) => ({ value: kind, label: kindLabel(kind) }))
	]);

	const statusItems = [
		{ value: '', label: m.emailhist_all_statuses() },
		{ value: 'sent', label: m.emailhist_status_sent() },
		{ value: 'failed', label: m.emailhist_status_failed() }
	];

	const emptyDescription = $derived.by(() => {
		if (data.filters.from && data.filters.to) {
			return m.emailhist_empty_range({ from: fmtDate(data.filters.from), to: fmtDate(data.filters.to) });
		}
		if (hasFilters) {
			return m.emailhist_empty_filtered();
		}
		return m.emailhist_empty_none();
	});

	function href(change: { id?: number; page?: number } = {}) {
		const params = new URLSearchParams(page.url.search);
		params.delete('id');
		if (change.id) params.set('id', String(change.id));
		if (change.page) params.set('page', String(change.page));
		return `${base}${params.size ? `?${params}` : ''}`;
	}

	// The preview is the `?id=` of the URL: closing the dialog (Esc, backdrop, button) drops it again.
	const closePreview = () => goto(href());
</script>

<svelte:head>
	<title>{m.settings_nav_email_history()} · {data.shell.org.name}</title>
</svelte:head>

<OrgShell {...data.shell} active="settings">
	<SettingsHeader
		title={m.settings_nav_email_history()}
		icon="mail"
		subtitle={m.emailhist_subtitle()}
		current="email-history"
		can={data.can}
		slug={slug}
	>
		{#snippet actions()}
			{#if data.can.notifications}
				<Button variant="outline" href="/org/{slug}/settings/notifications">
					<Icon name="bell" size={16} />{m.emailhist_notification_settings()}
				</Button>
			{/if}
		{/snippet}
	</SettingsHeader>

	<div class="stack">
		<form method="GET" action={base} class="email-filters" aria-label={m.emailhist_filter_label()}>
			<div class="email-filters__search">
				<Label for="email-q" class="email-filters__label">{m.emailhist_filter_recipient()}</Label>
				<div class="search-wrap">
					<span class="search-wrap__icon" aria-hidden="true">
						<SettingsIcon name="search" size={15} />
					</span>
					<Input
						id="email-q"
						name="q"
						type="search"
						maxlength={200}
						bind:value={qValue}
						placeholder={m.emailhist_search_placeholder()}
						class="email-control search-wrap__input"
					/>
				</div>
			</div>

			<div class="email-filters__field">
				<Label for="email-kind" class="email-filters__label">{m.notif_col_kind()}</Label>
				<div class="email-control-wrap">
					<FormSelect
						id="email-kind"
						name="kind"
						items={kindItems}
						bind:value={kindValue}
						placeholder={m.emailhist_all_kinds()}
					/>
				</div>
			</div>

			<div class="email-filters__field">
				<Label for="email-status" class="email-filters__label">{m.emailhist_col_status()}</Label>
				<div class="email-control-wrap">
					<FormSelect
						id="email-status"
						name="status"
						items={statusItems}
						bind:value={statusValue}
						placeholder={m.emailhist_all_statuses()}
					/>
				</div>
			</div>

			<div class="email-filters__field">
				<Label for="email-from" class="email-filters__label">{m.emailhist_filter_from()}</Label>
				<div class="email-control-wrap">
					<DatePicker id="email-from" name="from" bind:value={fromValue} clearable />
				</div>
			</div>

			<div class="email-filters__field">
				<Label for="email-to" class="email-filters__label">{m.emailhist_filter_to()}</Label>
				<div class="email-control-wrap">
					<DatePicker id="email-to" name="to" bind:value={toValue} clearable />
				</div>
			</div>

			<div class="email-filters__actions">
				<Button type="submit" variant="outline">{m.emailhist_apply()}</Button>
				{#if hasFilters}
					<Button variant="ghost" href={base}>{m.emailhist_reset()}</Button>
				{/if}
			</div>
		</form>

		<section class="panel" aria-label={m.emailhist_table_label()}>
			{#if data.rows.length > 0}
				<div class="table-scroll email-table-scroll">
					<table class="ledger stack" use:stack>
						<caption class="visually-hidden">{m.emailhist_table_label()}</caption>
						<thead>
							<tr>
								<th scope="col">{m.emailhist_col_sent()}</th>
								<th scope="col">{m.notif_col_to()}</th>
								<th scope="col">{m.notif_col_kind()}</th>
								<th scope="col">{m.notif_col_subject()}</th>
								<th scope="col">{m.emailhist_col_status()}</th>
							</tr>
						</thead>
						<tbody>
							{#each data.rows as row (row.id)}
								<tr>
									<td class="cell--nowrap" data-label={m.emailhist_col_sent_short()}>{fmtMoment(row.createdAt)}</td>
									<td data-label={m.notif_col_to()}>{row.name ? `${row.name} · ` : ''}{row.toAddress}</td>
									<td data-label={m.notif_col_kind()}>{kindLabel(row.kind)}</td>
									<td data-label={m.notif_col_subject()}>
										<a class="subject-link" href={href({ id: row.id })}>{row.subject}</a>
									</td>
									<td data-label={m.emailhist_col_status()}>
										<span class="status" class:failed={row.status === 'failed'}>
											<Icon name={row.status === 'failed' ? 'alert' : 'check'} size={12} />
											{statusLabel(row.status)}
										</span>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{:else}
				<Empty icon="mail" title={m.emailhist_empty_title()}>
					<p>{emptyDescription}</p>
					<div class="empty-actions">
						{#if hasFilters}
							<Button variant="outline" href={base}>{m.emailhist_clear_filters()}</Button>
						{/if}
						{#if data.can.notifications}
							<Button href="/org/{slug}/settings/notifications">
								<Icon name="bell" size={16} />{m.emailhist_open_notifications()}
							</Button>
						{/if}
					</div>
				</Empty>
			{/if}
		</section>

		{#if data.pages > 1}
			<nav class="pagination" aria-label={m.emailhist_pages_label()}>
				{#if data.page > 1}<Button variant="outline" href={href({ page: data.page - 1 })}>{m.emailhist_previous()}</Button>{/if}
				<span class="count">{m.emailhist_page_of({ page: data.page, pages: data.pages })}</span>
				{#if data.page < data.pages}<Button variant="outline" href={href({ page: data.page + 1 })}>{m.emailhist_next()}</Button>{/if}
			</nav>
		{/if}
	</div>

	{#if data.preview}
		{@const email = data.preview}
		<Dialog.Root bind:open={() => true, (open) => { if (!open) void closePreview(); }}>
			<Dialog.Content class="max-h-[90dvh] overflow-y-auto sm:max-w-2xl" showCloseButton={false}>
				<Dialog.Header class="preview-head">
					<Dialog.Title>{m.emailhist_preview_title()}</Dialog.Title>
					<Button variant="outline" size="sm" href={href()}>{m.emailhist_close()}</Button>
				</Dialog.Header>
				<dl>
					<dt>{m.notif_col_subject()}</dt><dd>{email.subject}</dd>
					<dt>{m.notif_col_to()}</dt><dd>{email.name ? `${email.name} · ` : ''}{email.toAddress}</dd>
					<dt>{m.emailhist_preview_from()}</dt><dd>{email.fromAddress}</dd>
					<dt>{m.notif_col_kind()}</dt><dd>{kindLabel(email.kind)}</dd>
					<dt>{m.emailhist_col_status()}</dt>
					<dd>
						<span class="status" class:failed={email.status === 'failed'}>
							<Icon name={email.status === 'failed' ? 'alert' : 'check'} size={12} />
							{statusLabel(email.status)}
						</span>
					</dd>
					<dt>{m.emailhist_preview_attempted()}</dt><dd>{m.emailhist_preview_at_wib({ at: fmtMoment(email.createdAt) })}</dd>
					<dt>{m.emailhist_preview_message_id()}</dt><dd>{email.messageId ?? '—'}</dd>
					{#if email.error}<dt>{m.emailhist_preview_error()}</dt><dd>{email.error}</dd>{/if}
					{#if email.outboxIds}<dt>{m.emailhist_preview_outbox_ids()}</dt><dd>{email.outboxIds}</dd>{/if}
				</dl>
				<div class="modes" role="group" aria-label={m.emailhist_format_label()}>
					<Button type="button" size="sm" variant={mode === 'html' ? 'default' : 'outline'} aria-pressed={mode === 'html'} onclick={() => (mode = 'html')}>{m.emailhist_format_html()}</Button>
					<Button type="button" size="sm" variant={mode === 'text' ? 'default' : 'outline'} aria-pressed={mode === 'text'} onclick={() => (mode = 'text')}>{m.emailhist_format_text()}</Button>
				</div>
				{#if mode === 'html' && email.htmlBody}
					<iframe title={m.emailhist_html_title()} sandbox="" srcdoc={email.htmlBody} referrerpolicy="no-referrer"></iframe>
				{:else if mode === 'html'}
					<p class="preview-fallback">{m.emailhist_no_html()}</p>
				{:else}
					<pre>{email.textBody}</pre>
				{/if}
			</Dialog.Content>
		</Dialog.Root>
	{/if}
</OrgShell>

<style>
	.email-filters {
		display: grid;
		grid-template-columns: minmax(220px, 1.6fr) repeat(2, minmax(130px, 0.85fr)) repeat(2, minmax(145px, 0.9fr)) auto;
		align-items: end;
		gap: 10px;
	}

	.email-filters__search,
	.email-filters__field {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}

	.email-filters :global(.email-filters__label) {
		color: var(--text-secondary);
		font-size: 12px;
		font-weight: 550;
	}

	.search-wrap {
		position: relative;
	}

	.search-wrap__icon {
		position: absolute;
		inset: 0 auto 0 10px;
		display: inline-flex;
		align-items: center;
		color: var(--text-secondary);
		pointer-events: none;
	}

	.search-wrap :global(.search-wrap__input) {
		padding-left: 32px;
		border-color: var(--control-edge);
		background: var(--surface);
	}

	.email-control-wrap {
		position: relative;
	}

	.email-control-wrap :global([data-slot='select-trigger']),
	.email-control-wrap :global(button),
	.email-control-wrap :global(select),
	.email-control-wrap :global(input:not(.visually-hidden)) {
		width: 100%;
		border-color: var(--control-edge);
		background: var(--surface);
	}

	.email-filters__actions {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.email-table-scroll {
		position: relative;
		overflow-x: auto;
	}

	.subject-link {
		color: var(--text);
		font-weight: 550;
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	.subject-link:hover {
		color: var(--legacy-accent);
	}

	.empty-actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 8px;
		margin-top: 4px;
	}

	.pagination,
	.modes {
		display: flex;
		gap: 0.75rem;
		align-items: center;
		flex-wrap: wrap;
	}

	:global(.preview-head) {
		flex-direction: row;
		align-items: center;
		justify-content: space-between;
	}

	td,
	dd {
		overflow-wrap: anywhere;
	}

	.status {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 2px 8px;
		border-radius: var(--radius-badge);
		color: var(--success);
		background: var(--success-bg);
		font-size: 12px;
		font-weight: 600;
		white-space: nowrap;
	}

	.status.failed {
		color: var(--danger);
		background: var(--danger-bg);
	}

	dl {
		margin-block: 1rem;
		display: grid;
		grid-template-columns: max-content minmax(0, 1fr);
		gap: 0.375rem 1rem;
	}

	dt {
		color: var(--text-secondary);
		font-size: 13px;
		font-weight: 550;
	}

	dd {
		margin: 0;
		font-size: 14px;
	}

	iframe,
	pre {
		display: block;
		width: 100%;
		margin-top: 0.75rem;
		border: 1px solid var(--border);
		border-radius: 0.5rem;
		background: var(--surface);
	}

	iframe {
		height: 55dvh;
	}

	pre {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		padding: 0.75rem;
	}

	.preview-fallback {
		color: var(--text-secondary);
	}

	@media (max-width: 1060px) {
		.email-filters {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.email-filters__search,
		.email-filters__actions {
			grid-column: 1 / -1;
		}
	}

	@media (max-width: 720px) {
		.search-wrap :global(.search-wrap__input),
		.email-control-wrap :global([data-slot='select-trigger']),
		.email-control-wrap :global(button) {
			min-height: 44px;
		}
	}
</style>
