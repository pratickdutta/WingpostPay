# WingpostPay

**One treasury, one approval, local-currency payouts, a receipt for every payment.**

WingpostPay lets a small NGO, DAO or remote team pay people in Vietnam and Brazil from one USDC treasury. Each person receives local currency on their own QR code (VietQR or PIX).

Built for the Stellar "Payments with Fystack & Gaian" track.

![Home](docs/screenshots/home.png)

| Sign in | Upload | Review |
|---|---|---|
| ![Sign in](docs/screenshots/signin.png) | ![Upload](docs/screenshots/upload.png) | ![Review](docs/screenshots/review.png) |

## How it works

```mermaid
flowchart LR
  A[Operator uploads CSV] --> B[Checks: fields, QR checksum, duplicates]
  B --> C[Gaian quote per row]
  C --> D[Second person approves]
  D --> E[Gaian order]
  E --> F[Treasury signs Stellar payment]
  F --> G[Gaian verifies the hash]
  G --> H[Poll to Settled / Pending / Failed]
  H --> I[Receipts and CSV export]
```

## What is real and what is simulated

| Part | State |
|---|---|
| Stellar testnet treasury and transfers | Real testnet transactions |
| Gaian KYC, quotes, orders, verification | Real calls to the Gaian **sandbox** (needs API keys) |
| Fiat payout into a bank or PIX account | **Simulated** by the Gaian sandbox |
| Reflector FX comparison | Real testnet oracle reads. It lists BRL, not VND, so VND rows show "rate unavailable" |
| Fystack MPC signing | **Not integrated.** Gaian needs a memo on the payment and Fystack's documented transfer API has no memo field, so a server-held testnet key signs instead |

## Run it

Needs Node 22.5 or newer (22.x also needs `NODE_OPTIONS=--experimental-sqlite` before 22.13).

```bash
npm install
cp .env.example .env        # set the two user names and passwords, and your Gaian sandbox keys
npm run setup               # creates the testnet treasury, its USDC trustline, and the Gaian user
npm start                   # http://localhost:3000
```

Then fund the treasury with testnet USDC from [faucet.circle.com](https://faucet.circle.com) (Stellar testnet), or set `SOURCE_ASSET=XLM` to pay with friendbot XLM. Finish the KYC link that setup prints.

`public/sample-payouts.csv` has five test rows with valid QR checksums. Replace them with your recipients' real names and QR strings.

## Safety rules built in

- The uploader cannot approve their own batch.
- The server checks every Gaian transaction (source, destination, asset, amount, memo, fee) before signing it.
- A payout is marked Processing and its hash is saved before money moves. It is never sent twice, including after a restart.
- A price that moves more than 2% after approval stops that payout for review.
- Keys stay on the server. Sessions are HttpOnly, SameSite=Strict cookies; login is rate limited.

## Layout

```
server.js        HTTP server, API, payout state machine, SQLite
lib/gaian.js     HMAC-signed Gaian sandbox client
lib/stellar.js   treasury, transaction check and signing, Reflector reads
lib/csv.js       CSV parsing and EMVCo QR checksum
public/          frontend (no framework, no build step)
test.js          npm test
```

## Limits

Testnet only. Five recipients per batch. Two fixed accounts, no registration. One server instance: rate limits are in memory and the database is a local SQLite file.

## License

MIT
