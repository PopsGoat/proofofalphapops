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

function drawChart(commits) {
  const svg = $("chart");
  const prices = commits.map((c) => Number(c.price));
  if (prices.length < 2) { svg.innerHTML = ""; return; }
  const min = Math.min(...prices), max = Math.max(...prices), span = max - min || 1;
  const x = (i) => 20 + (i * 600) / (prices.length - 1);
  const y = (p) => 160 - ((p - min) / span) * 140;
  const pts = prices.map((p, i) => `${x(i)},${y(p)}`).join(" ");
  svg.innerHTML =
    `<polyline points="${pts}" fill="none" stroke="#58a6ff" stroke-width="2"/>` +
    prices.map((p, i) => `<circle cx="${x(i)}" cy="${y(p)}" r="3" fill="#58a6ff"><title>#${i} ${fmtPrice(p)}</title></circle>`).join("") +
    `<text x="24" y="16" fill="#8b949e" font-size="11">${fmtPrice(max)}</text>` +
    `<text x="24" y="174" fill="#8b949e" font-size="11">${fmtPrice(min)}</text>`;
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
          <div>${fmtUsd(c.capital)}<small>capital (exposure never above it)</small></div>
        </div>
        <div class="muted">Commitments #${c.from} to #${c.to} · verified ${fmtTime(c.verified_at)} UTC
        ${tx ? " · transaction " + link(`tx/${tx}`, short(tx)) : ""}</div>
      </div>`;
    }));
    $("claims").innerHTML = claimsHtml.join("") || `<p class="muted">No verified claim yet.</p>`;

    drawChart(p.commits);
    $("commits").innerHTML = p.commits.map((c, i) =>
      `<tr><td>${i}</td><td>${fmtTime(c.price_time)}</td><td>${fmtPrice(c.price)}</td><td class="muted">hidden</td>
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
