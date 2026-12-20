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
