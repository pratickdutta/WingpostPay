// One-time setup: creates the testnet treasury and the Gaian organisation user, and writes them into .env.
import { appendFileSync, existsSync, copyFileSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Horizon, Keypair, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';

if (!existsSync('.env')) copyFileSync('.env.example', '.env');
process.loadEnvFile('.env');
const add = (k, v) => { if (!process.env[k]) { appendFileSync('.env', `\n${k}=${v}`); process.env[k] = v; console.log('added', k); } };

add('SESSION_SECRET', randomBytes(32).toString('hex'));
add('STELLAR_SECRET', Keypair.random().secret());
const kp = Keypair.fromSecret(process.env.STELLAR_SECRET);
const horizon = new Horizon.Server('https://horizon-testnet.stellar.org');
let acct = await horizon.loadAccount(kp.publicKey()).catch(() => null);
if (!acct) {
  await fetch('https://friendbot.stellar.org?addr=' + kp.publicKey()).then((r) => { if (!r.ok) throw new Error('Friendbot failed'); });
  acct = await horizon.loadAccount(kp.publicKey());
}
const { USDC } = await import('./lib/stellar.js');
if (!acct.balances.some((b) => b.asset_code === 'USDC')) {
  const tx = new TransactionBuilder(acct, { fee: '1000', networkPassphrase: Networks.TESTNET }).addOperation(Operation.changeTrust({ asset: USDC })).setTimeout(60).build();
  tx.sign(kp);
  await horizon.submitTransaction(tx);
}
console.log('Treasury:', kp.publicKey(), '\nFund it with testnet USDC at https://faucet.circle.com (Stellar testnet), or set SOURCE_ASSET=XLM.');

if (process.env.GAIAN_API_KEY && process.env.GAIAN_API_SECRET) {
  const gaian = await import('./lib/gaian.js');
  if (!process.env.GAIAN_USER_ID) add('GAIAN_USER_ID', (await gaian.createUser()).userId);
  await gaian.kycUrl(process.env.GAIAN_USER_ID).then((d) => console.log('Complete KYC here:', d.url), (e) => console.log(e.message));
} else if (!readFileSync('.env', 'utf8').includes('GAIAN_API_KEY=g')) console.log('Add GAIAN_API_KEY and GAIAN_API_SECRET to .env, then run setup again.');
