<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import AccountShell from '#lib/components/AccountShell.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import * as m from '#lib/paraglide/messages.js';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
</script>

<svelte:head>
	<title>{m.profile_tab_title()} · PocketTrail</title>
</svelte:head>

<AccountShell user={data.user} csrfToken={data.csrfToken}>
	<PageHead title={m.profile_heading()} icon="user" />

	{#if data.saved}<Notice tone="success">{m.profile_language_saved()}</Notice>{/if}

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
	</div>
</AccountShell>
