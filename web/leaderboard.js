(function () {
const S = window.StellarSdk;
const reader = window.ProofOfAlphaReader.makeReader(S);
const EXPLORER = "https://stellar.expert/explorer/testnet";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const short = (h) => (h.length > 20 ? h.slice(0, 8) + "…" + h.slice(-6) : h);
const link = (path, text) => `<a href="${EXPLORER}/${path}" target="_blank" rel="noopener">${text}</a>`;
const pct = (bps) => (Number(bps) / 100).toFixed(2) + " %";
const time = (s) => (s ? new Date(Number(s) * 1000).toISOString().replace("T", " ").slice(0, 16) : "-");

function claimText(c) {
  if (!c) return "-";
  const parts = [];
  if (Number(c.rmin_bps) > -10000) parts.push(`return ≥ ${pct(c.rmin_bps)}`);
  parts.push(`drawdown ≤ ${pct(c.ddmax_bps)}`);
  if (Number(c.sharpe_x100) > 0) parts.push(`Sharpe ≥ ${(Number(c.sharpe_x100) / 100).toFixed(2)}`);
  return parts.join(", ");
}

async function load(registry, names) {
  $("status").textContent = "Reading the Stellar testnet…";
  $("board").hidden = true;
  try {
    const rows = await reader.leaderboard(registry, names);
    const profileUrl = (r) => `index.html?registry=${encodeURIComponent(registry)}&trader=${encodeURIComponent(r.address)}`;
    const label = (r) => `${r.name ? `<a href="${profileUrl(r)}"><b>${esc(r.name)}</b></a><br>` : ""}<a class="mono" href="${profileUrl(r)}">${short(r.address)}</a>`;
    $("rows").innerHTML = rows.map((r, i) => `<tr>
      <td>${i + 1}</td><td>${label(r)}</td><td>${r.commitments}</td>
      <td>${esc(claimText(r.lastClaim))}${r.lastClaim && r.lastClaim.tx ? "<br>" + link(`tx/${r.lastClaim.tx}`, short(r.lastClaim.tx)) : ""}</td>
      <td><span class="pill ${r.badge.kind}">${esc(r.badge.text)}</span>${r.seedOk ? "" : ' <span style="color:#f85149">chain mismatch</span>'}</td>
      <td>${time(r.nextCommit)}</td><td><a href="${profileUrl(r)}">View profile</a></td></tr>`).join("") || `<tr><td colspan="7" class="muted">No trader registered yet.</td></tr>`;
    const all = rows.flatMap((r) => r.claims.map((c) => ({ r, c })));
    $("claims").innerHTML = all.map(({ r, c }) => `<tr><td>${esc(r.name || short(r.address))}</td><td>#${c.from} to #${c.to}</td>
      <td>${Number(c.rmin_bps) > -10000 ? "≥ " + pct(c.rmin_bps) : "-"}</td><td>≤ ${pct(c.ddmax_bps)}</td>
      <td>${Number(c.sharpe_x100) > 0 ? "≥ " + (Number(c.sharpe_x100) / 100).toFixed(2) : "-"}</td>
      <td>${c.tx ? link(`tx/${c.tx}`, short(c.tx)) : "-"}</td></tr>`).join("") || `<tr><td colspan="6" class="muted">No verified claim yet. The first claims come after 16 commitments (about 2 h 40 with 10-minute periods).</td></tr>`;
    $("status").innerHTML = `Registry ${link(`contract/${esc(registry)}`, short(registry))} on testnet · ${rows.length} traders · read ${new Date().toISOString().slice(11, 16)} UTC`;
    $("board").hidden = false;
  } catch (e) {
    $("status").textContent = "Could not read the registry: " + e.message;
  }
}

async function init() {
  const q = new URLSearchParams(location.search);
  let registry = q.get("registry");
  const names = {};
  try {
    const bots = await (await fetch("../deployments/bots.json")).json();
    registry = registry || bots.registry;
    (bots.traders || []).forEach((t) => { names[t.address] = t.name; });
  } catch (e) { /* page ouverte hors du repo : saisie manuelle */ }
  $("registry").value = registry || "";
  $("lookup").addEventListener("submit", (ev) => { ev.preventDefault(); load($("registry").value.trim(), names); });
  if (registry) load(registry, names);
  else $("status").textContent = "Enter a registry contract.";
}

init();
})();
