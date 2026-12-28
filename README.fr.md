# ProofOfAlpha

> Version française. La référence pour les juges est [README.md](README.md), en anglais ; les deux décrivent le même état du projet.

Un trader engage en temps réel sur Stellar ses positions sur un portefeuille de trois actifs (XLM, BTC, ETH). Plus tard, une preuve à divulgation nulle de connaissance montre que, sur 16 périodes consécutives, le portefeuille a fait au moins X % de rendement (ou perdu au plus X %), avec un drawdown maximal d'au plus Y %, un ratio de Sharpe par période d'au moins S et une exposition brute jamais supérieure au capital déclaré. Le registre vérifie la preuve on-chain ; personne ne voit les positions.

Projet pour [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail). Tout tourne sur le testnet Stellar (protocole 30).

**Classement en ligne :** [https://popsgoat.github.io/proofofalphapops/web/leaderboard.html](https://popsgoat.github.io/proofofalphapops/web/leaderboard.html) (quatre traders simulés sur l'oracle Reflector du testnet). Si le RPC public du testnet est saturé, la page affiche un snapshot daté des mêmes données on-chain au lieu d'une page vide.

## Démarrage rapide (juges)

Prérequis : **Node.js 22**, **Rust** (stable) avec `rustup target add wasm32v1-none`, **Stellar CLI 30.0.1** (`cargo install --locked stellar-cli@30.0.1` ; sous Linux il faut `libdbus-1-dev libudev-dev pkg-config`). circom n'est **pas** nécessaire : le circuit compilé et la clé de preuve sont dans `artifacts/`. Aucune clé ni variable d'environnement : les scripts créent des comptes testnet jetables avec friendbot. Installation complète sous Windows/WSL : [SETUP.md](SETUP.md).

```
git clone https://github.com/PopsGoat/proofofalphapops.git
cd proofofalphapops
npm ci
cargo test          # 25 tests des contrats
npm run demo        # environ 6 minutes sur le testnet : déploiement, 16 engagements, preuve vérifiée on-chain, 2 attaques refusées
npm run web         # http://localhost:8080/web/ (profil) et http://localhost:8080/web/leaderboard.html
```

Fin attendue de `npm run demo` (code de sortie 0) : une déclaration vérifiée (`Declaration n. 0 verifiee : rendement >= 9.31 %, drawdown <= 0.51 %, Sharpe par periode >= 1.18`) puis deux lignes `Error(Contract, #9)` : le rendement exagéré et le rejeu par un copieur sont refusés. Les identifiants des contrats et les hash des transactions sont ensuite dans `deployments/demo.json`. Autres commandes : [AGENTS.md](AGENTS.md).

## Limites et affirmations honnêtes

- **Une preuve, une fenêtre.** Chaque preuve couvre une fenêtre de 16 engagements. Prouver une longue période demande des fenêtres qui se chevauchent et une preuve récursive ou d'agrégation : c'est la première étape à venir. Le résumé d'historique et la mesure de couverture sont calculés uniquement à partir des fenêtres vérifiées ; ils sont informatifs et ne remplacent pas une preuve unique sur toute la période. Le trader choisit les fenêtres qu'il prouve : la mesure de couverture rend ce tri visible.
- **Paper trading uniquement.** Les positions sont déclarées et engagées en temps réel ; ce ne sont pas des ordres exécutés chez un courtier. La preuve montre ce qu'aurait fait un portefeuille déclaré aux prix enregistrés.
- **Un badge porte sur une fenêtre.** Une déclaration vérifiée prouve un résultat sur une fenêtre de 16 engagements. Elle ne prouve ni un talent ni un avantage statistique.
- **Le Sharpe est indicatif.** Il est calculé par période sur les 15 PnL d'une fenêtre (sans taux sans risque, non annualisé). Avec 15 observations, c'est un indicateur grossier, pas une statistique précise.
- **Les prix viennent de l'oracle Reflector du testnet.** Le registre les lit lui-même (SEP-40), mais ce sont les prix testnet de l'oracle, sans garantie qu'ils égalent exactement le marché. L'oracle publie avec un retard, et le registre accepte un prix vieux d'au plus une période : le retard est donc borné à environ une période.
- **Trusted setup par une seule personne.** Le setup Groth16 a été fait en local par une seule personne. Acceptable pour une démo, pas pour la production (il faudrait une cérémonie à plusieurs participants).
- **Le trader choisit les fenêtres qu'il revendique.** Il pourrait ne prouver que sa meilleure fenêtre. Le registre garde tous les engagements et toutes les déclarations avec leur fenêtre, ce choix est donc visible.
- **Les bots sont des exemples.** `momentum`, `meanrev`, `buyhold` et `random` sont des traders simulés qui servent à montrer le produit.
- **La démo en une commande utilise un oracle de démo** dont l'admin fixe les prix, pour être rejouable en quelques minutes. Les bots utilisent les prix de l'oracle Reflector testnet.

## Principe

1. **Engager en temps réel.** À chaque période, le trader envoie au registre `c_t = Poseidon(pos_XLM, pos_BTC, pos_ETH, sel_t)`, positions comptées en lots (1 XLM, 0,0001 BTC, 0,001 ETH). Un engagement par période, sans retour en arrière.
2. **Prix ancrés par le contrat.** Au moment de l'engagement, le registre lit lui-même les trois prix sur un oracle SEP-40, refuse un prix plus vieux qu'une période et met à jour un accumulateur `acc_t = Poseidon(acc_{t-1}, c_t, p_XLM, p_BTC, p_ETH)`.
3. **Lié au trader.** Chaque chaîne part de `acc_0 = Poseidon(trader_id)`, où `trader_id` est le SHA-256 de l'adresse du trader. Un copieur qui reproduit exactement les mêmes engagements aux mêmes prix obtient une autre chaîne et ne peut pas rejouer la preuve.
4. **Prouver sans montrer.** Un circuit Circom (environ 42 500 contraintes) recalcule la chaîne, le PnL, l'equity, le pic, le drawdown et le Sharpe à partir des positions secrètes, et impose les seuils déclarés et la limite d'exposition brute à chaque période.
5. **Vérifier on-chain.** `verify_claim` relit les accumulateurs stockés aux deux bouts de la fenêtre, fait vérifier la preuve Groth16 par les fonctions natives BN254 de Stellar, enregistre la déclaration et émet un événement `claim_verified`.

## Les quatre bots et le classement

Les quatre bots tournent sur un déploiement figé (`deployments/bots.json` : vérificateur et registre branché sur l'oracle Reflector du testnet, périodes de 10 minutes). Chacun s'engage une fois par période avec des tailles constantes et, après chaque bloc de 16 engagements, prouve la déclaration vraie la plus forte. Les bots sont des traders simulés (paper trading sur les prix de l'oracle Reflector testnet, positions déclarées en temps réel) qui servent à montrer le produit. Un badge prouve un résultat sur une fenêtre de 16 engagements.

Le classement liste les traders dans l'ordre d'inscription (sans les classer), avec la dernière fenêtre prouvée et, pour chacun, un **résumé d'historique** calculé uniquement à partir de ses déclarations vérifiées : nombre de fenêtres vérifiées, nombre de rendements positifs prouvés et de pertes bornées, pire drawdown d'une fenêtre, couverture (engagements couverts par au moins une fenêtre vérifiée, sur le total) et somme des rendements minimums prouvés des fenêtres sans chevauchement (affichée seulement si le capital déclaré est le même pour toutes ces fenêtres). Aucun rendement annualisé ni sur toute la période n'est affiché.

Les quatre bots simulés ont été arrêtés le 28 décembre 2026. Leur historique on-chain (engagements et déclarations vérifiées) reste lisible dans le registre et sur le classement public.

La page de profil et le classement affichent tout de suite `web/snapshot.json`, avec un bandeau daté, puis lisent la chaîne en direct en arrière-plan (déclarations lues en parallèle, hash des transactions récupérés en quelques appels groupés) avec un compteur de progression. Si la lecture en direct réussit, elle remplace le snapshot et le bandeau indique son heure ; toute différence avec le snapshot est signalée. Si le RPC public est saturé, le snapshot reste affiché avec un bouton **Retry live**. `npm run snapshot` met ce fichier à jour par des appels en lecture seule (simulations et événements, aucune clé), et `npm run snapshot_check` vérifie son format (la CI le lance aussi).

## Tests

```
cargo test             # 25 tests des contrats (vérificateur 7, registre 18)
npm run test:circuit   # tests du circuit depuis artifacts/ : déclarations vraies acceptées, tricheries et rejeu refusés
npm run snapshot_check # calcul du résumé d'historique (couverture, chevauchements, capitaux différents) et format du snapshot de repli
```

## Suite possible

Pistes, dans l'ordre : des fenêtres qui se chevauchent avec une preuve récursive ou d'agrégation sur une longue période (en premier), un déploiement sur le réseau principal, une cérémonie de trusted setup à plusieurs participants, une attestation d'exécution des positions chez un courtier, et plus d'actifs.

Licence : MIT.
