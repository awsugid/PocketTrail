// Settings actions redirect back with an English `?msg=` (also written by shared server modules
// that MCP uses). The page renders it through `flashText`, which swaps each known message for its
// translation and shows anything unknown as it came.
import * as m from '#lib/paraglide/messages.js';

const EXACT: Record<string, () => string> = {
	'Membership granted': () => m.people_flash_member_added(),
	'Member role changed': () => m.people_flash_role_changed(),
	'Membership restored': () => m.people_flash_restored(),
	'Access revoked; historical attribution retained': () => m.people_flash_revoked(),
	'Invitation created. Email sent.': () => m.people_flash_invite_sent(),
	'Invitation created. Email delivery is disabled.': () => m.people_flash_invite_disabled(),
	'Pocket created': () => m.pockets_flash_created(),
	'Pocket owner saved; historical assignments retained': () => m.pockets_flash_owner_saved(),
	'Mapping saved; no open transactions needed to move': () => m.routing_flash_mapping_none(),
	'Mapping removed; historical assignments retained': () => m.routing_flash_mapping_removed(),
	'Income explanation role saved': () => m.routing_flash_income_saved(),
	'Logo removed.': () => m.org_settings_flash_removed()
};

const LOGO_WARNINGS: Array<[RegExp, (match: string[]) => string]> = [
	[/It is (\d+) × (\d+), not square, so it is shown with empty margins\. A square logo looks best\./, (x) => m.org_settings_flash_warn_not_square({ width: x[1] ?? '', height: x[2] ?? '' })],
	[/It is only (\d+) px wide; at least (\d+) × \d+ px looks sharper\./, (x) => m.org_settings_flash_warn_small({ width: x[1] ?? '', side: x[2] ?? '' })]
];

/** Translates a flash message; unknown text is returned unchanged. */
export function flashText(message: string): string {
	const exact = EXACT[message];
	if (exact) return exact();
	let hit = message.match(/^Invitation created\. Email delivery failed - use Resend\. \((.*)\)$/);
	if (hit) return m.people_flash_invite_failed({ error: hit[1] ?? '' });
	hit = message.match(/^Mapping saved; (\d+) transactions? needing details moved to (.*)$/);
	if (hit) {
		const count = Number(hit[1]);
		return count === 1 ? m.routing_flash_mapping_moved_one({ count, name: hit[2] ?? '' }) : m.routing_flash_mapping_moved_other({ count, name: hit[2] ?? '' });
	}
	hit = message.match(/^Logo saved\.(?: (.*))?$/s);
	if (hit) {
		let rest = (hit[1] ?? '').trim();
		for (const [pattern, text] of LOGO_WARNINGS) rest = rest.replace(pattern, (...args) => text(args as string[]));
		return rest ? `${m.org_settings_flash_saved()} ${rest}` : m.org_settings_flash_saved();
	}
	return message;
}
