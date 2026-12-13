<script lang="ts">
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import SettingsHeader from '#lib/components/settings/SettingsHeader.svelte';
	import { fmtTsOrDash } from '#lib/fmt.ts';
	import { submit } from '#lib/forms.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form?: ActionData } = $props();
	const slug = $derived(data.shell.org.slug);
	const connection = $derived(data.connection);
	let replacing = $state(false);
	const kindErrors = {
		token_required: () => m.ticketing_error_token_required(),
		token_required_changed: () => m.ticketing_error_token_required_changed()
	} as const;
	const tokenNeeded = $derived(!!form && 'pretixKind' in form && typeof form.pretixKind === 'string' && form.pretixKind.startsWith('token_required'));
	function errorText(f: object & { error?: unknown }): string {
		const kind = 'pretixKind' in f ? (f.pretixKind as string | null) : null;
		return kind && kind in kindErrors ? kindErrors[kind as keyof typeof kindErrors]() : String(f.error);
	}
</script>

<svelte:head><title>{m.ticketing_title()} · {data.shell.org.name}</title></svelte:head>

<OrgShell {...data.shell} active="settings">
	<SettingsHeader title={m.ticketing_title()} icon="org" subtitle={m.ticketing_subtitle()} current="ticketing" can={data.can} {slug} />
	{#if form && 'error' in form && form.error}<Notice tone="danger">{errorText(form)}</Notice>{/if}
	{#if data.saved}<Notice tone="success">{m.ticketing_saved()}</Notice>{/if}
	{#if data.removed}<Notice tone="success">{m.ticketing_removed()}</Notice>{/if}

	<section class="panel" aria-labelledby="pretix-heading">
		<div class="panel__head"><Icon name="org" size={16} /><h2 id="pretix-heading">{m.ticketing_pretix_heading()}</h2></div>
		<div class="panel__body">
			<p class="muted">{m.ticketing_pretix_help()}</p>
			<form method="POST" action="?/save" class="form" use:submit>
				<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
				<div class="field"><Label for="pretix-base-url">{m.ticketing_field_base_url()}</Label><Input class="" id="pretix-base-url" name="base_url" type="url" required placeholder="https://tickets.example.org" value={connection?.baseUrl ?? ''} /></div>
				<div class="field"><Label for="pretix-organizer">{m.ticketing_field_organizer()}</Label><Input class="" id="pretix-organizer" name="organizer_slug" required maxlength={100} value={connection?.organizerSlug ?? ''} /></div>
				<div class="field" data-token-field>
					{#if connection && !replacing && !tokenNeeded}
						<Label for="pretix-token-state">{m.ticketing_field_token()}</Label>
						<p id="pretix-token-state" data-token-saved><Icon name="check" size={16} /> {m.ticketing_token_saved()}</p>
						<Button class="" type="button" variant="outline" size="sm" onclick={() => (replacing = true)}>{m.ticketing_token_replace()}</Button>
					{:else}
						<Label for="pretix-token">{m.ticketing_field_token()}</Label>
						<Input class="" id="pretix-token" name="token" type="password" autocomplete="off" required={!connection} maxlength={500} placeholder={connection ? m.ticketing_token_new_placeholder() : ''} />
						<p class="muted">{m.ticketing_token_hint()}</p>
					{/if}
				</div>
				<Button class="" type="submit" variant="default"><Icon name="check" size={16} />{m.ticketing_save()}</Button>
			</form>
			{#if connection}
				<p class="muted" data-connection-updated>{m.ticketing_updated({ at: fmtTsOrDash(connection.updatedAt) })}</p>
				<form method="POST" action="?/remove" use:submit={{ confirm: m.ticketing_remove_confirm_text(), confirmLabel: m.ticketing_remove_confirm() }}>
					<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
					<Button class="" type="submit" variant="outline"><Icon name="trash" size={16} />{m.ticketing_remove()}</Button>
				</form>
			{/if}
		</div>
	</section>
</OrgShell>
