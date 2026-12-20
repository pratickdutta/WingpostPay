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
| Fystack MPC wallet | **Funds the treasury** (optional): admins request a transfer in Settings and approve it in Fystack. Tested against a stub; verify it with your sandbox. Fystack does **not** sign the payouts: Gaian needs a memo and Fystack's documented transfer API has no memo field, so a server-held testnet key signs those |

## Technology and architecture

Node.js HTTP server (no framework), SQLite (`node:sqlite`), plain HTML/CSS/JavaScript with no build step, `@stellar/stellar-sdk`, a Soroban contract in Rust.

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

`npm run setup` prints a KYC link for the Gaian user; finish it. Then fund the treasury with testnet USDC from [faucet.circle.com](https://faucet.circle.com) (Stellar testnet), or set `SOURCE_ASSET=XLM`.

## Environment variables

| Name | Needed | Meaning |
|---|---|---|
| `GAIAN_API_KEY`, `GAIAN_API_SECRET` | For quotes and payouts | Gaian sandbox credentials |
| `GAIAN_USER_ID` | Added by setup | Gaian user that passed KYC |
| `STELLAR_SECRET` | Added by setup | Testnet treasury key |
| `APPROVER_SECRET`, `CONTRACT_ID` | Optional, added by setup | On-chain registry |
| `SESSION_SECRET` | Added by setup | Derives the sign-in challenge key |
| `APP_DOMAIN` | **Required in production** | Public host name; sign-in is bound to it |
| `NODE_ENV=production` | Production | Secure cookies and HSTS |
| `TRUST_PROXY=1` | Behind one reverse proxy | Rate limits use the forwarded client address |
| `PORT` | No (3000) | Listening port |
| `DB_FILE` | No (`wingpostpay.db`) | SQLite file |
| `SOURCE_ASSET` | No (`USDC`) | `USDC` or `XLM` |
| `MAX_XLM_PER_PAYOUT` | No (2000) | XLM ceiling per payout |
| `APPROVAL_THRESHOLD_USDC` | No (500) | Payouts above this are pointed out |
| `APPROVER_WALLETS` | No (any) | Comma-separated wallets allowed to approve |
| `MAX_BATCH_ROWS` | No (1000) | Resource ceiling per batch |
| `DAILY_USDC_CAP` | No (5000) | Total all wallets can approve in 24 hours |

## Wallet setup (Varial, formerly Freighter, testnet)

1. Install the extension from [varialwallet.com](https://varialwallet.com/) and create a wallet. Keep the recovery phrase private; WingpostPay never asks for it.
2. In Varial, switch the network to **Test Net**.
3. Create a second account in Varial. It will be the approver.
4. No XLM is needed to sign in: the sign-in message is never submitted to the network.

Varial signs with whichever account is selected. If you switch accounts while signed in, the app signs you out when the tab regains focus.

## Fystack treasury top-up (optional)

1. Create a sandbox account at [enterprise-sandbox.fystack.io](https://enterprise-sandbox.fystack.io/) and a wallet with a Stellar testnet address.
2. Add USDC with its trustline, and fund it (XLM from Friendbot, USDC from the Circle faucet).
3. Create an API key, then set `FYSTACK_API_KEY`, `FYSTACK_API_SECRET`, `FYSTACK_WALLET_ID` and `FYSTACK_ADMIN_WALLETS` (your Stellar address) and restart.
4. Sign in with that wallet, open **Settings**, enter an amount and press **Request transfer**.
5. Approve it in the Fystack dashboard, then press **Refresh status** until it shows `SUCCESS`.

Optional: `FYSTACK_MAX_TOPUP` (default 100), `FYSTACK_ASSET_ID` (if the Stellar USDC asset is not found automatically), `FYSTACK_BASE_URL`.

## Manual testing

### First-time registration

1. Open `http://localhost:3000/signin.html` and press **Connect Varial**.
2. Approve the connection, then sign the message.
3. The dashboard shows your address and a welcome notice.

### Returning sign-in, session and logout

1. Reload the dashboard: you stay signed in (sessions last 8 hours).
2. Press **Disconnect** (under Contents on narrow screens), then connect again: the same account and batches return.
3. Open `/dashboard.html` while signed out: you are sent to the wallet screen.
4. Reject the signature in the wallet: an error shows and nobody is signed in.

### QR testing

1. Sign in with account B once and copy its address. Sign in with account A, open **Settings**, and save B as approver.
2. Open **New batch**. One country: add `VN`, one person, bank BIN `970407`, an account number, an amount. Press **Generate QR codes and check**, then open the **QR** link.
3. Several countries: add `BR` (PIX key, city), `TH` (10-digit phone) and any other country such as `JP` (reference only, marked QR only).
4. Large list: use **Add several** (up to 200 per click), or import a CSV.
5. Errors: a 5-digit bank BIN, a zero amount, an altered QR string, or a `BR` row holding a Vietnamese QR are each rejected with a reason.
6. To check a QR's data, scan it with a phone camera; the text matches the QR string column. A generated QR is well formed, but only a real account number or key can receive money.

For a payout the Gaian sandbox accepts, load `public/sample-payouts.csv` or paste the sandbox QR strings from [Gaian's test data](https://developer.gaian.network/v2/introduction.md).

### Dashboard and end to end

- [ ] New wallet: welcome notice, no batches.
- [ ] Returning wallet: own batches listed.
- [ ] A third wallet cannot open another's batch URL ("Batch not found").
- [ ] Review: get quotes.
- [ ] Sign in as B, open **Approve**, approve the batch.
- [ ] Sign in as A, open **Run**, start execution.
- [ ] Report: statuses, explorer links, CSV download.

## Automated tests

```bash
npm test                            # unit and API tests
npx playwright install chromium     # once
npm run test:e2e                    # browser journeys
(cd contract && cargo test --lib)   # contract
```

The tests run offline against stubs for Horizon, Soroban and Gaian (`e2e/stubs.js`). The wallet in the browser tests is a throwaway key behind the xBull interface, injected by the test. The app has no test mode: the server verifies a real signature.

| Kind | What it covers |
|---|---|
| Automated | Sign-in (replay, wrong key, expiry), isolation, QR building and decoding, row limits, full batch journey against stubs |
| Manual wallet | Varial, xBull, Rabet and Albedo prompts with the real wallet |
| Testnet | Real quotes, approval, Stellar transfer and Gaian sandbox verification (needs your keys) |
| Production verification | HTTPS, cookies, `APP_DOMAIN`, proxy setting, backups on the deployed host |

## Deployment

1. Use a host that runs a long-lived Node process with a persistent disk (the database is a SQLite file). Serverless hosting will not work.
2. Run one instance.
3. Set the variables above on the host, with `NODE_ENV=production`, `APP_DOMAIN`, and `TRUST_PROXY=1` if a proxy terminates TLS.
4. Serve over HTTPS.
5. Start with `npm start`.
6. Back up the database file and test that a copy restores.

## Safety rules built in

- Sign-in needs a signature over a server challenge that expires in 5 minutes and works once.
- A wallet sees only its own batches and those that name it as approver.
- The uploading wallet cannot approve its own batch.
- The server checks every Gaian transaction (source, destination, asset, amount, memo, fee) before signing it.
- A payout is marked Processing and its hash is saved before money moves. It is never sent twice, including after a restart.
- A price that moves more than 2% after approval stops that payout for review.
- Keys stay on the server. Sessions are HttpOnly, SameSite=Strict cookies, revoked on logout; requests are rate limited.

## Known limitations

- Testnet only. The fiat leg is simulated by the Gaian sandbox.
- One shared treasury and one Gaian KYC user for everyone. Anyone with two wallets can spend testnet funds up to `DAILY_USDC_CAP`. Do not point this at real money. Set `APPROVER_WALLETS` to stop one person approving with a second wallet of their own.
- One batch runs at a time for the whole server; a very large run makes others wait.
- Only VN and BR have published sandbox QR samples; the other six markets are untested.
- QR codes are generated for VietQR, PIX and PromptPay. For PH, AR, PE, ID and CO, paste the recipient's own QR.
- Sign-in checks the account's own key; multisig accounts with the master key disabled are not supported.
- Rate limits are in memory and reset on restart.

## Troubleshooting

| Problem | Fix |
|---|---|
| "No supported wallet" | Install a wallet, unlock it, reload |
| "The signature was not accepted" | Connect again within 5 minutes; behind a proxy, check `APP_DOMAIN` matches the address bar |
| "Treasury is not configured" | Run `npm run setup` |
| Quotes fail with `USER_NOT_ELIGIBLE` | Finish KYC for that country in Gaian |
| Cannot approve | Sign in with the wallet saved as approver in the uploader's Settings |

## License

MIT
