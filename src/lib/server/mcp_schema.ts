// A small typed schema kit for the MCP contract. No dependency: the MCP layer here is a hand-written
// JSON-RPC handler (no SDK, no zod), and tools advertise plain JSON Schema, so this module is the one
// place that turns a shape into all three things we need:
//
//   - the JSON Schema advertised in `tools/list` (`inputSchema`, `outputSchema`)  -> `.json`
//   - a runtime check, used by the contract tests (and by anyone who wants it)    -> `validate()`
//   - the TypeScript type of the value                                              -> `Infer<>`
//
// Objects are STRICT: every declared key is required unless wrapped in `optional()`, and unknown keys
// are errors. That is the point — a renamed or reshaped field fails the contract tests.

export interface Schema<T> {
	/** Phantom type carrier; never set at runtime. */
	readonly _type?: T;
	readonly json: Record<string, unknown>;
	check(value: unknown, path: string, errors: string[]): void;
}
export interface OptionalSchema<T> extends Schema<T> { readonly optional: true }
export type Infer<S> = S extends Schema<infer T> ? T : never;

type Shape = Record<string, Schema<any>>;
type RequiredKeys<S extends Shape> = { [K in keyof S]: S[K] extends OptionalSchema<any> ? never : K }[keyof S];
type OptionalKeys<S extends Shape> = { [K in keyof S]: S[K] extends OptionalSchema<any> ? K : never }[keyof S];
type Flatten<T> = { [K in keyof T]: T[K] } & {};
type ObjectType<S extends Shape> = Flatten<{ [K in RequiredKeys<S>]: Infer<S[K]> } & { [K in OptionalKeys<S>]?: Infer<S[K]> }>;

const describe = <T extends Schema<any>>(schema: T, text: string): T => ({ ...schema, json: { ...schema.json, description: text } });
const kind = (value: unknown): string => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value);

function leaf<T>(json: Record<string, unknown>, test: (value: unknown) => boolean, expected: string): Schema<T> {
	return { json, check: (value, path, errors) => { if (!test(value)) errors.push(`${path || '$'}: expected ${expected}, got ${kind(value)}${typeof value === 'string' || typeof value === 'number' ? ` ${JSON.stringify(value)}` : ''}`); } };
}

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const s = {
	string: (opts: { description?: string; minLength?: number; maxLength?: number } = {}): Schema<string> => {
		const { description, minLength, maxLength } = opts;
		return leaf<string>({ type: 'string', ...(minLength !== undefined ? { minLength } : {}), ...(maxLength !== undefined ? { maxLength } : {}), ...(description ? { description } : {}) },
			(v) => typeof v === 'string' && (minLength === undefined || v.length >= minLength) && (maxLength === undefined || v.length <= maxLength),
			`string${minLength !== undefined ? ` (min ${minLength})` : ''}${maxLength !== undefined ? ` (max ${maxLength})` : ''}`);
	},
	/** Integer. Used for ids, counts and (by convention, named `…Minor`) money in minor units. */
	int: (opts: { description?: string; minimum?: number; maximum?: number } = {}): Schema<number> => {
		const { description, minimum, maximum } = opts;
		return leaf<number>({ type: 'integer', ...(minimum !== undefined ? { minimum } : {}), ...(maximum !== undefined ? { maximum } : {}), ...(description ? { description } : {}) },
			(v) => Number.isSafeInteger(v) && (minimum === undefined || (v as number) >= minimum) && (maximum === undefined || (v as number) <= maximum), `integer${minimum !== undefined ? ` >= ${minimum}` : ''}${maximum !== undefined ? ` <= ${maximum}` : ''}`);
	},
	boolean: (): Schema<boolean> => leaf<boolean>({ type: 'boolean' }, (v) => typeof v === 'boolean', 'boolean'),
	/** ISO-8601 UTC instant, e.g. `2026-01-31T09:05:00.000Z`. Field names end in `At`. */
	instant: (text?: string): Schema<string> => { const base = leaf<string>({ type: 'string', format: 'date-time' }, (v) => typeof v === 'string' && ISO_INSTANT.test(v) && !Number.isNaN(Date.parse(v)), 'ISO-8601 UTC instant'); return text ? describe(base, text) : base; },
	/** Calendar date `YYYY-MM-DD`. Field names end in `Date` or `On`. */
	date: (text?: string): Schema<string> => { const base = leaf<string>({ type: 'string', format: 'date' }, (v) => typeof v === 'string' && ISO_DATE.test(v) && !Number.isNaN(Date.parse(v)), 'YYYY-MM-DD date'); return text ? describe(base, text) : base; },
	enum: <const V extends readonly string[]>(values: V): Schema<V[number]> => leaf<V[number]>({ type: 'string', enum: [...values] }, (v) => typeof v === 'string' && values.includes(v), `one of ${values.join('|')}`),
	nullable: <T>(inner: Schema<T>): Schema<T | null> => ({
		json: { anyOf: [inner.json, { type: 'null' }] },
		check: (value, path, errors) => { if (value !== null) inner.check(value, path, errors); }
	}),
	array: <T>(item: Schema<T>, limits: { maxItems?: number } = {}): Schema<T[]> => ({
		json: { type: 'array', items: item.json, ...limits },
		check: (value, path, errors) => {
			if (!Array.isArray(value)) { errors.push(`${path || '$'}: expected array, got ${kind(value)}`); return; }
			value.forEach((entry, index) => item.check(entry, `${path}[${index}]`, errors));
		}
	}),
	optional: <T>(inner: Schema<T>): OptionalSchema<T> => ({ ...inner, optional: true }),
	object: <S extends Shape>(shape: S, text?: string): Schema<ObjectType<S>> => {
		const entries = Object.entries(shape);
		const required = entries.filter(([, schema]) => !(schema as Partial<OptionalSchema<unknown>>).optional).map(([key]) => key);
		return {
			json: { type: 'object', ...(text ? { description: text } : {}), properties: Object.fromEntries(entries.map(([key, schema]) => [key, schema.json])), required, additionalProperties: false },
			check: (value, path, errors) => {
				if (!value || typeof value !== 'object' || Array.isArray(value)) { errors.push(`${path || '$'}: expected object, got ${kind(value)}`); return; }
				const record = value as Record<string, unknown>;
				for (const [key, schema] of entries) {
					if (record[key] === undefined) { if (required.includes(key)) errors.push(`${path}.${key}: missing`); continue; }
					schema.check(record[key], `${path}.${key}`, errors);
				}
				for (const key of Object.keys(record)) if (!(key in shape)) errors.push(`${path}.${key}: unexpected field`);
			}
		};
	},
	describe
};

/** Every violation of `schema` in `value` as readable strings; empty means valid. */
export function validate<T>(schema: Schema<T>, value: unknown): string[] {
	const errors: string[] = [];
	schema.check(value, '$', errors);
	return errors;
}
export function assertValid<T>(schema: Schema<T>, value: unknown, label = 'value'): T {
	const errors = validate(schema, value);
	if (errors.length) throw new Error(`${label} violates its schema:\n  ${errors.slice(0, 20).join('\n  ')}`);
	return value as T;
}
