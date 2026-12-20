// Stellar testnet treasury (PRD fallback: Gaian requires a memo, Fystack's transfer API takes none) and Reflector FX.
import { Asset, Contract, Account, Horizon, Keypair, Networks, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';

// Testnet by default. The overrides exist for the offline test stubs.
const HORIZON = process.env.HORIZON_URL || 'https://horizon-testnet.stellar.org';
const SOROBAN = process.env.SOROBAN_RPC_URL || 'https://soroban-testnet.stellar.org';
const horizon = new Horizon.Server(HORIZON, { allowHttp: HORIZON.startsWith('http://localhost') });
const soroban = new rpc.Server(SOROBAN, { allowHttp: SOROBAN.startsWith('http://localhost') });
export const USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5'; // Circle testnet
export const USDC = new Asset('USDC', USDC_ISSUER);
const REFLECTOR_FX = process.env.REFLECTOR_FX_CONTRACT || 'CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W';

const keypair = () => {
  if (!process.env.STELLAR_SECRET) throw new Error('Treasury is not configured. Run: npm run setup');
  return Keypair.fromSecret(process.env.STELLAR_SECRET);
};

export const address = () => keypair().publicKey();

export async function treasury() {
  const address = keypair().publicKey();
  const acct = await horizon.loadAccount(address);
  const usdc = acct.balances.find((b) => b.asset_code === 'USDC' && b.asset_issuer === USDC_ISSUER);
  const xlm = acct.balances.find((b) => b.asset_type === 'native');
  return { address, balanceUSDC: Number(usdc?.balance || 0), balanceXLM: Number(xlm?.balance || 0), network: 'Stellar testnet' };
}

// Never sign a transaction blind: it must be exactly the payment the order describes.
export function checkOrderTx(tx, order, source) {
  const fail = (why) => { throw new Error('Refused to sign Gaian transaction: ' + why); };
  if (tx.source !== source) fail('wrong source account');
  if (tx.operations.length !== 1) fail('expected exactly one operation');
  const op = tx.operations[0];
  if (op.source && op.source !== source) fail('wrong operation source');
  if (tx.memo.type !== 'text' || Buffer.from(tx.memo.value).toString() !== order.memo) fail('memo mismatch');
  if (op.destination !== order.depositAddress) fail('wrong destination');
  if (op.type === 'payment') {
    if (!op.asset.equals(USDC)) fail('wrong asset');
    if (Number(op.amount) !== Number(order.settlementAmount)) fail('wrong amount');
  } else if (op.type === 'pathPaymentStrictReceive') {
    if (!op.sendAsset.isNative() || !op.destAsset.equals(USDC)) fail('wrong asset');
    if (Number(op.destAmount) !== Number(order.settlementAmount)) fail('wrong amount');
    if (!order.sendMax || Number(op.sendMax) > Number(order.sendMax)) fail('send maximum too high');
  } else fail('unexpected operation ' + op.type);
  if (Number(tx.fee) > 10000) fail('fee too high');
}

export async function payOrder(order) {
  const kp = keypair();
  const tx = TransactionBuilder.fromXDR(order.encodedTransaction, Networks.TESTNET);
  checkOrderTx(tx, order, kp.publicKey());
  tx.sign(kp);
  const hash = Buffer.from(tx.hash()).toString('hex');
  return { hash, submit: () => horizon.submitTransaction(tx) };
}

// Reflector quotes USD per unit of currency; returns currency per USD, or null if the feed lacks it.
export async function midRate(currency) {
  const asset = xdr.ScVal.scvVec([nativeToScVal('Other', { type: 'symbol' }), nativeToScVal(currency, { type: 'symbol' })]);
  const read = async (fn, args = []) => {
    const tx = new TransactionBuilder(new Account(Keypair.random().publicKey(), '0'), { fee: '100', networkPassphrase: Networks.TESTNET })
      .addOperation(new Contract(REFLECTOR_FX).call(fn, ...args)).setTimeout(30).build();
    const r = await soroban.simulateTransaction(tx);
    if (r.error) throw new Error(r.error);
    return scValToNative(r.result.retval);
  };
  try {
    const [price, decimals] = await Promise.all([read('lastprice', [asset]), read('decimals')]);
    return price ? 10 ** Number(decimals) / Number(price.price) : null;
  } catch { return null; }
}
