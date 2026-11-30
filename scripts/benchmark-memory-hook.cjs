// Loaded only by the disposable scale benchmark server through NODE_OPTIONS.
// It exposes process-local memory counters on an unguessable local-only path.
const http = require("node:http");
const createServer = http.createServer;
http.createServer = function (...args) {
  const index = args.findIndex((arg) => typeof arg === "function");
  if (index >= 0) {
    const handler = args[index];
    const endpoint = process.env.BENCH_METRICS_PATH;
    args[index] = function (req, res) {
      if (req.url === endpoint) {
        const usage = process.memoryUsage();
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(JSON.stringify({ rss: usage.rss, heapUsed: usage.heapUsed }));
        return;
      }
      return handler(req, res);
    };
  }
  return createServer.apply(this, args);
};
