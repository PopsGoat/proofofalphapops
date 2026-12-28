(function () {
const { makeReader, friendlyError, diffTrader } = window.ProofOfAlphaReader;

const S = window.StellarSdk;
const reader = makeReader(S, { retries: 3, concurrency: 5 });
const EXPLORER = "https://stellar.expert/explorer/testnet";
const DECIMALS = 7;
const $ = (id) => document.getElementById(id);

const fmtPrice = (p) => (Number(p) / 10 ** DECIMALS).toFixed(4);
const fmtUsd = (v) => (Number(v) / 10 ** DECIMALS).toLocaleString("en-US", { style: "currency", currency: "USD" });
const fmtPct = (bps) => (Number(bps) / 100).toFixed(2) + " %";
const fmtTime = (s) => new Date(Number(s) * 1000).toISOString().replace("T", " ").slice(0, 19);
const short = (h) => (h.length > 20 ? h.slice(0, 10) + "…" + h.slice(-8) : h);
const link = (path, text) => `<a href="${EXPLORER}/${path}" target="_blank" rel="noopener">${text}</a>`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const COLORS = ["#58a6ff", "#f0883e", "#a371f7"];

// Une courbe par actif, prix ramenes a un indice 100 a la premiere periode.
function drawChart(commits, assets) {
  const svg = $("chart");
  if (commits.length < 2) { svg.innerHTML = ""; return; }
  const series = assets.map((_, k) => commits.map((c) => (100 * Number(c.prices[k])) / Number(commits[0].prices[k])));
  const all = series.flat();
  const min = Math.min(...all), max = Math.max(...all), span = max - min || 1;
  const x = (i) => 20 + (i * 600) / (commits.length - 1);
  const y = (v) => 160 - ((v - min) / span) * 140;
  svg.innerHTML = series.map((ser, k) =>
    `<polyline points="${ser.map((v, i) => `${x(i)},${y(v)}`).join(" ")}" fill="none" stroke="${COLORS[k % 3]}" stroke-width="2"/>` +
    ser.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="2.5" fill="${COLORS[k % 3]}"><title>${esc(assets[k].name)} #${i} ${v.toFixed(2)}</title></circle>`).join("")).join("") +
    `<text x="24" y="16" fill="#8b949e" font-size="11">${max.toFixed(1)}</text>` +
    `<text x="24" y="174" fill="#8b949e" font-size="11">${min.toFixed(1)}</text>`;
  $("legend").innerHTML = "Prices indexed to 100 at the first commitment: " +
    assets.map((a, k) => `<span style="color:${COLORS[k % 3]}">${esc(a.name)}</span>`).join(" · ");
}

const LIVE_ATTEMPTS = 3;
const LIVE_DELAYS_MS = [0, 3000, 8000];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let snapshot = null; // web/snapshot.json, lu une fois
async function getSnapshot() {
  if (snapshot === null) {
    try { snapshot = await (await fetch("snapshot.json", { cache: "no-store" })).json(); } catch (e) { snapshot = false; }
  }
  return snapshot || null;
}

// Profil tire du snapshot (meme forme que reader.profile), ou null s'il n'y est pas
function profileFromSnapshot(snap, registry, trader) {
  let t = null, epochSecs, assets;
  if (snap.registry === registry) { t = snap.traders.find((x) => x.address === trader); epochSecs = snap.epoch_secs; assets = snap.assets; }
  else if (snap.demo && snap.demo.registry === registry && snap.demo.address === trader) { t = snap.demo; epochSecs = snap.demo.epoch_secs; assets = snap.demo.assets; }
  if (!t) return null;
  return { trader: { start: t.registered_at, count: t.commitments }, epochSecs, assets, commits: t.commits, claims: t.claims, seedOk: t.seed_ok };
}

function render(registry, trader, p, source) {
  $("p-trader").innerHTML = link(`account/${esc(trader)}`, esc(trader));
  $("p-start").textContent = fmtTime(p.trader.start);
  $("p-count").textContent = p.trader.count;
  $("p-epoch").textContent = p.epochSecs + " s";
  // Bandeau : donnees de demo (oracle simule) ou traders simules sur les prix de l'oracle Reflector testnet
  $("banner").textContent = p.epochSecs < 120
    ? `Demo data (simulated oracle, ${p.epochSecs}-second periods)`
    : `Simulated trader: paper trading on Reflector testnet oracle prices (${p.epochSecs / 60}-minute periods)`;
  $("p-seed").innerHTML = p.seedOk
    ? `<span class="badge" title="The hash chain starts from Poseidon(sha256(address)), so another account cannot replay this trader's proofs">verified</span>`
    : `<span style="color:#f85149">mismatch</span>`;
  $("history").innerHTML = window.ProofOfAlphaHistoryView.historyHtml("", window.ProofOfAlphaHistory.summarize(p.claims, Number(p.trader.count)));
  $("claims").innerHTML = p.claims.map((c, i) => `<div class="claim">
      <div class="badge">Verified on-chain by zero-knowledge proof · claim #${i}</div>
      <div class="big">
        ${Number(c.rmin_bps) > -10000 ? `<div>≥ ${fmtPct(c.rmin_bps)}<small>return</small></div>` : ""}
        <div>≤ ${fmtPct(c.ddmax_bps)}<small>max drawdown</small></div>
        ${Number(c.sharpe_x100) > 0 ? `<div>≥ ${(Number(c.sharpe_x100) / 100).toFixed(2)}<small>Sharpe per period</small></div>` : ""}
        <div>${fmtUsd(c.capital)}<small>capital (gross exposure never above it)</small></div>
      </div>
      <div class="muted">Window: commitments ${c.from}-${c.to} · verified ${fmtTime(c.verified_at)} UTC
      ${c.tx ? " · transaction " + link(`tx/${c.tx}`, short(c.tx)) : ""}</div>
    </div>`).join("") || `<p class="muted">No verified claim yet.</p>`;

  drawChart(p.commits, p.assets);
  $("commits").innerHTML = p.commits.map((c, i) =>
    `<tr><td>${i}</td><td>${fmtTime(c.price_time)}</td><td>${c.prices.map((v, k) => `${esc(p.assets[k].name)} ${fmtPrice(v)}`).join(" · ")}</td><td class="muted">hidden</td>
     <td class="mono" title="${esc(c.commitment)}">${short(c.commitment.toString())}</td></tr>`).join("");

  const reg = `Registry ${link(`contract/${esc(registry)}`, short(registry))} on testnet`;
  $("status").innerHTML = source.live
    ? `${reg} · live read at ${hhmm()} UTC.`
    : `${reg} · on-chain data saved by npm run snapshot at ${esc(fmtAt(source.at))} UTC; every transaction link can be checked on stellar.expert.`;
  $("profile").hidden = false;
}

const hhmm = () => new Date().toISOString().slice(11, 16);
const fmtAt = (iso) => String(iso).replace("T", " ").slice(0, 16);

// Bandeau : texte, progression de la lecture live, bouton "Retry live"
function bar(text, { progress = "", retry = false } = {}) {
  $("snaptext").textContent = text;
  $("progress").textContent = progress;
  $("retry").hidden = !retry;
  $("snapbar").hidden = false;
}

let runId = 0; // un nouveau chargement rend caduque une lecture live encore en cours

// 1. Le snapshot s'affiche tout de suite. 2. La lecture live tourne en arriere-plan et le remplace si elle reussit.
async function load(registry, trader) {
  const run = ++runId;
  $("diff").hidden = true;
  const snap = await getSnapshot();
  const savedProfile = snap ? profileFromSnapshot(snap, registry, trader) : null;
  if (savedProfile) {
    render(registry, trader, savedProfile, { live: false, at: snap.generated_at });
    bar(`Snapshot taken at ${fmtAt(snap.generated_at)} UTC. Reading the chain live in the background…`);
  } else {
    $("profile").hidden = true;
    $("status").textContent = "";
    bar("Reading the Stellar testnet live…");
  }
  let lastError = null;
  for (let i = 0; i < LIVE_ATTEMPTS; i++) {
    await sleep(LIVE_DELAYS_MS[i]);
    if (run !== runId) return;
    if (i > 0) $("progress").textContent = `Live check: retrying (attempt ${i + 1} of ${LIVE_ATTEMPTS})…`;
    try {
      const p = await reader.profile(registry, trader, null, {
        onProgress: (done, total) => { if (run === runId) $("progress").textContent = `Live check: ${done} / ${total} reads (commitments and claims)`; },
      });
      if (run !== runId) return;
      if (!p) { $("status").textContent = "This address is not registered in this registry."; bar("Live read: trader not found."); return; }
      const txs = await reader.claimTxMap(registry);
      p.claims.forEach((c, k) => {
        // Un hash que le RPC ne renvoie plus (evenements de plus de ~7 jours) est repris du snapshot
        const old = savedProfile && savedProfile.claims[k];
        c.tx = txs.get(`${trader}:${Number(c.from)}`) || (old && Number(old.from) === Number(c.from) ? old.tx : null) || null;
      });
      if (run !== runId) return;
      const diffs = savedProfile ? diffTrader("this trader", { commitments: Number(p.trader.count), claims: p.claims },
        { commitments: Number(savedProfile.trader.count), claims: savedProfile.claims }) : [];
      render(registry, trader, p, { live: true });
      bar(`Live read at ${hhmm()} UTC`);
      if (diffs.length) {
        $("diff").textContent = "The live data differs from the snapshot (the live data is shown): " + diffs.slice(0, 8).join("; ") + (diffs.length > 8 ? ` (+${diffs.length - 8} more)` : "");
        $("diff").hidden = false;
      }
      return;
    } catch (e) {
      lastError = e;
    }
  }
  if (run !== runId) return;
  if (savedProfile) bar(`Snapshot taken at ${fmtAt(snap.generated_at)} UTC - the live RPC is busy`, { retry: true });
  else {
    $("status").textContent = friendlyError(lastError) + " Please try again in a minute.";
    bar("No saved snapshot for this trader.", { retry: true });
  }
}

async function init() {
  const q = new URLSearchParams(location.search);
  let registry = q.get("registry"), trader = q.get("trader");
  if (!registry || !trader) {
    try {
      const demo = await (await fetch("../deployments/demo.json")).json();
      registry = registry || demo.registry;
      trader = trader || demo.trader;
    } catch (e) {
      // site publie sans deployments/ : le snapshot donne la demo
      const snap = await getSnapshot();
      if (snap && snap.demo) { registry = registry || snap.demo.registry; trader = trader || snap.demo.address; }
    }
  }
  $("registry").value = registry || "";
  $("trader").value = trader || "";
  $("lookup").addEventListener("submit", (ev) => {
    ev.preventDefault();
    load($("registry").value.trim(), $("trader").value.trim());
  });
  $("retry").addEventListener("click", () => load($("registry").value.trim(), $("trader").value.trim()));
  if (registry && trader) load(registry, trader);
  else $("status").textContent = "Enter a registry contract and a trader address.";
}

init();
})();
