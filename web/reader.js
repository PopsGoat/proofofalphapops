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

  async function profile(registry, trader) {
    const addr = S.nativeToScVal(S.Address.fromString(trader), { type: "address" });
    const u32 = (n) => S.nativeToScVal(n, { type: "u32" });
    const t = await call(registry, "trader", [addr], trader);
    if (!t) return null;
    const epochSecs = Number(await call(registry, "epoch_secs", [], trader));
    const commits = await Promise.all(
      Array.from({ length: t.count }, (_, i) => call(registry, "get_commit", [addr, u32(i)], trader)));
    const claims = await Promise.all(
      Array.from({ length: t.claims }, (_, i) => call(registry, "get_claim", [addr, u32(i)], trader)));
    return { trader: t, epochSecs, commits, claims };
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

  return { call, profile, claimTx };
}

const api = { RPC_URL, makeReader };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else root.ProofOfAlphaReader = api;
})(typeof window !== "undefined" ? window : globalThis);
