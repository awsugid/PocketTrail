<script lang="ts">
	import { enhance } from '$app/forms';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import OrgAvatar from '#lib/components/OrgAvatar.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import SettingsHeader from '#lib/components/settings/SettingsHeader.svelte';
	import SettingsIcon, { type SettingsIconName } from '#lib/components/settings/SettingsIcon.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const s = $derived(data.settings);
	const slug = $derived(data.shell.org.slug);
	const base = $derived(`/org/${slug}/settings`);

	let aiDismissed = $state(false);
	const showAiCallout = $derived(data.showAiCallout && !aiDismissed);

	const noOwner = $derived(s.pockets.filter((pocket) => pocket.ownerName === null).length);
	const activeMembers = $derived(s.members.filter((member) => member.active && !member.invited).length);
	const incomeRole = $derived(s.roles.find((role) => role.id === s.incomeExplanationRoleId)?.name ?? null);
	const roleSummary = $derived(
		s.roles.length > 0
			? `Permission matrix for ${s.roles.slice(0, 4).map((r) => r.name).join(', ')}${s.roles.length > 4 ? ` +${s.roles.length - 4}` : ''}`
			: 'Permission matrix for organization roles'
	);

	type PillTone = 'neutral' | 'approved' | 'needs' | 'review' | 'info' | 'muted' | 'danger';

	interface IndexRow {
		key: string;
		href: string;
		title: string;
		detail: string;
		icon: SettingsIconName;
		pills: Array<{ text: string; tone: PillTone }>;
	}

	const rows = $derived<IndexRow[]>(
		(
			[
				{
					key: 'organization',
					href: `${base}/organization`,
					title: 'Organization',
					detail: 'Organization logo shown in the app, invitations and emails',
					icon: 'org',
					pills: [data.shell.org.logoUrl ? { text: 'Logo set', tone: 'approved' as const } : { text: 'No logo', tone: 'muted' as const }],
					show: s.can.organization
				},
				{
					key: 'pockets',
					href: `${base}/pockets`,
					title: 'Pockets',
					detail: 'Bank accounts, pocket labels, and default owners',
					icon: 'pocket',
					pills: [
						...(noOwner > 0 ? [{ text: `${noOwner} without owner`, tone: 'needs' as const }] : []),
						{ text: `${s.pockets.length} ${s.pockets.length === 1 ? 'pocket' : 'pockets'}`, tone: 'neutral' as const }
					],
					show: true
				},
				{
					key: 'routing',
					href: `${base}/routing`,
					title: 'Routing',
					detail: `Statement label rules · Income notes → ${incomeRole ?? 'pocket owners'}`,
					icon: 'routing',
					pills: [{ text: `${s.mappings.length} ${s.mappings.length === 1 ? 'rule' : 'rules'}`, tone: 'neutral' as const }],
					show: s.can.mappings || s.can.roles
				},
				{
					key: 'people',
					href: `${base}/people`,
					title: 'People',
					detail: 'Organization members, pending invites, and role assignments',
					icon: 'people',
					pills: [
						...(s.invitations.length > 0 ? [{ text: `${s.invitations.length} invited`, tone: 'review' as const }] : []),
						{ text: `${activeMembers} active`, tone: 'approved' as const }
					],
					show: s.can.members
				},
				{
					key: 'roles',
					href: `${base}/roles`,
					title: 'Roles',
					detail: roleSummary,
					icon: 'shield',
					pills: [{ text: `${s.roles.length} ${s.roles.length === 1 ? 'role' : 'roles'}`, tone: 'neutral' as const }],
					show: s.can.roles
				},
				{
					key: 'notifications',
					href: `${base}/notifications`,
					title: 'Notifications',
					detail: 'Action-needed email reminders and weekly digest delivery',
					icon: 'bell',
					pills: [
						s.notifications.enabled
							? { text: 'On', tone: 'approved' as const }
							: { text: 'Off', tone: 'muted' as const }
					],
					show: s.can.notifications
				},
				{
					key: 'email-history',
					href: `${base}/email-history`,
					title: 'Email history',
					detail: 'Delivery log and previews for reminders and weekly digests',
					icon: 'mail',
					pills: [
						...(data.emailCounts.failed > 0 ? [{ text: `${data.emailCounts.failed} failed`, tone: 'danger' as const }] : []),
						{
							text: `${data.emailCounts.sent} sent`,
							tone: data.emailCounts.sent > 0 ? ('info' as const) : ('muted' as const)
						}
					],
					show: s.can.emailHistory
				},
				{
					key: 'ai-clients',
					href: `${base}/ai-clients`,
					title: 'AI clients',
					detail: 'Connect Claude, Cursor, or Zed via MCP with scoped access',
					icon: 'plug',
					pills: [
						data.aiClientsCount > 0
							? { text: `${data.aiClientsCount} connected`, tone: 'approved' as const }
							: { text: 'MCP ready', tone: 'info' as const }
					],
					show: s.can.aiClients
				}
			] satisfies Array<IndexRow & { show: boolean }>
		).filter((row) => row.show)
	);
</script>

<svelte:head>
	<title>Settings · {data.shell.org.name}</title>
</svelte:head>

<OrgShell {...data.shell} active="settings">
	<SettingsHeader
		title="Settings"
		icon="settings"
		subtitle="Manage pockets, permissions, notifications, and integrations for {data.shell.org.name}"
		current="overview"
		can={s.can}
		slug={slug}
	/>

	{#if s.msg}<Notice tone="success">{s.msg}</Notice>{/if}

	{#if showAiCallout}
		<div class="ai-callout" role="region" aria-label="AI assistants">
			<span class="ai-callout__icon" aria-hidden="true">
				<SettingsIcon name="plug" size={16} />
			</span>
			<p class="ai-callout__text">
				<span>PocketTrail works with AI assistants</span>
				<span class="ai-callout__sep" aria-hidden="true">—</span>
				<a class="ai-callout__link" href="{base}/ai-clients">See AI clients</a>
			</p>
			<form
				method="POST"
				action="?/dismissMcp"
				class="ai-callout__dismiss-form"
				use:enhance={() => {
					aiDismissed = true;
					return async ({ update }) => {
						await update({ reset: false });
					};
				}}
			>
				<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
				<button type="submit" class="ai-callout__close" aria-label="Dismiss AI assistants notice">
					<Icon name="close" size={14} />
				</button>
			</form>
		</div>
	{/if}

	<div class="stack">
		<nav class="panel" aria-label="Settings status">
			<ul class="rows rows--link settings-index">
				{#each rows as row (row.key)}
					<li>
						<a href={row.href} class="settings-index__link">
							<span class="settings-index__icon" aria-hidden="true">
								<SettingsIcon name={row.icon} size={18} />
							</span>
							<span class="rows__main">
								<strong>{row.title}</strong>
								<span class="rows__sub">{row.detail}</span>
							</span>
							<span class="settings-index__meta">
								{#each row.pills as pill (pill.text)}
									<span class="status-pill status-pill--{pill.tone}">{pill.text}</span>
								{/each}
								<Icon name="chevron" size={16} class="tail" />
							</span>
						</a>
					</li>
				{/each}
			</ul>
		</nav>

		<section class="panel workspace-card" aria-label="Workspace details">
			<div class="workspace-card__inner">
				<OrgAvatar name={data.shell.org.name} logoUrl={data.shell.org.logoUrl} size={36} />
				<div class="rows__main">
					<strong>{data.shell.org.name}</strong>
					<span class="rows__sub">
						Currency: IDR (Rp) · Timezone: Asia/Jakarta (WIB){#if data.shell.org.synthetic} · Synthetic demo workspace{/if}
					</span>
				</div>
			</div>
		</section>

		{#if s.can.members}
			<section class="panel" aria-labelledby="audit-heading" id="audit">
				<div class="panel__head"><Icon name="history" size={16} /><h2 id="audit-heading">Audit trail</h2></div>
				{#if s.auditEvents.length === 0}
					<Empty icon="history" title="No events yet" inline />
				{:else}
					<ul class="rows">
						{#each s.auditEvents as event (event.id)}
							<li>
								<div class="rows__main">
									<strong>{event.actionLabel}</strong>
									<span class="rows__sub">{event.actorName ?? 'Unknown'} · {event.targetLabel} · {event.outcomeLabel}</span>
								</div>
								<span class="count">{event.createdAtLabel}</span>
							</li>
						{/each}
					</ul>
				{/if}
			</section>
			{#if s.auditPage > 1 || s.auditHasMore}
				<nav class="pager" aria-label="Audit pages">
					{#if s.auditPage > 1}
						<a class="btn" href="{base}?page={s.auditPage - 1}#audit"><Icon name="back" size={16} />Newer</a>
					{/if}
					{#if s.auditHasMore}
						<a class="btn" href="{base}?page={s.auditPage + 1}#audit">Older<Icon name="next" size={16} /></a>
					{/if}
				</nav>
			{/if}
		{/if}
	</div>
</OrgShell>

<style>
	.ai-callout {
		display: flex;
		align-items: center;
		gap: 10px;
		margin: 0 0 16px;
		padding: 8px 10px 8px 14px;
		border: 1px solid #d5e5f0;
		border-radius: var(--radius-control);
		background: var(--info-bg);
		color: var(--info-text);
		font-size: 13px;
		line-height: 1.4;
	}

	.ai-callout__icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: none;
	}

	.ai-callout__text {
		margin: 0;
		flex: 1;
		min-width: 0;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 6px;
	}

	.ai-callout__sep {
		opacity: 0.7;
	}

	.ai-callout__link {
		color: var(--info-text);
		font-weight: 600;
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	.ai-callout__link:hover {
		color: var(--text);
	}

	.ai-callout__dismiss-form {
		flex: none;
		display: inline-flex;
	}

	.ai-callout__close {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 32px;
		height: 32px;
		border: 0;
		border-radius: var(--radius-control);
		background: transparent;
		color: var(--info-text);
		cursor: pointer;
		transition: background-color 120ms;
	}

	.ai-callout__close:hover {
		background: rgb(49 92 120 / 0.12);
	}

	.settings-index__link {
		min-height: 64px;
		padding: 14px 16px;
	}

	.settings-index__icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 36px;
		height: 36px;
		border-radius: 8px;
		background: var(--surface-2);
		color: var(--text);
		flex: none;
	}

	.settings-index__meta {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		margin-left: auto;
		flex: none;
	}

	.status-pill {
		display: inline-flex;
		align-items: center;
		padding: 3px 10px;
		border-radius: 999px;
		font-size: 12px;
		font-weight: 600;
		line-height: 1.3;
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}

	.status-pill--neutral {
		background: var(--neutral-bg);
		color: var(--text-secondary);
	}

	.status-pill--muted {
		background: var(--neutral-bg);
		color: var(--text-secondary);
	}

	.status-pill--approved {
		background: var(--success-bg);
		color: var(--success);
	}

	.status-pill--needs {
		background: var(--attention-bg);
		color: var(--attention-text);
	}

	.status-pill--review {
		background: var(--warning-bg);
		color: var(--warning-text);
	}

	.status-pill--info {
		background: var(--info-bg);
		color: var(--info-text);
	}

	.status-pill--danger {
		background: var(--danger-bg);
		color: var(--danger);
	}

	.workspace-card__inner {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 14px 16px;
	}

	@media (max-width: 640px) {
		.ai-callout__close {
			width: 44px;
			height: 44px;
		}

		.settings-index__link {
			padding: 12px 14px;
			gap: 10px;
		}

		.settings-index__meta {
			gap: 6px;
		}
	}
</style>
