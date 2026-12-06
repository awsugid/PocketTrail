// Keeps messages/id.json and docs/i18n.md in step with messages/en.json.
//
//   node scripts/i18n-sync.mjs          # rewrite id.json (new keys get the English text) and the TODO list
//   node scripts/i18n-sync.mjs --check  # fail when either file is out of date (also run by the unit tests)
//
// messages/en.json is the source. A key that has no real Indonesian wording yet
// carries the English text in id.json and is listed under "Untranslated" in
// docs/i18n.md; once someone writes the Indonesian text in id.json the key drops
// off the list on the next run. Never write Indonesian wording by guessing.
import { readFileSync, writeFileSync } from 'node:fs';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const en = read('../messages/en.json');
const idPath = new URL('../messages/id.json', import.meta.url);
let id = {};
try { id = read('../messages/id.json'); } catch { /* first run */ }

const MARK_START = '<!-- untranslated:start -->';
const MARK_END = '<!-- untranslated:end -->';
const keys = Object.keys(en).filter((key) => !key.startsWith('$'));
const nextId = { $schema: en.$schema };
const untranslated = [];
for (const key of keys) {
	nextId[key] = typeof id[key] === 'string' ? id[key] : en[key];
	if (nextId[key] === en[key]) untranslated.push(key);
}
const idText = JSON.stringify(nextId, null, '\t') + '\n';
const list = `${MARK_START}\n${untranslated.length ? untranslated.map((key) => `- \`${key}\``).join('\n') : '_None: every key has Indonesian wording._'}\n${MARK_END}`;
const docPath = new URL('../docs/i18n.md', import.meta.url);
const doc = readFileSync(docPath, 'utf8');
const start = doc.indexOf(MARK_START);
const end = doc.indexOf(MARK_END);
if (start < 0 || end < start) throw new Error('docs/i18n.md is missing the untranslated list markers.');
const nextDoc = doc.slice(0, start) + list + doc.slice(end + MARK_END.length);

if (process.argv.includes('--check')) {
	const current = readFileSync(idPath, 'utf8');
	const stale = [current !== idText && 'messages/id.json', doc !== nextDoc && 'docs/i18n.md'].filter(Boolean);
	if (stale.length) {
		console.error(`Out of date: ${stale.join(', ')}. Run: node scripts/i18n-sync.mjs`);
		process.exit(1);
	}
} else {
	writeFileSync(idPath, idText);
	writeFileSync(docPath, nextDoc);
	console.log(`${keys.length} keys, ${untranslated.length} untranslated.`);
}
