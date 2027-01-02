// Pano yerleşimi v1 (Dalga 2c-13): PANOYERLESIM komutu, Hesap sekmesi, 2B ön görünüş yerleştirme (blok + lejant + ölçüler),
// IEC 61439 kural paketi (mesaj paleti) ve elektrik hesap raporu bölümü. Hesap mantığı: src/cabinet.js (DOM'suz, test edilir).
//   PANOYERLESIM, PANOYERLEŞİM, CABINETLAYOUT, PYER   pano yerleşimi penceresi
//   PANOGORUNUS, PANOGÖRÜNÜŞ, CABINETVIEW             seçili panonun ön görünüşünü çizime yerleştirir
// Kalıcılık: yerleşim durumu pano projesinin eklenti verisinde (extData('cabinet') → .vcad); IEC 61439 anma alanları
// pano nesnesinde (pn.iec61439); ön görünüş bloğu DXF'e blok olarak yazılır, INSERT'in panosu VOLTCAD XDATA "cabpano".
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerCalc, registerReportSection, registerXdataField,
  extData, extPart, getHost,
} from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import {
  analyzeCabinet, normalizeCabinet, panelRating, frontViewEntities, frontViewSvg, summaryLines, legendRows, bomRows, bomCsv,
  frontBlockName, cabinetRulePack, genericRecords, enclosureOf, ductOf, fmtN, FORMS, FORM_KEYS, RDF_TABLES, REFS, LAYERS, LAYER_COLORS,
  CABINET_SCHEMA, XKEY, RATING_DEFAULTS, BLOCK_PREFIX,
} from '../cabinet.js';
import { computeProject, computePanel, panelStatus, panelMarkOf, panelEntities, riserEntities, f as numOut } from '../panel.js';
import { scheduleDrift, driftFor, driftNote } from '../autocircuit.js';
import { unitToMeter } from '../calc.js';
import { stalePlaced, unmarkedPlaced, panelMark, oldTextSame, riserMark, driftKeys, PLACED, PLACED_FLAG, FRONT, frontMark, frontMarkOf, parseFront } from '../panelmark.js';
import { registerPack } from '../rules.js';
import { rebuildBlockRefs } from '../arrays.js';
import { S as CAT, lookup as catLookup } from './catalog.js';
import { lossExtras } from '../cabinet/checks.js';
import { schemForPanel, schemConsistency, doorPlacements, SCHEM_CODES, schemClause } from '../cabinet/schemdev.js';
import { linePath } from '../editor.js';
import { ensureUid, newUid, validUid } from '../uid.js';
import { reportFinding, sectionFailed, sectionVerdict } from '../rules/calcfind.js';
import { t, N_, tOut, tc, tcOut, withOutLang } from '../i18n.js';
import { recordText } from '../catalog.js';
import { toOut, clauseOut } from '../i18nout.js';
import { dict, own } from '../safeobj.js'; // Ü7 O-1: pano adı sözlükleri prototipsiz

const KEY = 'cabinet';
let fallback = null;
let curName = null;

// ---------------- durum ----------------
function store() {
  const H = getHost();
  if (!H?.project?.()) return (fallback ||= { schema: CABINET_SCHEMA, panels: dict() });
  const s = extData(KEY, { schema: CABINET_SCHEMA, panels: dict() });
  s.panels = dict(s.panels && typeof s.panels === 'object' ? s.panels : null); // "__proto__" / "constructor" adlı pano güvenli
  return s;
}
registerExtBlank(KEY, store);
const panelList = () => getHost()?.project?.()?.list || [];
/**
 * Panonun yerleşim durumu (create: yoksa oluşturur). Pano yeniden adlandırılmışsa uid ile bulunur: durumu olan panoya
 * kalıcı bir uid damgalanır (pn.uid, proje JSON'unda .vcad'e yazılır). Kopyalanmış pano (aynı uid, başka canlı pano)
 * kendi uid'sini alır; yalnız artık hiçbir canlı panonun taşımadığı adın durumu taşınır.
 */
export function cabinetOf(pn, create = true) {
  if (!pn?.name) return null;
  const s = store();
  const list = panelList();
  let cab = s.panels[pn.name];
  if (validUid(pn.uid) && list.some((p) => p !== pn && p?.uid === pn.uid) && cab?.uid !== pn.uid) pn.uid = newUid();
  if (!cab && validUid(pn.uid)) {
    const live = new Set(list.filter((p) => p !== pn).map((p) => p?.name));
    const hit = Object.entries(s.panels).find(([k, c]) => c?.uid === pn.uid && !live.has(k));
    if (hit) { delete s.panels[hit[0]]; cab = s.panels[pn.name] = hit[1]; }
  }
  const blank = !cab;
  if (blank) { if (!create) return null; cab = s.panels[pn.name] = {}; }
  normalizeCabinet(cab);
  cab.uid = ensureUid(pn);
  return blank ? extPart(cab) : cab; // pencereyi açmak değişiklik sayılmaz
}
function curPanel() {
  const list = panelList();
  let pn = list.find((p) => p.name === curName) || null;
  if (!pn && list.length) { const cur = getHost().project().cur; pn = list[cur] || list[0]; }
  curName = pn?.name || null;
  return pn;
}
function panelResult(pn) {
  if (!pn) return null;
  const P = getHost().project();
  try { return computeProject(P.list, P.source).get(pn.name) || computePanel(pn); } catch { try { return computePanel(pn); } catch { return null; } }
}
const lookup = (id) => { try { return catLookup(id) || null; } catch { return null; } };
const recordsOf = (kind) => { const a = CAT.store.all().filter((r) => r.kind === kind); return a.length ? a : genericRecords().filter((r) => r.kind === kind); };
const thermalStateOf = (pn) => own(getHost()?.project?.()?.ext?.thermal?.panels, pn?.name) || null;

/** Pano analizi (UI, kural paketi, rapor ortak) */
export function analyzeFor(pn, res = panelResult(pn), cab = cabinetOf(pn), schem = schemOf(pn)) {
  const A = analyzeCabinet({ pn, res, cab, lookup, enclosures: recordsOf('ENCLOSURE'), thermalSt: thermalStateOf(pn), schem });
  A.schem = schem;
  return A;
}
/** Panoya ait şema cihazları (src/cabinet/schemdev.js); şema yoksa null */
function schemOf(pn, shared) {
  try { return schemForPanel(getHost()?.modelDoc, pn, panelList(), shared); } catch (err) { console.warn('Şema cihazları', err); return null; }
}
/** Isıl hesabın ek satırları: PANOISI ile PANOYERLESIM aynı cihazları (ek cihaz, şemadaki kontaktör / röle / sürücü / PLC) sayar */
export const lossExtrasFor = (pn) => (pn ? lossExtras(cabinetOf(pn, false) || normalizeCabinet({}), schemOf(pn), lookup) : []);
/** Kural değerlendirmesi (ctx) başına ortak şema önbelleği: cihaz modeli her pano için yeniden kurulmaz */
const sharedCache = new WeakMap();
const sharedOf = (ctx) => { if (!ctx) return {}; if (!sharedCache.has(ctx)) sharedCache.set(ctx, {}); return sharedCache.get(ctx); };
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };

// ---------------- kural paketi (mesaj paleti / MESAJLAR) ----------------
const ayni = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Çizimde panonun ön görünüşü var mı: paftadaki görünüş blok tanımından bilinir; bilinmeyen ad (pano sonradan yeniden adlandırıldı) da var sayılır */
const gorunusVar = (doc, ad) => {
  const canli = new Set(panelList().map((p) => p?.name)), bunun = (x) => x === ad || !canli.has(x);
  for (const it of doc?.items?.values?.() || []) if (typeof it?.e?.cabinetPanel === 'string' && bunun(it.e.cabinetPanel)) return true;
  for (const [n, b] of doc?.blocks || []) if (String(n).startsWith(BLOCK_PREFIX) && bunun(b?.cabinetPanel)) return true;
  return false;
};
/** Yerleşimi yalnız açılıp kapatılmış pano: ayarlar ve anma değerleri açılıştaki gibi, çizimde ön görünüşü ve sanal kablolaması yok → bulgu üretilmez */
const yalnizAcildi = (pn, cab, ctx) => ayni({ ...cab, uid: 0 }, { ...normalizeCabinet({}), uid: 0 }) && ayni({ ...RATING_DEFAULTS, ...pn.iec61439 }, RATING_DEFAULTS)
  && !own(getHost()?.project?.()?.ext?.vwire?.panels, pn.name) && !gorunusVar(ctx?.doc, pn.name);
try {
  registerPack(cabinetRulePack((pn, ctx) => {
    const cab = cabinetOf(pn, false);
    return cab && !yalnizAcildi(pn, cab, ctx) ? { cab, lookup, enclosures: recordsOf('ENCLOSURE'), thermalSt: thermalStateOf(pn), schem: schemOf(pn, sharedOf(ctx)) } : null;
  }));
} catch (err) { console.warn('Pano yerleşimi kural paketi kaydedilemedi', err); }

// yerleştirilen tek hat + cetvel ve kolon şeması: güncel işareti ve yeniden çizimi (src/panelmark.js)
const driftOf = (ctx, pn) => { // cetvel ↔ çizim farkı kural değerlendirmesi başına bir kez hesaplanır
  const s = sharedOf(ctx), list = ctx.list();
  return driftFor(s.drift ||= scheduleDrift(ctx.doc, list, { unitM: unitToMeter(ctx.doc.units) }), list, pn);
};
PLACED.tek = {
  k: 1.6,
  now: (ctx, name, old) => { const pn = ctx.list().find((p) => p.name === name), r = ctx.panels()?.get(name); if (!pn || !r) return null; const d = driftKeys(driftOf(ctx, pn)); return old && old.mark === panelMark(pn, r, panelStatus(pn, r), d) && oldTextSame(old.texts(), r, numOut) ? old.mark : panelMarkOf(pn, r, d); },
  draw: (ctx, name, at, h) => {
    const list = ctx.list(), pn = list.find((p) => p.name === name), drift = driftOf(ctx, pn);
    return panelEntities(ctx.doc, pn, at, h, list, ctx.project.source, { drift: driftNote(drift), driftKeys: driftKeys(drift) }).entities;
  },
};
PLACED.kolon = {
  k: 2,
  now: (ctx) => { const res = ctx.panels(); return res && !ctx.panelSkipped?.length ? riserMark(ctx.list(), res) : null; },
  draw: (ctx, _, at, h) => riserEntities(ctx.doc, ctx.list(), at, h, ctx.project.source).entities,
};

// şema ↔ cetvel ↔ yerleşim tutarlılığı (yalnız yerleşimi açılmış panolar)
try {
  const cache = new WeakMap();
  const run = (x, ctx) => {
    if (!x?.pn || !x.res) return [];
    if (!cache.has(x.res)) {
      const cab = cabinetOf(x.pn, false);
      const shared = sharedOf(ctx), schem = schemOf(x.pn, shared);
      cache.set(x.res, schem ? schemConsistency({ md: getHost().modelDoc, pn: x.pn, schem, shared, A: cab && !yalnizAcildi(x.pn, cab, ctx) ? analyzeFor(x.pn, x.res, cab, schem) : null }) : []);
    }
    return cache.get(x.res);
  };
  registerPack({
    id: 'cabschem', name: t('Şema, cetvel ve pano yerleşimi tutarlılığı'), version: '1', source: 'cabinet',
    desc: t('Şemadaki cihaz ve klemenslerin pano cetveli ve ön görünüşle aynı etiketleri taşıması'),
    rules: Object.entries(SCHEM_CODES).map(([code, C]) => ({
      code, scope: 'panel', severity: C.severity, title: C.title, clause: schemClause(), fix: C.fix, fixCmd: C.fixCmd,
      check: (x, ctx) => { const l = run(x, ctx).filter((f) => f.code === code); return l.length ? l.map((f, i) => ({ message: f.message, severity: f.severity, ...(i ? { key: `#${i + 1}` } : {}) })) : null; },
    })).concat({
      code: 'PANO.CIZIMESKI', scope: 'project', severity: 'warning', title: t('Çizimdeki tek hat, cetvel, kolon şeması ya da pano ön görünüşü eski'), clause: schemClause(),
      fix: t('SEMAGUNCELLE ile yerinde yenileyin'), fixCmd: 'SEMAGUNCELLE',
      check: (_, ctx) => [
        ...stalePlaced(ctx.doc, (m, old) => PLACED[m.kind].now(ctx, m.name, old)).map((x) => ({
          key: `${x.kind}|${x.uid || x.name}`, refs: { uids: x.uid ? [x.uid] : [] },
          message: x.kind === 'kolon' ? t('Çizimdeki kolon şeması pano projesiyle aynı değil (ad, güç, kablo ya da ana şalter değişmiş)')
            : x.gone ? t('{panel}: çizimdeki tek hat ve cetvelin panosu projede yok (silinmiş ya da adı değişmiş)', { panel: x.name })
              : t('{panel}: çizimdeki tek hat ve cetvel eski; yazdığı sonuç güncel cetvelin sonucu değil', { panel: x.name }),
          ...(x.gone && x.kind === 'tek' ? { fix: t('Çizimi silin ya da panoyu yeniden ekleyin') } : {}),
        })),
        ...unmarkedPlaced(ctx.doc).filter((x) => x.kind === 'tek' || x.kind === 'kolon').map((x) => ({
          severity: 'unchecked', key: `eski|${x.kind}|${x.uid}`, refs: { uids: x.uid ? [x.uid] : [] },
          message: t('{what}: güncelliği kontrol edilemedi (eski sürümde yerleştirilmiş ya da başlığı silinmiş)', { what: x.text || (x.kind === 'tek' ? t('tek hat ve cetvel') : t('Kolon şeması')) }), fix: t('Çizimi silip PANO penceresinden yeniden yerleştirin'), fixCmd: 'PANO',
        })),
        ...FRONT.stale(ctx).map((x) => ({
          key: `gorunus|${x.block}`, refs: { uids: x.uid ? [x.uid] : [] }, ...(x.why === 'old' ? { severity: 'unchecked' } : {}),
          message: x.why === 'gone' ? t('{panel}: çizimdeki pano ön görünüşünün panosu projede yok (silinmiş ya da adı değişmiş)', { panel: x.name || x.block })
            : x.why === 'old' ? t('{what}: güncelliği kontrol edilemedi (eski sürümde yerleştirilmiş ya da başlığı silinmiş)', { what: t('{name}: pano ön görünüşü', { name: x.name }) })
              : t('{panel}: çizimdeki pano ön görünüşü eski; pano adı, cihazlar ya da yerleşim sonradan değişmiş', { panel: x.name }),
          ...(x.why ? { fix: t('Görünüşü silip PANOGORUNUS ile yeniden yerleştirin'), fixCmd: 'PANOGORUNUS' } : {}),
        })),
      ],
    }),
  });
} catch (err) { console.warn('Şema tutarlılığı kural paketi kaydedilemedi', err); }

// ---------------- görünüm ----------------
const SEV_STYLE = { error: 'color:var(--danger)', dimfail: 'color:var(--danger)', warning: 'color:var(--warn)', info: 'color:var(--muted)', unchecked: 'color:var(--muted)' };
// out: true → belgenin çıktı dili (rapor), false → arayüz dili
const sevText = (sev, out = false) => {
  const m = out
    ? { error: tOut('Hata'), dimfail: tOut('Boyut'), warning: tOut('Uyarı'), info: tOut('Bilgi'), unchecked: tOut('Kontrol edilemedi') }
    : { error: t('Hata'), dimfail: t('Boyut'), warning: t('Uyarı'), info: t('Bilgi'), unchecked: t('Kontrol edilemedi') };
  return m[sev] || sev;
};

function view({ onPlace = null } = {}) {
  const H = getHost(), { h } = H;
  const wrap = h('div', { 'data-cab': 'root' });
  const build = () => {
    const pn = curPanel();
    if (!pn) { wrap.replaceChildren(h('p', { class: 'note' }, t('Önce bir pano oluşturun (Pano sekmesi) — yerleşim pano cetvelindeki devrelerden kurulur.'))); return; }
    const cab = cabinetOf(pn), s = cab.settings, rt = panelRating(pn);
    const res = h('div', { class: 'result', 'data-cab': 'result' });
    const update = () => { persist(); render(); };
    const num = (o, k, a = {}) => h('input', { type: 'number', step: 'any', value: o[k] === '' || o[k] == null ? '' : String(o[k]), 'data-k': k, ...a,
      onchange: (e) => { o[k] = e.target.value === '' ? '' : +e.target.value; update(); } });
    const txt = (o, k, a = {}) => h('input', { value: o[k] ?? '', 'data-k': k, ...a, onchange: (e) => { o[k] = e.target.value.trim(); update(); } });
    const sel = (o, k, opts, rebuild = false) => h('select', { 'data-k': k, onchange: (e) => { const v = e.target.value; o[k] = v !== '' && !isNaN(+v) && typeof opts[0]?.[0] === 'number' ? +v : v; persist(); if (rebuild) build(); else render(); } },
      ...opts.map(([v, l]) => h('option', { value: String(v), selected: String(o[k]) === String(v) }, l)));
    const chk = (o, k, label) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!o[k], 'data-k': k, onchange: (e) => { o[k] = e.target.checked; update(); } }), label);
    const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
    const sec = (tv) => g.append(h('div', { style: 'grid-column:1/-1;margin-top:6px;font-weight:700;font-size:12px' }, tv));
    const add = (l, el, title = null) => g.append(h('label', { title }, l), el);
    const full = (el) => g.append(h('div', { style: 'grid-column:1/-1' }, el));

    sec(t('Pano'));
    add(t('Pano'), h('select', { 'data-k': 'panel', onchange: (e) => { curName = e.target.value; build(); } }, ...panelList().map((p) => h('option', { value: p.name, selected: p.name === pn.name }, p.name))));
    sec(t('Muhafaza'));
    add(t('Seçim'), sel(cab, 'mode', [['auto', t('En küçük uygun muhafaza (otomatik)')], ['catalog', t('Katalogdan')], ['manual', t('Elle ölçü')]], true));
    if (cab.mode === 'auto') add(t('Montaj türü'), sel(s, 'mount', [['any', t('Duvar ya da dikili')], ['wall', t('Yalnız duvar tipi')], ['floor', t('Yalnız dikili')]]));
    if (cab.mode === 'catalog') {
      const encs = recordsOf('ENCLOSURE').map((r) => [r, enclosureOf(r)]).filter(([, e]) => e).sort((a, b) => a[1].W * a[1].H - b[1].W * b[1].H);
      if (!cab.enclosureId && encs.length) cab.enclosureId = encs[0][0].id;
      add(t('Muhafaza'), sel(cab, 'enclosureId', encs.map(([r, e]) => [r.id, `${e.W}×${e.H}×${e.D} ${e.mount === 'floor' ? t('dikili') : t('duvar')} — ${recordText(r)}`])));
    }
    if (cab.mode === 'manual') {
      const e = cab.enclosure;
      add(t('Genişlik G [mm]'), num(e, 'W', { min: '100' })); add(t('Yükseklik Y [mm]'), num(e, 'H', { min: '100' })); add(t('Derinlik D [mm]'), num(e, 'D', { min: '50' }));
      add(t('Montaj'), sel(e, 'mount', [['wall', t('Duvar tipi')], ['floor', t('Dikili')]]));
    }
    sec(t('Ray ve kanal'));
    add(t('Modül adımı'), sel(s, 'moduleW', [[17.5, '17,5 mm (DIN 43880)'], [18, '18 mm']]), REFS.module);
    add(t('Ray yedek payı'), num(s, 'reserve', { min: '0', max: '0.9', step: '0.05' }), t('Otomatik dizmede her rayın boş bırakılan oranı (0,2 = %20)'));
    add(t('Gruplar arası boşluk [mm]'), num(s, 'groupGap', { min: '0' }), t('Farklı devre grupları arasında bırakılan boşluk'));
    add(t('Yatay kanal'), sel(s, 'ductH', recordsOf('DUCT').map((r) => [r.id, recordText(r)])));
    add(t('Dikey kanal'), sel(s, 'ductV', recordsOf('DUCT').map((r) => [r.id, recordText(r)])));
    add(t('Ray'), sel(s, 'rail', recordsOf('RAIL').map((r) => [r.id, recordText(r)])));
    add(t('En çok ray sayısı'), num(s, 'rows', { min: '0', step: '1', placeholder: t('otomatik') }), t('0: plakaya sığdığı kadar'));
    add(t('Kanal doluluk uyarı / sınır'), h('span', {}, num(s, 'fillWarn', { min: '0', max: '1', step: '0.05', style: 'width:60px' }), ' / ', num(s, 'fillMax', { min: '0', max: '1', step: '0.05', style: 'width:60px' })), REFS.fill);
    full(chk(s, 'terminals', t('Çıkış klemenslerini ekle (en alt ray klemens rayı)')));
    full(chk(s, 'schem', t('Şemadaki cihazları yerleştir (etiketler şemadan alınır)')));
    full(chk(s, 'thermal', t('Isıl kontrol (IEC TR 60890 — PANOISI ayarları kullanılır)')));
    sec(t('IEC 61439 anma değerleri'));
    add('InA [A]', num(rt, 'InA', { min: '0', placeholder: t('ana şalter In') }), REFS.InA);
    add(t('Ana bara anma akımı [A]'), num(rt, 'busIn', { min: '0' }), t('InA girilmezse bara ile ana şalterin küçüğü alınır'));
    const rdfOf = () => (rt.rdfSel || rt.rdfTable !== '61439-2' ? rt.rdfTable : '');
    add(t('RDF tablosu'), h('select', { 'data-k': 'rdfTable', onchange: (e) => { rt.rdfSel = !!e.target.value; rt.rdfTable = e.target.value || '61439-2'; update(); } },
      ...[['', t('— seçilmedi —')], ...Object.entries(RDF_TABLES).map(([k, v]) => [k, v.label])].map(([v, l]) => h('option', { value: v, selected: v === rdfOf() }, l))));
    add(t('RDF elle'), num(rt, 'rdf', { min: '0', max: '1', step: '0.05', placeholder: t('tablodan') }), REFS.rdfDef);
    add('Icw [kA]', num(rt, 'Icw', { min: '0' }), REFS.Icw);
    add('tcw [s]', num(rt, 'tcw', { min: '0', step: '0.1' }));
    add('Ipk [kA]', num(rt, 'Ipk', { min: '0', placeholder: 'n·Icw' }), REFS.Ipk);
    add('Icc [kA]', num(rt, 'Icc', { min: '0' }), REFS.Icc);
    add(t('İç ayırma biçimi'), sel(rt, 'form', [['', '—'], ...FORM_KEYS.map((k) => [k, FORMS[k]])]), REFS.form);
    add(t('IP kodu'), txt(rt, 'IP', { placeholder: 'IP54' }), REFS.ip);
    add(t('IK kodu'), txt(rt, 'IK', { placeholder: 'IK08' }), REFS.ik);
    add(t('Kurulum yeri'), sel(rt, 'location', [['ic', t('İç ortam')], ['dis', t('Dış ortam')]]));
    sec(t('Ek cihazlar (güç kaynağı, kontaktör, ölçü…)'));
    cab.extra.forEach((x, i) => full(h('div', { class: 'row', style: 'gap:4px' },
      h('input', { value: x.name || '', placeholder: t('Ad'), style: 'flex:1', onchange: (e) => { x.name = e.target.value; update(); } }),
      h('input', { type: 'number', min: '0', step: '1', value: String(x.modules ?? ''), placeholder: tc('pano', 'modül'), title: t('Modül sayısı (DIN 43880)'), style: 'width:60px', onchange: (e) => { x.modules = +e.target.value || ''; update(); } }),
      h('input', { type: 'number', min: '1', step: '1', value: String(x.qty ?? 1), title: t('Adet'), style: 'width:50px', onchange: (e) => { x.qty = e.target.value.trim(); update(); } }),
      h('button', { class: 'btn small', type: 'button', onclick: () => { cab.extra.splice(i, 1); persist(); build(); } }, '×'))));
    full(h('button', { class: 'btn small', type: 'button', onclick: () => { cab.extra.push({ name: tOut('Ek cihaz'), modules: 2, qty: 1 }); persist(); build(); } }, t('+ Ek cihaz')));
    full(chk(cab, 'report', t('Elektrik hesap raporuna ekle (3A. Ek hesaplar)')));

    const render = () => {
      const p2 = curPanel();
      const A = analyzeFor(p2);
      res.replaceChildren(...resultNodes(A, { cab: cabinetOf(p2), rebuild: build, onPlace }));
    };
    wrap.replaceChildren(g, res, h('p', { class: 'note' }, NOTE()));
    render();
  };
  build();
  return wrap;
}

function resultNodes(A, { cab, rebuild, onPlace }) {
  const H = getHost(), { h } = H;
  const out = [];
  const e = A.enc;
  out.push(h('div', { style: 'margin-top:8px;font-weight:700' }, t('Muhafaza {W}×{H}×{D} mm ({v}){v2}', { W: e.W, H: e.H, D: e.D, v: e.mount === 'floor' ? t('dikili') : t('duvar'), v2: A.selection ? t(' — otomatik seçim') : '' })));
  out.push(h('div', { html: frontViewSvg(A, { width: 340 }), style: 'margin:4px 0', 'data-cab': 'svg' }));
  for (const tv of summaryLines(A)) out.push(h('div', {}, tv));
  const R = A.rating;
  if (R.form) out.push(h('div', {}, R.formText));
  out.push(h('div', { style: 'margin-top:6px;font-weight:700' }, A.findings.length ? t('Denetim ({length})', { length: A.findings.length }) : A.pack?.placed.length > 1 ? t('Denetim: sorun bulunmadı') : t('Denetim yapılmadı: panoda devre cihazı yok')));
  for (const f of A.findings) out.push(h('div', { style: SEV_STYLE[f.severity] || '', title: f.clause, 'data-code': f.code }, `${sevText(f.severity)} · ${f.code}: ${f.message}`));
  const sc = A.schem ? schemConsistency({ md: H.modelDoc, pn: A.pn || curPanel(), schem: A.schem, A }) : [];
  if (A.schem) out.push(h('div', { style: 'margin-top:6px;font-weight:700', 'data-cab': 'schem' }, sc.length ? t('Şemayla tutarlılık ({n})', { n: sc.length }) : t('Şemayla tutarlılık: sorun bulunmadı')));
  for (const f of sc) out.push(h('div', { style: SEV_STYLE[f.severity] || '', 'data-code': f.code }, `${sevText(f.severity)} · ${f.code}: ${f.message}`));
  if (sc.some((f) => f.code === 'PANO.KAPIYOK')) out.push(h('button', { class: 'btn small', type: 'button', 'data-cab': 'door', onclick: () => { cab.door.push(...doorPlacements(A.schem, A.enc, cab.door)); persist(); rebuild(); } }, t('Kapı cihazlarını ekle')));
  if (A.selection) {
    const tr = A.selection.tried.slice(-8);
    out.push(h('details', { style: 'margin-top:6px' }, h('summary', { style: 'cursor:pointer;font-size:12px' }, t('Muhafaza seçimi ({length} aday)', { length: A.selection.tried.length })),
      ...tr.map((tv) => h('div', { style: 'font-size:11px' + (tv.ok ? ';font-weight:700' : '') }, `${tv.W}×${tv.H}×${tv.D}: ${tv.ok ? 'UYGUN' : tv.reason}`))));
  }
  const leg = legendRows(A);
  out.push(h('details', { style: 'margin-top:6px' }, h('summary', { style: 'cursor:pointer;font-size:12px' }, t('Lejant ({legCount} satır)', { legCount: leg.length })),
    h('table', { class: 'count-table', style: 'font-size:11px' }, h('thead', {}, h('tr', {}, ...[tc('pano', 'Poz'), 'DT', t('Açıklama'), tc('pano', 'Modül'), t('Adet')].map((tv) => h('th', {}, tv)))),
      h('tbody', {}, ...leg.map((r) => h('tr', {}, h('td', {}, String(r.pos)), h('td', {}, r.tag), h('td', {}, r.label), h('td', {}, String(r.modules ?? '')), h('td', {}, String(r.qty))))))));
  out.push(h('details', { style: 'margin-top:6px' }, h('summary', { style: 'cursor:pointer;font-size:12px' }, t('Malzeme listesi')),
    h('table', { class: 'count-table', style: 'font-size:11px' }, h('tbody', {}, ...bomRows(A).map((r) => h('tr', {}, h('td', {}, r.item), h('td', { style: 'text-align:right' }, fmtN(r.qty, 2)), h('td', {}, r.unit)))))));
  const pinned = Object.keys(cab.pins || {}).length;
  out.push(h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;margin-top:8px' },
    h('button', { class: 'btn small primary', type: 'button', 'data-cab': 'place', onclick: () => (onPlace ? onPlace() : startPlace()) }, t('Ön görünüşü çizime yerleştir')),
    A.selection?.enc ? h('button', { class: 'btn small', type: 'button', 'data-cab': 'fix', title: t('Otomatik seçilen muhafazayı kalıcı yap'), onclick: () => { cab.mode = 'catalog'; cab.enclosureId = A.enc.id; persist(); rebuild(); } }, t('Bu muhafazayı sabitle')) : '',
    h('button', { class: 'btn small', type: 'button', 'data-cab': 'pin', title: t('Şimdiki ray konumlarını sabitle (yeni cihazlar sona eklenir)'), onclick: () => { cab.pins = pinsOf(A); persist(); rebuild(); } }, t('Yerleşimi kilitle')),
    pinned ? h('button', { class: 'btn small', type: 'button', onclick: () => { cab.pins = {}; persist(); rebuild(); } }, t('Kilidi kaldır ({pinned})', { pinned })) : '',
    h('button', { class: 'btn small', type: 'button', onclick: () => H.saveBlob(`${A.pn?.name || 'pano'}-malzeme.csv`, '﻿' + bomCsv(A), 'text/csv', [{ name: 'CSV', extensions: ['csv'] }]) }, t('Malzeme CSV'))));
  return out;
}
/** Şimdiki yerleşimden sabitleme tablosu {anahtar: {rail, x}} */
export function pinsOf(A) {
  const rails = new Map(A.layout.rails.map((r) => [r.id, r]));
  const out = {};
  for (const p of A.pack.placed) { const r = rails.get(p.rail); if (r) out[p.key] = { rail: p.rail, x: Math.round((p.x - r.x0) * 100) / 100 }; }
  return out;
}

const NOTE_MSG = N_('Pano yerleşimi: cihazlar TH35 raylarında ilk sığdıkları yere dizilir (devre grupları bir arada), en küçük uygun muhafaza, kanal doluluğu tahmini, çakışma ve IEC 61439 anma kontrolleri. Ölçüler (muhafaza, kanal, klemens, MCCB gövdesi, iletken çapı) jenerik TİPİK değerlerdir; gerçek ölçüleri üretici verisinden katalog içe aktarmayla girin. RDF: {rdf}; Ipk: {ipk}; ısıl: {temp}. Bu bir mühendislik yardımcısıdır; IEC 61439 tasarım doğrulamasının (md. 10) ve rutin doğrulamanın (md. 11) yerini tutmaz.');
/** tr: t (arayüz) ya da tOut (rapor) */
const NOTE = (tr = t) => tr(NOTE_MSG, { rdf: REFS.rdf2, ipk: REFS.Ipk, temp: REFS.temp });

// ---------------- Hesap sekmesi ve PANOYERLESIM ----------------
registerCalc({ key: 'cabinet', label: t('Pano yerleşimi ve IEC 61439 kontrolleri'), render: () => view() });

registerCommand(['PANOYERLESIM', 'PANOYERLEŞİM', 'CABINETLAYOUT', 'PYER'], 'cabinet');
registerAction('cabinet', () => openDialog());
registerCommand(['PANOGORUNUS', 'PANOGÖRÜNÜŞ', 'CABINETVIEW'], 'cabinetview');
registerAction('cabinetview', () => { startPlace(); });
registerMenuItem({ label: t('Pano yerleşimi (ray, kanal, IEC 61439)…'), kbd: 'PANOYERLESIM', run: () => getHost().editor.run('PANOYERLESIM') });

async function openDialog() {
  const H = getHost(), { h } = H;
  const dlg = globalThis.document?.getElementById?.('dlg');
  dlg?.classList.add('wide');
  let place = false;
  try {
    await H.openDlg((f, resolve, close) => {
      f.append(h('h2', {}, t('Pano yerleşimi — muhafaza, montaj plakası, DIN ray, kablo kanalı, IEC 61439')),
        h('div', { style: 'max-height:70vh;overflow:auto;padding-right:6px' }, view({ onPlace: () => { place = true; resolve(true); close(); } })),
        h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
    });
  } finally { dlg?.classList.remove('wide'); }
  if (place) startPlace();
}

// ---------------- Çizime yerleştirme ----------------
const drawingOpen = () => { const em = globalThis.document?.getElementById?.('empty'); return !em || em.classList.contains('hidden'); };
function startPlace() {
  const H = getHost();
  if (H.app?.inLayout) { H.app.message?.(t('Pano ön görünüşü paftada yerleştirilemez — Model sekmesine geçin'), true); return false; }
  if (!drawingOpen()) { H.toast?.(t('Önce bir çizim açın ya da "Boş çizim" oluşturun'), true); return false; }
  if (!curPanel()) { H.toast?.(t('Önce bir pano oluşturun'), true); return false; }
  H.editor.run('cabinetplace');
  return true;
}
const kOf = () => { const u = +getHost()?.unitMm?.(); return u > 0 ? 1 / u : 1; };

/**
 * Ön görünüş bloğunu tanımlar (varsa yerinde günceller; geri alınabilir) ve isteğe bağlı INSERT ekler.
 * @returns {{name, ids: number[], updated: boolean, A}}
 */
/** Ön görünüş bloğunun sahibi pano: undefined = blok yok; null = bilinmiyor; blok etiketi ya da INSERT XDATA "cabpano" */
function blockOwner(doc, n) {
  const b = doc.blocks.get(n);
  if (!b) return undefined;
  if (typeof b.cabinetPanel === 'string') return b.cabinetPanel;
  for (const it of doc.items?.values?.() || []) { const e = it?.e; if (e?.type === 'INSERT' && e.name === n && typeof e.cabinetPanel === 'string') return e.cabinetPanel; }
  return null;
}
/** Ön görünüşün içerik özeti: çizilen yazı ve ölçüler, belge dilinden ve çizim biriminden bağımsız */
const frontSig = (pn, res, n) => frontMark(pn.name, withOutLang('tr', () => JSON.stringify(frontViewEntities(analyzeFor({ ...pn, iec61439: { ...pn.iec61439 } }, res, cabinetOf(pn, false) || normalizeCabinet({}), schemOf(pn))).entities.map((e) => [e.type, e.text ?? '', e.layer, ...[e.startPoint, e.endPoint, ...(e.vertices || [])].filter(Boolean).flatMap((p) => [Math.round(p.x * 10) / 10 + 0, Math.round(p.y * 10) / 10 + 0])]))), n);
/** Yazıda pano adı ayrı bir sözcük olarak geçiyor mu (başlıkta adın yeri belge diline göre değişir: "TP-1: …", "VISTA FRONTAL TP-1") */
const hasName = (s, name) => ` ${s} `.replaceAll(': ', ' ').includes(` ${name} `);
/** Çizimde (model ya da pafta) duran ve güncel olmayan ön görünüşler: {name, block, uid, why: '' eski | 'gone' panosu yok | 'old' işaretsiz} */
FRONT.stale = (ctx) => {
  const doc = ctx.doc, out = [], seen = new Map(), list = ctx.list();
  for (const { e } of ctx.entities()) if (e?.type === 'INSERT' && (typeof e.cabinetPanel === 'string' || String(e.name).startsWith(BLOCK_PREFIX))) { const v = seen.get(e.name); if (!v) seen.set(e.name, e); else if (typeof v.cabinetPanel !== 'string' && typeof e.cabinetPanel === 'string') seen.set(e.name, e); }
  for (const [n, e] of seen) {
    const b = doc.blocks.get(n), m = frontMarkOf(b, e), name = b?.cabinetPanel ?? e.cabinetPanel ?? '', x = { kind: 'gorunus', name, block: n, uid: e.uid || '', n: m?.n };
    if (!b) continue;
    if (!m && !name) { if ((b.entities || []).some((q) => q.layer === LAYERS.legend)) out.push({ ...x, name: n, why: 'old' }); continue; } // sahibi dosyada taşınmamış (DXF R12): güncelliği bilinemez; lejantı da yoksa ön görünüş bloğu değildir
    const pn = list.find((p) => p.name === name), res = ctx.panels()?.get(name);
    if (!pn) out.push({ ...x, why: 'gone' });
    else if (!m) { const s = (b.entities || []).filter((q) => q.type === 'TEXT').map((q) => String(q.text)); out.push({ ...x, why: s.length && !s.some((q) => hasName(q, name)) ? '' : 'old', unmarked: true }); } // eski sürüm: yalnız başlıktaki ad karşılaştırılabilir
    else if (frontSig(pn, res || panelResult(pn), m.n) !== m.mark) out.push({ ...x, why: '' });
  }
  return out;
};
/** Eskiyen ön görünüşlerin blok tanımını yeniler; çizime yazmaz: hooks (undo / redo) çağıranın geri alma adımına bağlanır */
FRONT.renew = (ctx, views) => {
  const doc = ctx.doc, done = [], left = [], steps = [];
  for (const x of views) {
    const b = doc.blocks.get(x.block), pn = ctx.list().find((p) => p.name === x.name);
    if (x.why || !pn) { left.push({ ...x, why: x.why || 'gone' }); continue; }
    if (x.unmarked) { left.push({ ...x, why: 'old' }); continue; }
    if (x.n !== b.entities.length) { left.push({ ...x, why: 'edited' }); continue; } // BEDIT ile nesne eklenmiş / silinmiş: kaybolmasın
    try { steps.push([b, frontBlock(doc, pn, x.block).blk]); done.push(x); } catch (err) { left.push({ ...x, why: 'error', msg: err.message }); }
  }
  const put = (i) => { for (const s of steps) doc.blocks.set(s[0].name, s[i]); rebuildBlockRefs(doc, steps.map((s) => s[0].name)); };
  return { done, left, hooks: steps.length ? { undo: () => put(0), redo: () => put(1) } : null };
};
function frontBlock(doc, pn, name) {
  const A = analyzeFor(pn), { entities } = frontViewEntities(A, { k: kOf() }), title = entities.find((e) => e.type === 'TEXT' && e.layer === LAYERS.legend);
  if (title) title[PLACED_FLAG] = frontSig(pn, panelResult(pn), entities.length);
  return { A, blk: { ...(doc.blocks.get(name)?.uid ? { uid: doc.blocks.get(name).uid } : {}), name, basePoint: { x: 0, y: 0, z: 0 }, entities, cabinetPanel: pn.name } };
}
export function placeFrontView(doc, pn, at = [0, 0], { insert = true } = {}) {
  for (const [key, L] of Object.entries(LAYERS)) if (!doc.layers.has(L)) doc.addLayer(L, LAYER_COLORS[key]);
  const name = frontBlockName(pn.name, (n) => blockOwner(doc, n));
  const old = doc.blocks.get(name) || null;
  const { A, blk } = frontBlock(doc, pn, name);
  doc.blocks.set(name, blk);
  const hooks = old
    ? { undo: () => { doc.blocks.set(name, old); rebuildBlockRefs(doc, [name]); }, redo: () => { doc.blocks.set(name, blk); rebuildBlockRefs(doc, [name]); } }
    : { undo: () => { doc.blocks.delete(name); }, redo: () => { doc.blocks.set(name, blk); } };
  if (old) rebuildBlockRefs(doc, [name]);
  const ids = [];
  if (insert) {
    const e = { type: 'INSERT', layer: LAYERS.frame, colorIndex: 256, name, insertionPoint: { x: at[0], y: at[1], z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1, cabinetPanel: pn.name };
    ids.push(...doc.addEntities(t('Pano ön görünüşü: {name}', { name: pn.name }), [e]));
    // blok tanımı aynı geri alma adımına bağlanır (addEntities kanca almaz: son adıma eklenir)
    const op = doc.undoStack?.[doc.undoStack.length - 1];
    if (op && op.changes?.some((c) => ids.includes(c.id))) {
      const prev = op.hooks;
      op.hooks = { ...prev, undo: () => { prev?.undo?.(); hooks.undo(); }, redo: () => { hooks.redo(); prev?.redo?.(); } };
    }
  } else doc.commit(t('Pano ön görünüşü güncellendi: {name}', { name: pn.name }), [], hooks);
  return { name, ids, updated: !!old, A };
}
registerTool('cabinetplace', (ed) => {
  const pn = curPanel();
  const A = pn ? analyzeFor(pn) : null;
  const k = kOf();
  const box = A ? frontViewEntities(A, { k }).bbox : null;
  return {
    prompt: t('PANOGÖRÜNÜŞ — Ön görünüşün (muhafaza sol alt köşesi) yerleşeceği noktayı gösterin (Esc: iptal)'),
    onPoint(p) {
      if (!pn) { ed.finishTool(t('Pano yok')); return; }
      const r = placeFrontView(ed.doc, pn, [p[0], p[1]]);
      getHost()?.renderLayers?.();
      ed.finishTool(t('{name} ön görünüşü {name2} bloğu olarak yerleştirildi{v}; {v2} hata', { name: pn.name, name2: r.name, v: r.updated ? t(' (blok tanımı güncellendi — diğer görünüşler de yenilendi)') : '', v2: r.A.findings.filter((f) => f.severity === 'error').length }));
    },
    finish() { ed.finishTool(t('Pano görünüşü yerleştirme iptal edildi')); },
    preview(ctx, rr, c) {
      if (!box) return;
      const q = [[c[0] + box[0], c[1] + box[1]], [c[0] + box[2], c[1] + box[1]], [c[0] + box[2], c[1] + box[3]], [c[0] + box[0], c[1] + box[3]]];
      linePath(ctx, rr, [...q, q[0]]);
    },
  };
});

// ön görünüş INSERT'inin panosu DXF'te (VOLTCAD XDATA)
registerXdataField({
  key: XKEY, label: t('Pano yerleşimi'),
  get: (e) => (e?.type === 'INSERT' && typeof e.cabinetPanel === 'string' ? e.cabinetPanel : ''),
  set: (e, v) => { if (typeof v === 'string' && v.trim()) e.cabinetPanel = v.trim(); },
});

// görünüşün hangi içerikle çizildiği (src/panelmark.js frontMark): blok nesnelerinin XDATA'sı geri okunmadığından INSERT'te taşınır
registerXdataField({
  key: '_cabCiz', label: t('Pano yerleşimi'),
  get: (e, doc) => (e?.type === 'INSERT' && typeof e.cabinetPanel === 'string' ? frontMarkOf(doc?.blocks?.get(e.name), e)?.mark || '' : ''),
  set: (e, v) => { if (e?.type === 'INSERT' && parseFront(v)) e._cabCiz = v; },
});

// ---------------- Elektrik hesap raporu ----------------
const OK = '0.05 0.5 0.2', BAD = '0.78 0.1 0.1', WARNC = '0.55 0.4 0.05';
/** Rapor bölümü (test edilebilir: ctx.list / ctx.res verilir) */
export function reportSection(D, ctx = {}) {
  const s = getHost()?.project?.()?.ext?.[KEY];
  if (!s?.panels) return;
  const list = ctx.list || panelList();
  for (const [name, cab] of Object.entries(s.panels)) {
    if (!cab?.report) continue;
    const pn = list.find((p) => p.name === name) || list.find((p) => cab.uid && p.uid === cab.uid && !s.panels[p.name]); // adı değişen pano uid ile bulunur (cabinetOf)
    if (!pn) { const msg = tOut('"{name}" panosu projede yok; bu ad için istenen bölüm yazılamadı', { name }); D.para(`${tOut('Pano yerleşimi ve IEC 61439 kontrolleri — {name}', { name })}: ${msg}`, 8.5, { color: BAD }); sectionFailed(ctx, msg); continue; }
    const res = ctx.res?.get?.(pn.name) || panelResult(pn);
    const A = analyzeFor(pn, res, normalizeCabinet(cab));
    const R = A.rating, e = A.enc;
    D.heading(tOut('Pano yerleşimi ve IEC 61439 kontrolleri — {name}', { name: pn.name }), 2);
    D.kv([
      [tOut('Muhafaza'), `${e.W} × ${e.H} × ${e.D} mm (${e.mount === 'floor' ? tOut('dikili') : tOut('duvar tipi')})${e.id ? `, ${e.id}` : ''}${A.selection ? tOut(' — en küçük uygun muhafaza') : ''}`],
      [tOut('Montaj plakası'), `${fmtN(e.plate.W, 0)} × ${fmtN(e.plate.H, 0)} mm; ${tOut('{n} TH35 ray', { n: A.layout.rails.filter((r) => r.kind === 'rail').length })}`],
      [tOut('İç ayırma biçimi'), R.formText || tOut('kaydedilmemiş')],
      ['IP / IK', `${R.IP?.ok ? R.IP.code : '—'} / ${R.IK?.ok ? R.IK.code : '—'} (${R.location === 'dis' ? tOut('dış ortam') : tOut('iç ortam')})`],
      ['InA', R.InA ? `${fmtN(R.InA, 0)} A (${R.InAsrc})` : '—'],
      ['RDF', `${fmtN(R.rdfDist, 2)} — ${R.rdfManual ? tOut('elle') : tOut('{tableLabel}, {nDist} dağıtım devresi', { tableLabel: R.tableLabel, nDist: R.nDist })}`],
      [tOut('Kısa devre'), R.IkA ? `Ik3 ${R.ikMin ? '≥' : R.ikTop ? '≤' : '='} ${fmtN(R.IkA, 2)} kA; ip ≈ n·Ik = ${fmtN(R.ip, 1)} kA (n = ${fmtN(R.n, 1)}); Icw = ${R.Icw ? fmtN(R.Icw, 1) + ' kA / ' + fmtN(R.tcw, 2) + ' s' : '—'}; Ipk = ${R.Ipk ? fmtN(R.Ipk, 1) + ' kA' : '—'}${R.Icc ? `; Icc = ${fmtN(R.Icc, 1)} kA` : ''}` : tOut('Ik3 bilinmiyor')],
    ], 8.5, 40);
    for (const tv of summaryLines(A)) D.para(tv, 8.5, { gap: 0.3 });
    const rows = R.items.map((x) => [String(x.no), x.phase, fmtN(x.Inc, 0), fmtN(x.rdf, 2), fmtN(x.load, 1), fmtN(x.Ib, 1)]);
    if (rows.length) D.table([{ t: tOut('Devre'), w: 16 }, { t: tOut('Faz'), w: 12 }, { t: 'Inc A', w: 16, align: 'right' }, { t: 'RDF', w: 14, align: 'right' }, { t: 'Inc·RDF A', w: 22, align: 'right' }, { t: 'Ib A', w: 20, align: 'right' }], rows, { pt: 7.2 });
    D.para(tOut('Σ Inc·RDF (en yüklü faz) = {sumMax} A {v} InA = {InA} A — {v2}', { sumMax: fmtN(R.sumMax, 1), v: R.okInA === false ? '>' : R.okInA ? '≤' : '?', InA: fmtN(R.InA, 0), v2: R.okInA === false ? tOut('UYGUN DEĞİL') : R.okInA ? tOut('UYGUN') : tOut('kontrol edilemedi') }), 9, { bold: true, color: R.okInA === false ? BAD : R.okInA ? OK : null });
    const leg = legendRows(A).map((r) => [String(r.pos), r.tag, r.label, String(r.modules ?? ''), String(r.qty)]);
    if (leg.length) D.table([{ t: tcOut('pano', 'Poz'), w: 8 }, { t: 'DT', w: 16 }, { t: tOut('Açıklama'), w: 58 }, { t: tcOut('pano', 'Modül'), w: 9, align: 'right' }, { t: tOut('Adet'), w: 9, align: 'right' }], leg, { pt: 7 });
    for (const f of A.findings) {
      const bad = f.severity === 'error' || f.severity === 'dimfail';
      D.para(`${sevText(f.severity, true)} · ${f.code}: ${toOut(f.message)} [${clauseOut(f.clause)}]`, 7.8, { color: bad ? BAD : f.severity === 'warning' ? WARNC : null, gap: 0.3 });
      if (bad) ctx.issues?.push(tOut('Pano yerleşimi ({name}): {message}', { name: pn.name, message: toOut(f.message) }));
      else if (f.severity === 'warning' && ['PANO.INC', 'PANO.IP', 'PANO.ISI.CIHAZ', 'PANO.ACIKLIK'].includes(f.code)) reportFinding(ctx, { ...f, message: tOut('Pano yerleşimi ({name}): {message}', { name: pn.name, message: toOut(f.message) }) }); // aşılan akım ya da sıcaklık, yetersiz koruma derecesi ya da montaj açıklığı
    }
    sectionVerdict(ctx, tOut('Pano yerleşimi ve IEC 61439 kontrolleri — {name}', { name: pn.name }), { unk: A.findings.filter((f) => f.severity === 'unchecked').map((f) => toOut(f.message)) });
    D.para(NOTE(tOut), 7.4, { color: '0.3 0.3 0.35' });
  }
}
registerReportSection(reportSection);

/** Testler için: durum deposu ve seçili pano */
export const _test = { store, curPanel, setCur: (n) => { curName = n; } };
