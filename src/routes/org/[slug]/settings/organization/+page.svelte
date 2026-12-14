<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import OrgAvatar from '#lib/components/OrgAvatar.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import SettingsHeader from '#lib/components/settings/SettingsHeader.svelte';
	import { flashText } from '#lib/components/settings/flash.ts';
	import { initials } from '#lib/components/list/helpers.ts';
	import { fmtSize } from '#lib/fmt.ts';
	import { submit } from '#lib/forms.ts';
	import { LOGO_ACCEPT, LOGO_MAX_BYTES, LOGO_RECOMMENDED_SIDE_PX } from '#lib/org_logo.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form?: ActionData } = $props();
	// Without JavaScript a rejected upload reloads the page with its message here.
	const failure = $derived(form && 'message' in form ? String(form.message) : '');

	const org = $derived(data.shell.org);
	const logo = $derived(data.logo);
	const monogram = $derived(initials(org.name));
	const formats = $derived(m.org_settings_formats());

	// Picking a file only previews it here; the server validates the bytes on save.
	// The checks below exist to say so before the upload, never instead of the server.
	let input = $state<HTMLInputElement | null>(null);
	let picked = $state<{ name: string; sizeLabel: string; url: string; width: number | null; height: number | null } | null>(null);
	let problem = $state('');
	let dragging = $state(false);

	function clear() {
		if (picked) URL.revokeObjectURL(picked.url);
		picked = null;
		problem = '';
		if (input) input.value = '';
	}

	function pick(file: File | undefined) {
		if (picked) URL.revokeObjectURL(picked.url);
		picked = null;
		problem = '';
		if (!file) return;
		if (!/\.(png|jpe?g|webp|svg)$/i.test(file.name) && !/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type)) {
			problem = m.org_settings_problem_format({ formats });
			return;
		}
		if (file.size > LOGO_MAX_BYTES) {
			problem = m.org_settings_problem_size({ size: fmtSize(file.size) });
			return;
		}
		const url = URL.createObjectURL(file);
		picked = { name: file.name, sizeLabel: fmtSize(file.size), url, width: null, height: null };
		const probe = new Image();
		probe.onload = () => {
			if (picked?.url === url) picked = { ...picked, width: probe.naturalWidth || null, height: probe.naturalHeight || null };
		};
		probe.src = url;
	}

	// Square is recommended, never required.
	const advice = $derived.by(() => {
		if (!picked?.width || !picked.height) return '';
		if (picked.width !== picked.height) return m.org_settings_advice_not_square({ width: picked.width, height: picked.height });
		if (picked.width < LOGO_RECOMMENDED_SIDE_PX) return m.org_settings_advice_small({ width: picked.width, side: LOGO_RECOMMENDED_SIDE_PX });
		return '';
	});

	function onDrop(event: DragEvent) {
		event.preventDefault();
		dragging = false;
		const files = event.dataTransfer?.files;
		if (!files?.length || !input) return;
		input.files = files;
		pick(files[0]);
	}

	// Whole lines, built here so the separators stay out of the markup.
	const fileLine = $derived(
		logo ? [logo.filename, logo.sizeBytes === null ? null : fmtSize(logo.sizeBytes), logo.width && logo.height ? `${logo.width} × ${logo.height}` : null].filter(Boolean).join(' · ') : ''
	);
	const uploadedLine = $derived(
		logo?.updatedAtLabel
			? logo.updatedByName
				? m.org_settings_uploaded_by({ name: logo.updatedByName, at: logo.updatedAtLabel })
				: m.org_settings_uploaded({ at: logo.updatedAtLabel })
			: ''
	);
	const pickedLine = $derived(picked ? [picked.name, picked.sizeLabel, picked.width && picked.height ? `${picked.width} × ${picked.height}` : null].filter(Boolean).join(' · ') : '');
</script>

<svelte:head>
	<title>{m.settings_nav_organization()} · {org.name}</title>
</svelte:head>

<OrgShell {...data.shell} active="settings">
	<SettingsHeader
		title={m.settings_nav_organization()}
		icon="org"
		subtitle={m.org_settings_subtitle()}
		current="organization"
		can={data.can}
		slug={org.slug}
	/>

	{#if data.msg}<Notice tone="success">{flashText(data.msg)}</Notice>{/if}
	{#if failure}<Notice tone="danger">{failure}</Notice>{/if}

	<div class="stack">
		<section class="panel" aria-labelledby="logo-heading">
			<div class="panel__head"><Icon name="org" size={16} /><h2 id="logo-heading">{m.org_settings_logo_heading()}</h2></div>
			<div class="panel__body logo">
				<p class="logo__lede">{m.org_settings_logo_lede()}</p>

				{#if logo}
					<div class="logo__current">
						<figure class="logo__tile">
							<OrgAvatar name={org.name} logoUrl={logo.url} size={96} />
							<figcaption>{m.org_settings_current_caption()}</figcaption>
						</figure>
						<div class="logo__details">
							<p class="logo__file"><strong>{fileLine}</strong></p>
							{#if uploadedLine}<p class="logo__meta">{uploadedLine}</p>{/if}
							<div class="logo__actions">
								<Button type="button" variant="outline" onclick={() => input?.click()}><Icon name="upload" size={16} />{m.org_settings_replace()}</Button>
								<form method="POST" action="?/remove" use:submit={{ confirm: m.org_settings_remove_confirm({ org: org.name, monogram }), confirmLabel: m.org_settings_remove_confirm_label() }}>
									<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
									<Button type="submit" variant="destructive"><Icon name="close" size={16} />{m.org_settings_remove()}</Button>
								</form>
							</div>
							<p class="logo__meta">{m.org_settings_remove_hint({ monogram })}</p>
						</div>
					</div>
				{:else}
					<div class="logo__current">
						<figure class="logo__tile">
							<OrgAvatar name={org.name} logoUrl={null} size={96} />
							<figcaption>{m.org_settings_none_caption()}</figcaption>
						</figure>
						<div class="logo__details">
							<p class="logo__file"><strong>{m.org_settings_none_monogram({ monogram })}</strong></p>
							<p class="logo__meta">{m.org_settings_none_hint()}</p>
						</div>
					</div>
				{/if}

				<form
					class="form logo__form"
					method="POST"
					action="?/upload"
					enctype="multipart/form-data"
					onreset={clear}
					use:submit={{ reset: true }}
				>
					<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
					<label
						class="dropzone"
						class:dropzone--active={dragging}
						for="logo-file"
						ondragover={(event) => { event.preventDefault(); dragging = true; }}
						ondragleave={() => (dragging = false)}
						ondrop={onDrop}
					>
						<span class="dropzone__icon" aria-hidden="true"><Icon name="upload" size={20} /></span>
						<span class="dropzone__title">{m.org_settings_drop_title()}</span>
						<span class="dropzone__hint">{m.org_settings_drop_hint({ formats, side: LOGO_RECOMMENDED_SIDE_PX })}</span>
					</label>
					<Input
						bind:ref={input}
						class="visually-hidden"
						id="logo-file"
						type="file"
						name="logo"
						accept={LOGO_ACCEPT}
						aria-describedby="logo-help"
						onchange={(event) => pick(event.currentTarget.files?.[0])}
					/>
					<p id="logo-help" class="visually-hidden">{m.org_settings_file_help({ formats })}</p>

					{#if problem}<p class="logo__problem" role="alert">{problem}</p>{/if}

					{#if picked}
						<div class="logo__picked" aria-live="polite">
							<span class="logo__preview"><img src={picked.url} alt={m.org_settings_preview_alt()} /></span>
							<div>
								<p class="logo__file"><strong>{pickedLine}</strong></p>
								{#if advice}<p class="logo__advice">{advice}</p>{/if}
							</div>
						</div>
					{/if}

					<div class="form-actions">
						<Button type="submit" variant="default" disabled={!!problem}><Icon name="check" size={16} />{m.org_settings_save()}</Button>
						{#if picked || problem}<Button type="reset" variant="outline">{m.org_settings_cancel()}</Button>{/if}
					</div>
				</form>

				<div class="logo__where">
					<h3>{m.org_settings_where_heading()}</h3>
					<div class="logo__chips">
						<div>
							<span class="logo__chip"><OrgAvatar name={org.name} logoUrl={logo?.url ?? null} size={28} />{org.name}</span>
							<span class="logo__caption">{m.org_settings_where_header()}</span>
						</div>
						{#if logo}
							<div>
								<span class="logo__chip"><OrgAvatar name={org.name} logoUrl={null} size={28} />{org.name}</span>
								<span class="logo__caption">{m.org_settings_where_fallback()}</span>
							</div>
						{/if}
					</div>
					<p class="logo__note">{m.org_settings_where_note()}</p>
				</div>
			</div>
		</section>
	</div>
</OrgShell>

<style>
	.logo {
		display: flex;
		flex-direction: column;
		gap: 20px;
	}

	.logo__lede,
	.logo__file,
	.logo__meta,
	.logo__advice,
	.logo__problem,
	.logo__note {
		margin: 0;
	}

	.logo__lede,
	.logo__meta,
	.logo__note {
		color: var(--text-secondary);
	}

	.logo__current {
		display: flex;
		flex-wrap: wrap;
		gap: 20px;
		align-items: flex-start;
		padding-bottom: 20px;
		border-bottom: 1px solid var(--border);
	}

	.logo__tile {
		display: grid;
		justify-items: center;
		gap: 6px;
		margin: 0;
		color: var(--text-secondary);
		font-size: 12px;
	}

	.logo__details {
		display: flex;
		flex: 1 1 260px;
		flex-direction: column;
		gap: 8px;
		min-width: 0;
	}

	.logo__file {
		overflow-wrap: anywhere;
	}

	.logo__actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.logo__actions form {
		margin: 0;
	}

	.dropzone {
		display: grid;
		justify-items: center;
		gap: 8px;
		padding: 28px 16px;
		border: 1.5px dashed var(--control-edge);
		border-radius: var(--radius-panel);
		text-align: center;
		cursor: pointer;
		transition: background-color 120ms, border-color 120ms;
	}

	.dropzone:hover,
	.dropzone--active,
	.logo__form:has(:global(#logo-file:focus-visible)) .dropzone {
		border-color: var(--focus);
		background: var(--surface-2);
	}

	.logo__form:has(:global(#logo-file:focus-visible)) .dropzone {
		outline: 2px solid var(--focus);
		outline-offset: 2px;
	}

	.dropzone__icon {
		display: grid;
		place-items: center;
		width: 40px;
		height: 40px;
		border-radius: 50%;
		background: var(--neutral-bg);
		color: var(--text-secondary);
	}

	.dropzone__title {
		font-weight: 500;
	}

	.dropzone__hint {
		color: var(--text-secondary);
		font-size: 13px;
	}

	.logo__picked {
		display: flex;
		gap: 14px;
		align-items: center;
		padding: 12px;
		border: 1px solid var(--border);
		border-radius: var(--radius-panel);
		background: var(--surface-2);
	}

	.logo__picked > div {
		display: grid;
		gap: 4px;
		min-width: 0;
	}

	.logo__preview {
		display: grid;
		place-items: center;
		flex: none;
		width: 64px;
		height: 64px;
		overflow: hidden;
		border-radius: 14px;
		background: var(--surface);
		box-shadow: inset 0 0 0 1px var(--border);
	}

	.logo__preview img {
		width: 100%;
		height: 100%;
		object-fit: contain;
	}

	.logo__advice {
		color: var(--warning-text);
	}

	.logo__problem {
		color: var(--danger);
	}

	.logo__where {
		display: grid;
		gap: 10px;
		padding-top: 20px;
		border-top: 1px solid var(--border);
	}

	.logo__where h3 {
		margin: 0;
		font-size: 14px;
	}

	.logo__chips {
		display: flex;
		flex-wrap: wrap;
		gap: 12px 20px;
	}

	.logo__chips > div {
		display: grid;
		gap: 6px;
		min-width: 0;
	}

	.logo__chip {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		max-width: 100%;
		padding: 8px 12px;
		border: 1px solid var(--border);
		border-radius: var(--radius-panel);
		font-weight: 550;
		overflow-wrap: anywhere;
	}

	.logo__caption {
		color: var(--text-secondary);
		font-size: 12px;
	}

	.logo__note {
		font-size: 13px;
	}

	@media (max-width: 640px) {
		.logo__current {
			flex-direction: column;
		}

		.logo__details {
			flex: none;
		}

		.logo__actions :global(button) {
			min-height: 44px;
		}
	}
</style>
