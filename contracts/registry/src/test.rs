extern crate std;

use super::*;
use demo_oracle::{Asset as OAsset, DemoOracle, DemoOracleClient};
use groth16_verifier::{Groth16Verifier, VerificationKey};
use soroban_sdk::testutils::{Address as _, Ledger};
use soroban_sdk::{symbol_short, Bytes};
use std::string::String;

const VECTORS: &str = include_str!("../../../fixtures/registry_vectors.json");
const TRADER_VECTORS: &str = include_str!("../../../fixtures/trader_id_vectors.json");
// Adresses fixes partagees avec scripts/lib/demo_history.js : A le trader, B le copieur.
const TRADER_A: &str = "GD5ZRXSQJ25WN7RMCCBJ4QMG5O7UOSSWYU4JW65ZEJYRCQUVAWLMDC5H";
const TRADER_B: &str = "GBYIUATSFCBIW3V5CGCEIJ2NWXHNPWCWJHLTR2E23MRHMVRWUENVESXO";
const PERF_VK: &str = include_str!("../../../fixtures/perf/vk.json");
const PERF_PROOF: &str = include_str!("../../../fixtures/perf/proof.json");
const PERF_CLAIM: &str = include_str!("../../../fixtures/perf/claim.json");
const PERF_HISTORY: &str = include_str!("../../../fixtures/perf/history.json");
const INACTIVE_PROOF: &str = include_str!("../../../fixtures/perf_inactive/proof.json");
const INACTIVE_CLAIM: &str = include_str!("../../../fixtures/perf_inactive/claim.json");
const INACTIVE_HISTORY: &str = include_str!("../../../fixtures/perf_inactive/history.json");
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
    proof_from(env, PERF_PROOF)
}

fn proof_from(env: &Env, json: &str) -> Proof {
    let pr: serde_json::Value = serde_json::from_str(json).unwrap();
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
    let assets = vec![
        &env,
        AssetConfig { asset: Asset::Other(symbol_short!("XLM")), shift: 0 },
        AssetConfig { asset: Asset::Other(symbol_short!("BTC")), shift: 0 },
        AssetConfig { asset: Asset::Other(symbol_short!("ETH")), shift: 0 },
    ];
    let verifier_id = env.register(Groth16Verifier, (perf_vk(&env),));
    let reg_id = env.register(Registry, (oracle_id.clone(), assets, EPOCH, verifier_id));
    let trader = Address::from_str(&env, TRADER_A);
    Setup {
        oracle: DemoOracleClient::new(&env, &oracle_id),
        reg: RegistryClient::new(&env, &reg_id),
        trader,
        env,
    }
}

/// Publie les prix par lot de XLM, BTC et ETH dans l'oracle de demo.
fn set_px(s: &Setup, px: &[i128; 3]) {
    let names = [symbol_short!("XLM"), symbol_short!("BTC"), symbol_short!("ETH")];
    let mut v = Vec::new(&s.env);
    for i in 0..3 {
        v.push_back((OAsset::Other(names[i].clone()), px[i]));
    }
    s.oracle.set_prices(&v);
}

fn px_of(env: &Env, v: &serde_json::Value) -> [i128; 3] {
    let _ = env;
    let a = v.as_array().unwrap();
    [jstr(&a[0]).parse().unwrap(), jstr(&a[1]).parse().unwrap(), jstr(&a[2]).parse().unwrap()]
}

fn advance(env: &Env, secs: u64) {
    let t = env.ledger().timestamp();
    env.ledger().set_timestamp(t + secs);
}

#[test]
fn accumulateur_identique_a_circomlib() {
    let s = setup();
    s.reg.register(&s.trader);
    let vectors: serde_json::Value = serde_json::from_str(VECTORS).unwrap();
    assert_eq!(vectors["trader"].as_str().unwrap(), TRADER_A);
    let steps = vectors["steps"].as_array().unwrap();
    let txt = |v: &serde_json::Value| String::from(v.as_str().unwrap());
    for (i, st) in steps.iter().enumerate() {
        let px = px_of(&s.env, &st["prices"]);
        set_px(&s, &px);
        let c = dec_to_u256(&s.env, &txt(&st["commitment"]));
        let acc = s.reg.commit(&s.trader, &c);
        assert_eq!(acc, dec_to_u256(&s.env, &txt(&st["acc"])), "periode {}", i);
        let rec = s.reg.get_commit(&s.trader, &(i as u32)).unwrap();
        assert_eq!(rec.prices, vec![&s.env, px[0], px[1], px[2]]);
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
    set_px(&s, &[1_250_000, 45_000_000, 15_000_000]);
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
    set_px(&s, &[1_250_000, 45_000_000, 15_000_000]);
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
    set_px(&s, &[1_250_000, 45_000_000, 15_000_000]);
    advance(&s.env, EPOCH);
    s.reg.commit(&s.trader, &U256::from_u32(&s.env, 1)); // prix vieux d'exactement une periode : accepte
    advance(&s.env, EPOCH);
    let r = s.reg.try_commit(&s.trader, &U256::from_u32(&s.env, 2)); // deux periodes : refuse
    assert_eq!(r, Err(Ok(Error::StalePrice)));
    set_px(&s, &[1_260_000, 45_000_000, 15_000_000]); // prix republie : accepte
    s.reg.commit(&s.trader, &U256::from_u32(&s.env, 2));
    advance(&s.env, EPOCH + 1);
    let r = s.reg.try_commit(&s.trader, &U256::from_u32(&s.env, 3)); // prix d'une periode + 1 s : refuse
    assert_eq!(r, Err(Ok(Error::StalePrice)));
}

#[test]
fn engagement_hors_du_corps_refuse() {
    let s = setup();
    s.reg.register(&s.trader);
    set_px(&s, &[1_250_000, 45_000_000, 15_000_000]);
    let r = s.reg.try_commit(&s.trader, &fr_modulus(&s.env));
    assert_eq!(r, Err(Ok(Error::NonCanonicalCommitment)));
}

#[test]
fn le_trader_doit_signer() {
    let s = setup();
    s.reg.register(&s.trader);
    set_px(&s, &[1_250_000, 45_000_000, 15_000_000]);
    s.reg.commit(&s.trader, &U256::from_u32(&s.env, 7));
    let auths = s.env.auths();
    assert_eq!(auths.last().unwrap().0, s.trader);
}

#[test]
fn cout_d_un_engagement() {
    let s = setup();
    s.reg.register(&s.trader);
    set_px(&s, &[1_250_000, 45_000_000, 15_000_000]);
    s.env.cost_estimate().budget().reset_default();
    s.reg.commit(&s.trader, &U256::from_u32(&s.env, 7));
    std::println!("instructions CPU par engagement : {}", s.env.cost_estimate().budget().cpu_instruction_cost());
}

/// Rejoue l'historique de demo du jour 4 (16 engagements) pour ce trader.
fn commit_history(s: &Setup, trader: &Address, n: usize) {
    let hist: std::vec::Vec<serde_json::Value> = serde_json::from_str(PERF_HISTORY).unwrap();
    for st in hist.iter().take(n) {
        set_px(&s, &px_of(&s.env, &st["prices"]));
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
        set_px(&s, &[1_250_000, 45_000_000, 15_000_000]);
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
    set_px(&s, &[1_400_000, 45_000_000, 15_000_000]);
    s.reg.commit(&s.trader, &U256::from_u32(&s.env, 5));
    let (capital, rmin, ddmax, sh) = claim_params();
    let r = s.reg.try_verify_claim(&s.trader, &1, &capital, &rmin, &ddmax, &sh, &perf_proof(&s.env));
    assert_eq!(r, Err(Ok(Error::InvalidProof)));
}

#[test]
fn trader_id_identique_aux_scripts() {
    // Meme derivation octet par octet que scripts/lib/chain.js (fixtures/trader_id_vectors.json)
    let s = setup();
    let vectors: std::vec::Vec<serde_json::Value> = serde_json::from_str(TRADER_VECTORS).unwrap();
    for v in vectors.iter() {
        let addr = Address::from_str(&s.env, v["address"].as_str().unwrap());
        let (tid, acc0) = s.reg.trader_seed(&addr);
        assert_eq!(tid, dec_to_u256(&s.env, v["trader_id"].as_str().unwrap()), "trader_id {}", v["address"]);
        assert_eq!(acc0, dec_to_u256(&s.env, v["acc0"].as_str().unwrap()), "acc0 {}", v["address"]);
    }
    // A l'inscription, la chaine part de acc0
    let t = s.reg.register(&s.trader);
    let (_, acc0) = s.reg.trader_seed(&s.trader);
    assert_eq!(t.acc, acc0);
    assert_eq!(t.acc0, acc0);
}

#[test]
fn copieur_aux_memes_engagements_refuse() {
    // B recopie en temps reel exactement les engagements de A, aux memes prix.
    // Avec un depart a 0 commun, sa chaine serait identique et il pourrait rejouer la preuve de A.
    let s = setup();
    let copieur = Address::from_str(&s.env, TRADER_B);
    s.reg.register(&s.trader);
    s.reg.register(&copieur);
    let hist: std::vec::Vec<serde_json::Value> = serde_json::from_str(PERF_HISTORY).unwrap();
    for st in hist.iter() {
        set_px(&s, &px_of(&s.env, &st["prices"]));
        let c = dec_to_u256(&s.env, &jstr(&st["commitment"]));
        s.reg.commit(&s.trader, &c);
        s.reg.commit(&copieur, &c);
        advance(&s.env, EPOCH);
    }
    let a = s.reg.trader(&s.trader).unwrap();
    let b = s.reg.trader(&copieur).unwrap();
    assert_ne!(a.acc, b.acc, "les chaines de A et B doivent differer");
    let (capital, rmin, ddmax, sh) = claim_params();
    let p = perf_proof(&s.env);
    assert_eq!(s.reg.verify_claim(&s.trader, &0, &capital, &rmin, &ddmax, &sh, &p), 0);
    let r = s.reg.try_verify_claim(&copieur, &0, &capital, &rmin, &ddmax, &sh, &p);
    assert_eq!(r, Err(Ok(Error::InvalidProof)));
    assert_eq!(s.reg.trader(&copieur).unwrap().claims, 0);
}

#[test]
fn trois_prix_lus_et_bornes() {
    let s = setup();
    s.reg.register(&s.trader);
    // Un seul actif publie : les deux autres manquent
    s.oracle.set_price(&OAsset::Other(symbol_short!("XLM")), &1_250_000);
    let r = s.reg.try_commit(&s.trader, &U256::from_u32(&s.env, 1));
    assert_eq!(r, Err(Ok(Error::NoPrice)));
    // Prix par lot au-dela de 2^48 : refuse (shift mal regle)
    set_px(&s, &[1_250_000, 1i128 << 48, 15_000_000]);
    let r = s.reg.try_commit(&s.trader, &U256::from_u32(&s.env, 1));
    assert_eq!(r, Err(Ok(Error::PriceOutOfRange)));
    set_px(&s, &[1_250_000, 45_000_000, 15_000_000]);
    s.reg.commit(&s.trader, &U256::from_u32(&s.env, 1));
    let c = s.reg.get_commit(&s.trader, &0).unwrap();
    assert_eq!(c.prices, vec![&s.env, 1_250_000i128, 45_000_000, 15_000_000]);
    assert_eq!(s.reg.assets().len(), 3);
}

#[test]
fn portefeuille_inactif_ne_prouve_aucun_sharpe() {
    // Un trader qui ne prend aucune position (S = Q = 0). Sa preuve valide de
    // « rendement >= 0 %, drawdown <= 0 % » est acceptee sans Sharpe, et refusee des qu'on
    // y lit un Sharpe > 0. Le circuit exige S >= 1 pour tout Sharpe > 0 : aucune preuve
    // « inactif + Sharpe » ne peut meme etre generee (scripts/day4_test.js, cas 15 et 16).
    let s = setup();
    s.reg.register(&s.trader);
    let hist: std::vec::Vec<serde_json::Value> = serde_json::from_str(INACTIVE_HISTORY).unwrap();
    for st in hist.iter() {
        set_px(&s, &px_of(&s.env, &st["prices"]));
        s.reg.commit(&s.trader, &dec_to_u256(&s.env, &jstr(&st["commitment"])));
        advance(&s.env, EPOCH);
    }
    let c: serde_json::Value = serde_json::from_str(INACTIVE_CLAIM).unwrap();
    let capital: u64 = jstr(&c["capital"]).parse().unwrap();
    let rmin: i32 = jstr(&c["rmin_bps"]).parse().unwrap();
    let ddmax: u32 = jstr(&c["ddmax_bps"]).parse().unwrap();
    let p = proof_from(&s.env, INACTIVE_PROOF);
    for k in [1u32, 100, 4095] {
        let r = s.reg.try_verify_claim(&s.trader, &0, &capital, &rmin, &ddmax, &k, &p);
        assert_eq!(r, Err(Ok(Error::InvalidProof)), "Sharpe x100 = {}", k);
    }
    assert_eq!(s.reg.verify_claim(&s.trader, &0, &capital, &rmin, &ddmax, &0, &p), 0);
    let claim = s.reg.get_claim(&s.trader, &0).unwrap();
    assert_eq!(claim.sharpe_x100, 0);
}

#[test]
fn taille_de_lot_appliquee_aux_prix_reflector() {
    // Prix a 14 decimales comme Reflector : le registre les ramene au prix d'un lot.
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(1_000_000);
    let admin = Address::generate(&env);
    let oracle_id = env.register(DemoOracle, (admin, 14u32));
    let assets = vec![
        &env,
        AssetConfig { asset: Asset::Other(symbol_short!("XLM")), shift: 7 },
        AssetConfig { asset: Asset::Other(symbol_short!("BTC")), shift: 11 },
        AssetConfig { asset: Asset::Other(symbol_short!("ETH")), shift: 10 },
    ];
    let verifier_id = env.register(Groth16Verifier, (perf_vk(&env),));
    let reg_id = env.register(Registry, (oracle_id.clone(), assets, EPOCH, verifier_id));
    let oracle = DemoOracleClient::new(&env, &oracle_id);
    let reg = RegistryClient::new(&env, &reg_id);
    let trader = Address::from_str(&env, TRADER_A);
    reg.register(&trader);
    let names = [symbol_short!("XLM"), symbol_short!("BTC"), symbol_short!("ETH")];
    let raw: [i128; 3] = [11_486_470_000_000, 4_574_115_700_000_000_000, 150_471_310_000_000_000];
    let mut v = Vec::new(&env);
    for i in 0..3 {
        v.push_back((OAsset::Other(names[i].clone()), raw[i]));
    }
    oracle.set_prices(&v);
    reg.commit(&trader, &U256::from_u32(&env, 1));
    let c = reg.get_commit(&trader, &0).unwrap();
    // 0,1148647 $ par XLM ; 4,5741157 $ par 0,0001 BTC ; 1,5047131 $ par 0,001 ETH (7 decimales)
    assert_eq!(c.prices, vec![&env, 1_148_647i128, 45_741_157, 15_047_131]);
    // Un shift trop petit ferait depasser 2^48 : refuse
    let assets_bad = vec![
        &env,
        AssetConfig { asset: Asset::Other(symbol_short!("XLM")), shift: 7 },
        AssetConfig { asset: Asset::Other(symbol_short!("BTC")), shift: 0 },
        AssetConfig { asset: Asset::Other(symbol_short!("ETH")), shift: 10 },
    ];
    let verifier2 = env.register(Groth16Verifier, (perf_vk(&env),));
    let reg2 = RegistryClient::new(&env, &env.register(Registry, (oracle_id.clone(), assets_bad, EPOCH, verifier2)));
    reg2.register(&trader);
    assert_eq!(reg2.try_commit(&trader, &U256::from_u32(&env, 1)), Err(Ok(Error::PriceOutOfRange)));
}

#[test]
fn annuaire_des_traders() {
    let s = setup();
    assert_eq!(s.reg.trader_count(), 0);
    let b = Address::from_str(&s.env, TRADER_B);
    s.reg.register(&s.trader);
    s.reg.register(&b);
    assert_eq!(s.reg.trader_count(), 2);
    assert_eq!(s.reg.trader_at(&0), Some(s.trader.clone()));
    assert_eq!(s.reg.trader_at(&1), Some(b));
    assert_eq!(s.reg.trader_at(&2), None);
    // Une inscription refusee n'ajoute rien
    let _ = s.reg.try_register(&s.trader);
    assert_eq!(s.reg.trader_count(), 2);
}
