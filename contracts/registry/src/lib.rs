#![no_std]
//! ProofOfAlpha - jour 3 : registre des engagements.
//!
//! Chaque trader inscrit envoie, une fois par periode, l'engagement de sa
//! position c_t = Poseidon(position_t, sel_t), calcule hors chaine. Le contrat :
//!   1. refuse plus d'un engagement par periode et tout retour en arriere ;
//!   2. lit lui-meme le prix chez l'oracle (interface SEP-40, comme Reflector) ;
//!   3. met a jour l'accumulateur acc_t = Poseidon(acc_{t-1}, c_t, prix_t).
//! L'historique ne peut donc plus etre reecrit, et le trader ne choisit pas ses prix.
//! Le circuit du jour 4 recalculera la meme chaine a partir des positions secretes.

use soroban_poseidon::poseidon_hash;
use soroban_sdk::{
    bytesn, contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    crypto::bn254::Bn254Fr, vec, Address, Env, Symbol, U256,
};

#[cfg(test)]
mod test;

/// Actif cote SEP-40 (meme forme que Reflector).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

/// Prix SEP-40.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// Les deux fonctions SEP-40 dont le registre a besoin.
#[contractclient(name = "OracleClient")]
#[allow(dead_code)]
pub trait Sep40 {
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    fn decimals(env: Env) -> u32;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyRegistered = 1,
    NotRegistered = 2,
    /// Un engagement a deja ete envoye pour cette periode.
    EpochAlreadyCommitted = 3,
    /// L'engagement n'est pas un element du corps BN254.
    NonCanonicalCommitment = 4,
    /// L'oracle n'a pas de prix, ou un prix nul ou negatif.
    NoPrice = 5,
    /// Le prix de l'oracle date de plus d'une periode.
    StalePrice = 6,
}

/// Etat public d'un trader.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Trader {
    /// Date d'inscription : la periode 0 commence ici.
    pub start: u64,
    /// Nombre d'engagements envoyes.
    pub count: u32,
    /// Derniere periode engagee (sans objet tant que count = 0).
    pub last_epoch: u64,
    /// Accumulateur apres le dernier engagement (0 au depart).
    pub acc: U256,
}

/// Un engagement enregistre, avec le prix lu par le contrat.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Commit {
    pub epoch: u64,
    pub commitment: U256,
    pub price: i128,
    pub price_time: u64,
    /// Accumulateur apres cet engagement.
    pub acc: U256,
}

#[contracttype]
enum DataKey {
    Oracle,
    Asset,
    EpochSecs,
    Trader(Address),
    Commit(Address, u32),
}

#[contractevent(topics = ["registered"])]
pub struct Registered {
    #[topic]
    pub trader: Address,
    pub start: u64,
}

#[contractevent(topics = ["committed"])]
pub struct Committed {
    #[topic]
    pub trader: Address,
    pub index: u32,
    pub epoch: u64,
    pub commitment: U256,
    pub price: i128,
    pub acc: U256,
}

const DAY_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_LEDGERS;
const TTL_EXTEND: u32 = 120 * DAY_LEDGERS;

fn fr_modulus(env: &Env) -> U256 {
    U256::from_be_bytes(
        env,
        &bytesn!(env, 0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001).into(),
    )
}

#[contract]
pub struct Registry;

#[contractimpl]
impl Registry {
    /// `epoch_secs` : duree d'une periode en secondes (par exemple 3600 en vrai, 10 en demo).
    pub fn __constructor(env: Env, oracle: Address, asset: Asset, epoch_secs: u64) {
        if epoch_secs == 0 {
            panic!("periode nulle");
        }
        let st = env.storage().instance();
        st.set(&DataKey::Oracle, &oracle);
        st.set(&DataKey::Asset, &asset);
        st.set(&DataKey::EpochSecs, &epoch_secs);
    }

    /// Inscrit le trader. Sa periode 0 commence maintenant.
    pub fn register(env: Env, trader: Address) -> Result<Trader, Error> {
        trader.require_auth();
        let key = DataKey::Trader(trader.clone());
        if env.storage().persistent().has(&key) {
            return Err(Error::AlreadyRegistered);
        }
        let t = Trader {
            start: env.ledger().timestamp(),
            count: 0,
            last_epoch: 0,
            acc: U256::from_u32(&env, 0),
        };
        env.storage().persistent().set(&key, &t);
        env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
        Self::bump_instance(&env);
        Registered { trader, start: t.start }.publish(&env);
        Ok(t)
    }

    /// Enregistre l'engagement de la periode en cours et renvoie le nouvel accumulateur.
    pub fn commit(env: Env, trader: Address, commitment: U256) -> Result<U256, Error> {
        trader.require_auth();
        let key = DataKey::Trader(trader.clone());
        let mut t: Trader = env.storage().persistent().get(&key).ok_or(Error::NotRegistered)?;
        if commitment >= fr_modulus(&env) {
            return Err(Error::NonCanonicalCommitment);
        }

        let st = env.storage().instance();
        let epoch_secs: u64 = st.get(&DataKey::EpochSecs).unwrap();
        let now = env.ledger().timestamp();
        let epoch = (now - t.start) / epoch_secs;
        if t.count > 0 && epoch <= t.last_epoch {
            return Err(Error::EpochAlreadyCommitted);
        }

        // Le prix est lu par le contrat, pas fourni par le trader.
        let oracle: Address = st.get(&DataKey::Oracle).unwrap();
        let asset: Asset = st.get(&DataKey::Asset).unwrap();
        let p = OracleClient::new(&env, &oracle).lastprice(&asset).ok_or(Error::NoPrice)?;
        if p.price <= 0 {
            return Err(Error::NoPrice);
        }
        if p.timestamp + epoch_secs < now {
            return Err(Error::StalePrice);
        }
        let price_u = U256::from_u128(&env, p.price as u128);

        let acc = poseidon_hash::<4, Bn254Fr>(
            &env,
            &vec![&env, t.acc.clone(), commitment.clone(), price_u],
        );

        let c = Commit {
            epoch,
            commitment: commitment.clone(),
            price: p.price,
            price_time: p.timestamp,
            acc: acc.clone(),
        };
        let ckey = DataKey::Commit(trader.clone(), t.count);
        env.storage().persistent().set(&ckey, &c);
        env.storage().persistent().extend_ttl(&ckey, TTL_THRESHOLD, TTL_EXTEND);

        Committed {
            trader: trader.clone(),
            index: t.count,
            epoch,
            commitment,
            price: p.price,
            acc: acc.clone(),
        }
        .publish(&env);

        t.count += 1;
        t.last_epoch = epoch;
        t.acc = acc.clone();
        env.storage().persistent().set(&key, &t);
        env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
        Self::bump_instance(&env);
        Ok(acc)
    }

    pub fn trader(env: Env, trader: Address) -> Option<Trader> {
        env.storage().persistent().get(&DataKey::Trader(trader))
    }

    pub fn get_commit(env: Env, trader: Address, index: u32) -> Option<Commit> {
        env.storage().persistent().get(&DataKey::Commit(trader, index))
    }

    pub fn epoch_secs(env: Env) -> u64 {
        env.storage().instance().get(&DataKey::EpochSecs).unwrap()
    }

    pub fn oracle(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Oracle).unwrap()
    }

    fn bump_instance(env: &Env) {
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    }
}
