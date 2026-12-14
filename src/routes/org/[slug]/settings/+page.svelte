<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import OrgAvatar from '#lib/components/OrgAvatar.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import SettingsHeader from '#lib/components/settings/SettingsHeader.svelte';
	import SettingsIcon, { type SettingsIconName } from '#lib/components/settings/SettingsIcon.svelte';
	import { flashText } from '#lib/components/settings/flash.ts';
	import { submit } from '#lib/forms.ts';
	import * as m from '#lib/paraglide/messages.js';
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
			? m.settings_hub_roles_detail({ names: `${s.roles.slice(0, 4).map((role) => role.name).join(', ')}${s.roles.length > 4 ? ` +${s.roles.length - 4}` : ''}` })
			: m.settings_hub_roles_detail_none()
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
					title: m.settings_nav_organization(),
					detail: m.settings_hub_org_detail(),
					icon: 'org',
					pills: [data.shell.org.logoUrl ? { text: m.settings_hub_pill_logo_set(), tone: 'approved' as const } : { text: m.settings_hub_pill_no_logo(), tone: 'muted' as const }],
					show: s.can.organization
				},
				{
					key: 'pockets',
					href: `${base}/pockets`,
					title: m.settings_nav_pockets(),
					detail: m.settings_hub_pockets_detail(),
					icon: 'pocket',
					pills: [
						...(noOwner > 0 ? [{ text: m.settings_hub_pill_without_owner({ count: noOwner }), tone: 'needs' as const }] : []),
						{ text: s.pockets.length === 1 ? m.settings_hub_pill_pockets_one({ count: 1 }) : m.settings_hub_pill_pockets_other({ count: s.pockets.length }), tone: 'neutral' as const }
					],
					show: true
				},
				{
					key: 'routing',
					href: `${base}/routing`,
					title: m.settings_nav_routing(),
					detail: m.settings_hub_routing_detail({ role: incomeRole ?? m.settings_hub_routing_owners() }),
					icon: 'routing',
					pills: [{ text: s.mappings.length === 1 ? m.settings_hub_pill_rules_one({ count: 1 }) : m.settings_hub_pill_rules_other({ count: s.mappings.length }), tone: 'neutral' as const }],
					show: s.can.mappings || s.can.roles
				},
				{
					key: 'people',
					href: `${base}/people`,
					title: m.settings_nav_people(),
					detail: m.settings_hub_people_detail(),
					icon: 'people',
					pills: [
						...(s.invitations.length > 0 ? [{ text: m.settings_hub_pill_invited({ count: s.invitations.length }), tone: 'review' as const }] : []),
						{ text: m.settings_hub_pill_active({ count: activeMembers }), tone: 'approved' as const }
					],
					show: s.can.members
				},
				{
					key: 'roles',
					href: `${base}/roles`,
					title: m.settings_nav_roles(),
					detail: roleSummary,
					icon: 'shield',
					pills: [{ text: s.roles.length === 1 ? m.settings_hub_pill_roles_one({ count: 1 }) : m.settings_hub_pill_roles_other({ count: s.roles.length }), tone: 'neutral' as const }],
					show: s.can.roles
				},
				{
					key: 'notifications',
					href: `${base}/notifications`,
					title: m.settings_nav_notifications(),
					detail: m.settings_hub_notifications_detail(),
					icon: 'bell',
					pills: [
						s.notifications.enabled
							? { text: m.settings_hub_pill_on(), tone: 'approved' as const }
							: { text: m.settings_hub_pill_off(), tone: 'muted' as const }
					],
					show: s.can.notifications
				},
				{
					key: 'email-history',
					href: `${base}/email-history`,
					title: m.settings_nav_email_history(),
					detail: m.settings_hub_email_history_detail(),
					icon: 'mail',
					pills: [
						...(data.emailCounts.failed > 0 ? [{ text: m.settings_hub_pill_failed({ count: data.emailCounts.failed }), tone: 'danger' as const }] : []),
						{
							text: m.settings_hub_pill_sent({ count: data.emailCounts.sent }),
							tone: data.emailCounts.sent > 0 ? ('info' as const) : ('muted' as const)
						}
					],
					show: s.can.emailHistory
				},
				{
					key: 'ticketing',
					href: `${base}/ticketing`,
					title: m.settings_nav_ticketing(),
					detail: m.ticketing_subtitle(),
					icon: 'plug',
					pills: [
						data.ticketingConnected
							? { text: m.settings_hub_pill_ticketing_connected(), tone: 'approved' as const }
							: { text: m.settings_hub_pill_ticketing_disconnected(), tone: 'muted' as const }
					],
					show: s.can.projects
				},
				{
					key: 'ai-clients',
					href: `${base}/ai-clients`,
					title: m.settings_nav_ai_clients(),
					detail: m.aiclients_subtitle(),
					icon: 'plug',
					pills: [
						data.aiClientsCount > 0
							? { text: m.settings_hub_pill_connected({ count: data.aiClientsCount }), tone: 'approved' as const }
							: { text: m.settings_hub_pill_mcp_ready(), tone: 'info' as const }
					],
					show: s.can.aiClients
				}
			] satisfies Array<IndexRow & { show: boolean }>
		).filter((row) => row.show)
	);
</script>

<svelte:head>
	<title>{m.nav_settings()} · {data.shell.org.name}</title>
</svelte:head>

<OrgShell {...data.shell} active="settings">
	<SettingsHeader
		title={m.nav_settings()}
		icon="settings"
		subtitle={m.settings_hub_subtitle({ org: data.shell.org.name })}
		current="overview"
		can={s.can}
		slug={slug}
	/>

	{#if s.msg}<Notice tone="success">{flashText(s.msg)}</Notice>{/if}

	{#if showAiCallout}
		<div role="region" aria-label={m.settings_hub_ai_region()}>
			<Notice tone="info">
				<div class="ai-callout">
					<p class="ai-callout__text">
						<span>{m.settings_hub_ai_text()}</span>
						<span class="ai-callout__sep" aria-hidden="true">—</span>
						<a class="ai-callout__link" href="{base}/ai-clients">{m.settings_hub_ai_link()}</a>
					</p>
					<form method="POST" action="?/dismissMcp" class="ai-callout__dismiss-form" use:submit onsubmit={() => (aiDismissed = true)}>
						<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
						<Button type="submit" variant="ghost" size="icon-sm" aria-label={m.settings_hub_ai_dismiss()}>
							<Icon name="close" size={14} />
						</Button>
					</form>
				</div>
			</Notice>
		</div>
	{/if}

	<div class="stack">
		<nav class="panel" aria-label={m.settings_hub_status_label()}>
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

		<section class="panel workspace-card" aria-label={m.settings_hub_workspace_label()}>
			<div class="workspace-card__inner">
				<OrgAvatar name={data.shell.org.name} logoUrl={data.shell.org.logoUrl} size={36} />
				<div class="rows__main">
					<strong>{data.shell.org.name}</strong>
					<span class="rows__sub">
						{m.settings_hub_workspace_details()}{#if data.shell.org.synthetic} · {m.settings_hub_workspace_synthetic()}{/if}
					</span>
				</div>
			</div>
		</section>

		{#if s.can.members}
			<section class="panel" aria-labelledby="audit-heading" id="audit">
				<div class="panel__head"><Icon name="history" size={16} /><h2 id="audit-heading">{m.settings_hub_audit_heading()}</h2></div>
				{#if s.auditEvents.length === 0}
					<Empty icon="history" title={m.settings_hub_audit_empty()} inline />
				{:else}
					<ul class="rows">
						{#each s.auditEvents as event (event.id)}
							<li>
								<div class="rows__main">
									<strong>{event.actionLabel}</strong>
									<span class="rows__sub">{event.actorName ?? m.settings_hub_audit_unknown()} · {event.targetLabel} · {event.outcomeLabel}</span>
								</div>
								<span class="count">{event.createdAtLabel}</span>
							</li>
						{/each}
					</ul>
				{/if}
			</section>
			{#if s.auditPage > 1 || s.auditHasMore}
				<nav class="pager" aria-label={m.settings_hub_audit_pages()}>
					{#if s.auditPage > 1}
						<Button variant="outline" href="{base}?page={s.auditPage - 1}#audit"><Icon name="back" size={16} />{m.settings_hub_audit_newer()}</Button>
					{/if}
					{#if s.auditHasMore}
						<Button variant="outline" href="{base}?page={s.auditPage + 1}#audit">{m.settings_hub_audit_older()}<Icon name="next" size={16} /></Button>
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
		justify-content: space-between;
		gap: 10px;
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
		font-weight: 600;
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	.ai-callout__dismiss-form {
		flex: none;
		display: inline-flex;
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
		.settings-index__link {
			padding: 12px 14px;
			gap: 10px;
		}

		.settings-index__meta {
			gap: 6px;
		}
	}
</style>
