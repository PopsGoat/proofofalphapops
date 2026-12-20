# ProofOfAlpha

> Version française de travail. La référence pour les juges est [README.md](README.md), en anglais, qui est la plus à jour.

Un trader prouve sur Stellar que sa stratégie a fait au moins X % avec un drawdown d'au plus Y %, sans révéler ses positions, et sans pouvoir réécrire son historique après coup.

Projet pour Stellar Hacks: Full Orbit (DoraHacks). Travail en cours.

## Démo en une commande (testnet)

```
npm install
npm run demo
```

En 4 minutes environ, le script déploie l'oracle de démo, le vérificateur et le registre, inscrit un trader qui engage une position secrète à chaque période pendant 16 périodes, génère la preuve ZK de sa performance et la fait vérifier par le registre. Il vérifie aussi qu'une déclaration exagérée de 0,01 % est refusée. Prérequis : Node 22, Rust avec la cible `wasm32v1-none` et Stellar CLI 30.0.1 (voir `SETUP.md`, circom n'est pas nécessaire).

Dernière exécution, le 20 décembre 2026 :

- Registre : [`CAPY4YJJA7R6DKXOV4J6OOPDGXOXKNO3HWL5XGBXAUBUIH5FIGIG6CFQ`](https://stellar.expert/explorer/testnet/contract/CAPY4YJJA7R6DKXOV4J6OOPDGXOXKNO3HWL5XGBXAUBUIH5FIGIG6CFQ)
- Vérificateur du circuit de performance : [`CCIXPVI5WV5NT7MACKTP6RCR6KGFUQY5LHBFOIB6ZYEOREXESXGD6OPG`](https://stellar.expert/explorer/testnet/contract/CCIXPVI5WV5NT7MACKTP6RCR6KGFUQY5LHBFOIB6ZYEOREXESXGD6OPG)
- Déclaration vérifiée on-chain (rendement >= 12,38 %, drawdown <= 1,38 %, sur 16 engagements) : [`b0f8b328…1e28a960`](https://stellar.expert/explorer/testnet/tx/b0f8b32800c75d47f465b64f42311237eae39c533ceecd5e8aabefc21e28a960)
- Même preuve avec un rendement exagéré de 0,01 % : refusée (erreur #9, `InvalidProof`)

Toutes les transactions (inscription, 16 engagements, déclaration) sont dans `deployments/testnet-demo.md` et `deployments/demo.json`.

## Page web (jour 7)

```
npm run web
```

Puis ouvrir http://localhost:8080/web/. La page lit directement le registre sur le testnet, sans portefeuille ni serveur : profil du trader, déclarations vérifiées (rendement minimum, drawdown maximum, capital, lien vers la transaction) et historique des engagements avec les prix enregistrés par le contrat. Les positions restent affichées comme « hidden ». Par défaut elle montre la dernière démo, et `?registry=...&trader=...` permet d'afficher n'importe quel trader. `node scripts/web_check.js` fait la même lecture en ligne de commande.

## Outils du trader

- `node scripts/trader.js commit <position>` : génère un sel, calcule l'engagement à envoyer au registre et garde position et sel dans `.trader/` (jamais publié).
- `node scripts/prove.js --registry <id> --trader <adresse> --secret <fichier>` : lit les prix et accumulateurs stockés par le registre, calcule rendement et drawdown, génère la preuve et l'écrit au format du contrat, prête pour `verify_claim`.

## État actuel (jours 1 à 7)

- `circuits/commitment.circom` : circuit jouet. Il prouve la connaissance d'une position et d'un sel tels que Poseidon(position, sel) = engagement public.
- `scripts/make_input.js` : génère une position, un sel aléatoire et l'engagement correspondant.
- `scripts/day1.sh` : compile, fait le setup Groth16 sur BN254, génère et vérifie une preuve, et vérifie qu'un faux engagement est refusé.
- `contracts/groth16-verifier` : contrat Soroban qui vérifie une preuve Groth16 avec les fonctions BN254 natives de Stellar. La clé de vérification est fixée au déploiement. Environ 26 millions d'instructions CPU par vérification (mesuré dans les tests).
- `scripts/to_soroban.js` : convertit la sortie de snarkjs au format du contrat (points G2 en c1 puis c0).
- `fixtures/` : clé, preuve et entrée publique du jour 1, déjà converties.
- `scripts/day2_deploy.sh` : déploie le vérificateur sur le testnet et y vérifie la preuve.
- `contracts/registry` (jour 3) : registre des engagements. Le trader s'inscrit, puis envoie une fois par période l'engagement de sa position, c = Poseidon(position, sel). Le contrat refuse un second engagement dans la même période, lit lui-même le prix chez l'oracle et met à jour l'accumulateur acc = Poseidon(acc_précédent, c, prix). L'historique ne peut plus être réécrit et le trader ne choisit pas ses prix. Environ 2,2 millions d'instructions CPU par engagement.
- `contracts/demo-oracle` (jour 3) : oracle de démo avec l'interface SEP-40 de Reflector (`lastprice`, `decimals`), prix fixé par l'admin pour que la démo soit rejouable. Le registre peut pointer vers Reflector sans changement de code.
- `scripts/trader.js` et `scripts/lib/chain.js` : outil du trader. Il génère le sel, calcule l'engagement et garde positions et sels sur sa machine, dans `.trader/` (jamais publié). Positions signées de -32768 à 32767, encodées avec un décalage de 32768.
- `fixtures/registry_vectors.json` : historique de test calculé avec circomlibjs. Les tests du registre vérifient que le contrat trouve exactement les mêmes accumulateurs, donc que le Poseidon du contrat est celui du circuit.
- `circuits/performance.circom` (jour 4) : le circuit principal, sur 16 engagements consécutifs. À partir des positions et sels secrets et des prix, il recalcule la chaîne de hash jusqu'à l'accumulateur stocké par le registre, puis le PnL, l'équité, le plus haut et le drawdown à chaque période. Il impose rendement >= rmin, drawdown <= ddmax et une exposition |position × prix| jamais supérieure au capital. Environ 26 000 contraintes, 5 entrées publiques (accumulateurs de début et de fin, capital, rmin, ddmax).
- `scripts/day4.sh` et `scripts/day4_test.js` : setup Groth16, une déclaration vraie qui donne une preuve valide, et 7 cas qui doivent échouer (rendement exagéré de 0,01 %, drawdown sous-estimé de 0,01 %, position modifiée après coup, prix inventé, mauvais point de départ, levier dépassé, drawdown au-delà de 100 %). La preuve est aussi acceptée par le contrat vérificateur (environ 32 millions d'instructions CPU).
- `verify_claim` dans le registre (jour 5) : le trader déclare « sur mes engagements a à a+15, rendement >= rmin, drawdown <= ddmax, exposition <= capital ». Le registre lit lui-même les accumulateurs stockés au début et à la fin de la fenêtre, fait vérifier la preuve par le contrat vérificateur, puis enregistre la déclaration et émet un événement `claim_verified`. Environ 32 millions d'instructions CPU. Tests : déclaration vraie acceptée, déclarations exagérées refusées, fenêtre incomplète, fenêtre décalée et preuve copiée par un autre trader refusées (12 tests du registre au total).
- `artifacts/` : circuit compilé et clé de preuve, publiés pour que la démo tourne sans installer circom.
- `scripts/day3_deploy.sh` : déploie oracle et registre sur le testnet, inscrit un trader, envoie 4 engagements et compare l'accumulateur on-chain au calcul hors chaîne.

## Déploiement testnet (jour 2)

Vérifié sur le testnet Stellar le 20 décembre 2026 avec `npm run day2` :

- Contrat groth16-verifier : [`CBL5NGO4RRE6ALOL4FB46BW5EXGLMVKFEFYADQTMXOHXPIQ3S4XH4DHO`](https://stellar.expert/explorer/testnet/contract/CBL5NGO4RRE6ALOL4FB46BW5EXGLMVKFEFYADQTMXOHXPIQ3S4XH4DHO)
- Transaction `verify` avec la vraie preuve (résultat `true`) : [`a9a902c5…c458f4321c`](https://stellar.expert/explorer/testnet/tx/a9a902c579d90eac07f4294005ee5b879a85d7d4043bff708122f2c458f4321c)
- Même preuve avec une entrée publique modifiée (simulation) : `false`

Détails dans `deployments/testnet.md`.

## Registre des engagements sur le testnet (jour 3)

Déployé le 20 décembre 2026 avec `npm run day3` :

- Registre : [`CD2MHCYLAC5XLIX4KUTH2AYN33O32I57PN4MB33SWZWXG5WITTPWCWFY`](https://stellar.expert/explorer/testnet/contract/CD2MHCYLAC5XLIX4KUTH2AYN33O32I57PN4MB33SWZWXG5WITTPWCWFY)
- Oracle de démo : [`CD3CSWM36SJHTCHLKGX6UARRNRVZR6OKJCPUQTPLK3V53QXSNXSVDJLL`](https://stellar.expert/explorer/testnet/contract/CD3CSWM36SJHTCHLKGX6UARRNRVZR6OKJCPUQTPLK3V53QXSNXSVDJLL)
- 4 engagements envoyés, accumulateur on-chain identique au calcul hors chaîne. Second engagement dans la même période refusé (erreur #3).

Toutes les transactions sont dans `deployments/testnet-day3.md`.

## How to run

Prérequis : voir `SETUP.md` (Node 22, circom 2, Rust, Stellar CLI 30.0.1).

```
npm install
npm run day1        # circuit et preuve hors chaîne
cargo test          # tests des contrats (vérificateur : 7, registre : 12)
npm run day2        # déploiement et vérification sur le testnet Stellar
npm run day3        # registre : inscription, 4 engagements, comparaison de l'accumulateur
npm run day4        # circuit de performance : setup, 1 preuve valide, 7 cas refusés
npm run demo        # démo complète sur le testnet (jour 6)
npm run web         # page web du profil et des déclarations (jour 7)
```

## Ce qui est simulé ou provisoire

- Setup Groth16 fait localement par une seule personne : acceptable pour une démo, pas pour la production.
- Prix fournis par un oracle de démo dont l'admin fixe la valeur. Branchement sur Reflector testnet prévu si le temps le permet.
- On prouve la performance de positions déclarées en temps réel, pas de trades exécutés chez un broker.
- Un trader peut choisir sa meilleure fenêtre de 16 périodes. Le registre garde toutes les déclarations et toutes les périodes, ce qui rend ce tri visible.
