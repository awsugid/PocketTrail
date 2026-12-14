<script lang="ts">
	import Icon from './Icon.svelte';
	import { fmtMoment } from '#lib/fmt.ts';
	import * as m from '#lib/paraglide/messages.js';
	type EvidenceItem = { id: string; url: string; filename: string; contentType: string | null; sizeBytes?: number | null; note?: string | null; uploadedBy?: string | null; createdAt?: string | null };
	let { items, emptyText }: { items: EvidenceItem[]; emptyText?: string } = $props();
	let dialog: HTMLDialogElement;
	let index = $state(0);
	let trigger: HTMLAnchorElement | undefined;
	const current = $derived(items[index]);
	const image = (type: string | null) => type === 'image/png' || type === 'image/jpeg';
	function open(i: number, button: HTMLAnchorElement) {
		trigger = button;
		index = i;
		dialog.showModal();
	}
	function move(delta: number) { index = (index + delta + items.length) % items.length; }
	function keydown(event: KeyboardEvent) {
		if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
			if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
			event.preventDefault();
			move(event.key === 'ArrowLeft' ? -1 : 1);
		}
	}
</script>

{#if items.length === 0}
	<p class="muted">{emptyText ?? m.evidence_empty()}</p>
{:else}
	<div class="gallery">
		{#each items as item, i (item.id)}
			<a class="gallery__tile" href={item.url} aria-label={m.evidence_open_aria({ filename: item.filename })} onclick={(event) => { event.preventDefault(); open(i, event.currentTarget); }}>
				{#if image(item.contentType)}<img src={item.url} loading="lazy" alt={item.filename} />{:else}<span class="gallery__placeholder"><Icon name="file" size={28} /></span>{/if}
				<span>{item.filename}</span>
			</a>
		{/each}
	</div>
{/if}
<dialog bind:this={dialog} class="gallery-dialog" onkeydown={keydown} onclose={() => trigger?.focus()} aria-label={m.evidence_preview_label()}>
	{#if current}
		<header class="gallery-dialog__header">
			<div><strong>{current.filename}</strong><p class="muted tabular-nums">{current.sizeBytes != null ? `${(current.sizeBytes / 1024).toFixed(1)} KB · ` : ''}{current.uploadedBy ?? m.evidence_unknown_uploader()}{current.createdAt ? ` · ${fmtMoment(current.createdAt)}` : ''}</p></div>
			<a class="btn btn--sm" href="{current.url}?download=1" download>{m.evidence_download()}</a>
			<button class="btn btn--sm" type="button" aria-label={m.evidence_close_aria()} onclick={() => dialog.close()}>{m.evidence_close()}</button>
		</header>
		<div class="gallery-dialog__body">
			{#if image(current.contentType)}<img src={current.url} alt={current.filename} />{:else if current.contentType === 'application/pdf'}<iframe src={current.url} title={current.filename}></iframe>{:else}<Icon name="file" size={48} />{/if}
		</div>
		{#if items.length > 1 || current.note}
			<footer class="gallery-dialog__footer">
				{#if items.length > 1}
					<button class="btn btn--sm" type="button" aria-label={m.evidence_previous_aria()} onclick={() => move(-1)}>{m.evidence_previous()}</button>
					<span class="tabular-nums count">{index + 1} / {items.length}</span>
					<button class="btn btn--sm" type="button" aria-label={m.evidence_next_aria()} onclick={() => move(1)}>{m.evidence_next()}</button>
				{/if}
				{#if current.note}<p>{current.note}</p>{/if}
			</footer>
		{/if}
	{/if}
</dialog>

<style>
	.gallery { display: grid; grid-template-columns: repeat(auto-fill, minmax(112px, 1fr)); gap: 12px; }
	.gallery__tile { display: flex; flex-direction: column; gap: 8px; min-width: 0; border: 1px solid var(--border); border-radius: var(--radius-panel); background: var(--surface); padding: 8px; cursor: pointer; color: var(--text); text-align: left; text-decoration: none; transition: border-color 140ms var(--ease), background-color 140ms var(--ease); }
	.gallery__tile:hover { background: var(--surface-2); border-color: var(--border-strong); }
	.gallery__tile img { width: 100%; height: 92px; object-fit: cover; border-radius: 4px; background: var(--surface-2); }
	.gallery__placeholder { display: grid; place-items: center; width: 100%; height: 92px; border-radius: 4px; background: var(--surface-2); color: var(--text-secondary); }
	.gallery__tile > span:last-child { display: block; overflow-wrap: anywhere; font-size: 12px; line-height: 1.4; }
	.gallery__tile:focus-visible, .gallery-dialog button:focus-visible, .gallery-dialog a:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
	.gallery-dialog { margin: auto; width: min(96vw, 1200px); height: 92vh; max-width: none; max-height: none; padding: 0; border: 1px solid var(--border); border-radius: var(--radius-panel); background: var(--surface); color: var(--text); box-shadow: var(--shadow-menu); }
	.gallery-dialog[open] { display: flex; flex-direction: column; }
	.gallery-dialog::backdrop { background: rgb(24 24 27 / 0.68); }
	.gallery-dialog__header, .gallery-dialog__footer { display: flex; align-items: center; flex-wrap: wrap; flex-shrink: 0; gap: 8px 12px; padding: 12px 16px; }
	.gallery-dialog__header { border-bottom: 1px solid var(--border); }
	.gallery-dialog__footer { border-top: 1px solid var(--border); }
	.gallery-dialog__header > div { flex: 1; min-width: 0; overflow-wrap: anywhere; }
	.gallery-dialog__header strong { font-weight: 600; }
	.gallery-dialog__header p { margin: 0; font-size: 12px; }
	.gallery-dialog__body { display: grid; place-items: center; flex: 1; min-height: 0; background: var(--surface-2); overflow: hidden; }
	.gallery-dialog__body img { max-width: 100%; max-height: 100%; object-fit: contain; }
	.gallery-dialog__body iframe { width: 100%; height: 100%; border: 0; }
	.gallery-dialog__footer p { width: 100%; margin: 0; overflow-wrap: anywhere; }
	@media (max-width: 639px) { .gallery-dialog { width: 100vw; height: 100dvh; border-radius: 0; border: 0; } }
</style>
