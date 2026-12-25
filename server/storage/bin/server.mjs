#!/usr/bin/env node
// VoltCAD bulut depo sunucusu. Kullanım: STORAGE_TOKEN_KEYS='{"dev":"…"}' node bin/server.mjs
// Geliştirme için: node bin/dev-token.mjs (yerel anahtar + deneme belirteci üretir).
import { readConfig, describeConfig } from '../src/config.js';
import { createFromConfig } from '../src/index.js';
import { installShutdown } from '../../src/shutdown.js';

const cfg = readConfig();
if (!Object.keys(cfg.tokenKeys).length) {
  console.error('STORAGE_TOKEN_KEYS tanımlı değil. Geliştirme anahtarı için: node bin/dev-token.mjs');
  process.exit(1);
}
const { server } = await createFromConfig(cfg, { onAudit: (e) => console.log('[denetim]', JSON.stringify(e)) });
installShutdown({ server });
server.listen(cfg.port, cfg.host, () => console.log('[voltcad-storage] dinleniyor', JSON.stringify(describeConfig(cfg))));
