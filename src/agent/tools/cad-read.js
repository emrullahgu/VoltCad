// Ajan CAD araçları — okuma ve bulma (saf mantık, DOM yok). Ayrıntı: docs/features/agent-tools-cad.md
//
// Araçlar yalnız ctx.view'u (src/agent/context.js makeDocView: salt okunur belge görünümü) kullanır; belgeye dokunmaz.
//   get_drawing_summary   çizim özeti (sayımlar, katmanlar, kapsam, seçim)
//   find_entities         süzgeçle nesne bulma: tip / katman (wcmatch), metin, blok adı, renk, kutu, UID, seçim; sayfalı
//   get_entities          UID listesiyle nesnelerin ayrıntısı
//   list_layers           katmanlar ve nesne sayıları
//   list_blocks           blok tanımları ve yerleşim (INSERT) sayıları
//
// Token bütçesi: her çıktı fitRows ile TOKEN_BUDGET'a (≈ 4 karakter/token kestirimiyle) sığdırılır; sığmayan satırlar
// atılır ve {truncated: true, next_offset} bildirilir. Model, daha dar süzgeç ya da offset ile devam eder.
//
// Araç açıklamaları ve şema metinleri modele gider (arayüz dizgisi değildir; prompt-tr.js ile aynı ilke): t() ile sarılmaz.
// Kullanıcının da görebileceği hata iletileri ve başlıklar t() ile sarılır.
import { estimateTokens } from '../context.js';
import { cleanMText } from '../../geometry.js';
import { t } from '../../i18n.js';

/** Bu birimin araçlarının kaynak etiketi (registry source) */
export const TOOL_SOURCE = 'agent-tools-cad';
/** Araç çıktısı için varsayılan token bütçesi (≈ 4000 token ≈ 14 KB) */
export const TOKEN_BUDGET = 4000;
/** limitResult için bayt sınırı: bütçe aşılmaz; kırpma yalnız son güvenlik ağıdır */
export const MAX_RESULT_BYTES = 24 * 1024;
export const FIND_LIMIT_MAX = 200;
export const GET_UIDS_MAX = 50;

const isObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
/** Sayıyı 3 ondalığa yuvarlar (token tasarrufu; çizim birimi) */
export const r3 = (v) => (Number.isFinite(+v) ? Math.round(+v * 1000) / 1000 : v);
const pt = (p) => (p && Number.isFinite(+p.x) ? [r3(p.x), r3(p.y)] : null);
/** Metni kırpar; sondaki "…" gizleyiciye yarım kalmış adı bildirir (redact.js) */
export const clip = (s, n = 120) => { const x = String(s ?? ''); return x.length > n ? x.slice(0, n - 1) + '…' : x; };

/**
 * Metin araması için katlama: Türkçe ve ASCII büyük harfler aynı sonuca iner (I, İ, ı, i → i). toLocaleLowerCase('tr')
 * tek başına 'PRIZ' → 'prız' verir ve 'priz' bulunamaz; DXF / İngilizce çizimlerde ASCII büyük harf yaygındır.
 */
export const foldText = (s) => String(s ?? '').normalize('NFC').toLocaleLowerCase('tr').replace(/ı/g, 'i').replace(/i̇/g, 'i');

/** Nesnenin düz metni (TEXT / MTEXT / ATTRIB / ATTDEF; INSERT öznitelikleri birleşik) */
export function entityText(e) {
  if (!e) return '';
  if (e.type === 'MTEXT') return cleanMText(String(e.text ?? '')).replace(/\n/g, ' ');
  if (e.type === 'TEXT' || e.type === 'ATTRIB' || e.type === 'ATTDEF') return String(e.text ?? '');
  if (e.type === 'INSERT' && Array.isArray(e.attribs)) return e.attribs.map((a) => String(a?.text ?? '')).filter(Boolean).join(' ');
  return '';
}

/** Modele dönen kısa nesne satırı (geometri özetlenir; tam ayrıntı get_entities ile) */
export function compactEntity(e) {
  const o = { uid: e.uid, type: e.type, layer: e.layer ?? '0' };
  if (e.colorIndex != null && e.colorIndex !== 256) o.color = e.colorIndex;
  switch (e.type) {
    case 'LINE': o.p0 = pt(e.startPoint); o.p1 = pt(e.endPoint); break;
    case 'CIRCLE': o.c = pt(e.center); o.r = r3(e.radius); break;
    case 'ARC': o.c = pt(e.center); o.r = r3(e.radius); o.a0 = r3(e.startAngle); o.a1 = r3(e.endAngle); break;
    case 'POINT': o.p = pt(e.position); break;
    case 'TEXT': case 'ATTRIB': case 'ATTDEF': o.at = pt(e.startPoint); o.h = r3(e.textHeight); o.text = clip(entityText(e)); break;
    case 'MTEXT': o.at = pt(e.insertionPoint); o.h = r3(e.textHeight); o.text = clip(cleanMText(String(e.text ?? ''))); break; // satır sonu korunur: antet satırları ayrı ayrı gizlenir (redact.js)
    case 'INSERT': {
      o.name = e.name; o.at = pt(e.insertionPoint);
      if (e.rotation) o.rot = r3(e.rotation);
      if ((e.xScale ?? 1) !== 1 || (e.yScale ?? 1) !== 1) o.scale = [r3(e.xScale ?? 1), r3(e.yScale ?? 1)];
      // etiketiyle verilir: etiketsiz birleşik metinde antetteki ad / sicil gizlenemez (redact.js {tag, value} çiftini tanır)
      const a = (Array.isArray(e.attribs) ? e.attribs : []).filter((x) => String(x?.text ?? '') !== '');
      if (a.length) o.attribs = a.slice(0, 24).map((x) => ({ tag: String(x.tag ?? ''), value: clip(x.text, 60) }));
      if (a.length > 24) o.attribs_total = a.length;
      break;
    }
    case 'LWPOLYLINE': case 'POLYLINE2D': {
      const v = Array.isArray(e.vertices) ? e.vertices : [];
      o.n = v.length; if (e.flag & 1) o.closed = true;
      if (v.length) { o.first = pt(v[0]); o.last = pt(v[v.length - 1]); }
      break;
    }
    case 'ELLIPSE': o.c = pt(e.center); o.ratio = r3(e.axisRatio); break;
    default: break;
  }
  return o;
}

/**
 * Satırları token bütçesine sığdırır. head: satırlar dışındaki alanlar; key: dizi alanının adı.
 * Dönüş: {...head, [key]: sığan satırlar, returned, truncated} (truncated: en az bir satır atıldı).
 */
export function fitRows(head, rows, budget = TOKEN_BUDGET, key = 'rows') {
  const build = (n) => ({ ...head, returned: n, truncated: n < rows.length, [key]: rows.slice(0, n) });
  const tok = (o) => estimateTokens(JSON.stringify(o));
  if (tok(build(rows.length)) <= budget) return build(rows.length);
  let lo = 0, hi = rows.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (tok(build(mid)) <= budget) lo = mid; else hi = mid - 1; }
  return build(lo);
}

/**
 * Büyük nesneyi bütçeye sığacak biçimde kısaltır (iç içe diziler / nesneler dahil, özyinelemeli); kopya döner.
 * Uzun dizi → ilk maxArray öğe + <alan>_total; uzun metin kırpılır; maxDepth'ten derin yapı {_truncated: true} olur.
 */
export function trimEntity(e, { maxArray = 200, maxText = 2000, maxDepth = 6 } = {}) {
  const rec = (v, depth) => {
    if (typeof v === 'string') return v.length > maxText ? v.slice(0, maxText) + '…' : v;
    if (v == null || typeof v !== 'object') return v;
    if (depth >= maxDepth) return Array.isArray(v) ? { _truncated: true, _total: v.length } : { _truncated: true };
    if (Array.isArray(v)) return v.slice(0, maxArray).map((x) => rec(x, depth + 1));
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      out[k] = rec(x, depth + 1);
      if (Array.isArray(x) && x.length > maxArray) out[`${k}_total`] = x.length;
    }
    return out;
  };
  return rec(e || {}, 0);
}

const needView = (ctx) => { if (!ctx?.view) throw new Error(t('Açık belge yok')); return ctx.view; };
const BBOX = { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4, description: '[x0, y0, x1, y1] çizim biriminde; kesişen nesneler' };

/**
 * find_entities süzgeç mantığı (araçtan bağımsız sınanır). input: araç girdisi; view: makeDocView.
 * Dönüş: {total, offset, entities: compactEntity[] (offset..offset+limit)}
 */
export function findEntities(view, input = {}) {
  const limit = Math.min(Math.max(1, Math.floor(input.limit ?? 50)), FIND_LIMIT_MAX);
  const offset = Math.max(0, Math.floor(input.offset ?? 0));
  const textQ = typeof input.text === 'string' && input.text ? foldText(input.text) : null;
  const blockRe = typeof input.block === 'string' && input.block ? input.block : null;
  let uids = Array.isArray(input.uids) ? input.uids.filter((u) => typeof u === 'string') : null;
  if (input.selected) { const sel = new Set(view.selection()); uids = uids ? uids.filter((u) => sel.has(u)) : [...sel]; }
  const filter = {};
  // type / layer kalıpları görünüme verilmez (RegExp wcmatch geri izleme riski); güvenli eşleyiciyle burada süzülür
  const typeMatch = input.type ? wcmatchFn(input.type) : null;
  const layerMatch = input.layer ? wcmatchFn(input.layer) : null;
  if (Array.isArray(input.bbox) && input.bbox.length === 4) filter.bbox = input.bbox;
  if (uids) filter.uids = uids;
  const out = [];
  let i = 0;
  const blockMatch = blockRe ? wcmatchFn(blockRe) : null;
  filter.where = (e) => {
    if (typeMatch && !typeMatch(e.type)) return false;
    if (layerMatch && !layerMatch(e.layer ?? '0')) return false;
    if (blockMatch && !(e.type === 'INSERT' && blockMatch(e.name))) return false;
    if (input.color != null && (e.colorIndex ?? 256) !== input.color) return false;
    if (textQ && !foldText(entityText(e)).includes(textQ)) return false;
    if (!input.count_only && i >= offset && out.length < limit) out.push(compactEntity(e));
    i++;
    return true;
  };
  const total = view.count(filter);
  return { total, offset, entities: out };
}

// ops.js wcmatch ile aynı kurallar (* ? # @ . ~ ve virgülle seçenekler, büyük/küçük harf duyarsız), ama düzenli ifade
// DEĞİL: kalıbı model yazar ve "*A*A*A*A*A*B" gibi bir kalıp geri izlemeli RegExp'te uzun adlarda O(nᵏ) sürer
// (eşzamanlı; araç süre sınırı kesemez, arayüz donar). Burada klasik joker eşleme: en çok O(|ad|·|kalıp|).
// Bu yüzden type / layer süzgeçleri de görünüme (ops.js queryEntities → RegExp wcmatch) verilmez, burada eşlenir.
const UPPER_ALPHA = /[A-Za-zÇĞİÖŞÜ]/;
const ALNUM = /[A-Za-z0-9]/;
function oneChar(tk, c) {
  switch (tk) {
    case '?': return true;
    case '#': return c >= '0' && c <= '9';
    case '@': return UPPER_ALPHA.test(c);
    case '.': return !ALNUM.test(c);
    default: return tk === c;
  }
}
function globTokens(p) {
  const out = [];
  // UTF-16 birimleriyle (adla aynı dizinleme); ardışık * tek * olur
  for (let k = 0; k < p.length; k++) { const ch = p[k]; if (ch === '*' && out[out.length - 1] === '*') continue; out.push(ch); }
  return out;
}
function globMatch(tk, s) {
  let i = 0, j = 0, star = -1, mark = 0;
  while (i < s.length) {
    if (j < tk.length && tk[j] !== '*' && oneChar(tk[j], s[i])) { i++; j++; }
    else if (j < tk.length && tk[j] === '*') { star = j++; mark = i; }
    else if (star >= 0) { j = star + 1; i = ++mark; }
    else return false;
  }
  while (j < tk.length && tk[j] === '*') j++;
  return j === tk.length;
}
function wcmatchFn(pattern) {
  const alts = String(pattern ?? '').toUpperCase().split(',').map((p0) => {
    let p = p0, neg = false;
    if (p.startsWith('~')) { neg = true; p = p.slice(1); }
    return { tk: globTokens(p), neg };
  });
  return (s) => { const u = String(s ?? '').toUpperCase(); return alts.some(({ tk, neg }) => globMatch(tk, u) !== neg); };
}

/** Okuma araçlarının tanımları (registerAgentTool'a verilir). opts: {budget?} */
export function createCadReadTools(opts = {}) {
  const budget = opts.budget ?? TOKEN_BUDGET;
  const base = { kind: 'read', source: TOOL_SOURCE, maxResultBytes: MAX_RESULT_BYTES, timeoutMs: 20000 };
  return [
    {
      ...base, name: 'get_drawing_summary', title: t('Çizim özeti'),
      description: 'Açık çizimin özetini döndürür: birim, nesne sayısı, tiplere göre sayımlar, katmanlar (nesne sayısıyla), blok sayısı, kapsam (extents) ve seçim. Geometri içermez. İlk adım olarak kullan.',
      input_schema: { type: 'object', properties: {}, additionalProperties: false },
      run: async (_input, ctx) => {
        const s = needView(ctx).summary();
        return fitRows({ ...s, layers: undefined }, s.layers || [], budget, 'layers');
      },
    },
    {
      ...base, name: 'find_entities', title: t('Nesne bul'),
      description: 'Çizimdeki nesneleri süzgeçle bulur ve kısa satırlar (uid, tip, katman, temel geometri, metin) döndürür. Süzgeçler VE ile birleşir. type/layer/block AutoCAD wcmatch kalıbıdır (* ? # @ , ~), büyük/küçük harf duyarsız. text: metin, çok satırlı metin ve blok özniteliklerinde alt dizgi araması. Sonuç sayfalıdır: total toplam eşleşme, offset ve limit ile devam et. Yalnız sayı gerekiyorsa count_only kullan.',
      input_schema: {
        type: 'object', additionalProperties: false,
        properties: {
          type: { type: 'string', maxLength: 200, description: 'Nesne tipi kalıbı, ör. "LINE", "INSERT", "*TEXT"' },
          layer: { type: 'string', maxLength: 500, description: 'Katman adı kalıbı, ör. "E-AYD*"' },
          text: { type: 'string', maxLength: 200, description: 'Metin içinde aranacak alt dizgi' },
          block: { type: 'string', maxLength: 255, description: 'INSERT blok adı kalıbı' },
          color: { type: 'integer', minimum: 0, maximum: 256, description: 'ACI renk numarası (256: katmandan)' },
          bbox: BBOX,
          uids: { type: 'array', items: { type: 'string', maxLength: 64 }, maxItems: 500, description: 'Yalnız bu UID\'ler' },
          selected: { type: 'boolean', description: 'Yalnız kullanıcının seçili nesneleri' },
          offset: { type: 'integer', minimum: 0, maximum: 1000000 },
          limit: { type: 'integer', minimum: 1, maximum: FIND_LIMIT_MAX, description: 'Varsayılan 50' },
          count_only: { type: 'boolean', description: 'Satır döndürme, yalnız toplam' },
        },
      },
      run: async (input, ctx) => {
        const view = needView(ctx);
        const r = findEntities(view, input);
        if (input.count_only) return { total: r.total };
        const fit = fitRows({ total: r.total, offset: r.offset }, r.entities, budget, 'entities');
        const next = r.offset + fit.returned;
        if (next < r.total) fit.next_offset = next;
        return fit;
      },
    },
    {
      ...base, name: 'get_entities', title: t('Nesne ayrıntısı'),
      description: `UID listesindeki nesnelerin tüm özelliklerini döndürür (en çok ${GET_UIDS_MAX} UID). Bulunamayan UID'ler "missing" listesinde döner. Uzun köşe dizileri kısaltılır (<alan>_total gerçek uzunluk); çok büyük nesne too_large: true ile yalnız kimliğiyle döner. Bütçeye sığmayan nesnelerin UID\'leri not_returned listesindedir; onları ayrı çağrıyla iste.`,
      input_schema: {
        type: 'object', additionalProperties: false, required: ['uids'],
        properties: { uids: { type: 'array', items: { type: 'string', maxLength: 64 }, minItems: 1, maxItems: GET_UIDS_MAX } },
      },
      run: async (input, ctx) => {
        const view = needView(ctx);
        const rows = [], missing = [];
        // tek satır bütçeyi tek başına aşıyorsa daha sıkı kırpılır; yine sığmazsa yer tutucu döner (sessizce atılmaz)
        const rowBudget = Math.floor(budget * 0.8);
        const fits = (o) => estimateTokens(JSON.stringify(o)) <= rowBudget;
        for (const u of input.uids) {
          const e = view.entity(u);
          if (!e) { missing.push(u); continue; }
          let row = trimEntity(e);
          if (!fits(row)) row = trimEntity(e, { maxArray: 20, maxText: 200, maxDepth: 4 });
          if (!fits(row)) row = { uid: e.uid, type: e.type, layer: e.layer ?? '0', too_large: true };
          rows.push(row);
        }
        // sığmayan nesnelerin UID'leri not_returned ile bildirilir (bir sonraki çağrıda istenebilir); liste de bütçeye dahil
        const build = (n) => ({ missing, returned: n, truncated: n < rows.length, entities: rows.slice(0, n), ...(n < rows.length ? { not_returned: rows.slice(n).map((r) => r.uid) } : {}) });
        const tok = (o) => estimateTokens(JSON.stringify(o));
        if (tok(build(rows.length)) <= budget) return build(rows.length);
        let lo = 0, hi = rows.length;
        while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (tok(build(mid)) <= budget) lo = mid; else hi = mid - 1; }
        return build(lo);
      },
    },
    {
      ...base, name: 'list_layers', title: t('Katmanlar'),
      description: 'Katmanları özellikleri (renk, kapalı, dondurulmuş, kilitli) ve üzerlerindeki nesne sayısıyla döndürür. pattern ile süzülebilir.',
      input_schema: { type: 'object', additionalProperties: false, properties: { pattern: { type: 'string', maxLength: 500, description: 'Katman adı wcmatch kalıbı' } } },
      run: async (input, ctx) => {
        const view = needView(ctx);
        const counts = new Map();
        view.count({ where: (e) => { const k = e.layer ?? '0'; counts.set(k, (counts.get(k) || 0) + 1); return false; } });
        const m = input.pattern ? wcmatchFn(input.pattern) : null;
        const rows = view.layers().filter((L) => !m || m(L.name)).map((L) => {
          const o = { name: L.name, color: L.color, count: counts.get(L.name) || 0 };
          if (L.off) o.off = true; if (L.frozen) o.frozen = true; if (L.locked) o.locked = true;
          return o;
        }).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
        return fitRows({ total: rows.length }, rows, budget, 'layers');
      },
    },
    {
      ...base, name: 'list_blocks', title: t('Bloklar'),
      description: 'Blok tanımlarını ve her bloğun çizimdeki yerleşim (INSERT) sayısını döndürür. Anonim (*) bloklar varsayılan olarak gizlenir.',
      input_schema: { type: 'object', additionalProperties: false, properties: { pattern: { type: 'string', maxLength: 255 }, include_anonymous: { type: 'boolean' } } },
      run: async (input, ctx) => {
        const view = needView(ctx);
        const counts = new Map();
        view.count({ type: 'INSERT', where: (e) => { const n = Math.max(1, e.columnCount || 1) * Math.max(1, e.rowCount || 1); counts.set(e.name, (counts.get(e.name) || 0) + n); return false; } });
        const m = input.pattern ? wcmatchFn(input.pattern) : null;
        const rows = view.blockNames().filter((n) => (input.include_anonymous || !String(n).startsWith('*')) && (!m || m(n)))
          .map((name) => ({ name, inserts: counts.get(name) || 0 }))
          .sort((a, b) => b.inserts - a.inserts || a.name.localeCompare(b.name));
        return fitRows({ total: rows.length }, rows, budget, 'blocks');
      },
    },
  ];
}

export { isObj as _isObj, wcmatchFn };
