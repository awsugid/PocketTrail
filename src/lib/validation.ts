// Client-side form validation in the design system's voice.
//
// The browser's own bubbles are English ("Please fill out this field") and
// anchor to hidden inputs on the custom Select / DatePicker. Instead the form
// gets `novalidate` and this module reads the constraint API (required, type,
// pattern, min, max, minlength, maxlength, step), shows a message in the
// user's language right under the field, and focuses the first invalid
// control. The message uses the same `aria-invalid` + `aria-describedby`
// pattern as server errors (`setFieldError`), so both look and read the same.
//
// `use:submit` and `use:guard` (forms.ts) run it for you. A form that uses
// neither can opt in on its own with `use:validate`. Without JavaScript the
// browser's native validation still applies; this only improves it.
import * as m from '#lib/paraglide/messages.js';

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const SKIP_TYPES = new Set(['hidden', 'submit', 'button', 'reset', 'image']);
let errorCount = 0;

const isControl = (node: Element): node is Control =>
	node instanceof HTMLInputElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement;

/** Adds or removes one id in a space-separated token list attribute. */
export function toggleToken(element: HTMLElement, attribute: string, token: string, on: boolean) {
	const tokens = new Set((element.getAttribute(attribute) ?? '').split(/\s+/).filter(Boolean));
	if (on) tokens.add(token);
	else tokens.delete(token);
	if (tokens.size > 0) element.setAttribute(attribute, [...tokens].join(' '));
	else element.removeAttribute(attribute);
}

/** The control a person sees for a field. The Select, DatePicker and Combobox
 * trigger carries `data-field`; a bits-ui Checkbox or Switch keeps its hidden
 * input next to the visible button. Otherwise the named element itself. */
export function visibleControl(form: HTMLFormElement, source: HTMLElement | string): HTMLElement | null {
	const name = typeof source === 'string' ? source : (source as Control).name;
	if (name) {
		const tagged = Array.from(form.querySelectorAll<HTMLElement>('[data-field]')).find((node) => node.dataset.field === name);
		if (tagged) return tagged;
	}
	const element = typeof source === 'string' ? form.elements.namedItem(source) : source;
	if (!(element instanceof HTMLElement)) return null;
	const hidden = element.getAttribute('aria-hidden') === 'true' || element.tabIndex === -1 || element.classList.contains('visually-hidden') || (element instanceof HTMLInputElement && element.type === 'hidden');
	if (hidden) {
		const sibling = element.parentElement?.querySelector<HTMLElement>('button[role=checkbox], button[role=switch], button[role=radio], [role=combobox], [role=radiogroup]');
		if (sibling) return sibling;
	}
	return element;
}

/** The message element belonging to a control, if one is showing. */
const errorOf = (control: HTMLElement) => control.dataset.errorId ? document.getElementById(control.dataset.errorId) : null;

/** Removes the inline message and the invalid state of one control. */
export function clearFieldError(control: HTMLElement) {
	const slot = errorOf(control);
	control.removeAttribute('aria-invalid');
	if (slot) toggleToken(control, 'aria-describedby', slot.id, false);
	slot?.remove();
	delete control.dataset.errorId;
}

/** Shows `message` beside `control`, marks it invalid and links the two for
 * assistive technology. Replaces any message the control already shows. */
export function setFieldError(control: HTMLElement, message: string): HTMLElement {
	clearFieldError(control);
	const slot = document.createElement('p');
	slot.className = 'field-error';
	slot.id = `field-error-${++errorCount}`;
	slot.setAttribute('role', 'alert');
	slot.textContent = message;
	const host = control.closest<HTMLElement>('.field');
	if (host) host.append(slot);
	else (control.closest<HTMLElement>('label') ?? control).insertAdjacentElement('afterend', slot);
	control.dataset.errorId = slot.id;
	control.setAttribute('aria-invalid', 'true');
	toggleToken(control, 'aria-describedby', slot.id, true);
	return slot;
}

/** Clears every inline field message in a form. */
export function clearFieldErrors(form: HTMLFormElement) {
	for (const control of form.querySelectorAll<HTMLElement>('[data-error-id]')) clearFieldError(control);
	for (const slot of form.querySelectorAll('.field-error')) slot.remove();
}

/** Focuses a control; for a hidden input, the visible control stands in. */
export function focusControl(control: HTMLElement) {
	control.scrollIntoView({ block: 'center', behavior: 'instant' });
	control.focus({ preventScroll: true });
}

/** The Bahasa (or English, per user) message for the first failing constraint. */
export function messageFor(control: Control): string {
	const state = control.validity;
	const type = control instanceof HTMLInputElement ? control.type : control instanceof HTMLSelectElement ? 'select' : 'textarea';
	if (state.valueMissing) {
		if (type === 'checkbox') return m.validation_check();
		if (type === 'radio' || type === 'select') return m.validation_choose();
		if (type === 'file') return m.validation_file();
		return m.validation_required();
	}
	if (state.typeMismatch) {
		if (type === 'email') return m.validation_email();
		if (type === 'url') return m.validation_url();
		return m.validation_format();
	}
	if (state.patternMismatch) return control.title || m.validation_format();
	if (state.tooShort) return m.validation_min_length({ count: (control as HTMLInputElement).minLength });
	if (state.tooLong) return m.validation_max_length({ count: (control as HTMLInputElement).maxLength });
	if (state.rangeUnderflow) return m.validation_min({ value: (control as HTMLInputElement).min });
	if (state.rangeOverflow) return m.validation_max({ value: (control as HTMLInputElement).max });
	if (state.stepMismatch) return m.validation_step();
	if (state.badInput) return m.validation_format();
	return control.validationMessage || m.validation_format();
}

/** Validates every control in `form`. Shows a message beside each invalid one,
 * focuses the first, and returns whether the form may be submitted. A submit
 * button with `formnovalidate` skips the check, as in the browser. */
export function checkForm(form: HTMLFormElement, submitter?: HTMLElement | null): boolean {
	clearFieldErrors(form);
	if (submitter instanceof HTMLButtonElement && submitter.formNoValidate) return true;
	let first: HTMLElement | null = null;
	const seen = new Set<HTMLElement>();
	const radioGroups = new Set<string>();
	for (const element of Array.from(form.elements)) {
		if (!isControl(element) || element.disabled) continue;
		if (element instanceof HTMLInputElement) {
			if (SKIP_TYPES.has(element.type)) continue;
			// One message per radio group, however many inputs share the name.
			if (element.type === 'radio') {
				if (radioGroups.has(element.name)) continue;
				radioGroups.add(element.name);
			}
		}
		if (element.validity.valid) continue;
		const control = visibleControl(form, element) ?? element;
		if (seen.has(control)) continue;
		seen.add(control);
		setFieldError(control, messageFor(element));
		first ??= control;
	}
	if (first) focusControl(first);
	return !first;
}

/** Clears a control's message as soon as the person edits it. Installed once
 * per form (idempotent). */
const live = new WeakSet<HTMLFormElement>();
export function clearOnEdit(form: HTMLFormElement) {
	if (live.has(form)) return;
	live.add(form);
	const clear = (event: Event) => {
		const target = event.target instanceof HTMLElement ? event.target : null;
		const control = target ? (visibleControl(form, target) ?? target) : null;
		if (control?.dataset.errorId) clearFieldError(control);
	};
	form.addEventListener('input', clear);
	form.addEventListener('change', clear);
}

/** `use:validate` for a form that does not use `submit` / `guard`: sets
 * `novalidate` and blocks the submit until every field is valid. */
export function validate(form: HTMLFormElement) {
	form.noValidate = true;
	clearOnEdit(form);
	const onsubmit = (event: SubmitEvent) => {
		if (checkForm(form, event.submitter)) return;
		event.preventDefault();
		event.stopImmediatePropagation();
	};
	form.addEventListener('submit', onsubmit, true);
	return { destroy: () => form.removeEventListener('submit', onsubmit, true) };
}
