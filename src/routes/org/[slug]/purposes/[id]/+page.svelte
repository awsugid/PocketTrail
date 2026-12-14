<script lang="ts">
	import MemberPicker from '#lib/components/MemberPicker.svelte';
			import { Checkbox } from '#lib/components/ui/checkbox/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Textarea } from '#lib/components/ui/textarea/index.ts';
	import { Button, buttonVariants } from '#lib/components/ui/button/index.ts';
	import Icon, { type IconName } from '#lib/components/Icon.svelte';
	import MarkdownView from '#lib/components/MarkdownView.svelte';
		import { mentionNameMap } from '#lib/mentions.ts';
	import EvidenceGallery from '#lib/components/EvidenceGallery.svelte';
	import PurposeClaimPanel from '#lib/components/claims/PurposeClaimPanel.svelte';
	import { page } from '$app/state';
	import Notice from '#lib/components/Notice.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import DiscussionPanel from '#lib/components/DiscussionPanel.svelte';
	import RichComposer from '#lib/components/RichComposer.svelte';
	import { submit, unsavedGuard } from '#lib/forms.ts';
	import { fmtDate, fmtMoment, fmtTs } from '#lib/fmt.ts';
	import Select from '#lib/components/ui/FormSelect.svelte';
	import * as m from '#lib/paraglide/messages.js';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form?: ActionData } = $props();

	const purpose = $derived(data.purpose);
	const statusText = (tone: string, ready: boolean) => tone === 'approved' ? m.purpose_detail_status_approved() : tone === 'changes' ? m.purpose_detail_status_changes() : tone === 'review' ? m.purpose_detail_status_review() : ready ? m.purpose_detail_status_ready() : m.purpose_detail_status_needs();
	const reviewText = (state: string, ready: boolean) => {
		switch (state) {
			case 'pending_review': return m.purpose_detail_status_review();
			case 'no_eligible_reviewer': return m.purpose_detail_review_no_reviewer();
			case 'approved': return m.purpose_detail_status_approved();
			case 'changes_requested': return m.purpose_detail_status_changes();
			case 'unknown': return m.purpose_detail_review_unknown();
			default: return ready ? m.purpose_detail_status_ready() : m.purpose_detail_status_needs();
		}
	};
	// The shared service labels history entries in English (MCP shares it); show them in the page language.
	const auditText: Record<string, () => string> = {
		'Purpose created': m.purpose_detail_audit_created,
		'Notes updated': m.purpose_detail_audit_notes,
		'Document attached': m.purpose_detail_audit_document,
		'Responsibility changed': m.purpose_detail_audit_responsibility,
		'Submitted for review': m.purpose_detail_audit_submitted,
		'Approved': m.purpose_detail_status_approved,
		'Expense approved': m.purpose_detail_audit_expense_approved,
		'Expense changes requested': m.purpose_detail_audit_expense_changes,
		'Changes requested': m.purpose_detail_status_changes,
		'Reopened for review': m.purpose_detail_audit_reopened
	};
	const tabLabel = (item: string) => item === 'documentation' ? m.purpose_detail_tab_documentation() : item === 'transactions' ? m.purpose_detail_tab_transactions({ count: purpose.allocations.length }) : m.purpose_detail_tab_history({ count: purpose.audit.length });
	const base = $derived(`/org/${data.shell.org.slug}/purposes`);
	const statusIcons: Record<string, IconName> = { needs: 'alert', review: 'history', approved: 'check', changes: 'close' };

	const initialResponsibles = () => purpose.responsibles.map(member => String(member.id));
	let responsible = $state<string[]>(initialResponsibles());
	let seeded: number | undefined;
	let assigning = $state(false);
	let projectChoice = $state('');
	$effect(() => { projectChoice = data.project ? String(data.project.id) : ''; });
	const returnTxn = $derived(purpose.allocations[0]);
	const tabs = ['documentation', 'transactions', 'history'] as const;
	const tab = $derived(tabs.find((item) => item === page.url.searchParams.get('tab')) ?? 'documentation');
	// Seed the picker from the loaded purpose, and re-seed when an
	// action reload hands back a fresh revision.
	$effect(() => {
		if (purpose.revision !== seeded) {
			responsible = purpose.responsibles.map((member) => String(member.id));
			seeded = purpose.revision;
		}
	});
	const chatOpen = $derived(page.url.searchParams.get('chat') === '1' || page.url.searchParams.get('tab') === 'discussion');
	function sectionHref(nextTab: string | null = null, open = chatOpen) {
		const url = new URL(page.url.href);
		if (nextTab) url.searchParams.set('tab', nextTab);
		else if (url.searchParams.get('tab') === 'discussion') url.searchParams.delete('tab');
		if (open) url.searchParams.set('chat', '1');
		else url.searchParams.delete('chat');
		return url.pathname + url.search + url.hash;
	}

</script>

<svelte:head>
	<title>{purpose.name} · {data.shell.org.name}</title>
</svelte:head>

<OrgShell {...data.shell} active="purposes">
	<div class="detail-workspace">
		<div class="purpose-main">
	<div class="purpose-header"><PageHead title={purpose.name} back={{ href: base, label: m.nav_purposes() }}>
		{#snippet actions()}
			<p class="amount-total" class:amount--in={purpose.kind === 'income'}>{purpose.totalLabel}</p><Button href={sectionHref(null, true)} variant="outline" data-discussion-trigger aria-label={m.purpose_detail_discussion_aria({ count: purpose.messages.length })}><Icon name="comment" size={16} />{m.purpose_detail_discussion({ count: purpose.messages.length })}</Button>
		{/snippet}
		{#snippet meta()}
			<span class="badge badge--muted">{purpose.kind === 'income' ? m.projects_kind_income() : m.projects_kind_expense()}</span>
			<span class="badge badge--{purpose.statusTone}">
				<Icon name={statusIcons[purpose.statusTone] ?? 'info'} size={12} />{statusText(purpose.statusTone, purpose.ready)}
			</span>
			{#if purpose.responsibles.length > 0}
				<span>{purpose.responsibles.map((member) => member.name).join(', ')}</span>
			{/if}
			<span data-purpose-project>{m.projects_label()}: {#if data.project}<a class="chip project-chip" href="/org/{data.shell.org.slug}/projects/{data.project.id}">{data.project.name}</a>{:else}{m.projects_purpose_none()}{/if}</span>
		{/snippet}
	</PageHead></div>
 <p class="linked-transactions">{purpose.allocations.length === 1 ? m.purpose_detail_linked_one() : m.purpose_detail_linked_other()} {#each purpose.allocations as allocation, index}{#if index > 0} · {/if}<a href={allocation.url}>{allocation.counterparty}</a>{:else}<span class="muted">{m.purpose_detail_linked_none()}</span>{/each}</p>
 {#if data.claim}<PurposeClaimPanel claim={data.claim} />{/if}
 <div>

		<div class="header-actions">
		{#if purpose.can.assign}<Button href="?assign=1" variant="outline" aria-expanded={assigning || page.url.searchParams.get('assign') === '1'} onclick={(event: MouseEvent) => { event.preventDefault(); assigning = !assigning; }}>{m.purpose_detail_change_responsible()}</Button>{/if}

</div>
		{#if !purpose.ready}<Notice tone="warning">{purpose.kind === 'expense' ? m.purpose_detail_needed_expense() : m.purpose_detail_needed_income()}</Notice>{/if}

	{#if data.msg}
		<Notice tone="success">{data.msg}</Notice>
	{/if}
	{#if data.projectSaved}<Notice tone="success">{m.projects_purpose_saved()}</Notice>{/if}
	{#if form && 'error' in form && form.error}<Notice tone="danger">{form.error}</Notice>{/if}
	{#if data.canManageProjects}
		<form method="POST" action="?/project" class="form form--inline purpose-project" use:submit>
			<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
			<div class="field"><Label for="purpose-project">{m.projects_label()}</Label>
				<Select id="purpose-project" name="project_id" placeholder={m.projects_purpose_none()} items={[{ value: '', label: m.projects_purpose_none() }, ...data.projectChoices.map((p) => ({ value: String(p.id), label: p.name }))]} bind:value={projectChoice} /></div>
			<Button class="" type="submit" variant="outline">{m.projects_purpose_save()}</Button>
		</form>
	{/if}

		{#if (assigning || page.url.searchParams.get('assign') === '1') && purpose.can.assign}<div class="panel assignment"><form method="POST" action="?/responsibles" class="form" use:submit use:unsavedGuard>
							<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
							<input type="hidden" name="revision" value={purpose.revision} />
							<div class="field">
															<Label for="purpose-responsibles">{m.purpose_detail_responsibles_label()} <span class="req" aria-hidden="true">*</span></Label>
															<MemberPicker id="purpose-responsibles" name="responsible_id[]" members={purpose.members}
																multiple placeholder={m.purpose_detail_responsibles_placeholder()} bind:value={responsible} />
														</div>
							<div class="field">
								<Label for="responsible-justification">
									{m.purpose_detail_justification_label()} <span class="req" aria-hidden="true">*</span>
									<span class="muted"> — {m.purpose_detail_justification_hint()}</span>
								</Label>
								<RichComposer
									id="responsible-justification"
									name="justification"
									label={m.purpose_detail_justification_composer()}
									rows={2}
									required
									maxlength={4000}
									placeholder={m.purpose_detail_justification_placeholder()}
									members={purpose.members}
								/>
							</div>
							<div class="form-actions">
								<Button class="" type="submit" variant="default"><Icon name="check" size={16} />{m.purpose_detail_save_responsibility()}</Button>
							</div>
						</form></div>{/if}
		{#if purpose.kind === 'expense'}<div class="review-area">
 <p class="muted">{m.purpose_detail_review_line()}</p>
 <ul class="rows">{#each purpose.expenseReviews as entry}<li><a href="/org/{data.shell.org.slug}/transactions/{entry.transactionId}">{purpose.allocations.find(a => a.txnId === entry.transactionId)?.counterparty ?? m.purpose_detail_transaction_fallback()} · {reviewText(entry.review.state, purpose.ready)}</a></li>{/each}</ul>
 {#if data.exemption}
							<div class="stack">
								<p><span class="badge badge--muted"><Icon name="history" size={12} />{m.purpose_detail_exemption_badge()}</span></p>
								<p class="muted">{m.purpose_detail_exemption_excluded()}</p>
								<dl class="historical-facts"><dt>{m.purpose_detail_sheet_reference()}</dt><dd>{data.exemption.source_reference}</dd><dt>{m.purpose_detail_reason()}</dt><dd>{data.exemption.reason}</dd></dl>
								{#if data.historicalAdmin}<form method="POST" action="?/revokeExemption" use:submit={{ confirm: m.purpose_detail_exemption_remove_confirm(), confirmLabel: m.purpose_detail_exemption_remove() }}><input type="hidden" name="csrf_token" value={data.shell.csrfToken} /><Button class="" type="submit" variant="destructive" size="sm">{m.purpose_detail_exemption_remove()}</Button></form>{/if}
							</div>
						{/if}
						
 {#if data.historicalAdmin && !data.exemption}
							<details class="fold historical" open={!!form?.historicalError}>
								<summary>{m.purpose_detail_mark_historical()}</summary>
								<form method="POST" action="?/exempt" class="form historical-form" use:submit>
									<p class="hint">{m.purpose_detail_historical_hint()}</p>
									{#if form?.historicalError}<div role="alert"><Notice tone="warning">{form.historicalError}</Notice></div>{/if}
									<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
									<input type="hidden" name="revision" value={purpose.revision} />
									<div class="field"><Label for="historical-source">{m.purpose_detail_sheet_reference()} <span class="req" aria-hidden="true">*</span></Label><Input class="" id="historical-source" name="source_reference" required maxlength={2000} placeholder={m.purpose_detail_sheet_placeholder()} value={form?.source ?? ''} /></div>
									<div class="field"><Label for="historical-reason">{m.purpose_detail_historical_reason_label()} <span class="req" aria-hidden="true">*</span></Label><Textarea class="" id="historical-reason" name="reason" required maxlength={2000} rows={3} value={form?.reason ?? ''}></Textarea></div>
									<Label class="check historical-confirm" for="historical-confirm"><Checkbox id="historical-confirm" name="confirmed" value="yes" required /><span>{m.purpose_detail_historical_verified()}</span></Label>
									<div class="form-actions"><Button class="" type="submit" variant="outline"><Icon name="history" size={16} />{m.purpose_detail_historical_save()}</Button></div>
								</form>
							</details>
						{/if}
 </div>{/if}
	</div>
	<div class="stack detail-content">
		<nav class="purpose-tabs" aria-label={m.purpose_detail_tabs_label()}>{#each tabs as item}<a href={sectionHref(item)} data-sveltekit-noscroll data-sveltekit-replacestate aria-current={tab === item ? 'page' : undefined}>{tabLabel(item)}</a>{/each}</nav>

			{#if tab === 'transactions'}<section class="panel" aria-labelledby="allocations-heading">
				<div class="panel__head">
					<Icon name="ledger" size={16} />
					<h2 id="allocations-heading">{m.purpose_detail_transactions_heading()}</h2>
					<span class="count">{purpose.allocations.length}</span>
				</div>
				{#if purpose.allocations.length > 0}
					<ul class="rows rows--link">
						{#each purpose.allocations as allocation (allocation.txnId)}
							<li>
								<a href={allocation.url}>
									<span class="lead">
										<span class="rows__main">
											<strong>{allocation.counterparty}</strong>
											<span class="rows__sub">
												{fmtDate(allocation.date)}{allocation.time ? ` · ${allocation.time}` : ''} · {allocation.pocketName}
												{#if allocation.bankId} · <span class="mono">{allocation.bankId}</span>{/if}
											</span>
											<span class="rows__sub">
												{allocation.overrideName ? m.purpose_detail_handled_by({ name: allocation.overrideName }) : m.purpose_detail_responsible_names({ names: allocation.effectiveNames.join(', ') })}
											</span>
										</span>
									</span>
									<span class="tail">
										<span class="cell--nowrap" class:amount--in={allocation.isIncome}>{allocation.amountLabel}</span>
									</span>
								</a>
							</li>
						{/each}
					</ul>
				{:else}
					<div class="panel__body">
						<p class="muted">{m.purpose_detail_no_transactions()}</p>
					</div>
				{/if}
			</section>

			{/if}{#if tab === 'documentation'}<section class="panel" aria-labelledby="notes-heading">
				<div class="panel__head">
					<Icon name="comment" size={16} />
					<h2 id="notes-heading">{m.purpose_detail_tab_documentation()}</h2>
					{#if purpose.status === 'approved' && purpose.can.editNotes}
						<span class="badge badge--changes">{m.purpose_detail_editing_reopens()}</span>
					{/if}
				</div>
				<div class="panel__body stack"><h3>{m.purpose_detail_evidence()}</h3><EvidenceGallery items={purpose.evidence} emptyText={m.purpose_detail_no_documents()} />{#if purpose.can.upload}<details><summary class={buttonVariants({ variant: 'outline' })}>{m.purpose_detail_upload()}</summary><form method="POST" action="?/evidence" enctype="multipart/form-data" class="form gap-top" use:submit={{ reset: true }}><input type="hidden" name="csrf_token" value={data.shell.csrfToken} /><input type="hidden" name="revision" value={purpose.revision} /><div class="field"><Label for="evidence-file">{m.purpose_detail_upload_file()}</Label><Input id="evidence-file" name="file" type="file" accept="application/pdf,image/png,image/jpeg" required /></div><div class="field"><Label for="evidence-note">{m.purpose_detail_upload_note()}</Label><Input id="evidence-note" name="note" maxlength={2000} /></div><div class="form-actions"><Button type="submit" variant="outline">{m.purpose_detail_upload_submit()}</Button></div></form></details>{/if}<h3>{m.purpose_detail_notes()}</h3>
					{#if purpose.notes.trim() !== ''}
						<MarkdownView source={purpose.notes} mentionNames={mentionNameMap(purpose.members)} />
					{:else}
						<p class="muted">{purpose.kind === 'expense' ? m.purpose_detail_notes_empty_expense() : m.purpose_detail_notes_empty_income()}</p>
					{/if}
					{#if purpose.can.editNotes}
						<details open={page.url.searchParams.get('edit') === 'notes'}><summary class={buttonVariants({ variant: 'outline' })}>{m.purpose_detail_edit_notes()}</summary><form method="POST" action="?/notes" class="form" use:submit use:unsavedGuard>
							<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
							<input type="hidden" name="revision" value={purpose.revision} />{#if returnTxn}<input type="hidden" name="return_transaction_id" value={returnTxn.txnId} />{/if}
							<RichComposer
								id="purpose-notes"
								name="notes"
								label={m.purpose_detail_notes_composer()}
								initial={purpose.notes}
								rows={5}
								placeholder={m.purpose_detail_notes_placeholder()}
								members={purpose.members}
								hint={m.purpose_detail_notes_hint()}
							/>
							<div class="form-actions">
								<Button class="" type="submit" variant="default"><Icon name="check" size={16} />{returnTxn ? m.purpose_detail_notes_save_return({ name: returnTxn.counterparty }) : m.purpose_detail_notes_save()}</Button>
							</div>
						</form></details>
					{/if}
				</div>
			</section>

			{/if}

			{#if tab === 'history' && purpose.audit.length > 0}
				<section class="panel" aria-labelledby="history-heading">
					<div class="panel__head">
						<Icon name="history" size={16} />
						<h2 id="history-heading">{m.purpose_detail_history_heading()}</h2>
						<span class="count">{purpose.audit.length}</span>
					</div>
					<div class="panel__body">
						<ol class="timeline">
							{#each purpose.audit as entry, index (index)}
								<li>
									<p>
										<strong>{entry.authorName}</strong>
										<span class="muted"> · {auditText[entry.actionLabel]?.() ?? entry.actionLabel} · {fmtTs(entry.createdAt)}</span>
									</p>
									{#if entry.detail !== ''}
										<p class="rows__sub">{entry.detail}</p>
									{/if}
								</li>
							{/each}
						</ol>
					</div>
				</section>
			{/if}
		<section class="purpose-info panel" aria-label={m.purpose_detail_info_label()}><h2>{m.purpose_detail_info_heading()}</h2><dl><dt>{m.purpose_detail_info_created()}</dt><dd>{m.purpose_detail_info_created_by({ when: fmtMoment(purpose.createdAt), name: purpose.creatorName })}</dd><dt>{m.purpose_detail_info_updated()}</dt><dd>{fmtMoment(purpose.updatedAt)}</dd>{#if purpose.sourceSplit}<dt>{m.purpose_detail_info_source_split()}</dt><dd><a href={purpose.sourceSplit.url}>{purpose.sourceSplit.label} (#{purpose.sourceSplit.id})</a></dd>{/if}{#if purpose.suppressed}<dt>{m.purpose_detail_info_suppression()}</dt><dd>{m.purpose_detail_info_suppressed_by({ name: purpose.suppressedByName ?? m.purpose_detail_unknown(), when: purpose.suppressedAt ? fmtMoment(purpose.suppressedAt) : m.purpose_detail_unknown_date() })}<br />{purpose.suppressedReason}</dd>{/if}</dl></section></div>
		</div>
		<DiscussionPanel showTrigger={false} members={purpose.members} open={chatOpen} openHref={sectionHref(null, true)} closeHref={sectionHref(null, false)} messages={purpose.messages.map(msg => ({ ...msg, author: msg.authorHandle, body: msg.bodyMd }))}>
			{#snippet composer()}
				{#if purpose.can.comment}
					<form method="POST" action="?/message" use:submit={{ reset: true }}>
						<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
						<RichComposer id="discussion-message" name="body" label={m.purpose_detail_discussion_message()} variant="compact" required placeholder={m.purpose_detail_discussion_placeholder()} members={purpose.members} />
					</form>
				{/if}
			{/snippet}
		</DiscussionPanel>
</div>
</OrgShell>

<style>
	.historical { border-top: 1px solid var(--border); padding-top: 16px; }
	.historical-form { margin-top: 16px; max-width: 560px; }
	.historical-confirm { align-items: flex-start; line-height: 1.5; }
	
	.historical-confirm span, .historical-facts dd { min-width: 0; overflow-wrap: anywhere; }
	.historical-facts { display: grid; gap: 4px; margin: 0; }
	.historical-facts dt { font-weight: 600; }
	.historical-facts dd { margin: 0 0 8px; }

	.purpose-header { position: sticky; top: var(--topbar-h); z-index: 3; background: var(--bg); padding: 4px 0; border-bottom: 1px solid var(--border); }
	.header-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
	.assignment, .review-area { max-width: 640px; margin-top: 12px; }
	.assignment { padding: 16px; }
	.purpose-tabs { display: flex; overflow-x: auto; white-space: nowrap; gap: 16px; padding: 4px 0; }
	.purpose-tabs a { padding: 8px 4px; border-bottom: 2px solid transparent; }
	.purpose-tabs a[aria-current="page"] { border-color: var(--accent); font-weight: 650; }
	.purpose-info { padding: 16px; overflow-wrap: anywhere; }
	.purpose-info h2 { font-size: 16px; margin: 0 0 12px; }
	.purpose-info dl { margin: 0; }
	.purpose-info dt { color: var(--text-secondary); margin-top: 12px; }
	.purpose-info dd { margin: 2px 0 0; }

	.purpose-main { min-width: 0; }
	.project-chip { min-height: 24px; padding: 0 8px; font-size: 12px; vertical-align: middle; }
	.purpose-project { align-items: flex-end; gap: 12px; margin-top: 12px; flex-wrap: wrap; }
	.purpose-project .field { display: grid; gap: 6px; min-width: min(100%, 260px); }
	.purpose-info dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 8px 16px; }
	.purpose-info dt, .purpose-info dd { margin: 0; }
	.detail-content { gap: 12px; }
	.detail-workspace { padding-bottom: calc(88px + env(safe-area-inset-bottom)); }
	.detail-workspace :global(.page-head) { margin-bottom: 8px; gap: 4px 12px; }
	.detail-workspace :global(.panel__head), .detail-workspace :global(.panel__body) { padding: 10px 12px; }
	.detail-workspace :global(td), .detail-workspace :global(th) { padding-block: 8px; }
	.detail-workspace :global(.empty) { padding: 12px; }
</style>
