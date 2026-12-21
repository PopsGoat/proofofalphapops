#![no_std]
//! ProofOfAlpha - registre des engagements, portefeuille de 3 actifs.
//!
//! Chaque trader inscrit envoie, une fois par periode, l'engagement de ses
//! positions c_t = Poseidon(position1_t, position2_t, position3_t, sel_t), calcule
//! hors chaine. Le contrat :
//!   1. refuse plus d'un engagement par periode et tout retour en arriere ;
//!   2. lit lui-meme les 3 prix chez l'oracle (interface SEP-40, comme Reflector)
//!      et les ramene au prix d'un lot (prix brut / 10^shift, propre a chaque actif) ;
//!   3. met a jour l'accumulateur acc_t = Poseidon(acc_{t-1}, c_t, prix1_t, prix2_t, prix3_t).
//! L'historique ne peut donc plus etre reecrit, et le trader ne choisit pas ses prix.
//!
//! La chaine de chaque trader part de acc_0 = Poseidon(trader_id), avec
//! trader_id = sha256(XDR de l'adresse) dont l'octet de poids fort est mis a 0.
//! Deux traders qui enverraient exactement les memes engagements aux memes prix
//! obtiennent donc des chaines differentes : une preuve ne peut pas etre rejouee
//! par un copieur.
//! Le circuit du jour 4 recalcule la meme chaine a partir des positions secretes.
//!
//! Jour 5 : `verify_claim` lit les accumulateurs stockes au debut et a la fin
//! d'une fenetre de 16 engagements, fait verifier la preuve Groth16 par le
//! contrat verificateur, puis enregistre la declaration (rendement minimum,
//! drawdown maximum, capital) et emet un evenement.

use soroban_poseidon::poseidon_hash;
use soroban_sdk::{
    bytesn, contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    crypto::bn254::Bn254Fr, vec, xdr::ToXdr, Address, Bytes, BytesN, Env, Symbol, Vec, U256,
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

/// Preuve Groth16 (meme format que le contrat groth16-verifier).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Proof {
    pub a: BytesN<64>,
    pub b: BytesN<128>,
    pub c: BytesN<64>,
}

/// Le contrat verificateur deploye avec la cle du circuit de performance.
#[contractclient(name = "VerifierClient")]
#[allow(dead_code)]
pub trait Verifier {
    fn verify(env: Env, proof: Proof, public_inputs: Vec<U256>) -> bool;
}

/// Nombre d'engagements couverts par une preuve (parametre N du circuit).
pub const WINDOW: u32 = 16;
/// Nombre d'actifs du portefeuille (parametre K du circuit).
pub const ASSETS: u32 = 3;
/// Borne des prix par lot acceptee par le circuit (2^48).
const MAX_LOT_PRICE: i128 = 1 << 48;

/// Un actif suivi et sa taille de lot : prix d'un lot = prix SEP-40 / 10^shift.
/// Avec Reflector (14 decimales) : XLM shift 7 (1 XLM, 7 decimales), BTC shift 11
/// (0,0001 BTC), ETH shift 10 (0,001 ETH). Avec l'oracle de demo (7 decimales) : shift 0.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AssetConfig {
    pub asset: Asset,
    pub shift: u32,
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
    /// La fenetre de 16 engagements n'est pas encore complete.
    WindowNotCommitted = 7,
    /// Seuils hors des bornes du circuit (-10000 <= rendement < 121072 pb,
    /// drawdown <= 10000 pb, Sharpe x100 <= 4095).
    BadThresholds = 8,
    /// La preuve ne correspond pas aux engagements et a la declaration.
    InvalidProof = 9,
    /// Prix par lot nul ou superieur a 2^48 : revoir le shift de l'actif.
    PriceOutOfRange = 10,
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
    /// Identifiant du trader dans le corps BN254 (derive de son adresse).
    pub trader_id: U256,
    /// Accumulateur initial : Poseidon(trader_id).
    pub acc0: U256,
    /// Accumulateur apres le dernier engagement (acc0 au depart).
    pub acc: U256,
    /// Nombre de declarations verifiees.
    pub claims: u32,
}

/// Une declaration de performance verifiee par preuve ZK.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Claim {
    /// Premier et dernier engagement couverts (indices inclus).
    pub from: u32,
    pub to: u32,
    pub capital: u64,
    /// Rendement minimum prouve, en points de base (1238 = 12,38 %, -14 = -0,14 %,
    /// -10000 = aucune contrainte de rendement).
    pub rmin_bps: i32,
    /// Drawdown maximum prouve, en points de base (10000 = aucune contrainte).
    pub ddmax_bps: u32,
    /// Ratio de Sharpe minimum par periode, x 100 (0 = aucune contrainte).
    pub sharpe_x100: u32,
    pub verified_at: u64,
    /// Ledger de la verification (permet de retrouver la transaction via les evenements).
    pub ledger: u32,
}

/// Un engagement enregistre, avec les prix par lot lus par le contrat.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Commit {
    pub epoch: u64,
    pub commitment: U256,
    /// Prix d'un lot de chaque actif, dans l'ordre de `assets()`.
    pub prices: Vec<i128>,
    /// Date du plus ancien des prix utilises.
    pub price_time: u64,
    /// Accumulateur apres cet engagement.
    pub acc: U256,
}

#[contracttype]
enum DataKey {
    Oracle,
    Assets,
    EpochSecs,
    Trader(Address),
    Commit(Address, u32),
    Verifier,
    Claim(Address, u32),
    /// Annuaire des traders inscrits (pour la page de classement).
    TraderCount,
    TraderAt(u32),
}

#[contractevent(topics = ["registered"])]
pub struct Registered {
    #[topic]
    pub trader: Address,
    pub start: u64,
}

#[contractevent(topics = ["claim_verified"])]
pub struct ClaimVerified {
    #[topic]
    pub trader: Address,
    pub index: u32,
    pub from: u32,
    pub to: u32,
    pub capital: u64,
    pub rmin_bps: i32,
    pub ddmax_bps: u32,
    pub sharpe_x100: u32,
}

#[contractevent(topics = ["committed"])]
pub struct Committed {
    #[topic]
    pub trader: Address,
    pub index: u32,
    pub epoch: u64,
    pub commitment: U256,
    pub prices: Vec<i128>,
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

/// trader_id = sha256(XDR ScVal de l'adresse), octet de poids fort mis a 0 pour
/// rester sous le modulo de BN254. Meme calcul dans scripts/lib/chain.js et web/reader.js.
pub fn trader_id(env: &Env, trader: &Address) -> U256 {
    let mut h = env.crypto().sha256(&trader.clone().to_xdr(env)).to_array();
    h[0] = 0;
    U256::from_be_bytes(env, &Bytes::from_array(env, &h))
}

/// Accumulateur initial du trader : acc_0 = Poseidon(trader_id).
pub fn initial_acc(env: &Env, trader: &Address) -> U256 {
    poseidon_hash::<2, Bn254Fr>(env, &vec![env, trader_id(env, trader)])
}

#[contract]
pub struct Registry;

#[contractimpl]
impl Registry {
    /// `epoch_secs` : duree d'une periode en secondes (par exemple 3600 en vrai, 10 en demo).
    /// Le prix de l'oracle doit dater de moins d'une periode : choisir epoch_secs >= 2 x la
    /// frequence de mise a jour de l'oracle (600 s avec Reflector, qui publie toutes les 300 s).
    /// `verifier` : contrat groth16-verifier deploye avec la cle du circuit de performance.
    pub fn __constructor(env: Env, oracle: Address, assets: Vec<AssetConfig>, epoch_secs: u64, verifier: Address) {
        if epoch_secs == 0 {
            panic!("periode nulle");
        }
        if assets.len() != ASSETS {
            panic!("il faut exactement 3 actifs");
        }
        for a in assets.iter() {
            if a.shift > 30 {
                panic!("shift trop grand");
            }
        }
        let st = env.storage().instance();
        st.set(&DataKey::Oracle, &oracle);
        st.set(&DataKey::Assets, &assets);
        st.set(&DataKey::EpochSecs, &epoch_secs);
        st.set(&DataKey::Verifier, &verifier);
    }

    /// Inscrit le trader. Sa periode 0 commence maintenant.
    pub fn register(env: Env, trader: Address) -> Result<Trader, Error> {
        trader.require_auth();
        let key = DataKey::Trader(trader.clone());
        if env.storage().persistent().has(&key) {
            return Err(Error::AlreadyRegistered);
        }
        let tid = trader_id(&env, &trader);
        let acc0 = poseidon_hash::<2, Bn254Fr>(&env, &vec![&env, tid.clone()]);
        let t = Trader {
            start: env.ledger().timestamp(),
            count: 0,
            last_epoch: 0,
            trader_id: tid,
            acc0: acc0.clone(),
            acc: acc0,
            claims: 0,
        };
        env.storage().persistent().set(&key, &t);
        env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
        let n: u32 = env.storage().instance().get(&DataKey::TraderCount).unwrap_or(0);
        let akey = DataKey::TraderAt(n);
        env.storage().persistent().set(&akey, &trader);
        env.storage().persistent().extend_ttl(&akey, TTL_THRESHOLD, TTL_EXTEND);
        env.storage().instance().set(&DataKey::TraderCount, &(n + 1));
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

        // Les prix sont lus par le contrat, pas fournis par le trader.
        let oracle_id: Address = st.get(&DataKey::Oracle).unwrap();
        let assets: Vec<AssetConfig> = st.get(&DataKey::Assets).unwrap();
        let oracle = OracleClient::new(&env, &oracle_id);
        let mut prices: Vec<i128> = Vec::new(&env);
        let mut inputs = vec![&env, t.acc.clone(), commitment.clone()];
        let mut oldest = u64::MAX;
        for a in assets.iter() {
            let p = oracle.lastprice(&a.asset).ok_or(Error::NoPrice)?;
            if p.price <= 0 {
                return Err(Error::NoPrice);
            }
            // Tolerance d'une periode. Regler epoch_secs a au moins deux fois la frequence
            // de l'oracle (Reflector publie toutes les 5 minutes : periode de 10 minutes).
            if p.timestamp + epoch_secs < now {
                return Err(Error::StalePrice);
            }
            let lot = p.price / 10i128.pow(a.shift);
            if lot <= 0 || lot >= MAX_LOT_PRICE {
                return Err(Error::PriceOutOfRange);
            }
            prices.push_back(lot);
            inputs.push_back(U256::from_u128(&env, lot as u128));
            oldest = oldest.min(p.timestamp);
        }

        let acc = poseidon_hash::<6, Bn254Fr>(&env, &inputs);

        let c = Commit {
            epoch,
            commitment: commitment.clone(),
            prices: prices.clone(),
            price_time: oldest,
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
            prices,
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

    /// Verifie une declaration sur les engagements `from` a `from + 15`.
    /// Le trader prouve, sans reveler ses positions, que sur la fenetre son
    /// rendement est >= `rmin_bps` (negatif possible), son drawdown <= `ddmax_bps`
    /// et son ratio de Sharpe par periode >= `sharpe_x100` / 100, avec une
    /// exposition jamais superieure a `capital`. Renvoie l'indice de la declaration.
    #[allow(clippy::too_many_arguments)]
    pub fn verify_claim(
        env: Env,
        trader: Address,
        from: u32,
        capital: u64,
        rmin_bps: i32,
        ddmax_bps: u32,
        sharpe_x100: u32,
        proof: Proof,
    ) -> Result<u32, Error> {
        trader.require_auth();
        let key = DataKey::Trader(trader.clone());
        let mut t: Trader = env.storage().persistent().get(&key).ok_or(Error::NotRegistered)?;
        let rfloor = 10_000i64 + rmin_bps as i64;
        if !(0..(1 << 17)).contains(&rfloor) || ddmax_bps > 10_000 || sharpe_x100 > 4_095 || capital == 0 {
            return Err(Error::BadThresholds);
        }
        let to = from.checked_add(WINDOW - 1).ok_or(Error::WindowNotCommitted)?;
        if to >= t.count {
            return Err(Error::WindowNotCommitted);
        }
        let acc_start = if from == 0 {
            t.acc0.clone()
        } else {
            Self::stored_acc(&env, &trader, from - 1)
        };
        let acc_end = Self::stored_acc(&env, &trader, to);

        // Ordre des entrees publiques du circuit :
        // acc_start, acc_end, capital, rfloor = 10000 + rmin, ddmax, sharpe_x100.
        let inputs = vec![
            &env,
            acc_start,
            acc_end,
            U256::from_u128(&env, capital as u128),
            U256::from_u32(&env, rfloor as u32),
            U256::from_u32(&env, ddmax_bps),
            U256::from_u32(&env, sharpe_x100),
        ];
        let verifier: Address = env.storage().instance().get(&DataKey::Verifier).unwrap();
        if !VerifierClient::new(&env, &verifier).verify(&proof, &inputs) {
            return Err(Error::InvalidProof);
        }

        let claim = Claim {
            from,
            to,
            capital,
            rmin_bps,
            ddmax_bps,
            sharpe_x100,
            verified_at: env.ledger().timestamp(),
            ledger: env.ledger().sequence(),
        };
        let index = t.claims;
        let ckey = DataKey::Claim(trader.clone(), index);
        env.storage().persistent().set(&ckey, &claim);
        env.storage().persistent().extend_ttl(&ckey, TTL_THRESHOLD, TTL_EXTEND);
        t.claims += 1;
        env.storage().persistent().set(&key, &t);
        env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
        Self::bump_instance(&env);
        ClaimVerified { trader, index, from, to, capital, rmin_bps, ddmax_bps, sharpe_x100 }.publish(&env);
        Ok(index)
    }

    /// Nombre de traders inscrits.
    pub fn trader_count(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::TraderCount).unwrap_or(0)
    }

    /// Adresse du trader inscrit en position `index` (0 = le premier).
    pub fn trader_at(env: Env, index: u32) -> Option<Address> {
        env.storage().persistent().get(&DataKey::TraderAt(index))
    }

    pub fn get_claim(env: Env, trader: Address, index: u32) -> Option<Claim> {
        env.storage().persistent().get(&DataKey::Claim(trader, index))
    }

    /// trader_id et accumulateur initial d'une adresse (inscrite ou non), pour les outils hors chaine.
    pub fn trader_seed(env: Env, trader: Address) -> (U256, U256) {
        (trader_id(&env, &trader), initial_acc(&env, &trader))
    }

    pub fn verifier(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Verifier).unwrap()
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

    pub fn assets(env: Env) -> Vec<AssetConfig> {
        env.storage().instance().get(&DataKey::Assets).unwrap()
    }

    pub fn oracle(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Oracle).unwrap()
    }

    fn stored_acc(env: &Env, trader: &Address, index: u32) -> U256 {
        let c: Commit = env.storage().persistent().get(&DataKey::Commit(trader.clone(), index)).unwrap();
        c.acc
    }

    fn bump_instance(env: &Env) {
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    }
}
