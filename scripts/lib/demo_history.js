// Historique de demo de 16 periodes, partage par les tests du circuit (jour 4),
// les tests du registre (jour 5) et la demo testnet (jour 6).
// Prix XLM/USD fictifs a 7 decimales, positions en unites (signees), sels fixes.
const PRICES = [1250000n, 1262500n, 1240000n, 1301000n, 1298000n, 1320000n, 1315000n, 1290000n,
                1335000n, 1350000n, 1342000n, 1360000n, 1377000n, 1369000n, 1395000n, 1410000n];
const POSITIONS = [1200, -600, 1000, -300, 1100, 800, 1000, 1200, 1100, -500, 1000, 1100, -400, 1200, 1100, 0];
const CAPITAL = 2_000_000_000n; // 200 USD a 7 decimales
const STEPS = POSITIONS.map((position, i) => ({ position, salt: 77777n + BigInt(i) * 104729n }));

module.exports = { PRICES, POSITIONS, CAPITAL, STEPS };
