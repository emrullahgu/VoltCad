// Ad alanlı IPC kayıt düzeni (Dalga 4, egress-gate). Ayrıntı: docs/features/privacy.md → "Electron IPC düzeni"
//
// electron/ipc/*.cjs modülleri (alt çizgiyle başlayanlar hariç) yüklenir. Her modül şunu verir:
//   module.exports = { ns: 'ad', register(ipc, ctx) { ipc.handle('yontem', SEMA, async (yuk, olay) => sonuç); ipc.emit('olay', veri); } }
// Oluşturucu tarafı (preload.cjs): desktop.call(ns, yöntem, yük) → Promise<sonuç>  ·  desktop.on(ns, olay, cb) → aboneliği bırak
//
// Tek kanal 'vc:call'. Ana süreç yalnız KAYITLI ad alanı + yöntemi ve şemaya UYAN yükü kabul eder; gönderen çerçeve
// uygulamanın kendi sayfası (app://local/) olmalıdır. Yanıt zarfı {ok, value} | {ok:false, code, error}.
// Mevcut düz kanallar (open-file, lock-*, plugins-* …) bu düzenden bağımsızdır ve değişmez.
// Sonraki birimler main.cjs / preload.cjs'e DOKUNMAZ; yalnız yeni electron/ipc/<ad>.cjs dosyası ekler.
'use strict';
const path = require('node:path');

const NS_RE = /^[a-z][a-z0-9-]{0,31}$/;
const METHOD_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,47}$/;
const EVENT_RE = /^[a-zA-Z][a-zA-Z0-9_:-]{0,47}$/;
const DEFAULT_MAX_BYTES = 1 << 20; // 1 MB (yöntem şemasında maxBytes ile değiştirilebilir)

/**
 * Basit şema denetimi. Şema: {type, ...}
 *   type: 'string' (maxLength, minLength, pattern, enum) | 'number' | 'integer' (min, max) | 'boolean' | 'null' | 'any'
 *         'bytes' (Uint8Array / ArrayBuffer; maxLength bayt) | 'array' (items, maxItems) |
 *         'object' (props: {ad: şema}, required: [ad], additional: false (varsayılan) | şema — sözlük değerleri)
 *   type dizi olabilir: ['string', 'null']
 * Dönüş: hata iletisi (dize) ya da null.
 */
function validate(schema, v, at = 'yük', depth = 0) {
  if (!schema) return null;
  if (depth > 16) return `${at}: çok derin`;
  const types = Array.isArray(schema.type) ? schema.type : [schema.type || 'any'];
  const errs = [];
  for (const ty of types) {
    const e = check1(schema, ty, v, at, depth);
    if (!e) return null;
    errs.push(e);
  }
  return errs[0];
}
function check1(s, ty, v, at, depth) {
  switch (ty) {
    case 'any': return v === undefined ? `${at}: eksik` : null;
    case 'null': return v === null || v === undefined ? null : `${at}: null olmalı`;
    case 'boolean': return typeof v === 'boolean' ? null : `${at}: mantıksal değer olmalı`;
    case 'number': case 'integer': {
      if (typeof v !== 'number' || !Number.isFinite(v)) return `${at}: sayı olmalı`;
      if (ty === 'integer' && !Number.isInteger(v)) return `${at}: tam sayı olmalı`;
      if (s.min != null && v < s.min) return `${at}: en az ${s.min}`;
      if (s.max != null && v > s.max) return `${at}: en çok ${s.max}`;
      return null;
    }
    case 'string': {
      if (typeof v !== 'string') return `${at}: metin olmalı`;
      if (s.maxLength != null && v.length > s.maxLength) return `${at}: çok uzun`;
      if (s.minLength != null && v.length < s.minLength) return `${at}: çok kısa`;
      if (s.enum && !s.enum.includes(v)) return `${at}: izin verilmeyen değer`;
      if (s.pattern && !new RegExp(s.pattern).test(v)) return `${at}: biçim geçersiz`;
      return null;
    }
    case 'bytes': {
      const n = v instanceof Uint8Array ? v.byteLength : v instanceof ArrayBuffer ? v.byteLength : -1;
      if (n < 0) return `${at}: bayt dizisi olmalı`;
      if (s.maxLength != null && n > s.maxLength) return `${at}: çok büyük`;
      return null;
    }
    case 'array': {
      if (!Array.isArray(v)) return `${at}: dizi olmalı`;
      if (s.maxItems != null && v.length > s.maxItems) return `${at}: çok fazla öğe`;
      for (let i = 0; i < v.length; i++) { const e = validate(s.items, v[i], `${at}[${i}]`, depth + 1); if (e) return e; }
      return null;
    }
    case 'object': {
      if (v == null || typeof v !== 'object' || Array.isArray(v) || v instanceof Uint8Array || v instanceof ArrayBuffer) return `${at}: nesne olmalı`;
      const proto = Object.getPrototypeOf(v);
      if (proto !== Object.prototype && proto !== null) return `${at}: düz nesne olmalı`;
      const props = s.props || {};
      for (const r of s.required || []) if (!Object.prototype.hasOwnProperty.call(v, r) || v[r] === undefined) return `${at}.${r}: eksik`;
      const keys = Object.keys(v);
      if (s.maxKeys != null && keys.length > s.maxKeys) return `${at}: çok fazla alan`;
      for (const k of keys) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') return `${at}.${k}: izin verilmeyen alan`;
        if (Object.prototype.hasOwnProperty.call(props, k)) { const e = validate(props[k], v[k], `${at}.${k}`, depth + 1); if (e) return e; continue; }
        if (!s.additional) return `${at}.${k}: bilinmeyen alan`;
        if (typeof s.additional === 'object') { const e = validate(s.additional, v[k], `${at}.${k}`, depth + 1); if (e) return e; }
      }
      return null;
    }
    default: return `${at}: bilinmeyen şema türü ${ty}`;
  }
}

/** Yükün yaklaşık boyutu (bayt dizileri bayt sayısıyla; JSON'a çevrilemeyen yük sonsuz sayılır) */
function payloadBytes(v) {
  let extra = 0;
  try {
    const s = JSON.stringify(v, (_k, x) => {
      if (x instanceof Uint8Array || x instanceof ArrayBuffer) { extra += x.byteLength; return null; }
      return x;
    });
    return (s ? s.length : 0) + extra;
  } catch { return Infinity; }
}

class IpcError extends Error { constructor(code, message) { super(message); this.code = code; } }

/**
 * Kayıt düzeni. ipcMain: Electron ipcMain (ya da sınamada sahtesi: {handle(kanal, fn)}).
 * ctx: modüllere verilen bağlam (app, getWin, net, session, t …).
 * opts.isTrustedSender(event) → bool (varsayılan: gönderen çerçeve app://local/).
 * opts.send(kanal, veri): olay gönderimi (varsayılan: ctx.getWin().webContents.send).
 */
function createHub(ipcMain, ctx = {}, opts = {}) {
  const spaces = new Map(); // ns → Map(yöntem → {schema, fn})
  const isTrustedSender = opts.isTrustedSender || defaultTrustedSender;
  const send = opts.send || ((ch, data) => { const w = ctx.getWin && ctx.getWin(); if (w && !w.isDestroyed?.()) w.webContents.send(ch, data); });
  const log = opts.log || ((...a) => console.warn(...a));

  function use(mod, file = '') {
    if (!mod || typeof mod !== 'object' || typeof mod.register !== 'function') throw new Error(`IPC modülü geçersiz: ${file}`);
    const ns = String(mod.ns || '');
    if (!NS_RE.test(ns)) throw new Error(`IPC ad alanı geçersiz: ${ns} (${file})`);
    if (spaces.has(ns)) throw new Error(`IPC ad alanı iki kez kayıtlı: ${ns}`);
    const methods = new Map();
    spaces.set(ns, methods);
    const api = Object.freeze({
      ns,
      handle(method, schema, fn) {
        if (!METHOD_RE.test(String(method))) throw new Error(`IPC yöntem adı geçersiz: ${ns}.${method}`);
        if (typeof fn !== 'function') throw new Error(`IPC işleyicisi yok: ${ns}.${method}`);
        if (methods.has(method)) throw new Error(`IPC yöntemi iki kez kayıtlı: ${ns}.${method}`);
        methods.set(method, { schema: schema || { type: 'null' }, fn });
      },
      emit(event, data) {
        if (!EVENT_RE.test(String(event))) throw new Error(`IPC olay adı geçersiz: ${ns}.${event}`);
        try { send('vc:event', { ns, event: String(event), data }); } catch (err) { log('IPC olayı gönderilemedi', ns, event, err && err.message); }
      },
    });
    mod.register(api, ctx);
    return ns;
  }

  /** electron/ipc/*.cjs modüllerini yükle (alt çizgiyle başlayanlar ve .test dosyaları hariç; alfabetik sıra) */
  function loadDir(dir, fs = require('node:fs')) {
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => /^[a-z0-9][a-z0-9-]*\.cjs$/i.test(f)).sort(); } catch { return []; }
    const out = [];
    for (const f of files) {
      try { out.push(use(require(path.join(dir, f)), f)); } catch (err) { log(`IPC modülü yüklenemedi: ${f}`, err && err.message); }
    }
    return out;
  }

  /** 'vc:call' işleyicisi: zarf döndürür, asla fırlatmaz */
  async function call(event, ns, method, payload) {
    try {
      if (!isTrustedSender(event)) throw new IpcError('SENDER', 'IPC: güvenilmeyen gönderen');
      if (typeof ns !== 'string' || !spaces.has(ns)) throw new IpcError('NO_NS', `IPC: kayıtsız ad alanı: ${String(ns).slice(0, 40)}`);
      const m = typeof method === 'string' ? spaces.get(ns).get(method) : null;
      if (!m) throw new IpcError('NO_METHOD', `IPC: kayıtsız yöntem: ${ns}.${String(method).slice(0, 48)}`);
      const max = m.schema.maxBytes || DEFAULT_MAX_BYTES;
      if (payloadBytes(payload) > max) throw new IpcError('TOO_BIG', `IPC: yük çok büyük (${ns}.${method})`);
      const err = validate(m.schema, payload === undefined ? null : payload);
      if (err) throw new IpcError('SCHEMA', `IPC: şema dışı yük (${ns}.${method}): ${err}`);
      const value = await m.fn(payload === undefined ? null : payload, event);
      return { ok: true, value: value === undefined ? null : value };
    } catch (err) {
      return { ok: false, code: err && err.code ? String(err.code) : 'ERROR', error: String((err && err.message) || err) };
    }
  }

  /** ipcMain'e tek kanalı bağla */
  function attach() { ipcMain.handle('vc:call', (e, ns, method, payload) => call(e, ns, method, payload)); }

  return { use, loadDir, call, attach, namespaces: () => [...spaces.keys()], methods: (ns) => [...(spaces.get(ns) || new Map()).keys()] };
}

function defaultTrustedSender(e) {
  try {
    const url = (e && e.senderFrame && e.senderFrame.url) || '';
    return url.startsWith('app://local/');
  } catch { return false; }
}

module.exports = { createHub, validate, payloadBytes, defaultTrustedSender, NS_RE, METHOD_RE, DEFAULT_MAX_BYTES };
