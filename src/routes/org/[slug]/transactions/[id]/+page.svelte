<script lang="ts">
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Textarea } from '#lib/components/ui/textarea/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { isPendingReview } from '#lib/review_rules.ts';
	import { effectiveResponsibles } from '#lib/purposes.ts';
	import { fmtDate, fmtMoment, fmtDateTime, parseRupiah, fmtMoney, rupiahInput } from '#lib/fmt.ts';
	import { initials } from '#lib/components/list/helpers.ts';
	import { statusText, toneText } from '#lib/components/list/statusText.ts';
	import PurposePicker from '#lib/components/PurposePicker.svelte';
	import FormSelect from '#lib/components/ui/FormSelect.svelte';
	import MoneyInput from '#lib/components/ui/MoneyInput.svelte';
	import MemberPicker from '#lib/components/MemberPicker.svelte';
	import Icon, { type IconName } from '#lib/components/Icon.svelte';
	import EvidenceGallery from '#lib/components/EvidenceGallery.svelte';
	import OffsetIgnoreDialog from '#lib/components/list/OffsetIgnoreDialog.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import DiscussionPanel from '#lib/components/DiscussionPanel.svelte';
	import RichComposer from '#lib/components/RichComposer.svelte';
	import { enhanced } from '#lib/controls.svelte.ts';
	import { submit, unsavedGuard } from '#lib/forms.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { PageData } from './$types';
	import { page } from '$app/state';

	let { data }: { data: PageData } = $props();
	const slug = $derived(data.shell.org.slug);

	// Shape as well as hue: the same icons as the ledger.
	const statusIcons: Record<string, IconName> = { needs: 'alert', review: 'history', approved: 'check', changes: 'close' };

	const txn = $derived(data.txn);
	const review = $derived(data.review);
	const reviewPending = $derived(isPendingReview(review.state));
	const waitingDays = $derived(Math.max(0, Math.floor((Date.now() - (review.requestedAt ? Date.parse(review.requestedAt) : Date.now())) / 86400000)));
	const blocker = $derived(
		!txn.allocations.length ? m.txn_block_allocate()
		: !txn.allocationTotals?.exact ? m.txn_block_remaining({ amount: txn.allocationTotals?.remainderLabel ?? txn.amountLabel })
		: txn.allocations.some(a => a.effectiveInactive) ? m.txn_block_owner({ name: txn.allocations.find(a => a.effectiveInactive)?.purposeName ?? '' })
		: txn.allocations.some(a => !a.ready) ? m.txn_block_evidence({ name: txn.allocations.find(a => !a.ready)?.purposeName ?? '' })
		: txn.missing.length ? m.txn_block_other() : ''
	);
	const exclusions = $derived({
		responsible_for_purpose: m.txn_excl_purpose(),
		formerly_responsible_for_purpose: m.txn_excl_purpose_former(),
		responsible_for_transaction: m.txn_excl_txn(),
		formerly_responsible_for_transaction: m.txn_excl_txn_former(),
		claimant_of_claim_purpose: m.txn_excl_claim()
	});
	// The request-changes form opens in a dialog; without JavaScript `?changes=1` shows it in the page.
	let requestingChanges = $state(page.url.searchParams.get('changes') === '1');
	let editingIncome = $state(false);
	// Tone and label are derived once on the server (review_rules.ts), shared with the list and MCP.
	const tone = $derived(txn.statusTone);

	interface AllocDraft {
		purpose: string;
		project: string;
		amount: string;
		member: string;
	}

	const draftOf = () => ({
		allocations: txn.allocations.map((allocation) => ({
			purpose: String(allocation.purposeId),
			project: '',
			amount: allocation.amountInput,
			member: allocation.overrideMemberId === null ? '' : String(allocation.overrideMemberId)
		})),
		responsible: txn.responsibleMemberId === null ? '' : String(txn.responsibleMemberId)
	});

	// Seeded at initialisation so the server-rendered form (and a no-JavaScript
	// submit) already carries the saved allocations.
	const initial = draftOf();
	let allocations = $state<AllocDraft[]>(initial.allocations);
	let responsible = $state(initial.responsible);
	let seededRevision: number | null = null;
	let editing = $state(false);
	let ignoreOpen = $state(false);
	let quickPurpose = $state('');
	let quickProject = $state('');

	// Re-seed when the server hands back a new revision (an action reload).
	$effect(() => {
		const first = seededRevision === null;
		const changed = seededRevision !== txn.revision;
		seededRevision = txn.revision;
		if (first || !changed) return;
		const next = draftOf();
		allocations = next.allocations;
		responsible = next.responsible;
		editing = false;
		ignoreOpen = false;
		quickPurpose = '';
		quickProject = '';
	});

	function cancelEdit() {
		const saved = draftOf();
		allocations = saved.allocations;
		responsible = saved.responsible;
		quickPurpose = '';
		quickProject = '';
		editing = false;
	}

	// The change note matters only when the draft differs from what is saved (a new
	// allocation counts); the server still decides whether responsibility changed.
	const showNote = $derived.by(() => {
		if (allocations.length === 0) return true;
		const saved = draftOf();
		if (responsible !== saved.responsible || allocations.length !== saved.allocations.length) return true;
		return allocations.some((row, i) => row.purpose !== saved.allocations[i]?.purpose || row.amount !== saved.allocations[i]?.amount || row.member !== saved.allocations[i]?.member);
	});

	// Mirrors the server's rule (txns/allocations.ts): whose responsibility the draft moves. The
	// effective responsible of a row is its own pick, else its purpose's members, else the expense's.
	const memberName = (id: number) => txn.members.find((member) => member.id === id)?.name ?? m.alloc_former_member();
	const responsibility = $derived.by(() => {
		const savedTxn = txn.responsibleMemberId;
		const draftTxn = responsible === '' ? null : Number(responsible);
		const listOf = (ids: number[]) => ids.map(memberName).join(', ') || m.alloc_nobody();
		if (draftTxn !== savedTxn) {
			return { changed: true, from: savedTxn === null ? m.alloc_nobody() : memberName(savedTxn), to: draftTxn === null ? m.alloc_nobody() : memberName(draftTxn) };
		}
		const before = new Map<string, number[]>(txn.allocations.map((a) => [`p${a.purposeId}`, effectiveResponsibles(a.overrideMemberId, data.purposeResponsibleIds[a.purposeId] ?? [], savedTxn)]));
		const rows = allocations.length === 0 ? (quickPurpose ? [{ purpose: quickPurpose, amount: '', member: '' }] : []) : allocations.filter((row) => row.purpose !== '' || row.amount.trim() !== '');
		const after = new Map<string, number[]>();
		for (const row of rows) {
			const numeric = /^\d+$/.test(row.purpose);
			after.set(numeric ? `p${row.purpose}` : `n:${row.purpose.toLowerCase()}`, effectiveResponsibles(row.member === '' ? null : Number(row.member), numeric ? (data.purposeResponsibleIds[Number(row.purpose)] ?? []) : [], draftTxn));
		}
		const removed = new Set<number>();
		const added = new Set<number>();
		for (const key of new Set([...before.keys(), ...after.keys()])) {
			const was = before.get(key) ?? [];
			const now = after.get(key) ?? [];
			for (const id of was) if (!now.includes(id)) removed.add(id);
			for (const id of now) if (!was.includes(id)) added.add(id);
		}
		return { changed: removed.size + added.size > 0, from: listOf([...removed]), to: listOf([...added]) };
	});

	// The hint follows the draft being typed, not the saved allocations.
	const bankAbs = $derived(Math.abs(txn.amountMinor));
	const draftTotal = $derived.by(() => {
		let total = 0;
		for (const row of allocations) {
			if (row.purpose.trim() === '' && row.amount.trim() === '') continue;
			const minor = parseRupiah(row.amount);
			if (minor === null) return null;
			total += minor;
		}
		return total;
	});

	function addAllocation() {
		allocations = [...allocations, { purpose: '', project: '', amount: '', member: '' }];
	}
	function removeAllocation(index: number) {
		if (allocations.length <= 1) {
			allocations = [{ purpose: '', project: '', amount: '', member: '' }];
			return;
		}
		allocations = allocations.filter((_, i) => i !== index);
	}

	const inheritedName = $derived(txn.members.find((member) => String(member.id) === responsible)?.name);
	const inheritLabel = $derived(txn.isIncome ? m.alloc_not_overridden() : inheritedName ? m.alloc_inherit_named({ name: inheritedName }) : m.alloc_inherit());
	const tabs = ['allocations', 'notes', 'history'] as const;
	const tabLabels = $derived({ allocations: m.txn_tab_allocations(), notes: m.txn_tab_notes(), history: m.txn_tab_history() });
	const tab = $derived(tabs.find(item => item === page.url.searchParams.get('tab')) ?? 'allocations');
	const pickerPurposes = $derived(txn.purposes.map((purpose) => ({ id: purpose.id, name: purpose.name, projectName: data.projectOfPurpose[purpose.id]?.name ?? null })));
	const kindText = $derived(txn.isIncome ? m.filter_type_income() : m.filter_type_expense());
	const chatOpen = $derived(page.url.searchParams.get('chat') === '1' || page.url.searchParams.get('tab') === 'discussion');
	function sectionHref(nextTab: string | null = null, open = chatOpen) {
		const url = new URL(page.url.href);
		if (nextTab) url.searchParams.set('tab', nextTab);
		else if (url.searchParams.get('tab') === 'discussion') url.searchParams.delete('tab');
		if (open) url.searchParams.set('chat', '1');
		else url.searchParams.delete('chat');
		return url.pathname + url.search + url.hash;
	}
	const changesHref = $derived(sectionHref(null, false) + (sectionHref(null, false).includes('?') ? '&' : '?') + 'changes=1');
</script>

<svelte:head>
	<title>{txn.counterpartyDisplay.name} · {data.shell.org.name}</title>
</svelte:head>

{#snippet changesForm()}
	<form method="POST" action="?/requestExpenseChanges" class="form" use:submit>
		<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
		<input type="hidden" name="request_revision" value={review.revision} />
		<div class="field">
			<Label for="review-note">{m.txn_changes_label()} <span class="req" aria-hidden="true">*</span></Label>
			<Textarea id="review-note" name="note" required maxlength={8000} rows={4} />
		</div>
		<div class="form-actions"><Button type="submit">{m.txn_changes_send()}</Button></div>
	</form>
{/snippet}

<OrgShell {...data.shell} active="transactions">
	<div class="detail-workspace" class:detail-workspace--decision={review.viewerCanDecide}>
		<div class="detail-main">
	<div class="detail-header"><PageHead title={txn.counterpartyDisplay.name} back={{ href: `/org/${slug}/transactions`, label: m.nav_ledger() }}>
		{#snippet actions()}
			<p class="amount-total" class:amount--in={txn.amountMinor > 0}>{txn.amountLabel}</p>
			{#if txn.can.ignoreOffset && data.ignorableTxns.length >= 2}
				<Button type="button" variant="outline" onclick={() => (ignoreOpen = true)} data-open-ignore-offset>
					<Icon name="close" size={16} />{m.offset_open_button()}
				</Button>
			{/if}
			<Button variant="outline" href={sectionHref(null, true)} data-discussion-trigger aria-label={m.txn_discussion_aria({ count: txn.comments.length })}><Icon name="comment" size={16} />{m.txn_discussion({ count: txn.comments.length })}</Button>
		{/snippet}
		{#snippet meta()}
			{#if txn.ignored}
				<span class="badge badge--muted" data-txn-ignored-badge><Icon name="info" size={12} />{m.ledger_status_ignored()}</span>
			{:else}
				<span class="badge badge--{tone}"><Icon name={statusIcons[tone] ?? 'info'} size={12} />{statusText(txn.status)}</span>
			{/if}
			{#if txn.suppressed}<span class="badge badge--muted"><Icon name="bell" size={12} />{m.txn_suppressed()}</span>{/if}
			{#each data.projectPools as pool (pool.projectId)}
				<a class="badge badge--info" href="/org/{slug}/projects/{pool.projectId}"><Icon name="folder" size={12} />{m.txn_in_project_pool({ name: pool.projectName })}</a>
			{/each}
			<span>{fmtDateTime(txn.date, txn.time)}</span>
			<span>{txn.transactionType || m.txn_movement()}</span>
			<span>{txn.pocketName}</span>
			<span>{txn.responsibleName ?? m.alloc_no_responsible()}</span>
		{/snippet}
	</PageHead></div>

	{#if data.msg}<Notice tone="success">{data.msg}</Notice>{/if}

	{#if txn.ignored && txn.offsetGroup}
		<Notice tone="info">
			<div class="stack" data-offset-group-notice>
				<p><strong>{m.offset_detail_heading()}</strong> — {txn.offsetGroup.reason}</p>
				<p class="muted">{m.offset_detail_meta({ name: txn.offsetGroup.createdByName, at: fmtMoment(txn.offsetGroup.createdAt) })}</p>
				{#if txn.offsetGroup.partners.length > 0}
					<p class="muted">
						{m.offset_detail_partners()}
						{#each txn.offsetGroup.partners as partner, index (partner.id)}
							{#if index > 0} · {/if}
							<a href="/org/{slug}/transactions/{partner.id}">{fmtDate(partner.date)} · {partner.counterpartyDisplay.name} ({partner.amountMinor > 0 ? '+' : ''}{fmtMoney(partner.amountMinor)})</a>
						{/each}
					</p>
				{/if}
				{#if txn.can.restoreOffset}
					<form method="POST" action="?/restoreOffset" use:submit>
						<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
						<input type="hidden" name="group_id" value={txn.offsetGroup.groupId} />
						<Button type="submit" variant="outline" size="sm" data-restore-offset>{m.offset_restore_button()}</Button>
					</form>
				{/if}
			</div>
		</Notice>
	{/if}

	{#if !txn.isIncome && !txn.ignored}
 <section class="panel review-panel" aria-labelledby="expense-review-heading">
  <div class="panel__head"><Icon name={reviewPending ? 'history' : 'check'} size={16} /><h2 id="expense-review-heading">{reviewPending ? (waitingDays === 1 ? m.txn_review_waiting_one : m.txn_review_waiting_other)({ days: waitingDays }) : review.state === 'approved' || review.state === 'changes_requested' ? m.txn_review_result() : review.state === 'unknown' ? m.txn_review_unknown() : txn.can.submit ? m.txn_review_ready() : blocker ? m.status_needs_details() : m.txn_review_not_submitted()}</h2></div>
  <div class="panel__body stack">
   {#if review.requestedBy && review.requestedAt}<p class="muted">{m.txn_submitted_by({ name: review.requestedBy.displayName, when: fmtMoment(review.requestedAt) })}</p>{/if}
   {#if reviewPending}
    <h3>{m.txn_who_can_approve()}</h3>
    <ul class="rows">{#each review.eligibleReviewers as person}<li><span class="review-avatar">{#if person.avatarUrl}<img src={person.avatarUrl} alt="" referrerpolicy="no-referrer" />{:else}{initials(person.displayName)}{/if}</span><span><strong>{person.displayName}</strong><span class="rows__sub">{person.roleName}</span></span></li>{/each}</ul>
    {#if review.state === 'no_eligible_reviewer'}<Notice tone="warning"><strong>{m.ledger_no_reviewer()}</strong><p>{m.txn_no_reviewer_text()}</p>{#if data.canManageMembers || data.canManageRoles}<div class="notice-actions">{#if data.canManageMembers}<Button variant="outline" size="sm" href="/org/{slug}/settings/people">{m.settings_nav_people()}</Button>{/if}{#if data.canManageRoles}<Button variant="outline" size="sm" href="/org/{slug}/settings/roles">{m.settings_nav_roles()}</Button>{/if}</div>{:else}<p>{m.txn_no_reviewer_ask()}</p>{/if}</Notice>{:else}<p class="muted">{m.txn_one_approval()}</p>{/if}
    {#if review.excludedReviewers.length}<details><summary>{m.txn_excluded({ count: review.excludedReviewers.length })}</summary><ul class="rows">{#each review.excludedReviewers as person}<li><span><strong>{person.displayName}</strong><span class="rows__sub">{exclusions[person.excludedReason]}</span></span></li>{/each}</ul></details>{/if}
    <ol class="review-timeline" aria-label={m.txn_steps_label()}><li>{m.txn_step_submitted()}</li><li aria-current="step">{m.txn_step_awaiting()}</li><li class="muted">{m.txn_step_decision()}</li></ol>
    <div><Button variant="outline" size="sm" href={sectionHref(null, true)}>{m.txn_open_discussion()}</Button></div>
   {:else if review.decision}
    <p>{#if review.decision.decidedBy}{(review.decision.outcome === 'approved' ? m.txn_decision_approved_by : m.txn_decision_changes_by)({ name: review.decision.decidedBy.displayName })}{:else if review.decision.transferFeeMinor}{m.txn_decision_claims_fee({ fee: fmtMoney(review.decision.transferFeeMinor) })}{:else}{m.txn_decision_claims()}{/if} · {fmtMoment(review.decision.decidedAt)}</p>{#if review.decision.note}<p class="prose-block">{review.decision.note}</p>{/if}
   {/if}
   {#if !reviewPending && review.state !== 'approved'}
    <p><Icon name={txn.allocationTotals?.exact ? 'check' : 'alert'} size={16} /> {m.txn_allocated_of({ done: fmtMoney(txn.allocationTotals?.allocatedMinor ?? 0), total: fmtMoney(bankAbs) })}</p>
    <ul class="rows">{#each txn.allocations as allocation}<li><span class="rows__main"><strong>{allocation.purposeName}</strong><span class="rows__sub">{allocation.effectiveNames.join(', ') || m.txn_owner_none()} · {allocation.amountLabel}</span></span><Button variant="link" size="sm" href={allocation.url}>{allocation.effectiveInactive ? m.txn_choose_owner() : allocation.ready ? m.txn_view_docs() : m.txn_add_evidence()}</Button></li>{/each}</ul>
    {#if txn.can.allocate}<form method="POST" action="?/submit" use:submit><input type="hidden" name="csrf_token" value={data.shell.csrfToken} /><input type="hidden" name="revision" value={txn.revision} /><Button type="submit" disabled={!txn.can.submit} aria-describedby={txn.can.submit ? undefined : 'submit-blocker'}>{m.txn_submit()}</Button>{#if !txn.can.submit}<p class="hint" id="submit-blocker">{blocker || m.txn_cannot_submit()}</p>{/if}</form>{/if}
   {/if}
  </div>
 </section>
 {/if}

	<div class="stack detail-content">
<nav class="detail-tabs" aria-label={m.txn_tabs_label()}>{#each tabs as item}<a href={sectionHref(item)} aria-current={tab === item ? 'page' : undefined} data-sveltekit-noscroll data-sveltekit-replacestate>{tabLabels[item]}</a>{/each}</nav>
			{#if tab === 'notes'}
			{#if txn.can.incomeNotes}
				<section class="panel" aria-labelledby="explain-heading">
					<div class="panel__head">
						<Icon name="comment" size={16} />
						<h2 id="explain-heading">{m.txn_income_notes()}</h2>
					</div>
					<div class="panel__body stack">
						{#if txn.explanation.trim()}<p class="prose-block">{txn.explanation}</p>{/if}
						{#if txn.evidenceUnavailableReason.trim()}<p class="muted">{m.txn_no_support({ reason: txn.evidenceUnavailableReason })}</p>{/if}
						{#if !editingIncome}
							<div><Button type="button" variant="outline" onclick={() => (editingIncome = true)}><Icon name="pencil" size={16} />{m.txn_income_edit()}</Button></div>
						{:else}
						<form method="POST" action="?/details" class="form" use:submit use:unsavedGuard>
							<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
							<input type="hidden" name="revision" value={txn.revision} />
							<div class="field">
								<Label for="explanation">{m.txn_income_notes_label()} <span class="req" aria-hidden="true">*</span></Label>
								<Textarea class="" id="explanation" name="explanation" required value={txn.explanation} />
							</div>
							<div class="form-actions">
								<Button class="" type="submit" variant="default"><Icon name="check" size={16} />{m.txn_income_save()}</Button>
								<Button type="button" variant="secondary" onclick={() => (editingIncome = false)}>{m.alloc_cancel()}</Button>
							</div>
						</form>
						{/if}
					</div>
				</section>
			{:else if txn.explanation.trim() !== ''}
				<section class="panel" aria-labelledby="explain-heading">
					<div class="panel__head">
						<Icon name="comment" size={16} />
						<h2 id="explain-heading">{m.txn_recorded_notes()}</h2>
					</div>
					<div class="panel__body">
						<p class="prose-block">{txn.explanation}</p>
						{#if txn.evidenceUnavailableReason.trim() !== ''}
							<p class="prose-block muted">{m.txn_no_support({ reason: txn.evidenceUnavailableReason })}</p>
						{/if}
					</div>
				</section>
			{/if}

			{/if}
			{#if tab === 'allocations'}
			<section class="panel" aria-labelledby="purposes-heading">
				<div class="panel__head">
					<Icon name="tag" size={16} />
					<h2 id="purposes-heading">{m.txn_purposes()}</h2>
					{#if txn.allocations.length > 0}
						<span class="count">{txn.allocations.length}</span>
					{/if}
				</div>
					{#if txn.can.allocate && !editing}
						<div class="panel__body"><div class="form-actions"><Button type="button" variant="secondary" onclick={() => (editing = true)}><Icon name="pencil" size={16} />{m.alloc_edit()}</Button></div></div>
					{:else if txn.can.allocate}
						<div class="panel__body">
						<form method="POST" action="?/allocations" class="stack" use:submit use:unsavedGuard>
							<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
							<input type="hidden" name="revision" value={txn.revision} />
							{#if allocations.length === 0}
								<div class="form-grid">
									<div class="field field--wide">
										<Label for="quick-purpose">{m.alloc_purpose()}</Label>
										<PurposePicker id="quick-purpose" name="quick_purpose" purposes={pickerPurposes} projects={data.projects} canCreate={data.canManagePurposes} canAssignProject={data.canManageProjects} projectFieldName="quick_project_id" bind:value={quickPurpose} bind:projectId={quickProject} />
										{#if quickPurpose.startsWith('new:') && quickProject}
											{@const chosenProject = data.projects.find((project) => String(project.id) === quickProject)}
											{#if chosenProject}<p class="hint"><span class="badge badge--info" data-new-purpose-project><Icon name="folder" size={12} />{chosenProject.name}</span></p>{/if}
										{/if}
										<p class="hint">{data.canManagePurposes ? m.alloc_purpose_hint_create() : m.alloc_purpose_hint_pick()}</p>
									</div>
									<div class="field field--wide">
										<Label for="quick-notes">{m.alloc_description()}</Label>
										<Textarea class="" id="quick-notes" name="quick_notes" maxlength={16000} rows={3}></Textarea>
									</div>
									<div class="field field--wide">
										<Label for="quick-invoice">{m.alloc_invoice()}</Label>
										<Input class="" id="quick-invoice" name="quick_invoice" type="url" maxlength={2000} />
										<p class="hint">{m.alloc_invoice_hint()}</p>
									</div>
								</div>
								<div><Button class="" type="button" variant="ghost" size="sm" onclick={() => { allocations = [{ purpose: quickPurpose, project: quickProject, amount: rupiahInput(bankAbs), member: '' }]; }}>{m.alloc_split()}</Button></div>
							{:else}
								<fieldset class="stack">
									<legend>{m.alloc_split_title()} <span class="muted">({kindText.toLowerCase()})</span></legend>
									<div class="split-head" aria-hidden="true">
										<span>{m.alloc_purpose()}</span>
										<span>{m.alloc_amount()}</span>
										<span>{m.alloc_responsible()}</span>
										<span></span>
									</div>
									{#each allocations as row, index (index)}
										<div class="split-row">
											<div class="field">
												<Label class="visually-hidden" for="alloc-purpose-{index}">{m.alloc_row_purpose({ n: index + 1 })}</Label>
												<PurposePicker id="alloc-purpose-{index}" name="alloc_purpose[]" purposes={pickerPurposes} projects={data.projects} canCreate={data.canManagePurposes} canAssignProject={data.canManageProjects} projectFieldName="alloc_project[]" bind:value={row.purpose} bind:projectId={row.project} required />
												{#if row.purpose.startsWith('new:') && row.project}
													{@const chosenProject = data.projects.find((project) => String(project.id) === row.project)}
													{#if chosenProject}<p class="hint amount-preview"><span class="badge badge--info" data-new-purpose-project><Icon name="folder" size={12} />{chosenProject.name}</span></p>{/if}
												{/if}
											</div>
											<div class="field">
												<Label class="visually-hidden" for="alloc-amount-{index}">{m.alloc_row_amount({ n: index + 1 })}</Label>
												<MoneyInput id="alloc-amount-{index}" name="alloc_amount[]" bind:value={row.amount} required />
												{#if parseRupiah(row.amount) !== null}<p class="hint amount-preview">{fmtMoney(parseRupiah(row.amount) ?? 0)}</p>{/if}
											</div>
											<div class="field">
												<Label class="visually-hidden" for="alloc-member-{index}">{m.alloc_row_member({ n: index + 1 })}</Label>
												<MemberPicker id="alloc-member-{index}" name="alloc_member[]" members={txn.members} allowNone noneLabel={inheritLabel} bind:value={row.member} />
											</div>
											<Button class="row-action" type="button" variant="ghost" aria-label={m.alloc_row_remove({ n: index + 1 })} onclick={() => removeAllocation(index)}>
												<Icon name="trash" size={16} />
											</Button>
										</div>
									{/each}
									<div><Button class="" type="button" onclick={addAllocation} variant="ghost" size="sm"><Icon name="plus" size={14} />{m.alloc_add_row()}</Button></div>
									<p class="hint alloc-remaining" class:alloc-remaining--off={draftTotal === null || bankAbs - draftTotal !== 0} role="status">
										{#if draftTotal === null}
											{m.alloc_remaining_invalid({ amount: fmtMoney(bankAbs) })}
										{:else if bankAbs - draftTotal > 0}
											{m.alloc_remaining()}: {fmtMoney(bankAbs - draftTotal)}{#if !txn.isIncome}. {m.alloc_remaining_draft()}{/if}
										{:else if bankAbs - draftTotal === 0}
											{m.alloc_remaining()}: {fmtMoney(0)}. {m.alloc_remaining_ok()}
										{:else}
											{m.alloc_remaining_over({ amount: fmtMoney(draftTotal - bankAbs) })}
										{/if}
									</p>
								</fieldset>
							{/if}
							{#if !txn.isIncome}
								<fieldset class="stack">
									<legend>{m.alloc_responsible()}</legend>
									<div class="field">
										<Label for="responsible">{m.alloc_responsible_label()}</Label>
										<MemberPicker id="responsible" name="responsible_member_id" members={txn.members} allowNone bind:value={responsible} />
										<p class="hint">{m.alloc_responsible_hint()}</p>
									</div>
								</fieldset>
							{/if}
							{#if showNote}
								<div class="field" data-justification>
									<Label for="alloc-justification">{m.alloc_note()}{#if responsibility.changed} <span class="req" aria-hidden="true">*</span>{/if}</Label>
									{#if responsibility.changed}
										<p class="alloc-why" id="alloc-why">{m.alloc_justification_changes({ from: responsibility.from, to: responsibility.to })}</p>
									{/if}
									<RichComposer
										id="alloc-justification"
										name="justification"
										label={m.alloc_note()}
										rows={2}
										maxlength={4000}
										required={responsibility.changed}
										placeholder={m.alloc_note_placeholder()}
										hint={responsibility.changed ? '' : m.alloc_note_hint()}
										members={txn.members}
									/>
								</div>
							{/if}
							<div class="form-actions">
								<Button class="" type="submit" variant="default"><Icon name="check" size={16} />{m.alloc_save()}</Button>
								<Button class="" type="button" variant="secondary" onclick={cancelEdit}>{m.alloc_cancel()}</Button>
							</div>
						</form>
						</div>
					{/if}

				{#if txn.allocations.length > 0 && !editing}
					<ul class="rows">
						{#each txn.allocations as allocation (allocation.id)}
							<li>
								<div class="alloc">
									<div class="alloc-summary">
										<span class="rows__main">
											<strong><a href={allocation.url}>{allocation.purposeName}</a></strong>{#if data.projectOfPurpose[allocation.purposeId]}{@const project = data.projectOfPurpose[allocation.purposeId]!} <a class="badge badge--info" data-allocation-project href="/org/{slug}/projects/{project.id}">{project.name}</a>{/if}
											<span class="rows__sub">
												{allocation.overrideName ? m.alloc_handled_by({ name: allocation.overrideName }) : allocation.effectiveNames.length > 0 ? m.alloc_responsible_names({ names: allocation.effectiveNames.join(', ') }) : m.alloc_no_responsible()}
											</span>

										</span>
										<span class="alloc__side">
											<span class="cell--nowrap">{allocation.amountLabel}</span>
											<span class="badge badge--{allocation.statusTone}"><Icon name={statusIcons[allocation.statusTone] ?? 'info'} size={12} />{toneText(allocation.statusTone, allocation.ready)}</span>
										</span>
									</div>
									<div class="alloc__body">
										{#if allocation.notesPreview !== ''}
											<p class="rows__sub">{allocation.notesPreview}</p>
										{:else}
											<p class="rows__sub muted">{m.txn_no_notes()}</p>
										{/if}
										<EvidenceGallery items={allocation.evidence} />
										<Button variant="ghost" size="sm" href={allocation.url}>{m.txn_open_purpose()}<Icon name="next" size={14} /></Button>
									</div>
								</div>
							</li>
						{/each}
					</ul>
					{#if txn.allocationTotals}
						<div class="panel__body panel__body--ruled">
							<p class="hint" role="status">
								{#if txn.allocationTotals.exact}
									{m.txn_allocated_exact({ done: fmtMoney(txn.allocationTotals.allocatedMinor), total: fmtMoney(txn.allocationTotals.amountMinor) })}
								{:else}
									{m.txn_allocated_remains({ done: fmtMoney(txn.allocationTotals.allocatedMinor), total: fmtMoney(txn.allocationTotals.amountMinor), remainder: txn.allocationTotals.remainderLabel })}
								{/if}
							</p>
						</div>
					{/if}
				{:else if !editing}
					<div class="panel__body">
						<p class="muted">{m.txn_no_allocations()}</p>
					</div>
				{/if}
			</section>

			{#if txn.unassignedEvidence.length > 0}
				<details class="panel"><summary class="panel__head">{m.txn_unassigned({ count: txn.unassignedEvidence.length })}</summary>
					<div class="panel__body"><EvidenceGallery items={txn.unassignedEvidence} />
						{#if txn.can.allocate && txn.allocations.length > 0}
							{#each txn.unassignedEvidence as document (document.id)}
								<form method="POST" action="?/moveEvidence" class="form gap-top" use:submit>
									<input type="hidden" name="csrf_token" value={data.shell.csrfToken} /><input type="hidden" name="revision" value={txn.revision} /><input type="hidden" name="documentId" value={document.id} />
									<div class="field">
										<Label for="move-{document.id}">{m.txn_move_label({ file: document.filename })}</Label>
										<FormSelect id="move-{document.id}" name="purposeId" items={txn.allocations.map((allocation) => ({ value: String(allocation.purposeId), label: allocation.purposeName }))} placeholder={m.picker_placeholder()} required />
									</div>
									<Button type="submit" variant="outline">{m.txn_move_button()}</Button>
								</form>
							{/each}
						{/if}
					</div>
				</details>
			{/if}
			{#if txn.isIncome && (txn.evidence.length > 0 || txn.can.upload)}
				<section class="panel"><div class="panel__head"><h2>{m.txn_income_docs()}</h2></div><div class="panel__body">
					<EvidenceGallery items={txn.evidence} />
					{#if txn.can.upload}<form method="POST" action="?/document" enctype="multipart/form-data" class="form gap-top" use:submit={{ reset: true }}>
						<input type="hidden" name="csrf_token" value={data.shell.csrfToken} /><input type="hidden" name="revision" value={txn.revision} />
						<div class="field"><Label for="evidence-file">{m.txn_doc_label()}</Label><Input id="evidence-file" name="file" type="file" accept="application/pdf,image/png,image/jpeg" required /></div>
						<div class="field"><Label for="evidence-note">{m.txn_doc_note()}</Label><Input id="evidence-note" name="note" /></div>
						<Button type="submit" variant="outline">{m.txn_doc_attach()}</Button>
					</form>{/if}
				</div></section>
			{/if}
			{/if}
			{#if tab === 'history' && txn.audit.length > 0}
				<section class="panel" aria-labelledby="history-heading">
					<div class="panel__head">
						<Icon name="history" size={16} />
						<h2 id="history-heading">{m.txn_tab_history()}</h2>
						<span class="count">{txn.audit.length}</span>
					</div>
					<div class="panel__body">
						<ol class="timeline">
							{#each txn.audit as entry, index (index)}
								<li>
									<p>
										<strong>{entry.authorName}</strong>
										<span class="muted"> · {entry.actionLabel} · {entry.createdAtLabel}</span>
									</p>
									{#if entry.previousLabel !== entry.newLabel}
										<p class="rows__sub">{entry.previousLabel} → {entry.newLabel}</p>
									{/if}
									{#each entry.facts as fact, index (index)}
										<p class="rows__sub">{fact[0]}: {fact[1]}</p>
									{/each}
								</li>
							{/each}
						</ol>
					</div>
				</section>
			{/if}
		<div class="detail-facts" aria-labelledby="facts-heading">
			<details class="panel" open={review.viewerCanDecide}>
				<summary class="panel__head"><Icon name="info" size={16} /><h2 id="facts-heading">{m.txn_bank_details()}</h2></summary>
				<dl class="panel__body facts"><dt>{m.txn_bank_account()}</dt><dd>{txn.counterpartyDisplay.bankAccount ?? '—'}</dd><dt>{m.txn_jago_id()}</dt><dd class="mono">{txn.bankId || '—'}</dd><dt>{m.txn_balance_after()}</dt><dd>{txn.balanceLabel}</dd></dl>
				{#if txn.bankNotes.trim()}<div class="panel__body panel__body--ruled"><h3>{m.new_notes()}</h3><p class="prose-block">{txn.bankNotes}</p></div>{/if}
			</details>
			<section class="panel" aria-labelledby="tags-heading">
				<div class="panel__head"><Icon name="tag" size={16} /><h2 id="tags-heading">{m.filter_tag()}</h2></div>
				<div class="panel__body">
					{#if data.tags.some((tag) => tag.assigned)}
						<ul class="rows">
							{#each data.tags.filter((tag) => tag.assigned) as tag (tag.id)}
								<li><span>{tag.name}</span>
									{#if data.canTag}<form method="POST" action="?/tag" use:submit><input type="hidden" name="csrf_token" value={data.shell.csrfToken} /><input type="hidden" name="revision" value={txn.revision} /><input type="hidden" name="remove_tag" value={tag.id} /><Button class="" type="submit" aria-label={m.txn_tag_remove_aria({ name: tag.name })} variant="outline" size="sm">{m.txn_tag_remove()}</Button></form>{/if}
								</li>
							{/each}
						</ul>
					{:else}<p class="muted">{m.txn_no_tags()}</p>{/if}
					{#if data.canTag}
						<form method="POST" action="?/tag" class="form gap-top" use:submit>
							<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
							<input type="hidden" name="revision" value={txn.revision} />
							<div class="field"><Label for="transaction-tag">{m.txn_tag_add_label()}</Label><Input class="" id="transaction-tag" name="tag" list="transaction-tag-options" maxlength={80} required /><datalist id="transaction-tag-options">{#each data.tags.filter((tag) => !tag.assigned) as tag (tag.id)}<option value={tag.name}></option>{/each}</datalist></div>
							<Button class="" type="submit" variant="outline">{m.txn_tag_add()}</Button>
						</form>
					{/if}
				</div>
			</section>
			{#if txn.can.suppress}
				<section class="panel" aria-labelledby="suppress-heading">
					<div class="panel__head">
						<Icon name="bell" size={16} />
						<h2 id="suppress-heading">{m.txn_notifications()}</h2>
					</div>
					<div class="panel__body">
						{#if txn.suppressed}
							<p class="prose-block">
								<span class="muted">{m.txn_suppressed_reason({ reason: txn.suppressedReason })}</span>
							</p>
							<form method="POST" action="?/unsuppress" class="gap-top" use:submit>
								<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
								<input type="hidden" name="revision" value={txn.revision} />
								<Button class="" type="submit" variant="outline">{m.txn_resume()}</Button>
							</form>
						{:else}
							<form method="POST" action="?/suppress" class="form" use:submit>
								<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
								<input type="hidden" name="revision" value={txn.revision} />
								<div class="field">
									<Label for="suppress-reason">
										{m.txn_suppress_reason()} <span class="req" aria-hidden="true">*</span>
									</Label>
									<Input class="" id="suppress-reason" name="reason" required />
									<p class="hint">{m.txn_suppress_hint()}</p>
								</div>
								<div class="form-actions">
									<Button class="" type="submit" variant="outline">{m.txn_suppress()}</Button>
								</div>
							</form>
						{/if}
					</div>
				</section>
			{/if}
		</div></div>
		</div>
		{#if review.viewerCanDecide}
			<footer class="review-decision panel">
				<p class="muted">{m.txn_review_hint()}</p>
				<div class="review-buttons">
					<Button variant="outline" href={changesHref} onclick={(event) => { event.preventDefault(); requestingChanges = true; }}>{m.txn_request_changes()}</Button>
					<form method="POST" action="?/approveExpense" use:submit><input type="hidden" name="csrf_token" value={data.shell.csrfToken} /><input type="hidden" name="request_revision" value={review.revision} /><input type="hidden" name="note" value="" /><Button type="submit">{m.txn_approve({ amount: fmtMoney(bankAbs) })}</Button></form>
				</div>
				{#if !enhanced.on && requestingChanges}<div class="gap-top">{@render changesForm()}</div>{/if}
			</footer>
			{#if enhanced.on}
				<Dialog.Root bind:open={requestingChanges}>
					<Dialog.Content class="sm:max-w-md">
						<Dialog.Header><Dialog.Title>{m.txn_request_changes()}</Dialog.Title></Dialog.Header>
						{@render changesForm()}
					</Dialog.Content>
				</Dialog.Root>
			{/if}
		{/if}
		<DiscussionPanel showTrigger={false} members={txn.members} open={chatOpen} openHref={sectionHref(null, true)} closeHref={sectionHref(null, false)} messages={txn.comments.map(c => ({ ...c, author: c.authorId, body: c.body }))}>
			{#snippet composer()}
				{#if txn.can.comment}
					<form method="POST" action="?/comment" use:submit={{ reset: true }}>
						<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
						<RichComposer id="discussion-comment" name="body" label={m.txn_comment_label()} variant="compact" required placeholder={m.txn_comment_placeholder()} members={txn.members} />
					</form>
				{/if}
			{/snippet}
		</DiscussionPanel>
	</div>
	{#if txn.can.ignoreOffset}
		<OffsetIgnoreDialog bind:open={ignoreOpen} csrfToken={data.shell.csrfToken} action="?/ignoreOffset" candidates={data.ignorableTxns} pinnedTxnId={txn.id} />
	{/if}
</OrgShell>

<style>
 .review-panel { margin-bottom:16px; }
 .review-avatar { display:grid; place-items:center; width:32px; height:32px; border-radius:50%; background:var(--surface-2); }
 .review-avatar img { width:32px; height:32px; border-radius:50%; }
 .review-timeline, .review-buttons { display:flex; flex-wrap:wrap; gap:16px; align-items:center; }
 .review-timeline { padding-left:20px; }
 .review-decision { position:sticky; bottom:12px; z-index:4; padding:16px; margin-top:16px; }
 .review-buttons { justify-content:flex-end; margin-top:10px; }
 .notice-actions { display:flex; flex-wrap:wrap; gap:8px; margin-top:8px; }
 .alloc-why { margin:0; color:var(--warning-text); font-weight:600; font-size:13px; }
 .alloc-remaining--off { color:var(--warning-text); font-weight:600; }
 .amount-preview { margin:2px 0 0; font-variant-numeric:tabular-nums; }
 @media (max-width:767px) { .review-decision { bottom:72px; } }

	.detail-header { position: sticky; top: var(--topbar-h); z-index: 3; background: var(--bg); }
	.alloc-summary { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 12px 16px; }
	.detail-tabs { display: flex; gap: 16px; overflow-x: auto; margin: 0; border-bottom: 1px solid var(--border); }
	.detail-tabs a { flex: none; padding: 8px 4px; }
	.detail-tabs a[aria-current="page"] { border-bottom: 2px solid var(--accent); font-weight: 650; }

	.detail-main { min-width: 0; }
	.detail-facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: 12px; align-items: start; }
	.detail-content { gap: 12px; }
	/* The sticky decision bar is ~130px tall (more when its text wraps): keep the last content clear of it. */
	.detail-workspace { padding-bottom: calc(88px + env(safe-area-inset-bottom)); }
	.detail-workspace--decision { padding-bottom: calc(176px + env(safe-area-inset-bottom)); }
	@media (max-width: 767px) { .detail-workspace--decision { padding-bottom: calc(260px + env(safe-area-inset-bottom)); } }
	.detail-workspace :global(.page-head) { margin-bottom: 8px; gap: 4px 12px; }
	.detail-workspace :global(.panel__head), .detail-workspace :global(.panel__body) { padding: 10px 12px; }
	.detail-workspace :global(td), .detail-workspace :global(th) { padding-block: 8px; }
	.detail-workspace :global(.empty) { padding: 12px; }
</style>
