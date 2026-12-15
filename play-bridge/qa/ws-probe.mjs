// QA: connect once with a given query string and print every message and the close code.
// node qa/ws-probe.mjs "ticket=..."   (or "dev=..." etc.)
const url = (process.env.QA_BRIDGE || "ws://127.0.0.1:8797") + "/ws?" + (process.argv[2] || "");
const ws = new WebSocket(url);
const t0 = Date.now();
ws.addEventListener("open", () => console.log(`${Date.now() - t0}ms open`));
ws.addEventListener("message", (e) => console.log(`${Date.now() - t0}ms message ${String(e.data).slice(0, 300)}`));
ws.addEventListener("error", (e) => console.log(`${Date.now() - t0}ms error ${e.message || ""}`));
ws.addEventListener("close", (e) => {
  console.log(`${Date.now() - t0}ms close code=${e.code} reason=${JSON.stringify(e.reason)} clean=${e.wasClean}`);
  process.exit(0);
});
setTimeout(() => {
  console.log("no close after 8 s");
  process.exit(0);
}, 8000);
