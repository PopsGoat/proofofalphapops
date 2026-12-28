// Snapshot de repli pour les pages web : lit le registre fige des bots (et la demo) sur le testnet,
// en LECTURE SEULE (simulations et evenements, aucune cle, aucune transaction), et ecrit web/snapshot.json.
// Usage : npm run snapshot   (reessaie avec un delai croissant si le RPC public est sature)
// FUSION : le nouveau snapshot part de l'ancien. Une declaration deja enregistree n'est jamais supprimee,
// et un hash que le RPC ne renvoie plus (evenements de plus de ~7 jours) est repris de l'ancien fichier.
// Le fichier n'est ecrit que si chaque trader garde au moins autant de fenetres et tous ses hash connus.
// SNAPSHOT_OUT=<fichier> ecrit ailleurs (essai a blanc) ; l'ancien snapshot lu reste web/snapshot.json.
const fs = require("fs");
const path = require("path");
const S = require("@stellar/stellar-sdk");
const { makeReader, isBusy, RPC_URL } = require("../web/reader.js");
const History = require("../web/history.js");

const ROOT = path.join(__dirname, "..");
const PREV_FILE = process.env.SNAPSHOT_PREV ? path.resolve(process.env.SNAPSHOT_PREV) : path.join(ROOT, "web/snapshot.json");
const OUT = process.env.SNAPSHOT_OUT ? path.resolve(process.env.SNAPSHOT_OUT) : PREV_FILE;
const bots = require("../deployments/bots.json");
const demo = fs.existsSync(path.join(ROOT, "deployments/demo.json")) ? require("../deployments/demo.json") : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const str = (v) => (typeof v === "bigint" ? v.toString() : v);

// Les hash deja connus sont gardes : le RPC public oublie les evenements au bout d'environ 7 jours.
const previous = fs.existsSync(PREV_FILE) ? JSON.parse(fs.readFileSync(PREV_FILE, "utf8")) : null;
// Entree precedente du meme trader dans le meme registre (la demo change de registre a chaque npm run demo)
function previousEntry(registry, address) {
  if (!previous) return null;
  if (previous.registry === registry) return (previous.traders || []).find((x) => x.address === address) || null;
  if (previous.demo && previous.demo.registry === registry && previous.demo.address === address) return previous.demo;
  return null;
}
const sameWindow = (a, b) => a.from === b.from && a.to === b.to && a.rmin_bps === b.rmin_bps && a.ddmax_bps === b.ddmax_bps
  && a.sharpe_x100 === b.sharpe_x100 && String(a.capital) === String(b.capital);

async function traderEntry(reader, registry, address, name, info) {
  const p = await reader.profile(registry, address, info);
  if (!p) throw new Error(`trader ${address} absent du registre ${registry}`);
  const prev = previousEntry(registry, address);
  const prevClaims = (prev && prev.claims) || [];
  const claims = [];
  for (const [i, c] of p.claims.entries()) {
    const entry = { index: i, from: Number(c.from), to: Number(c.to), capital: str(c.capital), rmin_bps: Number(c.rmin_bps),
      ddmax_bps: Number(c.ddmax_bps), sharpe_x100: Number(c.sharpe_x100), verified_at: Number(c.verified_at), ledger: Number(c.ledger), tx: null };
    const old = prevClaims[i];
    if (old && !sameWindow(old, entry)) throw new Error(`${name || address} : la declaration ${i} de la chaine differe de celle du snapshot existant`);
    entry.tx = (await reader.claimTx(registry, c, address)) || (old && old.tx) || null;
    if (old && old.tx && entry.tx !== old.tx) throw new Error(`${name || address} : hash different pour la declaration ${i}`);
    claims.push(entry);
  }
  // Une declaration presente dans l'ancien snapshot mais plus renvoyee par la chaine est conservee telle quelle
  for (let i = claims.length; i < prevClaims.length; i++) claims.push(prevClaims[i]);
  const commits = p.commits.map((c, i) => ({ index: i, price_time: Number(c.price_time), prices: c.prices.map(str), commitment: str(c.commitment) }));
  for (let i = commits.length; i < ((prev && prev.commits) || []).length; i++) commits.push(prev.commits[i]);
  const n = commits.length;
  return {
    name: name || null, address, registered_at: Number(p.trader.start), commitments: n, claims_count: claims.length,
    last_commit_time: n ? commits[n - 1].price_time : null,
    next_commit: Number(p.trader.start) + (n ? Number(p.trader.last_epoch) + 1 : 0) * p.epochSecs,
    seed_ok: p.seedOk, last_claim: claims[claims.length - 1] || null,
    history: History.summarize(claims, n), // calcule a partir des seules declarations verifiees
    claims, commits,
  };
}

async function take() {
  const reader = makeReader(S, { retries: 6, baseDelayMs: 1500, concurrency: 2 });
  const info = await reader.registryInfo(bots.registry);
  const count = Number(await reader.call(bots.registry, "trader_count", []));
  const names = Object.fromEntries((bots.traders || []).map((t) => [t.address, t.name]));
  const traders = [];
  for (let i = 0; i < count; i++) {
    const a = String(await reader.call(bots.registry, "trader_at", [S.nativeToScVal(i, { type: "u32" })]));
    traders.push(await traderEntry(reader, bots.registry, a, names[a], info));
    console.log(`  ${names[a] || a} : ${traders[i].commitments} engagements, ${traders[i].claims_count} declarations`);
  }
  let demoEntry = null;
  if (demo) {
    const dinfo = await reader.registryInfo(demo.registry);
    demoEntry = { registry: demo.registry, epoch_secs: dinfo.epochSecs, assets: dinfo.assets,
      ...(await traderEntry(reader, demo.registry, demo.trader, "demo", dinfo)) };
  }
  return {
    schema: 2, generated_at: new Date().toISOString(), network: "testnet", rpc: RPC_URL, read_only: true,
    registry: bots.registry, verifier: bots.verifier, oracle: bots.oracle, oracle_id: bots.oracle_id,
    epoch_secs: info.epochSecs, assets: info.assets, traders, demo: demoEntry,
  };
}

// Controle avant ecriture : aucun trader ne perd de fenetre, et chaque hash deja connu est conserve a l'identique.
function checkMerge(snap) {
  if (!previous) return;
  const pairs = [];
  if (previous.registry === snap.registry) for (const t of previous.traders || []) pairs.push([t, snap.traders.find((x) => x.address === t.address), t.name || t.address]);
  if (previous.demo && snap.demo && previous.demo.registry === snap.demo.registry) pairs.push([previous.demo, snap.demo, "demo"]);
  for (const [old, now, label] of pairs) {
    if (!now) throw new Error(`${label} a disparu du nouveau snapshot`);
    if (now.claims.length < old.claims.length) throw new Error(`${label} : ${now.claims.length} fenetres au lieu de ${old.claims.length}`);
    old.claims.forEach((c, i) => { if (c.tx && now.claims[i].tx !== c.tx) throw new Error(`${label} : hash de la declaration ${i} perdu`); });
    const kept = old.claims.filter((c) => c.tx).length, withTx = now.claims.filter((c) => c.tx).length;
    console.log(`  ${label} : fenetres ${old.claims.length} -> ${now.claims.length}, hash ${kept} -> ${withTx}, engagements ${old.commitments} -> ${now.commitments}`);
  }
}

(async () => {
  for (let attempt = 1; ; attempt++) {
    try {
      console.log(`Lecture du registre ${bots.registry} (essai ${attempt})`);
      const snap = await take();
      checkMerge(snap);
      fs.writeFileSync(OUT + ".tmp", JSON.stringify(snap, null, 1) + "\n");
      fs.renameSync(OUT + ".tmp", OUT);
      console.log(`Ecrit ${path.relative(ROOT, OUT)} (${snap.generated_at}, ${snap.traders.length} traders)`);
      return;
    } catch (e) {
      if (!isBusy(e) || attempt >= 5) { console.error("Snapshot impossible : " + e.message); process.exit(1); }
      const wait = 10000 * 2 ** (attempt - 1);
      console.log(`RPC sature (${e.message.slice(0, 80)}), nouvel essai dans ${wait / 1000} s`);
      await sleep(wait);
    }
  }
})();
