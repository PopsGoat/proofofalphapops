# ProofOfAlpha

Un trader prouve sur Stellar que sa stratégie a fait au moins X % avec un drawdown d'au plus Y %, sans révéler ses positions, et sans pouvoir réécrire son historique après coup.

Projet pour Stellar Hacks: Full Orbit (DoraHacks). Travail en cours.

## État actuel (jours 1 et 2)

- `circuits/commitment.circom` : circuit jouet. Il prouve la connaissance d'une position et d'un sel tels que Poseidon(position, sel) = engagement public.
- `scripts/make_input.js` : génère une position, un sel aléatoire et l'engagement correspondant.
- `scripts/day1.sh` : compile, fait le setup Groth16 sur BN254, génère et vérifie une preuve, et vérifie qu'un faux engagement est refusé.
- `contracts/groth16-verifier` : contrat Soroban qui vérifie une preuve Groth16 avec les fonctions BN254 natives de Stellar. La clé de vérification est fixée au déploiement. Environ 26 millions d'instructions CPU par vérification (mesuré dans les tests).
- `scripts/to_soroban.js` : convertit la sortie de snarkjs au format du contrat (points G2 en c1 puis c0).
- `fixtures/` : clé, preuve et entrée publique du jour 1, déjà converties.
- `scripts/day2_deploy.sh` : déploie le vérificateur sur le testnet et y vérifie la preuve.

## Déploiement testnet (jour 2)

Vérifié sur le testnet Stellar le 20 décembre 2026 avec `npm run day2` :

- Contrat groth16-verifier : [`CBL5NGO4RRE6ALOL4FB46BW5EXGLMVKFEFYADQTMXOHXPIQ3S4XH4DHO`](https://stellar.expert/explorer/testnet/contract/CBL5NGO4RRE6ALOL4FB46BW5EXGLMVKFEFYADQTMXOHXPIQ3S4XH4DHO)
- Transaction `verify` avec la vraie preuve (résultat `true`) : [`a9a902c5…c458f4321c`](https://stellar.expert/explorer/testnet/tx/a9a902c579d90eac07f4294005ee5b879a85d7d4043bff708122f2c458f4321c)
- Même preuve avec une entrée publique modifiée (simulation) : `false`

Détails dans `deployments/testnet.md`.

## How to run

Prérequis : voir `SETUP.md` (Node 22, circom 2, Rust, Stellar CLI 30.0.1).

```
npm install
npm run day1        # circuit et preuve hors chaîne
cargo test          # tests du contrat vérificateur (6 tests)
npm run day2        # déploiement et vérification sur le testnet Stellar
```

## Ce qui est simulé ou provisoire

- Setup Groth16 fait localement par une seule personne : acceptable pour une démo, pas pour la production.
- Pas encore de registre des engagements ni de circuit de performance : prévus aux jours 3 à 5.
