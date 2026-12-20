extern crate std;

use super::*;
use demo_oracle::{Asset as OAsset, DemoOracle, DemoOracleClient};
use soroban_sdk::testutils::{Address as _, Ledger};
use soroban_sdk::{symbol_short, Bytes};
use std::string::String;

const VECTORS: &str = include_str!("../../../fixtures/registry_vectors.json");
const EPOCH: u64 = 10;

fn dec_to_u256(env: &Env, dec: &str) -> U256 {
    let mut bytes = [0u8; 32];
    for ch in dec.chars() {
        let mut carry = ch.to_digit(10).unwrap();
        for b in bytes.iter_mut().rev() {
            let v = (*b as u32) * 10 + carry;
            *b = (v & 0xff) as u8;
            carry = v >> 8;
        }
        assert_eq!(carry, 0);
    }
    U256::from_be_bytes(env, &Bytes::from_array(env, &bytes))
}

struct Setup<'a> {
    env: Env,
    oracle: DemoOracleClient<'a>,
    reg: RegistryClient<'a>,
    trader: Address,
}

fn setup<'a>() -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(1_000_000);
    let admin = Address::generate(&env);
    let oracle_id = env.register(DemoOracle, (admin, 7u32));
    let asset = Asset::Other(symbol_short!("XLM"));
    let reg_id = env.register(Registry, (oracle_id.clone(), asset, EPOCH));
    let trader = Address::generate(&env);
    Setup {
        oracle: DemoOracleClient::new(&env, &oracle_id),
        reg: RegistryClient::new(&env, &reg_id),
        trader,
        env,
    }
}

fn xlm() -> OAsset {
    OAsset::Other(symbol_short!("XLM"))
}

fn advance(env: &Env, secs: u64) {
    let t = env.ledger().timestamp();
    env.ledger().set_timestamp(t + secs);
}

#[test]
fn accumulateur_identique_a_circomlib() {
    let s = setup();
    s.reg.register(&s.trader);
    let steps: std::vec::Vec<serde_json::Value> = serde_json::from_str(VECTORS).unwrap();
    let txt = |v: &serde_json::Value| String::from(v.as_str().unwrap());
    for (i, st) in steps.iter().enumerate() {
        let price: i128 = txt(&st["price"]).parse().unwrap();
        s.oracle.set_price(&xlm(), &price);
        let c = dec_to_u256(&s.env, &txt(&st["commitment"]));
        let acc = s.reg.commit(&s.trader, &c);
        assert_eq!(acc, dec_to_u256(&s.env, &txt(&st["acc"])), "periode {}", i);
        let rec = s.reg.get_commit(&s.trader, &(i as u32)).unwrap();
        assert_eq!(rec.price, price);
        assert_eq!(rec.commitment, c);
        advance(&s.env, EPOCH);
    }
    let t = s.reg.trader(&s.trader).unwrap();
    assert_eq!(t.count, steps.len() as u32);
    assert_eq!(t.acc, dec_to_u256(&s.env, &txt(&steps.last().unwrap()["acc"])));
}

#[test]
fn un_seul_engagement_par_periode() {
    let s = setup();
    s.reg.register(&s.trader);
    s.oracle.set_price(&xlm(), &1_250_000);
    s.reg.commit(&s.trader, &U256::from_u32(&s.env, 1));
    advance(&s.env, EPOCH - 1);
    let r = s.reg.try_commit(&s.trader, &U256::from_u32(&s.env, 2));
    assert_eq!(r, Err(Ok(Error::EpochAlreadyCommitted)));
    advance(&s.env, 1);
    s.reg.commit(&s.trader, &U256::from_u32(&s.env, 2));
    assert_eq!(s.reg.trader(&s.trader).unwrap().count, 2);
}

#[test]
fn inscription_obligatoire_et_unique() {
    let s = setup();
    s.oracle.set_price(&xlm(), &1_250_000);
    let r = s.reg.try_commit(&s.trader, &U256::from_u32(&s.env, 1));
    assert_eq!(r, Err(Ok(Error::NotRegistered)));
    s.reg.register(&s.trader);
    assert_eq!(s.reg.try_register(&s.trader), Err(Ok(Error::AlreadyRegistered)));
}

#[test]
fn prix_absent_ou_perime_refuse() {
    let s = setup();
    s.reg.register(&s.trader);
    let r = s.reg.try_commit(&s.trader, &U256::from_u32(&s.env, 1));
    assert_eq!(r, Err(Ok(Error::NoPrice)));
    s.oracle.set_price(&xlm(), &1_250_000);
    advance(&s.env, EPOCH + 1);
    let r = s.reg.try_commit(&s.trader, &U256::from_u32(&s.env, 1));
    assert_eq!(r, Err(Ok(Error::StalePrice)));
}

#[test]
fn engagement_hors_du_corps_refuse() {
    let s = setup();
    s.reg.register(&s.trader);
    s.oracle.set_price(&xlm(), &1_250_000);
    let r = s.reg.try_commit(&s.trader, &fr_modulus(&s.env));
    assert_eq!(r, Err(Ok(Error::NonCanonicalCommitment)));
}

#[test]
fn le_trader_doit_signer() {
    let s = setup();
    s.reg.register(&s.trader);
    s.oracle.set_price(&xlm(), &1_250_000);
    s.reg.commit(&s.trader, &U256::from_u32(&s.env, 7));
    let auths = s.env.auths();
    assert_eq!(auths.last().unwrap().0, s.trader);
}

#[test]
fn cout_d_un_engagement() {
    let s = setup();
    s.reg.register(&s.trader);
    s.oracle.set_price(&xlm(), &1_250_000);
    s.env.cost_estimate().budget().reset_default();
    s.reg.commit(&s.trader, &U256::from_u32(&s.env, 7));
    std::println!("instructions CPU par engagement : {}", s.env.cost_estimate().budget().cpu_instruction_cost());
}
