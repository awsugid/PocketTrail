<script lang="ts">
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Textarea } from '#lib/components/ui/textarea/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import Select from '#lib/components/ui/FormSelect.svelte';
	import Empty from '#lib/components/Empty.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import ImportStepper from '#lib/components/imports/ImportStepper.svelte';
	import Notice from '#lib/components/Notice.svelte';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import { enhanced } from '#lib/controls.svelte.ts';
	import { submit } from '#lib/forms.ts';
	import { stack } from '#lib/table.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const base = $derived(`/org/${data.shell.org.slug}/imports`);

	let fileInput: HTMLInputElement | undefined = $state();
	let selectedFileName = $state('');
	let dragging = $state(false);
	let statementText = $state('');
	let status = $state('');
	let busy = $state(false);
	let extractionFailed = $state(false);
	// Set once extraction has run or failed: the text fold has nothing to show before.
	let extractionRan = $state(false);
	// A password-protected PDF asks for its password inline, then retries extract().
	let needsPassword = $state(false);
	let password = $state('');

	type PdfModule = {
		GlobalWorkerOptions: { workerSrc: string };
		getDocument(options: { data: ArrayBuffer; password?: string; isEvalSupported: boolean }): { promise: Promise<PdfDocument> };
	};
	interface PdfPage {
		getTextContent(): Promise<{ items: unknown[] }>;
	}
	interface PdfDocument {
		numPages: number;
		getPage(page: number): Promise<PdfPage>;
	}
	type ExtractionApi = { itemsToText(items: unknown[]): string };

	async function loadModule<T>(path: string): Promise<T> {
		return (await import(/* @vite-ignore */ path)) as T;
	}

	class PasswordNeeded extends Error {}

	async function readFile(file: File, pdfPassword: string): Promise<{ text: string; pages: number }> {
		const lib = await loadModule<PdfModule>('/vendor/pdf.min.mjs');
		lib.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs';
		const helper = (window as unknown as { PocketTrailExtraction?: ExtractionApi }).PocketTrailExtraction;
		if (!helper) throw new Error('the statement text helper did not load');
		const buffer = await file.arrayBuffer();
		let pdf: PdfDocument;
		try {
			pdf = await lib.getDocument({ data: buffer, password: pdfPassword || undefined, isEvalSupported: false }).promise;
		} catch (cause) {
			if ((cause as { name?: string } | null)?.name === 'PasswordException') throw new PasswordNeeded();
			throw cause;
		}
		const pages: string[] = [];
		for (let page = 1; page <= pdf.numPages; page += 1) {
			const content = await (await pdf.getPage(page)).getTextContent();
			pages.push(helper.itemsToText(content.items));
		}
		return { text: pages.join('\n'), pages: pdf.numPages };
	}

	async function extract() {
		const file = fileInput?.files?.[0];
		if (!file) {
			selectedFileName = '';
			return;
		}
		selectedFileName = file.name;
		busy = true;
		extractionFailed = false;
		needsPassword = false;
		statementText = '';
		status = `Extracting ${file.name}…`;
		try {
			const result = await readFile(file, password);
			extractionRan = true;
			password = '';
			statementText = result.text;
			status = `Extracted ${file.name} (${result.pages} page${result.pages === 1 ? '' : 's'}) with preserved rows.`;
		} catch (cause) {
			if (cause instanceof PasswordNeeded) {
				status = `${file.name} is password-protected${password ? '; that password did not open it' : ''}.`;
				needsPassword = true;
				password = '';
				return;
			}
			extractionRan = true;
			extractionFailed = true;
			status = `Could not read the file${cause instanceof Error && cause.message ? `: ${cause.message.replace(/[.\s]+$/, '')}` : ''}. Paste the statement text manually instead.`;
		} finally {
			busy = false;
		}
	}

	function handleDrop(event: DragEvent) {
		event.preventDefault();
		dragging = false;
		const file = event.dataTransfer?.files?.[0];
		if (!file || !fileInput) return;
		const transfer = new DataTransfer();
		transfer.items.add(file);
		fileInput.files = transfer.files;
		void extract();
	}

	function focusOnMount(node: HTMLElement) {
		node.focus();
	}
</script>

<svelte:head>
	<title>Import a Jago statement · {data.shell.org.name}</title>
	<script src="/extraction.cjs"></script>
</svelte:head>

<OrgShell {...data.shell} active="imports">
	<PageHead title="Import a Jago statement" icon="imports" />
	<ImportStepper step={1} />

	{#if data.msg}<Notice tone="success">{data.msg}</Notice>{/if}

	<div class="stack">
		<section class="panel import-panel" aria-labelledby="stage-heading">
			<div class="panel__head"><Icon name="upload" size={16} /><h2 id="stage-heading">Choose a statement PDF</h2></div>
			<div class="panel__body">
				{#if data.pockets.length === 0}
					<Notice tone="warning">Create a pocket in <a href="/org/{data.shell.org.slug}/settings/pockets">Settings › Pockets</a> before importing.</Notice>
				{:else}
					<form method="POST" action={base} enctype="multipart/form-data" class="form" use:submit>
						<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
						<div class="form-grid">
							<div class="field">
								<Label for="import-pocket">Pocket</Label>
								<Select id="import-pocket" name="pocket_id" items={data.pockets.map((pocket) => ({ value: String(pocket.id), label: pocket.name }))} required />
							</div>
							<div class="field">
								<Label for="import-file">Jago statement PDF</Label>
								<div
									class="dropzone"
									class:dropzone--dragging={dragging}
									class:dropzone--selected={selectedFileName !== ''}
									role="presentation"
									ondragover={(event) => { event.preventDefault(); dragging = true; }}
									ondragleave={() => { dragging = false; }}
									ondrop={handleDrop}
								>
									<input
										class="dropzone__input"
										id="import-file"
										name="file"
										type="file"
										accept="application/pdf,.pdf"
										required
										bind:this={fileInput}
										onchange={extract}
										aria-describedby="import-status"
									/>
									<div class="dropzone__content" aria-hidden="true">
										<span class="dropzone__icon"><Icon name={selectedFileName ? 'file' : 'upload'} size={20} /></span>
										<strong class="dropzone__title">{selectedFileName || 'Drop your Jago PDF here'}</strong>
										<span class="btn btn--sm dropzone__btn">{selectedFileName ? 'Change PDF' : 'Choose PDF'}</span>
										<span class="dropzone__meta">Original Jago statement PDF · up to 10 MB</span>
									</div>
								</div>
							</div>
						</div>
						{#if needsPassword}
							<div class="field">
								<Label for="import-password">PDF password</Label>
								<div class="input-row">
									<Input
										class=""
										id="import-password"
										type="password"
										autocomplete="off"
										bind:value={password}
										onkeydown={(event) => {
											if (event.key === 'Enter') {
												event.preventDefault();
												extract();
											}
										}}
										{@attach (element) => { focusOnMount(element); }}
									/>
									<Button class="" type="button" disabled={busy || password === ''} onclick={extract} variant="outline"><Icon name="check" size={16} />Unlock</Button>
								</div>
							</div>
						{/if}
						<p class="hint" id="import-status" role="status" aria-live="polite">{status || 'Nothing is added until you confirm.'}</p>
						{#if extractionRan || !enhanced.on}
							<details class="fold" open={extractionFailed || !enhanced.on}>
								<summary>Extracted text</summary>
								<Textarea class="mono-area" name="statement_text" rows={8} aria-label="Extracted statement text" bind:value={statementText}></Textarea>
							</details>
						{/if}
						<div class="form-actions">
							<Button class="" type="submit" disabled={busy || (extractionFailed && statementText.trim() === '')} variant="default">
								<Icon name="upload" size={16} />Preview transactions
							</Button>
						</div>
					</form>
				{/if}
			</div>
		</section>

		<section class="panel" aria-labelledby="batches-heading">
			<div class="panel__head">
				<Icon name="history" size={16} /><h2 id="batches-heading">Import history</h2>
				<span class="count">{data.batches.length}</span>
			</div>
			{#if data.batches.length === 0}
				<Empty icon="imports" title="No imports yet" inline />
			{:else}
				<div class="table-scroll">
					<table class="ledger stack" use:stack>
						<caption class="visually-hidden">Statement imports, newest first</caption>
						<thead>
							<tr>
								<th scope="col">Filename</th>
								<th scope="col">Pocket</th>
								<th scope="col">Date</th>
								<th scope="col">Outcome</th>
							</tr>
						</thead>
						<tbody>
							{#each data.batches as batch (batch.id)}
								<tr>
									<td class="row-identity">
										<a href="{base}/{batch.id}">{batch.filename}</a>
										<span class="cell__sub">#{batch.id} · {batch.byName}</span>
									</td>
									<td data-label="Pocket">{batch.pocketName}</td>
									<td class="cell--nowrap" data-label="Date">{batch.createdAtLabel}</td>
									<td data-label="Outcome">
										<span class="badge badge--{batch.status === 'committed' ? 'approved' : 'review'}">
											<Icon name={batch.status === 'committed' ? 'check' : 'history'} size={12} />
											{batch.status === 'committed' ? `Imported ${batch.counts.imported ?? 0}` : 'Awaiting confirmation'}
										</span>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</section>
	</div>
</OrgShell>

<style>
	.import-panel { max-width: 640px; }
	.import-panel .form-grid { grid-template-columns: 1fr; }
	.dropzone {
		position: relative;
		border: 1.5px dashed var(--control-edge);
		border-radius: var(--radius-panel);
		background: var(--bg);
		padding: 24px 16px;
		transition: border-color 140ms, background-color 140ms;
	}
	.dropzone:hover,
	.dropzone--dragging {
		border-color: var(--primary);
		background: var(--surface-2);
	}
	.dropzone--selected {
		border-style: solid;
		border-color: var(--border-strong);
		background: var(--surface);
	}
	.dropzone:focus-within {
		outline: 2px solid var(--focus);
		outline-offset: 2px;
	}
	.dropzone__input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		opacity: 0;
		cursor: pointer;
	}
	.dropzone__content {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		text-align: center;
		pointer-events: none;
	}
	.dropzone__icon {
		display: grid;
		place-items: center;
		width: 40px;
		height: 40px;
		border-radius: 50%;
		background: var(--surface-2);
		color: var(--text);
	}
	.dropzone__title {
		font-size: 14px;
		font-weight: 600;
		color: var(--text);
		overflow-wrap: anywhere;
	}
	.dropzone__btn {
		margin-top: 2px;
	}
	.dropzone__meta {
		font-size: 12px;
		color: var(--text-secondary);
	}
</style>
