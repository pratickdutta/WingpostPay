// Payout sheet parsing and QR checks (FR-1, FR-2).
export const COUNTRIES = { VN: { name: 'Vietnam', rail: 'VietQR', currency: 'VND' }, BR: { name: 'Brazil', rail: 'PIX', currency: 'BRL' } };

// CRC16-CCITT-FALSE, the EMVCo QR checksum.
export function crc16(s) {
  let crc = 0xffff;
  for (const byte of Buffer.from(s, 'utf8')) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
export const validQr = (q) => q.startsWith('000201') && q.slice(-8, -4) === '6304' && crc16(q.slice(0, -4)) === q.slice(-4).toUpperCase();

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

export function parsePayouts(text, max = 5) {
  const rows = split(String(text).replace(/^﻿/, ''));
  const head = (rows.shift() || []).map((h) => h.trim().toLowerCase());
  const col = ['name', 'country', 'qr', 'amount', 'currency'].map((h) => head.indexOf(h));
  if (col.includes(-1)) throw new Error('CSV needs the columns name, country, qr, amount, currency.');
  if (rows.length > max) throw new Error(`This version pays at most ${max} recipients per batch.`);
  const payouts = [], rejected = [];
  rows.forEach((r, i) => {
    const [name, country, qr, amount, currency] = col.map((c) => (r[c] || '').trim());
    const cc = country.toUpperCase();
    const reason = !name || !cc || !qr || !amount || !currency ? 'Missing field'
      : name.length > 80 ? 'Name is longer than 80 characters'
      : !COUNTRIES[cc] ? 'Unknown country (use VN or BR)'
      : currency.toUpperCase() !== COUNTRIES[cc].currency ? `Currency for ${cc} must be ${COUNTRIES[cc].currency}`
      : !(Number(amount) > 0 && Number(amount) < 1e12) ? 'Amount must be a positive number'
      : qr.length > 512 || !validQr(qr) ? 'QR string fails the format or checksum test'
      : null;
    if (reason) rejected.push({ row: i + 2, name: name.slice(0, 80), reason });
    else payouts.push({ row: i + 2, name, country: cc, qr, amount: Number(amount), currency: currency.toUpperCase() });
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
