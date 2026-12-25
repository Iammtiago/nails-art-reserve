// The web bundle carries no API: cloudflare/worker.js sends /api/* to the Durable Object first.
export function createApp() {
  return (_req, res) => {
    res.statusCode = 404;
    res.end();
  };
}
