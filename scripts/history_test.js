// Tests du resume d'historique (web/history.js) : couverture, chevauchements, capitaux differents.
// Usage : npm run test:history
const assert = require("assert");
const H = require("../web/history.js");
const w = (from, rmin, capital = "2000000000", ddmax = 50) => ({ from, to: from + 15, rmin_bps: rmin, ddmax_bps: ddmax, capital, sharpe_x100: 0 });
let n = 0;
const ok = (label, fn) => { fn(); n++; console.log("OK     " + label); };

ok("couverture : 4 fenetres consecutives sur 70 engagements = 64 / 70", () => {
  const c = H.coverage([w(0, 1), w(16, 1), w(32, 1), w(48, 1)], 70);
  assert.deepStrictEqual([c.covered, c.total], [64, 70]);
  assert.ok(Math.abs(c.pct - 91.4286) < 1e-3);
});
ok("couverture : deux fenetres qui se chevauchent ne comptent pas deux fois (0-15 et 8-23 = 24)", () => {
  assert.strictEqual(H.coverage([w(0, 1), w(8, 1)], 40).covered, 24);
});
ok("couverture : une seule fenetre choisie sur 297 engagements = 16 / 297", () => {
  const c = H.coverage([w(272, 13)], 297);
  assert.deepStrictEqual([c.covered, c.total], [16, 297]);
});
ok("couverture : aucun engagement ni declaration = 0 / 0 (0 %)", () => {
  assert.deepStrictEqual(H.coverage([], 0), { covered: 0, total: 0, pct: 0 });
});
ok("cumul : fenetres sans chevauchement additionnees (146 + 13 + 14 - 21 = 152 points de base)", () => {
  const r = H.provenReturnSum([w(0, 146), w(16, 13), w(32, 14), w(48, -21)]);
  assert.deepStrictEqual([r.shown, r.bps, r.windows, r.ignored], [true, 152, 4, 0]);
});
ok("cumul : en cas de chevauchement, la plus ancienne est gardee et l'autre ignoree", () => {
  const r = H.provenReturnSum([w(8, 500), w(0, 10), w(16, 20)]); // 8-23 chevauche 0-15 et 16-31
  assert.deepStrictEqual([r.shown, r.bps, r.windows, r.ignored], [true, 30, 2, 1]);
});
ok("cumul : a debut egal, la premiere declaree est gardee", () => {
  const r = H.provenReturnSum([w(0, 10), w(0, 99)]);
  assert.deepStrictEqual([r.bps, r.windows, r.ignored], [10, 1, 1]);
});
ok("cumul : masque si les capitaux des fenetres retenues different", () => {
  const r = H.provenReturnSum([w(0, 10, "2000000000"), w(16, 20, "1000000000")]);
  assert.deepStrictEqual([r.shown, r.reason], [false, "different_capital"]);
});
ok("cumul : une fenetre ignoree (chevauchement) au capital different ne masque pas le cumul", () => {
  const r = H.provenReturnSum([w(0, 10, "2000000000"), w(8, 20, "1000000000")]);
  assert.deepStrictEqual([r.shown, r.bps], [true, 10]);
});
ok("cumul : masque sans aucune declaration", () => {
  assert.strictEqual(H.provenReturnSum([]).shown, false);
});
ok("resume : comptes positifs / pertes bornees et pire drawdown d'une fenetre", () => {
  const s = H.summarize([w(0, -155, undefined, 193), w(16, -26, undefined, 50), w(32, 0, undefined, 10), w(48, 17, undefined, 26), w(64, -10000, undefined, 300)], 90);
  assert.deepStrictEqual([s.windows, s.positive, s.bounded_loss, s.non_negative, s.drawdown_only, s.worst_window_drawdown_bps], [5, 1, 2, 1, 1, 300]);
});
ok("badges : libelles de la derniere fenetre", () => {
  assert.strictEqual(H.badgeOf(w(0, 17)).text, "Last window: positive return proven");
  assert.strictEqual(H.badgeOf(w(0, -22)).text, "Last window: loss proven (bounded)");
  assert.strictEqual(H.badgeOf(null).kind, "none");
});
ok("formulation des pages : bandeau sur les prix de l'oracle Reflector testnet, aucune formule interdite", () => {
  const fs = require("fs"), path = require("path");
  const dir = path.join(__dirname, "..", "web");
  const text = fs.readdirSync(dir).filter((f) => /\.(html|js)$/.test(f)).map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("\n");
  assert.ok(text.includes("Simulated trader: paper trading on Reflector testnet oracle prices ("), "bandeau du profil");
  for (const bad of [/real Reflector/i, /real prices/i, /vrais prix/i, /prix r[eé]els/i, /annuali[sz]ed/i, /scalable/i, /easily extensible/i])
    assert.ok(!bad.test(text), "formule interdite dans web/ : " + bad);
});
ok("comparaison live / snapshot : identique, fenetre en plus, hash different, hash absent en direct", () => {
  const { diffTrader } = require("../web/reader.js");
  const c = (from, tx) => ({ from, to: from + 15, rmin_bps: 10, ddmax_bps: 20, tx });
  const saved = { commitments: 40, claims: [c(0, "a".repeat(64)), c(16, "b".repeat(64))] };
  assert.deepStrictEqual(diffTrader("x", { commitments: 40, claims: [c(0, "a".repeat(64)), c(16, "b".repeat(64))] }, saved), []);
  assert.deepStrictEqual(diffTrader("x", { commitments: 40, claims: [c(0, null), c(16, "b".repeat(64))] }, saved), []); // hash oublie par le RPC
  assert.strictEqual(diffTrader("x", { commitments: 56, claims: [c(0, null), c(16, null), c(32, null)] }, saved).length, 2);
  assert.ok(/hash/.test(diffTrader("x", { commitments: 40, claims: [c(0, "c".repeat(64)), c(16, null)] }, saved)[0]));
  assert.ok(/not in the snapshot/.test(diffTrader("x", { commitments: 1, claims: [] }, null)[0]));
});
ok("pages : le snapshot s'affiche avant la lecture live, sans message d'erreur bloquant", () => {
  const fs = require("fs"), path = require("path");
  for (const f of ["leaderboard.js", "app.js"]) {
    const src = fs.readFileSync(path.join(__dirname, "..", "web", f), "utf8");
    assert.ok(src.indexOf("Reading the chain live in the background") > -1 && src.indexOf("Reading the chain live in the background") < src.indexOf("for (let i = 0; i < LIVE_ATTEMPTS"), f + " : snapshot d'abord");
    assert.ok(src.includes("Live check: ") && src.includes("Live read at ") && src.includes("the live RPC is busy"), f + " : textes du bandeau");
    assert.ok(!/Could not read the registry/.test(src), f + " : ancien message d'erreur brut");
  }
});
console.log(`Tous les tests du resume d'historique passent (${n}).`);
