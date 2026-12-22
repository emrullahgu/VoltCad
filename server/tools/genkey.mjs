// Ed25519 imza anahtarı üretir (geliştirme ya da anahtar töreni provası). Çıktı stdout'a: özel anahtarı (d) BİR GİZLİ
// KASAYA (KMS / ortam değişkeni) koyun, depoya yazmayın. Genel anahtar (x) istemcide src/license/keys.js'e sabitlenir.
// Kullanım: node server/tools/genkey.mjs <kid> [active|retiring]
import { generateKeySpec } from '../src/keys.js';

const kid = process.argv[2] || `ent-${new Date().toISOString().slice(0, 7)}`;
const status = process.argv[3] === 'retiring' ? 'retiring' : 'active';
const spec = generateKeySpec(kid, status);
process.stdout.write(JSON.stringify({ server_VOLTCAD_ENT_KEYS_entry: spec, client_pinned_key: { kid: spec.kid, x: spec.x } }, null, 2) + '\n');
