// WingpostPay: one treasury, one approval, local-currency payouts, a receipt for every payment.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { extname, join, normalize, sep } from 'node:path';
import * as gaian from './lib/gaian.js';
import * as stellar from './lib/stellar.js';
import * as registry from './lib/registry.js';
import * as fystack from './lib/fystack.js';
import { COUNTRIES, parsePayouts } from './lib/csv.js';
import { RAILS } from './lib/countries.js';
import { createAuth, isAddress, SESSION_SECONDS } from './lib/auth.js';
import QRCode from 'qrcode';

const ROOT = fileURLToPath(new URL('./public', import.meta.url));
const SESSION_SECRET = process.env.SESSION_SECRET || randomBytes(32).toString('hex');
const PROD = process.env.NODE_ENV === 'production';
const THRESHOLD = Number(process.env.APPROVAL_THRESHOLD_USDC || 500);
const MAX_DRIFT = 0.02;
const MAX_XLM = Number(process.env.MAX_XLM_PER_PAYOUT || 2000);
// Caps what all wallets together can approve from the shared testnet treasury in 24 hours.
const DAILY_CAP = Number(process.env.DAILY_USDC_CAP || 5000);
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const APP_DOMAIN = process.env.APP_DOMAIN || '';
// Allow-list, or * for an open demo. Open means one person holding two wallets can upload and approve.
const APPROVERS = (process.env.APPROVER_WALLETS || '').split(',').map((a) => a.trim()).filter(Boolean);
const allowedApprover = (a) => !APPROVERS.length || APPROVERS.includes('*') || APPROVERS.includes(a);

// shortcut: whole batch stored as one JSON column, split into tables if batches grow or need querying.
const db = new DatabaseSync(process.env.DB_FILE || 'wingpostpay.db');
db.exec('CREATE TABLE IF NOT EXISTS batch (id TEXT PRIMARY KEY, created TEXT, doc TEXT)');
if (!db.prepare('PRAGMA table_info(batch)').all().some((c) => c.name === 'owner')) db.exec("ALTER TABLE batch ADD COLUMN owner TEXT NOT NULL DEFAULT ''");
db.exec('CREATE INDEX IF NOT EXISTS batch_owner ON batch (owner)');
const auth = createAuth(db, SESSION_SECRET);
db.exec('CREATE TABLE IF NOT EXISTS topup (key TEXT PRIMARY KEY, id TEXT, amount TEXT, wallet TEXT, status TEXT, created TEXT)');
const save = (b) => db.prepare('INSERT INTO batch (id, created, doc, owner) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET doc=excluded.doc').run(b.id, b.createdAt, JSON.stringify(b), b.owner || '');
const load = (id) => { const r = db.prepare('SELECT doc FROM batch WHERE id=?').get(id); return r && JSON.parse(r.doc); };
const all = () => db.prepare('SELECT doc FROM batch ORDER BY created DESC').all().map((r) => JSON.parse(r.doc));
// A wallet sees its own batches, those of owners who name it as approver, and those it approved.
const visible = (me) => db.prepare("SELECT doc FROM batch WHERE owner=?1 OR owner IN (SELECT address FROM user WHERE approver=?1) OR json_extract(doc,'$.approvedBy')=?1 OR json_extract(doc,'$.approver')=?1 ORDER BY created DESC").all(me).map((r) => JSON.parse(r.doc)).filter((b) => roleOf(b, me));
const approverOf = (b) => b.approvedBy || b.approver || auth.user(b.owner)?.approver || '';
const roleOf = (b, me) => (b.owner === me ? 'operator' : approverOf(b) === me ? 'approver' : null);
const label = (address) => (address ? auth.user(address)?.name || address.slice(0, 4) + '…' + address.slice(-4) : '');
const view = (b, me) => ({ ...b, role: roleOf(b, me), approver: approverOf(b), uploaderName: label(b.owner), approverName: label(approverOf(b)), digest: registry.rowsHash(b.payouts).toString('hex') });

class Http extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const need = (cond, code, msg) => { if (!cond) throw new Http(code, msg); };

/* ---------- sessions and rate limit ---------- */
const cookie = (value, age) => `wp=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${PROD ? '; Secure' : ''}`;
const token = (req) => /(?:^|; )wp=([^;]+)/.exec(req.headers.cookie || '')?.[1] || '';
// Behind one trusted proxy the last forwarded entry is the client; otherwise the header is ignored.
function network(ip = '') {
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [head, tail = ''] = ip.split('::').map((s) => (s ? s.split(':') : []).join(':'));
  const a = head ? head.split(':') : [], z = tail ? tail.split(':') : [];
  return [...a, ...Array(Math.max(0, 8 - a.length - z.length)).fill('0'), ...z].slice(0, 4).join(':');
}
const clientIp = (req) => network((TRUST_PROXY && String(req.headers['x-forwarded-for'] || '').split(',').at(-1).trim()) || req.socket.remoteAddress);
// shortcut: in-memory limiter, resets on restart and per instance; use a shared store if scaled out.
const hits = new Map();
function limit(key, max, ms) {
  const now = Date.now(), list = (hits.get(key)?.list || []).filter((t) => now - t < ms);
  need(list.length < max, 429, 'Too many requests. Wait a minute and try again.');
  if (!hits.has(key) && hits.size >= 10000) {
    // Drop only expired entries: flooding with new keys must not unblock anyone.
    for (const [k, v] of hits) if (now - v.at >= v.ms) hits.delete(k);
    need(hits.size < 10000, 429, 'The server is busy. Wait a minute and try again.');
  }
  hits.set(key, { list: [...list, now], at: now, ms });
}

/* ---------- payout logic ---------- */
const DONE = ['Settled', 'Failed', 'Needs review', 'QR only'];
const cost = (p) => (p.usdc || 0) + (p.fee || 0);

async function quoteOne(p) {
  const q = await gaian.quote({ qrString: p.qr, amount: p.amount, chainId: 148, settlementCurrency: 'USDC', country: p.country, ...(p.network && { network: p.network }), userId: process.env.GAIAN_USER_ID, fromAddress: stellar.address() });
  const usdc = Number(q.settlementAmount);
  const mid = await midRate(p.currency);
  const eff = p.amount / usdc;
  // settlementAmount is the total the treasury pays; the fee is shown, not added.
  return { quoteId: q.quoteId, usdc, fee: Number(q.protocolFeeUsd || 0) + Number(q.tenantFeeUsd || 0), expiresAt: q.expiresAt, mid, eff, gap: mid ? ((mid - eff) / mid) * 100 : null };
}

// One oracle read per currency per minute, however long the list is.
const rates = new Map();
function midRate(currency) {
  const hit = rates.get(currency);
  if (hit && Date.now() - hit.at < 60000) return hit.value;
  const value = stellar.midRate(currency);
  rates.set(currency, { at: Date.now(), value });
  return value;
}

async function quoteBatch(b) {
  const list = b.payouts.filter((p) => p.payable !== false);
  for (let i = 0; i < list.length; i += 5) {
    await Promise.all(list.slice(i, i + 5).map(async (p) => {
      try { Object.assign(p, await quoteOne(p), { error: null }); } catch (e) { Object.assign(p, { quoteId: null, usdc: null, fee: null, error: e.message }); }
    }));
  }
  b.totalUSDC = +b.payouts.reduce((s, p) => s + (p.usdc || 0), 0).toFixed(7);
}

const verdict = (p, s) => (s.status === 10 ? Object.assign(p, { status: 'Settled', error: null })
  : [20, 21, 22].includes(s.status) ? Object.assign(p, { status: 'Failed', error: 'Gaian: ' + (s.statusLabel || 'order failed') }) : null);

async function settle(b, p) {
  for (let i = 0; i < 10; i++) {
    const s = await gaian.status(p.orderId);
    if (verdict(p, s)) return;
    if (i > 4) { p.status = 'Pending'; save(b); }
    await new Promise((r) => setTimeout(r, 3000));
  }
  p.status = 'Pending';
}

async function runOne(b, p) {
  try {
    const q = await quoteOne(p); // quotes live 120 s and are single-use, so re-quote at send time
    if (q.usdc > p.usdc * (1 + MAX_DRIFT)) return Object.assign(p, { status: 'Needs review', error: `Price moved from ${p.usdc} to ${q.usdc} USDC after approval` });
    Object.assign(p, q);
    const order = await gaian.order(q.quoteId, p.outcome, process.env.SOURCE_ASSET === 'XLM' ? 'XLM' : null);
    p.orderId = order.orderId;
    // The order is what gets signed, so bind it to the approved quote too.
    if (!(Number(order.settlementAmount) <= q.usdc + 1e-6)) throw new Error('Refused: order amount is higher than the quote');
    if (order.sendMax && !(Number(order.sendMax) <= MAX_XLM)) throw new Error('Refused: order wants more XLM than MAX_XLM_PER_PAYOUT');
    const signed = await stellar.payOrder(order);
    p.tx = signed.hash;
    save(b); // order id and hash are on disk before money moves
    await signed.submit();
    let v;
    for (let i = 0; i < 10; i++) {
      v = await gaian.verify(p.orderId, p.tx);
      if (v.status !== 0) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
    if (v.status === 2) return Object.assign(p, { status: 'Failed', error: v.message || 'Gaian rejected the transfer' });
    await settle(b, p);
    // The receipt goes on-chain after the money has moved, so a failure here never changes the payout status.
    if (registry.enabled()) p.receiptTx = await registry.record(b, b.payouts.indexOf(p), p.tx).catch((e) => { console.error(e.message); return null; });
  } catch (e) {
    const why = e.response?.data?.extras?.result_codes ? JSON.stringify(e.response.data.extras.result_codes) : e.message;
    // Once a hash exists the money may have moved: a person has to check before any resend.
    const safe = e.response || /^(Gaian|Treasury|Refused)/.test(why) ? why : 'Unexpected error';
    if (safe !== why) console.error('payout failed:', why);
    // A Horizon result code means the transaction was refused, so nothing moved.
    Object.assign(p, { status: p.tx && !e.response?.data?.extras?.result_codes ? 'Needs review' : 'Failed', error: safe });
  }
}

async function run(b) {
  // Frozen copy: the hash approved on-chain covers the quoted amounts, which runOne overwrites.
  if (registry.enabled()) {
    try { await registry.assertApproved(b); } catch (e) {
      for (const p of b.payouts) if (p.status === 'Queued') Object.assign(p, { status: 'Needs review', error: /^(Refused|Treasury)/.test(e.message) ? e.message : 'Could not check the on-chain approval' });
    }
  }
  for (const p of b.payouts) {
    if (p.status !== 'Queued') continue; // never send Processing or Settled twice
    p.status = 'Processing';
    save(b);
    await runOne(b, p);
    save(b);
  }
  b.status = 'Done';
  save(b);
}

// A restart mid-run must not resend anything.
for (const b of all().filter((b) => b.status === 'Running')) {
  for (const p of b.payouts) if (!DONE.includes(p.status)) Object.assign(p, p.tx ? { status: 'Needs review', error: 'Server restarted during the run; check the transaction before paying again' } : { status: 'Failed', error: 'Not sent: the server restarted before this payout' });
  b.status = 'Done';
  save(b);
}

const csvCell = (v) => { const s = String(v ?? ''); return `"${(/^[=+\-@\t\r]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"`; };
const report = (b) => [
  ['payout_id', 'name', 'country', 'local_amount', 'currency', 'usdc', 'fee_usd', 'gaian_order', 'stellar_tx', 'status', 'note', 'onchain_approval_tx', 'onchain_receipt_tx'],
  ...b.payouts.map((p) => [p.id, p.name, p.country, p.amount, p.currency, p.usdc, p.fee, p.orderId, p.tx, p.status, [p.payable === false ? 'QR only, no payout rail' : p.outcome !== 'default' ? 'sandbox simulation' : 'sandbox fiat payout', p.error].filter(Boolean).join('; '), b.approvalTx, p.receiptTx]),
].map((r) => r.map(csvCell).join(',')).join('\r\n');

/* ---------- Fystack treasury top-up ---------- */
const FINAL = ['SUCCESS', 'FAILED', 'CANCELLED', 'DENIED_BY_POLICY'];
const topUps = () => db.prepare('SELECT key, id, amount, status, created FROM topup ORDER BY created DESC LIMIT 10').all();

async function fystackState(me) {
  if (!fystack.enabled() || !fystack.isAdmin(me)) return { enabled: fystack.enabled(), admin: false };
  let source = null, error = null;
  try {
    source = await fystack.usdc();
    for (const t of topUps().filter((t) => t.id && !FINAL.includes(t.status))) {
      db.prepare('UPDATE topup SET status=? WHERE key=?').run((await fystack.status(t.id)).status, t.key);
    }
  } catch (e) { error = e.message; }
  return { enabled: true, admin: true, max: fystack.maxTopUp(), source, error, topUps: topUps() };
}

async function topUp(me, body) {
  need(fystack.enabled() && fystack.isAdmin(me), 403, 'This wallet cannot top up the treasury.');
  const amount = String(body.amount ?? '').trim(), key = String(body.key ?? '');
  need(/^\d{1,9}(\.\d{1,7})?$/.test(amount) && Number(amount) > 0 && Number(amount) <= fystack.maxTopUp(), 400, `Enter an amount up to ${fystack.maxTopUp()} USDC.`);
  need(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(key), 400, 'Reload the page and try again.');
  limit('topup:' + me, 5, 60000);
  db.prepare("INSERT OR IGNORE INTO topup VALUES (?,NULL,?,?,'SENDING',?)").run(key, amount, me, new Date().toISOString());
  const row = db.prepare('SELECT * FROM topup WHERE key=?').get(key);
  need(row.amount === amount && row.wallet === me, 409, 'Reload the page and try again.');
  if (!row.id) {
    try {
      // The destination is always this server's treasury, never anything the caller sends.
      const made = await fystack.withdraw(amount, stellar.address(), key);
      db.prepare('UPDATE topup SET id=?, status=? WHERE key=?').run(made.id, made.status, key);
    } catch (e) {
      // A clear refusal is recorded; after a timeout or 5xx the same key can safely be retried.
      if (e.status >= 400 && e.status < 500 && ![409, 429].includes(e.status)) db.prepare("UPDATE topup SET status='FAILED' WHERE key=?").run(key);
      throw e;
    }
  }
  return fystackState(me);
}

async function deposit(me, body) {
  limit('deposit:' + me, 10, 60000);
  try {
    if (typeof body.transaction === 'string') return { hash: await stellar.submitDeposit(body.transaction, me) };
    const amount = String(body.amount ?? '').trim();
    need(/^\d{1,9}(\.\d{1,7})?$/.test(amount) && Number(amount) > 0, 400, 'Enter a USDC amount.');
    return { transaction: await stellar.depositTx(me, amount) };
  } catch (e) {
    if (e instanceof Http) throw e;
    const codes = JSON.stringify(e.response?.data?.extras?.result_codes || '');
    need(!/underfunded/.test(codes), 400, 'Your wallet does not hold that much USDC.');
    need(!/no_trust/.test(codes), 400, 'Your wallet needs a USDC trustline first.');
    need(e.response?.status !== 404, 400, 'This wallet has no testnet account yet. Fund it with Friendbot first.');
    console.error('deposit failed:', e.message, codes);
    throw new Http(400, 'The deposit was not accepted. Nothing was added.');
  }
}

/* ---------- API ---------- */
const OUTCOMES = ['default', 'pending', 'fail', 'paidbutfailed'];
let running = false;

async function api(req, res, path, body) {
  const ip = clientIp(req);
  const domain = APP_DOMAIN || req.headers.host || 'localhost';
  const post = req.method === 'POST';
  if (path === '/api/countries') return Object.entries(COUNTRIES).map(([code, c]) => ({ code, name: c.name, currency: c.currency, rail: c.rail, build: c.build })).sort((a, b) => a.name.localeCompare(b.name));
  if (path === '/api/auth/challenge' && post) {
    limit('challenge:' + ip, 20, 60000);
    need(isAddress(body.address), 400, 'That is not a Stellar wallet address.');
    return auth.challenge(body.address, domain);
  }
  if (path === '/api/auth/verify' && post) {
    limit('verify:' + ip, 20, 60000);
    const done = typeof body.transaction === 'string' && auth.verify(body.transaction, domain);
    need(done, 401, 'The signature was not accepted. Connect the wallet and sign again.');
    auth.logout(token(req));
    res.setHeader('Set-Cookie', cookie(done.token, SESSION_SECONDS));
    return { ...done.user, isNew: done.isNew };
  }
  if (path === '/api/logout' && post) { auth.logout(token(req)); res.setHeader('Set-Cookie', cookie('', 0)); return {}; }
  const me = auth.session(token(req));
  need(me, 401, 'Sign in first.');
  limit('api:' + ip, 600, 60000);
  limit('user:' + me.address, 600, 60000);

  if (path === '/api/me') {
    if (!post) return { ...me, approverOfMine: db.prepare('SELECT COUNT(*) n FROM user WHERE approver=?').get(me.address).n };
    const name = String(body.name ?? '').trim(), approver = String(body.approver ?? '').trim();
    need(name.length <= 80, 400, 'Name is longer than 80 characters.');
    need(!approver || isAddress(approver), 400, 'The approver must be a Stellar wallet address.');
    need(approver !== me.address, 400, 'The approver must be a different wallet from yours.');
    need(!approver || allowedApprover(approver), 400, 'This server only accepts listed approver wallets.');
    return auth.update(me.address, name, approver);
  }
  if (path === '/api/config') return { contractId: process.env.CONTRACT_ID || null, thresholdUSDC: THRESHOLD, sourceAsset: process.env.SOURCE_ASSET === 'XLM' ? 'XLM' : 'USDC' };
  if (path === '/api/treasury') return stellar.treasury();
  if (path === '/api/deposit' && post) return deposit(me.address, body);
  if (path === '/api/fystack' && !post) return fystackState(me.address);
  if (path === '/api/fystack' && post) return topUp(me.address, body);
  if (path === '/api/kyc') {
    let markets = {}, error = null;
    try { need(process.env.GAIAN_USER_ID, 500, 'GAIAN_USER_ID is not set.'); markets = (await gaian.markets(process.env.GAIAN_USER_ID)).markets; } catch (e) { error = e.message; }
    return Object.keys(RAILS).map((country) => ({ country, name: COUNTRIES[country].name, currency: COUNTRIES[country].currency, rail: RAILS[country].rail, state: markets[country]?.status || 'UNKNOWN', error }));
  }
  if (path === '/api/batches' && !post) {
    return visible(me.address).map((b) => ({ id: b.id, createdAt: b.createdAt, uploader: b.owner, uploaderName: label(b.owner), status: b.status, quoted: b.payouts.every((p) => p.payable === false || p.quoteId), totalUSDC: b.totalUSDC, approvedBy: b.approvedBy, approvedByName: label(b.approvedBy), role: roleOf(b, me.address), recipients: b.payouts.length }));
  }
  if (path === '/api/batches') {
    limit('upload:' + me.address, 30, 60000);
    limit('upload-ip:' + ip, 60, 60000);
    const drafts = db.prepare("SELECT COUNT(*) n FROM batch WHERE owner=? AND json_extract(doc,'$.status')='Draft'").get(me.address).n;
    need(drafts < 50, 429, 'You have 50 draft batches. Ask your approver to reject old ones first.');
    let parsed;
    try {
      need(Array.isArray(body.people) || typeof body.csv === 'string', 400, 'Send a CSV or a list of people.');
      parsed = parsePayouts(Array.isArray(body.people) ? body.people : body.csv);
    } catch (e) { throw new Http(400, e.message); }
    const b = { id: 'WP-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + randomBytes(6).toString('hex'), createdAt: new Date().toISOString(), owner: me.address, uploader: me.address, approver: me.approver, status: 'Draft', totalUSDC: 0, approvedBy: null, approvedAt: null, flags: parsed.flags, rejected: parsed.rejected,
      payouts: parsed.payouts.map((p) => ({ id: randomUUID().slice(0, 8), ...p, status: p.payable ? 'Queued' : 'QR only', outcome: 'default', error: null })) };
    if (b.payouts.length) save(b); // nothing payable to keep when every row was rejected
    return view(b, me.address);
  }

  const m = /^\/api\/batches\/([\w-]+)(?:\/(quote|outcome|approve|reject|run|refresh|report\.csv|qr\/[\w-]+\.svg))?$/.exec(path);
  need(m, 404, 'Not found.');
  const b = load(m[1]), action = m[2];
  // Someone else's batch looks exactly like a missing one.
  need(b && roleOf(b, me.address), 404, 'Batch not found.');
  if (!action) return view(b, me.address);
  if (action === 'report.csv') {
    res.setHeader('Content-Disposition', `attachment; filename="${b.id}.csv"`);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    return report(b);
  }
  if (action.startsWith('qr/')) {
    const p = b.payouts.find((p) => `qr/${p.id}.svg` === action);
    need(p, 404, 'Payout not found.');
    res.setHeader('Content-Type', 'image/svg+xml');
    return QRCode.toString(p.qr, { type: 'svg', margin: 4, errorCorrectionLevel: 'M' });
  }
  need(post, 405, 'Use POST.');
  const operator = () => need(b.owner === me.address, 403, 'Only the wallet that uploaded this batch can do this.');
  const unchanged = () => { const now = load(b.id); return now.status === 'Draft' && JSON.stringify(now.payouts) === JSON.stringify(b.payouts); };
  if (action === 'quote') {
    operator(); need(b.status === 'Draft', 409, 'Only a draft batch can be quoted.'); limit('quote:' + me.address, 10, 60000); limit('quote-ip:' + ip, 20, 60000);
    await quoteBatch(b);
    // Reload: the batch may have been approved while quotes were in flight.
    const now = load(b.id);
    need(now.status === 'Draft', 409, 'The batch changed while quoting.');
    // Outcomes picked while Gaian was answering must survive this save.
    b.payouts.forEach((p, i) => { p.outcome = now.payouts[i].outcome; });
  } else if (action === 'outcome') {
    operator(); need(b.status === 'Draft', 409, 'Outcomes are fixed once the batch is approved.');
    const p = b.payouts.find((p) => p.id === body.payoutId);
    need(p && p.payable !== false && OUTCOMES.includes(body.outcome), 400, 'Unknown payout or outcome.');
    p.outcome = body.outcome;
  } else if (action === 'approve' || action === 'reject') {
    need(b.owner !== me.address && approverOf(b) === me.address, 403, 'A second wallet, the named approver, has to decide on this batch.');
    need(b.status === 'Draft', 409, 'This batch was already decided.');
    if (action === 'approve') {
      need(allowedApprover(me.address), 403, 'This server only accepts listed approver wallets.');
      // The approval must name the exact rows and amounts that were on screen.
      need(body.digest === registry.rowsHash(b.payouts).toString('hex'), 409, 'The batch changed. Reload and check it again.');
      const due = b.payouts.filter((p) => p.payable !== false);
      need(due.length && !b.flags.length, 409, due.length ? 'Fix the flagged rows and upload again before approving.' : 'This batch has no payable row.');
      need(due.every((p) => p.quoteId), 409, 'Every payout needs a quote first.');
      const t = await stellar.treasury();
      need(process.env.SOURCE_ASSET === 'XLM' || b.totalUSDC <= t.balanceUSDC, 409, `Batch total ${b.totalUSDC} USDC is higher than the treasury balance ${t.balanceUSDC}.`);
      const capped = () => {
        const spent = db.prepare("SELECT COALESCE(SUM(json_extract(doc,'$.totalUSDC')),0) s FROM batch WHERE json_extract(doc,'$.approvedAt') > ?").get(new Date(Date.now() - 86400e3).toISOString()).s;
        need(spent + b.totalUSDC <= DAILY_CAP, 409, `The shared testnet treasury is capped at ${DAILY_CAP} USDC in 24 hours. Try a smaller batch or wait.`);
      };
      need(unchanged(), 409, 'The batch changed. Reload and check it again.');
      capped(); // before anything is written on-chain
      if (registry.enabled()) {
        b.approvalTx = await registry.approveBatch(b);
        need(unchanged(), 409, 'The batch changed. Reload and check it again.');
      }
      capped(); // again after the last await, so two approvals cannot both slip under it
      Object.assign(b, { status: 'Approved', approvedBy: me.address, approvedAt: new Date().toISOString() });
    } else b.status = 'Rejected';
  } else if (action === 'refresh') {
    operator(); need(b.status === 'Done', 409, 'Only a finished run can be refreshed.'); limit('refresh:' + me.address, 6, 60000);
    for (const p of b.payouts.filter((p) => p.status === 'Pending' && p.orderId).slice(0, 25)) verdict(p, await gaian.status(p.orderId));
  } else {
    operator(); need(!running, 409, 'Another batch is running.'); need(load(b.id).status === 'Approved', 409, 'The batch has to be approved first.');
    b.status = 'Running'; save(b); running = true;
    run(b).catch((e) => console.error('run failed:', e.message)).finally(() => { running = false; });
    res.statusCode = 202;
    return view(b, me.address);
  }
  save(b);
  return view(b, me.address);
}

/* ---------- HTTP ---------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png', '.csv': 'text/csv; charset=utf-8' };
// The hash is the pages' one-line preloader script; 'unsafe-inline' is for inline styles only.
const CSP = "default-src 'self'; script-src 'self' 'sha256-3FJSsw+skJP1AehrC7rAboaebjlFQ8NJP78Fi65FXdc='; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

// Wallet client libraries, served from node_modules so the CSP stays 'self'.
const VENDOR = {
  '/vendor/freighter-api.js': new URL('./node_modules/@stellar/freighter-api/build/index.min.js', import.meta.url),
  '/vendor/albedo.js': new URL('./node_modules/@albedo-link/intent/lib/albedo.intent.js', import.meta.url),
};
const PRIVATE = /^\/(dashboard|upload|review|approve|run|report|activity|settings)\.html$/i;

const decode = (p) => { try { return decodeURIComponent(p); } catch { throw new Http(400, 'Bad address.'); } };

export const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', CSP);
  if (PROD) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  try {
    const path = new URL(req.url, 'http://x').pathname;
    if (path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
      // The batch upload is the one route that carries a long list.
      const max = path === '/api/batches' && auth.session(token(req)) ? 1048576 : 16384;
      let body = {};
      if (req.method === 'POST') {
        need((req.headers['content-type'] || '').startsWith('application/json'), 415, 'Send JSON.');
        const chunks = []; let size = 0;
        for await (const c of req) { size += c.length; need(size <= max, 413, 'Request is too large.'); chunks.push(c); }
        try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}') || {}; } catch { throw new Http(400, 'Bad JSON.'); }
      }
      const out = await api(req, res, path, body);
      if (typeof out === 'string') return res.end(out);
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify(out));
    }
    if (VENDOR[path]) {
      res.setHeader('Content-Type', TYPES['.js']);
      return res.end(await readFile(VENDOR[path]));
    }
    if (PRIVATE.test(path) && !auth.session(token(req))) { res.writeHead(302, { Location: '/signin.html', 'Cache-Control': 'no-store' }); return res.end(); }
    const wanted = path === '/' ? '/index.html' : decode(path);
    const file = join(ROOT, normalize(wanted));
    need(file.startsWith(ROOT + sep) && !wanted.includes(':'), 404, 'Not found.');
    const data = await readFile(file).catch(() => { throw new Http(404, 'Not found.'); });
    res.setHeader('Content-Type', TYPES[extname(file)] || 'application/octet-stream');
    res.end(data);
  } catch (e) {
    if (!(e instanceof Http)) console.error(e.message);
    res.statusCode = e.code >= 400 && e.code < 600 ? e.code : 502;
    if (e.code === 404 && !req.url.startsWith('/api/')) {
      res.setHeader('Content-Type', TYPES['.html']);
      return res.end(await readFile(join(ROOT, '404.html')));
    }
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    // Upstream messages (Gaian, Horizon) help the operator; anything else stays generic.
    res.end(JSON.stringify({ error: e instanceof Http || /^(Gaian|Treasury|Fystack)/.test(e.message) ? e.message : 'Something went wrong. Try again.' }));
  }
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.env.SESSION_SECRET) console.warn('SESSION_SECRET is not set: a restart drops pending sign-in challenges.');
  if (PROD && !APP_DOMAIN) throw new Error('Set APP_DOMAIN in production: wallet sign-in is bound to it.');
  if (PROD && !APPROVERS.length) throw new Error('Set APPROVER_WALLETS in production: without it anyone can approve their own payouts with a second wallet.');
  server.listen(Number(process.env.PORT || 3000), () => console.log('WingpostPay on http://localhost:' + server.address().port));
}
