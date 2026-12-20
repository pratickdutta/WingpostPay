import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Account, Keypair, Memo, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { startStubs } from './e2e/stubs.js';

// The app reads its configuration at import time, so the stubs come first.
const stub = await startStubs();
const { parsePayouts, validQr } = await import('./lib/csv.js');
const { buildQr, tags, payable } = await import('./lib/qr.js');
const { canonical, sign } = await import('./lib/gaian.js');
const { checkOrderTx, USDC } = await import('./lib/stellar.js');
const { createAuth } = await import('./lib/auth.js');
const { server } = await import('./server.js');

let url;
before(async () => { await new Promise((r) => server.listen(0, r)); url = 'http://localhost:' + server.address().port; });
after(() => { server.close(); stub.close(); });

const signXdr = (xdr, kp) => { const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET); tx.sign(kp); return tx.toXDR(); };
const call = (path, body, cookie) => fetch(url + path, { redirect: 'manual', method: body === undefined ? 'GET' : 'POST', headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...(cookie && { cookie }) }, body: body === undefined ? undefined : JSON.stringify(body) });
async function signIn(kp) {
  const c = await (await call('/api/auth/challenge', { address: kp.publicKey() })).json();
  const res = await call('/api/auth/verify', { transaction: signXdr(c.transaction, kp) });
  assert.equal(res.status, 200);
  return { cookie: res.headers.get('set-cookie').split(';')[0], user: await res.json(), setCookie: res.headers.get('set-cookie') };
}
const sample = () => readFileSync('public/sample-payouts.csv', 'utf8');

test('QR checksum matches the Gaian sandbox VietQR', () => {
  assert.ok(validQr('00020101021238600010A00000072701300006970407011697040000000000180208QRIBFTTA53037045802VN63047A5B'));
  assert.ok(!validQr('00020101021238600010A00000072701300006970407011697040000000000180208QRIBFTTA53037045802VN63047A5C'));
});

const person = { name: 'Nguyễn Văn A', amount: 250000, country: 'VN', bank: '970407', account: '0000001' };

test('generated QR codes carry the selected country, currency, amount and account', () => {
  const vn = buildQr(person), br = buildQr({ name: 'João', amount: 25.5, country: 'BR', key: 'a@example.com' }), th = buildQr({ name: 'x', amount: 10, country: 'TH', phone: '0812345678' });
  for (const [q, cc, numeric, amount] of [[vn, 'VN', '704', '250000'], [br, 'BR', '986', '25.5'], [th, 'TH', '764', '10']]) {
    assert.ok(validQr(q), cc);
    assert.deepEqual([tags(q)['58'], tags(q)['53'], tags(q)['54'], payable(cc, q)], [cc, numeric, amount, true]);
  }
  assert.match(vn, /9704070107 ?0000001|01070000001/);
  const jp = buildQr({ name: 'y', amount: 500, country: 'JP', reference: 'INV-1' });
  assert.ok(validQr(jp));
  assert.equal(payable('JP', jp), false);
  assert.throws(() => buildQr({ ...person, bank: '12' }), /Bank BIN/);
  assert.throws(() => buildQr({ name: 'z', amount: 1, country: 'PH' }), /Paste/);
});

test('the QR image decodes back to the exact payload', () => {
  const payload = buildQr(person);
  const { modules } = QRCode.create(payload, { errorCorrectionLevel: 'M' });
  const scale = 4, side = (modules.size + 8) * scale, pixels = new Uint8ClampedArray(side * side * 4).fill(255);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const mx = Math.floor(x / scale) - 4, my = Math.floor(y / scale) - 4;
    if (mx >= 0 && my >= 0 && mx < modules.size && my < modules.size && modules.get(my, mx)) pixels.set([0, 0, 0], (y * side + x) * 4);
  }
  assert.equal(jsQR(pixels, side, side).data, payload);
});

test('CSV: sample parses clean; duplicates, bad rows and wrong-country QR are refused', () => {
  const ok = parsePayouts(sample());
  assert.equal(ok.payouts.length, 5);
  assert.deepEqual([ok.rejected, ok.flags], [[], []]);
  const lines = sample().trim().split('\n');
  const vnQr = lines[1].split(',')[2];
  const bad = parsePayouts([lines[0], lines[1], lines[1], 'x,ZZ,abc,1,VND', `y,BR,${vnQr},1,BRL`, `z,VN,${vnQr},1,BRL`].join('\n'));
  assert.equal(bad.flags.length, 2);
  assert.deepEqual(bad.rejected.map((r) => r.reason), ['Unknown country (use a two-letter ISO code)', 'This QR belongs to VN, not BR', 'Currency for VN must be VND']);
});

test('participant count: 1, 60 and 1000 are accepted; above the ceiling is refused', () => {
  const people = (n) => Array.from({ length: n }, (_, i) => ({ ...person, name: 'P' + i, account: String(1000000 + i) }));
  for (const n of [1, 60, 1000]) assert.equal(parsePayouts(people(n)).payouts.length, n);
  assert.throws(() => parsePayouts(people(1001)), /at most 1000/);
});

test('HMAC body is key-sorted and signature keeps padding', () => {
  assert.equal(canonical({ b: 1, a: 2 }), '{"a":2,"b":1}');
  assert.ok(sign('s', 'm').endsWith('='));
});

test('only the exact order payment gets signed', () => {
  const src = Keypair.random().publicKey(), dest = Keypair.random().publicKey();
  const order = { memo: 'm1', depositAddress: dest, settlementAmount: '10.5000000' };
  const tx = (destination, amount) => new TransactionBuilder(new Account(src, '1'), { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.payment({ destination, asset: USDC, amount })).addMemo(Memo.text('m1')).setTimeout(60).build();
  checkOrderTx(tx(dest, '10.5'), order, src);
  assert.throws(() => checkOrderTx(tx(dest, '11'), order, src), /amount/);
  assert.throws(() => checkOrderTx(tx(Keypair.random().publicKey(), '10.5'), order, src), /destination/);
});

test('wallet sign-in: register, return, and refuse replay, wrong key, expiry and wrong domain', async () => {
  const db = new DatabaseSync(':memory:'), auth = createAuth(db, 'secret'), kp = Keypair.random();
  const challenge = () => auth.challenge(kp.publicKey(), 'example.test').transaction;
  const signed = signXdr(challenge(), kp);
  assert.equal(auth.verify(signed, 'example.test').isNew, true);
  assert.equal(auth.verify(signed, 'example.test'), null, 'replay');
  assert.equal(auth.verify(signXdr(challenge(), kp), 'example.test').isNew, false);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM user').get().n, 1);
  assert.equal(auth.verify(signXdr(challenge(), Keypair.random()), 'example.test'), null, 'wrong key');
  assert.equal(auth.verify(challenge(), 'example.test'), null, 'unsigned');
  assert.equal(auth.verify(signXdr(challenge(), kp), 'other.test'), null, 'domain');
  const late = signXdr(challenge(), kp);
  db.prepare('UPDATE challenge SET expires=0').run();
  assert.equal(auth.verify(late, 'example.test'), null, 'expired');
  const { token } = auth.verify(signXdr(challenge(), kp), 'example.test');
  assert.ok(auth.session(token));
  db.prepare('UPDATE session SET expires=0').run();
  assert.equal(auth.session(token), null, 'expired session');
});

test('API: protected routes, isolation, second wallet, run and logout', async () => {
  assert.equal((await call('/api/batches')).status, 401);
  assert.equal((await call('/dashboard.html')).status, 302);
  assert.equal((await call('/nope')).status, 404);
  assert.equal((await call('/..%2fserver.js')).status, 404);
  assert.equal((await call('/%2e%2e/.env')).status, 404);

  const [ok, ak, sk] = [Keypair.random(), Keypair.random(), Keypair.random()];
  const owner = await signIn(ok), approver = await signIn(ak), stranger = await signIn(sk);
  assert.match(owner.setCookie, /HttpOnly; SameSite=Strict/);
  assert.equal((await signIn(ok)).user.isNew, false);
  assert.equal((await call('/api/me', { approver: ok.publicKey() }, owner.cookie)).status, 400);
  assert.equal((await call('/api/me', { name: 'x'.repeat(81) }, owner.cookie)).status, 400);
  assert.equal((await call('/api/me', { name: 'Own', approver: ak.publicKey(), address: sk.publicKey() }, owner.cookie)).status, 200);

  const b = await (await call('/api/batches', { csv: sample() }, owner.cookie)).json();
  assert.equal(b.payouts.length, 5);
  for (const path of ['', '/report.csv', `/qr/${b.payouts[0].id}.svg`]) assert.equal((await call(`/api/batches/${b.id}${path}`, undefined, stranger.cookie)).status, 404, path);
  for (const action of ['quote', 'approve', 'run']) assert.equal((await call(`/api/batches/${b.id}/${action}`, {}, stranger.cookie)).status, 404, action);
  assert.equal((await (await call('/api/batches', undefined, approver.cookie)).json()).length, 1);
  assert.equal((await call(`/api/batches/${b.id}/quote`, {}, approver.cookie)).status, 403);
  assert.equal((await call(`/api/batches/${b.id}/approve`, {}, owner.cookie)).status, 403);
  assert.equal((await call(`/api/batches/${b.id}/approve`, {}, approver.cookie)).status, 409, 'no quotes yet');
  assert.equal((await call(`/api/batches/${b.id}/run`, {}, owner.cookie)).status, 409);
  assert.equal((await call(`/api/batches/${b.id}/quote`, {}, owner.cookie)).status, 200);
  const { digest } = await (await call('/api/batches/' + b.id, undefined, approver.cookie)).json();
  assert.equal((await call(`/api/batches/${b.id}/approve`, { digest: 'stale' }, approver.cookie)).status, 409, 'stale screen');
  assert.equal((await call(`/api/batches/${b.id}/approve`, { digest }, approver.cookie)).status, 200);
  assert.equal((await call(`/api/batches/${b.id}/run`, {}, owner.cookie)).status, 202);
  let done;
  for (let i = 0; i < 100 && done?.status !== 'Done'; i++) { await new Promise((r) => setTimeout(r, 100)); done = await (await call('/api/batches/' + b.id, undefined, owner.cookie)).json(); }
  assert.deepEqual(done.payouts.map((p) => p.status), Array(5).fill('Settled'));

  assert.equal((await call('/api/batches', { csv: 'x'.repeat(20000) })).status, 413, 'no large body before sign-in');
  await call('/api/logout', {}, owner.cookie);
  assert.equal((await call('/api/me', undefined, owner.cookie)).status, 401);
});

test('Fystack top-up: admins only, capped, sent once, and only to the treasury', async () => {
  const admin = Keypair.random(), other = Keypair.random();
  process.env.FYSTACK_ADMIN_WALLETS = admin.publicKey();
  const a = await signIn(admin), o = await signIn(other), key = crypto.randomUUID();
  assert.equal((await call('/api/fystack', { amount: '5', key }, o.cookie)).status, 403);
  assert.equal((await (await call('/api/fystack', undefined, o.cookie)).json()).admin, false);
  for (const amount of ['0', '-1', '101', '1e3', 'abc']) assert.equal((await call('/api/fystack', { amount, key: crypto.randomUUID() }, a.cookie)).status, 400, amount);
  const body = { amount: '5', key, recipient_address: other.publicKey() };
  assert.equal((await call('/api/fystack', body, a.cookie)).status, 200);
  assert.equal((await call('/api/fystack', body, a.cookie)).status, 200);
  assert.equal((await call('/api/fystack', { amount: '6', key }, a.cookie)).status, 409, 'key reuse with another amount');
  const { address } = await (await call('/api/treasury', undefined, a.cookie)).json();
  assert.equal(stub.withdrawals.length, 1);
  assert.deepEqual([stub.withdrawals[0].recipient_address, stub.withdrawals[0].amount, stub.withdrawals[0].asset_id], [address, '5', 'asset-1']);
  assert.equal((await (await call('/api/fystack', undefined, a.cookie)).json()).topUps[0].status, 'SUCCESS');
});

test('the approver is fixed at upload, lists match access, and unusable uploads leave no draft', async () => {
  const [o, a1, a2] = [Keypair.random(), Keypair.random(), Keypair.random()];
  const owner = await signIn(o), first = await signIn(a1), second = await signIn(a2);
  const list = async (who) => (await call('/api/batches', undefined, who.cookie)).json();
  await call('/api/me', { approver: a1.publicKey() }, owner.cookie);
  const b = await (await call('/api/batches', { csv: sample() }, owner.cookie)).json();
  await call('/api/me', { approver: a2.publicKey() }, owner.cookie);
  assert.equal((await call('/api/batches/' + b.id, undefined, second.cookie)).status, 404);
  assert.equal((await list(second)).length, 0);
  assert.equal((await list(first))[0].id, b.id);
  await call('/api/batches', { csv: 'name,country,qr,amount,currency\nA,VN,abc,1,VND' }, owner.cookie);
  assert.equal((await list(owner)).length, 1);
  assert.equal((await call('/dashboard.html%3A%3A%24DATA')).status, 404);
  assert.equal((await call(`/api/batches/${b.id}/refresh`, {}, owner.cookie)).status, 409, 'not run yet');
});

test('deposit: only the signed-in wallet paying USDC to the treasury is submitted', async () => {
  const { Keypair: K, Networks, TransactionBuilder, Account, Asset, Operation } = await import('@stellar/stellar-sdk');
  const me = K.random(), who = await signIn(me);
  assert.equal((await call('/api/deposit', { amount: '-1' }, who.cookie)).status, 400);
  const { transaction } = await (await call('/api/deposit', { amount: '5' }, who.cookie)).json();
  const tx = TransactionBuilder.fromXDR(transaction, Networks.TESTNET);
  tx.sign(me);
  assert.equal((await call('/api/deposit', { transaction: tx.toXDR() }, who.cookie)).status, 200);
  const other = await signIn(K.random());
  assert.equal((await call('/api/deposit', { transaction: tx.toXDR() }, other.cookie)).status, 400, 'someone else');
  const { USDC } = await import('./lib/stellar.js');
  const wrong = new TransactionBuilder(new Account(me.publicKey(), '1'), { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.payment({ destination: K.random().publicKey(), asset: USDC, amount: '5' })).setTimeout(60).build();
  wrong.sign(me);
  assert.equal((await call('/api/deposit', { transaction: wrong.toXDR() }, who.cookie)).status, 400, 'wrong destination');
});
