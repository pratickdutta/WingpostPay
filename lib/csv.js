// Payout sheet parsing and row checks (FR-1, FR-2).
import { COUNTRIES } from './countries.js';
import { buildQr, payable, tags, validQr } from './qr.js';

export { COUNTRIES, validQr };
// A resource ceiling, not a product limit.
export const maxRows = () => Number(process.env.MAX_BATCH_ROWS || 1000);

function split(text) {
  const rows = [[]]; let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === ',') { rows.at(-1).push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; rows.at(-1).push(cell); cell = ''; rows.push([]); }
    else cell += c;
  }
  rows.at(-1).push(cell);
  return rows.filter((r) => r.some((v) => v.trim()));
}

function fromCsv(text) {
  const rows = split(String(text).replace(/^﻿/, ''));
  const head = (rows.shift() || []).map((h) => h.trim().toLowerCase());
  const cols = ['name', 'country', 'qr', 'amount', 'currency'];
  if (cols.some((h) => !head.includes(h))) throw new Error('CSV needs the columns name, country, qr, amount, currency.');
  return rows.map((r) => Object.fromEntries([...cols, 'network'].map((h) => [h, r[head.indexOf(h)] || ''])));
}

// Input is CSV text, or a list of people from the builder (their QR is generated unless one is pasted).
export function parsePayouts(input, max = maxRows()) {
  const built = Array.isArray(input);
  const rows = built ? input : fromCsv(input);
  if (rows.length > max) throw new Error(`One batch holds at most ${max} rows. Split the list into more batches.`);
  const payouts = [], rejected = [];
  rows.forEach((raw, i) => {
    const r = Object.fromEntries(['name', 'country', 'qr', 'amount', 'currency', 'network'].map((k) => [k, String(raw?.[k] ?? '').trim()]));
    const row = i + (built ? 1 : 2), cc = r.country.toUpperCase(), c = COUNTRIES[cc];
    let qr = r.qr, buildError = null;
    if (built && !qr && c && r.name) try { qr = buildQr({ ...raw, name: r.name, country: cc }); } catch (e) { buildError = e.message; }
    const currency = (built && !r.currency ? c?.currency || '' : r.currency).toUpperCase();
    // Peru's phone rails do not all use EMVCo, so Gaian validates those at quote time.
    const free = cc === 'PE';
    const reason = !r.name || !cc || !r.amount || (!qr && !buildError) || (!currency && c) ? 'Missing field'
      : r.name.length > 80 ? 'Name is longer than 80 characters'
      : !c ? 'Unknown country (use a two-letter ISO code)'
      : currency !== c.currency ? `Currency for ${cc} must be ${c.currency}`
      : !(Number(r.amount) > 0 && Number(r.amount) < 1e12) ? 'Amount must be a positive number'
      : buildError ? buildError
      : qr.length > 512 || (!free && !validQr(qr)) ? 'Not a valid bank QR string (they start with 000201). Leave the box empty to generate one'
      : !free && tags(qr)['58'] && tags(qr)['58'] !== cc ? `This QR belongs to ${tags(qr)['58']}, not ${cc}`
      : null;
    if (reason) rejected.push({ row, name: r.name.slice(0, 80), reason });
    else payouts.push({ row, name: r.name, country: cc, qr, amount: Number(r.amount), currency, payable: payable(cc, qr),
      ...(cc === 'PE' && { network: r.network.toUpperCase() === 'PLIN' ? 'PLIN' : 'YAPE' }) });
  });
  const flags = [];
  for (const [key, label] of [['qr', 'QR string'], ['name', 'name']]) {
    const seen = new Map();
    for (const p of payouts) {
      const k = p[key].toLowerCase();
      if (seen.has(k)) flags.push({ row: p.row, type: 'duplicate', reason: `Duplicate ${label} (same as row ${seen.get(k)})` });
      else seen.set(k, p.row);
    }
  }
  return { payouts, rejected, flags };
}
