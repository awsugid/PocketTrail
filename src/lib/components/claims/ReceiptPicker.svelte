<script lang="ts" module>
	import { CLAIM_RECEIPT_CONTENT_TYPES, CLAIM_RECEIPT_MAX_BYTES } from '#lib/claims.ts';

	const EXTENSION_TYPES: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };

	/** Same list as the server's `validateClaimUpload` (CLAIM_RECEIPT_CONTENT_TYPES); the browser's type, else the extension. */
	export function receiptTypeSupported(file: File): boolean {
		const type = file.type || EXTENSION_TYPES[file.name.split('.').pop()?.toLowerCase() ?? ''] || '';
		return (CLAIM_RECEIPT_CONTENT_TYPES as readonly string[]).includes(type);
	}

	/** The claim error code a picked file would fail with on the server, or null when it may be sent. */
	export function receiptProblem(file: File | null): 'file_type_unsupported' | 'file_too_large' | null {
		if (!file) return null;
		if (!receiptTypeSupported(file)) return 'file_type_unsupported';
		return file.size > CLAIM_RECEIPT_MAX_BYTES ? 'file_too_large' : null;
	}
</script>

<script lang="ts">
	// "Foto struknya": one receipt per claim. A big tap target opens the camera on
	// phones (capture); a second, quieter choice picks a photo or PDF from the
	// gallery/files. Both inputs post as `receipt`; the server takes the one that
	// has a file. After a pick the photo is previewed (PDFs show their name).
	// Without JavaScript a plain file input is shown instead.
	import { enhanced } from '#lib/controls.svelte.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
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

	let camera = $state<HTMLInputElement | null>(null);
	let picker = $state<HTMLInputElement | null>(null);
	let previewUrl = $state<string | null>(null);
	const problem = $derived(receiptProblem(file));
	const tooBig = $derived(problem === 'file_too_large');
	const badType = $derived(problem === 'file_type_unsupported');
	const isPdf = $derived(file !== null && (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)));

	function show(next: File | null) {
		if (previewUrl) URL.revokeObjectURL(previewUrl);
		previewUrl = next && next.type.startsWith('image/') ? URL.createObjectURL(next) : null;
		file = next;
	}

	function picked(from: HTMLInputElement | null, other: HTMLInputElement | null) {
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
		<Input id="{id}-plain" type="file" name="receipt" accept="image/*,application/pdf" />
		<p class="hint">{m.claim_receipt_hint()}</p>
	</div>
{:else}
	<div class="receipt" class:receipt--invalid={invalid || problem !== null} data-field="receipt">
		<!-- Kept mounted (hidden) so the chosen file still posts with the form. -->
		<Input bind:ref={camera} id="{id}-camera" class="visually-hidden" type="file" name="receipt" accept="image/*,application/pdf" capture="environment" tabindex={-1} onchange={() => picked(camera, picker)} />
		<Input bind:ref={picker} id="{id}-file" class="visually-hidden" type="file" name="receipt" accept="image/*,application/pdf" tabindex={-1} onchange={() => picked(picker, camera)} />

		{#if file}
			<div class="receipt__picked">
				{#if previewUrl}
					<img class="receipt__img" src={previewUrl} alt={m.claim_receipt_preview_alt()} />
				{:else}
					<div class="receipt__doc"><Icon name="file" size={24} />{#if isPdf}<span>PDF</span>{/if}</div>
				{/if}
				<div class="receipt__meta">
					<strong class="receipt__name">{file.name}</strong>
					<span class="hint">{fmtSize(file.size)}</span>
					{#if tooBig}<span class="receipt__error" role="alert">{m.claim_error_file_too_large()}</span>{/if}
					{#if badType}<span class="receipt__error" role="alert">{m.claim_error_file_type_unsupported()}</span>{/if}
					<Button variant="link" size="sm" type="button" onclick={clear}><Icon name="refresh" size={14} />{m.claim_receipt_change()}</Button>
				</div>
			</div>
		{:else}
			<Button variant="outline" type="button" id="{id}-tap" class="receipt__tap" onclick={() => camera?.click()} aria-describedby="{id}-hint">
				<span class="receipt__icon"><Icon name="camera" size={24} /></span>
				<span class="receipt__title">{replacing ? m.claim_receipt_replace_label() : m.claim_receipt_label()}</span>
				<span class="receipt__sub">{m.claim_receipt_tap()}</span>
			</Button>
			<Button variant="link" size="sm" type="button" class="receipt__pick" onclick={() => picker?.click()}><Icon name="upload" size={14} />{m.claim_receipt_pick_file()}</Button>
		{/if}
		<!-- The accepted types stay visible, also after a pick, so a rejected file says what to use instead. -->
		<p class="hint" id="{id}-hint">{m.claim_receipt_hint()}</p>
	</div>
{/if}

<style>
	.receipt :global(.receipt__pick) {
		align-self: flex-start;
	}
	.receipt {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.receipt :global(.receipt__tap) {
		display: flex;
		height: auto;
		white-space: normal;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 8px;
		width: 100%;
		min-height: 168px;
		padding: 20px 16px;
		border: 1.5px dashed var(--control-edge);
		border-radius: var(--radius-control);
		background: var(--surface-2);
		color: var(--text);
		font: inherit;
		cursor: pointer;
		transition: background-color 120ms var(--ease), border-color 120ms var(--ease);
	}
	.receipt :global(.receipt__tap:hover) {
		border-color: var(--text);
		background: var(--surface);
	}
	.receipt--invalid :global(.receipt__tap),
	.receipt--invalid .receipt__picked {
		border-color: var(--danger);
	}
	.receipt__icon {
		display: grid;
		place-items: center;
		width: 52px;
		height: 52px;
		border: 1px solid var(--border);
		border-radius: 50%;
		background: var(--surface);
		color: var(--accent);
	}
	.receipt__title {
		font-size: 16px;
		font-weight: 600;
	}
	.receipt__sub {
		color: var(--text-secondary);
		font-size: 13px;
	}
	.receipt__picked {
		display: flex;
		gap: 16px;
		align-items: flex-start;
		padding: 12px;
		border: 1px solid var(--border);
		border-radius: var(--radius-control);
		background: var(--surface);
	}
	.receipt__img,
	.receipt__doc {
		flex: none;
		width: 112px;
		height: 140px;
		border: 1px solid var(--border);
		border-radius: var(--radius-control);
		background: var(--surface-2);
	}
	.receipt__img {
		object-fit: contain;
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
