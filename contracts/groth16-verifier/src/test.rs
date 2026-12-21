extern crate std;

use super::*;
use soroban_sdk::Env;
use std::string::String;

const VK_JSON: &str = include_str!("../../../fixtures/vk.json");
const PROOF_JSON: &str = include_str!("../../../fixtures/proof.json");
const PUBLIC_JSON: &str = include_str!("../../../fixtures/public_inputs.json");
// Jour 4 : circuit de performance (5 entrees publiques)
const PERF_VK_JSON: &str = include_str!("../../../fixtures/perf/vk.json");
const PERF_PROOF_JSON: &str = include_str!("../../../fixtures/perf/proof.json");
const PERF_PUBLIC_JSON: &str = include_str!("../../../fixtures/perf/public_inputs.json");

fn hex_to_bytes<const N: usize>(env: &Env, hex: &str) -> BytesN<N> {
    assert_eq!(hex.len(), N * 2, "longueur hex inattendue");
    let mut out = [0u8; N];
    for i in 0..N {
        out[i] = u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).unwrap();
    }
    BytesN::from_array(env, &out)
}

fn dec_to_u256(env: &Env, dec: &str) -> U256 {
    // Conversion decimal -> 32 octets big-endian, sans dependance externe.
    let mut bytes = [0u8; 32];
    for ch in dec.chars() {
        let mut carry = ch.to_digit(10).unwrap();
        for b in bytes.iter_mut().rev() {
            let v = (*b as u32) * 10 + carry;
            *b = (v & 0xff) as u8;
            carry = v >> 8;
        }
        assert_eq!(carry, 0, "valeur trop grande");
    }
    U256::from_be_bytes(env, &Bytes::from_array(env, &bytes))
}

fn load(env: &Env) -> (VerificationKey, Proof, Vec<U256>) {
    load_from(env, VK_JSON, PROOF_JSON, PUBLIC_JSON)
}

fn load_from(env: &Env, vk_json: &str, proof_json: &str, public_json: &str) -> (VerificationKey, Proof, Vec<U256>) {
    let vk: serde_json::Value = serde_json::from_str(vk_json).unwrap();
    let pr: serde_json::Value = serde_json::from_str(proof_json).unwrap();
    let pubs: std::vec::Vec<String> = serde_json::from_str(public_json).unwrap();

    let s = |v: &serde_json::Value| String::from(v.as_str().unwrap());
    let mut ic = Vec::new(env);
    for p in vk["ic"].as_array().unwrap() {
        ic.push_back(hex_to_bytes::<64>(env, &s(p)));
    }
    let key = VerificationKey {
        alpha: hex_to_bytes::<64>(env, &s(&vk["alpha"])),
        beta: hex_to_bytes::<128>(env, &s(&vk["beta"])),
        gamma: hex_to_bytes::<128>(env, &s(&vk["gamma"])),
        delta: hex_to_bytes::<128>(env, &s(&vk["delta"])),
        ic,
    };
    let proof = Proof {
        a: hex_to_bytes::<64>(env, &s(&pr["a"])),
        b: hex_to_bytes::<128>(env, &s(&pr["b"])),
        c: hex_to_bytes::<64>(env, &s(&pr["c"])),
    };
    let mut inputs = Vec::new(env);
    for p in pubs.iter() {
        inputs.push_back(dec_to_u256(env, p));
    }
    (key, proof, inputs)
}

fn setup(env: &Env) -> (Groth16VerifierClient<'_>, Proof, Vec<U256>) {
    let (vk, proof, inputs) = load(env);
    let id = env.register(Groth16Verifier, (vk,));
    (Groth16VerifierClient::new(env, &id), proof, inputs)
}

#[test]
fn preuve_valide_acceptee() {
    let env = Env::default();
    let (client, proof, inputs) = setup(&env);
    assert!(client.verify(&proof, &inputs));
}

#[test]
fn entree_publique_modifiee_refusee() {
    let env = Env::default();
    let (client, proof, inputs) = setup(&env);
    let one = U256::from_u32(&env, 1);
    let mut bad = Vec::new(&env);
    bad.push_back(inputs.get_unchecked(0).add(&one));
    assert!(!client.verify(&proof, &bad));
}

#[test]
fn preuve_modifiee_refusee() {
    let env = Env::default();
    let (client, proof, inputs) = setup(&env);
    let bad = Proof { a: proof.c.clone(), b: proof.b.clone(), c: proof.a.clone() };
    assert!(!client.verify(&bad, &inputs));
}

#[test]
fn mauvais_nombre_entrees_refuse() {
    let env = Env::default();
    let (client, proof, _) = setup(&env);
    let empty: Vec<U256> = Vec::new(&env);
    assert_eq!(client.try_verify(&proof, &empty), Err(Ok(Error::WrongInputCount)));
}

#[test]
fn entree_non_canonique_refusee() {
    let env = Env::default();
    let (client, proof, inputs) = setup(&env);
    // entree + r : meme valeur modulo r, doit etre refusee pour eviter le rejeu
    let r = U256::from_be_bytes(&env, &Bytes::from_array(&env, &FR_MODULUS_BE));
    let mut bad = Vec::new(&env);
    bad.push_back(inputs.get_unchecked(0).add(&r));
    assert_eq!(client.try_verify(&proof, &bad), Err(Ok(Error::NonCanonicalInput)));
}

#[test]
fn cout_de_verification() {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let (client, proof, inputs) = setup(&env);
    env.cost_estimate().budget().reset_default();
    assert!(client.verify(&proof, &inputs));
    std::println!("CPU instructions : {}", env.cost_estimate().budget().cpu_instruction_cost());
}

#[test]
fn preuve_de_performance_acceptee() {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let (vk, proof, inputs) = load_from(&env, PERF_VK_JSON, PERF_PROOF_JSON, PERF_PUBLIC_JSON);
    assert_eq!(inputs.len(), 6);
    let id = env.register(Groth16Verifier, (vk,));
    let client = Groth16VerifierClient::new(&env, &id);
    env.cost_estimate().budget().reset_default();
    assert!(client.verify(&proof, &inputs));
    std::println!("CPU instructions (performance) : {}", env.cost_estimate().budget().cpu_instruction_cost());

    // Rendement declare plus haut d'un point de base : refuse
    let mut bad = inputs.clone();
    bad.set(3, inputs.get_unchecked(3).add(&U256::from_u32(&env, 1)));
    assert!(!client.verify(&proof, &bad));
}
