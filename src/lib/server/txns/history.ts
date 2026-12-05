// Rendering of transaction history `details` JSON as organizer-facing rows.
import { actionLabel } from '../audit_rules';
import { fmtMoney } from '#lib/fmt.ts';

/** One rendered history row: (label, value). Values may contain newlines
 * (purpose lists, before→after diffs). */
export type FactRow = [string, string];

/** Transaction history `details` JSON rendered as organizer-facing rows.
 * Internal keys and minor units never reach the page; unknown shapes fall back
 * to a single "Details" row with the raw text. Port of history_facts in
 * src/domain_map.rs. */
export function historyFacts(details: string, memberName: (id: number) => string | null): FactRow[] {
	let value: unknown;
	try {
		value = JSON.parse(details);
	} catch {
		return details.trim() === '' ? [] : [['Details', details]];
	}
	if (value === null || typeof value !== 'object' || Array.isArray(value)) return [];
	const map = value as Record<string, unknown>;
	const name = (v: unknown): string => {
		const id = typeof v === 'number' && Number.isInteger(v) ? v : null;
		return (id !== null && memberName(id)) || 'Unassigned';
	};
	const asMoney = (v: unknown): string => (typeof v === 'number' && Number.isInteger(v) ? fmtMoney(v) : '—');
	const snapshotRows = (snap: unknown): FactRow[] => {
		const rows: FactRow[] = [];
		if (snap === null || typeof snap !== 'object' || Array.isArray(snap)) return rows;
		const s = snap as Record<string, unknown>;
		if (typeof s.explanation === 'string') {
			rows.push(['Explanation', s.explanation === '' ? '—' : s.explanation]);
		}
		if ('responsible_member_id' in s) {
			rows.push(['Responsible member', name(s.responsible_member_id)]);
		}
		if (Array.isArray(s.purposes)) {
			const list = s.purposes.map((entry) => {
				const x = (entry ?? {}) as Record<string, unknown>;
				const label = typeof x.label === 'string' ? x.label : '—';
				return `${label} · ${asMoney(x.amount_minor)} · ${name(x.responsible_member_id)}`;
			});
			rows.push(['Purposes', list.length === 0 ? 'None' : list.join('\n')]);
		}
		if (typeof s.evidence_unavailable_reason === 'string' && s.evidence_unavailable_reason !== '') {
			rows.push(['Document-unavailable reason', s.evidence_unavailable_reason]);
		}
		return rows;
	};
	if ('before' in map && 'after' in map) {
		const before = snapshotRows(map.before);
		const after = snapshotRows(map.after);
		const rows: FactRow[] = [];
		for (const [label, afterValue] of after) {
			const beforeValue = before.find(([l]) => l === label)?.[1];
			if (beforeValue === afterValue) continue; // unchanged rows are omitted
			rows.push([label, beforeValue !== undefined ? `${beforeValue}\n→ ${afterValue}` : afterValue]);
		}
		if (rows.length === 0) rows.push(['Changes', 'No substantive change']);
		if (typeof map.justification === 'string' && map.justification !== '') {
			rows.push(['Justification', map.justification]);
		}
		return rows;
	}
	const rows: FactRow[] = [];
	for (const [key, entry] of Object.entries(map)) {
		const label = key === 'note' ? 'Note' : key === 'reason' ? 'Reason' : key === 'filename' ? 'File' : key;
		const text = typeof entry === 'string' ? entry : JSON.stringify(entry);
		if (text !== '') rows.push([label, text]);
	}
	return rows;
}

// ------------------------------------------------------------------- detail

export interface AuditEntryView {
	action: string;
	actionLabel: string;
	previousStatus: string;
	newStatus: string;
	previousLabel: string;
	newLabel: string;
	facts: FactRow[];
	authorName: string;
	createdAtLabel: string;
}
