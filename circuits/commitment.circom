pragma circom 2.1.6;

// ProofOfAlpha - jour 1 : circuit jouet.
// Prouve qu'on connait (position, sel) tels que Poseidon(position, sel) = engagement,
// sans reveler la position ni le sel. C'est la brique de base du projet :
// chaque periode, le trader publiera un engagement de ce type sur Stellar.

include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/bitify.circom";

template Commitment() {
    signal input position;    // prive : taille de la position, entier de 0 a 65535 (codage decale plus tard)
    signal input salt;        // prive : nombre aleatoire qui empeche de deviner la position
    signal input commitment;  // public : l'engagement publie on-chain

    // Verifie que la position tient sur 16 bits (evite les valeurs absurdes)
    component range = Num2Bits(16);
    range.in <== position;

    // Recalcule l'engagement et impose l'egalite
    component h = Poseidon(2);
    h.inputs[0] <== position;
    h.inputs[1] <== salt;
    commitment === h.out;
}

component main {public [commitment]} = Commitment();
