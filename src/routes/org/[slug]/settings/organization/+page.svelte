<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import Icon from '#lib/components/Icon.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import OrgAvatar from '#lib/components/OrgAvatar.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import SettingsHeader from '#lib/components/settings/SettingsHeader.svelte';
	import { initials } from '#lib/components/list/helpers.ts';
	import { fmtSize } from '#lib/fmt.ts';
	import { submit } from '#lib/forms.ts';
	import { LOGO_ACCEPT, LOGO_FORMATS_LABEL, LOGO_MAX_BYTES, LOGO_RECOMMENDED_SIDE_PX } from '#lib/org_logo.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const org = $derived(data.shell.org);
	const logo = $derived(data.logo);
	const monogram = $derived(initials(org.name));

	// Picking a file only previews it here; the server validates the bytes on save.
	// The checks below exist to say so before the upload, never instead of the server.
	let input = $state<HTMLInputElement>();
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
			problem = `Upload a ${LOGO_FORMATS_LABEL} image.`;
			return;
		}
		if (file.size > LOGO_MAX_BYTES) {
			problem = `That file is ${fmtSize(file.size)}. The logo must be 1 MB or smaller.`;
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
		if (picked.width !== picked.height) return `This is ${picked.width} × ${picked.height}, not square. It will be shown with empty margins; a square logo looks best.`;
		if (picked.width < LOGO_RECOMMENDED_SIDE_PX) return `This is only ${picked.width} px wide; at least ${LOGO_RECOMMENDED_SIDE_PX} × ${LOGO_RECOMMENDED_SIDE_PX} px looks sharper.`;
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

	// Built as strings: Svelte collapses the space around an {#if}, which glues "Uploaded" to "by".
	const fileLine = $derived(
		logo ? [logo.filename, logo.sizeBytes === null ? null : fmtSize(logo.sizeBytes), logo.width && logo.height ? `${logo.width} × ${logo.height}` : null].filter(Boolean).join(' · ') : ''
	);
	const uploadedLine = $derived(logo?.updatedAtLabel ? `Uploaded${logo.updatedByName ? ` by ${logo.updatedByName}` : ''} · ${logo.updatedAtLabel}` : '');
	const pickedLine = $derived(picked ? [picked.name, picked.sizeLabel, picked.width && picked.height ? `${picked.width} × ${picked.height}` : null].filter(Boolean).join(' · ') : '');
</script>

<svelte:head>
	<title>Organization · {org.name}</title>
</svelte:head>

<OrgShell {...data.shell} active="settings">
	<SettingsHeader
		title="Organization"
		icon="org"
		subtitle="Make PocketTrail recognisably yours"
		current="organization"
		can={data.can}
		slug={org.slug}
	/>

	{#if data.msg}<Notice tone="success">{data.msg}</Notice>{/if}

	<div class="stack">
		<section class="panel" aria-labelledby="logo-heading">
			<div class="panel__head"><Icon name="org" size={16} /><h2 id="logo-heading">Organization logo</h2></div>
			<div class="panel__body logo">
				<p class="logo__lede">Shown beside PocketTrail in the app header, organization switcher, invitations and member emails.</p>

				{#if logo}
					<div class="logo__current">
						<figure class="logo__tile">
							<OrgAvatar name={org.name} logoUrl={logo.url} size={96} />
							<figcaption>Current logo</figcaption>
						</figure>
						<div class="logo__details">
							<p class="logo__file"><strong>{fileLine}</strong></p>
							{#if uploadedLine}<p class="logo__meta">{uploadedLine}</p>{/if}
							<div class="logo__actions">
								<label class="btn" for="logo-file"><Icon name="upload" size={16} />Replace</label>
								<form method="POST" action="?/remove" use:submit={{ confirm: `Remove the logo? ${org.name} falls back to “${monogram}”.`, confirmLabel: 'Remove' }}>
									<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
									<button type="submit" class="btn"><Icon name="close" size={16} />Remove logo</button>
								</form>
							</div>
							<p class="logo__meta">Removing it falls back to the initials monogram “{monogram}”.</p>
						</div>
					</div>
				{:else}
					<div class="logo__current">
						<figure class="logo__tile">
							<OrgAvatar name={org.name} logoUrl={null} size={96} />
							<figcaption>No logo yet</figcaption>
						</figure>
						<div class="logo__details">
							<p class="logo__file"><strong>Initials monogram “{monogram}”</strong></p>
							<p class="logo__meta">PocketTrail shows this until you upload a logo.</p>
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
						<span class="dropzone__title">Drop a new logo here, or <u>choose a file</u></span>
						<span class="dropzone__hint">{LOGO_FORMATS_LABEL} · square, at least {LOGO_RECOMMENDED_SIDE_PX} × {LOGO_RECOMMENDED_SIDE_PX} px · up to 1 MB</span>
					</label>
					<input
						bind:this={input}
						class="visually-hidden"
						id="logo-file"
						type="file"
						name="logo"
						accept={LOGO_ACCEPT}
						aria-describedby="logo-help"
						onchange={(event) => pick(event.currentTarget.files?.[0])}
					/>
					<p id="logo-help" class="visually-hidden">Choose a {LOGO_FORMATS_LABEL} file of at most 1 MB, then press Save logo.</p>

					{#if problem}<p class="logo__problem" role="alert">{problem}</p>{/if}

					{#if picked}
						<div class="logo__picked" aria-live="polite">
							<span class="logo__preview"><img src={picked.url} alt="Preview of the selected logo" /></span>
							<div>
								<p class="logo__file"><strong>{pickedLine}</strong></p>
								{#if advice}<p class="logo__advice">{advice}</p>{/if}
							</div>
						</div>
					{/if}

					<div class="form-actions">
						<Button type="submit" variant="default" disabled={!!problem}><Icon name="check" size={16} />Save logo</Button>
						{#if picked || problem}<button type="reset" class="btn">Cancel</button>{/if}
					</div>
				</form>

				<div class="logo__where">
					<h3>Where it appears</h3>
					<div class="logo__chips">
						<div>
							<span class="logo__chip"><OrgAvatar name={org.name} logoUrl={logo?.url ?? null} size={28} />{org.name}</span>
							<span class="logo__caption">App header &amp; org switcher</span>
						</div>
						{#if logo}
							<div>
								<span class="logo__chip"><OrgAvatar name={org.name} logoUrl={null} size={28} />{org.name}</span>
								<span class="logo__caption">Fallback when no logo</span>
							</div>
						{/if}
					</div>
					<p class="logo__note">Never shown on the sign-in page. Members see it after they sign in and in invitation and digest emails. The image file is public to anyone who has its link, so upload only what you are happy to share.</p>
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
	.logo__form:has(#logo-file:focus-visible) .dropzone {
		border-color: var(--focus);
		background: var(--surface-2);
	}

	.logo__form:has(#logo-file:focus-visible) .dropzone {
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
		background: #fff;
		box-shadow: inset 0 0 0 1px rgb(24 24 27 / 0.1);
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

		.logo__actions :global(.btn),
		.logo__actions :global(button) {
			min-height: 44px;
		}
	}
</style>
