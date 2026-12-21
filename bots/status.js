// Etat des bots : processus, engagements, declarations, prochaine periode. Ecrit bots/status.json.
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const names = ["momentum", "meanrev", "buyhold", "random"];
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return false; } };
const rows = names.map((n) => {
  const f = path.join(root, "bots", "status", `${n}.json`);
  const s = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : { name: n };
  const pidf = path.join(root, "bots", "pids", `${n}.pid`);
  const pid = fs.existsSync(pidf) ? Number(fs.readFileSync(pidf, "utf8")) : null;
  return { ...s, pid, running: pid ? alive(pid) : false };
});
const out = { generated_at: new Date().toISOString(), bots: rows };
fs.writeFileSync(path.join(root, "bots", "status.json"), JSON.stringify(out, null, 2) + "\n");
console.log("bot        processus      engagements  declarations  prochaine periode (UTC)  dernier etat");
for (const r of rows) {
  console.log(
    `${(r.name || "").padEnd(10)} ${(r.running ? `actif ${r.pid}` : "arrete").padEnd(14)} ${String(r.commitments ?? "-").padEnd(12)} ` +
    `${String(r.claims ?? "-").padEnd(13)} ${(r.next_commit_at || "-").replace("T", " ").slice(0, 19).padEnd(24)} ${r.state || "-"}${r.last_error && r.state === "erreur" ? " : " + r.last_error : ""}`);
}
