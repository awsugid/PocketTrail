<script lang="ts">
	// "Foto struknya": one receipt per claim. A big tap target opens the camera on
	// phones (capture); a second, quieter choice picks a photo or PDF from the
	// gallery/files. Both inputs post as `receipt`; the server takes the one that
	// has a file. After a pick the photo is previewed (PDFs show their name).
	// Without JavaScript a plain file input is shown instead.
	import { enhanced } from '#lib/controls.svelte.ts';
	import { CLAIM_RECEIPT_MAX_BYTES } from '#lib/claims.ts';
	import { fmtSize } from '#lib/fmt.ts';
	import Icon from '#lib/components/Icon.svelte';
	import * as m from '#lib/paraglide/messages.js';

	interface Props {
		/** The picked file (null until picked). */
		file?: File | null;
		/** Set when the server or a client check rejected the file. */
		invalid?: boolean;
		/** Revise form: a receipt is already on the claim, picking one replaces it. */
		replacing?: boolean;
		id?: string;
	}

	let { file = $bindable(null), invalid = false, replacing = false, id = 'receipt' }: Props = $props();

	let camera = $state<HTMLInputElement>();
	let picker = $state<HTMLInputElement>();
	let previewUrl = $state<string | null>(null);
	const tooBig = $derived(file !== null && file.size > CLAIM_RECEIPT_MAX_BYTES);
	const isPdf = $derived(file !== null && (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)));

	function show(next: File | null) {
		if (previewUrl) URL.revokeObjectURL(previewUrl);
		previewUrl = next && next.type.startsWith('image/') ? URL.createObjectURL(next) : null;
		file = next;
	}

	function picked(from: HTMLInputElement | undefined, other: HTMLInputElement | undefined) {
		if (other) other.value = '';
		show(from?.files?.[0] ?? null);
	}

	/** Forget the pick (after a successful submit, or "Ganti struk"). */
	export function clear() {
		if (camera) camera.value = '';
		if (picker) picker.value = '';
		show(null);
	}

	$effect(() => () => {
		if (previewUrl) URL.revokeObjectURL(previewUrl);
	});
</script>

{#if !enhanced.on}
	<div class="field">
		<label for="{id}-plain">{replacing ? m.claim_receipt_replace_label() : m.claim_receipt_label()}</label>
		<input id="{id}-plain" type="file" name="receipt" accept="image/*,application/pdf" />
		<p class="hint">{m.claim_receipt_hint()}</p>
	</div>
{:else}
	<div class="receipt" class:receipt--invalid={invalid || tooBig} data-field="receipt">
		<!-- Kept mounted (hidden) so the chosen file still posts with the form. -->
		<input bind:this={camera} id="{id}-camera" class="visually-hidden" type="file" name="receipt" accept="image/*,application/pdf" capture="environment" tabindex="-1" onchange={() => picked(camera, picker)} />
		<input bind:this={picker} id="{id}-file" class="visually-hidden" type="file" name="receipt" accept="image/*,application/pdf" tabindex="-1" onchange={() => picked(picker, camera)} />

		{#if file}
			<div class="receipt__picked">
				{#if previewUrl}
					<img class="receipt__img" src={previewUrl} alt={m.claim_receipt_preview_alt()} />
				{:else}
					<div class="receipt__doc"><Icon name="file" size={28} />{#if isPdf}<span>PDF</span>{/if}</div>
				{/if}
				<div class="receipt__meta">
					<strong class="receipt__name">{file.name}</strong>
					<span class="hint">{fmtSize(file.size)}</span>
					{#if tooBig}<span class="receipt__error" role="alert">{m.claim_error_file_too_large()}</span>{/if}
					<button type="button" class="link-button" onclick={clear}><Icon name="refresh" size={14} />{m.claim_receipt_change()}</button>
				</div>
			</div>
		{:else}
			<button type="button" id="{id}-tap" class="receipt__tap" onclick={() => camera?.click()} aria-describedby="{id}-hint">
				<span class="receipt__icon"><Icon name="camera" size={30} /></span>
				<span class="receipt__title">{replacing ? m.claim_receipt_replace_label() : m.claim_receipt_label()}</span>
				<span class="receipt__sub">{m.claim_receipt_tap()}</span>
			</button>
			<p class="hint receipt__alt" id="{id}-hint">
				<button type="button" class="link-button" onclick={() => picker?.click()}><Icon name="upload" size={14} />{m.claim_receipt_pick_file()}</button>
				<span>{m.claim_receipt_hint()}</span>
			</p>
		{/if}
	</div>
{/if}

<style>
	.receipt .link-button {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		min-height: 32px;
	}
	.receipt {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.receipt__tap {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 6px;
		width: 100%;
		min-height: 168px;
		padding: 20px 16px;
		border: 1.5px dashed var(--control-edge);
		border-radius: var(--radius-panel);
		background: var(--surface-2);
		color: var(--text);
		font: inherit;
		cursor: pointer;
		transition: background-color 120ms, border-color 120ms;
	}
	.receipt__tap:hover {
		border-color: var(--text);
		background: var(--surface);
	}
	.receipt--invalid .receipt__tap,
	.receipt--invalid .receipt__picked {
		border-color: var(--danger);
	}
	.receipt__icon {
		display: grid;
		place-items: center;
		width: 56px;
		height: 56px;
		border-radius: 50%;
		background: var(--surface);
		color: var(--accent);
		box-shadow: 0 0 0 1px var(--border);
	}
	.receipt__title {
		font-size: 16px;
		font-weight: 650;
	}
	.receipt__sub {
		color: var(--text-secondary);
		font-size: 13px;
	}
	.receipt__alt {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 10px;
	}
	.receipt__picked {
		display: flex;
		gap: 14px;
		align-items: flex-start;
		padding: 10px;
		border: 1px solid var(--border);
		border-radius: var(--radius-panel);
		background: var(--surface);
	}
	.receipt__img,
	.receipt__doc {
		flex: none;
		width: 112px;
		height: 140px;
		border-radius: var(--radius-control);
		background: var(--surface-2);
	}
	.receipt__img {
		object-fit: cover;
	}
	.receipt__doc {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 4px;
		color: var(--text-secondary);
		font-size: 12px;
		font-weight: 600;
	}
	.receipt__meta {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 4px;
		min-width: 0;
	}
	.receipt__name {
		overflow-wrap: anywhere;
		font-weight: 600;
	}
	.receipt__error {
		color: var(--danger);
		font-size: 13px;
	}
</style>
