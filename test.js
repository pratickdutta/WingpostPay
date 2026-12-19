import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Account, Keypair, Memo, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { parsePayouts, validQr } from './lib/csv.js';
import { canonical, sign } from './lib/gaian.js';
import { checkOrderTx, USDC } from './lib/stellar.js';

process.env.DB_FILE = ':memory:';
Object.assign(process.env, { OPERATOR_NAME: 'op', OPERATOR_PASSWORD: 'op-pass-1', APPROVER_NAME: 'ap', APPROVER_PASSWORD: 'ap-pass-1', STELLAR_SECRET: '', GAIAN_API_KEY: '' });

test('QR checksum matches the Gaian sandbox VietQR', () => {
  assert.ok(validQr('00020101021238600010A00000072701300006970407011697040000000000180208QRIBFTTA53037045802VN63047A5B'));
  assert.ok(!validQr('00020101021238600010A00000072701300006970407011697040000000000180208QRIBFTTA53037045802VN63047A5C'));
});

test('sample CSV parses clean; duplicates and bad rows are caught', () => {
  const text = readFileSync('public/sample-payouts.csv', 'utf8');
  const ok = parsePayouts(text);
  assert.equal(ok.payouts.length, 5);
  assert.deepEqual([ok.rejected, ok.flags], [[], []]);
  const lines = text.trim().split('\n');
  const dup = parsePayouts([lines[0], lines[1], lines[1], 'x,ZZ,abc,1,VND'].join('\n'));
  assert.equal(dup.flags.length, 2);
  assert.match(dup.rejected[0].reason, /Unknown country/);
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

test('API: auth, roles and second-person approval', async () => {
  const { server } = await import('./server.js');
  await new Promise((r) => server.listen(0, r));
  const url = 'http://localhost:' + server.address().port;
  const post = (path, body, cookie) => fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie && { cookie }) }, body: JSON.stringify(body) });
  const login = async (name, password) => (await post('/api/login', { name, password })).headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(url + '/api/batches')).status, 401);
  assert.equal((await post('/api/login', { name: 'op', password: 'nope' })).status, 401);
  const op = await login('op', 'op-pass-1'), ap = await login('ap', 'ap-pass-1');
  const csv = readFileSync('public/sample-payouts.csv', 'utf8');
  assert.equal((await post('/api/batches', { csv }, ap)).status, 403);
  const b = await (await post('/api/batches', { csv }, op)).json();
  assert.equal(b.payouts.length, 5);
  assert.equal((await post(`/api/batches/${b.id}/approve`, {}, op)).status, 403);
  assert.equal((await post(`/api/batches/${b.id}/approve`, {}, ap)).status, 409); // no quotes yet
  assert.equal((await post(`/api/batches/${b.id}/run`, {}, op)).status, 409);
  assert.equal((await fetch(url + '/..%2fserver.js')).status, 404);
  assert.equal((await fetch(url + '/%2e%2e/.env')).status, 404);
  server.close();
});
