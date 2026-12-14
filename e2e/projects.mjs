// Projects (S2) in the rendered UI against the built Worker: create a project, create & attach purposes,
// totals, read-only member, transaction filter and project on the transaction page, purpose project picker,
// "Buat proyek dari tag" preview and confirm, Pretix auto-sync & quick sync, and role editor link.
// Alice is an Admin (ManageProjects); Bob is an Approver (ViewTransactions only). Default UI language is Bahasa Indonesia.
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { ORIGIN, withWorker } from './harness.mjs';
import { createSuite } from './report.mjs';

const suite = createSuite('projects');
const SHOTS = process.env.SHOTS_DIR ?? new URL('../test-results/projects/', import.meta.url).pathname;
const ORG = `${ORIGIN}/org/demo-jakarta`;

async function startMockPretix() {
	const events = [
		{ slug: 'jkt-summit', name: { id: 'AWS Summit Jakarta' }, date_from: '2026-09-10T09:00:00+07:00', date_to: '2026-09-10T17:00:00+07:00', currency: 'IDR', live: true }
	];
	const server = createServer((req, res) => {
		const url = new URL(req.url ?? '/', 'http://127.0.0.1');
		res.setHeader('content-type', 'application/json');
		if (url.pathname === '/api/v1/organizers/demo-org/events/') {
			res.end(JSON.stringify({ count: events.length, next: null, results: events }));
			return;
		}
		if (url.pathname === '/api/v1/organizers/demo-org/events/jkt-summit/') {
			res.end(JSON.stringify(events[0]));
			return;
		}
		if (url.pathname === '/api/v1/organizers/demo-org/events/jkt-summit/checkinlists/') {
			res.end(JSON.stringify({ count: 1, next: null, results: [{ id: 42, name: 'Main Gate' }] }));
			return;
		}
		if (url.pathname === '/api/v1/organizers/demo-org/events/jkt-summit/orderpositions/') {
			res.end(JSON.stringify({ count: 2, next: null, results: [{ id: 101, price: '100000.00' }, { id: 102, price: '100000.00' }] }));
			return;
		}
		if (url.pathname === '/api/v1/organizers/demo-org/events/jkt-summit/checkins/') {
			res.end(JSON.stringify({ count: 1, next: null, results: [{ position: 101, type: 'exit', successful: true, auto_checked_in: false }] }));
			return;
		}
		res.statusCode = 404;
		res.end('{}');
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	const addr = server.address();
	return { url: `http://127.0.0.1:${addr.port}`, close: () => new Promise((resolve) => server.close(resolve)) };
}

await suite.run(() => withWorker(async () => {
	mkdirSync(SHOTS, { recursive: true });
	const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
	const mockPretix = await startMockPretix();
	try {
		async function signIn(identity) {
			const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
			await page.goto(`${ORIGIN}/login`);
			await page.getByRole('button', { name: new RegExp(identity) }).click();
			await page.waitForURL((url) => url.pathname !== '/login');
			return page;
		}
		async function choose(page, selector, optionName) {
			await page.locator(selector).click();
			await page.getByRole('option', { name: optionName }).click();
		}
		// DatePicker keeps its value in a hidden input named after the field: set it the way a picked day would.
		const setDate = (page, name, value) => page.locator(`input[name="${name}"]`).evaluate((el, v) => { el.value = v; }, value);
		const alice = await signIn('Alice');

		// ---- list, empty state, navigation entry
		await alice.goto(`${ORG}/projects`);
		suite.check('navigation has a "Proyek" entry', await alice.locator('#org-nav a', { hasText: 'Proyek' }).first().isVisible());
		suite.check('empty list says there are no projects', await alice.getByText('Belum ada proyek').isVisible());
		suite.check('no Pretix connection yet: the unlinked-events section is hidden', await alice.locator('[data-pretix-events]').count() === 0);
		suite.check('ManageProjects sees the create and create-from-tag buttons in PageHead', await alice.locator('[data-open-create-project]').isVisible() && await alice.locator('[data-open-from-tag]').isVisible());

		// ---- create a project via PageHead dialog
		await alice.locator('[data-open-create-project]').click();
		const createDialog = alice.locator('[data-create-project-dialog]');
		await createDialog.waitFor();
		await createDialog.locator('#project-name').fill('Kemah Juni');
		await setDate(alice, 'start_date', '2025-06-10');
		await setDate(alice, 'end_date', '2025-06-12');
		await createDialog.getByRole('button', { name: 'Buat proyek' }).click();
		await alice.waitForURL(/\/projects\/\d+$/);
		const projectId = alice.url().match(/projects\/(\d+)$/)[1];
		suite.check('creating lands on the project page with name and dates', await alice.getByRole('heading', { name: 'Kemah Juni' }).isVisible() && /10 Jun 2025/.test(await alice.locator('[data-project-dates]').innerText()));
		suite.check('empty project shows empty breakdown with add-purpose CTA', await alice.getByText('Belum ada tujuan di proyek ini').isVisible() && await alice.locator('[data-empty-add-purpose]').isVisible());

		// ---- create a purpose inline inside the project, then attach an existing purpose
		await alice.locator('[data-open-add-purpose]').click();
		const purposeDialog = alice.locator('[data-purpose-dialog]');
		await purposeDialog.waitFor();
		await purposeDialog.locator('#project-purpose-name').fill('Snack panitia');
		await purposeDialog.locator('#project-purpose-amount').fill('50000');
		await purposeDialog.getByRole('button', { name: 'Buat & masukkan' }).click();
		await alice.locator('[data-breakdown-table] tbody tr', { hasText: 'Snack panitia' }).waitFor();
		suite.check('creating a purpose inline attaches it to the project', await alice.locator('[data-breakdown-table] tbody tr', { hasText: 'Snack panitia' }).isVisible());

		await alice.locator('[data-open-add-purpose]').click();
		await purposeDialog.waitFor();
		await purposeDialog.locator('[data-purpose-tab="attach"]').click();
		await choose(alice, '#add-purpose', /workshop supplies/);
		await purposeDialog.getByRole('button', { name: 'Masukkan ke proyek' }).click();
		await alice.locator('[data-breakdown-table] tbody tr', { hasText: 'workshop supplies' }).waitFor();
		const strip = await alice.locator('[data-project-stats]').innerText();
		suite.check('totals are three stat cards: money in, money out and net', await alice.locator('[data-project-stats] > div').count() === 3);
		suite.check('totals: money out sums allocated (Rp 950.000) plus unallocated expected (Rp 50.000) and notes bank recorded', /1\.000\.000/.test(strip) && /Tercatat di bank:\s*Rp\s?950\.000/.test(strip), strip.replace(/\s+/g, ' '));
		suite.check('totals: money in is zero and net is negative', /Uang masuk\s*\n?\s*Rp\s?0/.test(strip) && /Bersih\s*\n?\s*-/.test(strip), strip.replace(/\s+/g, ' '));
		const row = alice.locator('[data-breakdown-table] tbody tr', { hasText: 'workshop supplies' });
		suite.check('breakdown row links to the purpose with its recorded amount', (await row.locator('a').getAttribute('href')).includes('/purposes/1') && /950\.000/.test(await row.innerText()));
		await alice.screenshot({ path: `${SHOTS}/project-detail.png`, fullPage: true });

		// ---- list shows totals
		await alice.goto(`${ORG}/projects`);
		const listRow = alice.locator('[data-projects-table] tbody tr', { hasText: 'Kemah Juni' });
		suite.check('list shows dates and money out for the project', /10 Jun 2025/.test(await listRow.innerText()) && /1\.000\.000/.test(await listRow.innerText()));

		// ---- transactions: filter by project, and project on the transaction page
		await alice.goto(`${ORG}/transactions?project=${projectId}`);
		const body = await alice.locator('main').innerText();
		suite.check('transaction list filtered by project keeps matching transactions only', body.includes('Demo Coffee Supplier') && body.includes('Demo Cloud Provider') && !body.includes('Demo Venue'), body.slice(0, 300));
		suite.check('active filter chip names the project', await alice.getByText('Proyek: Kemah Juni').first().isVisible());
		await alice.goto(`${ORG}/transactions/1`);
		suite.check('transaction page shows the project beside the allocation', await alice.locator('[data-allocation-project]', { hasText: 'Kemah Juni' }).first().isVisible());
		await alice.goto(`${ORG}/transactions?project=999999`);
		suite.check('a project with no allocations filters everything out', !(await alice.locator('main').innerText()).includes('Demo Coffee Supplier'));

		// ---- purposes: column, filter, set and clear on the purpose page, inline purpose has responsible member
		await alice.goto(`${ORG}/purposes?project=${projectId}`);
		const purposesText = await alice.locator('main').innerText();
		suite.check('purposes list filters by project and shows inline-created purpose with responsible member', purposesText.includes('workshop supplies') && purposesText.includes('Snack panitia') && !purposesText.includes('attendee coffee') && purposesText.includes('Kemah Juni') && purposesText.includes('Alice'));
		await alice.goto(`${ORG}/purposes/2`);
		suite.check('purpose without a project says so', (await alice.locator('[data-purpose-project]').innerText()).includes('Tanpa proyek'));
		await choose(alice, '#purpose-project', 'Kemah Juni');
		await alice.getByRole('button', { name: 'Simpan proyek' }).click();
		await alice.locator('[data-purpose-project]', { hasText: 'Kemah Juni' }).waitFor();
		suite.check('setting a project on a purpose shows it', await alice.getByText('Proyek diperbarui').isVisible());
		await choose(alice, '#purpose-project', 'Tanpa proyek');
		await alice.getByRole('button', { name: 'Simpan proyek' }).click();
		await alice.locator('[data-purpose-project]', { hasText: 'Tanpa proyek' }).waitFor();
		suite.check('clearing the project on a purpose works', (await alice.locator('[data-purpose-project]').innerText()).includes('Tanpa proyek'));

		// ---- create project from tag via PageHead dialog
		await alice.goto(`${ORG}/projects`);
		await alice.locator('[data-open-from-tag]').click();
		const fromTagDialog = alice.locator('[data-from-tag-dialog]');
		await fromTagDialog.waitFor();
		await choose(alice, '#from-tag-tag', /Workshop/);
		await fromTagDialog.locator('#from-tag-name').fill('Workshop Juni');
		await fromTagDialog.getByRole('button', { name: 'Lihat pratinjau' }).click();
		await fromTagDialog.locator('[data-from-tag-step="2"]').waitFor();
		const preview = fromTagDialog.locator('[data-from-tag-step="2"]');
		const moving = preview.locator('tr', { hasText: 'attendee coffee' });
		const skipped = preview.locator('tr', { hasText: 'workshop supplies' });
		suite.check('preview lists the purpose that will move', /Dipindah ke proyek/.test(await moving.innerText()));
		suite.check('preview lists untagged money the purpose carries and skips purposes already in a project', /50\.000/.test(await skipped.innerText()) && /Sudah di proyek Kemah Juni, dilewati/.test(await skipped.innerText()), await skipped.innerText());
		await alice.screenshot({ path: `${SHOTS}/from-tag-preview.png`, fullPage: true });
		await fromTagDialog.getByRole('button', { name: /Buat proyek dan pindahkan tujuan \(1\)/ }).click();
		await alice.waitForURL(/\/projects\/\d+\?moved=1&skipped=1$/);
		const moved = [await alice.getByRole('heading', { name: 'Workshop Juni' }).isVisible(), await alice.locator('[data-breakdown-table]').getByText('attendee coffee').isVisible(), await alice.getByText(/Dilewati karena sudah ada di proyek lain: 1/).isVisible()];
		suite.check('confirming creates the project with the moved purpose and says what was skipped', moved.every(Boolean), JSON.stringify(moved));

		// ---- ticketing: unreachable Pretix degrades gracefully, manual figures, softened unallocated difference
		const TOKEN = 'pretix-e2e-token-ZZ9981';
		await alice.goto(`${ORG}/settings/ticketing`);
		await alice.locator('#pretix-base-url').fill('https://tickets.example.test');
		await alice.locator('#pretix-organizer').fill('demo-org');
		await alice.locator('#pretix-token').fill(TOKEN);
		await alice.getByRole('button', { name: 'Simpan koneksi' }).click();
		await alice.waitForURL(/ticketing\?saved=1/);
		suite.check('saving the connection says "Token tersimpan" and shows no token field', await alice.locator('[data-token-saved]').isVisible() && await alice.locator('#pretix-token').count() === 0);
		const settingsHtml = await alice.content();
		const settingsText = await alice.locator('body').innerText();
		suite.check('the token is never present in the settings page HTML after save', !settingsHtml.includes(TOKEN) && !settingsText.includes(TOKEN));
		suite.check('the stored values are shown (base URL, organizer)', (await alice.locator('#pretix-base-url').inputValue()) === 'https://tickets.example.test' && (await alice.locator('#pretix-organizer').inputValue()) === 'demo-org');
		await alice.screenshot({ path: `${SHOTS}/settings-ticketing.png`, fullPage: true });
		// "Tes koneksi" reads the events endpoint: the test host does not exist, so it fails with a translated reason.
		await alice.getByRole('button', { name: 'Tes koneksi' }).click();
		await alice.getByText(/Pretix nggak bisa dihubungi/).first().waitFor();
		suite.check('"Tes koneksi" shows a translated failure when Pretix cannot be reached', await alice.getByRole('alert').getByText(/Pretix nggak bisa dihubungi/).isVisible());

		// ---- project list: unlinked Pretix events section degrades to an inline, non-blocking notice
		await alice.goto(`${ORG}/projects`);
		await alice.locator('[data-pretix-events] [data-events-failed]').waitFor();
		suite.check('unreachable Pretix shows an inline notice in the events section while the project list still renders', await alice.locator('[data-projects-table]').isVisible() && /Event dari Pretix nggak bisa dimuat/.test(await alice.locator('[data-pretix-events]').innerText()));

		await alice.goto(`${ORG}/projects/${projectId}`);
		suite.check('a new project with a connection shows the event picker step; unreachable Pretix says so inline', await alice.locator('[data-ticketing-panel] [data-events-failed]').isVisible());
		await alice.locator('[data-manual-link]').click();
		suite.check('"Isi angka manual" opens the manual form', await alice.locator('#ticket-fee').isVisible() && await alice.getByText('Belum pernah sinkron').isVisible());
		await alice.locator('#ticket-fee').fill('100000');
		await alice.locator('#tickets-sold').fill('30');
		await alice.locator('#check-outs').fill('4');
		const previewText = await alice.locator('[data-manual-preview]').innerText();
		suite.check('manual form previews collected, refund and forfeited live', /Rp\s?3\.000\.000/.test(previewText) && /Rp\s?400\.000/.test(previewText) && /Rp\s?2\.600\.000/.test(previewText), previewText.replace(/\s+/g, ' '));
		await alice.getByRole('button', { name: 'Simpan dan hitung' }).click();
		await alice.waitForURL(/\?figures=1$/);
		const collectedRow = alice.locator('[data-breakdown-table] tbody tr', { hasText: 'Commitment fee' }).first();
		const refundRow = alice.locator('[data-breakdown-table] tbody tr', { hasText: 'Refund commitment fee' });
		suite.check('"Hitung" creates both ticket purposes in the project with expected amounts', /3\.000\.000/.test(await collectedRow.locator('[data-expected]').innerText()) && /400\.000/.test(await refundRow.locator('[data-expected]').innerText()));
		suite.check('unallocated difference uses soft amber tone instead of danger red', /3\.000\.000/.test(await collectedRow.locator('[data-difference]').innerText()) && /Belum dialokasikan/.test(await collectedRow.locator('[data-difference]').innerText()) && await collectedRow.locator('[data-difference].diff-pending').count() === 1 && await collectedRow.locator('[data-difference].diff-off').count() === 0);
		const ticketStats = await alice.locator('[data-project-stats]').innerText();
		suite.check('totals calculate money in/out/net from unallocated expected amounts and show bank recorded subtitle', /Uang masuk\s*\n?\s*Rp\s?3\.000\.000/.test(ticketStats) && /Tercatat di bank:\s*Rp\s?0/.test(ticketStats), ticketStats.replace(/\s+/g, ' '));
		await alice.getByRole('button', { name: 'Ubah proyek', exact: true }).click();
		suite.check('"Ubah proyek" opens the edit dialog', await alice.locator('#edit-name').isVisible());
		await alice.screenshot({ path: `${SHOTS}/project-ticketing.png`, fullPage: true });

		// ---- live mock Pretix: Make project auto-sync, quick Sync on /projects, Change event & manual unlink warning
		await alice.goto(`${ORG}/settings/ticketing`);
		await alice.locator('#pretix-base-url').fill(mockPretix.url);
		await alice.getByRole('button', { name: 'Ganti token' }).click();
		await alice.locator('#pretix-token').fill(TOKEN);
		await alice.getByRole('button', { name: 'Simpan koneksi' }).click();
		await alice.waitForURL(/ticketing\?saved=1/);
		await alice.getByRole('button', { name: 'Tes koneksi' }).click();
		await alice.locator('[data-connection-test]').waitFor();

		await alice.goto(`${ORG}/projects`);
		suite.check('projects list shows Manual badge on manual-figures project', await alice.locator('[data-projects-table] tbody tr', { hasText: 'Kemah Juni' }).locator('[data-sync-status="manual"]').isVisible());
		await alice.locator('[data-event-row="jkt-summit"] button[type="submit"]').click();
		await alice.waitForURL(/\/projects\/\d+\?synced=1&paid=2&outs=1$/);
		const summitId = alice.url().match(/projects\/(\d+)\?/)[1];
		suite.check('Make project auto-syncs when a single check-in list is present', await alice.getByText('Sinkron dari Pretix: 2 tiket terbayar, 1 check-out.').isVisible() && /Commitment fee/.test(await alice.locator('[data-breakdown-table]').innerText()));

		// Change event preselects the current event; manual link warns before unlinking Pretix
		await alice.locator('[data-change-event]').click();
		await alice.waitForURL(/change=1/);
		suite.check('Change event preselects the currently linked event', (await alice.locator('[data-event-picker]').innerText()).includes('AWS Summit Jakarta'));
		await alice.locator('[data-manual-link]').click();
		suite.check('manual form on a Pretix-linked project warns about unlinking', await alice.locator('[data-manual-unlink-warning]').isVisible());

		// Quick Sync on /projects list
		await alice.goto(`${ORG}/projects`);
		const summitRow = alice.locator('[data-projects-table] tbody tr', { hasText: 'AWS Summit Jakarta' });
		suite.check('projects list shows Synced badge and quick Sync button', await summitRow.locator('[data-sync-status="synced"]').isVisible() && /2 tiket/.test(await summitRow.innerText()) && await summitRow.locator(`[data-quick-sync="${summitId}"]`).isVisible());
		await summitRow.locator(`[data-quick-sync="${summitId}"]`).click();
		await alice.waitForURL(/\/projects\?synced=/);
		suite.check('quick Sync refreshes figures right on /projects', await alice.getByText('Sinkron dari Pretix: 2 tiket terbayar, 1 check-out.').isVisible());

		// ---- read-only member
		const bob = await signIn('Bob');
		await bob.goto(`${ORG}/projects`);
		suite.check('read-only member sees the list and sync status without create, create-from-tag, quick sync or Pretix events', await bob.getByText('Kemah Juni').first().isVisible() && await bob.locator('[data-pretix-events]').count() === 0 && await bob.locator('[data-open-create-project]').count() === 0 && await bob.locator('[data-open-from-tag]').count() === 0 && await bob.locator('[data-quick-sync]').count() === 0);
		await bob.goto(`${ORG}/projects/${projectId}`);
		suite.check('read-only member sees totals and breakdown without edit, add, remove or delete',
			await bob.locator('[data-project-stats]').isVisible() && await bob.locator('[data-breakdown-table]').isVisible()
			&& await bob.getByRole('button', { name: /Simpan perubahan|Hapus proyek|Ubah|Buat tujuan|Masukkan ke proyek|Keluarkan/ }).count() === 0);
		suite.check('read-only member sees the ticket figures panel but no controls',
			await bob.locator('[data-ticketing-panel]').isVisible() && await bob.locator('[data-ticketing-readonly]').isVisible()
			&& await bob.getByRole('button', { name: /Simpan dan hitung|Sinkron dari Pretix|Ganti event|Tautkan event/ }).count() === 0 && await bob.locator('#ticket-fee').count() === 0);
		suite.check('read-only member sees the ticket figures (collected, refund, forfeited) in the same cards', /Terkumpul/.test(await bob.locator('[data-ticketing-readonly]').innerText()) && /Hangus/.test(await bob.locator('[data-ticketing-readonly]').innerText()));
		suite.check('read-only member sees expected, recorded and difference', await bob.locator('[data-expected]').count() > 0 && await bob.locator('[data-difference]').count() > 0);
		const bobSettings = await bob.goto(`${ORG}/settings/ticketing`);
		suite.check('read-only member cannot open the ticketing connection settings', bobSettings?.status() === 403);
		await bob.goto(`${ORG}/purposes/1`);
		suite.check('read-only member sees the purpose\'s project but no picker', (await bob.locator('[data-purpose-project]').innerText()).includes('Kemah Juni') && await bob.locator('#purpose-project').count() === 0);
		await bob.goto(`${ORG}/transactions/1`);
		const csrf = await bob.locator('input[name=csrf_token]').first().getAttribute('value');
		const statuses = await bob.evaluate(async ({ csrf, base, id }) => {
			const post = async (path, fields) => (await fetch(`${base}${path}`, { method: 'POST', body: new URLSearchParams({ csrf_token: csrf, ...fields }), redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' } })).status;
			return {
				update: await post(`/projects/${id}?/update`, { name: 'Hacked' }),
				del: await post(`/projects/${id}?/delete`, {}),
				create: await post('/projects?/create', { name: 'Hacked' }),
				createPurpose: await post(`/projects/${id}?/createPurpose`, { name: 'Hacked', kind: 'expense' }),
				sync: await post('/projects?/sync', { project_id: id }),
				setProject: await post('/purposes/2?/project', { project_id: id }),
				setExpected: await post(`/projects/${id}?/setExpected`, { purpose_id: '1', expected_amount: '1000' }),
				linkTxn: await post(`/projects/${id}?/linkTransaction`, { transaction_id: '3' }),
				autoAlloc: await post(`/projects/${id}?/autoAllocate`, { kind: 'expense', mode: 'reconcile' })
			};
		}, { csrf, base: `/org/demo-jakarta`, id: projectId });
		suite.check('read-only member cannot write projects even with a valid form post', Object.values(statuses).every((s) => s === 403), JSON.stringify(statuses));
		await alice.goto(`${ORG}/projects/${projectId}`);
		suite.check('the project is unchanged after the rejected posts', await alice.getByRole('heading', { name: 'Kemah Juni' }).isVisible());

		// ---- role editor: ManageProjects <=> ManagePurposes
		await alice.goto(`${ORG}/settings/roles`);
		const projectsBox = alice.getByRole('checkbox', { name: /Viewer: (?:Manage projects|Kelola proyek)/ });
		const purposesBox = alice.getByRole('checkbox', { name: /Viewer: (?:Manage purposes|Kelola tujuan)/ });
		suite.check('Manage projects is disabled while Manage purposes is off', await projectsBox.isDisabled() && !(await projectsBox.isChecked()));
		await purposesBox.click();
		suite.check('ticking Manage purposes enables Manage projects', await projectsBox.isEnabled());
		await projectsBox.click();
		suite.check('ticking Manage projects keeps Manage purposes ticked', await projectsBox.isChecked() && await purposesBox.isChecked());
		await purposesBox.click();
		suite.check('unticking Manage purposes also unticks and disables Manage projects', !(await purposesBox.isChecked()) && !(await projectsBox.isChecked()) && await projectsBox.isDisabled());
		await purposesBox.click();
		await projectsBox.click();
		await projectsBox.click();
		suite.check('unticking Manage projects leaves Manage purposes as it was', !(await projectsBox.isChecked()) && await purposesBox.isChecked());

		// ---- project pool: create purposes with amounts, link pooled bank txn, preview & auto-allocate
		await alice.goto(`${ORG}/projects`);
		await alice.locator('[data-open-create-project]').click();
		await alice.locator('#project-name').fill('Pool Uji');
		await alice.getByRole('button', { name: 'Buat proyek', exact: true }).last().click();
		await alice.waitForURL(/\/projects\/\d+$/);
		const poolProjectUrl = alice.url();

		await alice.locator('[data-open-add-purpose]').click();
		await alice.locator('#project-purpose-name').fill('Konsumsi Pool');
		await alice.locator('#project-purpose-amount').fill('30000');
		await alice.getByRole('button', { name: 'Buat & masukkan', exact: true }).click();
		await alice.locator('[data-breakdown-table]').getByRole('link', { name: 'Konsumsi Pool' }).waitFor();

		await alice.locator('[data-open-add-purpose]').click();
		await alice.locator('#project-purpose-name').fill('Spanduk Pool');
		await alice.locator('#project-purpose-amount').fill('40000');
		await alice.getByRole('button', { name: 'Buat & masukkan', exact: true }).click();
		await alice.locator('[data-breakdown-table]').getByRole('link', { name: 'Spanduk Pool' }).waitFor();

		const breakdownAmounts = await alice.locator('[data-breakdown-table]').innerText();
		suite.check('creating purposes inside a project stores their manual expected amounts', /-Rp\s?30\.000/.test(breakdownAmounts) && /-Rp\s?40\.000/.test(breakdownAmounts), breakdownAmounts);

		await alice.locator('[data-open-link-txn]').click();
		await alice.locator('#pool-txn-select').click();
		await alice.locator('[data-txn-search]').fill('70000');
		await alice.getByRole('option', { name: /70\.000/ }).first().click();
		await alice.getByRole('button', { name: 'Masukkan ke pool proyek', exact: true }).click();
		await alice.locator('[data-auto-allocate="expense"]').waitFor();
		suite.check('linking a matching bank transaction balances the pool and enables Auto-allocate', await alice.locator('[data-reconcile-kind="expense"]').getByText('Cocok — siap dialokasikan otomatis').isVisible());

		await alice.locator('[data-auto-allocate="expense"]').click();
		const previewItems = await alice.locator('[data-auto-allocate-preview]').innerText();
		suite.check('auto-allocate preview lists both planned purpose allocations', previewItems.includes('Konsumsi Pool') && previewItems.includes('Spanduk Pool'), previewItems);
		await alice.locator('[data-confirm-auto-allocate]').click();
		await alice.waitForURL(/\?allocated=2&allocated_txns=1$/);
		const afterPoolStats = await alice.locator('[data-project-stats]').innerText();
		suite.check('auto-allocating commits allocations and clears the unrecorded subtitle', /Uang keluar\s*\n?\s*Rp\s?70\.000/.test(afterPoolStats) && !/Tercatat di bank/.test(afterPoolStats) && await alice.locator('[data-pool-table]').getByText('Teralokasi').isVisible(), afterPoolStats.replace(/\s+/g, ' '));
		await alice.goto(poolProjectUrl);

		// ---- delete (detaches purposes)
		await alice.goto(`${ORG}/projects/${projectId}`);
		await alice.getByRole('button', { name: 'Hapus proyek' }).click();
		await alice.getByRole('button', { name: 'Hapus', exact: true }).click();
		await alice.waitForURL(`${ORG}/projects`);
		suite.check('deleting a project removes it from the list and keeps its purpose', !(await alice.locator('[data-projects-table]').innerText()).includes('Kemah Juni') && (await (await alice.request.get(`${ORG}/purposes/1`)).status()) === 200);

		// ---- offsetting test-transfer ignore & restore flow on /transactions
		const createManual = async (direction, counterparty, amount) => {
			await alice.goto(`${ORG}/transactions/new`);
			await choose(alice, '#new-pocket', /.+/);
			await alice.locator(direction === 'in' ? '#new-direction-in' : '#new-direction-out').click();
			await alice.locator('#new-amount').fill(amount);
			await alice.locator('#new-counterparty').fill(counterparty);
			if (direction === 'out') await choose(alice, '#new-responsible', /Alice/);
			await alice.locator('main button[type="submit"]').click();
			await alice.waitForURL(/\/transactions\/\d+/);
		};
		await createManual('in', 'Test Offset In', '25000');
		await createManual('out', 'Test Offset Out', '25000');

		await alice.goto(`${ORG}/transactions`);
		await alice.locator('[data-open-ignore-offset]').click();
		const offsetDialog = alice.locator('[data-offset-ignore-dialog]');
		await offsetDialog.waitFor();
		await offsetDialog.locator('[data-offset-search]').fill('Test Offset');
		await offsetDialog.locator('[data-offset-option]', { hasText: 'Test Offset In' }).click();
		suite.check('selecting one offsetting txn highlights exact opposite match', await offsetDialog.locator('[data-offset-option]', { hasText: 'Test Offset Out' }).getByText('Cocok persis').isVisible());
		await offsetDialog.locator('[data-offset-option]', { hasText: 'Test Offset Out' }).click();
		suite.check('balanced pair enables ignore submit', await offsetDialog.locator('[data-offset-summary]').getByText('Imbang (Rp 0)').isVisible());
		await offsetDialog.locator('#offset-reason').fill('Transfer uji coba');
		await offsetDialog.locator('[data-offset-submit]').click();
		await alice.waitForURL(/\?offset=ignored$/);
		const ledgerAfterIgnore = await alice.locator('main').innerText();
		suite.check('ignored pair disappears from default ledger and exposes Diabaikan tab', !ledgerAfterIgnore.includes('Test Offset In') && !ledgerAfterIgnore.includes('Test Offset Out') && ledgerAfterIgnore.includes('Diabaikan'));

		await alice.goto(`${ORG}/transactions?status=ignored`);
		await alice.getByRole('link', { name: 'Test Offset In' }).click();
		await alice.waitForURL(/\/transactions\/\d+/);
		suite.check('ignored transaction detail shows reason, partner link, and Restore button', await alice.locator('[data-offset-group-notice]').getByText('Transfer uji coba').isVisible() && await alice.locator('[data-offset-group-notice]').getByRole('link', { name: /Test Offset Out/ }).isVisible());
		await alice.locator('[data-restore-offset]').click();
		await alice.waitForURL(/\?msg=/);
		suite.check('restoring returns the pair to the active ledger', await alice.locator('[data-offset-group-notice]').count() === 0);

		await alice.close();
		await bob.close();
	} finally {
		await browser.close();
		await mockPretix.close();
	}
}, { seeds: ['e2e/fixtures/projects.sql'] }));
