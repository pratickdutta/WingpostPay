// Fystack MPC wallet as the treasury's funding source. https://docs.fystack.io/withdrawals
// Fystack's transfer API carries no Stellar memo, so it tops up the treasury and Gaian orders are still paid from there.
import { createHmac } from 'node:crypto';

const env = (k) => process.env[k] || '';
const base = () => env('FYSTACK_BASE_URL') || 'https://api.enterprise-sandbox.fystack.io';

export const enabled = () => Boolean(env('FYSTACK_API_KEY') && env('FYSTACK_API_SECRET') && env('FYSTACK_WALLET_ID'));
// Only these wallets may ask for a top-up. Nobody, unless listed.
export const isAdmin = (address) => env('FYSTACK_ADMIN_WALLETS').split(',').map((a) => a.trim()).includes(address);
export const maxTopUp = () => Number(env('FYSTACK_MAX_TOPUP') || 100);

// ACCESS-SIGN: base64 of the hex HMAC over method, path (no query), timestamp and the exact body.
export const sign = (secret, method, path, timestamp, body) =>
  Buffer.from(createHmac('sha256', secret).update(`method=${method}&path=${path}&timestamp=${timestamp}&body=${body}`).digest('hex')).toString('base64');

async function call(method, path, { query = '', body, headers = {} } = {}, retries = 3) {
  const url = new URL(base() + '/api/v1' + path);
  const json = body ? JSON.stringify(body) : '', timestamp = String(Math.floor(Date.now() / 1000));
  const res = await fetch(url.href + query, {
    method,
    body: json || undefined,
    signal: AbortSignal.timeout(20000),
    redirect: 'error',
    headers: {
      'Content-Type': 'application/json',
      'ACCESS-API-KEY': env('FYSTACK_API_KEY'),
      'ACCESS-TIMESTAMP': timestamp,
      'ACCESS-SIGN': sign(env('FYSTACK_API_SECRET'), method, url.pathname, timestamp, json),
      ...headers,
    },
  });
  const out = await res.json().catch(() => ({}));
  // Signatures are single-use and timed to the second. A rejected request was never processed, so send it again a second later.
  if (res.status === 401 && retries && /already used/i.test(out.message)) {
    await new Promise((r) => setTimeout(r, 1100));
    return call(method, path, { query, body, headers }, retries - 1);
  }
  if (!res.ok || out.success === false) throw Object.assign(new Error(`Fystack ${res.status}: ${out.message || 'request failed'}`), { status: res.status });
  return out.data;
}

const wallet = () => '/wallets/' + encodeURIComponent(env('FYSTACK_WALLET_ID'));

// The Stellar USDC held in the Fystack wallet.
export async function usdc() {
  const list = await call('GET', wallet() + '/balances', { query: '?symbol=USDC' });
  const found = (list || []).find((a) => (env('FYSTACK_ASSET_ID') ? a.asset_id === env('FYSTACK_ASSET_ID') : /stellar/i.test(a.network_code)));
  if (!found) throw new Error('Fystack: no Stellar USDC in this wallet. Add the asset and its trustline in Fystack.');
  return { assetId: found.asset_id, network: found.network_code, available: found.available_balance };
}

// The same key never creates a second withdrawal.
export async function withdraw(amount, recipient, key) {
  const { assetId } = await usdc();
  return call('POST', wallet() + '/request-withdrawal', { body: { asset_id: assetId, amount, recipient_address: recipient }, headers: { 'X-Idempotency-Key': key } });
}

export const status = (id) => call('GET', `${wallet()}/withdrawals/${encodeURIComponent(id)}`);
