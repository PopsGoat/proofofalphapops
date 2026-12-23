// Snapshot de repli pour les pages web : lit le registre fige des bots (et la demo) sur le testnet,
// en LECTURE SEULE (simulations et evenements, aucune cle, aucune transaction), et ecrit web/snapshot.json.
// Usage : npm run snapshot   (reessaie avec un delai croissant si le RPC public est sature)
const fs = require("fs");
const path = require("path");
const S = require("@stellar/stellar-sdk");
const { makeReader, isBusy, RPC_URL } = require("../web/reader.js");
const History = require("../web/history.js");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "web/snapshot.json");
const bots = require("../deployments/bots.json");
const demo = fs.existsSync(path.join(ROOT, "deployments/demo.json")) ? require("../deployments/demo.json") : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const str = (v) => (typeof v === "bigint" ? v.toString() : v);

// Les hash deja connus sont gardes : le RPC public oublie les evenements au bout d'environ 7 jours.
const previous = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : null;
function knownTx(address, i) {
  const t = previous && [...(previous.traders || []), ...(previous.demo ? [previous.demo] : [])].find((x) => x.address === address);
  return (t && t.claims && t.claims[i] && t.claims[i].tx) || null;
}

async function traderEntry(reader, registry, address, name, info) {
  const p = await reader.profile(registry, address, info);
  if (!p) throw new Error(`trader ${address} absent du registre ${registry}`);
  const claims = [];
  for (const [i, c] of p.claims.entries()) {
    const tx = (await reader.claimTx(registry, c, address)) || knownTx(address, i);
    claims.push({ index: i, from: Number(c.from), to: Number(c.to), capital: str(c.capital), rmin_bps: Number(c.rmin_bps),
      ddmax_bps: Number(c.ddmax_bps), sharpe_x100: Number(c.sharpe_x100), verified_at: Number(c.verified_at), ledger: Number(c.ledger), tx });
  }
  const commits = p.commits.map((c, i) => ({ index: i, price_time: Number(c.price_time), prices: c.prices.map(str), commitment: str(c.commitment) }));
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

(async () => {
  for (let attempt = 1; ; attempt++) {
    try {
      console.log(`Lecture du registre ${bots.registry} (essai ${attempt})`);
      const snap = await take();
      fs.writeFileSync(OUT + ".tmp", JSON.stringify(snap, null, 1) + "\n");
      fs.renameSync(OUT + ".tmp", OUT);
      console.log(`Ecrit web/snapshot.json (${snap.generated_at}, ${snap.traders.length} traders)`);
      return;
    } catch (e) {
      if (!isBusy(e) || attempt >= 5) { console.error("Snapshot impossible : " + e.message); process.exit(1); }
      const wait = 10000 * 2 ** (attempt - 1);
      console.log(`RPC sature (${e.message.slice(0, 80)}), nouvel essai dans ${wait / 1000} s`);
      await sleep(wait);
    }
  }
})();
