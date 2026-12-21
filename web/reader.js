// Lecture du registre ProofOfAlpha sur le testnet, sans portefeuille ni cle :
// uniquement des simulations (lecture seule) et la lecture des evenements.
// Utilise par la page web et par le test en ligne de commande (scripts/web_check.js).

(function (root) {
const RPC_URL = "https://soroban-testnet.stellar.org";

function makeReader(S, { rpcUrl = RPC_URL, network = S.Networks.TESTNET } = {}) {
  const server = new S.rpc.Server(rpcUrl);

  async function call(contractId, method, args, sourceAddress) {
    const contract = new S.Contract(contractId);
    // Compte source fictif : une simulation ne consomme pas de numero de sequence.
    const source = new S.Account(sourceAddress, "0");
    const tx = new S.TransactionBuilder(source, { fee: "100", networkPassphrase: network })
      .addOperation(contract.call(method, ...args))
      .setTimeout(30)
      .build();
    const sim = await server.simulateTransaction(tx);
    if (!S.rpc.Api.isSimulationSuccess(sim)) throw new Error(sim.error || "simulation refusee");
    return S.scValToNative(sim.result.retval);
  }

  // trader_id = sha256(XDR de l'adresse), octet de poids fort a 0 : meme calcul que le contrat.
  async function traderId(trader) {
    const xdr = S.Address.fromString(trader).toScVal().toXDR();
    const h = new Uint8Array(S.hash(xdr)); // SHA-256 du SDK : marche aussi hors contexte https
    h[0] = 0;
    return BigInt("0x" + Array.from(h, (b) => b.toString(16).padStart(2, "0")).join(""));
  }

  async function profile(registry, trader) {
    const addr = S.nativeToScVal(S.Address.fromString(trader), { type: "address" });
    const u32 = (n) => S.nativeToScVal(n, { type: "u32" });
    const t = await call(registry, "trader", [addr], trader);
    if (!t) return null;
    const epochSecs = Number(await call(registry, "epoch_secs", [], trader));
    const assets = (await call(registry, "assets", [], trader)).map((a) => ({
      name: Array.isArray(a.asset) ? String(a.asset[1]) : String(a.asset),
      shift: Number(a.shift),
    }));
    const commits = await Promise.all(
      Array.from({ length: t.count }, (_, i) => call(registry, "get_commit", [addr, u32(i)], trader)));
    const claims = await Promise.all(
      Array.from({ length: t.claims }, (_, i) => call(registry, "get_claim", [addr, u32(i)], trader)));
    // La chaine du trader doit partir de son propre identifiant (protection contre le rejeu)
    const seedOk = BigInt(t.trader_id) === (await traderId(trader));
    return { trader: t, epochSecs, assets, commits, claims, seedOk };
  }

  // Hash de la transaction d'une declaration, retrouve par son evenement au ledger enregistre
  // (le RPC public conserve les evenements environ 7 jours).
  async function claimTx(registry, claim) {
    try {
      const res = await server.getEvents({
        startLedger: claim.ledger,
        filters: [{ type: "contract", contractIds: [registry] }],
        limit: 20,
      });
      const ev = res.events.find((e) => e.ledger === claim.ledger && S.scValToNative(e.topic[0]) === "claim_verified");
      return ev ? ev.txHash : null;
    } catch (e) {
      return null;
    }
  }

  // Classement : tous les traders inscrits dans le registre (annuaire trader_count / trader_at),
  // avec leurs engagements et leurs declarations verifiees. Les positions ne sont jamais lues :
  // le registre ne les connait pas.
  async function leaderboard(registry, names = {}) {
    const anyAddr = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
    const n = Number(await call(registry, "trader_count", [], anyAddr));
    const addrs = await Promise.all(Array.from({ length: n }, (_, i) =>
      call(registry, "trader_at", [S.nativeToScVal(i, { type: "u32" })], anyAddr)));
    const rows = await Promise.all(addrs.map(async (a) => {
      const p = await profile(registry, a);
      const last = p.commits[p.commits.length - 1];
      const claims = await Promise.all(p.claims.map(async (c) => ({ ...c, tx: await claimTx(registry, c) })));
      const lastClaim = claims[claims.length - 1] || null;
      const nextCommit = Number(p.trader.start) + (p.trader.count ? (Number(p.trader.last_epoch) + 1) : 0) * p.epochSecs;
      return { address: a, name: names[a] || null, commitments: Number(p.trader.count), lastCommitTime: last ? Number(last.price_time) : null,
        nextCommit, epochSecs: p.epochSecs, claims, lastClaim, seedOk: p.seedOk, badge: badgeOf(lastClaim) };
    }));
    // Ordre : meilleur rendement prouve par la derniere declaration, puis drawdown, puis nombre d'engagements
    const key = (r) => r.lastClaim ? Number(r.lastClaim.rmin_bps) : -1e9;
    rows.sort((x, y) => key(y) - key(x) || (x.lastClaim && y.lastClaim ? Number(x.lastClaim.ddmax_bps) - Number(y.lastClaim.ddmax_bps) : 0) || y.commitments - x.commitments);
    return rows;
  }

  function badgeOf(c) {
    if (!c) return { kind: "none", text: "No verified claim yet" };
    if (Number(c.rmin_bps) > 0) return { kind: "gain", text: "Positive return proven" };
    if (Number(c.rmin_bps) > -10000) return { kind: "loss", text: "Loss proven (bounded)" };
    return { kind: "dd", text: "Drawdown-only claim" };
  }

  return { call, profile, claimTx, traderId, leaderboard, badgeOf };
}

const api = { RPC_URL, makeReader };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else root.ProofOfAlphaReader = api;
})(typeof window !== "undefined" ? window : globalThis);
