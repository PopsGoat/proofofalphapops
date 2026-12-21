(function () {
const { makeReader } = window.ProofOfAlphaReader;

const S = window.StellarSdk;
const reader = makeReader(S);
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

async function load(registry, trader) {
  $("status").textContent = "Reading the Stellar testnet…";
  $("profile").hidden = true;
  try {
    const p = await reader.profile(registry, trader);
    if (!p) { $("status").textContent = "This address is not registered in this registry."; return; }
    $("p-trader").innerHTML = link(`account/${esc(trader)}`, esc(trader));
    $("p-start").textContent = fmtTime(p.trader.start);
    $("p-count").textContent = p.trader.count;
    $("p-epoch").textContent = p.epochSecs + " s";
    // Bandeau : donnees de demo (oracle simule) ou traders simules sur les vrais prix Reflector
    $("banner").textContent = p.epochSecs < 120
      ? `Demo data (simulated oracle, ${p.epochSecs}-second periods)`
      : `Simulated trader: paper trading on real Reflector prices (${p.epochSecs / 60}-minute periods)`;
    $("p-seed").innerHTML = p.seedOk
      ? `<span class="badge" title="The hash chain starts from Poseidon(sha256(address)), so another account cannot replay this trader's proofs">verified</span>`
      : `<span style="color:#f85149">mismatch</span>`;

    const claimsHtml = await Promise.all(p.claims.map(async (c, i) => {
      const tx = await reader.claimTx(registry, c);
      return `<div class="claim">
        <div class="badge">Verified on-chain by zero-knowledge proof · claim #${i}</div>
        <div class="big">
          ${Number(c.rmin_bps) > -10000 ? `<div>≥ ${fmtPct(c.rmin_bps)}<small>return</small></div>` : ""}
          <div>≤ ${fmtPct(c.ddmax_bps)}<small>max drawdown</small></div>
          ${Number(c.sharpe_x100) > 0 ? `<div>≥ ${(Number(c.sharpe_x100) / 100).toFixed(2)}<small>Sharpe per period</small></div>` : ""}
          <div>${fmtUsd(c.capital)}<small>capital (gross exposure never above it)</small></div>
        </div>
        <div class="muted">Commitments #${c.from} to #${c.to} · verified ${fmtTime(c.verified_at)} UTC
        ${tx ? " · transaction " + link(`tx/${tx}`, short(tx)) : ""}</div>
      </div>`;
    }));
    $("claims").innerHTML = claimsHtml.join("") || `<p class="muted">No verified claim yet.</p>`;

    drawChart(p.commits, p.assets);
    $("commits").innerHTML = p.commits.map((c, i) =>
      `<tr><td>${i}</td><td>${fmtTime(c.price_time)}</td><td>${c.prices.map((v, k) => `${esc(p.assets[k].name)} ${fmtPrice(v)}`).join(" · ")}</td><td class="muted">hidden</td>
       <td class="mono" title="${esc(c.commitment)}">${short(c.commitment.toString())}</td></tr>`).join("");

    $("status").innerHTML = `Registry ${link(`contract/${esc(registry)}`, short(registry))} on testnet.`;
    $("profile").hidden = false;
  } catch (e) {
    $("status").textContent = "Could not read the registry: " + e.message;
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
    } catch (e) { /* page ouverte hors du repo : saisie manuelle */ }
  }
  $("registry").value = registry || "";
  $("trader").value = trader || "";
  $("lookup").addEventListener("submit", (ev) => {
    ev.preventDefault();
    load($("registry").value.trim(), $("trader").value.trim());
  });
  if (registry && trader) load(registry, trader);
  else $("status").textContent = "Enter a registry contract and a trader address.";
}

init();
})();
