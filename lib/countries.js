// Every country can have a QR. Only the markets Gaian settles to can be paid.
// https://developer.gaian.network/v2/supported-countries.md
import countryToCurrency from 'country-to-currency';
import currencyCodes from 'currency-codes';

export const RAILS = {
  VN: { rail: 'VietQR', build: 'vietqr' }, BR: { rail: 'PIX', build: 'pix' }, TH: { rail: 'PromptPay', build: 'promptpay' },
  PH: { rail: 'QR Ph' }, AR: { rail: 'Argentina QR' }, PE: { rail: 'Yape / Plin' }, ID: { rail: 'QRIS' }, CO: { rail: 'Colombia QR' },
};

const names = new Intl.DisplayNames(['en'], { type: 'region' });
// build: which form makes a QR; null means the recipient's own QR has to be pasted.
export const COUNTRIES = Object.fromEntries(Object.entries(countryToCurrency).map(([code, currency]) => [code, {
  name: names.of(code), currency,
  numeric: currencyCodes.code(currency)?.number || null,
  rail: RAILS[code]?.rail || null,
  build: RAILS[code] ? RAILS[code].build || null : 'reference',
}]));
