<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import Empty from '#lib/components/Empty.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import SettingsHeader from '#lib/components/settings/SettingsHeader.svelte';
	import { submit } from '#lib/forms.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	// Which block was just copied, or that copying failed.
	let feedback = $state<{ key: string; ok: boolean } | null>(null);
	const claude = $derived(`claude mcp add --transport http pockettrail ${data.endpoint}`);
	const zed = $derived(JSON.stringify({ context_servers: { pockettrail: { url: data.endpoint } } }, null, 2));
	const clients = $derived([
		{ key: 'claude', name: 'Claude Code', code: claude },
		{ key: 'zed', name: 'Zed', code: zed }
	]);
	async function copy(text: string, key: string) {
		try {
			await navigator.clipboard.writeText(text);
			feedback = { key, ok: true };
		} catch {
			feedback = { key, ok: false };
		}
	}
	const copied = (key: string) => feedback?.key === key && feedback.ok;
	const feedbackName = $derived(feedback?.key === 'endpoint' ? m.aiclients_endpoint_name() : (clients.find((client) => client.key === feedback?.key)?.name ?? ''));
</script>

<svelte:head><title>{m.settings_nav_ai_clients()} · {data.shell.org.name}</title></svelte:head>

<OrgShell {...data.shell} active="settings">
	<SettingsHeader
		title={m.settings_nav_ai_clients()}
		icon="settings"
		subtitle={m.aiclients_subtitle()}
		current="ai-clients"
		can={data.settings.can}
		slug={data.shell.org.slug}
	/>
	<div class="stack">
		<section class="panel" aria-labelledby="connect-heading">
			<div class="panel__head"><h2 id="connect-heading">{m.aiclients_connect_heading()}</h2></div>
			<div class="panel__body stack">
				<p>{m.aiclients_connect_intro()}</p>
				<div class="field">
					<Label for="mcp-endpoint">{m.aiclients_endpoint_label()}</Label>
					<div class="flex items-center gap-2"><Input id="mcp-endpoint" readonly value={data.endpoint} /><Button variant="outline" onclick={() => copy(data.endpoint, 'endpoint')}>{copied('endpoint') ? m.aiclients_copied() : m.aiclients_copy()}</Button></div>
				</div>
				{#each clients as client (client.key)}
					<div class="stack gap-2">
						<div class="flex items-center justify-between gap-2"><h3>{client.name}</h3><Button variant="outline" size="sm" aria-label={m.aiclients_copy_aria({ name: client.name })} onclick={() => copy(client.code, client.key)}>{copied(client.key) ? m.aiclients_copied() : m.aiclients_copy()}</Button></div>
						{#if client.key === 'zed'}<p>{m.aiclients_zed_hint({ file: 'settings.json' })}</p>{/if}
						<pre class="overflow-x-auto rounded-lg bg-muted p-4 text-sm"><code>{client.code}</code></pre>
						{#if client.key === 'claude'}<p>{m.aiclients_claude_hint({ command: '/mcp' })}</p>{/if}
					</div>
				{/each}
				<p class="break-words">{m.aiclients_other({ endpoint: data.endpoint })}</p>
				<p role="status" class="hint">{#if feedback}{feedback.ok ? m.aiclients_copied_status({ name: feedbackName }) : m.aiclients_copy_failed()}{/if}</p>
			</div>
		</section>
		<section class="panel" aria-labelledby="clients-heading">
			<div class="panel__head"><h2 id="clients-heading">{m.aiclients_clients_heading()}</h2></div>
			{#if data.grants.length}
				<ul class="rows">
					{#each data.grants as grant (grant.id)}
						<li>
							<span class="rows__main"><strong class="break-all">{grant.clientId}</strong><span class="rows__sub">{#if grant.allOrgs}{m.aiclients_all_orgs()} · {/if}{grant.scope}</span></span>
							<form method="POST" action="?/revokeMcp" use:submit={{ confirm: m.aiclients_revoke_confirm({ name: grant.clientId }), confirmLabel: m.aiclients_revoke_confirm_label() }}>
								<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
								<input type="hidden" name="grant_id" value={grant.id} />
								<Button type="submit" variant="destructive" size="sm" aria-label={m.aiclients_revoke_aria({ name: grant.clientId })}>{m.aiclients_revoke()}</Button>
							</form>
						</li>
					{/each}
				</ul>
			{:else}
				<Empty icon="settings" title={m.aiclients_empty_title()} inline><p class="muted">{m.aiclients_empty_hint()}</p></Empty>
			{/if}
		</section>
	</div>
</OrgShell>
