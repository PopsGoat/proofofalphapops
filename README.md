# ProofOfAlpha

Un trader prouve sur Stellar que sa stratégie a fait au moins X % avec un drawdown d'au plus Y %, sans révéler ses positions, et sans pouvoir réécrire son historique après coup.

Projet pour Stellar Hacks: Full Orbit (DoraHacks). Travail en cours.

## État actuel (jour 1)

- `circuits/commitment.circom` : circuit jouet. Il prouve la connaissance d'une position et d'un sel tels que Poseidon(position, sel) = engagement public.
- `scripts/make_input.js` : génère une position, un sel aléatoire et l'engagement correspondant.
- `scripts/day1.sh` : compile, fait le setup Groth16 sur BN254, génère et vérifie une preuve, et vérifie qu'un faux engagement est refusé.

## How to run

Prérequis : voir `SETUP.md` (Node 22, circom 2).

```
npm install
npm run day1
```

## Ce qui est simulé ou provisoire

- Setup Groth16 fait localement par une seule personne : acceptable pour une démo, pas pour la production.
- Pas encore de contrat Stellar : prévu aux jours 2 et 3.
