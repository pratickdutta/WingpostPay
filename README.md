# WingpostPay

**One treasury, one approval, local-currency payouts, a receipt for every payment.**

WingpostPay lets a small NGO, DAO or remote team pay people in different countries from one USDC treasury on Stellar testnet. Each person receives local currency on their own QR code. A second wallet has to approve every batch.

## Features

- **Wallet sign-in and sign-up** (Varial, formerly Freighter, xBull, Rabet, Albedo). A first connection creates the account.
- **Batch builder:** pick any number of countries, add any number of people, and QR codes are generated from their details. CSV import also works.
- **Payouts** in the eight markets Gaian lists: VN, BR, TH, PH, ID, AR, PE, CO. Other countries get a reference QR that is stored but not paid.
- **Second-wallet approval**, recorded on-chain when the contract is deployed.
- Quotes, receipts, explorer links, CSV report, and a private workspace per wallet.

Built for the Stellar "Payments with Fystack & Gaian" track.

![Home](docs/screenshots/home.png)

| Sign in | Upload | Review |
|---|---|---|
| ![Sign in](docs/screenshots/signin.png) | ![Upload](docs/screenshots/upload.png) | ![Review](docs/screenshots/review.png) |

## How it works

```mermaid
flowchart LR
  A[Wallet builds or uploads a batch] --> B[Checks: fields, QR checksum, duplicates]
  B --> C[Gaian quote per row]
  C --> D[Approver wallet approves]
  D --> E[Gaian order]
  E --> F[Treasury signs Stellar payment]
  F --> G[Gaian verifies the hash]
  G --> H[Poll to Settled / Pending / Failed]
  H --> I[Receipts and CSV export]
```

## Soroban contract: approval and receipt registry

Deployed on testnet: [`CD7ZEJBLDUJNACWM2UI3R777CS6BIXMZDWAODAV2N67LA75HUCCPKDSL`](https://lab.stellar.org/r/testnet/contract/CD7ZEJBLDUJNACWM2UI3R777CS6BIXMZDWAODAV2N67LA75HUCCPKDSL) (source: [`contract/src/lib.rs`](contract/src/lib.rs)).

| Call | Signer | Guarantees |
|---|---|---|
| `create(id, rows_hash, rows)` | operator | A batch id is used once |
| `approve(id, rows_hash)` | approver | Fixed at deploy time, never the operator; approves exactly those rows |
| `record(id, row, tx)` | operator | Only after approval; each row is recorded once |

Only a hash of the rows goes on-chain, never names or QR codes. Before paying, the server checks that the batch still matches its approved hash. The contract does not hold or move funds: Gaian matches a plain payment by memo. The server holds both on-chain signing keys, so the person-level separation comes from the two signed-in wallets.

## What is real and what is simulated

| Part | State |
|---|---|
| Stellar testnet treasury and transfers | Real testnet transactions |
| Gaian KYC, quotes, orders, verification | Real calls to the Gaian **sandbox** (needs API keys) |
| Fiat payout into a bank or PIX account | **Simulated** by the Gaian sandbox |
| Reflector FX comparison | Real testnet oracle reads. It lists BRL, not VND, so VND rows show "rate unavailable" |
| Fystack MPC signing | **Not integrated.** Gaian needs a memo on the payment and Fystack's documented transfer API has no memo field, so a server-held testnet key signs instead |

## Technology and architecture

Node.js HTTP server (no framework), SQLite (`node:sqlite`), plain HTML/CSS/JavaScript with no build step, `@stellar/stellar-sdk`, a Soroban contract in Rust.

```
server.js         HTTP server, API, access control, payout state machine
lib/auth.js       SEP-10 wallet challenge, users, sessions
lib/countries.js  countries, currencies, payout rails
lib/qr.js         EMVCo QR building and checksum
lib/csv.js        payout row checks
lib/gaian.js      HMAC-signed Gaian client
lib/stellar.js    treasury, transaction check and signing, Reflector reads
lib/registry.js   client for the Soroban contract
public/           frontend; wallet.js holds the wallet adapters
contract/         Soroban contract and its tests
test.js, e2e/     automated tests
```

## Prerequisites

- Node.js 22.13 or newer.
- A Gaian **sandbox** API key and secret (for quotes and payouts).
- A browser with a Stellar wallet, and two wallet accounts (one to upload, one to approve).
- Optional: Rust and the Stellar CLI, for the on-chain registry.

## Installation and local setup

```bash
npm install
cp .env.example .env                        # add the Gaian sandbox keys
(cd contract && stellar contract build)     # optional: on-chain registry
npm run setup                               # testnet treasury, USDC trustline, contract deploy, Gaian user
npm start                                   # http://localhost:3000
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
lib/registry.js  client for the Soroban contract
contract/        Soroban contract and its tests (cargo test --lib)
public/          frontend (no framework, no build step)
test.js          npm test
```

## Limits

Testnet only. Five recipients per batch. Two fixed accounts, no registration. One server instance: rate limits are in memory and the database is a local SQLite file.

## License

MIT
