// Entry point for the published app. Opens the port straight away so the
// deployment's health check on / gets a quick 200, then restores the saved
// database from Postgres (see persist.js) before server.js opens crm.db.
// Until that is done, / answers "starting" and other requests get a 503.
const http = require("http");
const path = require("path");
const persist = require("./persist");

const PORT = process.env.PORT || 5000;
let app = null;

http
  .createServer((req, res) => {
    if (app) return app(req, res);
    if (req.url === "/" || req.url === "/api/health") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      return res.end("LENOG CRM is starting");
    }
    res.writeHead(503, { "Content-Type": "application/json", "Retry-After": "2" });
    res.end(JSON.stringify({ error: "The CRM is starting, try again in a moment" }));
  })
  .listen(PORT, "0.0.0.0", () => console.log(`LENOG CRM listening on port ${PORT} (starting up)`));

(async () => {
  await persist.restore(path.join(__dirname, "crm.db"));
  const server = require("./server");
  await persist.attach(server.db);
  app = server.app;
  console.log("LENOG CRM ready");
})().catch((err) => {
  console.error("CRM startup failed:", err);
  process.exit(1);
});
