// Runtime security and authorization checks for the migration slice.
//
// Boots the real Worker through e2e/harness.mjs and drives it over HTTP, so
// these are checks against the deployed shape of the application rather than
// against mocks.

import { createHmac } from 'node:crypto';

import {
	Client,
	ORIGIN,
	ROOT,
	OTHER_SECRET,
	SECRET,
	extractCsrf,
	rawRequest,
	setCookies,
	withWorker
} from './harness.mjs';
import { printSummary } from './report.mjs';

const results = [];
let failures = 0;

function check(name, condition, detail = '') {
	if (condition) {
		results.push(`  ok   ${name}`);
		return true;
	}
	failures += 1;
	results.push(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
	return false;
}

await withWorker(async () => {
	await runChecks();
});

process.stdout.write(`${results.join('\n')}\n`);
if (failures > 0) process.stdout.write(`\nWorker log: ${ROOT}/.wrangler/dev.log\n`);
printSummary('runtime', results.length - failures, failures);

async function runChecks() {
	// ---------------------------------------------------------------- bindings
	const anon = new Client();
	const health = await anon.get('/healthz');
	const healthBody = await health.text();
	check('healthz reports liveness', health.status === 200 && healthBody.startsWith('ok'), healthBody);
	check(
		'healthz proves local D1 and R2 bindings are wired',
		healthBody.includes('bindings=db,documents,session-key'),
		healthBody
	);

	// ------------------------------------------------------- unauthenticated access
	const noSession = await anon.get('/orgs');
	check(
		'unauthenticated /orgs redirects to /login',
		noSession.status === 303 && noSession.headers.get('location') === '/login',
		`${noSession.status} ${noSession.headers.get('location')}`
	);

	const noSessionLedger = await anon.get('/org/demo-jakarta/transactions');
	check(
		'unauthenticated ledger redirects to /login',
		noSessionLedger.status === 303 &&
			noSessionLedger.headers.get('location') === '/login',
		`${noSessionLedger.status} ${noSessionLedger.headers.get('location')}`
	);

	// ------------------------------------------------- return path survives sign-in
	const deepLinker = new Client();
	await deepLinker.get('/org/demo-jakarta/transactions/1');
	const deepCsrf = extractCsrf(await (await deepLinker.get('/login')).text());
	const resumed = await deepLinker.postForm('/login?/dev', { csrf_token: deepCsrf ?? '', user_id: 'alice' });
	check(
		'sign-in returns to the deep link that asked for it',
		resumed.status === 303 && resumed.headers.get('location') === '/org/demo-jakarta/transactions/1',
		`${resumed.status} ${resumed.headers.get('location')}`
	);
	const offsite = new Client();
	const offsiteCsrf = extractCsrf(await (await offsite.get('/login')).text());
	const offsiteLogin = await offsite.postForm('/login?/dev', { csrf_token: offsiteCsrf ?? '', user_id: 'alice', next: '//evil.example/steal' });
	check(
		'an off-site return path is ignored after sign-in',
		offsiteLogin.status === 303 && offsiteLogin.headers.get('location') === '/',
		`${offsiteLogin.status} ${offsiteLogin.headers.get('location')}`
	);

	// ------------------------------------------------------------- fixture sign-in
	const alice = new Client();
	const loginPage = await alice.get('/login');
	const loginHtml = await loginPage.text();
	check('login page renders', loginPage.status === 200, String(loginPage.status));
	check(
		'login sets a pre-authentication challenge cookie',
		setCookies(loginPage).some((cookie) => cookie.startsWith('pt_session=')),
		setCookies(loginPage).join(' | ')
	);
	const loginCsrf = extractCsrf(loginHtml);
	check('login page carries a CSRF token', loginCsrf !== null);
	check(
		'local fixture identities are listed on loopback',
		loginHtml.includes('Alice (fixture)') && loginHtml.includes('Bob (fixture)'),
		'fixture list missing'
	);

	// Sign-in must be rejected without the challenge cookie.
	const noChallenge = new Client();
	const bare = await noChallenge.postForm('/login?/dev', {
		csrf_token: loginCsrf ?? '',
		user_id: 'alice'
	});
	check(
		'fixture sign-in without a challenge cookie is rejected',
		bare.status === 403,
		String(bare.status)
	);

	// Sign-in must be rejected with a wrong CSRF token.
	const wrongCsrf = await alice.postForm('/login?/dev', {
		csrf_token: '0'.repeat(32),
		user_id: 'alice'
	});
	check(
		'fixture sign-in with a wrong CSRF token is rejected',
		wrongCsrf.status === 403,
		String(wrongCsrf.status)
	);

	// A cross-site Origin is rejected even with the correct token.
	const crossOrigin = await alice.postForm(
		'/login?/dev',
		{ csrf_token: loginCsrf ?? '', user_id: 'alice' },
		{ origin: 'https://evil.example' }
	);
	check(
		'cross-origin sign-in is rejected',
		crossOrigin.status === 403,
		String(crossOrigin.status)
	);

	// An unknown identity is rejected with the real token.
	const unknownIdentity = await alice.postForm('/login?/dev', {
		csrf_token: loginCsrf ?? '',
		user_id: 'nobody'
	});
	check(
		'unknown fixture identity is rejected',
		unknownIdentity.status === 403,
		String(unknownIdentity.status)
	);

	const signedIn = await alice.postForm('/login?/dev', {
		csrf_token: loginCsrf ?? '',
		user_id: 'alice'
	});
	check(
		'valid fixture sign-in redirects to authenticated landing',
		signedIn.status === 303 && signedIn.headers.get('location') === '/',
		`${signedIn.status} ${signedIn.headers.get('location')}`
	);
	check(
		'session cookie is HttpOnly, Lax and scoped to the whole app',
		setCookies(signedIn).some(
			(cookie) =>
				cookie.startsWith('pt_session=') &&
				/HttpOnly/i.test(cookie) &&
				/SameSite=Lax/i.test(cookie) &&
				/Path=\//.test(cookie)
		),
		setCookies(signedIn).join(' | ')
	);

	// -------------------------------------------------------- organization choice
	const firstLanding = await alice.get('/');
	check('one active organization is selected', firstLanding.headers.get('location') === '/org/demo-jakarta');
	const orgsPage = await alice.get('/orgs');
	const orgsHtml = await orgsPage.text();
	check('organization selection renders', orgsPage.status === 200, String(orgsPage.status));
	check(
		'only organizations with an active membership are listed',
		orgsHtml.includes('Jakarta — synthetic demo') &&
			!orgsHtml.includes('Indonesia — synthetic demo'),
		'org list is wrong'
	);

	// ------------------------------------------------------ combined My work (/work)
	const workAnon = await new Client().get('/work');
	check('unauthenticated /work redirects to /login', workAnon.status === 303 && workAnon.headers.get('location') === '/login', String(workAnon.status));
	const work = await alice.get('/work');
	const workHtml = await work.text();
	check(
		'combined My work renders only joined organizations',
		work.status === 200 && workHtml.includes('Jakarta — synthetic demo') && !workHtml.includes('Indonesia — synthetic demo'),
		String(work.status)
	);

	// -------------------------------------------------------------- ledger read
	const ledger = await alice.get('/org/demo-jakarta/transactions');
	const ledgerHtml = await ledger.text();
	check('ledger renders for a member', ledger.status === 200, String(ledger.status));
	const cookie = alice.cookieHeader();
	const rememberedLanding = await fetch(`${ORIGIN}/`, { headers: { cookie: `${cookie}; pt_org_alice=demo-jakarta` }, redirect: 'manual' });
	check('landing opens last accessible organization', rememberedLanding.headers.get('location') === '/org/demo-jakarta');
	const stale = await fetch(`${ORIGIN}/`, { headers: { cookie: `${cookie}; pt_org_alice=missing` }, redirect: 'manual' });
	check('missing remembered organization falls back safely', stale.headers.get('location') === '/orgs');
	check(
		'exact money semantics survive rendering',
		ledgerHtml.includes('-Rp 1.500.000') && ledgerHtml.includes('Rp 8.500.000'),
		'amounts missing'
	);
	check(
		'ledger shows verification and responsibility facts',
		/Needs details|Perlu dilengkapi/.test(ledgerHtml) &&
			/Approved|Disetujui/.test(ledgerHtml) &&
			ledgerHtml.includes('Demo Coffee Supplier'),
		'row facts missing'
	);
	check(
		'responses are private and not frameable',
		(ledger.headers.get('cache-control') ?? '').includes('no-store') &&
			ledger.headers.get('x-frame-options') === 'DENY' &&
			(ledger.headers.get('x-content-type-options') ?? '') === 'nosniff',
		`${ledger.headers.get('cache-control')} ${ledger.headers.get('x-frame-options')}`
	);

	const filtered = await alice.get('/org/demo-jakarta/transactions?status=needs_details');
	const filteredHtml = await filtered.text();
	check(
		'needs-details filter keeps only documentation shortfalls',
		filtered.status === 200 &&
			filteredHtml.includes('Demo Coffee Supplier') &&
			!filteredHtml.includes('Demo Venue'),
		`${filtered.status}`
	);

	// ------------------------------------------------------------- cross-org reads
	const foreignOrg = await alice.get('/org/demo-indonesia/transactions');
	check(
		'a non-member cannot read another organization\'s ledger',
		foreignOrg.status === 403,
		String(foreignOrg.status)
	);

	const ownEntry = await alice.get('/org/demo-jakarta/transactions/1');
	check('a member can open one of their organization\'s entries', ownEntry.status === 200, String(ownEntry.status));

	const missingEntry = await alice.get('/org/demo-jakarta/transactions/999999');
	check('a missing entry is not found', missingEntry.status === 404, String(missingEntry.status));

	const crossOrgEntry = await alice.get('/org/demo-jakarta/transactions/900');
	check(
		'another organization\'s entry is indistinguishable from a missing one',
		crossOrgEntry.status === 404,
		String(crossOrgEntry.status)
	);

	const crossOrgPath = await alice.get('/org/demo-indonesia/transactions/900');
	check(
		'another organization\'s path is forbidden before the entry is looked up',
		crossOrgPath.status === 403,
		String(crossOrgPath.status)
	);

	const bogusId = await alice.get('/org/demo-jakarta/transactions/not-a-number');
	check('a non-numeric entry id is not found', bogusId.status === 404, String(bogusId.status));

	// ------------------------------------------------------ cross-org data leakage
	const bob = new Client();
	const bobLogin = await bob.get('/login');
	const bobCsrf = extractCsrf(await bobLogin.text());
	await bob.postForm('/login?/dev', { csrf_token: bobCsrf ?? '', user_id: 'bob' });
	const bobOrgs = await (await bob.get('/orgs')).text();
	check(
		'a multi-organization member sees every organization they belong to',
		bobOrgs.includes('Jakarta — synthetic demo') && bobOrgs.includes('Indonesia — synthetic demo'),
		'org list is wrong for bob'
	);
	const bobForeign = await bob.get('/org/demo-jakarta/transactions/900');
	check(
		'isolation follows the organization, not the user',
		bobForeign.status === 404,
		String(bobForeign.status)
	);

	// --------------------------------------------------- membership permission gate
	const dana = new Client();
	const danaLogin = await dana.get('/login');
	const danaCsrf = extractCsrf(await danaLogin.text());
	const danaSignedIn = await dana.postForm('/login?/dev', {
		csrf_token: danaCsrf ?? '',
		user_id: 'dana'
	});
	check('a member without the ledger permission can sign in', danaSignedIn.status === 303);
	const danaLedger = await dana.get('/org/demo-jakarta/transactions');
	const danaBody = await danaLedger.text();
	check(
		'an active member whose role lacks the permission is denied',
		danaLedger.status === 403,
		String(danaLedger.status)
	);
	check(
		'the denial names the missing permission',
		danaBody.includes('View transactions'),
		'denial wording missing'
	);
	const danaOrgs = await dana.get('/orgs');
	check(
		'a denied member still sees the organization they belong to',
		danaOrgs.status === 200,
		String(danaOrgs.status)
	);

	// --------------------------------------------------------- session integrity
	// Other cookies (the remembered locale) ride along; the integrity checks mutate the session cookie only.
	const aliceCookie = alice.cookieHeader().split('; ').find((cookie) => cookie.startsWith('pt_session=')) ?? '';
	check('session cookie is carried between requests', aliceCookie.includes('pt_session='));
	const value = aliceCookie.replace(/^pt_session=/, '');
	const [payload, signature] = value.split('.');

	const damaged = `${payload}.${signature.slice(0, -1)}${signature.endsWith('a') ? 'b' : 'a'}`;
	const tampered = await fetch(`${ORIGIN}/orgs`, {
		headers: { cookie: `pt_session=${damaged}` },
		redirect: 'manual'
	});
	check(
		'a tampered session signature is rejected as unauthenticated',
		tampered.status === 303 && tampered.headers.get('location') === '/login?notice=expired',
		`${tampered.status} ${tampered.headers.get('location')}`
	);

	// A payload signed with a different key must not authenticate.
	const wrongKeySignature = createHmac('sha256', OTHER_SECRET).update(payload).digest('hex');
	const wrongKey = await fetch(`${ORIGIN}/orgs`, {
		headers: { cookie: `pt_session=${payload}.${wrongKeySignature}` },
		redirect: 'manual'
	});
	check(
		'a session signed with another key is rejected',
		wrongKey.status === 303 && wrongKey.headers.get('location') === '/login?notice=expired',
		`${wrongKey.status} ${wrongKey.headers.get('location')}`
	);

	// A correctly signed but expired session must not authenticate.
	const expiredAt = Math.floor(Date.now() / 1000) - 60;
	const expiredCsrf = createHmac('sha256', SECRET)
		.update(`csrf:alice:${expiredAt}`)
		.digest('hex')
		.slice(0, 32);
	const expiredPayload = Buffer.from(
		JSON.stringify({ uid: 'alice', csrf: expiredCsrf, exp: expiredAt }),
		'utf8'
	).toString('base64url');
	const expiredSignature = createHmac('sha256', SECRET).update(expiredPayload).digest('hex');
	const expired = await fetch(`${ORIGIN}/orgs`, {
		headers: { cookie: `pt_session=${expiredPayload}.${expiredSignature}` },
		redirect: 'manual'
	});
	check(
		'a correctly signed but expired session is rejected',
		expired.status === 303 && expired.headers.get('location') === '/login?notice=expired',
		`${expired.status} ${expired.headers.get('location')}`
	);

	// A correctly signed payload whose CSRF token was substituted is rejected.
	const forgedCsrfPayload = Buffer.from(
		JSON.stringify({ uid: 'alice', csrf: 'f'.repeat(32), exp: expiredAt + 3600 }),
		'utf8'
	).toString('base64url');
	const forgedCsrfSignature = createHmac('sha256', SECRET)
		.update(forgedCsrfPayload)
		.digest('hex');
	const forgedCsrf = await fetch(`${ORIGIN}/orgs`, {
		headers: { cookie: `pt_session=${forgedCsrfPayload}.${forgedCsrfSignature}` },
		redirect: 'manual'
	});
	check(
		'a signed payload with a substituted CSRF token is rejected',
		forgedCsrf.status === 303 && forgedCsrf.headers.get('location') === '/login?notice=expired',
		`${forgedCsrf.status} ${forgedCsrf.headers.get('location')}`
	);

	// ------------------------------------------------------------ loopback gate
	const loopbackPostBody = new URLSearchParams({
		csrf_token: loginCsrf ?? '',
		user_id: 'alice'
	}).toString();
	const loopbackGate = await rawRequest('pockettrail.example', {
		method: 'POST',
		path: '/login?/dev',
		headers: {
			'content-type': 'application/x-www-form-urlencoded',
			accept: 'text/html',
			// The attacker controls Host and Origin consistently; the loopback
			// gate must still refuse.
			origin: 'http://pockettrail.example',
			'sec-fetch-site': 'same-origin'
		},
		body: loopbackPostBody
	});
	check(
		'a public Host header cannot reach fixture sign-in',
		loopbackGate.status === 403 && loopbackGate.body.includes('loopback'),
		`${loopbackGate.status} ${loopbackGate.body.slice(0, 160)}`
	);
	const publicLoginPage = await rawRequest('pockettrail.example', { path: '/login' });
	check(
		'a public Host header does not list fixture identities',
		publicLoginPage.status === 200 && !publicLoginPage.body.includes('Alice (fixture)'),
		String(publicLoginPage.status)
	);
	check(
		'a public Host header does not render the fixture-identity sentence',
		!publicLoginPage.body.includes('No local fixture identities') && !publicLoginPage.body.includes('Local fixtures'),
		publicLoginPage.body.slice(0, 160)
	);
	check(
		'the login page carries a noscript Google sign-in fallback',
		/<noscript>[\s\S]*Browser kamu atau pemblokir konten ngeblok accounts\.google\.com\.[\s\S]*<\/noscript>/.test(
			publicLoginPage.body.replaceAll('&#39;', "'").replaceAll('&apos;', "'")
		),
		publicLoginPage.body.slice(-600)
	);
	const publicHealth = await rawRequest('pockettrail.example', { path: '/healthz' });
	check(
		'a public Host header learns nothing beyond liveness',
		publicHealth.body.trim() === 'ok',
		publicHealth.body.trim()
	);

	// ------------------------------------------------------------------ language
	// Bahasa Indonesia is the default; English is a per-user option (ADR 0011).
	const langOf = (html) => html.match(/<html lang="([^"]*)"/)?.[1] ?? null;
	const loginLang = async (headers = {}) => langOf(await (await new Client().request('/login', { headers })).text());
	check('sign-in page defaults to Bahasa Indonesia', (await loginLang()) === 'id');
	check('sign-in page follows Accept-Language: en', (await loginLang({ 'accept-language': 'en-GB,en;q=0.9' })) === 'en');
	check('sign-in page ignores unsupported browser languages', (await loginLang({ 'accept-language': 'fr-FR,fr;q=0.9' })) === 'id');
	check('the locale cookie beats Accept-Language before sign-in', (await loginLang({ cookie: 'pt_locale=en', 'accept-language': 'id' })) === 'en');
	check('an unknown locale cookie is ignored', (await loginLang({ cookie: 'pt_locale=xx' })) === 'id');

	const orgsLang = async (headers = {}) => langOf(await (await alice.request('/orgs', { headers })).text());
	check('signed in without a saved choice: Indonesian, whatever the browser asks', (await orgsLang({ 'accept-language': 'en' })) === 'id');
	const profile = await alice.get('/account');
	const profileHtml = await profile.text();
	check('the profile page renders the language switch', profile.status === 200 && /name="language" value="en"/.test(profileHtml) && /name="language" value="id" checked/.test(profileHtml), String(profile.status));
	const languageCsrf = extractCsrf(profileHtml) ?? '';
	check('language change without CSRF is rejected', (await alice.postForm('/account?/language', { language: 'en' })).status === 403);
	const langCrossOrigin = await alice.postForm('/account?/language', { csrf_token: languageCsrf, language: 'en' }, { origin: 'https://evil.example' });
	check('language change from another origin is rejected', langCrossOrigin.status === 403, String(langCrossOrigin.status));
	const badLanguage = await alice.postForm('/account?/language', { csrf_token: languageCsrf, language: 'fr' });
	check('an unsupported language is rejected', badLanguage.status === 400, String(badLanguage.status));
	const saveEnglish = await alice.postForm('/account?/language', { csrf_token: languageCsrf, language: 'en' });
	check('saving English redirects back to the profile', saveEnglish.status === 303 && saveEnglish.headers.get('location') === '/account?saved=1', `${saveEnglish.status} ${saveEnglish.headers.get('location')}`);
	check('English applies on the next page, whatever the browser asks', (await orgsLang({ 'accept-language': 'id' })) === 'en');
	check('the saved choice is remembered for the sign-in page', setCookies(saveEnglish).some((cookie) => cookie.startsWith('pt_locale=en')));
	check('the profile shows the saved choice', /name="language" value="en" checked/.test(await (await alice.get('/account')).text()));
	const saveIndonesian = await alice.postForm('/account?/language', { csrf_token: languageCsrf, language: 'id' });
	check('switching back to Indonesian works', saveIndonesian.status === 303 && (await orgsLang({ 'accept-language': 'en' })) === 'id');
	// Notification preferences: CSRF + same-origin like the language form; unknown categories ignored.
	const noteCsrf = extractCsrf(await (await alice.get('/account')).text()) ?? '';
	check('the profile renders the six notification switches', (await (await alice.get('/account')).text()).split('name="category"').length === 7);
	check('notification change without CSRF is rejected', (await alice.postForm('/account?/notifications', { category: 'digest' })).status === 403);
	const noteCrossOrigin = await alice.postForm('/account?/notifications', { csrf_token: noteCsrf, category: 'digest' }, { origin: 'https://evil.example' });
	check('notification change from another origin is rejected', noteCrossOrigin.status === 403, String(noteCrossOrigin.status));
	const noteSave = await alice.postForm('/account?/notifications', [['csrf_token', noteCsrf], ['category', 'mentions'], ['category', 'bogus']]);
	check('saving notifications redirects back to the profile section', noteSave.status === 303 && noteSave.headers.get('location') === '/account?saved=notifications#notifications', `${noteSave.status} ${noteSave.headers.get('location')}`);
	const noteHtml = await (await alice.get('/account')).text();
	check('only the checked category stays on', (noteHtml.match(/name="category" value="[a-z_]+"[^>]*checked/g) ?? []).length === 1 && /name="category" value="mentions"[^>]*checked/.test(noteHtml));
	check('unauthenticated notification save is refused', (await new Client().postForm('/account?/notifications', { category: 'digest' })).status !== 200);
	await alice.postForm('/account?/notifications', [['csrf_token', noteCsrf], ...['claim_pool', 'claim_updates', 'claim_queue', 'digest', 'mentions', 'assignments'].map((category) => ['category', category])]);
	check('unauthenticated /account redirects to /login', (await new Client().get('/account')).status === 303);

	// -------------------------------------------------- reimbursement claims
	for (const path of ['/reimburse', '/reimburse/baru', '/reimburse/masuk', '/reimburse/1', '/reimburse/files/1']) {
		const unauth = await new Client().get(path);
		check(`unauthenticated ${path} redirects to /login`, unauth.status === 303 && (unauth.headers.get('location') ?? '').startsWith('/login'), `${unauth.status}`);
	}
	const carol = new Client();
	const carolCsrf = extractCsrf(await (await carol.get('/login')).text()) ?? '';
	await carol.postForm('/login?/dev', { csrf_token: carolCsrf, user_id: 'carol' });
	check('a claimant with no memberships cannot open the claim pool', (await carol.get('/reimburse/masuk')).status === 404);
	check('a non-approver member cannot open the claim pool', (await dana.get('/reimburse/masuk')).status === 404);
	check('another user gets 404 on a claimant detail page', (await dana.get('/reimburse/1')).status === 404);
	check('another user gets 404 on a claimant receipt file', (await dana.get('/reimburse/files/1')).status === 404);
	const carolForeignQueue = await carol.get('/org/demo-jakarta/reimburse');
	const carolForeignBody = await carolForeignQueue.text();
	check('a non-member cannot open an organization claim queue and never sees its name', carolForeignQueue.status === 403 && !carolForeignBody.includes('Jakarta — synthetic demo'), String(carolForeignQueue.status));
	const poolPage = await alice.get('/reimburse/masuk');
	const poolHtml = await poolPage.text();
	check('a pool reviewer opens Reimburse masuk with redacted claimant identity (no email or account number)', poolPage.status === 200 && poolHtml.includes('DEMO: snacks for the June meetup') && poolHtml.includes('@example.test') && !poolHtml.includes('carol@example.test') && !poolHtml.includes('0000000000'), String(poolPage.status));
	const aliceLedgerHtml = await (await alice.get('/org/demo-jakarta/transactions')).text();
	check('the organization sidebar links to the organization reimbursement queue', aliceLedgerHtml.includes('/org/demo-jakarta/reimburse'));
	const submitFormPage = await carol.get('/reimburse/baru');
	const submitCsrf = extractCsrf(await submitFormPage.text()) ?? '';
	const badTurnstileForm = new FormData();
	badTurnstileForm.set('csrf_token', submitCsrf);
	badTurnstileForm.set('amount', '50000');
	badTurnstileForm.set('purchase_date', '2025-06-04');
	badTurnstileForm.set('description', 'Missing Turnstile');
	badTurnstileForm.set('receipt', new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1])], { type: 'image/png' }), 'receipt.png');
	const badTurnstile = await carol.request('/reimburse/baru?/submit', { method: 'POST', headers: { accept: 'text/html', origin: ORIGIN }, body: badTurnstileForm });
	check('claim submission without a Turnstile token is rejected', badTurnstile.status === 400, String(badTurnstile.status));

	// -------------------------------------------------------------------- logout
	const orgsForCsrf = await (await alice.get('/orgs')).text();
	const sessionCsrf = extractCsrf(orgsForCsrf);
	check('authenticated pages carry the session CSRF token', sessionCsrf !== null);
	const staleLogout = await alice.postForm('/logout', { csrf_token: loginCsrf ?? 'x' });
	check(
		'logout with a stale challenge token is rejected',
		staleLogout.status === 403,
		String(staleLogout.status)
	);
	const logout = await alice.postForm('/logout', { csrf_token: sessionCsrf ?? '' });
	check(
		'logout with the session token redirects to sign-in',
		logout.status === 303 && logout.headers.get('location') === '/login?notice=signed-out',
		`${logout.status} ${logout.headers.get('location')}`
	);
	check(
		'logout clears the session cookie',
		setCookies(logout).some(
			(cookie) => cookie.startsWith('pt_session=;') || /max-age=0/i.test(cookie)
		),
		setCookies(logout).join(' | ')
	);
	const afterLogout = await alice.get('/orgs');
	check(
		'the cleared session no longer authenticates',
		afterLogout.status === 303 && afterLogout.headers.get('location') === '/login',
		`${afterLogout.status} ${afterLogout.headers.get('location')}`
	);
}
