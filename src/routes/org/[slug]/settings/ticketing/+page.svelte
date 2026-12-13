<script lang="ts">
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import SettingsHeader from '#lib/components/settings/SettingsHeader.svelte';
	import { pretixErrorText } from '#lib/components/projects/helpers.ts';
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
	const tested = $derived(form && 'tested' in form ? form.tested : null);
	function errorText(f: object & { error?: unknown }): string {
		const kind = 'pretixKind' in f ? (f.pretixKind as string | null) : null;
		return kind && kind in kindErrors ? kindErrors[kind as keyof typeof kindErrors]() : (pretixErrorText(kind) ?? String(f.error));
	}
</script>

<svelte:head><title>{m.ticketing_title()} · {data.shell.org.name}</title></svelte:head>

<OrgShell {...data.shell} active="settings">
	<SettingsHeader title={m.ticketing_title()} icon="org" current="ticketing" can={data.can} {slug} />
	<div class="stack">
		{#if form && 'error' in form && form.error}<Notice tone="danger">{errorText(form)}</Notice>{/if}
		{#if data.saved}<Notice tone="success">{m.ticketing_saved()}</Notice>{/if}
		{#if data.removed}<Notice tone="success">{m.ticketing_removed()}</Notice>{/if}
		{#if tested}<Notice tone="success"><span data-connection-test>{m.projects_conn_test_ok({ organizer: tested.organizerSlug, count: tested.eventCount })}</span></Notice>{/if}

		<section class="panel" aria-labelledby="pretix-heading">
			<div class="panel__head"><Icon name="org" size={16} /><h2 id="pretix-heading">{m.ticketing_pretix_heading()}</h2></div>
			<div class="panel__body stack">
				<p class="muted">{m.ticketing_pretix_help()}</p>
				<form method="POST" action="?/save" class="form" use:submit>
					<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
					<div class="form-grid">
						<div class="field field--wide"><Label for="pretix-base-url">{m.ticketing_field_base_url()}</Label><Input class="" id="pretix-base-url" name="base_url" type="url" required placeholder="https://tickets.example.org" value={connection?.baseUrl ?? ''} /></div>
						<div class="field"><Label for="pretix-organizer">{m.ticketing_field_organizer()}</Label><Input class="" id="pretix-organizer" name="organizer_slug" required maxlength={100} value={connection?.organizerSlug ?? ''} /></div>
						<div class="field" data-token-field>
							{#if connection && !replacing && !tokenNeeded}
								<Label for="pretix-token-state">{m.ticketing_field_token()}</Label>
								<p id="pretix-token-state" class="token-saved" data-token-saved><Icon name="check" size={16} /> {m.ticketing_token_saved()}</p>
								<div><Button type="button" variant="outline" size="sm" onclick={() => (replacing = true)}>{m.ticketing_token_replace()}</Button></div>
							{:else}
								<Label for="pretix-token">{m.ticketing_field_token()}</Label>
								<Input class="" id="pretix-token" name="token" type="password" autocomplete="off" required={!connection} maxlength={500} placeholder={connection ? m.ticketing_token_new_placeholder() : ''} />
								<p class="hint">{m.ticketing_token_hint()}</p>
							{/if}
						</div>
					</div>
					<div class="form-actions"><Button type="submit" variant="default"><Icon name="check" size={16} />{m.ticketing_save()}</Button></div>
				</form>
			</div>
		</section>

		{#if connection}
			<section class="panel" aria-labelledby="conn-test-heading">
				<div class="panel__head"><Icon name="refresh" size={16} /><h2 id="conn-test-heading">{m.projects_conn_test_heading()}</h2></div>
				<div class="panel__body stack">
					<p class="muted">{m.projects_conn_test_help()}</p>
					<div class="form-actions">
						<form method="POST" action="?/test" use:submit>
							<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
							<Button type="submit" variant="outline">{m.projects_conn_test()}</Button>
						</form>
						<form method="POST" action="?/remove" use:submit={{ confirm: m.ticketing_remove_confirm_text(), confirmLabel: m.ticketing_remove_confirm() }}>
							<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
							<Button type="submit" variant="ghost"><Icon name="trash" size={16} />{m.ticketing_remove()}</Button>
						</form>
					</div>
					<p class="hint" data-connection-updated>{m.ticketing_updated({ at: fmtTsOrDash(connection.updatedAt) })}</p>
				</div>
			</section>
		{/if}
	</div>
</OrgShell>

<style>
	.token-saved { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--success); font-weight: 550; }
</style>
