// VoltCAD bulut proje deposu — giriş noktası. Ayrıntı: server/storage/README.md
import path from 'node:path';
import { createMetaStore } from './meta.js';
import { createFsStore, createMemoryStore } from './blobstore.js';
import { createS3Store } from './s3.js';
import { createStorageService } from './service.js';
import { createStorageApp, createNodeServer } from './http.js';
import { createEd25519Verifier } from './auth.js';

export { createMetaStore, createFsStore, createMemoryStore, createS3Store, createStorageService, createStorageApp, createNodeServer, createEd25519Verifier };
export { normalizeClaims, canWrite, bearer } from './auth.js';
export { encodeFrame, decodeFrame } from './util.js';

/**
 * Yapılandırmadan hazır sunucu. verifier verilirse (hesap servisinin kendi doğrulayıcısı) STORAGE_TOKEN_KEYS gerekmez.
 * → {server (node:http), app, service}
 */
export async function createFromConfig(cfg, { verifier = null, onAudit = null, now = () => Date.now() } = {}) {
  const meta = await createMetaStore({ file: path.join(cfg.dataDir, 'meta.json') });
  const blobs = cfg.backend === 's3' ? createS3Store(cfg.s3) : cfg.backend === 'memory' ? createMemoryStore() : createFsStore(path.join(cfg.dataDir, 'blobs'));
  const service = createStorageService({ meta, blobs, limits: cfg.limits, onAudit, now });
  const v = verifier || createEd25519Verifier({ keys: cfg.tokenKeys, issuer: cfg.tokenIssuer, audience: cfg.tokenAudience, now });
  const app = createStorageApp({ service, verifier: v, corsOrigins: cfg.corsOrigins, hsts: cfg.hsts, serviceToken: cfg.serviceToken });
  const server = createNodeServer(app, { trustProxy: cfg.trustProxy, maxInflightBytes: cfg.maxInflightBytes });
  // saklama süresi temizliği: açılışta ve günde bir
  const clean = () => service.purge().catch((e) => console.error('[voltcad-storage] temizlik', e?.message || e));
  await clean();
  const timer = setInterval(clean, 86400000);
  timer.unref();
  server.on('close', () => clearInterval(timer));
  return { server, app, service };
}
