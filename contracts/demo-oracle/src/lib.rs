#![no_std]
//! ProofOfAlpha - oracle de demo.
//!
//! Reprend le sous-ensemble de l'interface SEP-40 (celle de Reflector) dont le
//! registre a besoin : `lastprice(asset)` et `decimals()`. L'admin fixe le prix
//! a la main, ce qui rend la demo rejouable par les juges. Pour passer a
//! Reflector, il suffit de deployer le registre avec l'adresse de Reflector.

use soroban_sdk::{contract, contractimpl, contracttype, Address, Env, Symbol, Vec};

/// Actif cote SEP-40.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

/// Prix SEP-40 : entier a `decimals()` decimales, et date de mise a jour.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
enum DataKey {
    Admin,
    Decimals,
    Price(Asset),
}

#[contract]
pub struct DemoOracle;

#[contractimpl]
impl DemoOracle {
    pub fn __constructor(env: Env, admin: Address, decimals: u32) {
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Decimals, &decimals);
    }

    /// Fixe le prix d'un actif (admin seulement). Le prix doit etre strictement positif.
    pub fn set_price(env: Env, asset: Asset, price: i128) {
        let admin: Address = env.storage().instance().get(&DataKey::Admin).unwrap();
        admin.require_auth();
        if price <= 0 {
            panic!("prix invalide");
        }
        let data = PriceData { price, timestamp: env.ledger().timestamp() };
        env.storage().instance().set(&DataKey::Price(asset), &data);
        env.storage().instance().extend_ttl(100_000, 500_000);
    }

    /// Fixe plusieurs prix en une transaction (admin seulement).
    pub fn set_prices(env: Env, prices: Vec<(Asset, i128)>) {
        let admin: Address = env.storage().instance().get(&DataKey::Admin).unwrap();
        admin.require_auth();
        let now = env.ledger().timestamp();
        for (asset, price) in prices.iter() {
            if price <= 0 {
                panic!("prix invalide");
            }
            env.storage().instance().set(&DataKey::Price(asset), &PriceData { price, timestamp: now });
        }
        env.storage().instance().extend_ttl(100_000, 500_000);
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        env.storage().instance().get(&DataKey::Price(asset))
    }

    pub fn decimals(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::Decimals).unwrap()
    }
}
