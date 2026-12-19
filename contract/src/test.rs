use super::*;
use soroban_sdk::testutils::Address as _;

fn setup(env: &Env) -> RegistryClient<'_> {
    env.mock_all_auths();
    let id = env.register(Registry, (Address::generate(env), Address::generate(env)));
    RegistryClient::new(env, &id)
}

#[test]
fn approval_gates_payment_and_each_row_pays_once() {
    let env = Env::default();
    let c = setup(&env);
    let (id, hash, tx) = (BytesN::from_array(&env, &[1; 32]), BytesN::from_array(&env, &[2; 32]), BytesN::from_array(&env, &[3; 32]));
    c.create(&id, &hash, &2);
    assert_eq!(c.try_create(&id, &hash, &2), Err(Ok(Error::BatchExists)));
    assert_eq!(c.try_record(&id, &0, &tx), Err(Ok(Error::NotApproved)));
    assert_eq!(c.try_approve(&id, &tx), Err(Ok(Error::NotApproved))); // different rows
    c.approve(&id, &hash);
    assert_eq!(c.try_approve(&id, &hash), Err(Ok(Error::AlreadyApproved)));
    c.record(&id, &0, &tx);
    assert_eq!(c.try_record(&id, &0, &tx), Err(Ok(Error::AlreadyPaid)));
    assert_eq!(c.try_record(&id, &2, &tx), Err(Ok(Error::BadRow)));
    assert_eq!(c.receipt(&id, &0), Some(tx));
    assert_eq!(c.receipt(&id, &1), None);
}

#[test]
#[should_panic]
fn operator_cannot_be_approver() {
    let env = Env::default();
    let who = Address::generate(&env);
    env.register(Registry, (who.clone(), who));
}

#[test]
#[should_panic]
fn unsigned_calls_are_refused() {
    let env = Env::default();
    let id = env.register(Registry, (Address::generate(&env), Address::generate(&env)));
    RegistryClient::new(&env, &id).create(&BytesN::from_array(&env, &[1; 32]), &BytesN::from_array(&env, &[2; 32]), &1);
}
