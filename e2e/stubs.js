// Offline stand-ins for Horizon, Soroban RPC and Gaian. Test use only: nothing in the app imports this.
import { createServer } from 'node:http';
import { sign } from '../lib/fystack.js';
import { Account, Keypair, Memo, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';

const USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

// Starts the stubs and points the app's configuration at them. Call before importing server.js.
export async function startStubs() {
  const { Asset } = await import('@stellar/stellar-sdk');
  const quotes = new Map(), withdrawals = new Map(), seen = new Set();
  const treasury = Keypair.random();
  const stub = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const path = new URL(req.url, 'http://x').pathname;
    const json = (body, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    let m;
    if ((m = /^\/accounts\/(\w+)$/.exec(path))) return json({ id: m[1], account_id: m[1], sequence: '1', data_attr: {}, balances: [{ asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: USDC_ISSUER, balance: '100000' }, { asset_type: 'native', balance: '100' }] });
    if (path.startsWith('/api/v1/wallets/')) {
      // Refuses a wrong signature, as the real API would.
      if (req.headers['access-sign'] !== sign('stub-secret', req.method, path, req.headers['access-timestamp'], raw)) return json({ success: false, message: 'bad signature' }, 401);
      // Fystack refuses a signature it has already seen.
      if (seen.has(req.headers['access-sign'])) return json({ success: false, message: 'Request signature already used' }, 401);
      seen.add(req.headers['access-sign']);
      if (path.endsWith('/balances')) return json({ success: true, data: [{ asset_id: 'asset-1', symbol: 'USDC', network_code: 'STELLAR_TESTNET', available_balance: '500' }] });
      if (path.endsWith('/request-withdrawal')) {
        const key = req.headers['x-idempotency-key'];
        if (!withdrawals.has(key)) withdrawals.set(key, { id: 'w' + (withdrawals.size + 1), status: 'PENDING_APPROVAL', ...JSON.parse(raw) });
        stub.withdrawals = [...withdrawals.values()];
        return json({ success: true, data: withdrawals.get(key) });
      }
      return json({ success: true, data: { status: 'SUCCESS' } });
    }
    if (path === '/transactions') return json({ hash: 'ok', successful: true });
    if (path === '/api/v2/quote') {
      const body = JSON.parse(raw), id = 'q' + (quotes.size + 1);
      quotes.set(id, body);
      return json({ quoteId: id, settlementAmount: '1.5000000', protocolFeeUsd: '0.01', expiresAt: new Date(Date.now() + 120000).toISOString() });
    }
    if (path === '/api/v2/orders') {
      const q = quotes.get(JSON.parse(raw).quoteId), deposit = Keypair.random().publicKey();
      const tx = new TransactionBuilder(new Account(q.fromAddress, '1'), { fee: '100', networkPassphrase: Networks.TESTNET })
        .addOperation(Operation.payment({ destination: deposit, asset: new Asset('USDC', USDC_ISSUER), amount: '1.5' }))
        .addMemo(Memo.text('stub')).setTimeout(300).build();
      return json({ orderId: 'o' + Math.random().toString(16).slice(2, 10), memo: 'stub', depositAddress: deposit, settlementAmount: '1.5000000', encodedTransaction: tx.toXDR() });
    }
    if (path.endsWith('/verify')) return /^[0-9a-f]{64}$/.test(JSON.parse(raw).transactionHash) ? json({ status: 1 }) : json({ message: 'transactionHash must be 64 hexadecimal characters' }, 400);
    if (path.startsWith('/api/v2/orders/')) return json({ status: 10 });
    if (path.endsWith('/markets')) return json({ markets: { VN: { status: 'APPROVED' } } });
    return json({ message: 'stub: not found' }, 404);
  });
  await new Promise((r) => stub.listen(0, r));
  const url = 'http://localhost:' + stub.address().port;
  Object.assign(process.env, {
    DB_FILE: ':memory:', HORIZON_URL: url, SOROBAN_RPC_URL: url, GAIAN_BASE_URL: url,
    GAIAN_API_KEY: 'stub', GAIAN_API_SECRET: 'stub', GAIAN_USER_ID: 'stub', STELLAR_SECRET: treasury.secret(), CONTRACT_ID: '', SOURCE_ASSET: 'USDC',
    FYSTACK_BASE_URL: url, FYSTACK_API_KEY: 'stub', FYSTACK_API_SECRET: 'stub-secret', FYSTACK_WALLET_ID: 'wallet-1', FYSTACK_ADMIN_WALLETS: '',
  });
  return stub;
}
