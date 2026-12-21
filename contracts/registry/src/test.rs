extern crate std;

use super::*;
use demo_oracle::{Asset as OAsset, DemoOracle, DemoOracleClient};
use groth16_verifier::{Groth16Verifier, VerificationKey};
use soroban_sdk::testutils::{Address as _, Ledger};
use soroban_sdk::{symbol_short, Bytes};
use std::string::String;

const VECTORS: &str = include_str!("../../../fixtures/registry_vectors.json");
const PERF_VK: &str = include_str!("../../../fixtures/perf/vk.json");
const PERF_PROOF: &str = include_str!("../../../fixtures/perf/proof.json");
const PERF_CLAIM: &str = include_str!("../../../fixtures/perf/claim.json");
const PERF_HISTORY: &str = include_str!("../../../fixtures/perf/history.json");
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

fn hex_to_bytes<const N: usize>(env: &Env, hex: &str) -> BytesN<N> {
    let mut out = [0u8; N];
    for i in 0..N {
        out[i] = u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).unwrap();
    }
    BytesN::from_array(env, &out)
}

fn jstr(v: &serde_json::Value) -> String {
    String::from(v.as_str().unwrap())
}

fn perf_vk(env: &Env) -> VerificationKey {
    let vk: serde_json::Value = serde_json::from_str(PERF_VK).unwrap();
    let mut ic = Vec::new(env);
    for p in vk["ic"].as_array().unwrap() {
        ic.push_back(hex_to_bytes::<64>(env, &jstr(p)));
    }
    VerificationKey {
        alpha: hex_to_bytes::<64>(env, &jstr(&vk["alpha"])),
        beta: hex_to_bytes::<128>(env, &jstr(&vk["beta"])),
        gamma: hex_to_bytes::<128>(env, &jstr(&vk["gamma"])),
        delta: hex_to_bytes::<128>(env, &jstr(&vk["delta"])),
        ic,
    }
}

fn perf_proof(env: &Env) -> Proof {
    let pr: serde_json::Value = serde_json::from_str(PERF_PROOF).unwrap();
    Proof {
        a: hex_to_bytes::<64>(env, &jstr(&pr["a"])),
        b: hex_to_bytes::<128>(env, &jstr(&pr["b"])),
        c: hex_to_bytes::<64>(env, &jstr(&pr["c"])),
    }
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
    let verifier_id = env.register(Groth16Verifier, (perf_vk(&env),));
    let reg_id = env.register(Registry, (oracle_id.clone(), asset, EPOCH, verifier_id));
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
    advance(&s.env, 2 * EPOCH);
    s.reg.commit(&s.trader, &U256::from_u32(&s.env, 1)); // encore accepte a 2 periodes
    advance(&s.env, EPOCH + 1);
    let r = s.reg.try_commit(&s.trader, &U256::from_u32(&s.env, 2));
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

/// Rejoue l'historique de demo du jour 4 (16 engagements) pour ce trader.
fn commit_history(s: &Setup, trader: &Address, n: usize) {
    let hist: std::vec::Vec<serde_json::Value> = serde_json::from_str(PERF_HISTORY).unwrap();
    for st in hist.iter().take(n) {
        let price: i128 = jstr(&st["price"]).parse().unwrap();
        s.oracle.set_price(&xlm(), &price);
        s.reg.commit(trader, &dec_to_u256(&s.env, &jstr(&st["commitment"])));
        advance(&s.env, EPOCH);
    }
}

fn claim_params() -> (u64, i32, u32, u32) {
    let c: serde_json::Value = serde_json::from_str(PERF_CLAIM).unwrap();
    (
        jstr(&c["capital"]).parse().unwrap(),
        jstr(&c["rmin_bps"]).parse().unwrap(),
        jstr(&c["ddmax_bps"]).parse().unwrap(),
        jstr(&c["sharpe_x100"]).parse().unwrap(),
    )
}

#[test]
fn declaration_vraie_verifiee_et_enregistree() {
    let s = setup();
    s.reg.register(&s.trader);
    commit_history(&s, &s.trader, 16);
    let (capital, rmin, ddmax, sh) = claim_params();
    s.env.cost_estimate().budget().reset_default();
    let idx = s.reg.verify_claim(&s.trader, &0, &capital, &rmin, &ddmax, &sh, &perf_proof(&s.env));
    std::println!("instructions CPU pour verify_claim : {}", s.env.cost_estimate().budget().cpu_instruction_cost());
    assert_eq!(idx, 0);
    let c = s.reg.get_claim(&s.trader, &0).unwrap();
    assert_eq!((c.from, c.to, c.capital, c.rmin_bps, c.ddmax_bps, c.sharpe_x100), (0, 15, capital, rmin, ddmax, sh));
    assert_eq!(s.reg.trader(&s.trader).unwrap().claims, 1);
}

#[test]
fn declaration_exageree_refusee() {
    let s = setup();
    s.reg.register(&s.trader);
    commit_history(&s, &s.trader, 16);
    let (capital, rmin, ddmax, sh) = claim_params();
    let p = perf_proof(&s.env);
    assert_eq!(s.reg.try_verify_claim(&s.trader, &0, &capital, &(rmin + 1), &ddmax, &sh, &p), Err(Ok(Error::InvalidProof)));
    assert_eq!(s.reg.try_verify_claim(&s.trader, &0, &capital, &rmin, &(ddmax - 1), &sh, &p), Err(Ok(Error::InvalidProof)));
    assert_eq!(s.reg.try_verify_claim(&s.trader, &0, &capital, &rmin, &ddmax, &(sh + 1), &p), Err(Ok(Error::InvalidProof)));
    assert_eq!(s.reg.try_verify_claim(&s.trader, &0, &(capital - 1), &rmin, &ddmax, &sh, &p), Err(Ok(Error::InvalidProof)));
    assert_eq!(s.reg.try_verify_claim(&s.trader, &0, &capital, &-10001, &ddmax, &sh, &p), Err(Ok(Error::BadThresholds)));
    assert_eq!(s.reg.try_verify_claim(&s.trader, &0, &capital, &rmin, &ddmax, &4096, &p), Err(Ok(Error::BadThresholds)));
    assert_eq!(s.reg.trader(&s.trader).unwrap().claims, 0);
}

#[test]
fn fenetre_incomplete_refusee() {
    let s = setup();
    s.reg.register(&s.trader);
    commit_history(&s, &s.trader, 15);
    let (capital, rmin, ddmax, sh) = claim_params();
    let r = s.reg.try_verify_claim(&s.trader, &0, &capital, &rmin, &ddmax, &sh, &perf_proof(&s.env));
    assert_eq!(r, Err(Ok(Error::WindowNotCommitted)));
}

#[test]
fn preuve_d_un_autre_trader_refusee() {
    // Un second trader avec un autre historique ne peut pas reutiliser la preuve.
    let s = setup();
    s.reg.register(&s.trader);
    commit_history(&s, &s.trader, 16);
    let copieur = Address::generate(&s.env);
    s.reg.register(&copieur);
    for i in 0..16u32 {
        s.oracle.set_price(&xlm(), &1_250_000);
        s.reg.commit(&copieur, &U256::from_u32(&s.env, 1000 + i));
        advance(&s.env, EPOCH);
    }
    let (capital, rmin, ddmax, sh) = claim_params();
    let r = s.reg.try_verify_claim(&copieur, &0, &capital, &rmin, &ddmax, &sh, &perf_proof(&s.env));
    assert_eq!(r, Err(Ok(Error::InvalidProof)));
}

#[test]
fn fenetre_decalee_refusee() {
    let s = setup();
    s.reg.register(&s.trader);
    commit_history(&s, &s.trader, 16);
    s.oracle.set_price(&xlm(), &1_400_000);
    s.reg.commit(&s.trader, &U256::from_u32(&s.env, 5));
    let (capital, rmin, ddmax, sh) = claim_params();
    let r = s.reg.try_verify_claim(&s.trader, &1, &capital, &rmin, &ddmax, &sh, &perf_proof(&s.env));
    assert_eq!(r, Err(Ok(Error::InvalidProof)));
}
