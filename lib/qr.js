// EMVCo merchant-presented QR payloads: checksum, parsing and building.
import { COUNTRIES, RAILS } from './countries.js';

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

// Top-level tag/length/value fields.
export function tags(q) {
  const out = {};
  for (let i = 0; i + 4 <= q.length;) {
    const len = Number(q.slice(i + 2, i + 4));
    if (!Number.isInteger(len)) break;
    out[q.slice(i, i + 2)] = q.slice(i + 4, i + 4 + len);
    i += 4 + len;
  }
  return out;
}

const REFERENCE = 'wingpostpay.reference';
// A reference QR carries data only: no bank network can pay it.
export const payable = (country, qr) => Boolean(RAILS[country]) && !tags(qr)['80']?.includes(REFERENCE);

const need = (ok, msg) => { if (!ok) throw new Error(msg); };
const tlv = (id, v) => {
  need(v.length <= 99, 'A QR field is too long.');
  return id + String(v.length).padStart(2, '0') + v;
};
// Generated fields stay ASCII so every scanner reads the same length.
const ascii = (s, max) => String(s ?? '').normalize('NFD').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^\x20-\x7e]/g, '').trim().slice(0, max);

const ACCOUNT = {
  vietqr(p) {
    const bank = String(p.bank ?? '').trim(), account = String(p.account ?? '').trim();
    need(/^\d{6}$/.test(bank), 'Bank BIN must be 6 digits.');
    need(/^[A-Za-z0-9]{4,19}$/.test(account), 'Account number must be 4 to 19 letters or digits.');
    return tlv('38', tlv('00', 'A000000727') + tlv('01', tlv('00', bank) + tlv('01', account)) + tlv('02', 'QRIBFTTA'));
  },
  pix(p) {
    const key = String(p.key ?? '').trim();
    need(/^[\x21-\x7e]{5,77}$/.test(key), 'PIX key must be 5 to 77 characters without spaces.');
    return tlv('26', tlv('00', 'br.gov.bcb.pix') + tlv('01', key)) + tlv('52', '0000');
  },
  promptpay(p) {
    const id = String(p.phone ?? '').replace(/[\s-]/g, '');
    need(/^(0\d{9}|\d{13})$/.test(id), 'PromptPay needs a 10-digit phone number or a 13-digit ID.');
    return tlv('29', tlv('00', 'A000000677010111') + (id.length === 13 ? tlv('02', id) : tlv('01', '0066' + id.slice(1))));
  },
  reference(p) {
    const ref = ascii(p.reference, 60);
    need(ref, 'Enter a reference for this person.');
    return tlv('80', tlv('00', REFERENCE) + tlv('01', ref)) + tlv('52', '0000');
  },
};

export function buildQr(p) {
  const cc = String(p.country ?? '').toUpperCase(), c = COUNTRIES[cc];
  need(c, 'Unknown country code.');
  need(c.build, `Paste the recipient's own ${c.rail} QR string for ${c.name}.`);
  need(c.numeric, `No currency number is known for ${c.name}.`);
  const amount = String(Number(p.amount));
  need(Number(amount) > 0 && amount.length <= 13 && /^\d+(\.\d+)?$/.test(amount), 'Amount must be a positive number.');
  const body = tlv('00', '01') + tlv('01', '12') + ACCOUNT[c.build](p) + tlv('53', c.numeric) + tlv('54', amount) + tlv('58', cc) +
    tlv('59', ascii(p.name, 25) || 'RECIPIENT') + tlv('60', ascii(p.city, 15) || 'NA') +
    // BR Code requires field 62; static codes use ***.
    (c.build === 'pix' ? tlv('62', tlv('05', '***')) : '') + '6304';
  return body + crc16(body);
}
