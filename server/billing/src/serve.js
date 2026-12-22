// Yerel sandbox geliştirme sunucusu: `node src/serve.js` (server/billing içinde).
// Yalnız 127.0.0.1'e bağlanır. Kimlik için hesap sunucusu yoksa BILLING_DEV_AUTH=1 ile `x-dev-user` başlığı kabul edilir
// (yalnız yerel geliştirme; üretimde hesap sunucusunun authenticate işlevi kullanılır). Durum .data/store.json'da tutulur.
// Sağlayıcı webhook'larını yerel makineye iletmek için sağlayıcının sandbox paneli + bir tünel gerekir (README).
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createBilling, FileStore, MemoryInvoiceProvider } from './index.js';

const port = Number(process.env.BILLING_PORT || 8789);
const storePath = fileURLToPath(new URL('../.data/store.json', import.meta.url));
const devAuth = process.env.BILLING_DEV_AUTH === '1';

const billing = createBilling({
  store: new FileStore(storePath),
  invoiceProvider: new MemoryInvoiceProvider(),
  authenticate: async (req) => {
    if (!devAuth) return null;
    const u = req.headers['x-dev-user'];
    return typeof u === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(u) ? { userId: u, isAdmin: req.headers['x-dev-admin'] === '1' } : null;
  },
});

const server = createServer(async (req, res) => {
  if (await billing.handler(req, res)) return;
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end('{"error":"E_NOT_FOUND"}');
});
server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`VoltCAD ödeme (sandbox) http://127.0.0.1:${port}/billing — sağlayıcılar: ${JSON.stringify(billing.ready)}\n`);
});
const timer = setInterval(() => { billing.service.runDueJobs().catch((e) => process.stderr.write(`işler: ${e.code || e.message}\n`)); }, 3_600_000);
timer.unref();
