// End-to-end reimbursement journey against the built Worker (plan §5, WP-I):
// claimant submits → pool reviewer requests changes → claimant posts in thread
// and resubmits → org approves (creates purpose) → transfer proof marks paid →
// bank payout imported and allocated to the claim purpose (with Rp 6,500
// transfer fee) → submitting approves automatically through reimbursement
// claims; plus a mixed claim/non-claim payout that goes through normal review.
import { Client } from '../harness.mjs';
import { csrfFrom, postMultipart, signIn, statement, syntheticPdf } from './_util.mjs';

const VALID_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1, 2, 3, 4]);
const pngFile = (name, salt = 0) => new File([new Uint8Array([...VALID_PNG, salt])], name, { type: 'image/png' });
const DUMMY_TURNSTILE = 'XXXX.DUMMY.TOKEN.XXXX';

export async function checks(ctx) {
	const { extractCsrf } = ctx;
	let failures = 0;
	const check = (name, condition, detail = '') => {
		if (condition) process.stdout.write(`  ok   ${name}\n`);
		else {
			failures += 1;
			process.stdout.write(`  FAIL ${name}${detail ? ` — ${detail}` : ''}\n`);
		}
	};

	const carol = new Client();
	const alice = new Client();
	const dana = new Client();
	await signIn(carol, extractCsrf, 'carol');
	await signIn(alice, extractCsrf, 'alice');
	await signIn(dana, extractCsrf, 'dana');

	const revisionOf = (html) => html.match(/name="revision"\s+value="(\d+)"/)?.[1] ?? html.match(/revision:(\d+)/)?.[1] ?? '1';

	// ----------------------------------------- 1. Claimant submits a claim
	const newFormHtml = await (await carol.get('/reimburse/baru')).text();
	const carolCsrf = csrfFrom(newFormHtml) ?? '';
	const submitRes = await postMultipart(
		carol,
		'/reimburse/baru?/submit',
		{
			csrf_token: carolCsrf,
			amount: '120.000',
			purchase_date: '2025-06-06',
			description: 'Konsumsi panitia meetup',
			event_note: 'Meetup Juni',
			'cf-turnstile-response': DUMMY_TURNSTILE
		},
		{ receipt: pngFile('struk-konsumsi.png', 1) }
	);
	const submitHtml = await submitRes.text();
	const claimId = submitHtml.match(/href="\/reimburse\/(\d+)"/)?.[1] ?? '';
	check('claimant submits a reimbursement claim behind Turnstile', submitRes.status === 200 && claimId !== '', `${submitRes.status} id=${claimId}`);

	// ----------------------------------------- 2. Pool redaction + Minta revisi
	const poolHtml = await (await alice.get('/reimburse/masuk')).text();
	const aliceCsrf = csrfFrom(poolHtml) ?? '';
	check(
		'new claim appears in the pool without leaking claimant email or bank details',
		poolHtml.includes('Konsumsi panitia meetup') && !poolHtml.includes('carol@example.test') && !poolHtml.includes('0000000000')
	);

	const poolDetailHtml = await (await alice.get(`/reimburse/${claimId}?aksi=revisi`)).text();
	const changesRes = await alice.postForm(`/reimburse/${claimId}?/changes`, {
		csrf_token: aliceCsrf,
		revision: revisionOf(poolDetailHtml),
		org_id: '1',
		note: 'Tolong jelasin jumlah porsinya'
	});
	check('pool reviewer requests changes and claims ownership into demo-jakarta', changesRes.status === 200 || changesRes.status === 303, String(changesRes.status));

	// ----------------------------------------- 3. Claimant thread + resubmit
	const carolClaimHtml = await (await carol.get(`/reimburse/${claimId}`)).text();
	check(
		'claimant sees Perlu revisi and the owning organization name',
		carolClaimHtml.includes('data-status="changes_requested"') && carolClaimHtml.includes('Jakarta — synthetic demo')
	);
	const msgRes = await carol.postForm(`/reimburse/${claimId}?/message`, {
		csrf_token: carolCsrf,
		body: 'Total 10 box nasi buat panitia.'
	});
	check('claimant posts a reply in the claim thread', msgRes.status === 200 || msgRes.status === 303, String(msgRes.status));

	const resubmitRes = await postMultipart(
		carol,
		`/reimburse/${claimId}?/resubmit`,
		{
			csrf_token: carolCsrf,
			revision: revisionOf(carolClaimHtml),
			amount: '120.000',
			purchase_date: '2025-06-06',
			description: 'Konsumsi panitia 10 box',
			event_note: 'Meetup Juni',
			'cf-turnstile-response': DUMMY_TURNSTILE
		},
		{ receipt: pngFile('struk-konsumsi-v2.png', 2) }
	);
	check('claimant resubmits the revised claim', resubmitRes.status === 200 || resubmitRes.status === 303, String(resubmitRes.status));

	// ----------------------------------------- 4. Org queue + Approve + Paid
	const queueHtml = await (await alice.get('/org/demo-jakarta/reimburse')).text();
	check('resubmitted claim lands in the organization claim queue', queueHtml.includes('Konsumsi panitia 10 box'));

	const ownerHtml = await (await alice.get(`/reimburse/${claimId}?aksi=setujui`)).text();
	check(
		'owning organization sees claimant full email and thread message',
		ownerHtml.includes('carol@example.test') && ownerHtml.includes('Total 10 box nasi')
	);

	const approveRes = await postMultipart(alice, `/reimburse/${claimId}?/approve`, {
		csrf_token: aliceCsrf,
		revision: revisionOf(ownerHtml),
		org_id: '1',
		note: 'Oke disetujui'
	});
	check('organization approver approves the resubmitted claim', approveRes.status === 200 || approveRes.status === 303, String(approveRes.status));

	const approvedHtml = await (await alice.get(`/reimburse/${claimId}`)).text();
	const purposePath = approvedHtml.match(/href="(\/org\/demo-jakarta\/purposes\/\d+)"/)?.[1] ?? '';
	check('approval creates and links a claim purpose and snapshots payout details', approvedHtml.includes('data-status="approved"') && approvedHtml.includes('0000000000') && purposePath !== '', purposePath);

	const purposeHtml = await (await alice.get(purposePath)).text();
	check('purpose page displays the linked reimbursement panel', purposeHtml.includes(`#${claimId}`) || purposeHtml.includes(`/reimburse/${claimId}`));

	const payRes = await postMultipart(
		alice,
		`/reimburse/${claimId}?/pay`,
		{ csrf_token: aliceCsrf, revision: revisionOf(approvedHtml) },
		{ transfer_proof: pngFile('bukti-transfer-carol.png', 3) }
	);
	check('attaching transfer proof marks the claim paid', payRes.status === 200 || payRes.status === 303, String(payRes.status));

	const paidHtml = await (await alice.get(`/reimburse/${claimId}`)).text();
	const proofHref = paidHtml.match(/href="(\/reimburse\/files\/\d+)"[^>]*>(?:(?!<\/a>)[\s\S])*?bukti-transfer-carol\.png/)?.[1] ?? '';
	check('claimant can download transfer proof while an unrelated member gets 404',
		proofHref !== '' && (await carol.get(proofHref)).status === 200 && (await dana.get(proofHref)).status === 404,
		proofHref
	);

	// Second approved claim so we can also test a mismatched/mixed payout.
	const secondSubmit = await postMultipart(
		carol,
		'/reimburse/baru?/submit',
		{
			csrf_token: carolCsrf,
			amount: '50.000',
			purchase_date: '2025-06-06',
			description: 'Kabel HDMI proyektor',
			event_note: 'Meetup Juni',
			'cf-turnstile-response': DUMMY_TURNSTILE
		},
		{ receipt: pngFile('struk-hdmi.png', 4) }
	);
	const claim2Id = (await secondSubmit.text()).match(/href="\/reimburse\/(\d+)"/)?.[1] ?? '';
	const claim2Detail = await (await alice.get(`/reimburse/${claim2Id}?aksi=setujui`)).text();
	await postMultipart(alice, `/reimburse/${claim2Id}?/approve`, {
		csrf_token: aliceCsrf,
		revision: revisionOf(claim2Detail),
		org_id: '1',
		note: ''
	});

	// -------------------------- 5. Import bank payouts + approval through claims
	const importText = statement([
		{
			date: '07 Jun 2025',
			time: '10:00',
			source: 'Transfer Reimburse Carol',
			details: 'Outgoing Transfer',
			notes: 'Reimburse konsumsi + biaya admin',
			amount: '-126.500,00',
			balance: '8.373.500,00',
			id: 'JPXCLM1001'
		},
		{
			date: '07 Jun 2025',
			time: '10:15',
			source: 'Transfer Gabungan Carol',
			details: 'Outgoing Transfer',
			notes: 'Reimburse kabel + operasional lain',
			amount: '-130.000,00',
			balance: '8.243.500,00',
			id: 'JPXCLM1002'
		}
	]);
	const importsHtml = await (await alice.get('/org/demo-jakarta/imports')).text();
	const importCsrf = csrfFrom(importsHtml) ?? '';
	const staged = await postMultipart(
		alice,
		'/org/demo-jakarta/imports',
		{ csrf_token: importCsrf, pocket_id: '1', statement_text: importText },
		{ file: syntheticPdf('claims-payouts') }
	);
	const batchPath = staged.headers.get('location') ?? '';
	await alice.postForm(`${batchPath}?/confirm`, { csrf_token: importCsrf });

	const ledgerHtml = await (await alice.get('/org/demo-jakarta/transactions')).text();
	const txnIdFor = (label) => {
		const idx = ledgerHtml.indexOf(label);
		if (idx < 0) return null;
		const before = ledgerHtml.slice(Math.max(0, idx - 600), idx + 300);
		return before.match(/\/org\/demo-jakarta\/transactions\/(\d+)/)?.[1] ?? null;
	};
	const payoutId = txnIdFor('Transfer Reimburse Carol');
	const mixedId = txnIdFor('Transfer Gabungan Carol');
	check('both imported payout transactions appear in the ledger', Boolean(payoutId && mixedId), `payout=${payoutId} mixed=${mixedId}`);

	if (payoutId) {
		const txnPath = `/org/demo-jakarta/transactions/${payoutId}`;
		const txnHtml = await (await alice.get(txnPath)).text();
		const txnCsrf = csrfFrom(txnHtml) ?? '';
		const alloc = await alice.postForm(`${txnPath}?/allocations`, {
			csrf_token: txnCsrf,
			revision: revisionOf(txnHtml),
			responsible_member_id: '1',
			'alloc_purpose[]': 'Reimburse: Konsumsi panitia 10 box',
			'alloc_amount[]': '120000',
			'alloc_member[]': '',
			justification: 'Payout for Carol reimbursement'
		});
		check('payout allocates to the approved claim purpose (leaving Rp 6,500 transfer fee)', alloc.status === 303, String(alloc.status));

		const afterAlloc = await (await alice.get(txnPath)).text();
		const submitPayout = await alice.postForm(`${txnPath}?/submit`, {
			csrf_token: txnCsrf,
			revision: revisionOf(afterAlloc)
		});
		check('submitting a claim-covered payout with Rp 6,500 fee succeeds', submitPayout.status === 303, String(submitPayout.status));

		const afterSubmit = await (await alice.get(txnPath)).text();
		check(
			'claim-covered payout is automatically approved through reimbursement claims with transfer fee noted',
			/Approved through reimbursement claims|Disetujui lewat reimburse/.test(afterSubmit) && afterSubmit.includes('Rp 6.500'),
			afterSubmit.match(/(?:Approved|Disetujui)[^<]{0,120}/)?.[0] ?? 'missing approval text'
		);
	}

	if (mixedId) {
		const txnPath = `/org/demo-jakarta/transactions/${mixedId}`;
		const txnHtml = await (await alice.get(txnPath)).text();
		const txnCsrf = csrfFrom(txnHtml) ?? '';
		const body = new URLSearchParams();
		body.append('csrf_token', txnCsrf);
		body.append('revision', revisionOf(txnHtml));
		body.append('responsible_member_id', '1');
		body.append('alloc_purpose[]', 'Reimburse: Kabel HDMI proyektor');
		body.append('alloc_amount[]', '50000');
		body.append('alloc_member[]', '');
		body.append('alloc_purpose[]', 'DEMO: non-claim item');
		body.append('alloc_amount[]', '80000');
		body.append('alloc_member[]', '');
		body.append('justification', 'Mixed payout with non-claim expense');
		const alloc = await alice.request(`${txnPath}?/allocations`, {
			method: 'POST',
			headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html', origin: ctx.ORIGIN },
			body
		});
		check('mixed payout allocates to claim purpose plus non-claim purpose', alloc.status === 303, String(alloc.status));

		// Document the non-claim purpose so the mixed payout is ready to submit.
		const afterAlloc = await (await alice.get(txnPath)).text();
		const nonClaimPurpose = afterAlloc.match(/DEMO: non-claim item[\s\S]{0,1500}?href="(\/org\/demo-jakarta\/purposes\/\d+)"/)?.[1];
		if (nonClaimPurpose) {
			const pHtml = await (await alice.get(nonClaimPurpose)).text();
			const pCsrf = csrfFrom(pHtml) ?? '';
			await alice.postForm(`${nonClaimPurpose}?/notes`, {
				csrf_token: pCsrf,
				revision: revisionOf(pHtml),
				notes: 'Extra operational purchase; paid cash at market'
			});
		}
		const beforeSubmit = await (await alice.get(txnPath)).text();
		const submitMixed = await alice.postForm(`${txnPath}?/submit`, {
			csrf_token: txnCsrf,
			revision: revisionOf(beforeSubmit)
		});
		check('submitting a mixed payout opens a normal review round', submitMixed.status === 303, String(submitMixed.status));
		const afterMixed = await (await alice.get(txnPath)).text();
		check(
			'mixed payout is NOT auto-approved through reimbursement claims',
			!/Approved through reimbursement claims|Disetujui lewat reimburse/.test(afterMixed) && /Pending review|Menunggu review/.test(afterMixed),
			'expected Pending review'
		);
	}

	return failures;
}
