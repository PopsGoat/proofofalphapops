// Lecture du registre ProofOfAlpha sur le testnet, sans portefeuille ni cle :
// uniquement des simulations (lecture seule) et la lecture des evenements.
// Utilise par les pages web, par les tests en ligne de commande (scripts/web_check.js,
// scripts/leaderboard_check.js) et par le snapshot de repli (scripts/snapshot.js).
//
// Le RPC public du testnet refuse les rafales ("preflight queue full; retry later") :
// chaque appel est reessaye avec un delai croissant, et les appels sont faits par petits lots.

(function (root) {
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

function makeReader(S, { rpcUrl = RPC_URL, network = S.Networks.TESTNET, retries = 4, baseDelayMs = 800, concurrency = 3 } = {}) {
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
  async function profile(registry, trader, info) {
    const t = await call(registry, "trader", [addrVal(trader)]);
    if (!t) return null;
    const { epochSecs, assets } = info || (await registryInfo(registry));
    const commits = await pool(Array.from({ length: Number(t.count) }, (_, i) => i), concurrency,
      (i) => call(registry, "get_commit", [addrVal(trader), u32(i)]));
    const claims = await pool(Array.from({ length: Number(t.claims) }, (_, i) => i), concurrency,
      (i) => call(registry, "get_claim", [addrVal(trader), u32(i)]));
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

  function badgeOf(c) {
    if (!c) return { kind: "none", text: "No verified claim yet" };
    if (Number(c.rmin_bps) > 0) return { kind: "gain", text: "Positive return proven" };
    if (Number(c.rmin_bps) > -10000) return { kind: "loss", text: "Loss proven (bounded)" };
    return { kind: "dd", text: "Drawdown-only claim" };
  }

  // Classement : tous les traders inscrits dans le registre (annuaire trader_count / trader_at),
  // avec leur nombre d'engagements, le dernier engagement et leurs declarations verifiees.
  // Les positions ne sont jamais lues : le registre ne les connait pas.
  async function leaderboard(registry, names = {}) {
    const { epochSecs } = await registryInfo(registry);
    const n = Number(await call(registry, "trader_count", []));
    const addrs = await pool(Array.from({ length: n }, (_, i) => i), concurrency, (i) => call(registry, "trader_at", [u32(i)]));
    const rows = [];
    for (const a of addrs) {
      const t = await call(registry, "trader", [addrVal(a)]);
      const count = Number(t.count);
      const last = count ? await call(registry, "get_commit", [addrVal(a), u32(count - 1)]) : null;
      const rawClaims = await pool(Array.from({ length: Number(t.claims) }, (_, i) => i), concurrency,
        (i) => call(registry, "get_claim", [addrVal(a), u32(i)]));
      const claims = [];
      for (const c of rawClaims) claims.push({ ...c, tx: await claimTx(registry, c, a) });
      const lastClaim = claims[claims.length - 1] || null;
      const nextCommit = Number(t.start) + (count ? Number(t.last_epoch) + 1 : 0) * epochSecs;
      rows.push({ address: a, name: names[a] || null, commitments: count, lastCommitTime: last ? Number(last.price_time) : null,
        nextCommit, epochSecs, claims, lastClaim, seedOk: BigInt(t.trader_id) === (await traderId(a)), badge: badgeOf(lastClaim) });
    }
    return sortRows(rows);
  }

  return { call, profile, claimTx, traderId, leaderboard, badgeOf, registryInfo };
}

// Ordre : meilleur rendement prouve par la derniere declaration, puis drawdown, puis nombre d'engagements
function sortRows(rows) {
  const key = (r) => r.lastClaim ? Number(r.lastClaim.rmin_bps) : -1e9;
  return rows.sort((x, y) => key(y) - key(x)
    || (x.lastClaim && y.lastClaim ? Number(x.lastClaim.ddmax_bps) - Number(y.lastClaim.ddmax_bps) : 0)
    || y.commitments - x.commitments);
}

const api = { RPC_URL, makeReader, friendlyError, isBusy, sortRows, pool };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else root.ProofOfAlphaReader = api;
})(typeof window !== "undefined" ? window : globalThis);
