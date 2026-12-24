#!/usr/bin/env node
// VoltCAD bulut depo sunucusu. Kullanım: STORAGE_TOKEN_KEYS='{"dev":"…"}' node bin/server.mjs
// Geliştirme için: node bin/dev-token.mjs (yerel anahtar + deneme belirteci üretir).
import { readConfig, describeConfig } from '../src/config.js';
import { createFromConfig } from '../src/index.js';

const cfg = readConfig();
if (!Object.keys(cfg.tokenKeys).length) {
  console.error('STORAGE_TOKEN_KEYS tanımlı değil. Geliştirme anahtarı için: node bin/dev-token.mjs');
  process.exit(1);
}
const { server } = await createFromConfig(cfg, { onAudit: (e) => console.log('[denetim]', JSON.stringify(e)) });
const stop = () => { server.close(() => process.exit(0)); server.closeIdleConnections?.(); setTimeout(() => { server.closeAllConnections?.(); }, 8000).unref(); };
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, stop);
process.on('message', (m) => { if (m === 'shutdown') stop(); }); // server/tools/dev.mjs (Windows SIGTERM iletmez)
server.listen(cfg.port, cfg.host, () => console.log('[voltcad-storage] dinleniyor', JSON.stringify(describeConfig(cfg))));
