// Synthetic email fixtures for `npm run preview:emails` (scripts/preview-emails.mjs)
// and the template unit tests: every transactional email, in id and en. No real
// people or data; the organization names match how the app is used.

import { invitationMessage } from '#lib/server/invitation_email.ts';
import { claimEmailMessage } from '#lib/server/claims/templates.ts';
import {
	assignmentMessage, digestMessage, explainMessage, mentionMessage, purposeMessage,
	type DigestEmailItem, type DigestReason, type OrgRef, type Recipient
} from '#lib/server/notification_templates.ts';
import type { SmtpMessage } from '#lib/server/smtp.ts';
import type { Locale } from '#lib/i18n.ts';

export const PREVIEW_BASE_URL = 'https://pocket.awscommunity.id';
/** Stands in for an uploaded logo; the preview script serves a local file for it. */
export const PREVIEW_LOGO_URL = `${PREVIEW_BASE_URL}/org-logo/1/preview-logo.png`;

export const ORG_WITH_LOGO: OrgRef = { name: 'AWS User Group Indonesia', slug: 'indonesia', logoUrl: PREVIEW_LOGO_URL };
export const ORG_NO_LOGO: OrgRef = { name: 'Komunitas Cloud Bandung', slug: 'cloud-bandung' };

const recipient = (locale: Locale, invited = false): Recipient => ({
	email: invited ? 'tamu.baru@gmail.com' : 'rina.pratiwi@gmail.com',
	name: invited ? 'tamu.baru@gmail.com' : 'Rina Pratiwi',
	invited,
	locale
});

const DIGEST_ROWS: Array<[string, number, string, DigestReason]> = [
	['Hotel Ibis Jakarta Kuningan', -4_250_000_00, '2026-09-12', 'changes_requested'],
	['Percetakan Jaya Abadi / Jago 102938475', -1_875_000_00, '2026-10-03', 'changes_requested'],
	['Kopi Kenangan', -486_000_00, '2026-11-08', 'changes_requested'],
	['Tokopedia', -1_299_000_00, '2026-09-20', 'needs_evidence'],
	['Grab Indonesia', -187_500_00, '2026-09-28', 'needs_evidence'],
	['Sewa Gedung Serbaguna Kuningan', -6_500_000_00, '2026-10-05', 'needs_evidence'],
	['Bakmi GM', -742_000_00, '2026-10-05', 'needs_evidence'],
	['Gojek', -96_000_00, '2026-10-11', 'needs_evidence'],
	['Shopee', -315_000_00, '2026-10-19', 'needs_evidence'],
	['Indomaret', -128_400_00, '2026-10-26', 'needs_evidence'],
	['Traveloka', -2_140_000_00, '2026-11-02', 'needs_evidence'],
	['Alfamart', -64_900_00, '2026-11-15', 'needs_evidence'],
	['PT Maju Bersama Teknologi', 15_000_000_00, '2026-09-30', 'needs_notes'],
	['BUDI SANTOSO / Jago 556677889', 250_000_00, '2026-10-14', 'needs_notes'],
	['Donasi QRIS Meetup', 1_340_000_00, '2026-10-24', 'needs_notes'],
	['PT Cloud Nusantara', 5_000_000_00, '2026-11-20', 'needs_notes'],
	['Telkomsel', -350_000_00, '2026-11-21', 'needs_details']
];

export const DIGEST_17: DigestEmailItem[] = DIGEST_ROWS.map(([counterparty, amountMinor, date, reason], index) => ({
	txnId: 120 + index, date, counterparty, amountMinor, reason
}));

const DIGEST_3: DigestEmailItem[] = [
	{ txnId: 41, date: '2026-11-03', counterparty: 'Toko Kue Sari Rasa', amountMinor: -275_000_00, reason: 'needs_evidence' },
	{ txnId: 44, date: '2026-11-09', counterparty: 'Sponsor Meetup Bandung', amountMinor: 2_000_000_00, reason: 'needs_notes' },
	{ txnId: 47, date: '2026-11-18', counterparty: 'Grab Indonesia', amountMinor: -58_000_00, reason: 'changes_requested' }
];

const ASSIGNED = [
	{ txnId: 210, date: '2026-12-01', counterparty: 'Sewa Proyektor Bintang', amountMinor: -450_000_00 },
	{ txnId: 211, date: '2026-12-02', counterparty: 'Kopi Kenangan', amountMinor: -312_000_00 },
	{ txnId: 212, date: '2026-12-03', counterparty: 'Percetakan Jaya Abadi / Jago 102938475', amountMinor: -980_000_00 }
];

const MEETUP = { name: 'Meetup Desember', allocatedMinor: 3_250_000_00, actorName: 'Budi Santoso' };

const SAMPLE_CLAIM = {
	id: 42,
	status: 'waiting' as const,
	amountMinor: 175_000_00,
	purchaseDate: '2026-12-04',
	description: 'Snack dan air mineral buat speaker meetup',
	claimantName: 'Dina Kusuma'
};

export interface PreviewEmail {
	/** File-safe id, e.g. `digest`. */
	id: string;
	title: string;
	render: (locale: Locale) => SmtpMessage;
}

/** Every transactional email PocketTrail sends, with realistic data. */
export const PREVIEW_EMAILS: PreviewEmail[] = [
	{ id: 'digest', title: 'Weekly digest — 17 items, organization logo', render: (l) => digestMessage(ORG_WITH_LOGO, recipient(l), DIGEST_17, PREVIEW_BASE_URL) },
	{ id: 'digest-small', title: 'Weekly digest — 3 items, no logo, invited member', render: (l) => digestMessage(ORG_NO_LOGO, recipient(l, true), DIGEST_3, PREVIEW_BASE_URL) },
	{ id: 'digest-one', title: 'Weekly digest — 1 item', render: (l) => digestMessage(ORG_NO_LOGO, recipient(l), DIGEST_3.slice(0, 1), PREVIEW_BASE_URL) },
	{ id: 'digest-two', title: 'Weekly digest — 2 items (no summary box)', render: (l) => digestMessage(ORG_WITH_LOGO, recipient(l), DIGEST_3.slice(0, 2), PREVIEW_BASE_URL) },
	{ id: 'assignment', title: 'Assignment — 3 transactions', render: (l) => assignmentMessage(ORG_WITH_LOGO, recipient(l), ASSIGNED, PREVIEW_BASE_URL) },
	{ id: 'assignment-one', title: 'Assignment — 1 transaction, no logo', render: (l) => assignmentMessage(ORG_NO_LOGO, recipient(l), ASSIGNED.slice(0, 1), PREVIEW_BASE_URL) },
	{ id: 'mention-anonymous', title: 'Mention — author unknown, no transaction facts', render: (l) => mentionMessage(ORG_NO_LOGO, recipient(l), 134, PREVIEW_BASE_URL) },
	{ id: 'mention', title: 'Mention in a transaction discussion', render: (l) => mentionMessage(ORG_WITH_LOGO, recipient(l), 134, PREVIEW_BASE_URL, { date: '2026-11-08', counterparty: 'Kopi Kenangan', amountMinor: -486_000_00, actorName: 'Budi Santoso' }) },
	{ id: 'purpose-message', title: 'New message in a purpose discussion', render: (l) => purposeMessage(ORG_WITH_LOGO, recipient(l), 18, PREVIEW_BASE_URL, false, MEETUP) },
	{ id: 'purpose-assigned', title: 'Purpose assigned', render: (l) => purposeMessage(ORG_NO_LOGO, recipient(l), 18, PREVIEW_BASE_URL, true, MEETUP) },
	{ id: 'explain', title: 'Explanation request (explain-own-actions role)', render: (l) => explainMessage(ORG_WITH_LOGO, recipient(l), PREVIEW_BASE_URL, ASSIGNED.slice(0, 2)) },
	{
		id: 'invitation', title: 'Invitation — organization logo',
		render: (l) => invitationMessage({ email: 'tamu.baru@gmail.com', organization: ORG_WITH_LOGO.name, role: 'Bendahara', expiresAt: Date.UTC(2026, 11, 13, 3, 0), acceptUrl: `${PREVIEW_BASE_URL}/invitations/accept?token=preview-token-not-real`, orgLogoUrl: PREVIEW_LOGO_URL, locale: l })
	},
	{
		id: 'invitation-nologo', title: 'Invitation — no logo',
		render: (l) => invitationMessage({ email: 'tamu.baru@gmail.com', organization: ORG_NO_LOGO.name, role: 'Member', expiresAt: Date.UTC(2026, 11, 13, 3, 0), acceptUrl: `${PREVIEW_BASE_URL}/invitations/accept?token=preview-token-not-real`, locale: l })
	},
	{
		id: 'claim-pool', title: 'Reimbursement — new claim in pool (to reviewer)',
		render: (l) => claimEmailMessage({ kind: 'claim_submitted', audience: 'pool_reviewer', claim: SAMPLE_CLAIM, org: null, recipient: recipient(l), baseUrl: PREVIEW_BASE_URL })
	},
	{
		id: 'claim-approved', title: 'Reimbursement — approved (to claimant)',
		render: (l) => claimEmailMessage({ kind: 'claim_decided', audience: 'claimant', claim: { ...SAMPLE_CLAIM, status: 'approved' }, org: ORG_WITH_LOGO, recipient: recipient(l), baseUrl: PREVIEW_BASE_URL })
	},
	{
		id: 'claim-paid', title: 'Reimbursement — paid (to claimant)',
		render: (l) => claimEmailMessage({ kind: 'claim_paid', audience: 'claimant', claim: { ...SAMPLE_CLAIM, status: 'paid' }, org: ORG_WITH_LOGO, recipient: recipient(l), baseUrl: PREVIEW_BASE_URL })
	},
	{
		id: 'digest-reviewer-claims', title: 'Weekly digest — reviewer with pool + org claims',
		render: (l) => digestMessage(ORG_WITH_LOGO, recipient(l), DIGEST_3.slice(0, 2), PREVIEW_BASE_URL, {
			poolCount: 4,
			orgClaims: [{ id: 42, amountMinor: 175_000_00, purchaseDate: '2026-12-04', description: 'Snack dan air mineral buat speaker meetup', claimantName: 'Dina Kusuma' }]
		})
	}
];
