// Gaian v2 sandbox client. https://developer.gaian.network/v2/authentication.md
import { createHmac, randomUUID } from 'node:crypto';

const BASE = process.env.GAIAN_BASE_URL || 'https://sandbox.gaian.network';

// Gateway signs key+method+path+query+body+timestamp, body with sorted top-level keys.
export const canonical = (b) => (b ? JSON.stringify(Object.fromEntries(Object.keys(b).sort().map((k) => [k, b[k]]))) : '');
// base64url that KEEPS "=" padding (Node's "base64url" strips it and gets 401).
export const sign = (secret, msg) => createHmac('sha256', secret).update(msg).digest('base64').replace(/\+/g, '-').replace(/\//g, '_');

async function call(method, path, body, headers = {}) {
  const key = process.env.GAIAN_API_KEY, secret = process.env.GAIAN_API_SECRET;
  if (!key || !secret) throw new Error('Gaian is not configured. Set GAIAN_API_KEY and GAIAN_API_SECRET.');
  const json = canonical(body), ts = Math.floor(Date.now() / 1000).toString();
  const res = await fetch(BASE + path, {
    redirect: 'error', // never carry signed headers to another host
    method,
    body: json || undefined,
    signal: AbortSignal.timeout(20000),
    headers: {
      'Content-Type': 'application/json', 'User-Agent': 'WingpostPay/1.0',
      'X-Gaian-Key': key, 'X-Gaian-Timestamp': ts, 'X-Request-ID': randomUUID(),
      'X-Gaian-Signature': sign(secret, key + method + path + json + ts), ...headers,
    },
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Gaian ${res.status}: ${out.message || out.error?.message || 'request failed'}`);
  return out.data ?? out;
}

export const createUser = () => call('POST', '/api/v2/users');
export const kycUrl = (id) => call('POST', `/api/v2/users/${encodeURIComponent(id)}/kyc-url`, {});
export const markets = (id) => call('GET', `/api/v2/users/${encodeURIComponent(id)}/markets`);
export const quote = (body) => call('POST', '/api/v2/quote', body);
export const order = (quoteId, outcome, sourceAsset) =>
  call('POST', '/api/v2/orders', { quoteId, ...(sourceAsset && { sourceAsset }) }, outcome && outcome !== 'default' ? { 'x-sandbox-outcome': outcome } : {});
export const verify = (id, transactionHash) => call('POST', `/api/v2/orders/${encodeURIComponent(id)}/verify`, { transactionHash });
export const status = (id) => call('GET', `/api/v2/orders/${encodeURIComponent(id)}`);
