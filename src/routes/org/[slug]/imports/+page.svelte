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
	import * as m from '#lib/paraglide/messages.js';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const base = $derived(`/org/${data.shell.org.slug}/imports`);

	let fileInput = $state<HTMLInputElement | null>(null);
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
		if (!helper) throw new Error(m.import_helper_missing());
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
		status = m.import_status_extracting({ name: file.name });
		try {
			const result = await readFile(file, password);
			extractionRan = true;
			password = '';
			statementText = result.text;
			status = (result.pages === 1 ? m.import_status_done_one : m.import_status_done_other)({ name: file.name, pages: result.pages });
		} catch (cause) {
			if (cause instanceof PasswordNeeded) {
				status = (password ? m.import_status_password_wrong : m.import_status_password)({ name: file.name });
				needsPassword = true;
				password = '';
				return;
			}
			extractionRan = true;
			extractionFailed = true;
			status = cause instanceof Error && cause.message ? m.import_status_failed_reason({ reason: cause.message.replace(/[.\s]+$/, '') }) : m.import_status_failed();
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
	<title>{m.import_title()} · {data.shell.org.name}</title>
	<script src="/extraction.cjs"></script>
</svelte:head>

<OrgShell {...data.shell} active="imports">
	<PageHead title={m.import_title()} icon="imports" />
	<ImportStepper step={1} />

	{#if data.msg}<Notice tone="success">{data.msg}</Notice>{/if}

	<div class="stack">
		<section class="panel import-panel" aria-labelledby="stage-heading">
			<div class="panel__head"><Icon name="upload" size={16} /><h2 id="stage-heading">{m.import_stage_heading()}</h2></div>
			<div class="panel__body">
				{#if data.pockets.length === 0}
					<Notice tone="warning">{m.import_no_pocket_before()}<a href="/org/{data.shell.org.slug}/settings/pockets">{m.new_no_pocket_link()}</a>{m.import_no_pocket_after()}</Notice>
				{:else}
					<form method="POST" action={base} enctype="multipart/form-data" class="form" use:submit>
						<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
						<div class="form-grid">
							<div class="field">
								<Label for="import-pocket">{m.new_pocket()} <span class="req" aria-hidden="true">*</span></Label>
								<Select id="import-pocket" name="pocket_id" items={data.pockets.map((pocket) => ({ value: String(pocket.id), label: pocket.name }))} required />
							</div>
							<div class="field">
								<Label for="import-file">{m.import_file_label()} <span class="req" aria-hidden="true">*</span></Label>
								<div
									class="dropzone"
									class:dropzone--dragging={dragging}
									class:dropzone--selected={selectedFileName !== ''}
									role="presentation"
									ondragover={(event) => { event.preventDefault(); dragging = true; }}
									ondragleave={() => { dragging = false; }}
									ondrop={handleDrop}
								>
									<Input
										class="absolute inset-0 h-full w-full cursor-pointer opacity-0"
										id="import-file"
										name="file"
										type="file"
										accept="application/pdf,.pdf"
										required
										bind:ref={fileInput}
										onchange={extract}
										aria-describedby="import-status"
									/>
									<div class="dropzone__content" aria-hidden="true">
										<span class="dropzone__icon"><Icon name={selectedFileName ? 'file' : 'upload'} size={20} /></span>
										<strong class="dropzone__title">{selectedFileName || m.import_drop()}</strong>
										<Button variant="outline" size="sm" tabindex={-1} aria-hidden="true">{selectedFileName ? m.import_change_pdf() : m.import_choose_pdf()}</Button>
										<span class="dropzone__meta">{m.import_file_meta()}</span>
									</div>
								</div>
							</div>
						</div>
						{#if needsPassword}
							<div class="field">
								<Label for="import-password">{m.import_password()}</Label>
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
									<Button class="" type="button" disabled={busy || password === ''} onclick={extract} variant="outline"><Icon name="check" size={16} />{m.import_unlock()}</Button>
								</div>
							</div>
						{/if}
						<p class="hint" id="import-status" role="status" aria-live="polite">{status || m.import_status_default()}</p>
						{#if extractionRan || !enhanced.on}
							<details class="fold" open={extractionFailed || statementText.trim() === '' || !enhanced.on}>
								<summary>{m.import_text_summary()}</summary>
								<Textarea class="mono-area" name="statement_text" rows={8} aria-label={m.import_text_label()} required bind:value={statementText}></Textarea>
							</details>
						{/if}
						<div class="form-actions">
							<Button class="" type="submit" disabled={busy} variant="default">
								<Icon name="upload" size={16} />{m.import_preview()}
							</Button>
						</div>
					</form>
				{/if}
			</div>
		</section>

		<section class="panel" aria-labelledby="batches-heading">
			<div class="panel__head">
				<Icon name="history" size={16} /><h2 id="batches-heading">{m.import_history()}</h2>
				<span class="count">{data.batches.length}</span>
			</div>
			{#if data.batches.length === 0}
				<Empty icon="imports" title={m.import_history_empty()} inline />
			{:else}
				<div class="table-scroll">
					<table class="ledger stack" use:stack>
						<caption class="visually-hidden">{m.import_history_caption()}</caption>
						<thead>
							<tr>
								<th scope="col">{m.import_col_filename()}</th>
								<th scope="col">{m.new_pocket()}</th>
								<th scope="col">{m.ledger_col_date()}</th>
								<th scope="col">{m.import_col_outcome()}</th>
							</tr>
						</thead>
						<tbody>
							{#each data.batches as batch (batch.id)}
								<tr>
									<td class="row-identity">
										<a href="{base}/{batch.id}">{batch.filename}</a>
										<span class="cell__sub">#{batch.id} · {batch.byName}</span>
									</td>
									<td data-label={m.new_pocket()}>{batch.pocketName}</td>
									<td class="cell--nowrap" data-label={m.ledger_col_date()}>{batch.createdAtLabel}</td>
									<td data-label={m.import_col_outcome()}>
										<span class="badge badge--{batch.status === 'committed' ? 'approved' : 'review'}">
											<Icon name={batch.status === 'committed' ? 'check' : 'history'} size={12} />
											{batch.status === 'committed' ? m.import_outcome_imported({ count: batch.counts.imported ?? 0 }) : m.import_outcome_waiting()}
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
		transition: border-color 140ms var(--ease), background-color 140ms var(--ease);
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
		font-weight: 500;
		color: var(--text);
		overflow-wrap: anywhere;
	}
	.dropzone__meta {
		font-size: 12px;
		color: var(--text-secondary);
	}
</style>
