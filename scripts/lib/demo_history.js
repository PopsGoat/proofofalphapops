// Historique de demo de 16 periodes pour un portefeuille de 3 actifs, partage par les
// tests du circuit, les tests du registre et la demo testnet.
// Prix d'un lot a 7 decimales (fictifs) : 1 XLM, 0,0001 BTC, 0,001 ETH.
// Positions signees en lots, sels fixes.
const ASSET_NAMES = ["XLM", "BTC", "ETH"];
const XLM = [1250000n, 1262500n, 1240000n, 1301000n, 1298000n, 1320000n, 1315000n, 1290000n,
             1335000n, 1350000n, 1342000n, 1360000n, 1377000n, 1369000n, 1395000n, 1410000n];
const BTC = [45000000n, 45210000n, 44980000n, 45400000n, 45620000n, 45500000n, 45900000n, 46100000n,
             45850000n, 46300000n, 46550000n, 46400000n, 46800000n, 47050000n, 46900000n, 47300000n];
const ETH = [15000000n, 15120000n, 14950000n, 15210000n, 15300000n, 15180000n, 15420000n, 15500000n,
             15380000n, 15600000n, 15710000n, 15650000n, 15820000n, 15900000n, 15840000n, 16010000n];
const PRICES = XLM.map((_, t) => [XLM[t], BTC[t], ETH[t]]);
const POS_XLM = [540, -270, 450, -135, 495, 360, 450, 540, 495, -225, 450, 495, -180, 540, 495, 0];
const POS_BTC = [12, -8, 12, 10, -6, 12, 10, -8, 12, 10, -6, 12, 10, -6, 12, 0];
const POS_ETH = [20, -10, 20, 15, -10, 20, -15, -10, 20, 15, -10, 20, 15, -10, 20, 0];
const POSITIONS = POS_XLM.map((_, t) => [POS_XLM[t], POS_BTC[t], POS_ETH[t]]);
const CAPITAL = 2_000_000_000n; // 200 USD a 7 decimales
// Adresses fixes des tests (comptes du testnet de la demo, publics) : A est le trader,
// B le copieur qui recopie les memes engagements.
const TRADER_A = "GD5ZRXSQJ25WN7RMCCBJ4QMG5O7UOSSWYU4JW65ZEJYRCQUVAWLMDC5H";
const TRADER_B = "GBYIUATSFCBIW3V5CGCEIJ2NWXHNPWCWJHLTR2E23MRHMVRWUENVESXO";
const STEPS = POSITIONS.map((positions, i) => ({ positions, salt: 77777n + BigInt(i) * 104729n }));

module.exports = { ASSET_NAMES, PRICES, POSITIONS, CAPITAL, STEPS, TRADER_A, TRADER_B };
