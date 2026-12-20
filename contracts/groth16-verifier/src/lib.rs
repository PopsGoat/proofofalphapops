#![no_std]
//! ProofOfAlpha - jour 2 : verificateur Groth16 sur la courbe BN254.
//!
//! La cle de verification (produite par snarkjs) est fixee au deploiement
//! dans le constructeur, puis `verify` controle une preuve et ses entrees
//! publiques avec les fonctions BN254 natives de Stellar (Protocol 25+).
//!
//! Equation verifiee :
//!   e(-A, B) * e(alpha, beta) * e(vk_x, gamma) * e(C, delta) == 1
//! avec vk_x = IC[0] + somme(entree_i * IC[i+1]).

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype,
    crypto::bn254::{Bn254Fr, Bn254G1Affine, Bn254G2Affine},
    vec, Bytes, BytesN, Env, Vec, U256,
};

/// Ordre du groupe BN254 (modulo des entrees publiques), en big-endian.
const FR_MODULUS_BE: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d,
    0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00, 0x00, 0x01,
];

/// Cle de verification Groth16. Points G1 sur 64 octets (x || y),
/// points G2 sur 128 octets (x_c1 || x_c0 || y_c1 || y_c0), big-endian.
#[contracttype]
#[derive(Clone)]
pub struct VerificationKey {
    pub alpha: BytesN<64>,
    pub beta: BytesN<128>,
    pub gamma: BytesN<128>,
    pub delta: BytesN<128>,
    pub ic: Vec<BytesN<64>>,
}

/// Preuve Groth16 : A et C dans G1, B dans G2.
#[contracttype]
#[derive(Clone)]
pub struct Proof {
    pub a: BytesN<64>,
    pub b: BytesN<128>,
    pub c: BytesN<64>,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// Le nombre d'entrees publiques ne correspond pas a la cle.
    WrongInputCount = 1,
    /// Une entree publique n'est pas dans [0, r), ce qui permettrait de rejouer la preuve.
    NonCanonicalInput = 2,
}

#[contracttype]
enum DataKey {
    Vk,
}

#[contract]
pub struct Groth16Verifier;

#[contractimpl]
impl Groth16Verifier {
    /// Fixe la cle de verification une fois pour toutes au deploiement.
    pub fn __constructor(env: Env, vk: VerificationKey) {
        env.storage().instance().set(&DataKey::Vk, &vk);
    }

    /// Renvoie true si la preuve est valide pour ces entrees publiques.
    pub fn verify(env: Env, proof: Proof, public_inputs: Vec<U256>) -> Result<bool, Error> {
        let vk: VerificationKey = env.storage().instance().get(&DataKey::Vk).unwrap();
        if public_inputs.len() + 1 != vk.ic.len() {
            return Err(Error::WrongInputCount);
        }

        let bn254 = env.crypto().bn254();
        let modulus = U256::from_be_bytes(&env, &Bytes::from_array(&env, &FR_MODULUS_BE));

        // vk_x = IC[0] + somme(entree_i * IC[i+1])
        let mut vk_x = Bn254G1Affine::from_bytes(vk.ic.get_unchecked(0));
        for i in 0..public_inputs.len() {
            let input = public_inputs.get_unchecked(i);
            if input >= modulus {
                return Err(Error::NonCanonicalInput);
            }
            let point = Bn254G1Affine::from_bytes(vk.ic.get_unchecked(i + 1));
            let term = bn254.g1_mul(&point, &Bn254Fr::from(input));
            vk_x = bn254.g1_add(&vk_x, &term);
        }

        let neg_a = -Bn254G1Affine::from_bytes(proof.a);
        let g1 = vec![
            &env,
            neg_a,
            Bn254G1Affine::from_bytes(vk.alpha),
            vk_x,
            Bn254G1Affine::from_bytes(proof.c),
        ];
        let g2 = vec![
            &env,
            Bn254G2Affine::from_bytes(proof.b),
            Bn254G2Affine::from_bytes(vk.beta),
            Bn254G2Affine::from_bytes(vk.gamma),
            Bn254G2Affine::from_bytes(vk.delta),
        ];
        Ok(bn254.pairing_check(g1, g2))
    }
}

#[cfg(test)]
mod test;
