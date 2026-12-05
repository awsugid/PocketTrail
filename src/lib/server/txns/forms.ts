// Form-field readers shared by the journey handlers.


export const formStr = (form: FormData, key: string): string => {
	const value = form.get(key);
	return typeof value === 'string' ? value : '';
};

export const formStrings = (form: FormData, key: string): string[] =>
	form.getAll(key).map((value) => (typeof value === 'string' ? value : ''));

export const formHas = (form: FormData, key: string): boolean => form.get(key) !== null;

/** Strict i64-shaped integer from a form field; null when absent or malformed. */
export function formInt(form: FormData, key: string): number | null {
	const raw = formStr(form, key).trim();
	if (raw === '' || !/^-?[0-9]{1,18}$/.test(raw)) return null;
	return Number(raw);
}

/** Rust string .len() is bytes; keep the size limits byte-exact. */
export const byteLen = (s: string): number => new TextEncoder().encode(s).length;
