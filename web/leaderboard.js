(function () {
const S = window.StellarSdk;
const R = window.ProofOfAlphaReader;
const reader = R.makeReader(S, { retries: 3, concurrency: 5 });
const EXPLORER = "https://stellar.expert/explorer/testnet";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const short = (h) => (h.length > 20 ? h.slice(0, 8) + "…" + h.slice(-6) : h);
const link = (path, text) => `<a href="${EXPLORER}/${path}" target="_blank" rel="noopener">${text}</a>`;
const pct = (bps) => (Number(bps) / 100).toFixed(2) + " %";
const time = (s) => (s ? new Date(Number(s) * 1000).toISOString().replace("T", " ").slice(0, 16) : "-");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIVE_ATTEMPTS = 3;
const LIVE_DELAYS_MS = [0, 3000, 8000];

let snapshot = null; // web/snapshot.json, lu une fois
async function getSnapshot() {
  if (snapshot === null) {
    try { snapshot = await (await fetch("snapshot.json", { cache: "no-store" })).json(); } catch (e) { snapshot = false; }
  }
  return snapshot || null;
}

function claimText(c) {
  if (!c) return "-";
  const parts = [`commitments ${c.from}-${c.to}`];
  if (Number(c.rmin_bps) > -10000) parts.push(`return ≥ ${pct(c.rmin_bps)}`);
  parts.push(`drawdown ≤ ${pct(c.ddmax_bps)}`);
  if (Number(c.sharpe_x100) > 0) parts.push(`Sharpe ≥ ${(Number(c.sharpe_x100) / 100).toFixed(2)}`);
  return parts.join(", ");
}

// Lignes du classement a partir du snapshot (meme forme que reader.leaderboard)
function rowsFromSnapshot(snap, names) {
  const H = window.ProofOfAlphaHistory;
  return R.sortRows(snap.traders.map((t) => ({
    address: t.address, name: names[t.address] || t.name, registeredAt: t.registered_at, commitments: t.commitments,
    lastCommitTime: t.last_commit_time, nextCommit: null, epochSecs: snap.epoch_secs, claims: t.claims, lastClaim: t.last_claim,
    seedOk: t.seed_ok, badge: H.badgeOf(t.last_claim), history: H.summarize(t.claims, t.commitments),
  })));
}

function render(registry, rows, source) {
  const profileUrl = (r) => `index.html?registry=${encodeURIComponent(registry)}&trader=${encodeURIComponent(r.address)}`;
  const label = (r) => `${r.name ? `<a href="${profileUrl(r)}"><b>${esc(r.name)}</b></a><br>` : ""}<a class="mono" href="${profileUrl(r)}">${short(r.address)}</a>`;
  $("rows").innerHTML = rows.map((r) => `<tr>
    <td>${label(r)}</td><td>${r.commitments}</td>
    <td>${esc(claimText(r.lastClaim))}${r.lastClaim && r.lastClaim.tx ? "<br>" + link(`tx/${r.lastClaim.tx}`, short(r.lastClaim.tx)) : ""}</td>
    <td><span class="pill ${r.badge.kind}">${esc(r.badge.text)}</span>${r.seedOk ? "" : ' <span style="color:#f85149">chain mismatch</span>'}</td>
    <td>${r.nextCommit ? time(r.nextCommit) : "-"}</td><td><a href="${profileUrl(r)}">View profile</a></td></tr>`).join("")
    || `<tr><td colspan="6" class="muted">No trader registered yet.</td></tr>`;
  $("history").innerHTML = rows.map((r) => window.ProofOfAlphaHistoryView.historyHtml(r.name || short(r.address), r.history)).join("");
  const all = rows.flatMap((r) => r.claims.map((c) => ({ r, c })));
  $("claims").innerHTML = all.map(({ r, c }) => `<tr><td>${esc(r.name || short(r.address))}</td><td>commitments ${c.from}-${c.to}</td>
    <td>${Number(c.rmin_bps) > -10000 ? "≥ " + pct(c.rmin_bps) : "-"}</td><td>≤ ${pct(c.ddmax_bps)}</td>
    <td>${Number(c.sharpe_x100) > 0 ? "≥ " + (Number(c.sharpe_x100) / 100).toFixed(2) : "-"}</td>
    <td>${c.tx ? link(`tx/${c.tx}`, short(c.tx)) : "-"}</td></tr>`).join("")
    || `<tr><td colspan="6" class="muted">No verified window yet. The first claims come after 16 commitments (about 2 h 40 with 10-minute periods).</td></tr>`;
  const reg = `Registry ${link(`contract/${esc(registry)}`, short(registry))} on testnet · ${rows.length} traders`;
  $("status").innerHTML = source.live
    ? `${reg} · live read at ${hhmm()} UTC`
    : `${reg} · on-chain data saved by npm run snapshot at ${esc(fmtAt(source.at))} UTC; every transaction link can be checked on stellar.expert`;
  $("board").hidden = false;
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
async function load(registry, names) {
  const run = ++runId;
  $("diff").hidden = true;
  const snap = await getSnapshot();
  const saved = snap && snap.registry === registry ? snap : null;
  if (saved) {
    render(registry, rowsFromSnapshot(saved, names), { live: false, at: saved.generated_at });
    bar(`Snapshot taken at ${fmtAt(saved.generated_at)} UTC. Reading the chain live in the background…`);
  } else {
    $("board").hidden = true;
    $("status").textContent = "";
    bar("Reading the Stellar testnet live…");
  }
  let lastError = null;
  for (let i = 0; i < LIVE_ATTEMPTS; i++) {
    await sleep(LIVE_DELAYS_MS[i]);
    if (run !== runId) return;
    if (i > 0) $("progress").textContent = `Live check: retrying (attempt ${i + 1} of ${LIVE_ATTEMPTS})…`;
    try {
      const rows = await reader.leaderboard(registry, names, {
        onProgress: (done, total) => { if (run === runId) $("progress").textContent = `Live check: ${done} / ${total} claims`; },
      });
      if (run !== runId) return;
      const diffs = [];
      if (saved) {
        for (const r of rows) {
          const t = saved.traders.find((x) => x.address === r.address);
          diffs.push(...R.diffTrader(r.name || short(r.address), r, t));
          // Un hash que le RPC ne renvoie plus (evenements de plus de ~7 jours) est repris du snapshot
          if (t) r.claims.forEach((c, k) => { if (!c.tx && t.claims[k] && Number(t.claims[k].from) === Number(c.from)) c.tx = t.claims[k].tx; });
        }
      }
      render(registry, rows, { live: true });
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
  if (saved) bar(`Snapshot taken at ${fmtAt(saved.generated_at)} UTC - the live RPC is busy`, { retry: true });
  else {
    $("status").textContent = R.friendlyError(lastError) + " Please try again in a minute.";
    bar("No saved snapshot for this registry.", { retry: true });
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
  } catch (e) {
    const snap = await getSnapshot(); // site publie sans deployments/ : le snapshot donne le registre
    if (snap) { registry = registry || snap.registry; snap.traders.forEach((t) => { if (t.name) names[t.address] = t.name; }); }
  }
  $("registry").value = registry || "";
  $("lookup").addEventListener("submit", (ev) => { ev.preventDefault(); load($("registry").value.trim(), names); });
  $("retry").addEventListener("click", () => load($("registry").value.trim(), names));
  if (registry) load(registry, names);
  else $("status").textContent = "Enter a registry contract.";
}

init();
})();
