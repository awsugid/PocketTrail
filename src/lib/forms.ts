// Progressive form behaviour shared by every page. Without JavaScript each
// form is an ordinary POST; with it, `use:submit` (form actions) and
// `use:guard` (plain endpoints) add one coherent rule:
// - client validation in the user's language, shown beside each field (validation.ts);
// - an optional confirmation for destructive actions, in a modal dialog (confirm.ts);
// - a pending state (aria-busy form, disabled submitter);
// - a redirect is followed in place, keeping scroll position;
// - a rejection renders inline (beside the field it names, else in a focused
//   alert) and keeps what was typed, instead of replacing the page with the
//   error screen.
import { applyAction, enhance } from '$app/forms';
import { beforeNavigate, goto } from '$app/navigation';
import { confirmDialog, splitPrompt } from '#lib/confirm.ts';
import * as m from '#lib/paraglide/messages.js';
import { checkForm, clearFieldErrors, clearOnEdit, focusControl, setFieldError, visibleControl } from '#lib/validation.ts';

export { validate } from '#lib/validation.ts';

export interface SubmitOptions {
	/** Short consequence, asked in a modal dialog before posting: "Revoke Alice? Access ends now."
	 * The text up to the first "? " is the dialog title, the rest its description. */
	confirm?: string;
	/** Label of the confirming button, e.g. "Revoke". */
	confirmLabel?: string;
	/** Explicit dialog title; `confirm` then becomes the description as a whole. */
	confirmTitle?: string;
	/** `danger` (default) uses the destructive button; `default` the primary one. */
	confirmTone?: 'default' | 'danger';
	/** Clear the fields after a successful create. */
	reset?: boolean;
}

let slotCount = 0;

/** Asks before posting, in a modal dialog (focus trapped, Esc and Cancel close it). The one-line
 * `confirm` text splits into title and description (see `splitPrompt`); the confirm button is the
 * destructive variant unless `confirmTone` says otherwise. */
function ask(options: SubmitOptions): Promise<boolean> {
	if (!options.confirm) return Promise.resolve(true);
	const { title, description } = splitPrompt(options.confirm);
	return confirmDialog({
		title: options.confirmTitle ?? title,
		description: options.confirmTitle ? options.confirm : description,
		confirmLabel: options.confirmLabel,
		tone: options.confirmTone ?? 'danger'
	});
}

/** Shows `message` for the form. When the server names a `field` and it is on the page the
 * message appears right beside that control and focuses it; otherwise it renders in the form's
 * alert, focused and scrolled into view. */
function showError(form: HTMLFormElement, message: string, field?: string) {
	const control = field ? visibleControl(form, field) : null;
	if (control) {
		setFieldError(control, message);
		focusControl(control);
		form.dispatchEvent(new CustomEvent('formerror'));
		return;
	}
	let slot = form.querySelector<HTMLElement>(':scope > .form-error');
	if (!slot) {
		slot = document.createElement('p');
		slot.className = 'form-error';
		slot.id = `form-error-${++slotCount}`;
		slot.tabIndex = -1;
		slot.setAttribute('role', 'alert');
		const actions = form.querySelector(':scope > .form-actions');
		if (actions) actions.before(slot);
		else form.append(slot);
	}
	slot.textContent = message;
	slot.scrollIntoView({ block: 'nearest' });
	slot.focus({ preventScroll: true });
	form.dispatchEvent(new CustomEvent('formerror'));
}

function clearError(form: HTMLFormElement) {
	clearFieldErrors(form);
	form.querySelector(':scope > .form-error')?.remove();
}

/** Validates the form; a failure keeps `unsavedGuard` armed (the typed values are still there). */
function valid(form: HTMLFormElement, submitter: HTMLElement | null): boolean {
	if (checkForm(form, submitter)) return true;
	form.dispatchEvent(new CustomEvent('formerror'));
	return false;
}

const submitterOf = (submitter: HTMLElement | null) => submitter instanceof HTMLButtonElement ? submitter : null;

/** `use:submit` for SvelteKit form actions on the same page. */
export function submit(form: HTMLFormElement, options: SubmitOptions = {}) {
	let current = options;
	form.noValidate = true;
	clearOnEdit(form);
	const handle = enhance(form, async ({ cancel, submitter }) => {
		if (form.getAttribute('aria-busy') === 'true') {
			cancel();
			return;
		}
		if (!valid(form, submitter) || !await ask(current)) {
			cancel();
			return;
		}
		clearError(form);
		form.setAttribute('aria-busy', 'true');
		const button = submitterOf(submitter);
		if (button) button.disabled = true;
		return async ({ result, update }) => {
			form.removeAttribute('aria-busy');
			if (button) button.disabled = false;
			if (result.type === 'redirect') {
				if (current.reset) form.reset();
				// An OAuth decision returns to the client's own site: leave the app.
				if (new URL(result.location, location.href).origin !== location.origin) {
					location.assign(result.location);
					return;
				}
				await goto(result.location, { refreshAll: true, reset: false });
			} else if (result.type === 'error') {
				const status = result.status ?? 500;
				if (status >= 500) return applyAction(result);
				showError(form, (result.error as { message?: string } | undefined)?.message ?? m.form_not_saved());
			} else if (result.type === 'failure') {
				const data = result.data as { message?: unknown; field?: unknown; error?: unknown } | undefined;
				// A page-level failure (`{ error, pretixKind }`, see softFail) is rendered by the page from `form`, translated.
				if (data?.message === undefined && typeof data?.error === 'string') {
					await update({ reset: false });
					return;
				}
				showError(form, String(data?.message ?? m.form_not_saved()), typeof data?.field === 'string' ? data.field : undefined);
			} else {
				await update({ reset: current.reset ?? false });
			}
		};
	});
	return {
		update(next: SubmitOptions = {}) {
			current = next;
		},
		destroy: handle.destroy
	};
}

/** `use:guard` for plain POSTs to endpoints (no form action). It posts with
 * fetch so a rejection can be shown inline exactly like `submit` does, and
 * follows the endpoint's redirect in place. Without JavaScript the browser
 * posts the form directly. */
export function guard(form: HTMLFormElement, options: SubmitOptions = {}) {
	let current = options;
	form.noValidate = true;
	clearOnEdit(form);
	async function onsubmit(event: SubmitEvent) {
		event.preventDefault();
		if (form.getAttribute('aria-busy') === 'true') return;
		const button = submitterOf(event.submitter);
		if (!valid(form, button) || !await ask(current)) return;
		clearError(form);
		form.setAttribute('aria-busy', 'true');
		if (button) button.disabled = true;
		try {
			const response = await fetch(form.action, {
				method: 'POST',
				body: new FormData(form, button),
				headers: { accept: 'application/json' }
			});
			if (response.ok) {
				if (current.reset) form.reset();
				await goto(response.url, { refreshAll: true, reset: false });
			} else {
				const body = await response.json().catch(() => null) as { message?: unknown; field?: unknown } | null;
				showError(form, String(body?.message ?? m.form_not_saved()), typeof body?.field === 'string' ? body.field : undefined);
			}
		} catch {
			showError(form, m.form_unreachable());
		} finally {
			form.removeAttribute('aria-busy');
			if (button) button.disabled = false;
		}
	}
	form.addEventListener('submit', onsubmit);
	return {
		update(next: SubmitOptions = {}) {
			current = next;
		},
		destroy() {
			form.removeEventListener('submit', onsubmit);
		}
	};
}

// Forms with typed-in, unsent values. `LeaveGuard` (mounted once, in the root
// layout) consults this on in-app navigation; `beforeunload` covers leaving the
// site. Memory only: financial drafts are never stored.
const dirtyForms = new Map<HTMLFormElement, (leave: () => void) => void | Promise<void>>();

/** Called once from the root layout: an in-app navigation away from a dirty
 * form is held and a dialog offers "Keep editing / Leave". */
export function leaveGuard() {
	beforeNavigate((navigation) => {
		if (navigation.shallow && navigation.type === 'goto') return;
		if (!navigation.to || navigation.willUnload || navigation.type === 'leave') return;
		const [form, prompt] = [...dirtyForms].find(([node]) => node.isConnected) ?? [];
		if (!form || !prompt) return;
		const target = navigation.to.url;
		navigation.cancel();
		prompt(() => {
			dirtyForms.delete(form);
			void goto(target);
		});
	});
}

/** `use:unsavedGuard` warns before a form with typed-in values is left: by
 * closing the tab (`beforeunload`) or by an in-app link (a confirm dialog). It
 * clears on reset and when the form is submitted, and returns when a rejected
 * submit leaves the typed values on screen. Combine with `use:submit`. */
export function unsavedGuard(form: HTMLFormElement) {
	let dirty = false;
	const set = (value: boolean) => {
		dirty = value;
		if (value) dirtyForms.set(form, prompt);
		else dirtyForms.delete(form);
	};
	async function prompt(leave: () => void) {
		const go = await confirmDialog({
			title: m.confirm_leave_title(),
			description: m.confirm_leave_text(),
			confirmLabel: m.confirm_leave_go(),
			cancelLabel: m.confirm_leave_keep(),
			tone: 'danger'
		});
		if (go) leave();
		else form.querySelector<HTMLElement>('input, textarea, button')?.focus();
	}
	const mark = () => set(true);
	const clear = () => set(false);
	const warn = (event: BeforeUnloadEvent) => {
		if (dirty) event.preventDefault();
	};
	form.addEventListener('input', mark);
	form.addEventListener('change', mark);
	form.addEventListener('formerror', mark);
	form.addEventListener('reset', clear);
	form.addEventListener('submit', clear);
	window.addEventListener('beforeunload', warn);
	return {
		destroy() {
			dirtyForms.delete(form);
			form.removeEventListener('input', mark);
			form.removeEventListener('change', mark);
			form.removeEventListener('formerror', mark);
			form.removeEventListener('reset', clear);
			form.removeEventListener('submit', clear);
			window.removeEventListener('beforeunload', warn);
		}
	};
}
