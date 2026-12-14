<script lang="ts">
 import * as Tooltip from '#lib/components/ui/tooltip/index.ts';
 import { Textarea } from '#lib/components/ui/textarea/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	// Dual-mode composer: rich text (contenteditable) and Markdown source,
	// sharing one restricted-Markdown document (src/lib/markdown.ts renders,
	// this component serializes back). No-JS baseline: a native textarea under
	// the same name posts the Markdown source; after hydration the rich
	// surface replaces it. Toolbar + Markdown shortcuts + @mention autocomplete.
	import { renderMarkdown } from '#lib/markdown.ts';
	import { initials } from './list/helpers';
	import { membershipMentionKey, publicMentionHandle } from '#lib/mentions.ts';
	import * as m from '#lib/paraglide/messages.js';
	import { Bold, Italic, Heading1, Heading2, List, ListOrdered, Quote, Code, Link, Send } from '@lucide/svelte';
	const icons = { bold: Bold, italic: Italic, h1: Heading1, h2: Heading2, ul: List, ol: ListOrdered, quote: Quote, code: Code, link: Link } as const;

	interface Member {
		id: number;
		name: string;
		handle: string;
	}

	interface Props {
		name: string;
		id: string;
		label: string;
		/** Initial Markdown source (server-rendered into the textarea). */
		initial?: string;
		placeholder?: string;
		required?: boolean;
		maxlength?: number;
		members?: Member[];
		rows?: number | string;
		hint?: string;
		variant?: 'default' | 'compact';
	}

	let {
		name,
		id,
		label,
		initial = '',
		placeholder = '',
		required = false,
		maxlength = 16000,
		members = [],
		rows = 3,
		hint = '',
		variant = 'default'
	}: Props = $props();

	let textarea = $state<HTMLTextAreaElement>(null!);
	let editor: HTMLDivElement | null = $state(null);
	let mode: 'rich' | 'md' = $state('rich');
	let mounted = $state(false);
	let linkOpen = $state(false);
	let linkUrl = $state('https://');
	let savedRange: Range | null = null;

	interface Tool {
		key: keyof typeof icons;
		title: () => string;
	}
	// ponytail: execCommand is deprecated but universally implemented; the
	// upgrade path is a selection-Range based command layer of the same shape.
	const TOOLS: Tool[] = [
		{ key: 'bold', title: m.composer_tool_bold },
		{ key: 'italic', title: m.composer_tool_italic },
		{ key: 'h1', title: m.composer_tool_h1 },
		{ key: 'h2', title: m.composer_tool_h2 },
		{ key: 'ul', title: m.composer_tool_ul },
		{ key: 'ol', title: m.composer_tool_ol },
		{ key: 'quote', title: m.composer_tool_quote },
		{ key: 'code', title: m.composer_tool_code },
		{ key: 'link', title: m.composer_tool_link }
	];

	// ------------------------------------------------------------- serialize

	function serializeInline(root: Node): string {
		let out = '';
		for (const node of Array.from(root.childNodes)) {
			if (node.nodeType === Node.TEXT_NODE) {
				out += node.textContent ?? '';
			} else if (node instanceof HTMLElement) {
				const tag = node.tagName;
				if (tag === 'STRONG' || tag === 'B') out += `**${serializeInline(node)}**`;
				else if (tag === 'EM' || tag === 'I') out += `*${serializeInline(node)}*`;
				else if (tag === 'CODE') out += `\`${node.textContent ?? ''}\``;
				else if (tag === 'A') out += `[${serializeInline(node)}](${node.getAttribute('href') ?? ''})`;
				else if (node.classList.contains('mention')) out += `@${node.dataset.handle ?? (node.textContent ?? '').replace(/^@/, '')}`;
				else out += serializeInline(node);
			} else {
				out += node.textContent ?? '';
			}
		}
		return out;
	}

	function serializeBlock(el: Element): string {
		switch (el.tagName) {
			case 'H3':
				return `# ${serializeInline(el)}`;
			case 'H4':
				return `## ${serializeInline(el)}`;
			case 'H5':
				return `### ${serializeInline(el)}`;
			case 'BLOCKQUOTE':
				return `> ${serializeInline(el)}`;
			case 'PRE':
				return `\`\`\`\n${el.textContent ?? ''}\n\`\`\``;
			default:
				return serializeInline(el);
		}
	}

	function serialize(): string {
		if (!editor) return textarea.value;
		// Browsers type straight text nodes into an empty contenteditable before
		// any block exists; treat that as one paragraph.
		if (Array.from(editor.children).every((el) => el.matches('span, b, strong, i, em, a, code, br'))) {
					return serializeInline(editor).trim();
				}
		const out: string[] = [];
		for (const el of Array.from(editor.children)) {
			if (el.tagName === 'UL' || el.tagName === 'OL') {
				const items = Array.from(el.children).map(
					(li, i) => `${el.tagName === 'OL' ? `${i + 1}. ` : '- '}${serializeInline(li)}`
				);
				out.push(items.join('\n'));
			} else {
				out.push(serializeBlock(el));
			}
		}
		return out.filter((block) => block.trim() !== '').join('\n\n');
	}

	function syncFromEditor() {
		const value = serialize();
		textarea.value = value;
		textarea.dispatchEvent(new Event('input', { bubbles: true }));
	}

	function renderToEditor(source: string) {
		if (!editor) return;
		editor.innerHTML = renderMarkdown(source, new Map(members.map(m => [membershipMentionKey(m.id), m.name])));
	}

	// ---------------------------------------------------------------- caret

	function currentBlock(): HTMLElement | null {
		const selection = window.getSelection();
		if (!selection || !selection.rangeCount || !editor) return null;
		let node: Node | null = selection.getRangeAt(0).startContainer;
		while (node && node !== editor) {
			if (node instanceof HTMLElement && node.parentElement === editor) return node;
			node = node.parentNode;
		}
		return null;
	}

	function caretToEnd(el: HTMLElement) {
		const range = document.createRange();
		range.selectNodeContents(el);
		range.collapse(false);
		const selection = window.getSelection();
		selection?.removeAllRanges();
		selection?.addRange(range);
	}

	function replaceBlock(block: HTMLElement, tag: string): HTMLElement {
		const next = document.createElement(tag);
		while (block.firstChild) next.appendChild(block.firstChild);
		block.replaceWith(next);
		return next;
	}

	// --------------------------------------------------------------- mention

	let composer: HTMLDivElement;
	let mentionList = $state<HTMLDivElement>();
		let mentionAbove = $state(false);
	let mentionOpen = $state(false);
	const mentionListId = $derived(`${id}-mentions`);
	const optionId = (member: Member) => `${mentionListId}-${member.id}`;
	// Keep provider subjects out of both picker labels and stored text.
	const publicHandle = publicMentionHandle;
	const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
	let mentionQuery = $state('');
	let mentionIndex = $state(0);
	const mentionMatches = $derived(
		members
			.filter((m) => {
				const query = fold(mentionQuery).trim().split(/[ \u00a0]+/);
				if (fold(publicHandle(m.handle)).startsWith(fold(mentionQuery))) return true;
				const words = fold(m.name).match(/[\p{L}\p{N}._-]+/gu) ?? [];
				return words.some((_, start) => query.every((part, i) => words[start + i]?.startsWith(part)));
			})
			.slice(0, 8)
	);

	$effect(() => {
		const list = mentionList;
		if (!list) return;
		const place = () => {
			const rect = composer.getBoundingClientRect();
			const drawer = composer.closest('dialog')?.getBoundingClientRect();
			const viewport = window.visualViewport;
			const top = Math.max(viewport?.offsetTop ?? 0, drawer?.top ?? 0);
			const bottom = Math.min((viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight), drawer?.bottom ?? Infinity);
			const above = rect.top - top - 8;
			const below = bottom - rect.bottom - 8;
			const flip = below < 240 && above > below;
			mentionAbove = flip;
			list.style.maxHeight = `${Math.max(0, Math.min(240, flip ? above : below))}px`;
		};
		place();
		const viewport = window.visualViewport;
		const observer = new ResizeObserver(place);
		observer.observe(composer);
		window.addEventListener('resize', place);
		window.addEventListener('scroll', place, true);
		viewport?.addEventListener('resize', place);
		viewport?.addEventListener('scroll', place);
		return () => {
			observer.disconnect();
			window.removeEventListener('resize', place);
			window.removeEventListener('scroll', place, true);
			viewport?.removeEventListener('resize', place);
			viewport?.removeEventListener('scroll', place);
		};
	});

	$effect(() => {
		const member = mentionMatches[mentionIndex];
		if (mentionList && member) document.getElementById(optionId(member))?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	});

	const activeMention = $derived(mentionMatches[mentionIndex]);

	function mentionProbe(): { node: Text; start: number } | null {
		const selection = window.getSelection();
		if (!selection || !selection.rangeCount) return null;
		const node = selection.getRangeAt(0).startContainer;
		if (!(node instanceof Text)) return null;
		const offset = selection.getRangeAt(0).startOffset;
		const before = node.textContent?.slice(0, offset) ?? '';
		const match = /(^|[^\p{L}\p{M}\p{N}._-])@([\p{L}\p{M}\p{N}._\- \u00a0]*)$/u.exec(before);
		if (!match) return null;
		return { node, start: offset - (match[2] ?? '').length - 1 };
	}

	function mentionUpdate() {
		if (mode !== 'rich' || members.length === 0) {
			mentionOpen = false;
			return;
		}
		const probe = mentionProbe();
		if (probe === null) {
			mentionOpen = false;
			return;
		}
		mentionQuery = (probe.node.textContent ?? '').slice(probe.start + 1, selectionOffset());
		mentionIndex = 0;
		mentionOpen = mentionMatches.length > 0;
	}

	function selectionOffset(): number {
		const selection = window.getSelection();
		if (!selection || !selection.rangeCount) return 0;
		return selection.getRangeAt(0).startOffset;
	}

	function insertMention(member: Member) {
		const key = publicHandle(member.handle) || membershipMentionKey(member.id);
		if (mode === 'md') {
			const start = textarea.selectionStart;
			const before = textarea.value.slice(0, start);
			const at = before.lastIndexOf('@');
			if (at >= 0) {
				const value = `${textarea.value.slice(0, at)}@${key} ${textarea.value.slice(textarea.selectionEnd)}`;
				textarea.value = value;
				textarea.dispatchEvent(new Event('input', { bubbles: true }));
				const caret = at + key.length + 2;
				textarea.focus();
				textarea.setSelectionRange(caret, caret);
			}
		} else if (editor) {
			const probe = mentionProbe();
			if (probe) {
				const selection = window.getSelection();
				const range = document.createRange();
				range.setStart(probe.node, probe.start);
				range.setEnd(probe.node, selectionOffset());
				selection?.removeAllRanges();
				selection?.addRange(range);
				range.deleteContents();
				const chip = document.createElement('span');
				chip.className = 'mention mention--chip';
				chip.dataset.handle = key;
				chip.contentEditable = 'false';
				chip.textContent = `@${member.name}`;
				const space = document.createTextNode(' ');
				range.insertNode(space);
				range.insertNode(chip);
				const after = document.createRange();
				after.setStartAfter(space);
				after.collapse(true);
				selection?.removeAllRanges();
				selection?.addRange(after);
			}
		syncFromEditor();
	}
		mentionOpen = false;
	}

	// ------------------------------------------------------------- shortcuts

	const INLINE_MD = /(\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|`([^`\n]+)`)$/;

	function inlineShortcut(): boolean {
		const selection = window.getSelection();
		if (!selection || !selection.rangeCount) return false;
		const node = selection.getRangeAt(0).startContainer;
		if (!(node instanceof Text)) return false;
		const offset = selection.getRangeAt(0).startOffset;
		const before = (node.textContent ?? '').slice(0, offset);
		const match = INLINE_MD.exec(before);
		if (!match) return false;
		const text = match[2] ?? match[3] ?? match[4] ?? '';
		const tag = match[2] !== undefined ? 'strong' : match[3] !== undefined ? 'em' : 'code';
		const range = document.createRange();
		range.setStart(node, offset - match[0].length);
		range.setEnd(node, offset);
		selection.removeAllRanges();
		selection.addRange(range);
		range.deleteContents();
		const element = document.createElement(tag);
		element.textContent = text;
		range.insertNode(element);
		const space = document.createTextNode(' ');
		element.after(space);
		const after = document.createRange();
		after.setStartAfter(space);
		after.collapse(true);
		selection.removeAllRanges();
		selection.addRange(after);
		return true;
	}

	function blockShortcut(): boolean {
		const block = currentBlock();
		if (!block) return false;
		const text = block.textContent ?? '';
		const transforms: Array<[string, string]> = [
			['# ', 'H3'],
			['## ', 'H4'],
			['### ', 'H5'],
			['> ', 'BLOCKQUOTE']
		];
		for (const [prefix, tag] of transforms) {
			if (text.startsWith(prefix)) {
				const rest = text.slice(prefix.length);
				const next = replaceBlock(block, tag);
				next.textContent = rest;
				caretToEnd(next);
				return true;
			}
		}
		return false;
	}

	function onEditorKeydown(event: KeyboardEvent) {
		if (mentionOpen) {
			if (mentionMatches.length === 0) {
				mentionOpen = false;
				return;
			}
			if (event.key === 'ArrowDown') {
				event.preventDefault();
				mentionIndex = (mentionIndex + 1) % mentionMatches.length;
				return;
			}
			if (event.key === 'ArrowUp') {
				event.preventDefault();
				mentionIndex = (mentionIndex - 1 + mentionMatches.length) % mentionMatches.length;
				return;
			}
			if (event.key === 'Enter' || event.key === 'Tab') {
				event.preventDefault();
				const member = mentionMatches[mentionIndex];
				if (member) insertMention(member);
				return;
			}
			if (event.key === 'Escape') {
				event.preventDefault();
				event.stopPropagation();
				mentionOpen = false;
				return;
			}
		}
		if (event.key === ' ' && !mentionOpen) {
			if (inlineShortcut()) {
				event.preventDefault();
				syncFromEditor();
				return;
			}
			if (blockShortcut()) {
				event.preventDefault();
				syncFromEditor();
				return;
			}
		}
		if (event.key === 'Enter') {
			// Let the browser split blocks/lists natively.
			queueMicrotask(() => {
				mentionUpdate();
				syncFromEditor();
			});
		}
	}

	function onEditorInput() {
		mentionUpdate();
		syncFromEditor();
	}

	function onEditorPaste(event: ClipboardEvent) {
		// Only our own generated markup ever enters the rich surface.
		event.preventDefault();
		const text = event.clipboardData?.getData('text/plain') ?? '';
		document.execCommand('insertText', false, text);
	}

	// --------------------------------------------------------------- toolbar

	function saveSelection(event: MouseEvent) {
		// Keep the editor selection: the default mousedown would blur it.
		event.preventDefault();
		if (mode === 'rich') {
			const selection = window.getSelection();
			savedRange = selection && selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
		} else {
			savedRange = null;
		}
	}

	function restoreSelection() {
		if (mode === 'rich' && savedRange && editor) {
			const selection = window.getSelection();
			selection?.removeAllRanges();
			selection?.addRange(savedRange);
			editor.focus();
		} else if (mode === 'md') {
			textarea.focus();
		}
	}

	function applyTool(key: string) {
		if (key === 'link') {
			linkOpen = !linkOpen;
			if (!linkOpen) return;
			linkUrl = 'https://';
			return;
		}
		restoreSelection();
		if (mode === 'md') {
			applyMarkdownTool(key);
		} else if (editor) {
			applyRichTool(key);
			syncFromEditor();
		}
	}

	function applyMarkdownTool(key: string) {
		const start = textarea.selectionStart;
		const end = textarea.selectionEnd;
		const selected = textarea.value.slice(start, end) || m.composer_default_text();
		let next = textarea.value;
		let caret = end;
		switch (key) {
			case 'bold':
				next = `${textarea.value.slice(0, start)}**${selected}**${textarea.value.slice(end)}`;
				caret = start + selected.length + 4;
				break;
			case 'italic':
				next = `${textarea.value.slice(0, start)}*${selected}*${textarea.value.slice(end)}`;
				caret = start + selected.length + 2;
				break;
			case 'h1':
				next = prefixLine(textarea.value, start, '# ');
				break;
			case 'h2':
				next = prefixLine(textarea.value, start, '## ');
				break;
			case 'ul':
				next = prefixLine(textarea.value, start, '- ');
				break;
			case 'ol':
				next = prefixLine(textarea.value, start, '1. ');
				break;
			case 'quote':
				next = prefixLine(textarea.value, start, '> ');
				break;
			case 'code':
				next = `${textarea.value.slice(0, start)}\`\`\`\n${selected}\n\`\`\`${textarea.value.slice(end)}`;
				break;
		}
		textarea.value = next;
		textarea.dispatchEvent(new Event('input', { bubbles: true }));
		textarea.focus();
		textarea.setSelectionRange(caret, caret);
	}

	function prefixLine(value: string, caret: number, prefix: string): string {
		const lineStart = value.lastIndexOf('\n', caret - 1) + 1;
		const lineEnd = value.indexOf('\n', caret);
		const end = lineEnd < 0 ? value.length : lineEnd;
		const line = value.slice(lineStart, end);
		const stripped = line.replace(/^(#{1,3} |- |\d+\. |> )/, '');
		return `${value.slice(0, lineStart)}${prefix}${stripped}${value.slice(end)}`;
	}

	function applyRichTool(key: string) {
		switch (key) {
			case 'bold':
				document.execCommand('bold');
				break;
			case 'italic':
				document.execCommand('italic');
				break;
			case 'h1':
				formatBlock('h3');
				break;
			case 'h2':
				formatBlock('h4');
				break;
			case 'ul':
				document.execCommand('insertUnorderedList');
				break;
			case 'ol':
				document.execCommand('insertOrderedList');
				break;
			case 'quote':
				formatBlock('blockquote');
				break;
			case 'code':
				codeBlock();
				break;
		}
	}

	function formatBlock(tag: string) {
		document.execCommand('formatBlock', false, `<${tag}>`);
	}

	function codeBlock() {
		const block = currentBlock();
		if (!block) return;
		const pre = document.createElement('pre');
		const code = document.createElement('code');
		code.textContent = block.textContent ?? '';
		pre.appendChild(code);
		block.replaceWith(pre);
		caretToEnd(pre);
	}

	function applyLink() {
		const url = linkUrl.trim();
		linkOpen = false;
		if (url === '' || url === 'https://') return;
		if (!/^(https?:\/\/|\/|#)/i.test(url)) return;
		restoreSelection();
		if (mode === 'md') {
			const start = textarea.selectionStart;
			const end = textarea.selectionEnd;
			const selected = textarea.value.slice(start, end) || url;
			textarea.value = `${textarea.value.slice(0, start)}[${selected}](${url})${textarea.value.slice(end)}`;
			textarea.dispatchEvent(new Event('input', { bubbles: true }));
			textarea.focus();
		} else {
			document.execCommand('createLink', false, url);
			syncFromEditor();
		}
	}

	// ------------------------------------------------------------ mode switch

	function switchMode(next: 'rich' | 'md') {
		if (next === mode) return;
		if (next === 'md') {
			textarea.value = serialize();
		} else {
			renderToEditor(textarea.value);
		}
		mode = next;
	}

	// -------------------------------------------------------------- lifecycle

	$effect(() => {
		mounted = true;
		renderToEditor(textarea.value);
		const form = textarea.form;
		const onReset = () => {
			renderToEditor('');
			mentionOpen = false;
		};
		form?.addEventListener('reset', onReset);
		return () => form?.removeEventListener('reset', onReset);
	});
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (handles submit shortcut from either editor surface) -->
<div class="composer" bind:this={composer} class:compact={variant === 'compact'} onkeydown={(event) => {
	if (variant !== 'compact' || event.defaultPrevented || event.isComposing || event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
	event.preventDefault();
	if (textarea.value.trim()) textarea.form?.requestSubmit();
}} role="group" aria-label={label}>
	{#if mounted}<div class="composer__bar" role="group" aria-label={m.composer_toolbar_label()}>
		<div class="composer__tools">
			{#each TOOLS as tool (tool.key)}
				{@const Glyph = icons[tool.key]}
				{@const title = tool.title()}
				<Tooltip.Provider><Tooltip.Root><Tooltip.Trigger>{#snippet child({ props })}<Button {...props} type="button" variant="ghost" class="tool" aria-label={title} onmousedown={saveSelection} onclick={() => applyTool(tool.key)}><Glyph size={14} strokeWidth={1.6} aria-hidden="true" /></Button>{/snippet}</Tooltip.Trigger><Tooltip.Content>{title}</Tooltip.Content></Tooltip.Root></Tooltip.Provider>
			{/each}
		</div>
		<div class="seg" role="group" aria-label={m.composer_mode_label()}>
			<Button type="button" variant={mode === 'rich' ? 'secondary' : 'ghost'} aria-label={m.composer_mode_rich_aria()} aria-pressed={mode === 'rich'} onclick={() => switchMode('rich')}>{m.composer_mode_rich()}</Button>
			<Button type="button" variant={mode === 'md' ? 'secondary' : 'ghost'} aria-label={m.composer_mode_md_aria()} aria-pressed={mode === 'md'} onclick={() => switchMode('md')}>{m.composer_mode_md()}</Button>
		</div>
	</div>{/if}
	{#if linkOpen}
		<div class="composer__link">
			<Label class="visually-hidden" for="{id}-link-url">{m.composer_link_url_label()}</Label>
			<Input id="{id}-link-url" type="url" bind:value={linkUrl} placeholder="https://" />
			<Button type="button" onclick={applyLink} variant="outline" size="sm">{m.composer_link_apply()}</Button>
			<Button type="button" variant="ghost" size="sm" onclick={() => (linkOpen = false)}>{m.composer_link_cancel()}</Button>
		</div>
	{/if}
	<Label class="visually-hidden" for={id}>{label}</Label>
	<Textarea
		class={`composer__source ${mounted && mode === 'rich' ? 'composer__source--hidden' : ''}`}
		bind:ref={textarea}
		{id}
		{name}
		{placeholder}
		{required}
		{maxlength}
		rows={Number(rows)}
	 value={initial} />
	{#if mounted && mode === 'rich'}
		<div
			class="composer__editor md"
			bind:this={editor}
			role="textbox"
			aria-multiline="true"
			aria-autocomplete={members.length ? 'list' : undefined}
			aria-controls={mentionOpen ? mentionListId : undefined}
			aria-activedescendant={mentionOpen && activeMention ? optionId(activeMention) : undefined}
			aria-label={label}
			contenteditable="true"
			tabindex="0"
			data-placeholder={placeholder}
			spellcheck="true"
			onkeydown={onEditorKeydown}
			oninput={onEditorInput}
			onpaste={onEditorPaste}
			onblur={() => (mentionOpen = false)}
		></div>
	{/if}
	{#if mounted && mode === 'rich' && mentionOpen && mentionMatches.length > 0}
		<div class="composer__mentions" class:above={mentionAbove} bind:this={mentionList} id={mentionListId} role="listbox" aria-label={m.composer_mention_label()}>
			{#each mentionMatches as member, index (member.id)}
				{@const handle = publicHandle(member.handle)}
				<button
					type="button"
					id={optionId(member)}
					class="composer__mention"
					role="option"
					tabindex="-1"
					aria-selected={index === mentionIndex}
					onmousedown={(event) => event.preventDefault()}
					onclick={() => insertMention(member)}
				>
					<span class="mention-avatar" aria-hidden="true">{initials(member.name)}</span>
					<span class="mention-label">
						<span class="mention-name">{member.name}</span>
						{#if handle}<span class="mention-handle">@{handle}</span>{/if}
					</span>
				</button>
			{/each}
		</div>
	{/if}
	{#if variant === 'compact'}
		<div class="send"><Button type="submit" size="sm" onclick={(event) => { if (mounted && mode === 'rich' && !textarea.value.trim() && required) { event.preventDefault(); editor?.focus(); } }}><Send size={14} strokeWidth={1.6} aria-hidden="true" />{m.composer_send()}</Button></div>
	{/if}
	{#if hint}
		<p class="hint">{hint}</p>
	{/if}
</div>

<style>
	.composer { min-width: 0; gap: 0; border: 1px solid var(--control-edge); border-radius: var(--radius-control); background: var(--surface); }
	.composer:has(.composer__editor:focus, :global(.composer__source:focus)) { outline: 1px solid var(--ring); outline-offset: 1px; }
	.composer__bar { flex-wrap: nowrap; gap: 4px; padding: 4px; border-bottom: 1px solid var(--border); }
	.composer__tools { flex-wrap: nowrap; gap: 2px; overflow-x: auto; padding: 0; }
	.composer__tools :global(.tool) { flex: none; border: 0; border-radius: 4px; width: 28px; min-width: 28px; height: 28px; padding: 0; color: var(--text-secondary); }
	.composer__tools :global(.tool:hover) { color: var(--text); }
	.seg { flex: none; overflow: visible; }
	.seg :global(button) { height: 28px; min-width: 32px; padding-inline: 8px; font-size: 12px; }
	.composer :global(.composer__source), .composer__editor { border: 0; box-shadow: none; outline: none; background: transparent; }
	.composer :global(.composer__source) { field-sizing: content; padding: 8px 12px; max-height: 320px; }
	.composer__editor[data-placeholder]:has(> :global(p:only-child:empty))::before { content: attr(data-placeholder); color: var(--placeholder); }
	.compact :global(.composer__source), .compact .composer__editor { min-height: 3.75em; max-height: 40cqh; }
	.composer__link { padding: 8px; flex-wrap: wrap; }
	.composer__mentions { top: calc(100% + 4px); inset-inline-start: 0; }
	.composer__mentions.above { top: auto; bottom: calc(100% + 4px); }
	.composer__mention { border-radius: 4px; transition: background-color 140ms var(--ease); }
	.mention-avatar { display: grid; place-items: center; flex: 0 0 24px; height: 24px; border-radius: 50%; background: var(--surface-2); font-size: 11px; font-weight: 600; }
	.mention-label { display: grid; min-width: 0; }
	.mention-name, .mention-handle { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.mention-handle { color: var(--muted-foreground); font-size: 12px; }
	.hint { margin: 0; padding: 4px 12px 8px; }
	.send { display: flex; justify-content: end; padding: 4px 8px 8px; }
	.send :global(button) { min-height: 32px; }
	@media (max-width: 1023px) {
		.composer__tools :global(.tool), .seg :global(button) { min-width: 32px; min-height: 32px; }
	}
</style>
