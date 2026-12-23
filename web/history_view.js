// Rendu HTML du bloc "History summary" (classement et page de profil). Tous les chiffres viennent de
// ProofOfAlphaHistory.summarize, donc des seules declarations verifiees on-chain.
(function (root) {
const H = root.ProofOfAlphaHistory;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const pct = (bps) => (Number(bps) / 100).toFixed(2) + " %";

function historyHtml(title, h) {
  const counts = [`${h.positive} with a positive return proven`, `${h.bounded_loss} with a bounded loss proven`];
  if (h.non_negative) counts.push(`${h.non_negative} with a non-negative return proven`);
  if (h.drawdown_only) counts.push(`${h.drawdown_only} drawdown-only`);
  const cov = h.coverage;
  const ret = h.proven_return;
  return `<div class="history">
    ${title ? `<h3>${esc(title)}</h3>` : ""}
    <p class="note">${esc(H.LABELS.summary)}</p>
    <ul>
      <li>Verified windows: <b>${h.windows}</b>${h.windows ? ` (${counts.join(", ")})` : ""}</li>
      <li>Worst single-window drawdown: <b>${h.worst_window_drawdown_bps === null ? "-" : pct(h.worst_window_drawdown_bps)}</b></li>
      <li>Coverage: <b>${cov.covered} / ${cov.total} commitments (${cov.pct.toFixed(1)} %)</b><div class="note">${esc(H.LABELS.coverage)}</div></li>
      ${ret.shown ? `<li>Proven return over covered intervals: <b>≥ ${pct(ret.bps)}</b>${ret.ignored ? ` (${ret.ignored} overlapping window${ret.ignored > 1 ? "s" : ""} ignored)` : ""}<div class="note">${esc(H.LABELS.provenReturn)}</div></li>`
        : ret.reason === "different_capital" ? `<li class="note">Proven return over covered intervals: not shown, the declared capital differs between windows.</li>` : ""}
    </ul>
  </div>`;
}

root.ProofOfAlphaHistoryView = { historyHtml };
})(typeof window !== "undefined" ? window : globalThis);
