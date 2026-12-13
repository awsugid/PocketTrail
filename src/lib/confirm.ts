// Imperative confirmation: `await confirmDialog({ title, description, ... })`
// opens the modal ConfirmDialog and resolves true (confirmed) or false (Cancel,
// Esc, overlay). Used by `use:submit` / `use:guard` in forms.ts, so every
// `confirm` option opens a dialog instead of an inline row. Browser only.
import { mount, unmount } from 'svelte';
import ConfirmDialog from '#lib/components/ui/ConfirmDialog.svelte';
import * as m from '#lib/paraglide/messages.js';

export interface ConfirmOptions {
	title: string;
	description?: string;
	confirmLabel?: string;
	cancelLabel?: string;
	tone?: 'default' | 'danger';
}

export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
	return new Promise((resolve) => {
		const app = mount(ConfirmDialog, {
			target: document.body,
			props: {
				open: true,
				...options,
				onconfirm: () => resolve(true),
				oncancel: () => resolve(false),
				onclosed: () => void unmount(app)
			}
		});
	});
}

/** Splits a one-line prompt ("Revoke Alice? Access ends now.") into a dialog title
 * and description: the first question is the title, the rest the description. */
export function splitPrompt(message: string): { title: string; description?: string } {
	const cut = message.indexOf('? ');
	if (cut > 0) return { title: message.slice(0, cut + 1), description: message.slice(cut + 2) };
	if (message.endsWith('?')) return { title: message };
	return { title: m.confirm_title(), description: message };
}
