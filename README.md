# WingpostPay

**One treasury, one approval, local-currency payouts, a receipt for every payment.**

WingpostPay lets a small NGO, DAO or remote team pay people in different countries from one USDC treasury on Stellar testnet. Each person is paid in local currency on their own bank QR code, a second wallet has to approve every batch, and every payment leaves a receipt that can be checked on-chain.

Built for the Stellar **Payments with Fystack & Gaian** track.

**[Live demo](https://wingpostpay.up.railway.app)** (Stellar testnet) · **[Project report (PDF)](docs/WingpostPay-Project-Report.pdf)**

![Home](docs/screenshots/home.png)

## Contents

[Problem](#problem) · [Solution](#solution) · [Features](#features) · [Roles](#roles) · [Screenshots](#screenshots) · [Architecture](#architecture) · [Workflow](#workflow) · [Stellar](#stellar-integration) · [Setup](#installation) · [Testing](#testing) · [Deployment](#deployment) · [Security](#security) · [Limitations](#known-limitations)

## Problem

Paying twenty people in six countries usually means twenty bank transfers, each with its own fees, delays and paperwork. Spreadsheets hold account numbers, one person can send money alone, and nobody can later prove what was approved.

## Solution

One batch holds everyone. The server checks each row, fetches a live quote, waits for a second wallet to approve the exact rows and amounts, then pays each person through Gaian from a single Stellar treasury. The approval and each receipt are written to a Soroban contract.

**Objectives:** make cross-border payouts a single reviewed action, never pay twice, keep names and account numbers off-chain, and be honest about what is simulated.

## Features

- **Wallet sign-in** with Varial (formerly Freighter), xBull, Rabet or Albedo. A first connection creates the account; there are no passwords.
- **Batch builder:** any number of countries and people, with QR codes generated from bank details. CSV import also works.
- **Payouts in eight markets:** Vietnam, Brazil, Thailand, Philippines, Indonesia, Argentina, Peru, Colombia. Other countries get a reference QR that is stored but not paid.
- **Checks before money moves:** required fields, QR checksum, duplicates, treasury balance, large-payout flag, 24-hour cap.
- **Live quotes** from Gaian, compared with the Reflector oracle mid rate.
- **Two-wallet approval** bound to a hash of the rows on screen.
- **Run, track, report:** live status per payout, printable receipts, explorer links, CSV export.
- **Treasury top-up from Fystack** (optional).

## Roles

A role belongs to a batch, not to an account: the wallet that uploads a batch is its **operator**, and the wallet the operator named is its **approver**.

| Capability | Operator | Approver | Anyone else |
|---|:-:|:-:|:-:|
| See the batch, report, CSV and QR codes | Yes | Yes | No ("Batch not found") |
| Upload, get quotes, set sandbox outcome | Yes | No | No |
| Approve or reject | **No** | Yes | No |
| Start the run, refresh pending payouts | Yes | No | No |

**Operator:** builds or imports a batch, gets quotes, waits for approval, starts the run, reads the report. The dashboard shows the treasury balance, KYC state per country and the current batch.

**Approver:** signs in with the named wallet, sees batches waiting for a decision, checks rows, amounts, quotes and the treasury cost, then approves or rejects. Approval is refused if the batch changed since the page was loaded.

The approver is fixed when the batch is uploaded. Changing it in Settings affects new batches only.

## Screenshots

These come from a local demo with invented wallets and data, running against offline stubs.

| Sign in | New batch | Parsed rows |
|---|---|---|
| ![Sign in](docs/screenshots/signin.png) | ![Upload](docs/screenshots/upload.png) | ![Parsed rows](docs/screenshots/parsed.png) |

| Review quotes | Approve | Approved |
|---|---|---|
| ![Review](docs/screenshots/review.png) | ![Approve](docs/screenshots/approve.png) | ![Approved](docs/screenshots/approved.png) |

| Run | Report and receipt | Dashboard |
|---|---|---|
| ![Run](docs/screenshots/run.png) | ![Report](docs/screenshots/report.png) | ![Dashboard](docs/screenshots/dashboard.png) |

| Approver dashboard | Activity | Settings | Mobile |
|---|---|---|---|
| ![Approver](docs/screenshots/dashboard-approver.png) | ![Activity](docs/screenshots/activity.png) | ![Settings](docs/screenshots/settings.png) | ![Mobile](docs/screenshots/mobile.png) |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[HTML, CSS, JavaScript]
    W[Stellar wallet]
  end
  subgraph Server[Node.js server]
    API[API and access control]
    DB[(SQLite)]
  end
  UI <--> W
  UI -->|HTTPS, session cookie| API
  API --> DB
  API -->|HMAC| G[Gaian sandbox]
  API -->|HMAC| F[Fystack]
  API --> H[Stellar Horizon]
  API --> S[Soroban RPC: registry and Reflector]
```

| Layer | Technology |
|---|---|
| Frontend | Plain HTML, CSS and JavaScript. No framework, no build step |
| Backend | Node.js HTTP server, no framework |
| Database | SQLite through `node:sqlite` |
| Chain | `@stellar/stellar-sdk`, a Soroban contract in Rust |
| Tests | `node:test`, Playwright, `cargo test` |

**Frontend.** Each page is a static HTML file. `app.js` draws the shared shell, `pages.js` renders each page from the API and escapes all user text, `wallet.js` holds one adapter per wallet.

**Backend.** `server.js` handles routing, access control and the payout state machine; `lib/` holds one module per concern.

```
server.js         HTTP server, API, access control, payout state machine
lib/auth.js       SEP-10 wallet challenge, users, sessions
lib/countries.js  countries, currencies, payout rails
lib/qr.js         EMVCo QR building and checksum
lib/csv.js        payout row checks
lib/gaian.js      HMAC-signed Gaian client
lib/fystack.js    HMAC-signed Fystack client (treasury top-up)
lib/stellar.js    treasury, transaction check and signing, Reflector reads
lib/registry.js   client for the Soroban contract
public/           frontend
contract/         Soroban contract and its tests
test.js, e2e/     automated tests
```

**Database**

| Table | Holds |
|---|---|
| `user` | Wallet address, display name, named approver |
| `session` | Hashed session id, wallet, expiry |
| `challenge` | One-time sign-in challenges |
| `batch` | Owner and the batch as one JSON document: rows, quotes, status, approval |
| `topup` | Fystack top-up requests and their status |

## Workflow

### Sign-in

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Server
  participant W as Wallet
  B->>S: request challenge for address
  S-->>B: SEP-10 transaction (never submitted)
  B->>W: sign
  W-->>B: signature
  B->>S: signed transaction
  S->>S: verify signature, domain, expiry, single use
  S-->>B: HttpOnly session cookie
```

### Payout

```mermaid
sequenceDiagram
  participant O as Operator
  participant S as Server
  participant A as Approver
  participant G as Gaian
  participant C as Stellar
  O->>S: upload batch
  S->>G: quote each row
  A->>S: approve (hash of rows)
  S->>C: create and approve on the registry
  O->>S: start run
  loop each payout
    S->>G: re-quote and create order
    S->>S: check the transaction, save its hash
    S->>C: send payment with memo
    S->>G: verify hash, poll status
    S->>C: record receipt
  end
```

### Transaction lifecycle

```mermaid
stateDiagram-v2
  [*] --> Queued
  Queued --> Processing
  Processing --> Settled
  Processing --> Pending
  Processing --> Failed: nothing moved
  Processing --> NeedsReview: money may have moved
  Pending --> Settled: refresh
  Pending --> Failed: refresh
```

Batches move **Draft → Approved → Running → Done**, or **Draft → Rejected**.

## Stellar integration

- **Treasury:** one testnet account, paying USDC (or XLM converted on Stellar).
- **Payments:** Gaian returns the payment to make; the server checks source, destination, asset, amount, memo and fee before signing.
- **Contract:** [`CCOU34XE6CNR5Q4MTCO7A4V4ZCFC26SPPWAB3X32S55KTJF4YDMR3SYE`](https://lab.stellar.org/r/testnet/contract/CCOU34XE6CNR5Q4MTCO7A4V4ZCFC26SPPWAB3X32S55KTJF4YDMR3SYE), source in [`contract/src/lib.rs`](contract/src/lib.rs).

| Call | Signed by | Guarantee |
|---|---|---|
| `create(id, rows_hash, rows)` | operator key | An id is used once |
| `approve(id, rows_hash)` | approver key | Approves exactly those rows |
| `record(id, row, tx)` | operator key | Only after approval; once per row |

Only hashes go on-chain, never names or QR codes. The server holds **both** contract keys, so the person-level separation comes from the two signed-in wallets, not from the contract alone. The contract holds no funds.

## What is real and what is simulated

| Part | State |
|---|---|
| Treasury and transfers | Real Stellar testnet transactions |
| KYC, quotes, orders, verification | Real calls to the Gaian **sandbox** |
| Money arriving in a bank or PIX account | **Simulated** by the Gaian sandbox |
| FX comparison | Reflector testnet oracle. It has no VND rate, so those rows say "rate unavailable" |
| Fystack | Funds the treasury: an admin requests a transfer, approved in Fystack. Connection checked with a sandbox account; a completed transfer has not been tested. It does **not** sign payouts, because its documented transfer API has no memo field and Gaian needs one |

## Installation

Needs Node.js 22.13 or newer, a Gaian sandbox key, two wallet accounts, and (for the contract) Rust with the Stellar CLI.

```bash
npm install
cp .env.example .env                        # add the Gaian sandbox keys
(cd contract && stellar contract build)     # optional: on-chain registry
npm run setup                               # treasury, trustline, contract, Gaian user
npm start                                   # http://localhost:3000
```

Finish the KYC that setup links to, then fund the treasury with testnet USDC from [faucet.circle.com](https://faucet.circle.com), or set `SOURCE_ASSET=XLM`. Keys generated by setup stay in `.env`, which is ignored by git.

Wallet: in Varial choose **Test Net** and create a second account to act as approver. Signing in costs nothing and the app never asks for a recovery phrase.

## Environment variables

All values are placeholders in [`.env.example`](.env.example).

| Name | Needed | Meaning |
|---|---|---|
| `GAIAN_API_KEY`, `GAIAN_API_SECRET` | Payouts | Gaian sandbox credentials |
| `GAIAN_USER_ID`, `STELLAR_SECRET`, `SESSION_SECRET` | Added by setup | Gaian user, treasury key, sign-in secret |
| `APPROVER_SECRET`, `CONTRACT_ID` | Optional, added by setup | On-chain registry |
| `APP_DOMAIN` | **Production** | Public host name; sign-in is bound to it |
| `APPROVER_WALLETS` | **Production** | Wallets allowed to approve, comma-separated, or `*` for anyone |
| `NODE_ENV=production`, `TRUST_PROXY=1` | Deployment | Secure cookies and HSTS; trust one reverse proxy |
| `PORT`, `DB_FILE` | No | 3000, `wingpostpay.db` |
| `SOURCE_ASSET`, `MAX_XLM_PER_PAYOUT` | No | `USDC` or `XLM`; 2000 |
| `APPROVAL_THRESHOLD_USDC`, `DAILY_USDC_CAP`, `MAX_BATCH_ROWS` | No | 500, 5000, 1000 |
| `FYSTACK_API_KEY`, `FYSTACK_API_SECRET`, `FYSTACK_WALLET_ID`, `FYSTACK_ADMIN_WALLETS`, `FYSTACK_MAX_TOPUP` | Optional | Treasury top-up |

For the top-up, create a wallet at [enterprise-sandbox.fystack.io](https://enterprise-sandbox.fystack.io/) with Stellar testnet USDC, and an API key with the **Proposer** role. Request a transfer in **Settings** and approve it in Fystack.

## Testing

```bash
npm test                            # unit and API tests
npx playwright install chromium     # once
npm run test:e2e                    # browser journeys
(cd contract && cargo test --lib)   # contract
```

The JavaScript tests run offline against stand-ins for Horizon, Soroban, Gaian and Fystack (`e2e/stubs.js`). The server has no test mode: it verifies a real signature from a throwaway key. Payout files for manual testing: [`public/sample-payouts.csv`](public/sample-payouts.csv).

## Deployment

The app needs one long-running Node process and a persistent disk. Serverless hosting such as Vercel will not work.

### Railway

1. Create a project from this GitHub repository. [`railway.json`](railway.json) sets the start command.
2. Add a **volume** to the service, mounted at `/data`.
3. In **Settings → Networking**, generate a domain.
4. Add the variables below, then deploy.

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `APP_DOMAIN` | the generated domain, without `https://` |
| `TRUST_PROXY` | `1` |
| `DB_FILE` | `/data/wingpostpay.db` |
| `APPROVER_WALLETS` | `*` for an open demo, otherwise a list of wallets |
| `DAILY_USDC_CAP` | a low number, such as `100` |
| From your `.env` | `GAIAN_API_KEY`, `GAIAN_API_SECRET`, `GAIAN_USER_ID`, `STELLAR_SECRET`, `APPROVER_SECRET`, `CONTRACT_ID`, `SESSION_SECRET`, `SOURCE_ASSET` |

Do not run more than one instance. Back up the volume if the data matters.

### Trying the demo

Any wallet can sign in and be an operator. In **Settings** it names a second wallet as approver. On the **Dashboard**, **Add USDC** moves testnet USDC from that wallet into the shared treasury (the wallet needs testnet XLM, a USDC trustline and USDC from the [Circle faucet](https://faucet.circle.com)).

## Security

- Sign-in needs a signature over a challenge that expires in 5 minutes and works once.
- Every batch request is checked on the server; a stranger's batch looks like a missing one.
- The uploader cannot approve, and approval is bound to the exact rows shown.
- A payout's hash is saved before money moves, so it is never sent twice, including after a restart.
- A price rise above 2% after approval stops that payout for review.
- Sessions are HttpOnly, SameSite=Strict, revoked on logout. Content Security Policy, rate limits and size limits are on. All SQL is parameterised.

## Known limitations

- **Testnet only; the fiat leg is simulated.** Do not point this at real money.
- One shared treasury and one Gaian KYC user. Deposits are not tracked per wallet. With `APPROVER_WALLETS=*` anyone can approve with a second wallet of their own and spend the treasury, up to the daily cap.
- Approval is authorised by the approver's session; their wallet does not sign each batch.
- Recipient names and account numbers are stored unencrypted in SQLite. There is no account or data deletion, automatic backup or security alerting yet.
- Sessions last 8 hours with no idle timeout.
- Any wallet can name another as its approver, so an approver may see batches from people they do not know.
- One batch runs at a time for the whole server.
- Only Vietnam and Brazil have published sandbox QR samples. QR generation covers VietQR, PIX and PromptPay; for other markets paste the recipient's own QR.
- Rate limits are in memory and reset on restart. Multisig accounts with a disabled master key are not supported.

## Future improvements

Approver-wallet signature on each approval, payouts signed by an MPC wallet once memos are supported, encrypted recipient data with retention rules, per-organisation treasuries, and a job queue for large batches.

## Technical highlights

- SEP-10 wallet authentication across four wallets.
- A server that refuses to sign anything that does not match the approved quote.
- On-chain approval and receipts without putting personal data on-chain.
- Crash-safe payout states, idempotent Fystack requests, no frontend build.

## Troubleshooting

| Problem | Fix |
|---|---|
| "No supported wallet" | Install and unlock a wallet, then reload |
| "The signature was not accepted" | Sign within 5 minutes; check `APP_DOMAIN` matches the address bar |
| "Treasury is not configured" | Run `npm run setup` |
| "Payments are not permitted for your nationality" | Use a test identity from another country than the payout |
| Cannot approve | Sign in with the wallet named as approver when the batch was uploaded |

## Credits

[Stellar](https://stellar.org), [Gaian](https://developer.gaian.network), [Fystack](https://fystack.io), [Reflector](https://reflector.network), [Circle's testnet faucet](https://faucet.circle.com). Fonts from Google Fonts.

## License

MIT
