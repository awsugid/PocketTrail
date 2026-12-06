<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import AccountShell from '#lib/components/AccountShell.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import * as m from '#lib/paraglide/messages.js';
	import { enhance } from '$app/forms';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { claimErrorText } from '#lib/components/claims/errors.ts';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	const payoutFailure = $derived(form && 'code' in form ? (form as { code: string; field?: string }) : null);

	// Paraglide messages are static functions (tree-shaken), so each category maps to its two keys here.
	const notificationText = {
		claim_pool: { label: m.profile_notifications_claim_pool_label, help: m.profile_notifications_claim_pool_help },
		claim_updates: { label: m.profile_notifications_claim_updates_label, help: m.profile_notifications_claim_updates_help },
		claim_queue: { label: m.profile_notifications_claim_queue_label, help: m.profile_notifications_claim_queue_help },
		digest: { label: m.profile_notifications_digest_label, help: m.profile_notifications_digest_help },
		mentions: { label: m.profile_notifications_mentions_label, help: m.profile_notifications_mentions_help },
		assignments: { label: m.profile_notifications_assignments_label, help: m.profile_notifications_assignments_help }
	} as const;
</script>

<svelte:head>
	<title>{m.profile_tab_title()} · PocketTrail</title>
</svelte:head>

<AccountShell user={data.user} csrfToken={data.csrfToken}>
	<PageHead title={m.profile_heading()} icon="user" />

	{#if data.saved}<Notice tone="success">{m.profile_language_saved()}</Notice>{/if}
	{#if data.notificationsSaved}<Notice tone="success">{m.profile_notifications_saved()}</Notice>{/if}

	<div class="stack">
		<section class="panel" aria-labelledby="account-heading">
			<div class="panel__head"><Icon name="user" size={16} /><h2 id="account-heading">{m.profile_account_heading()}</h2></div>
			<div class="panel__body">
				<dl class="facts--rows">
					<dt>{m.profile_account_name()}</dt><dd>{data.user.name}</dd>
					<dt>{m.profile_account_email()}</dt><dd>{data.user.email}</dd>
				</dl>
				<p class="hint gap-top">{m.profile_account_help()}</p>
			</div>
		</section>

		<section class="panel" id="payout" aria-labelledby="payout-heading">
			<div class="panel__head"><Icon name="bank" size={16} /><h2 id="payout-heading">{m.claim_payout_heading()}</h2></div>
			<div class="panel__body">
				<form method="POST" action="/account?/payout" class="form" use:enhance={() => async ({ update }) => update({ reset: false })}>
					<input type="hidden" name="csrf_token" value={data.csrfToken} />
					<p class="hint">{m.profile_payout_help()}</p>
					{#if form && 'payoutSaved' in form}<Notice tone="success">{m.profile_payout_saved()}</Notice>{/if}
					<div class="field">
						<label for="profile-payout-bank">{m.claim_payout_bank_label()}</label>
						<Input id="profile-payout-bank" name="payout_bank_name" value={data.payout?.bankName ?? ''} placeholder={m.claim_payout_bank_placeholder()} maxlength={60} autocomplete="off" aria-invalid={payoutFailure?.field === 'payout_bank_name' || undefined} />
					</div>
					<div class="field">
						<label for="profile-payout-number">{m.claim_payout_number_label()}</label>
						<Input id="profile-payout-number" name="payout_account_number" value={data.payout?.accountNumber ?? ''} inputmode="numeric" class="mono" maxlength={40} autocomplete="off" aria-invalid={payoutFailure?.field === 'payout_account_number' || undefined} />
					</div>
					<div class="field">
						<label for="profile-payout-holder">{m.claim_payout_holder_label()}</label>
						<Input id="profile-payout-holder" name="payout_account_holder" value={data.payout?.accountHolder ?? data.user.name} maxlength={100} autocomplete="name" aria-invalid={payoutFailure?.field === 'payout_account_holder' || undefined} />
					</div>
					{#if payoutFailure}<p class="form-error" role="alert">{claimErrorText(payoutFailure.code)}</p>{/if}
					<div class="form-actions">
						<Button class="" type="submit" variant="default"><Icon name="check" size={16} />{m.profile_payout_save()}</Button>
					</div>
				</form>
			</div>
		</section>

		<section class="panel" aria-labelledby="language-heading">
			<div class="panel__head"><Icon name="info" size={16} /><h2 id="language-heading">{m.profile_language_heading()}</h2></div>
			<div class="panel__body">
				<!-- A plain POST on purpose: the answer is a full page load in the new language. -->
				<form method="POST" action="/account?/language" class="form">
					<input type="hidden" name="csrf_token" value={data.csrfToken} />
					<fieldset class="field">
						<legend>{m.profile_language_legend()}</legend>
						{#each data.languages as language (language.code)}
							<label class="check">
								<input type="radio" name="language" value={language.code} checked={data.language === language.code} />
								<span lang={language.code}>{language.name}</span>
							</label>
						{/each}
						<p class="hint">{m.profile_language_help()}</p>
					</fieldset>
					<div class="form-actions">
						<Button class="" type="submit" variant="default"><Icon name="check" size={16} />{m.profile_language_save()}</Button>
					</div>
				</form>
			</div>
		</section>

		<section class="panel" id="notifications" aria-labelledby="notifications-heading">
			<div class="panel__head"><Icon name="bell" size={16} /><h2 id="notifications-heading">{m.profile_notifications_heading()}</h2></div>
			<div class="panel__body">
				<!-- A plain POST like the language form: works without JavaScript. -->
				<form method="POST" action="/account?/notifications" class="form">
					<input type="hidden" name="csrf_token" value={data.csrfToken} />
					<fieldset class="field">
						<legend>{m.profile_notifications_legend()}</legend>
						{#each data.notifications as item (item.category)}
							{@const text = notificationText[item.category]}
							<label class="check notif">
								<input type="checkbox" role="switch" name="category" value={item.category} checked={item.enabled} />
								<span>{text.label()}<span class="hint notif__help">{text.help()}</span></span>
							</label>
						{/each}
						<p class="hint">{m.profile_notifications_help()}</p>
					</fieldset>
					<div class="form-actions">
						<Button class="" type="submit" variant="default"><Icon name="check" size={16} />{m.profile_notifications_save()}</Button>
					</div>
				</form>
			</div>
		</section>
	</div>
</AccountShell>

<style>
	.notif {
		align-items: flex-start;
		padding-block: 6px;
	}
	.notif input {
		margin-top: 4px;
	}
	.notif__help {
		display: block;
		margin: 0;
	}
</style>
