pragma circom 2.1.6;

// ProofOfAlpha - jour 4 : circuit de performance.
//
// Le trader prouve, sur N engagements consecutifs de son registre, que :
//   - les positions secretes et les prix redonnent exactement l'accumulateur
//     stocke par le contrat (donc ni positions ni prix ne peuvent etre inventes) ;
//   - le rendement final est >= rmin_bps (en points de base) ;
//   - le drawdown depuis le plus haut reste <= ddmax_bps a chaque periode ;
//   - l'exposition |position x prix| ne depasse jamais LEV x capital.
// Rien n'est revele sur les positions.
//
// Conventions (identiques a scripts/lib/chain.js et au contrat registry) :
//   u_t    = position_t + 32768, dans [0, 65535]
//   c_t    = Poseidon(u_t, sel_t)
//   acc_t  = Poseidon(acc_{t-1}, c_t, prix_t)
//   PnL_t  = position_t x (prix_{t+1} - prix_t)   (position tenue jusqu'a l'engagement suivant)
//   equite_0 = capital, equite_{t+1} = equite_t + PnL_t
// Pas de division : on compare des produits croises.

include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/bitify.circom";
include "circomlib/circuits/comparators.circom";

template Performance(N, LEV) {
    // Prives
    signal input u[N];        // positions decalees
    signal input salt[N];
    signal input price[N];    // prix lus par le contrat (lies a l'accumulateur)

    // Publics
    signal input acc_start;   // accumulateur avant le premier engagement de la fenetre
    signal input acc_end;     // accumulateur apres le dernier
    signal input capital;
    signal input rmin_bps;
    signal input ddmax_bps;

    // --- Bornes des parametres publics
    component capBits = Num2Bits(64);
    capBits.in <== capital - 1;          // 1 <= capital <= 2^64
    component rBits = Num2Bits(16);
    rBits.in <== rmin_bps;
    component ddBits = Num2Bits(14);
    ddBits.in <== ddmax_bps;
    component ddMax = LessEqThan(14);
    ddMax.in[0] <== ddmax_bps;
    ddMax.in[1] <== 10000;
    ddMax.out === 1;

    // --- Positions, prix, levier, chaine de hash
    signal p[N];
    signal expo[N];
    component uBits[N];
    component pBits[N];
    component levHi[N];
    component levLo[N];
    component hc[N];
    component ha[N];
    for (var t = 0; t < N; t++) {
        uBits[t] = Num2Bits(16);
        uBits[t].in <== u[t];
        pBits[t] = Num2Bits(48);
        pBits[t].in <== price[t] - 1;     // 1 <= prix <= 2^48
        p[t] <== u[t] - 32768;

        expo[t] <== p[t] * price[t];
        levHi[t] = Num2Bits(80);
        levHi[t].in <== LEV * capital - expo[t];
        levLo[t] = Num2Bits(80);
        levLo[t].in <== LEV * capital + expo[t];

        hc[t] = Poseidon(2);
        hc[t].inputs[0] <== u[t];
        hc[t].inputs[1] <== salt[t];
        ha[t] = Poseidon(3);
        ha[t].inputs[0] <== (t == 0) ? acc_start : ha[t - 1].out;
        ha[t].inputs[1] <== hc[t].out;
        ha[t].inputs[2] <== price[t];
    }
    acc_end === ha[N - 1].out;

    // --- Equite, plus haut, drawdown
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
        pnl[t - 1] <== p[t - 1] * (price[t] - price[t - 1]);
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

    // --- Rendement : equite_finale x 10000 >= (10000 + rmin) x capital
    component retOk = GreaterEqThan(100);
    retOk.in[0] <== eq[N - 1] * 10000;
    retOk.in[1] <== (10000 + rmin_bps) * capital;
    retOk.out === 1;
}

component main {public [acc_start, acc_end, capital, rmin_bps, ddmax_bps]} = Performance(16, 1);
