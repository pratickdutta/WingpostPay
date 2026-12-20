// Wallet sign-in: a SEP-10 challenge signed by the wallet. The server never sees a secret key.
import { createHash, randomBytes } from 'node:crypto';
import { Keypair, Networks, StrKey, TransactionBuilder, WebAuth } from '@stellar/stellar-sdk';

export const CHALLENGE_SECONDS = 300;
export const SESSION_SECONDS = 8 * 3600;
const sha = (s) => createHash('sha256').update(s).digest('hex');
export const isAddress = (a) => typeof a === 'string' && StrKey.isValidEd25519PublicKey(a);

export function createAuth(db, secret) {
  db.exec(`CREATE TABLE IF NOT EXISTS user (address TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', approver TEXT NOT NULL DEFAULT '', created TEXT, seen TEXT);
    CREATE TABLE IF NOT EXISTS session (id TEXT PRIMARY KEY, address TEXT, expires INTEGER);
    CREATE TABLE IF NOT EXISTS challenge (hash TEXT PRIMARY KEY, expires INTEGER)`);
  // Signs challenges only; it holds no funds.
  const server = Keypair.fromRawEd25519Seed(createHash('sha256').update('wingpostpay-sep10:' + secret).digest());
  const hashOf = (xdr) => TransactionBuilder.fromXDR(xdr, Networks.TESTNET).hash();
  const hex = (xdr) => Buffer.from(hashOf(xdr)).toString('hex');
  const user = (address) => db.prepare('SELECT address, name, approver, created FROM user WHERE address=?').get(address);

  return {
    user,
    challenge(address, domain) {
      db.prepare('DELETE FROM challenge WHERE expires < ?').run(Date.now());
      const transaction = WebAuth.buildChallengeTx(server, address, domain, CHALLENGE_SECONDS, Networks.TESTNET, domain);
      db.prepare('INSERT INTO challenge VALUES (?,?)').run(hex(transaction), Date.now() + CHALLENGE_SECONDS * 1000);
      return { transaction, networkPassphrase: Networks.TESTNET };
    },
    // Returns { token, user, isNew }, or null if the signature, expiry or one-time use fails.
    verify(signed, domain) {
      let address, hash;
      try {
        ({ clientAccountID: address } = WebAuth.readChallengeTx(signed, server.publicKey(), Networks.TESTNET, domain, domain));
        WebAuth.verifyChallengeTxSigners(signed, server.publicKey(), Networks.TESTNET, [address], domain, domain);
        hash = hex(signed);
      } catch { return null; }
      // Deleting is the replay guard: a challenge can be spent once.
      if (!db.prepare('DELETE FROM challenge WHERE hash=? AND expires > ?').run(hash, Date.now()).changes) return null;
      const now = new Date().toISOString();
      const isNew = db.prepare('INSERT OR IGNORE INTO user (address, created) VALUES (?,?)').run(address, now).changes === 1;
      db.prepare('UPDATE user SET seen=? WHERE address=?').run(now, address);
      db.prepare('DELETE FROM session WHERE expires < ?').run(Date.now());
      const token = randomBytes(32).toString('base64url');
      db.prepare('INSERT INTO session VALUES (?,?,?)').run(sha(token), address, Date.now() + SESSION_SECONDS * 1000);
      return { token, user: user(address), isNew };
    },
    session(token) {
      const s = token && db.prepare('SELECT address FROM session WHERE id=? AND expires > ?').get(sha(token), Date.now());
      return s ? user(s.address) : null;
    },
    logout(token) { if (token) db.prepare('DELETE FROM session WHERE id=?').run(sha(token)); },
    update(address, name, approver) { db.prepare('UPDATE user SET name=?, approver=? WHERE address=?').run(name, approver, address); return user(address); },
  };
}
