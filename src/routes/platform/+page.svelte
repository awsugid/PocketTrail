<script lang="ts">
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Checkbox } from '#lib/components/ui/checkbox/index.ts';
	import AccountShell from '#lib/components/AccountShell.svelte';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import { fmtMoment, fmtTsOrDash as fmtTs } from '#lib/fmt.ts';
	import { guard } from '#lib/forms.ts';
	import * as m from '#lib/paraglide/messages.js';
	import { stack } from '#lib/table.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const p = $derived(data.platform);

	// Permission wording on this page is Bahasa; the audit trail's action and target wording stays English on purpose (docs/i18n.md).
	const permissionText: Record<string, () => string> = {
		ExplainOwnActions: m.platform_perm_explain_own_actions,
		ViewTransactions: m.platform_perm_view_transactions,
		CommentTransactions: m.platform_perm_comment_transactions,
		DocumentTransactions: m.platform_perm_document_transactions,
		ManagePurposes: m.platform_perm_manage_purposes,
		ManageProjects: m.platform_perm_manage_projects,
		ApproveTransactions: m.platform_perm_approve_transactions,
		ImportStatements: m.platform_perm_import_statements,
		ManageRoles: m.platform_perm_manage_roles,
		ManageMembers: m.platform_perm_manage_members,
		ManageNotifications: m.platform_perm_manage_notifications,
		ViewEmailHistory: m.platform_perm_view_email_history,
		SuppressNotifications: m.platform_perm_suppress_notifications,
		UpdateStock: m.platform_perm_update_stock
	};
	const permissionLabel = (id: string, fallback: string) => (permissionText[id] ?? (() => fallback))();
	const outcomeText: Record<string, () => string> = {
		committed: m.platform_outcome_done,
		denied: m.platform_outcome_denied,
		failed: m.platform_outcome_failed,
		attempt: m.platform_outcome_attempted,
		attempted: m.platform_outcome_attempted
	};
</script>

<svelte:head>
	<title>{m.platform_tab_title()} · PocketTrail</title>
</svelte:head>

<AccountShell user={data.user} csrfToken={data.csrfToken} wide>
	<PageHead title={m.platform_heading()} icon="platform" />

	<div class="stack">
		<section class="panel" aria-labelledby="accounts-heading">
			<div class="panel__head">
				<Icon name="people" size={16} /><h2 id="accounts-heading">{m.platform_accounts()}</h2>
				<span class="count">{m.platform_range({ from: p.usersFrom, to: p.usersTo, total: p.usersTotal })}</span>
			</div>
			<div class="table-scroll">
				<table class="ledger stack" use:stack>
					<caption class="visually-hidden">{m.platform_accounts_caption()}</caption>
					<thead>
						<tr>
							<th scope="col">{m.platform_col_name()}</th>
							<th scope="col">{m.platform_col_email()}</th>
							<th scope="col">{m.platform_col_access()}</th>
							<th scope="col"><span class="visually-hidden">{m.platform_col_change()}</span></th>
						</tr>
					</thead>
					<tbody>
						{#each p.users as account (account.id)}
							<tr>
								<td class="row-identity">{account.name}</td>
								<td data-label={m.platform_col_email()}>{account.email}</td>
								<td data-label={m.platform_col_access()}>
									<span class="badge badge--{account.admin ? 'info' : 'muted'}">
										{account.admin ? m.platform_role_admin() : m.platform_role_member()}
									</span>
								</td>
								<td class="cell--num">
									{#if account.isSelf}
										<span class="badge badge--muted">{m.platform_you()}</span>
									{:else}
										<form
											method="POST"
											action="/platform/users/admin"
											use:guard={account.admin
												? { confirm: m.platform_revoke_confirm({ name: account.name }), confirmLabel: m.platform_revoke_confirm_label() }
												: { confirm: m.platform_grant_confirm({ name: account.name }), confirmLabel: m.platform_grant_confirm_label() }}
										>
											<input type="hidden" name="csrf_token" value={data.csrfToken} />
											<input type="hidden" name="user_id" value={account.id} />
											<input type="hidden" name="admin" value={account.admin ? 'false' : 'true'} />
											<Button type="submit" variant={account.admin ? 'destructive' : 'outline'} size="sm">
												<Icon name={account.admin ? 'close' : 'plus'} size={16} />
												{account.admin ? m.platform_revoke_admin() : m.platform_make_admin()}
											</Button>
										</form>
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>
		{#if p.usersPrev || p.usersNext}
			<nav class="pager" aria-label={m.platform_pager_accounts()}>
				{#if p.usersPrev}<Button variant="outline" href={p.usersPrev}><Icon name="back" size={16} />{m.platform_prev()}</Button>{/if}
				{#if p.usersNext}<Button variant="outline" href={p.usersNext}>{m.platform_next()}<Icon name="next" size={16} /></Button>{/if}
			</nav>
		{/if}

		<section class="panel" aria-labelledby="templates-heading">
			<div class="panel__head">
				<Icon name="roles" size={16} /><h2 id="templates-heading">{m.platform_templates()}</h2>
				<span class="count">{p.roleTemplates.length}</span>
			</div>
			{#if p.roleTemplates.length === 0}
				<Empty icon="roles" title={m.platform_templates_empty()} inline />
			{:else}
				<ul class="rows">
					{#each p.roleTemplates as template (template.id)}
						<li>
							<div class="rows__main">
								<strong>{template.name}</strong>
								<span class="rows__sub">{template.permissionIds.map((id, index) => permissionLabel(id, template.labels[index] ?? id)).join(' · ') || m.platform_template_no_permissions()}</span>
							</div>
						</li>
					{/each}
				</ul>
			{/if}
			<div class="panel__body panel__body--ruled">
				<form method="POST" action="/platform/role-templates" class="form" use:guard>
					<input type="hidden" name="csrf_token" value={data.csrfToken} />
					<div class="field">
						<Label for="template-name">{m.platform_template_new()} <span class="req" aria-hidden="true">*</span></Label>
						<Input id="template-name" name="name" required maxlength={100} placeholder={m.platform_template_name_placeholder()} />
					</div>
					<fieldset>
						<legend class="visually-hidden">{m.platform_permissions()}</legend>
						<div class="checks">
							{#each p.permissions as permission (permission.id)}
								{@const id = `perm-${permission.id}`}
								<div class="flex items-start gap-2 py-1">
									<Checkbox {id} name="perm" value={permission.id} class="mt-0.5" />
									<Label for={id} class="leading-snug">{permissionLabel(permission.id, permission.label)}</Label>
								</div>
							{/each}
						</div>
					</fieldset>
					<div class="form-actions">
						<Button type="submit"><Icon name="check" size={16} />{m.platform_template_save()}</Button>
					</div>
				</form>
			</div>
		</section>

		<section class="panel" aria-labelledby="orgs-heading">
			<div class="panel__head">
				<Icon name="org" size={16} /><h2 id="orgs-heading">{m.platform_orgs()}</h2>
				<span class="count">{p.organizations.length}</span>
			</div>
			<ul class="rows">
				{#each p.organizations as org (org.slug)}
					<li>
						<div class="rows__main">
							<strong>{org.name}</strong>
							<span class="rows__sub">{m.platform_org_line({ slug: org.slug, when: fmtMoment(org.createdAt) })}</span>
						</div>
						<span class="count">{m.platform_org_members({ count: org.members })}</span>
					</li>
				{/each}
			</ul>
		</section>

		<section class="panel" aria-labelledby="events-heading">
			<div class="panel__head">
				<Icon name="history" size={16} /><h2 id="events-heading">{m.platform_audit()}</h2>
				<span class="count">{m.platform_range({ from: p.eventsFrom, to: p.eventsTo, total: p.eventsTotal })}</span>
			</div>
			{#if p.events.length === 0}
				<Empty icon="history" title={m.platform_events_empty()} inline />
			{:else}
				<div class="table-scroll">
					<table class="ledger stack" use:stack>
						<caption class="visually-hidden">{m.platform_events_caption()}</caption>
						<thead>
							<tr>
								<th scope="col">{m.platform_col_actor()}</th>
								<th scope="col">{m.platform_col_action()}</th>
								<th scope="col">{m.platform_col_target()}</th>
								<th scope="col">{m.platform_col_outcome()}</th>
								<th scope="col">{m.platform_col_when()}</th>
							</tr>
						</thead>
						<tbody>
							{#each p.events as event (event.id)}
								<tr>
									<td data-label={m.platform_col_actor()}>{event.actorName ?? '—'}</td>
									<td data-label={m.platform_col_action()}>{event.actionLabel}</td>
									<td data-label={m.platform_col_target()}>{event.targetLabel}</td>
									<td data-label={m.platform_col_outcome()}>{(outcomeText[event.outcome] ?? (() => event.outcomeLabel))()}</td>
									<td class="cell--nowrap" data-label={m.platform_col_when()}>{fmtTs(event.createdAt)}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</section>
		{#if p.eventsPrev || p.eventsNext}
			<nav class="pager" aria-label={m.platform_pager_events()}>
				{#if p.eventsPrev}<Button variant="outline" href={p.eventsPrev}><Icon name="back" size={16} />{m.platform_prev()}</Button>{/if}
				{#if p.eventsNext}<Button variant="outline" href={p.eventsNext}>{m.platform_next()}<Icon name="next" size={16} /></Button>{/if}
			</nav>
		{/if}
	</div>
</AccountShell>
