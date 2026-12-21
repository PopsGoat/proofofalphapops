pragma circom 2.1.6;

// ProofOfAlpha - circuit de performance d'un portefeuille de K actifs.
//
// Le trader prouve, sur N engagements consecutifs de son registre, que :
//   - les positions secretes et les prix redonnent exactement l'accumulateur
//     stocke par le contrat (donc ni positions ni prix ne peuvent etre inventes) ;
//   - le rendement final est >= rmin (en points de base, negatif possible :
//     on passe rfloor = 10000 + rmin, donc rfloor = 0 = aucune contrainte de rendement) ;
//   - le drawdown depuis le plus haut reste <= ddmax_bps a chaque periode ;
//   - l'exposition brute (somme des |position x prix| sur les K actifs) ne depasse
//     jamais LEV x capital ;
//   - le ratio de Sharpe par periode des PnL est >= sharpe_x100 / 100
//     (0 = aucune contrainte de Sharpe).
// Rien n'est revele sur les positions.
//
// Conventions (identiques a scripts/lib/chain.js et au contrat registry) :
//   u_t[k] = position_t[k] + 32768, dans [0, 65535], en lots de l'actif k
//   c_t    = Poseidon(u_t[0], ..., u_t[K-1], sel_t)
//   acc_t  = Poseidon(acc_{t-1}, c_t, prix_t[0], ..., prix_t[K-1])   (prix d'un lot)
//   PnL_t  = somme_k position_t[k] x (prix_{t+1}[k] - prix_t[k])
//   equite_0 = capital, equite_{t+1} = equite_t + PnL_t
// Sharpe sans division, avec M = N - 1 PnL, S = somme des PnL, Q = somme des PnL^2,
// s = sharpe_x100 / 100 : moyenne >= s x ecart-type  <=>  S > 0 et
// S^2 x (10000 + k^2) >= k^2 x M x Q, avec k = sharpe_x100 (S >= 1 exige des que k > 0).
// Bornes du test final : S^2 < 2^138, 10000 + k^2 < 2^25, donc membre gauche < 2^163 ;
// Q <= 15 x 2^130 < 2^134, k^2 < 2^24, M < 2^4, donc membre droit < 2^162 : 200 bits suffisent.
// Pas de division : on compare des produits croises.

include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/bitify.circom";
include "circomlib/circuits/comparators.circom";

template Performance(N, K, LEV) {
    // Prives
    signal input u[N][K];      // positions decalees, en lots
    signal input salt[N];
    signal input price[N][K];  // prix d'un lot lus par le contrat (lies a l'accumulateur)
    signal input absExpo[N][K]; // |position x prix|, fourni par le prouveur et controle

    // Publics
    signal input acc_start;   // accumulateur avant le premier engagement de la fenetre
    signal input acc_end;     // accumulateur apres le dernier
    signal input capital;
    signal input rfloor;      // 10000 + rendement minimum en points de base (0 a 2^17)
    signal input ddmax_bps;
    signal input sharpe_x100; // Sharpe minimum x 100 (0 a 4095)

    // --- Bornes des parametres publics
    component capBits = Num2Bits(64);
    capBits.in <== capital - 1;          // 1 <= capital <= 2^64
    component rBits = Num2Bits(17);
    rBits.in <== rfloor;
    component kBits = Num2Bits(12);
    kBits.in <== sharpe_x100;
    component ddBits = Num2Bits(14);
    ddBits.in <== ddmax_bps;
    component ddMax = LessEqThan(14);
    ddMax.in[0] <== ddmax_bps;
    ddMax.in[1] <== 10000;
    ddMax.out === 1;

    // --- Positions, prix, exposition, chaine de hash
    signal p[N][K];
    signal expo[N][K];
    signal grossAcc[N][K + 1];
    component uBits[N][K];
    component pBits[N][K];
    component absHi[N][K];
    component absLo[N][K];
    component grossOk[N];
    component hc[N];
    component ha[N];
    for (var t = 0; t < N; t++) {
        hc[t] = Poseidon(K + 1);
        ha[t] = Poseidon(K + 2);
        grossAcc[t][0] <== 0;
        for (var k = 0; k < K; k++) {
            uBits[t][k] = Num2Bits(16);
            uBits[t][k].in <== u[t][k];
            pBits[t][k] = Num2Bits(48);
            pBits[t][k].in <== price[t][k] - 1;   // 1 <= prix <= 2^48
            p[t][k] <== u[t][k] - 32768;

            // absExpo >= |position x prix| : absExpo - expo >= 0 et absExpo + expo >= 0
            expo[t][k] <== p[t][k] * price[t][k];
            absHi[t][k] = Num2Bits(80);
            absHi[t][k].in <== absExpo[t][k] - expo[t][k];
            absLo[t][k] = Num2Bits(80);
            absLo[t][k].in <== absExpo[t][k] + expo[t][k];
            grossAcc[t][k + 1] <== grossAcc[t][k] + absExpo[t][k];

            hc[t].inputs[k] <== u[t][k];
            ha[t].inputs[k + 2] <== price[t][k];
        }
        // exposition brute <= LEV x capital
        grossOk[t] = Num2Bits(80);
        grossOk[t].in <== LEV * capital - grossAcc[t][K];

        hc[t].inputs[K] <== salt[t];
        ha[t].inputs[0] <== (t == 0) ? acc_start : ha[t - 1].out;
        ha[t].inputs[1] <== hc[t].out;
    }
    acc_end === ha[N - 1].out;

    // --- PnL du portefeuille, equite, plus haut, drawdown
    signal pnlPart[N - 1][K + 1];
    signal pnlTerm[N - 1][K];
    signal pnl[N - 1];
    signal eq[N];
    signal pic[N];
    signal picStep[N];
    component eqBits[N];
    component newHigh[N];
    component ddOk[N];
    eq[0] <== capital;
    pic[0] <== capital;
    picStep[0] <== 0;
    for (var t = 1; t < N; t++) {
        pnlPart[t - 1][0] <== 0;
        for (var k = 0; k < K; k++) {
            pnlTerm[t - 1][k] <== p[t - 1][k] * (price[t][k] - price[t - 1][k]);
            pnlPart[t - 1][k + 1] <== pnlPart[t - 1][k] + pnlTerm[t - 1][k];
        }
        pnl[t - 1] <== pnlPart[t - 1][K];
        eq[t] <== eq[t - 1] + pnl[t - 1];
        eqBits[t] = Num2Bits(80);
        eqBits[t].in <== eq[t] - 1;       // l'equite reste strictement positive

        newHigh[t] = LessThan(80);
        newHigh[t].in[0] <== pic[t - 1];
        newHigh[t].in[1] <== eq[t];
        picStep[t] <== newHigh[t].out * (eq[t] - pic[t - 1]);
        pic[t] <== pic[t - 1] + picStep[t];

        // (pic - eq) x 10000 <= ddmax x pic
        ddOk[t] = LessEqThan(100);
        ddOk[t].in[0] <== (pic[t] - eq[t]) * 10000;
        ddOk[t].in[1] <== ddmax_bps * pic[t];
        ddOk[t].out === 1;
    }

    // --- Rendement : equite_finale x 10000 >= rfloor x capital
    component retOk = GreaterEqThan(100);
    retOk.in[0] <== eq[N - 1] * 10000;
    retOk.in[1] <== rfloor * capital;
    retOk.out === 1;

    // --- Sharpe par periode
    var M = N - 1;
    signal sumP[N];
    signal sumQ[N];
    signal pnl2[N - 1];
    sumP[0] <== 0;
    sumQ[0] <== 0;
    for (var t = 1; t < N; t++) {
        pnl2[t - 1] <== pnl[t - 1] * pnl[t - 1];
        sumP[t] <== sumP[t - 1] + pnl[t - 1];
        sumQ[t] <== sumQ[t - 1] + pnl2[t - 1];
    }
    // S >= 1 exige seulement si une contrainte de Sharpe est demandee. S >= 1 (et non S >= 0)
    // ecarte le cas 0/0 : un portefeuille inactif (S = Q = 0) ne prouve aucun Sharpe.
    // Bornes : |PnL_t| <= K x 2^15 x 2^48 < 2^65, donc |S| <= 15 x 2^65 < 2^69 :
    // S - 1 + 2^70 est dans ]0, 2^71[ sans contrainte, et S - 1 dans [0, 2^69[ avec contrainte.
    component noSharpe = IsZero();
    noSharpe.in <== sharpe_x100;
    component sPos = Num2Bits(72);
    sPos.in <== sumP[N - 1] - 1 + noSharpe.out * (1 << 70);
    signal k2;
    k2 <== sharpe_x100 * sharpe_x100;
    signal s2;
    s2 <== sumP[N - 1] * sumP[N - 1];
    signal lhs;
    lhs <== s2 * (10000 + k2);
    signal rhs;
    rhs <== k2 * M * sumQ[N - 1];
    component sharpeOk = GreaterEqThan(200);
    sharpeOk.in[0] <== lhs;
    sharpeOk.in[1] <== rhs;
    sharpeOk.out === 1;
}

component main {public [acc_start, acc_end, capital, rfloor, ddmax_bps, sharpe_x100]} = Performance(16, 3, 1);
