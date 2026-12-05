<script lang="ts">
	import { page } from '$app/state';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import FormSelect from '#lib/components/ui/FormSelect.svelte';
	import DatePicker from '#lib/components/ui/DatePicker.svelte';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import SettingsHeader from '#lib/components/settings/SettingsHeader.svelte';
	import SettingsIcon from '#lib/components/settings/SettingsIcon.svelte';
	import { fmtDate, fmtMoment } from '#lib/fmt.ts';
	import { stack } from '#lib/table.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	let panel = $state<HTMLDialogElement>();
	let mode = $state<'html' | 'text'>('html');
	const slug = $derived(data.shell.org.slug);
	const base = $derived(`/org/${slug}/settings/email-history`);

	let qValue = $derived(data.filters.q);
	let kindValue = $derived(data.filters.kind);
	let statusValue = $derived(data.filters.status);
	let fromValue = $derived(data.filters.from);
	let toValue = $derived(data.filters.to);

	const hasFilters = $derived(Object.values(data.filters).some(Boolean));

	const kindItems = $derived([
		{ value: '', label: 'All kinds' },
		...data.kinds.map(({ kind }) => ({
			value: kind,
			label: kind.charAt(0).toUpperCase() + kind.slice(1).replaceAll('_', ' ')
		}))
	]);

	const statusItems = [
		{ value: '', label: 'All statuses' },
		{ value: 'sent', label: 'Sent' },
		{ value: 'failed', label: 'Failed' }
	];

	const emptyDescription = $derived.by(() => {
		if (data.filters.from && data.filters.to) {
			return `No reminder or weekly digest emails match ${fmtDate(data.filters.from)} – ${fmtDate(data.filters.to)}.`;
		}
		if (hasFilters) {
			return 'No reminder or weekly digest emails match the active filters.';
		}
		return 'Once notifications are enabled, every delivery attempt and message preview will appear here.';
	});

	function href(change: { id?: number; page?: number } = {}) {
		const params = new URLSearchParams(page.url.search);
		params.delete('id');
		if (change.id) params.set('id', String(change.id));
		if (change.page) params.set('page', String(change.page));
		return `${base}${params.size ? `?${params}` : ''}`;
	}

	$effect(() => {
		if (data.preview && panel && !panel.open) panel.showModal();
	});
</script>

<svelte:head>
	<title>Email history · {data.shell.org.name}</title>
</svelte:head>

<OrgShell {...data.shell} active="settings">
	<SettingsHeader
		title="Email history"
		icon="mail"
		subtitle="Audit delivery status and message previews for reminder and digest emails"
		current="email-history"
		can={data.can}
		slug={slug}
	>
		{#snippet actions()}
			{#if data.can.notifications}
				<a class="btn notify-cta" href="/org/{slug}/settings/notifications">
					<Icon name="bell" size={16} />Notification settings
				</a>
			{/if}
		{/snippet}
	</SettingsHeader>

	<div class="stack">
		<form method="GET" action={base} class="email-filters" aria-label="Filter email history">
			<div class="email-filters__search">
				<Label for="email-q" class="email-filters__label">Recipient</Label>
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
						placeholder="Search recipient email…"
						class="email-control search-wrap__input"
					/>
				</div>
			</div>

			<div class="email-filters__field">
				<Label for="email-kind" class="email-filters__label">Kind</Label>
				<div class="email-control-wrap">
					<FormSelect
						id="email-kind"
						name="kind"
						items={kindItems}
						bind:value={kindValue}
						placeholder="All kinds"
					/>
				</div>
			</div>

			<div class="email-filters__field">
				<Label for="email-status" class="email-filters__label">Status</Label>
				<div class="email-control-wrap">
					<FormSelect
						id="email-status"
						name="status"
						items={statusItems}
						bind:value={statusValue}
						placeholder="All statuses"
					/>
				</div>
			</div>

			<div class="email-filters__field">
				<Label for="email-from" class="email-filters__label">From</Label>
				<div class="email-control-wrap">
					<DatePicker id="email-from" name="from" bind:value={fromValue} clearable />
				</div>
			</div>

			<div class="email-filters__field">
				<Label for="email-to" class="email-filters__label">Through</Label>
				<div class="email-control-wrap">
					<DatePicker id="email-to" name="to" bind:value={toValue} clearable />
				</div>
			</div>

			<div class="email-filters__actions">
				<Button type="submit" variant="outline" class="email-filters__btn">Apply</Button>
				{#if hasFilters}
					<a class="btn email-filters__reset" href={base}>Reset</a>
				{/if}
			</div>
		</form>

		<section class="panel" aria-label="Email delivery attempts">
			{#if data.rows.length > 0}
				<div class="table-scroll email-table-scroll">
					<table class="ledger stack" use:stack>
						<caption class="visually-hidden">Email delivery attempts</caption>
						<thead>
							<tr>
								<th scope="col">Sent (Jakarta)</th>
								<th scope="col">To</th>
								<th scope="col">Kind</th>
								<th scope="col">Subject</th>
								<th scope="col">Status</th>
							</tr>
						</thead>
						<tbody>
							{#each data.rows as row (row.id)}
								<tr>
									<td class="cell--nowrap" data-label="Sent">{fmtMoment(row.created_at)}</td>
									<td data-label="To">{row.name ? `${row.name} · ` : ''}{row.to_address}</td>
									<td data-label="Kind" class="kind">{row.kind}</td>
									<td data-label="Subject">
										<a class="subject-link" href={href({ id: row.id })}>{row.subject}</a>
									</td>
									<td data-label="Status">
										<span class="status" class:failed={row.status === 'failed'}>
											<Icon name={row.status === 'failed' ? 'alert' : 'check'} size={12} />
											{row.status === 'sent' ? 'Sent' : 'Failed'}
										</span>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{:else}
				<Empty icon="mail" title="No matching email attempts">
					<p>{emptyDescription}</p>
					<div class="empty-actions">
						{#if hasFilters}
							<a class="btn" href={base}>Clear filters</a>
						{/if}
						{#if data.can.notifications}
							<a class="btn btn--primary" href="/org/{slug}/settings/notifications">
								<Icon name="bell" size={16} />Open Notifications settings
							</a>
						{/if}
					</div>
				</Empty>
			{/if}
		</section>

		{#if data.pages > 1}
			<nav class="pagination" aria-label="Email history pages">
				{#if data.page > 1}<a class="btn" href={href({ page: data.page - 1 })}>Previous</a>{/if}
				<span class="count">Page {data.page} of {data.pages}</span>
				{#if data.page < data.pages}<a class="btn" href={href({ page: data.page + 1 })}>Next</a>{/if}
			</nav>
		{/if}
	</div>

	{#if data.preview}
		{@const email = data.preview}
		<dialog
			bind:this={panel}
			aria-labelledby="email-preview-title"
			oncancel={(event) => {
				event.preventDefault();
				panel?.querySelector('a')?.click();
			}}
		>
			<header>
				<h2 id="email-preview-title">Email preview</h2>
				<a class="btn" href={href()}>Close</a>
			</header>
			<dl>
				<dt>Subject</dt><dd>{email.subject}</dd>
				<dt>To</dt><dd>{email.name ? `${email.name} · ` : ''}{email.to_address}</dd>
				<dt>From</dt><dd>{email.from_address}</dd>
				<dt>Kind</dt><dd class="kind">{email.kind}</dd>
				<dt>Status</dt>
				<dd>
					<span class="status" class:failed={email.status === 'failed'}>
						<Icon name={email.status === 'failed' ? 'alert' : 'check'} size={12} />
						{email.status === 'sent' ? 'Sent' : 'Failed'}
					</span>
				</dd>
				<dt>Attempted</dt><dd>{fmtMoment(email.created_at)} (Jakarta)</dd>
				<dt>Message-ID</dt><dd>{email.message_id ?? '—'}</dd>
				{#if email.error}<dt>Error</dt><dd>{email.error}</dd>{/if}
				{#if email.outbox_ids}<dt>Outbox IDs</dt><dd>{email.outbox_ids}</dd>{/if}
			</dl>
			<div class="modes" role="group" aria-label="Message format">
				<button type="button" class="btn" aria-pressed={mode === 'html'} onclick={() => (mode = 'html')}>HTML</button>
				<button type="button" class="btn" aria-pressed={mode === 'text'} onclick={() => (mode = 'text')}>Plain text</button>
			</div>
			{#if mode === 'html' && email.html_body}
				<iframe title="HTML email" sandbox="" srcdoc={email.html_body} referrerpolicy="no-referrer"></iframe>
			{:else if mode === 'html'}
				<p class="preview-fallback">No HTML body.</p>
			{:else}
				<pre>{email.text_body}</pre>
			{/if}
		</dialog>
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
	.modes,
	header {
		display: flex;
		gap: 0.75rem;
		align-items: center;
		flex-wrap: wrap;
	}

	td,
	dd {
		overflow-wrap: anywhere;
	}

	.kind {
		text-transform: capitalize;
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

	dialog {
		position: fixed;
		inset: 0 0 0 auto;
		margin: 0;
		height: 100dvh;
		max-height: none;
		width: min(100%, 42rem);
		max-width: none;
		padding: 1.25rem;
		border: 0;
		border-left: 1px solid var(--border);
		background: var(--surface);
		color: var(--text);
	}

	dialog::backdrop {
		background: rgb(24 24 27 / 0.4);
	}

	header {
		justify-content: space-between;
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
		background: white;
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

	button[aria-pressed='true'] {
		border-color: var(--primary);
		background: var(--primary);
		color: #fafafa;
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
		.notify-cta {
			min-height: 44px;
		}

		.search-wrap :global(.search-wrap__input),
		.email-control-wrap :global([data-slot='select-trigger']),
		.email-control-wrap :global(button),
		.email-filters__actions :global(.email-filters__btn),
		.email-filters__reset {
			min-height: 44px;
		}

		.email-filters__actions :global(.email-filters__btn) {
			flex: 1;
		}
	}
</style>
