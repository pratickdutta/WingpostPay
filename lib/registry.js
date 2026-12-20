// Client for the on-chain approval and receipt registry (contract/src/lib.rs).
import { createHash } from 'node:crypto';
import { Contract, Keypair, Networks, TransactionBuilder, nativeToScVal, rpc, scValToNative } from '@stellar/stellar-sdk';

const server = new rpc.Server('https://soroban-testnet.stellar.org');

export const enabled = () => Boolean(process.env.CONTRACT_ID);
const sha = (s) => createHash('sha256').update(s).digest();
export const batchKey = (batchId) => sha(batchId);
// Everything the approver is shown about what gets paid. Only this hash goes on-chain.
export const rowsHash = (payouts) => sha(JSON.stringify(payouts.map((p) => [p.name, p.country, p.qr, p.amount, p.currency, p.usdc])));

const bytes = (b) => nativeToScVal(b, { type: 'bytes' });
const u32 = (n) => nativeToScVal(n, { type: 'u32' });

async function invoke(secret, method, args, read = false) {
  if (!secret) throw new Error('Treasury is not configured. Run: npm run setup');
  const kp = Keypair.fromSecret(secret);
  const tx = new TransactionBuilder(await server.getAccount(kp.publicKey()), { fee: '1000000', networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(process.env.CONTRACT_ID).call(method, ...args)).setTimeout(60).build();
  if (read) {
    const sim = await server.simulateTransaction(tx);
    if (sim.error) throw new Error(`Treasury registry ${method} failed: ${sim.error.split('\n')[0]}`);
    return scValToNative(sim.result.retval);
  }
  const ready = await server.prepareTransaction(tx).catch((e) => { throw new Error(`Treasury registry ${method} refused: ${e.message.split('\n')[0]}`); });
  ready.sign(kp);
  const sent = await server.sendTransaction(ready);
  if (sent.status === 'ERROR') throw new Error(`Treasury registry ${method} was not accepted`);
  const done = await server.pollTransaction(sent.hash, { attempts: 20 });
  if (done.status !== 'SUCCESS') throw new Error(`Treasury registry ${method} did not succeed (${done.status})`);
  return sent.hash;
}

export const get = (id) => invoke(process.env.STELLAR_SECRET, 'get', [bytes(batchKey(id))], true);

// Returns the hash of the approval transaction. Safe to repeat after a half-finished attempt.
export async function approveBatch(b) {
  const id = bytes(batchKey(b.id)), hash = bytes(rowsHash(b.payouts));
  const chain = await get(b.id).catch(() => null);
  // Already approved for these exact rows by an earlier attempt: nothing to write.
  if (chain?.approved && Buffer.from(chain.rows_hash).equals(rowsHash(b.payouts))) return null;
  if (!chain) await invoke(process.env.STELLAR_SECRET, 'create', [id, hash, u32(b.payouts.length)]);
  return invoke(process.env.APPROVER_SECRET, 'approve', [id, hash]);
}

export async function assertApproved(b) {
  const chain = await get(b.id);
  if (!chain.approved || !Buffer.from(chain.rows_hash).equals(rowsHash(b.payouts))) throw new Error('Refused: the batch does not match its on-chain approval');
}

export const record = (batchId, row, txHash) =>
  invoke(process.env.STELLAR_SECRET, 'record', [bytes(batchKey(batchId)), u32(row), bytes(Buffer.from(txHash, 'hex'))]);
