// Lecture du registre ProofOfAlpha sur le testnet, sans portefeuille ni cle :
// uniquement des simulations (lecture seule) et la lecture des evenements.
// Utilise par les pages web, par les tests en ligne de commande (scripts/web_check.js,
// scripts/leaderboard_check.js) et par le snapshot de repli (scripts/snapshot.js).
//
// Le RPC public du testnet refuse les rafales ("preflight queue full; retry later") :
// chaque appel est reessaye avec un delai croissant, et les appels sont faits par petits lots.

(function (root) {
const History = typeof module !== "undefined" && module.exports ? require("./history.js") : root.ProofOfAlphaHistory;
const RPC_URL = "https://soroban-testnet.stellar.org";
// Compte fictif valide pour les simulations : une simulation ne consomme pas de sequence.
const READ_SOURCE = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isBusy = (e) => /queue full|retry later|too many|429|503|502|504|timeout|timed out|fetch failed|network|ECONNRESET|socket/i
  .test(String((e && e.message) || e));

// Message lisible pour la page, a la place de l'erreur brute du RPC.
function friendlyError(e) {
  if (isBusy(e)) return "The public Stellar testnet RPC is busy right now.";
  const m = String((e && e.message) || e);
  if (/not found|MissingValue|non-existent/i.test(m)) return "This contract or address was not found on the Stellar testnet.";
  return "Could not read the Stellar testnet (" + m.slice(0, 120) + ").";
}

// Execute des taches asynchrones avec au plus `limit` en parallele.
async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

function makeReader(S, { rpcUrl = RPC_URL, network = S.Networks.TESTNET, retries = 4, baseDelayMs = 800, concurrency = 5 } = {}) {
  const server = new S.rpc.Server(rpcUrl);

  async function withRetry(fn) {
    for (let n = 0; ; n++) {
      try { return await fn(); } catch (e) {
        if (!isBusy(e) || n >= retries) throw e;
        await sleep(baseDelayMs * 2 ** n + Math.floor(Math.random() * 300));
      }
    }
  }

  async function call(contractId, method, args) {
    return withRetry(async () => {
      const contract = new S.Contract(contractId);
      const source = new S.Account(READ_SOURCE, "0");
      const tx = new S.TransactionBuilder(source, { fee: "100", networkPassphrase: network })
        .addOperation(contract.call(method, ...args))
        .setTimeout(30)
        .build();
      const sim = await server.simulateTransaction(tx);
      if (!S.rpc.Api.isSimulationSuccess(sim)) throw new Error(sim.error || "simulation refusee");
      return S.scValToNative(sim.result.retval);
    });
  }

  const addrVal = (a) => S.nativeToScVal(S.Address.fromString(a), { type: "address" });
  const u32 = (n) => S.nativeToScVal(n, { type: "u32" });

  // trader_id = sha256(XDR de l'adresse), octet de poids fort a 0 : meme calcul que le contrat.
  async function traderId(trader) {
    const xdr = S.Address.fromString(trader).toScVal().toXDR();
    const h = new Uint8Array(S.hash(xdr)); // SHA-256 du SDK : marche aussi hors contexte https
    h[0] = 0;
    return BigInt("0x" + Array.from(h, (b) => b.toString(16).padStart(2, "0")).join(""));
  }

  async function registryInfo(registry) {
    const epochSecs = Number(await call(registry, "epoch_secs", []));
    const assets = (await call(registry, "assets", [])).map((a) => ({
      name: Array.isArray(a.asset) ? String(a.asset[1]) : String(a.asset),
      shift: Number(a.shift),
    }));
    return { epochSecs, assets };
  }

  // Profil complet : tous les engagements et toutes les declarations.
  // onProgress(fait, total) est appele apres chaque lecture d'engagement ou de declaration.
  async function profile(registry, trader, info, { onProgress } = {}) {
    const t = await call(registry, "trader", [addrVal(trader)]);
    if (!t) return null;
    const { epochSecs, assets } = info || (await registryInfo(registry));
    const total = Number(t.count) + Number(t.claims);
    let done = 0;
    const tick = () => { done++; if (onProgress) onProgress(done, total); };
    const commits = await pool(Array.from({ length: Number(t.count) }, (_, i) => i), concurrency,
      async (i) => { const c = await call(registry, "get_commit", [addrVal(trader), u32(i)]); tick(); return c; });
    const claims = await pool(Array.from({ length: Number(t.claims) }, (_, i) => i), concurrency,
      async (i) => { const c = await call(registry, "get_claim", [addrVal(trader), u32(i)]); tick(); return c; });
    // La chaine du trader doit partir de son propre identifiant (protection contre le rejeu)
    const seedOk = BigInt(t.trader_id) === (await traderId(trader));
    return { trader: t, epochSecs, assets, commits, claims, seedOk };
  }

  // Hash de la transaction d'une declaration, retrouve par son evenement au ledger enregistre
  // (le RPC public ne conserve les evenements qu'environ 7 jours : au-dela, null).
  async function claimTx(registry, claim, trader) {
    try {
      const res = await withRetry(() => server.getEvents({
        startLedger: Number(claim.ledger),
        filters: [{ type: "contract", contractIds: [registry] }],
        limit: 50,
      }));
      const ev = res.events.find((e) => e.ledger === Number(claim.ledger)
        && S.scValToNative(e.topic[0]) === "claim_verified"
        && (!trader || String(S.scValToNative(e.topic[1])) === trader)
        && (claim.from === undefined || Number(S.scValToNative(e.value).from) === Number(claim.from)));
      return ev ? ev.txHash : null;
    } catch (e) {
      return null;
    }
  }

  // Hash des transactions de toutes les declarations encore conservees par le RPC, en quelques appels pages
  // (au lieu d'un appel par declaration). Cle : "<adresse>:<from>". Le RPC public garde environ 7 jours.
  async function claimTxMap(registry) {
    const map = new Map();
    const topic = S.nativeToScVal("claim_verified", { type: "symbol" }).toXDR("base64");
    const filters = [{ type: "contract", contractIds: [registry], topics: [[topic, "*"]] }];
    try {
      const health = await withRetry(() => server.getHealth());
      let res = await withRetry(() => server.getEvents({ startLedger: Number(health.oldestLedger) + 1, filters, limit: 1000 }));
      // Le RPC parcourt une tranche de ledgers par appel (environ 10 000) : on suit le curseur
      // jusqu'au dernier ledger. Le numero de ledger est dans les 32 bits hauts du curseur.
      const cursorLedger = (c) => Number(BigInt(String(c).split("-")[0]) >> 32n);
      for (let page = 0; page < 60; page++) {
        for (const e of res.events) {
          const v = S.scValToNative(e.value);
          map.set(`${S.scValToNative(e.topic[1])}:${Number(v.from)}`, e.txHash);
        }
        if (!res.cursor || cursorLedger(res.cursor) >= Number(res.latestLedger)) break;
        const cursor = res.cursor;
        res = await withRetry(() => server.getEvents({ cursor, filters, limit: 1000 }));
      }
    } catch (e) { /* les hash manquants seront repris du snapshot */ }
    return map;
  }

  const badgeOf = History.badgeOf;

  // Classement : tous les traders inscrits dans le registre (annuaire trader_count / trader_at),
  // avec leur nombre d'engagements, le dernier engagement et leurs declarations verifiees.
  // Les positions ne sont jamais lues : le registre ne les connait pas.
  // onProgress(fait, total) est appele apres chaque declaration lue.
  async function leaderboard(registry, names = {}, { onProgress } = {}) {
    const { epochSecs } = await registryInfo(registry);
    const n = Number(await call(registry, "trader_count", []));
    const addrs = (await pool(Array.from({ length: n }, (_, i) => i), concurrency, (i) => call(registry, "trader_at", [u32(i)]))).map(String);
    const traders = await pool(addrs, concurrency, (a) => call(registry, "trader", [addrVal(a)]));
    const lasts = await pool(addrs, concurrency, (a, k) => Number(traders[k].count)
      ? call(registry, "get_commit", [addrVal(a), u32(Number(traders[k].count) - 1)]) : null);
    const txs = await claimTxMap(registry);
    // Toutes les declarations de tous les traders, lues en parallele
    const jobs = addrs.flatMap((a, k) => Array.from({ length: Number(traders[k].claims) }, (_, i) => [k, i]));
    let done = 0;
    if (onProgress) onProgress(0, jobs.length);
    const read = await pool(jobs, concurrency, async ([k, i]) => {
      const c = await call(registry, "get_claim", [addrVal(addrs[k]), u32(i)]);
      done++; if (onProgress) onProgress(done, jobs.length);
      return c;
    });
    const rows = [];
    for (const [k, a] of addrs.entries()) {
      const t = traders[k], count = Number(t.count), last = lasts[k];
      const claims = read.filter((_, j) => jobs[j][0] === k).map((c) => ({ ...c, tx: txs.get(`${a}:${Number(c.from)}`) || null }));
      const lastClaim = claims[claims.length - 1] || null;
      const nextCommit = Number(t.start) + (count ? Number(t.last_epoch) + 1 : 0) * epochSecs;
      rows.push({ address: a, name: names[a] || null, registeredAt: Number(t.start), commitments: count, lastCommitTime: last ? Number(last.price_time) : null,
        nextCommit, epochSecs, claims, lastClaim, seedOk: BigInt(t.trader_id) === (await traderId(a)), badge: badgeOf(lastClaim),
        history: History.summarize(claims, count) });
    }
    return sortRows(rows);
  }

  return { call, profile, claimTx, claimTxMap, traderId, leaderboard, badgeOf, registryInfo };
}

// Ordre d'inscription dans le registre : la page ne classe pas les traders selon leurs resultats.
function sortRows(rows) {
  return rows.sort((x, y) => (x.registeredAt || 0) - (y.registeredAt || 0) || String(x.address).localeCompare(String(y.address)));
}

// Differences entre la lecture live et le snapshot pour un trader : nombre d'engagements, de fenetres,
// contenu d'une fenetre et hash (quand les deux sont connus).
function diffTrader(label, live, saved) {
  const out = [];
  if (!saved) return [`${label}: not in the snapshot`];
  if (Number(live.commitments) !== Number(saved.commitments)) out.push(`${label}: ${live.commitments} commitments live, ${saved.commitments} in the snapshot`);
  if (live.claims.length !== saved.claims.length) out.push(`${label}: ${live.claims.length} verified windows live, ${saved.claims.length} in the snapshot`);
  live.claims.forEach((c, i) => {
    const o = saved.claims[i];
    if (!o) return;
    if (Number(c.from) !== Number(o.from) || Number(c.rmin_bps) !== Number(o.rmin_bps) || Number(c.ddmax_bps) !== Number(o.ddmax_bps))
      out.push(`${label}: window ${i} differs from the snapshot`);
    else if (c.tx && o.tx && c.tx !== o.tx) out.push(`${label}: transaction hash of window ${i} differs from the snapshot`);
  });
  return out;
}

const api = { RPC_URL, makeReader, friendlyError, isBusy, sortRows, pool, diffTrader };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else root.ProofOfAlphaReader = api;
})(typeof window !== "undefined" ? window : globalThis);
