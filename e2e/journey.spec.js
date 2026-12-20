// Browser journeys. The wallet is a test key behind the xBull extension interface, injected by the test only:
// the app runs its real adapter and the server verifies a real signature.
import { test, expect } from '@playwright/test';
import { Keypair, Networks, TransactionBuilder } from '@stellar/stellar-sdk';

async function walletPage(browser, kp, { reject = false } = {}) {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  // Expected 4xx responses log a resource error; script errors are what matter.
  page.on('console', (m) => m.type() === 'error' && !m.text().startsWith('Failed to load resource') && page.errors.push(m.text()));
  await page.exposeFunction('testSign', (xdr) => {
    if (reject) throw new Error('User declined the request');
    const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET);
    tx.sign(kp);
    return tx.toXDR();
  });
  await page.addInitScript((address) => {
    window.xBullSDK = { connect: async () => {}, getPublicKey: async () => address, signXDR: (xdr) => window.testSign(xdr) };
  }, kp.publicKey());
  return page;
}

async function connect(page) {
  await page.goto('/signin.html?nopre');
  await page.getByRole('button', { name: 'Connect xBull' }).click();
  await page.waitForURL('**/dashboard.html');
  await expect(page.locator('#my-address')).toBeVisible();
}

const owner = Keypair.random(), approver = Keypair.random();

test('protected pages send a visitor to the wallet screen', async ({ page }) => {
  for (const name of ['dashboard', 'upload', 'review', 'approve', 'run', 'report', 'activity', 'settings']) {
    await page.goto(`/${name}.html`);
    expect(page.url(), name).toContain('/signin.html');
  }
});

test('a rejected signature signs nobody in', async ({ browser }) => {
  const page = await walletPage(browser, Keypair.random(), { reject: true });
  await page.goto('/signin.html?nopre');
  await page.getByRole('button', { name: 'Connect xBull' }).click();
  await expect(page.locator('#si-err')).toContainText('User declined');
  await page.goto('/dashboard.html');
  expect(page.url()).toContain('/signin.html');
});

test('a browser with no wallet is offered install links', async ({ page }) => {
  // Albedo is a web wallet, so it is blocked to simulate none at all.
  await page.route('**/vendor/albedo.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
  await page.goto('/signin.html?nopre');
  await expect(page.locator('#si-err')).toContainText('No supported wallet');
  await expect(page.getByRole('link', { name: 'Install Varial' })).toBeVisible();
});

test('register, build a multi-country batch, approve with a second wallet, run, report, isolate', async ({ browser }) => {
  const a = await walletPage(browser, owner);
  await connect(a);
  await expect(a.getByText('Welcome. Name an approver wallet')).toBeVisible();

  // Refresh keeps the session.
  await a.reload();
  await expect(a.locator('#my-address')).toHaveText(owner.publicKey());

  await a.goto('/settings.html?nopre');
  await a.locator('#p-name').fill('Asha');
  await a.locator('#p-approver').fill(approver.publicKey());
  await a.getByRole('button', { name: 'Save' }).click();
  await expect(a.getByRole('button', { name: 'Saved' })).toBeVisible();

  await a.goto('/upload.html?nopre');
  const add = async (code) => { await a.locator('#country').selectOption(code); await a.getByRole('button', { name: 'Add country' }).click(); return a.locator(`.group[data-country="${code}"]`); };
  const fill = async (card, values) => { for (const [k, v] of Object.entries(values)) await card.locator(`[data-f="${k}"]`).fill(v); };
  const vn = await add('VN');
  await vn.locator('[data-n]').fill('11');
  await vn.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(vn.locator('.person')).toHaveCount(12);
  for (let i = 0; i < 12; i++) await fill(vn.locator('.person').nth(i), { name: `Vietnam person ${i}`, amount: '100000', bank: '970407', account: String(1000000 + i) });
  await fill((await add('BR')).locator('.person'), { name: 'João da Silva', amount: '25', key: 'joao@example.com', city: 'Sao Paulo' });
  await fill((await add('TH')).locator('.person'), { name: 'สมชาย', amount: '300', phone: '0812345678' });
  await fill((await add('JP')).locator('.person'), { name: 'Q', amount: '500', reference: 'INV-7' });
  await expect(a.locator('#count')).toHaveText('15 people in 4 countries');
  await a.getByRole('button', { name: 'Generate QR codes and check' }).click();
  await expect(a.getByText('15 accepted, 0 rejected, 0 flagged.')).toBeVisible();
  const qr = await a.locator('#parsed a[href$=".svg"]').first().getAttribute('href');
  expect((await (await a.request.get(qr)).text()).startsWith('<svg')).toBe(true);

  await a.getByRole('link', { name: 'Continue to review' }).click();
  await a.getByRole('button', { name: 'Get quotes' }).click();
  await expect(a.getByRole('link', { name: 'Continue to approval' })).toBeVisible();
  const id = new URL(a.url()).searchParams.get('batch');
  await a.goto('/approve.html?batch=' + id);
  await expect(a.locator('#why')).toContainText('cannot approve');

  const b = await walletPage(browser, approver);
  await connect(b);
  await b.goto('/approve.html?nopre&batch=' + id);
  await b.getByRole('button', { name: 'Approve' }).click();
  await expect(b.locator('#why')).toContainText('Approved by');

  await a.goto('/run.html?nopre&batch=' + id);
  await a.getByRole('button', { name: 'Start execution' }).click();
  await expect(a.getByText('Run finished.')).toBeVisible({ timeout: 60000 });
  await a.goto('/report.html?nopre&batch=' + id);
  await expect(a.locator('.totals')).toContainText('14');
  await a.emulateMedia({ media: 'print' });
  await expect(a.locator('#rwrap .receipt')).toBeVisible();
  await a.emulateMedia({ media: 'screen' });
  const csv = await (await a.request.get(`/api/batches/${id}/report.csv`)).text();
  expect(csv.split('\r\n')).toHaveLength(16);

  // A stranger sees none of it.
  const c = await walletPage(browser, Keypair.random());
  await connect(c);
  expect((await c.request.get('/api/batches/' + id)).status()).toBe(404);
  expect(await (await c.request.get('/api/batches')).json()).toEqual([]);

  // The home page shows the connected wallet, not "Connect wallet".
  await a.goto('/index.html?nopre');
  await expect(a.locator('.top-connect')).toHaveText('Asha');
  await expect(a.getByRole('link', { name: 'Connect wallet' })).toHaveCount(0);

  // Disconnect ends the session on the server; connecting again returns the same account.
  await a.goto('/dashboard.html?nopre');
  const cookies = await a.context().cookies();
  await a.setViewportSize({ width: 1440, height: 900 });
  await a.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await a.waitForURL('**/signin.html');
  await a.context().addCookies(cookies);
  expect((await a.request.get('/api/me')).status()).toBe(401);
  await connect(a);
  await expect(a.getByText('Asha').first()).toBeVisible();
  await expect(a.getByText('Welcome. Name an approver wallet')).toHaveCount(0);

  // An expired or removed session cookie returns to the wallet screen.
  await a.context().clearCookies();
  await a.goto('/dashboard.html');
  expect(a.url()).toContain('/signin.html');

  expect([...a.errors, ...b.errors, ...c.errors]).toEqual([]);
});

test('no page scrolls sideways at 320px or 1440px', async ({ browser }) => {
  const page = await walletPage(browser, owner);
  await connect(page);
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    for (const name of ['index', 'product', 'help', 'signin', 'dashboard', 'upload', 'review', 'approve', 'run', 'report', 'activity', 'settings']) {
      await page.goto(`/${name}.html?nopre`);
      await page.waitForLoadState('networkidle');
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name} at ${width}`).toBeLessThanOrEqual(0);
    }
  }
  expect(page.errors).toEqual([]);
});
