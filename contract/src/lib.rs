//! WingpostPay approval and receipt registry.
//!
//! The payment itself is a plain Stellar payment (Gaian matches it by memo), so this contract
//! does not move money. It records, on-chain and tamper-proof, that a second party approved an
//! exact batch before it ran, and that each row was paid at most once.
#![no_std]
use soroban_sdk::{contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    SameSigner = 1,
    BatchExists = 2,
    NoSuchBatch = 3,
    NotApproved = 4,
    AlreadyApproved = 5,
    BadRow = 6,
    AlreadyPaid = 7,
}

#[contracttype]
pub enum Key {
    Operator,
    Approver,
    Batch(BytesN<32>),
    Receipt(BytesN<32>, u32),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Batch {
    /// SHA-256 of the payout rows. Names and QR codes never go on-chain.
    pub rows_hash: BytesN<32>,
    pub rows: u32,
    pub approved: bool,
}

#[contractevent]
pub struct Approved {
    #[topic]
    pub id: BytesN<32>,
    pub rows_hash: BytesN<32>,
}

#[contractevent]
pub struct Paid {
    #[topic]
    pub id: BytesN<32>,
    pub row: u32,
    pub tx: BytesN<32>,
}

const DAY: u32 = 17_280; // ledgers
const KEEP: u32 = 120 * DAY;

fn signer(env: &Env, key: Key) {
    let who: Address = env.storage().instance().get(&key).unwrap();
    who.require_auth();
    env.storage().instance().extend_ttl(30 * DAY, KEEP);
}

fn batch(env: &Env, id: &BytesN<32>) -> Result<Batch, Error> {
    env.storage().persistent().get(&Key::Batch(id.clone())).ok_or(Error::NoSuchBatch)
}

fn put<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key, value: &V) {
    env.storage().persistent().set(key, value);
    env.storage().persistent().extend_ttl(key, 30 * DAY, KEEP);
}

#[contract]
pub struct Registry;

#[contractimpl]
impl Registry {
    /// Both signers are fixed at deploy time, so an operator cannot pick their own approver.
    pub fn __constructor(env: Env, operator: Address, approver: Address) -> Result<(), Error> {
        if operator == approver {
            return Err(Error::SameSigner);
        }
        env.storage().instance().set(&Key::Operator, &operator);
        env.storage().instance().set(&Key::Approver, &approver);
        Ok(())
    }

    /// Operator opens a batch.
    pub fn create(env: Env, id: BytesN<32>, rows_hash: BytesN<32>, rows: u32) -> Result<(), Error> {
        signer(&env, Key::Operator);
        let key = Key::Batch(id);
        if env.storage().persistent().has(&key) {
            return Err(Error::BatchExists);
        }
        if rows == 0 {
            return Err(Error::BadRow);
        }
        put(&env, &key, &Batch { rows_hash, rows, approved: false });
        Ok(())
    }

    /// Approver accepts exactly the rows they were shown.
    pub fn approve(env: Env, id: BytesN<32>, rows_hash: BytesN<32>) -> Result<(), Error> {
        signer(&env, Key::Approver);
        let mut b = batch(&env, &id)?;
        if b.approved {
            return Err(Error::AlreadyApproved);
        }
        if b.rows_hash != rows_hash {
            return Err(Error::NotApproved);
        }
        b.approved = true;
        put(&env, &Key::Batch(id.clone()), &b);
        Approved { id, rows_hash }.publish(&env);
        Ok(())
    }

    /// Operator records the payment transaction of one row, once.
    pub fn record(env: Env, id: BytesN<32>, row: u32, tx: BytesN<32>) -> Result<(), Error> {
        signer(&env, Key::Operator);
        let b = batch(&env, &id)?;
        if !b.approved {
            return Err(Error::NotApproved);
        }
        if row >= b.rows {
            return Err(Error::BadRow);
        }
        let key = Key::Receipt(id.clone(), row);
        if env.storage().persistent().has(&key) {
            return Err(Error::AlreadyPaid);
        }
        put(&env, &key, &tx);
        Paid { id, row, tx }.publish(&env);
        Ok(())
    }

    pub fn get(env: Env, id: BytesN<32>) -> Result<Batch, Error> {
        batch(&env, &id)
    }

    pub fn receipt(env: Env, id: BytesN<32>, row: u32) -> Option<BytesN<32>> {
        env.storage().persistent().get(&Key::Receipt(id, row))
    }
}

#[cfg(test)]
mod test;
