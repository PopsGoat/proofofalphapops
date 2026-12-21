// Petit serveur statique pour la page web (aucune dependance).
// Usage : npm run web  puis ouvrir http://localhost:8080/web/
const http = require("http");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const port = Number(process.env.PORT || 8080);
const routes = {
  "/web/vendor/stellar-sdk.min.js": "node_modules/@stellar/stellar-sdk/dist/stellar-sdk.min.js",
  "/deployments/demo.json": "deployments/demo.json",
  "/deployments/bots.json": "deployments/bots.json",
};
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };

http.createServer((req, res) => {
  let url = decodeURIComponent(req.url.split("?")[0]);
  if (url === "/" || url === "/web") url = "/web/";
  if (url.endsWith("/")) url += "index.html";
  let file = routes[url];
  if (!file && url.startsWith("/web/") && !url.includes("..")) file = url.slice(1);
  const full = file && path.join(root, file);
  if (!full || !fs.existsSync(full)) { res.writeHead(404); return res.end("not found"); }
  res.writeHead(200, { "Content-Type": types[path.extname(full)] || "application/octet-stream" });
  fs.createReadStream(full).pipe(res);
}).listen(port, () => console.log(`ProofOfAlpha : http://localhost:${port}/web/`));
