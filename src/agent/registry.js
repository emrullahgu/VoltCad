// Ajan çekirdeği — araç kaydı (saf mantık, DOM yok). Ayrıntı: docs/features/agent-core.md
//
// Araç tanımı:
//   {name, description, input_schema, kind: 'read' | 'propose', run: async (input, ctx) => sonuç,
//    title?, source? ('core' | 'plugin:<id>' | birim adı), maxResultBytes?, timeoutMs?}
//   - name: ^[a-zA-Z][a-zA-Z0-9_-]{0,63}$ (Anthropic ve OpenAI araç adı kuralının ortak alt kümesi).
//   - kind 'read': yalnız okur, sonucu (JSON'a çevrilebilir değer ya da dizgi) modele döner.
//   - kind 'propose': belgeyi DEĞİŞTİRMEZ; {ops, label?, rationale?} döner. Çekirdek ops'u dryRun ile doğrular ve bir
//     öneri kaydı oluşturur (proposals.js). Öneri yalnız kullanıcı onayıyla, arayüzden uygulanır.
//   - Ajanın çağırabileceği bir "uygula" aracı YOKTUR: 'apply' türü ya da adında apply/uygula geçen araç reddedilir.
import { lintSchema } from './schema.js';
import { t } from '../i18n.js';

export const TOOL_KINDS = Object.freeze(['read', 'propose']);
export const TOOL_NAME_RE = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
/** Uygulama / yürütme çağrıştıran adlar: model bu araçları çağıramaz (öneri yalnız kullanıcı onayıyla uygulanır) */
const FORBIDDEN_WORDS = new Set(['apply', 'commit', 'execute', 'exec', 'eval', 'uygula']);
/** Ad sözcüklere bölünür (_ - ve camelCase); yasak sözcük varsa true */
export const forbiddenToolName = (name) => String(name).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[_-]+/).some((w) => FORBIDDEN_WORDS.has(w));
export const DEFAULT_MAX_RESULT_BYTES = 32 * 1024;
export const DEFAULT_TIMEOUT_MS = 30000;

const isObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);

/** Tanımı denetler; dönüş: hata iletileri (boş: geçerli) */
export function checkToolDef(def) {
  const errs = [];
  if (!isObj(def)) return [t('Araç tanımı bir nesne olmalı')];
  if (typeof def.name !== 'string' || !TOOL_NAME_RE.test(def.name)) errs.push(t('Geçersiz araç adı: {name}', { name: String(def.name) }));
  else if (forbiddenToolName(def.name)) errs.push(t('"{name}": ajan aracı uygulama/yürütme yapamaz; değişiklikler öneri olarak sunulur', { name: def.name }));
  if (def.kind === 'apply') errs.push(t('"apply" türünde ajan aracı olamaz; öneriler yalnız kullanıcı onayıyla uygulanır'));
  else if (!TOOL_KINDS.includes(def.kind)) errs.push(t('Araç türü "read" ya da "propose" olmalı'));
  if (typeof def.description !== 'string' || !def.description.trim()) errs.push(t('Araç açıklaması gerekli'));
  else if (def.description.length > 4096) errs.push(t('Araç açıklaması çok uzun (en çok 4096 karakter)'));
  if (typeof def.run !== 'function') errs.push(t('run işlevi gerekli'));
  errs.push(...lintSchema(def.input_schema, { root: true }));
  for (const k of ['maxResultBytes', 'timeoutMs']) if (def[k] != null && !(Number.isFinite(def[k]) && def[k] > 0)) errs.push(t('{k} sıfırdan büyük bir sayı olmalı', { k }));
  return errs;
}

/**
 * Araç kaydı. Aynı ad ikinci kez kaydedilemez (önce çıkış işleviyle kaldırılmalı).
 * register(def) → çıkış işlevi; hatalı tanımda Error fırlatır.
 */
export function createToolRegistry() {
  const tools = new Map();
  const listeners = new Set();
  const emit = () => { for (const fn of listeners) { try { fn(); } catch (err) { console.warn('Ajan aracı dinleyicisi', err); } } };
  const api = {
    register(def) {
      const errs = checkToolDef(def);
      if (errs.length) throw new Error(t('Ajan aracı kaydedilemedi: {errors}', { errors: errs.join('; ') }));
      if (tools.has(def.name)) throw new Error(t('Bu adla bir ajan aracı zaten kayıtlı: {name}', { name: def.name }));
      const entry = Object.freeze({
        name: def.name, title: def.title || def.name, description: def.description, kind: def.kind,
        input_schema: structuredClone(def.input_schema), run: def.run, source: def.source || 'core',
        maxResultBytes: def.maxResultBytes || DEFAULT_MAX_RESULT_BYTES, timeoutMs: def.timeoutMs || DEFAULT_TIMEOUT_MS,
      });
      tools.set(def.name, entry);
      emit();
      return () => { if (tools.get(def.name) === entry) { tools.delete(def.name); emit(); } };
    },
    unregister(name) { const had = tools.delete(name); if (had) emit(); return had; },
    has: (name) => tools.has(name),
    get: (name) => tools.get(name) || null,
    /** filter: {kinds?: ['read'], names?: [...], sources?: [...]} */
    list(filter = {}) {
      let out = [...tools.values()];
      if (Array.isArray(filter.kinds)) out = out.filter((x) => filter.kinds.includes(x.kind));
      if (Array.isArray(filter.names)) out = out.filter((x) => filter.names.includes(x.name));
      if (Array.isArray(filter.sources)) out = out.filter((x) => filter.sources.includes(x.source));
      return out.sort((a, b) => a.name.localeCompare(b.name));
    },
    /** Sağlayıcıdan bağımsız araç listesi (sağlayıcılar kendi biçimine çevirir): [{name, description, input_schema}] */
    specs(filter = {}) {
      return api.list(filter).map((x) => ({ name: x.name, description: x.description, input_schema: structuredClone(x.input_schema) }));
    },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    clear() { tools.clear(); emit(); },
    get size() { return tools.size; },
  };
  return api;
}

/** Uygulama geneli kayıt (src/ext-api.js registerAgentTool buraya yazar) */
export const agentToolRegistry = createToolRegistry();
