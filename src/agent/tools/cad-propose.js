// Ajan CAD araçları — değişiklik önerisi (saf mantık, DOM yok). Ayrıntı: docs/features/agent-tools-cad.md
//
//   check_changes     (read)    İşlem API v1 listesini belgeyi değiştirmeden dener (dryRun): özet ya da hatalar.
//   propose_changes   (propose) İşlem listesini ÖNERİ olarak sunar. Belge değişmez; öneri yalnız kullanıcı "Uygula"ya basarsa
//                               tek geri alma adımı olarak uygulanır (src/agent/proposals.js).
//
// Atomiklik: listede var olmayan bir UID'ye (mod / del) başvuru varsa TÜM liste reddedilir; hiçbir öneri açılmaz.
// Aynı listede daha önce {op:'add', uid} ile eklenen UID'ler geçerli sayılır. Ardından görünümün dryRun'ı (ops.js
// applyOps, atomik) çalışır; tek işlem hatalıysa yine hiçbir şey önerilmez.
import { OP_KINDS } from '../../ops.js';
import { validUid } from '../../uid.js';
import { TOOL_SOURCE, MAX_RESULT_BYTES, fitRows, TOKEN_BUDGET } from './cad-read.js';
import { t } from '../../i18n.js';

export const PROPOSE_MAX_OPS = 2000;
const isObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);

/** İşlem listesindeki geçersiz / bulunamayan UID başvuruları. Dönüş: [{index, op, uid, reason}] */
export function invalidUidRefs(view, ops) {
  const bad = [];
  const added = new Set();
  const removed = new Set();
  (Array.isArray(ops) ? ops : []).forEach((o, index) => {
    if (!isObj(o)) return;
    if (o.op === 'add') { if (typeof o.uid === 'string') { added.add(o.uid); removed.delete(o.uid); } return; }
    if (o.op !== 'mod' && o.op !== 'del') return;
    const uid = o.uid;
    if (typeof uid !== 'string' || !validUid(uid)) { bad.push({ index, op: o.op, uid: String(uid), reason: 'invalid' }); return; }
    const exists = (added.has(uid) || !!view.entity(uid)) && !removed.has(uid);
    if (!exists) { bad.push({ index, op: o.op, uid, reason: 'missing' }); return; }
    if (o.op === 'del') removed.add(uid);
  });
  return bad;
}

/** Hata iletisi (modele ve kullanıcıya) */
function uidError(bad) {
  const list = bad.slice(0, 20).map((b) => `#${b.index} ${b.op} ${b.uid}`).join(', ');
  return t('Geçersiz ya da bulunamayan UID başvurusu ({n}): {list}. Hiçbir değişiklik önerilmedi; UID\'leri find_entities ile doğrula.', { n: bad.length, list: bad.length > 20 ? list + ', …' : list });
}

/** dryRun hatalarını tek metne çevirir */
const dryErrors = (errs) => (errs || []).slice(0, 20).map((e) => (e.index >= 0 ? `#${e.index} (${e.op}): ${e.message}` : e.message)).join('\n');

/** Ortak doğrulama: UID başvuruları + dryRun. Dönüş {ok, summary?, text?, noop?, error?} */
export function checkOps(view, ops) {
  if (!Array.isArray(ops) || !ops.length) return { ok: false, error: t('Öneride işlem yok') };
  if (ops.length > PROPOSE_MAX_OPS) return { ok: false, error: t('Öneride çok fazla işlem var (en çok {n})', { n: PROPOSE_MAX_OPS }) };
  const bad = invalidUidRefs(view, ops);
  if (bad.length) return { ok: false, error: uidError(bad), bad };
  const r = view.dryRun(structuredClone(ops));
  if (!r.ok) return { ok: false, error: t('İşlem listesi geçersiz; hiçbir değişiklik önerilmedi:\n{errors}', { errors: dryErrors(r.errors) }) };
  return { ok: true, summary: r.summary, text: r.text, noop: !!r.noop };
}

const OP_SCHEMA = {
  type: 'object',
  required: ['op'],
  properties: {
    op: { type: 'string', enum: OP_KINDS },
    uid: { type: 'string', maxLength: 64 },
    entity: { type: 'object' },
    patch: { type: 'object' },
    name: { type: 'string', maxLength: 255 },
    value: {},
    props: { type: 'object' },
    replace: { type: 'boolean' },
    delete: { type: 'boolean' },
    soft: { type: 'boolean' },
    def: { type: 'object' },
    uids: { type: 'array', items: { type: 'string', maxLength: 64 } },
  },
};
const OPS_DOC = 'İşlem API v1 listesi (atomik). Biçimler: {op:"add", entity:{type, layer, …}} | {op:"mod", uid, patch:{alan: değer|null}} | {op:"mod", uid, entity:{…}} | {op:"del", uid} | {op:"layer", name, props?:{color:"#rrggbb", off, frozen, locked}} | {op:"layer", name, delete:true} | {op:"setvar", name:"LTSCALE"|"INSUNITS"|…, value} | {op:"block", name, def:{basePoint, entities}} | {op:"order", uids:[…]}. Nesne alanları get_entities çıktısındaki adlarla aynıdır (LINE: startPoint/endPoint {x,y,z}; CIRCLE: center, radius; TEXT: startPoint, textHeight, text; INSERT: name, insertionPoint, rotation, xScale, yScale).';

/** Öneri araçları. opts: {budget?} */
export function createCadProposeTools(opts = {}) {
  const budget = opts.budget ?? TOKEN_BUDGET;
  return [
    {
      name: 'check_changes', title: t('Değişikliği dene'), kind: 'read', source: TOOL_SOURCE, maxResultBytes: MAX_RESULT_BYTES,
      description: `İşlem listesini çizimi DEĞİŞTİRMEDEN dener (dryRun) ve ne olacağını özetler: eklenen/değişen/silinen UID'ler ya da hatalar. Öneri açmaz. ${OPS_DOC}`,
      input_schema: { type: 'object', additionalProperties: false, required: ['ops'], properties: { ops: { type: 'array', items: OP_SCHEMA, minItems: 1, maxItems: PROPOSE_MAX_OPS, description: 'İşlem listesi' } } },
      run: async (input, ctx) => {
        if (!ctx?.view) throw new Error(t('Açık belge yok'));
        const r = checkOps(ctx.view, input.ops);
        if (!r.ok) throw new Error(r.error);
        const s = r.summary || {};
        const ids = (a) => (Array.isArray(a) ? a : []);
        const head = { ok: true, noop: r.noop, text: r.text, counts: { added: ids(s.added).length, modified: ids(s.modified).length, deleted: ids(s.deleted).length } };
        return fitRows(head, [...ids(s.modified).map((u) => ({ uid: u, change: 'modified' })), ...ids(s.deleted).map((u) => ({ uid: u, change: 'deleted' }))], budget, 'uids');
      },
    },
    {
      name: 'propose_changes', title: t('Değişiklik öner'), kind: 'propose', source: TOOL_SOURCE, maxResultBytes: MAX_RESULT_BYTES,
      description: `Çizim değişikliğini kullanıcıya ÖNERİ olarak sunar. Çizim değişmez: kullanıcı önizlemeyi görür ve "Uygula" derse tek geri alma adımı olarak uygulanır. Geçersiz ya da bulunamayan bir UID varsa liste bütünüyle reddedilir. label kısa başlık, rationale gerekçe. ${OPS_DOC}`,
      input_schema: {
        type: 'object', additionalProperties: false, required: ['ops', 'label'],
        properties: {
          ops: { type: 'array', items: OP_SCHEMA, minItems: 1, maxItems: PROPOSE_MAX_OPS },
          label: { type: 'string', minLength: 1, maxLength: 120, description: 'Kısa başlık, ör. "Prizleri E-PRIZ katmanına taşı"' },
          rationale: { type: 'string', maxLength: 2000, description: 'Neden bu değişiklik' },
        },
      },
      run: async (input, ctx) => {
        if (!ctx?.view) throw new Error(t('Açık belge yok'));
        const r = checkOps(ctx.view, input.ops);
        if (!r.ok) throw new Error(r.error);
        if (r.noop) throw new Error(t('Öneri belgede hiçbir şeyi değiştirmiyor'));
        return { ops: input.ops, label: input.label, rationale: input.rationale || '' };
      },
    },
  ];
}
