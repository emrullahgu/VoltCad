// Çalışma anında üçüncü taraf eklenti yükleme — saf mantık (DOM yok). Arayüz: src/ext/pluginhost.js,
// masaüstü klasör/imza IPC'si: electron/plugins.cjs + electron/main.cjs. Ayrıntı: docs/features/pluginhost.md
//
// Model:
//   * Eklenti paketi = manifest (JSON) + tek JavaScript dosyası. Biçimler: .zip / .vcplugin (manifest.json + main.js) ya da
//     başında "/* voltcad-plugin {…manifest…} */" yorum bloğu olan tek .js dosyası.
//   * Eklenti, ana iş parçacığından ayrı bir Web Worker'da çalışır; ağ / depolama / iç içe worker API'leri önyükleyici tarafından
//     kapatılır. Uygulamayla YALNIZ postMessage protokolüyle (sürüm 1) konuşur; her çağrı manifestte istenip kullanıcının
//     onayladığı izinle sınırlanır (getApi() v1 alt kümesi + komut, panel, dosya ve ağ köprüleri).
//   * SECURELOAD (0/1/2, AutoCAD anlamı) ve TRUSTEDPATHS konum güvenini; isteğe bağlı Ed25519 imzası ve kullanıcının güvenilir
//     anahtar listesi yayımcı güvenini belirler. İlk yüklemede (ve paket her değiştiğinde) izin onayı istenir.
//   * Açılışta otomatik yüklenen LISP dosyaları için de dosya özeti (SHA-256) başına güven sorulur.
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { entryBytes } from './zipsafe.js';
import { API_VERSION } from './ext-api.js';
import { t } from './i18n.js';
import { parseManifestV2, askDecision, normAnswer, normAsk, cleanText } from './plugin/sandbox-policy.js';

export const PROTOCOL_VERSION = 1;
/** Uygulamanın desteklediği eklenti API sürümleri (manifest.apiVersion bunlardan biri olmalı) */
export const SUPPORTED_API_VERSIONS = Object.freeze([API_VERSION]);
export const LIMITS = Object.freeze({
  manifestBytes: 64 * 1024, codeBytes: 4 * 1024 * 1024, packageBytes: 8 * 1024 * 1024,
  messageBytes: 8 * 1024 * 1024, inboundBytes: 8 * 1024 * 1024, inboundFileBytes: 48 * 1024 * 1024, inboundDepth: 32, args: 8, opsPerCall: 20000, storageBytes: 1024 * 1024, storageKeys: 256,
  fetchBodyBytes: 1024 * 1024, fetchResponseBytes: 5 * 1024 * 1024, panelItems: 200, tableRows: 2000, tableCols: 20, text: 4000,
  modifyPerWindow: 30, callsPerWindow: 2000, toastPerWindow: 10, windowMs: 10000,
  pendingCalls: 64, // aynı anda yanıt bekleyen çağrı (diyalog / ağ / depo kuyruğu şişmesin; plugin-sandbox-hardening)
  askDenyCooldownMs: 10000, // "her seferinde sor" reddinden sonra aynı izin bu süre sorulmadan reddedilir (diyalog seli yok)
});

// ---------------------------------------------------------------- izinler
export const PERMISSIONS = Object.freeze({
  'read-drawing': { label: t('Çizimi okuma'), desc: t('Nesneleri ve sistem değişkenlerini okur, çizim değişikliklerinden haberdar olur.'), risk: 'orta' },
  'modify-drawing': { label: t('Çizimi değiştirme'), desc: t('Nesne ekler, değiştirir, siler ve sistem değişkeni atar (her çağrı tek geri alma adımı).'), risk: 'yüksek' },
  network: { label: t('Ağ erişimi'), desc: t('Yalnız manifestte adı geçen HTTPS adreslerine, uygulama üzerinden istek gönderir.'), risk: 'yüksek' },
  files: { label: t('Dosyalar'), desc: t('Sizin seçtiğiniz dosyayı okur / kaydeder (her seferinde sorulur) ve kendi küçük depolama alanını kullanır.'), risk: 'orta' },
  'ui-panels': { label: t('Panel'), desc: t('"Eklentiler" sekmesinde kendi panelini (düğme, alan, tablo) gösterir.'), risk: 'düşük' },
  commands: { label: t('Komut ekleme'), desc: t('Manifestte bildirdiği komut adlarını komut satırına ekler.'), risk: 'düşük' },
  'agent-tools': { label: t('Ajan araçları'), desc: t('Yapay zekâ ajanına okuma ya da öneri aracı ekler; araçlar çizimi doğrudan değiştiremez, öneriler yalnız sizin onayınızla uygulanır.'), risk: 'yüksek', reserved: true },
});
// reserved: ad ayrıldı ama protokol yöntemi henüz yok → manifestte reddedilir (izin verilip sonradan anlam kazanmasın).
// Yöntem eklendiğinde (Dalga 4D, K-A9) reserved kaldırılır; önceden verilmiş onay olamayacağı için yeniden onay sorunu doğmaz.
export const PERMISSION_NAMES = Object.freeze(Object.keys(PERMISSIONS));

/** Protokol yöntemi → gereken izin (null: izinsiz, ama hız sınırlı) */
export const API_METHODS = Object.freeze({
  'host.info': null, 'ui.toast': null, log: null,
  'drawing.query': 'read-drawing', 'drawing.entget': 'read-drawing', 'drawing.getvar': 'read-drawing',
  'drawing.subscribe': 'read-drawing', 'drawing.unsubscribe': 'read-drawing',
  'drawing.entmod': 'modify-drawing', 'drawing.applyOps': 'modify-drawing', 'drawing.setvar': 'modify-drawing',
  'commands.register': 'commands', 'commands.unregister': 'commands',
  'ui.panel': 'ui-panels', 'ui.closePanel': 'ui-panels',
  'files.open': 'files', 'files.save': 'files',
  'storage.get': 'files', 'storage.set': 'files', 'storage.remove': 'files', 'storage.keys': 'files',
  'net.fetch': 'network',
});
const MODIFY_METHODS = new Set(['drawing.entmod', 'drawing.applyOps', 'drawing.setvar']);

// ---------------------------------------------------------------- yardımcılar
const isObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
const enc = new TextEncoder();
export const utf8 = (s) => enc.encode(String(s));
export function decodeUtf8(b) { return new TextDecoder('utf-8', { fatal: false }).decode(b).replace(/^﻿/, ''); }
export function bytesToBase64(b) {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
}
export function base64ToBytes(s) {
  const b = String(s ?? '').trim().replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b)) throw new Error(t('Geçersiz base64'));
  const pad = b.length % 4 === 0 ? b : b + '='.repeat(4 - (b.length % 4));
  const bin = atob(pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

// SHA-256 (FIPS 180-4) — saf JS; WebCrypto'nun olmadığı güvensiz bağlamda da (http://) eşzamanlı çalışsın diye
const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
/** SHA-256 özeti (Uint8Array | string) → 32 bayt */
export function sha256(data) {
  const msg = typeof data === 'string' ? utf8(data) : data;
  const len = msg.length, bitLenHi = Math.floor(len / 0x20000000), bitLenLo = (len << 3) >>> 0;
  const total = ((len + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(total);
  buf.set(msg); buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(total - 8, bitLenHi); dv.setUint32(total - 4, bitLenLo);
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Uint32Array(64);
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = W[i - 15], b = W[i - 2];
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K256[i] + W[i]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) ov.setUint32(i * 4, H[i]);
  return out;
}
export const sha256Hex = (data) => hex(sha256(data));

/** Anahtar sırası sabit, boşluksuz JSON (imza ve özet için) */
export function canonicalJson(v) {
  if (v === null || typeof v !== 'object') {
    if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(t('Geçersiz sayı'));
    return JSON.stringify(v ?? null);
  }
  if (Array.isArray(v)) return '[' + v.map((x) => canonicalJson(x === undefined ? null : x)).join(',') + ']';
  return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + canonicalJson(v[k])).join(',') + '}';
}

// ---------------------------------------------------------------- manifest
export const ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?){1,6}$/;
const SEMVER_RE = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})(?:-[0-9A-Za-z.-]{1,32})?$/;
export const CMD_RE = /^[A-Z][A-Z0-9_]{1,31}$/;
const FILE_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}\.js$/;
const PANEL_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const KNOWN_KEYS = new Set(['id', 'name', 'version', 'apiVersion', 'description', 'author', 'license', 'homepage', 'main', 'permissions', 'network', 'commands', 'panels', 'signature',
  'manifestVersion', 'permissionReasons', 'privacy']); // son üçü manifest v2 (src/plugin/sandbox-policy.js)

/** HTTPS köken normalleştirme ('https://ornek.com[:port]'); geçersizse null */
export function normOrigin(s) {
  if (typeof s !== 'string' || /[*\s]/.test(s)) return null;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  if ((u.pathname && u.pathname !== '/') || u.search || u.hash) return null;
  return u.origin;
}

/**
 * Manifest doğrulama. Dönüş: {ok, errors: string[], warnings: string[], manifest (normalleştirilmiş, donmuş) | null}
 * Kurallar: id ters alan adı biçiminde; name 1–64; version semver; apiVersion desteklenen; izinler bilinen;
 * 'network' için açık HTTPS köken listesi zorunlu (joker yok); 'commands' için komut listesi zorunlu; komut adları
 * BÜYÜK harf; paneller yalnız 'ui-panels' ile.
 */
export function validateManifest(m) {
  const errors = [], warnings = [];
  if (!isObj(m)) return { ok: false, errors: [t('Manifest bir JSON nesnesi olmalı')], warnings, manifest: null };
  const str = (k, max, req) => {
    const v = m[k];
    if (v == null || v === '') { if (req) errors.push(t('"{field}" zorunlu', { field: k })); return undefined; }
    if (typeof v !== 'string') { errors.push(t('"{field}" metin olmalı', { field: k })); return undefined; }
    const tv = v.trim();
    if (tv.length > max) { errors.push(t('"{field}" en çok {max} karakter olabilir', { field: k, max })); return undefined; }
    if (/[\u0000-\u001f\u007f‪-‮⁦-⁩]/.test(tv)) { errors.push(t('"{field}" denetim / yön karakteri içeremez', { field: k })); return undefined; }
    return tv;
  };
  const out = {};
  out.id = str('id', 64, true);
  if (out.id && !ID_RE.test(out.id)) errors.push(t('"id" ters alan adı biçiminde olmalı (ör. tr.ornek.sayac; küçük harf, rakam, tire)'));
  out.name = str('name', 64, true);
  out.version = str('version', 48, true);
  if (out.version && !SEMVER_RE.test(out.version)) errors.push(t('"version" anlamsal sürüm olmalı (ör. 1.2.0)'));
  if (m.apiVersion == null) errors.push(t('"{field}" zorunlu', { field: 'apiVersion' }));
  else if (!Number.isInteger(m.apiVersion)) errors.push(t('"apiVersion" tam sayı olmalı'));
  else if (!SUPPORTED_API_VERSIONS.includes(m.apiVersion)) errors.push(t('API sürümü {apiVersion} desteklenmiyor (desteklenen: {supported})', { apiVersion: m.apiVersion, supported: SUPPORTED_API_VERSIONS.join(', ') }));
  else out.apiVersion = m.apiVersion;
  for (const k of ['description', 'author', 'license']) { const v = str(k, k === 'description' ? 500 : 100, false); if (v) out[k] = v; }
  const hp = str('homepage', 200, false);
  if (hp) {
    let u = null;
    try { u = new URL(hp); } catch { /* geçersiz */ }
    if (u && u.protocol === 'https:' && !u.username && !u.password) out.homepage = u.href; else warnings.push(t('"homepage" HTTPS adresi değil — yok sayıldı'));
  }
  const main = m.main == null ? 'main.js' : str('main', 64, false);
  if (main && !FILE_RE.test(main)) errors.push(t('"main" klasörsüz bir .js dosya adı olmalı'));
  else if (main) out.main = main;

  // izinler
  let perms = [];
  if (m.permissions == null) perms = [];
  else if (!Array.isArray(m.permissions)) errors.push(t('"permissions" dizi olmalı'));
  else {
    for (const p of m.permissions) {
      if (typeof p !== 'string' || !PERMISSIONS[p]) errors.push(t('Bilinmeyen izin: {permission}', { permission: JSON.stringify(p) }));
      else if (PERMISSIONS[p].reserved) errors.push(t('"{permission}" izni henüz kullanıma açılmadı (ayrılmış ad)', { permission: p }));
      else if (!perms.includes(p)) perms.push(p);
    }
  }
  out.permissions = PERMISSION_NAMES.filter((p) => perms.includes(p)); // sabit sıra
  if (perms.includes('modify-drawing') && !perms.includes('read-drawing')) warnings.push(t('"modify-drawing" var ama "read-drawing" yok: eklenti değiştirdiği nesneleri okuyamaz'));

  // ağ (v2: öğe {origin, purpose} da olabilir; normalleştirilmiş "network" her zaman köken dizgileri dizisidir)
  const net = [], purposes = new Map();
  if (m.network != null) {
    if (!Array.isArray(m.network)) errors.push(t('"network" HTTPS köken dizisi olmalı'));
    else for (const o0 of m.network) {
      const o = isObj(o0) ? o0.origin : o0;
      const n = normOrigin(o);
      if (!n) { errors.push(t('Geçersiz ağ kökeni: {origin} (yalnız https://alan[:port], yol ve joker olmadan)', { origin: JSON.stringify(o) })); continue; }
      // amaç: izin gerekçeleriyle aynı temizlik (1–200 karakter, denetim / bidi karakteri yok). Geçersizse v2'de hata,
      // v1'de uyarı (v1'de amaç zaten isteğe bağlı); sessizce kırpılmaz.
      let pu = '';
      if (isObj(o0) && o0.purpose != null) {
        pu = cleanText(o0.purpose, 200) || '';
        if (!pu) (m.manifestVersion === 2 ? errors : warnings).push(t('Ağ kökeni {origin} için "purpose" 1–200 karakter metin olmalı (denetim / yön karakteri yok)', { origin: n }));
      }
      if (!net.includes(n)) { net.push(n); purposes.set(n, pu); } else if (pu && !purposes.get(n)) purposes.set(n, pu);
    }
    if (net.length > 16) errors.push(t('En çok 16 ağ kökeni bildirilebilir'));
  }
  if (perms.includes('network') && !net.length) errors.push(t('"network" izni için "network" alanında en az bir HTTPS kökeni bildirilmeli'));
  if (!perms.includes('network') && net.length) errors.push(t('"network" kökenleri bildirilmiş ama "network" izni istenmemiş'));
  out.network = net;
  // manifest v2 (manifestVersion yoksa 1: eski manifestler aynen geçerli)
  const v2 = parseManifestV2(m, { permissions: perms, networkPurposes: purposes, errors, warnings });
  out.manifestVersion = v2.manifestVersion;
  out.networkPurposes = v2.networkPurposes;
  out.permissionReasons = v2.permissionReasons;
  out.privacy = v2.privacy;

  // komutlar
  const cmds = [], seen = new Set();
  if (m.commands != null) {
    if (!Array.isArray(m.commands)) errors.push(t('"commands" dizi olmalı'));
    else {
      if (m.commands.length > 32) errors.push(t('En çok 32 komut bildirilebilir'));
      for (const c0 of m.commands) {
        const c = typeof c0 === 'string' ? { name: c0 } : c0;
        if (!isObj(c) || typeof c.name !== 'string') { errors.push(t('Komut {name, aliases?, description?} biçiminde olmalı')); continue; }
        const name = c.name.trim().toUpperCase();
        const aliases = Array.isArray(c.aliases) ? c.aliases.map((a) => String(a).trim().toUpperCase()) : [];
        let bad = false;
        for (const n of [name, ...aliases]) {
          if (!CMD_RE.test(n)) { errors.push(t('Geçersiz komut adı: {name} (harfle başlar; A–Z, 0–9, _; 2–32 karakter)', { name: n })); bad = true; }
          else if (seen.has(n)) { errors.push(t('Komut adı iki kez bildirilmiş: {name}', { name: n })); bad = true; }
          seen.add(n);
        }
        if (aliases.length > 4) { errors.push(t('{name}: en çok 4 kısa ad', { name })); bad = true; }
        if (bad) continue;
        const desc = typeof c.description === 'string' ? c.description.trim().slice(0, 200) : '';
        cmds.push(Object.freeze({ name, aliases: Object.freeze(aliases), description: desc }));
      }
    }
  }
  if (cmds.length && !perms.includes('commands')) errors.push(t('Komut bildirilmiş ama "commands" izni istenmemiş'));
  if (perms.includes('commands') && !cmds.length) warnings.push(t('"commands" izni var ama komut bildirilmemiş'));
  out.commands = cmds;

  // paneller
  const panels = [];
  if (m.panels != null) {
    if (!Array.isArray(m.panels)) errors.push(t('"panels" dizi olmalı'));
    else for (const p0 of m.panels.slice(0, 8)) {
      const p = typeof p0 === 'string' ? { id: p0, title: p0 } : p0;
      if (!isObj(p) || typeof p.id !== 'string' || !PANEL_ID_RE.test(p.id)) { errors.push(t('Panel kimliği küçük harf / rakam / tire olmalı (en çok 32)')); continue; }
      panels.push(Object.freeze({ id: p.id, title: typeof p.title === 'string' && p.title.trim() ? p.title.trim().slice(0, 64) : p.id }));
    }
  }
  if (panels.length && !perms.includes('ui-panels')) errors.push(t('Panel bildirilmiş ama "ui-panels" izni istenmemiş'));
  out.panels = panels;

  // imza (biçim burada; doğrulama checkSignature'da)
  if (m.signature != null) {
    const s = m.signature;
    if (!isObj(s) || (s.alg ?? 'ed25519') !== 'ed25519' || typeof s.publicKey !== 'string' || typeof s.value !== 'string') errors.push(t('"signature" {alg:"ed25519", publicKey, value} (base64) biçiminde olmalı'));
    else out.signature = Object.freeze({ alg: 'ed25519', publicKey: s.publicKey.trim(), value: s.value.trim() });
  }
  for (const k of Object.keys(m)) if (!KNOWN_KEYS.has(k)) warnings.push(t('Bilinmeyen alan yok sayıldı: {field}', { field: k }));
  if (errors.length) return { ok: false, errors, warnings, manifest: null };
  out.permissions = Object.freeze(out.permissions); out.network = Object.freeze(out.network);
  out.commands = Object.freeze(out.commands); out.panels = Object.freeze(out.panels);
  return { ok: true, errors, warnings, manifest: Object.freeze(out) };
}

/** İmza dışındaki manifest (imzalanan / özeti alınan kısım) */
export function unsignedManifest(m) { const o = { ...m }; delete o.signature; return o; }
/** İmzalanan ileti: sabit önek + kanonik manifest + kod özeti */
// Koddaki baştaki UTF-8 BOM (U+FEFF) özetten önce atılır: zip / .vcplugin okuması (decodeUtf8) BOM'u atar, Node
// fs.readFileSync(…, 'utf8') (imzalama aracı, masaüstü klasörü) korur — iki yol aynı iletiyi imzalasın / doğrulasın.
export function signingPayload(manifest, code) {
  return `VOLTCAD-PLUGIN-v1\n${canonicalJson(unsignedManifest(manifest))}\n${sha256Hex(String(code ?? '').replace(/^\uFEFF/, ''))}`;
}
/** Paket özeti (onay kaydı): manifest ya da kod değişince değişir */
export function packageHash(manifest, code) { return sha256Hex(signingPayload(manifest, code)); }

// ---------------------------------------------------------------- paket okuma
const HEADER_RE = /^\s*\/\*\s*voltcad-plugin\b([\s\S]*?)\*\//;
/**
 * Paket baytları → {manifest (ham nesne), code, format}. Hata: Error (Türkçe ileti).
 * .zip/.vcplugin: kökte (ya da tek üst klasörde) manifest.json + manifest.main; .js: başta "/* voltcad-plugin {…} *\/" bloğu.
 */
export function parsePluginPackage(name, data) {
  const bytes = data instanceof Uint8Array ? data : typeof data === 'string' ? utf8(data) : new Uint8Array(data);
  if (bytes.length > LIMITS.packageBytes) throw new Error(t('Paket çok büyük (en çok {n} MB)', { n: LIMITS.packageBytes / 1048576 }));
  const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4;
  if (isZip) {
    let files;
    let total = 0;
    try {
      files = unzipSync(bytes, { filter: (f) => { total += entryBytes(f); if (total > LIMITS.packageBytes * 2) throw new Error(t('Arşiv açılınca çok büyük')); return !f.name.endsWith('/'); } });
    } catch (err) { throw new Error(t('Eklenti arşivi okunamadı: {message}', { message: err?.message || err })); }
    const names = Object.keys(files);
    const mf = names.find((n) => n === 'manifest.json') || (names.filter((n) => /^[^/]+\/manifest\.json$/.test(n)).length === 1 ? names.find((n) => /^[^/]+\/manifest\.json$/.test(n)) : null);
    if (!mf) throw new Error(t('Arşivde manifest.json yok'));
    const base = mf.slice(0, mf.length - 'manifest.json'.length);
    if (files[mf].length > LIMITS.manifestBytes) throw new Error(t('manifest.json çok büyük'));
    let manifest;
    try { manifest = JSON.parse(decodeUtf8(files[mf])); } catch (err) { throw new Error(t('manifest.json geçerli JSON değil: {message}', { message: err.message })); }
    const main = typeof manifest?.main === 'string' ? manifest.main : 'main.js';
    if (!FILE_RE.test(main)) throw new Error(t('"main" klasörsüz bir .js dosya adı olmalı'));
    const cf = files[base + main];
    if (!cf) throw new Error(t('Arşivde {main} yok', { main }));
    if (cf.length > LIMITS.codeBytes) throw new Error(t('Eklenti kodu çok büyük'));
    // imza ayrı dosyada da olabilir (signature.json)
    const sf = files[base + 'signature.json'];
    if (sf && isObj(manifest) && manifest.signature == null) { try { manifest.signature = JSON.parse(decodeUtf8(sf)); } catch { throw new Error(t('signature.json geçerli JSON değil')); } }
    return { manifest, code: decodeUtf8(cf), format: 'zip' };
  }
  const text = decodeUtf8(bytes);
  const m = HEADER_RE.exec(text);
  if (!m) throw new Error(t('{file}: eklenti başlığı yok — .js dosyası "/* voltcad-plugin { …manifest… } */" ile başlamalı', { file: name || t('Dosya') }));
  if (m[1].length > LIMITS.manifestBytes) throw new Error(t('Manifest çok büyük'));
  let manifest;
  try { manifest = JSON.parse(m[1].trim()); } catch (err) { throw new Error(t('Başlıktaki manifest geçerli JSON değil: {message}', { message: err.message })); }
  const code = text.slice(m[0].length).replace(/^\r?\n/, '');
  if (utf8(code).length > LIMITS.codeBytes) throw new Error(t('Eklenti kodu çok büyük'));
  return { manifest, code, format: 'js' };
}

/**
 * Aynı manifest kimliğine sahip birden çok kaynak (masaüstü klasörleri) arasından yükleneceği seçer.
 * items: [{id, dir}] (id boşsa kendi başına kalır). Kimlikle aynı adlı klasör (PLUGINLOAD'ın kurduğu yer) önceliklidir;
 * yoksa ilk sıradaki. Dönüş: {keep: Set<index>, duplicates: Map<id, [{index, dir}]>} — duplicates yalnız kopyası olan
 * kimlikler için yüklenmeyen (gölgelenen) kaynakları listeler.
 */
export function pickPluginSources(items) {
  const groups = new Map();
  (items || []).forEach((it, index) => {
    const id = typeof it?.id === 'string' && it.id ? it.id : `?${index}`;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push({ index, dir: it?.dir ?? null });
  });
  const keep = new Set(), duplicates = new Map();
  for (const [id, list] of groups) {
    const win = list.find((x) => x.dir === id) || list[0];
    keep.add(win.index);
    if (list.length > 1) duplicates.set(id, list.filter((x) => x !== win));
  }
  return { keep, duplicates };
}

/** Tek dosyalık .js paket metni üretir (masaüstü klasör kurulumu / dışa verme için) */
export function buildJsPackage(manifest, code) { return `/* voltcad-plugin\n${JSON.stringify(manifest, null, 2).replace(/\*\//g, '*\\/')}\n*/\n${code}`; }

// ---------------------------------------------------------------- imza
/** Ham Ed25519 genel anahtarı (base64, 32 bayt) → parmak izi "ab12:cd34:…" (SHA-256'nın ilk 8 baytı) */
export function keyFingerprint(publicKeyB64) {
  const k = base64ToBytes(publicKeyB64);
  if (k.length !== 32) throw new Error(t('Ed25519 genel anahtarı 32 bayt olmalı'));
  return hex(sha256(k).subarray(0, 8)).match(/..../g).join(':');
}

/** WebCrypto Ed25519 doğrulayıcı. Desteklenmiyorsa {unsupported:true} ile hata fırlatır. */
export async function webcryptoVerify(message, signature, publicKey) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw Object.assign(new Error(t('WebCrypto yok')), { unsupported: true });
  let key;
  try { key = await subtle.importKey('raw', publicKey, { name: 'Ed25519' }, false, ['verify']); }
  catch (err) { if (err?.name === 'NotSupportedError' || /not supported|unrecognized|algorithm/i.test(err?.message || '')) throw Object.assign(new Error(t('Ed25519 desteklenmiyor')), { unsupported: true }); throw err; }
  return subtle.verify({ name: 'Ed25519' }, key, signature, message);
}

/**
 * İmza durumu. trustedKeys: [{publicKey, name}]; verifiers: sırayla denenen (mesaj, imza, anahtar) → Promise<boolean>
 * (ör. WebCrypto, sonra masaüstünde Node crypto). Dönüş: {status, fingerprint?, keyName?, error?}
 *   status: 'none' | 'invalid' | 'unverifiable' | 'valid-untrusted' | 'valid-trusted'
 */
export async function checkSignature(manifest, code, trustedKeys = [], verifiers = [webcryptoVerify]) {
  const s = manifest?.signature;
  if (!s) return { status: 'none' };
  let key, sig, fp;
  try { key = base64ToBytes(s.publicKey); sig = base64ToBytes(s.value); } catch { return { status: 'invalid', error: t('İmza / anahtar base64 değil') }; }
  if (key.length !== 32 || sig.length !== 64) return { status: 'invalid', error: t('Ed25519 anahtarı 32, imzası 64 bayt olmalı') };
  try { fp = keyFingerprint(s.publicKey); } catch { return { status: 'invalid' }; }
  const msg = utf8(signingPayload(manifest, code));
  let result = null, lastErr = null;
  for (const v of verifiers) {
    if (typeof v !== 'function') continue;
    try { result = !!(await v(msg, sig, key)); break; } catch (err) { lastErr = err; }
  }
  if (result === null) return { status: 'unverifiable', fingerprint: fp, error: lastErr?.message || t('Doğrulayıcı yok') };
  if (!result) return { status: 'invalid', fingerprint: fp, error: t('İmza tutmuyor — paket imzadan sonra değiştirilmiş olabilir') };
  const tk = (trustedKeys || []).find((k) => { try { return bytesEq(base64ToBytes(k.publicKey), key); } catch { return false; } });
  return tk ? { status: 'valid-trusted', fingerprint: fp, keyName: tk.name || '' } : { status: 'valid-untrusted', fingerprint: fp };
}
function bytesEq(a, b) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; }

export const SIG_TEXT = Object.freeze({
  none: t('İmzasız'), invalid: t('İMZA GEÇERSİZ'), unverifiable: t('İmza doğrulanamadı (Ed25519 desteklenmiyor)'),
  'valid-untrusted': t('İmzalı — anahtar güvenilir listede değil'), 'valid-trusted': t('İmzalı — güvenilir anahtar'),
});

/** Güvenilir anahtar listesine ekleme (doğrulanmış kopya döner; aynı anahtar ikinci kez eklenmez) */
export function addTrustedKey(list, { name, publicKey }) {
  const k = String(publicKey ?? '').trim();
  const fp = keyFingerprint(k); // biçimi doğrular
  const nm = String(name ?? '').trim().slice(0, 64) || fp;
  const arr = Array.isArray(list) ? list.filter((x) => x && typeof x.publicKey === 'string') : [];
  if (arr.some((x) => { try { return keyFingerprint(x.publicKey) === fp; } catch { return false; } })) return arr;
  return [...arr, { name: nm, publicKey: bytesToBase64(base64ToBytes(k)), fingerprint: fp }];
}
export function removeTrustedKey(list, fingerprint) { return (list || []).filter((x) => x?.fingerprint !== fingerprint); }

// ---------------------------------------------------------------- SECURELOAD / TRUSTEDPATHS
export const SECURELOAD_TEXT = Object.freeze({
  0: t('0 — her yerden uyarısız yükle (önerilmez)'),
  1: t('1 — güvenilir konumdan / güvenilir imzalıdan uyarısız; diğerlerinde uyar ve sor (varsayılan)'),
  2: t('2 — yalnız güvenilir konumdan / güvenilir imzalıdan yükle'),
});
export function normSecureload(v) {
  const n = typeof v === 'bigint' ? Number(v) : Number(String(v).trim());
  if (!Number.isInteger(n) || n < 0 || n > 2) throw new Error(t('SECURELOAD 0, 1 veya 2 olmalı'));
  return n;
}

/** Yol normalleştirme (sözcüksel): ayırıcı '/', '.' ve '..' çözülür; Windows yollarında büyük/küçük harf duyarsız */
export function normPath(p) {
  let s = String(p ?? '').trim().replace(/\\/g, '/');
  if (!s) return '';
  const unc = s.startsWith('//');
  const drive = /^[a-zA-Z]:/.exec(s)?.[0] || '';
  if (drive) s = s.slice(2);
  const abs = s.startsWith('/');
  const parts = [];
  for (const seg of s.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { if (parts.length) parts.pop(); continue; }
    parts.push(seg);
  }
  let out = (unc ? '//' : abs ? '/' : '') + parts.join('/');
  if (drive) out = drive + (abs || !parts.length ? '/' : '') + parts.join('/');
  if (drive || unc) out = out.toLowerCase();
  return out.length > 1 && out.endsWith('/') && !/^[a-z]:\/$/.test(out) ? out.slice(0, -1) : out;
}
const isAbsPath = (p) => /^[a-zA-Z]:[\\/]/.test(p) || /^[\\/]{2}[^\\/]/.test(p) || p.startsWith('/');

/**
 * TRUSTEDPATHS metni (';' ayrılmış) → [{path, recursive}]. AutoCAD gibi sonda "\..." alt klasörleri de kapsar.
 * Göreli ve boş yollar atılır (warnings'e yazılır).
 */
export function parseTrustedPaths(str, warnings = []) {
  const out = [];
  for (const raw of String(str ?? '').split(';')) {
    let pth = raw.trim().replace(/^"(.*)"$/, '$1');
    if (!pth) continue;
    let recursive = false;
    if (/[\\/]\.\.\.$/.test(pth)) { recursive = true; pth = pth.slice(0, -4); }
    if (!isAbsPath(pth)) { warnings.push(t('Göreli yol yok sayıldı: {path}', { path: raw.trim() })); continue; }
    const n = normPath(pth);
    if (!n || n === '/' || /^[a-z]:\/?$/.test(n) && recursive) { warnings.push(t('Kök klasörün tamamı güvenilir yapılamaz: {path}', { path: raw.trim() })); continue; }
    if (!out.some((x) => x.path === n && x.recursive === recursive)) out.push({ path: n, recursive });
  }
  return out;
}
export function formatTrustedPaths(entries) { return entries.map((e) => (e.recursive ? e.path.replace(/\/$/, '') + '/...' : e.path)).join(';'); }
/** Yol (eklenti klasörü / dosyası) güvenilir konumda mı? Tam eşleşme ya da "\..." girdisinin alt klasörü */
export function isPathTrusted(p, entries) {
  if (!p || typeof p !== 'string' || !isAbsPath(p)) return false;
  const n = normPath(p);
  return (entries || []).some((e) => n === e.path || (e.recursive && n.startsWith(e.path.endsWith('/') ? e.path : e.path + '/')));
}

/**
 * Eklenti yükleme kararı. Dönüş: {action: 'load' | 'ask' | 'block' | 'skip', reasons: string[], warnings: string[], trustedOrigin}
 *   secureload: 0/1/2; inTrustedPath: kaynak klasör TRUSTEDPATHS içinde; sig: checkSignature durumu;
 *   consent: kayıtlı onay {hash, grants} | null; hash: packageHash; enabled: kullanıcı etkin bıraktı mı.
 * Kurallar (docs/features/pluginhost.md): geçersiz imza her zaman engellenir; SECURELOAD=2'de güvenilir olmayan konum
 * engellenir; aynı özetle verilmiş onay varsa sorulmadan yüklenir; aksi hâlde izin onayı sorulur (SECURELOAD=1'de konum uyarısıyla).
 *   revoked: mağaza iptali (src/store/trust.js revocationStatus sonucu {kind: 'version'|'key', key, reason} | null).
 *   İptal her şeyden önce gelir (SECURELOAD, güvenilir konum, kayıtlı onay ve "devre dışı" durumu fark etmez):
 *   {action: 'block', revoked: {kind, key}} döner. action 'block' kalır ki eski çağıranlar da kesin olarak durdursun.
 */
export function decideLoad({ secureload = 1, inTrustedPath = false, sig = 'none', consent = null, hash = '', enabled = true, revoked = null } = {}) {
  const reasons = [], warnings = [];
  const trustedOrigin = !!inTrustedPath || sig === 'valid-trusted';
  if (revoked) {
    const kind = revoked.kind === 'key' ? 'key' : 'version';
    const reason = typeof revoked.reason === 'string' && revoked.reason ? revoked.reason
      : kind === 'key' ? t('Paketi imzalayan anahtar mağaza tarafından iptal edildi') : t('Bu eklenti sürümü mağaza tarafından iptal edildi');
    return { action: 'block', revoked: Object.freeze({ kind, key: String(revoked.key ?? '') }), reasons: [reason], warnings, trustedOrigin };
  }
  if (!enabled) return { action: 'skip', reasons: [t('Devre dışı')], warnings, trustedOrigin };
  if (sig === 'invalid') return { action: 'block', reasons: [t('İmza geçersiz: paket imzalandıktan sonra değiştirilmiş ya da bozuk')], warnings, trustedOrigin };
  if (secureload === 2 && !trustedOrigin) return { action: 'block', reasons: [t('SECURELOAD=2: yalnız güvenilir konumdan (TRUSTEDPATHS) ya da güvenilir anahtarla imzalı eklentiler yüklenir')], warnings, trustedOrigin };
  if (secureload >= 1 && !trustedOrigin) warnings.push(t('Eklenti güvenilir bir konumda değil ve güvenilir bir anahtarla imzalanmamış.'));
  if (sig === 'valid-untrusted') warnings.push(t('İmza geçerli, ancak imzalayan anahtar güvenilir anahtarlar listenizde değil.'));
  if (sig === 'unverifiable') warnings.push(t('Bu ortamda Ed25519 imzası doğrulanamadı; imzasız kabul edildi.'));
  if (consent && consent.hash && consent.hash === hash) return { action: 'load', reasons: [t('Bu sürüm için onay verilmiş')], warnings, trustedOrigin };
  if (consent && consent.hash && consent.hash !== hash) reasons.push(t('Eklenti verilen onaydan sonra değişti (güncellendi ya da düzenlendi)'));
  else reasons.push(t('İlk yükleme: izin onayı gerekli'));
  return { action: 'ask', reasons, warnings, trustedOrigin };
}

/** Onaylanan izinler: yalnız istenenlerin içinden (kullanıcı bazılarını kapatabilir) */
export function grantedSubset(requested, granted) { const g = new Set(granted || []); return (requested || []).filter((p) => g.has(p)); }

/**
 * Açılışta otomatik yüklenen LISP dosyası kararı. trusted: güvenilir özetler (Set | dizi).
 *   SECURELOAD 0 → yükle; özeti güvenilir → yükle; SECURELOAD 2 → engelle; SECURELOAD 1 → sor.
 */
export function decideLispAutoload({ secureload = 1, hash, trusted }) {
  const set = trusted instanceof Set ? trusted : new Set(trusted || []);
  if (secureload === 0) return 'load';
  if (hash && set.has(hash)) return 'load';
  return secureload === 2 ? 'block' : 'ask';
}

// ---------------------------------------------------------------- panel tanımı (bildirimsel arayüz)
const ITEM_TYPES = new Set(['heading', 'text', 'button', 'input', 'number', 'checkbox', 'select', 'table', 'separator']);
const ITEM_ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
const clip = (v, n = LIMITS.text) => String(v ?? '').slice(0, n);
/**
 * Eklentinin gönderdiği panel tanımını doğrular ve düz, güvenli bir kopyasını döner (HTML yok; yalnız metin).
 * spec: {id, title?, items: [{type, id?, label?, text?, value?, options?, columns?, rows?}]}
 */
export function sanitizePanel(spec, manifest) {
  if (!isObj(spec)) throw new Error(t('Panel tanımı nesne olmalı'));
  const id = String(spec.id ?? '');
  if (!PANEL_ID_RE.test(id)) throw new Error(t('Panel kimliği küçük harf / rakam / tire olmalı'));
  const decl = manifest?.panels || [];
  if (decl.length && !decl.some((p) => p.id === id)) throw new Error(t('Panel manifestte bildirilmemiş: {id}', { id }));
  const items = Array.isArray(spec.items) ? spec.items : [];
  if (items.length > LIMITS.panelItems) throw new Error(t('Panelde en çok {n} öğe olabilir', { n: LIMITS.panelItems }));
  const ids = new Set();
  const out = [];
  for (const it of items) {
    if (!isObj(it) || !ITEM_TYPES.has(it.type)) throw new Error(t('Bilinmeyen panel öğesi: {type}', { type: JSON.stringify(it?.type) }));
    const o = { type: it.type };
    if (['button', 'input', 'number', 'checkbox', 'select'].includes(it.type)) {
      if (typeof it.id !== 'string' || !ITEM_ID_RE.test(it.id)) throw new Error(t('{type} öğesi için geçerli "id" gerekli', { type: it.type }));
      if (ids.has(it.id)) throw new Error(t('Öğe kimliği yinelenmiş: {id}', { id: it.id }));
      ids.add(it.id); o.id = it.id;
    }
    if (it.label != null) o.label = clip(it.label, 200);
    if (it.type === 'heading' || it.type === 'text') o.text = clip(it.text);
    if (it.type === 'input') o.value = clip(it.value, 1000);
    if (it.type === 'number') { const v = Number(it.value); o.value = Number.isFinite(v) ? v : 0; }
    if (it.type === 'checkbox') o.value = !!it.value;
    if (it.type === 'select') {
      const opts = Array.isArray(it.options) ? it.options.slice(0, 500) : [];
      o.options = opts.map((x) => (isObj(x) ? { value: clip(x.value, 200), label: clip(x.label ?? x.value, 200) } : { value: clip(x, 200), label: clip(x, 200) }));
      o.value = clip(it.value ?? o.options[0]?.value ?? '', 200);
    }
    if (it.type === 'table') {
      const cols = Array.isArray(it.columns) ? it.columns.slice(0, LIMITS.tableCols).map((c) => clip(c, 100)) : [];
      const rows = Array.isArray(it.rows) ? it.rows : [];
      if (rows.length > LIMITS.tableRows) throw new Error(t('Tabloda en çok {n} satır olabilir', { n: LIMITS.tableRows }));
      o.columns = cols;
      o.rows = rows.map((r) => (Array.isArray(r) ? r : [r]).slice(0, LIMITS.tableCols).map((c) => clip(c, 500)));
    }
    out.push(o);
  }
  const title = clip(spec.title ?? decl.find((p) => p.id === id)?.title ?? id, 64);
  return { id, title, items: out };
}

// ---------------------------------------------------------------- ağ isteği denetimi
const FETCH_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const FETCH_HEADERS = new Set(['accept', 'content-type', 'authorization', 'x-api-key']);
/** Eklentinin ağ isteğini izinli kökenlere göre denetler → {url, init} (fetch'e verilecek) ya da Error */
export function checkFetch(url, opts, allowedOrigins) {
  let u;
  try { u = new URL(String(url)); } catch { throw new Error(t('Geçersiz adres')); }
  if (u.protocol !== 'https:') throw new Error(t('Yalnız HTTPS adreslerine istek gönderilebilir'));
  if (u.username || u.password) throw new Error(t('Adreste kullanıcı bilgisi olamaz'));
  if (!(allowedOrigins || []).includes(u.origin)) throw new Error(t('Bu köken manifestte izinli değil: {origin}', { origin: u.origin }));
  const o = isObj(opts) ? opts : {};
  const method = String(o.method || 'GET').toUpperCase();
  if (!FETCH_METHODS.has(method)) throw new Error(t('İzin verilmeyen yöntem: {method}', { method }));
  const headers = {};
  if (o.headers != null) {
    if (!isObj(o.headers)) throw new Error(t('headers nesne olmalı'));
    for (const [k, v] of Object.entries(o.headers)) {
      const lk = k.toLowerCase();
      if (!FETCH_HEADERS.has(lk)) throw new Error(t('İzin verilmeyen başlık: {header}', { header: k }));
      headers[lk] = clip(v, 4000);
    }
  }
  let body;
  if (o.body != null) {
    if (method === 'GET' || method === 'DELETE') throw new Error(t('{method} isteğinde içerik olamaz', { method }));
    if (typeof o.body !== 'string') throw new Error(t('Gövde metin olmalı (JSON.stringify kullanın)'));
    if (utf8(o.body).length > LIMITS.fetchBodyBytes) throw new Error(t('İstek içeriği çok büyük'));
    body = o.body;
  }
  // çerez / kimlik bilgisi gönderilmez; yönlendirme izlenmez (başka kökene kaçış olmasın)
  return { url: u.href, init: { method, headers, body, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store', mode: 'cors' } };
}

// ---------------------------------------------------------------- özel depolama (files izni)
const STORE_KEY_RE = /^[A-Za-z0-9_.-]{1,64}$/;
/** Eklentinin özel anahtar-değer deposunda yazma denetimi → yeni depo nesnesi ya da Error */
export function storageSet(store, key, value) {
  if (!STORE_KEY_RE.test(String(key))) throw new Error(t('Depo anahtarı A–Z, 0–9, _ . - (1–64) olmalı'));
  const json = JSON.stringify(value === undefined ? null : value);
  const next = { ...(store || {}), [key]: json };
  if (Object.keys(next).length > LIMITS.storageKeys) throw new Error(t('En çok {n} anahtar', { n: LIMITS.storageKeys }));
  const size = Object.entries(next).reduce((s, [k, v]) => s + k.length + v.length, 0);
  if (size > LIMITS.storageBytes) throw new Error(t('Eklenti deposu dolu (en çok {n} KB)', { n: LIMITS.storageBytes / 1024 }));
  return next;
}

// ---------------------------------------------------------------- mesaj protokolü
export const ERR = Object.freeze({ EPERM: 'EPERM', ENOSYS: 'ENOSYS', EINVAL: 'EINVAL', EBUSY: 'EBUSY', EFAIL: 'EFAIL', ECLOSED: 'ECLOSED' });

/** Gelen (eklenti → uygulama) iletiyi doğrular; geçerliyse null, değilse hata metni */
export function checkMessage(msg) {
  if (!isObj(msg)) return t('İleti nesne değil');
  if (msg.vc !== PROTOCOL_VERSION) return t('Protokol sürümü uyumsuz');
  if (msg.t === 'ready') return null;
  if (msg.t === 'pong') return typeof msg.n === 'string' && msg.n.length <= 64 ? null : t('Eklentinin "çalışıyorum" yanıtı geçersiz');
  if (msg.t === 'error') return typeof msg.message === 'string' ? null : t('Hata iletisi metin içermeli');
  if (msg.t !== 'call') return t('Bilinmeyen ileti türü: {type}', { type: String(msg.t).slice(0, 20) });
  if (!Number.isSafeInteger(msg.id) || msg.id <= 0) return t('Geçersiz çağrı kimliği');
  if (typeof msg.method !== 'string' || !Object.prototype.hasOwnProperty.call(API_METHODS, msg.method)) return null; // ENOSYS çağrı düzeyinde yanıtlanır
  if (msg.args != null && (!Array.isArray(msg.args) || msg.args.length > LIMITS.args)) return t('Argümanlar en çok 8 öğeli dizi olmalı');
  if (msg.args != null) {
    // files.save: 32 MB dosya base64 ile ~43 MB metin olur; diğer çağrılar yanıtlarla aynı 8 MB bütçede
    const budget = msg.method === 'files.save' ? LIMITS.inboundFileBytes : LIMITS.inboundBytes;
    const why = inboundOverBudget(msg.args, budget, LIMITS.inboundDepth);
    if (why) return why;
  }
  return null;
}

/**
 * Gelen argümanların yaklaşık JSON boyutunu ve iç içelik derinliğini sınırlar (bütçe aşılınca hemen durur, yani en çok
 * bütçe kadar iş yapar; nesne grafiği metne çevrilmez). Döngü derinlik sınırına takılır. Dönüş: null ya da hata metni.
 * Not: Worker → ana iş parçacığı yapısal kopyası (structured clone) bu denetimden ÖNCE tarayıcıda yapılır; burada
 * yalnız aşırı büyük verinin işleyicilere (çizim, depo, panel…) ulaşması engellenir.
 */
export function inboundOverBudget(value, maxBytes, maxDepth) {
  let used = 0;
  const stack = [[value, 0]];
  while (stack.length) {
    const [v, d] = stack.pop();
    if (d > maxDepth) return t('İleti çok derin (en çok {n} düzey)', { n: maxDepth });
    if (typeof v === 'string') used += v.length + 2;
    else if (v == null || typeof v !== 'object') used += 8;
    else if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) used += v.byteLength;
    else if (Array.isArray(v)) { used += 2 + v.length; for (let i = v.length - 1; i >= 0 && used <= maxBytes; i--) stack.push([v[i], d + 1]); }
    else {
      used += 2;
      for (const k in v) {
        if (!Object.prototype.hasOwnProperty.call(v, k)) continue;
        used += k.length + 4;
        if (used > maxBytes) break;
        stack.push([v[k], d + 1]);
      }
    }
    if (used > maxBytes) return t('İleti çok büyük (en çok {n} MB)', { n: Math.round(maxBytes / 1048576) });
  }
  return null;
}

/** JSON'a uygun düz kopya (işlev / döngü / büyük veri reddedilir) */
export function toPlain(v, maxBytes = LIMITS.messageBytes) {
  if (v === undefined) return null;
  const s = JSON.stringify(v);
  if (s === undefined) return null;
  if (s.length > maxBytes) throw Object.assign(new Error(t('Yanıt çok büyük')), { code: ERR.EINVAL });
  return JSON.parse(s);
}

/** Kayan pencere hız sınırı (saf; now enjekte edilebilir) */
export function rateLimiter(limit, windowMs, now = () => Date.now()) {
  const q = [];
  return () => {
    const t = now();
    while (q.length && t - q[0] >= windowMs) q.shift();
    if (q.length >= limit) return false;
    q.push(t);
    return true;
  };
}

/**
 * Uygulama tarafı kanal: eklentiden gelen iletileri izin denetiminden geçirip handlers'a yönlendirir ve yanıtları post ile gönderir.
 *   manifest: doğrulanmış manifest; grants: onaylanan izinler; post(msg): eklentiye gönder (Worker.postMessage);
 *   handlers: {'drawing.query': async (args, ctx) => value, …} — uygulama (src/ext/pluginhost.js) ya da test sahteleri;
 *   onError(msg), onReady(): eklenti olayları; now: saat (test).
 * Dönüş: {receive(msg), emit(event, data), state, dispose()}
 */
/*
 * plugin-sandbox-hardening (Dalga 4D) ekleri — hepsi isteğe bağlı, verilmezse eski davranış:
 *   ask: ["modify-drawing"]   "her seferinde sor" kipindeki izinler (src/plugin/sandbox-policy.js ASKABLE)
 *   confirm({method, permission, args, pluginId}) → 'allow' | 'session' | 'deny' (ya da true/false); yoksa sorulacak
 *       çağrı reddedilir. Aynı anda tek soru: soru açıkken gelen ikinci sorulacak çağrı EBUSY alır (diyalog seli yok).
 *   onPong(nonce)             nabız yanıtı (ping(nonce) ile gönderilen) — src/plugin/sandbox-policy.js createWatchdog
 *   onNetAttempt({url, method, result: 'blocked', reason}) manifest / izin denetiminde kalan ağ denemesi (ağ günlüğü)
 * Ek yöntemler: ping(nonce), allowSession(izin), state.pending (yanıt bekleyen çağrı sayısı; LIMITS.pendingCalls).
 */
export function createHostChannel({ manifest, grants = [], post, handlers = {}, onError, onReady, onLog, now = () => Date.now(),
  ask = [], confirm = null, onPong = null, onNetAttempt = null } = {}) {
  const granted = new Set(grantedSubset(manifest?.permissions || [], grants));
  const declared = new Map();
  for (const c of manifest?.commands || []) for (const n of [c.name, ...c.aliases]) declared.set(n, c.name);
  const askList = normAsk(ask, [...granted]), sessionAllowed = [];
  const state = { ready: false, closed: false, subscribed: false, commands: new Set(), panels: new Set(), calls: 0, denied: 0, pending: 0, asking: false, asked: 0, ask: askList };
  // neden dile bağlı olmayan koddur (src/plugin/sandbox-policy.js NETLOG_REASONS); arayüz gösterirken çevirir
  const fetchReason = (u) => { try { const o = new URL(String(u)); return o.protocol === 'https:' && !(manifest?.network || []).includes(o.origin) ? 'undeclared' : 'request'; } catch { return 'request'; } };
  const denyUntil = new Map(); // izin → bu zamana dek sorulmadan ret (reddin ardından)
  const netAttempt = (args, reason) => { try { onNetAttempt?.({ url: String(args?.[0] ?? '').slice(0, 2000), method: String(args?.[1]?.method || 'GET').toUpperCase().slice(0, 8), result: 'blocked', reason }); } catch { /* günlük hatası çağrıyı değiştirmez */ } };
  const lim = { all: rateLimiter(LIMITS.callsPerWindow, LIMITS.windowMs, now), mod: rateLimiter(LIMITS.modifyPerWindow, LIMITS.windowMs, now), toast: rateLimiter(LIMITS.toastPerWindow, LIMITS.windowMs, now) };
  const ctx = Object.freeze({ pluginId: manifest?.id, manifest, grants: Object.freeze([...granted]), state });
  const send = (m) => { if (state.closed) return; try { post({ vc: PROTOCOL_VERSION, ...m }); } catch (err) { onError?.(t('İleti gönderilemedi: {message}', { message: err?.message || err })); } };
  const fail = (id, code, message) => send({ t: 'result', id, ok: false, error: { code, message: String(message).slice(0, 500) } });

  async function receive(msg) {
    if (state.closed) return;
    const bad = checkMessage(msg);
    if (bad) { if (Number.isSafeInteger(msg?.id) && msg.id > 0) fail(msg.id, ERR.EINVAL, bad); else onError?.(t('Geçersiz ileti: {message}', { message: bad })); return; }
    if (msg.t === 'ready') { state.ready = true; onReady?.(); return; }
    if (msg.t === 'pong') { try { onPong?.(msg.n); } catch { /* yok say */ } return; }
    if (msg.t === 'error') { onError?.(msg.message.slice(0, 1000)); return; }
    const { id, method } = msg;
    const args = msg.args || [];
    state.calls++;
    if (!Object.prototype.hasOwnProperty.call(API_METHODS, method)) return fail(id, ERR.ENOSYS, t('Bilinmeyen yöntem: {method}', { method: String(method).slice(0, 60) }));
    const need = API_METHODS[method];
    if (need && !granted.has(need)) { state.denied++; if (method === 'net.fetch') netAttempt(args, 'permission'); return fail(id, ERR.EPERM, t('İzin yok: {permission} ({label})', { permission: need, label: PERMISSIONS[need].label })); }
    if (!lim.all()) return fail(id, ERR.EBUSY, t('Çok fazla çağrı — yavaşlayın'));
    if (MODIFY_METHODS.has(method) && !lim.mod()) return fail(id, ERR.EBUSY, t('Çok sık çizim değişikliği — en çok 30 / 10 sn'));
    if (method === 'ui.toast' && !lim.toast()) return fail(id, ERR.EBUSY, t('Çok sık bildirim'));
    if (state.pending >= LIMITS.pendingCalls) return fail(id, ERR.EBUSY, t('Yanıt bekleyen çok fazla çağrı (en çok {n})', { n: LIMITS.pendingCalls }));
    state.pending++;
    try {
      // değiştiren çağrıların bağımsız değişken denetimi onay sorusundan ÖNCE: geçersiz çağrı kullanıcıya hiç sorulmaz
      preCheck(method, args);
      // "her seferinde sor": izin bu kipteyse her çağrıdan önce kullanıcıya sorulur (bu oturumda serbest bırakılmadıysa).
      // dryRun (belge değişmez, yalnız özet) sorulmaz.
      const askPerm = isDryRun(method, args) ? null : askDecision(method, askList, sessionAllowed);
      if (askPerm) {
        if (state.asking) throw Object.assign(new Error(t('Önceki onay sorusu yanıtlanmadı')), { code: ERR.EBUSY });
        if ((denyUntil.get(askPerm) || 0) > now()) { state.denied++; throw Object.assign(new Error(t('Kullanıcı az önce reddetti: {permission} (birkaç saniye sonra yeniden sorulur)', { permission: askPerm })), { code: ERR.EPERM }); }
        state.asking = true; state.asked++;
        let ans;
        try { ans = normAnswer(typeof confirm === 'function' ? await confirm({ method, permission: askPerm, args, pluginId: manifest?.id }) : false); }
        catch { ans = 'deny'; }
        finally { state.asking = false; }
        if (state.closed) return;
        if (ans === 'deny') { state.denied++; denyUntil.set(askPerm, now() + LIMITS.askDenyCooldownMs); throw Object.assign(new Error(t('Kullanıcı onaylamadı: {permission}', { permission: askPerm })), { code: ERR.EPERM }); }
        if (ans === 'session' && !sessionAllowed.includes(askPerm)) sessionAllowed.push(askPerm);
      }
      let value;
      switch (method) {
        case 'host.info': value = { apiVersion: API_VERSION, protocol: PROTOCOL_VERSION, plugin: { id: manifest.id, name: manifest.name, version: manifest.version }, grants: [...granted] }; break;
        case 'log': onLog?.(clip(args[0], 2000)); value = true; break;
        case 'drawing.subscribe': state.subscribed = true; value = true; break;
        case 'drawing.unsubscribe': state.subscribed = false; value = true; break;
        case 'drawing.applyOps': value = await call(method, args); break; // denetim: preCheck
        case 'commands.register': {
          const n = String(args[0] ?? '').trim().toUpperCase();
          const main = declared.get(n);
          if (!main) throw Object.assign(new Error(t('Komut manifestte bildirilmemiş: {name}', { name: n })), { code: ERR.EPERM });
          if (!state.commands.has(main)) { await call(method, [main, manifest.commands.find((c) => c.name === main)]); state.commands.add(main); }
          value = main; // eklenti işleyicisini ana adla saklar (komut olayı ana adla gelir)
          break;
        }
        case 'commands.unregister': {
          const main = declared.get(String(args[0] ?? '').trim().toUpperCase());
          if (main && state.commands.has(main)) { await call(method, [main]); state.commands.delete(main); }
          value = main || null; break;
        }
        case 'ui.panel': {
          const spec = sanitizePanel(args[0], manifest);
          value = await call(method, [spec]); state.panels.add(spec.id); break;
        }
        case 'ui.closePanel': { const pid = String(args[0] ?? ''); if (state.panels.has(pid)) { await call(method, [pid]); state.panels.delete(pid); } value = true; break; }
        case 'ui.toast': value = await call(method, [clip(args[0], 300), !!args[1]]); break;
        case 'net.fetch': {
          let req;
          try { req = checkFetch(args[0], args[1], manifest.network); } catch (err) { netAttempt(args, fetchReason(args[0])); throw err; }
          value = await call(method, [req]); break;
        }
        default: value = await call(method, args);
      }
      send({ t: 'result', id, ok: true, value: toPlain(value) });
    } catch (err) {
      fail(id, err?.code && ERR[err.code] ? err.code : ERR.EFAIL, err?.message || String(err));
    } finally {
      state.pending--;
    }
  }
  function preCheck(method, args) {
    const bad = (msg) => { throw Object.assign(new Error(msg), { code: ERR.EINVAL }); };
    if (method === 'drawing.applyOps') {
      if (!Array.isArray(args[0])) bad(t('applyOps bir işlem dizisi bekler'));
      if (args[0].length > LIMITS.opsPerCall) bad(t('Bir çağrıda en çok {n} işlem', { n: LIMITS.opsPerCall }));
    } else if (method === 'drawing.entmod') {
      if ((typeof args[0] !== 'string' && typeof args[0] !== 'number') || String(args[0]) === '') bad(t('entmod bir nesne kimliği (uid) bekler'));
      if (!isObj(args[1])) bad(t('entmod bir değişiklik nesnesi bekler'));
    } else if (method === 'drawing.setvar') {
      if (typeof args[0] !== 'string' || !args[0].trim()) bad(t('setvar bir sistem değişkeni adı bekler'));
    }
  }
  const isDryRun = (method, args) => (method === 'drawing.applyOps' && isObj(args[1]) && args[1].dryRun === true)
    || (method === 'drawing.entmod' && isObj(args[2]) && args[2].dryRun === true);
  async function call(method, args) {
    const fn = handlers[method];
    if (typeof fn !== 'function') throw Object.assign(new Error(t('Bu ortamda desteklenmiyor: {method}', { method })), { code: ERR.ENOSYS });
    return fn(args, ctx);
  }
  /** Uygulama → eklenti olayı (yalnız ilgili izin / abonelik varsa iletilir). Dönüş: gönderildi mi */
  function emit(event, data) {
    if (state.closed) return false;
    if (event === 'change' && !(state.subscribed && granted.has('read-drawing'))) return false;
    if (event === 'command' && !state.commands.has(data?.name)) return false;
    if (event === 'ui' && !state.panels.has(data?.panel)) return false;
    let d;
    try { d = toPlain(data); } catch { return false; }
    send({ t: 'event', event, data: d });
    return true;
  }
  function dispose() { state.closed = true; }
  /** Nabız: eklentiye ping gönderir (önyükleyici aynı nonce ile 'pong' döner). Dönüş: gönderildi mi */
  function ping(nonce) { if (state.closed) return false; send({ t: 'ping', n: String(nonce).slice(0, 64) }); return true; }
  /** "Her seferinde sor" iznini bu kanal (oturum) için serbest bırakır */
  function allowSession(perm) { if (askList.includes(perm) && !sessionAllowed.includes(perm)) sessionAllowed.push(perm); }
  return { receive, emit, state, ctx, dispose, ping, allowSession };
}

// ---------------------------------------------------------------- korumalı alan önyükleyicisi
/** Eklenti Worker'ında kapatılan genel adlar (ağ, depolama, alt işçi, yayın kanalı…) */
export const BLOCKED_GLOBALS = Object.freeze([
  'fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'EventSource', 'WebTransport', 'importScripts', 'Worker', 'SharedWorker',
  'BroadcastChannel', 'indexedDB', 'caches', 'cookieStore', 'RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel',
  'Notification', 'webkitRequestFileSystem', 'requestFileSystem', 'webkitRequestFileSystemSync', 'requestFileSystemSync', 'FileSystemHandle',
  'StorageManager', 'LockManager', 'ServiceWorker', 'PushManager', 'BackgroundFetchManager',
]);

/**
 * Worker içinde çalışacak kaynak: önyükleyici + eklenti kodu. Önyükleyici yasaklı genel adları (ve prototip zincirindeki
 * karşılıklarını) kapatır, navigator'u küçük bir kopyayla değiştirir, `voltcad` API nesnesini kurar; eklenti kodu
 * `(async function (voltcad) { … })` içinde, katı kipte çalışır. meta: {id, name, version, apiVersion, grants}.
 */
export function sandboxWorkerSource(code, meta) {
  const m = JSON.stringify({ id: meta.id, name: meta.name, version: meta.version, apiVersion: meta.apiVersion, grants: meta.grants || [] });
  const blocked = JSON.stringify(BLOCKED_GLOBALS);
  return `'use strict';
(function () {
  const G = self, META = ${m}, BLOCK = ${blocked};
  const post = G.postMessage.bind(G), listen = G.addEventListener.bind(G);
  const lock = (o, k, v) => { try { Object.defineProperty(o, k, { value: v, writable: false, configurable: false, enumerable: false }); } catch (e) { try { delete o[k]; } catch (e2) { /* */ } } };
  for (const k of BLOCK) { for (let o = G; o; o = Object.getPrototypeOf(o)) if (Object.prototype.hasOwnProperty.call(o, k)) lock(o, k, undefined); lock(G, k, undefined); }
  try { const nv = G.navigator || {}; const mini = Object.freeze({ userAgent: String(nv.userAgent || ''), language: String(nv.language || 'tr'), hardwareConcurrency: nv.hardwareConcurrency | 0 }); for (let o = G; o; o = Object.getPrototypeOf(o)) if (Object.prototype.hasOwnProperty.call(o, 'navigator')) lock(o, 'navigator', mini); lock(G, 'navigator', mini); } catch (e) { /* */ }
  let seq = 0;
  const pending = new Map(), cmds = new Map(), panels = new Map(), changes = new Set();
  const call = (method, args) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); post({ vc: ${PROTOCOL_VERSION}, t: 'call', id, method, args: args || [] }); });
  const err = (e) => post({ vc: ${PROTOCOL_VERSION}, t: 'error', message: String((e && (e.stack || e.message)) || e).slice(0, 1000) });
  const safe = (fn, ...a) => { try { const r = fn(...a); if (r && typeof r.then === 'function') r.then(null, err); } catch (e) { err(e); } };
  listen('message', (ev) => {
    const m = ev.data;
    if (!m || m.vc !== ${PROTOCOL_VERSION}) return;
    if (m.t === 'ping') { post({ vc: ${PROTOCOL_VERSION}, t: 'pong', n: String(m.n) }); return; }
    if (m.t === 'result') { const p = pending.get(m.id); if (!p) return; pending.delete(m.id); if (m.ok) p.resolve(m.value); else { const e = new Error(m.error && m.error.message || 'Hata'); e.code = m.error && m.error.code; p.reject(e); } return; }
    if (m.t !== 'event') return;
    if (m.event === 'change') for (const cb of [...changes]) safe(cb, m.data);
    else if (m.event === 'command') { const fn = cmds.get(m.data && m.data.name); if (fn) safe(fn, m.data); }
    else if (m.event === 'ui') { const fn = panels.get(m.data && m.data.panel); if (fn) safe(fn, m.data); }
  });
  listen('unhandledrejection', (ev) => { err(ev.reason); });
  listen('error', (ev) => { err(ev.error || ev.message); });
  const api = Object.freeze({
    apiVersion: META.apiVersion, plugin: Object.freeze({ id: META.id, name: META.name, version: META.version }), grants: Object.freeze(META.grants.slice()),
    has: (perm) => META.grants.includes(perm),
    info: () => call('host.info'),
    log: (...a) => call('log', [a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')]),
    query: (filter) => call('drawing.query', [filter || {}]),
    entget: (uid) => call('drawing.entget', [uid]),
    entmod: (uid, patch, opts) => call('drawing.entmod', [uid, patch, opts || {}]),
    applyOps: (ops, opts) => call('drawing.applyOps', [ops, opts || {}]),
    getvar: (name) => call('drawing.getvar', [name]),
    setvar: (name, value) => call('drawing.setvar', [name, value]),
    onChange(cb) {
      if (typeof cb !== 'function') throw new Error('onChange bir işlev bekler');
      changes.add(cb); if (changes.size === 1) call('drawing.subscribe').catch(err);
      return () => { if (changes.delete(cb) && !changes.size) call('drawing.unsubscribe').catch(() => {}); };
    },
    registerCommand(name, fn) {
      if (typeof fn !== 'function') throw new Error('registerCommand(ad, işlev)');
      return call('commands.register', [name]).then((main) => { cmds.set(main, fn); return true; });
    },
    unregisterCommand: (name) => call('commands.unregister', [name]).then((main) => { if (main) cmds.delete(main); return true; }),
    ui: Object.freeze({
      toast: (msg, isErr) => call('ui.toast', [msg, !!isErr]),
      panel: (spec, onEvent) => call('ui.panel', [spec]).then((r) => { if (typeof onEvent === 'function') panels.set(spec.id, onEvent); return r; }),
      closePanel: (id) => { panels.delete(id); return call('ui.closePanel', [id]); },
    }),
    files: Object.freeze({ open: (opts) => call('files.open', [opts || {}]), save: (name, data, mime) => call('files.save', [name, data, mime]) }),
    storage: Object.freeze({ get: (k) => call('storage.get', [k]), set: (k, v) => call('storage.set', [k, v]), remove: (k) => call('storage.remove', [k]), keys: () => call('storage.keys') }),
    net: Object.freeze({ fetch: (url, opts) => call('net.fetch', [url, opts || {}]) }),
  });
  lock(G, 'voltcad', api);
})();
(async function (voltcad) {
'use strict';
${code}
})(self.voltcad).then(() => self.postMessage({ vc: ${PROTOCOL_VERSION}, t: 'ready' }), (e) => self.postMessage({ vc: ${PROTOCOL_VERSION}, t: 'error', message: String((e && (e.stack || e.message)) || e).slice(0, 1000) }));
`;
}
