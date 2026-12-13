// Tehlikeli bölge sınıflandırması (ATEX) ve Ex ekipman denetimi — arayüz (Dalga 3B, atex).
//   EXBOLGE / EXZONE / TEHLIKELIBOLGE   salım kaynakları (nokta / çizgi / alan), bölge (0/1/2, 20/21/22) ve yayılım mesafesi
//                                       (proje girdisi), madde verisi, isteğe bağlı basitleştirilmiş tahmin ("doğrulanmalı"),
//                                       bölgeleri EX-BOLGE-n katmanlarına sınır + kendi tarama desenimizle çizer
//   EXLISTE / EXLIST                    Ex ekipman listesi (bölge içindeki ekipman, gerekli / mevcut EPL, grup, sıcaklık, sonuç) + CSV
//   EXISARET / EXMARK                   seçili blok eklemelerine Ex işareti atar (e.exMark; DXF XDATA "exmark")
//   EXTAHMIN / EXESTIMATE               basitleştirilmiş serbest jet yayılım tahmini (doğrulanmalı)
//   Kural paketi "atex"                 EX.EPL, EX.GRUP, EX.TSINIF, EX.VERI, EX.TA, EX.MADDE, EX.TAHMIN, EX.KAYNAK (src/rules/atex.js)
//   Rapor kaynağı "exliste"             RAPORLAR .vform şablonlarında
// Kalıcılık: proje verisi ext.atex (.vcad); çizim nesneleri e._exz (DXF XDATA "exzone", JSON) ve katman adı EX-BOLGE-n.
// Saf mantık: src/atex.js, src/atex-zones.js. Belge: docs/features/atex.md
import {
  registerCommand, registerAction, registerMenuItem, registerXdataField, registerReportSource, extData, getHost, registry,
} from '../ext-api.js';
import {
  ZONES, ZONE_KEYS, GRADES, SOURCE_KINDS, GAS_GROUPS, DUST_GROUPS, T_KEYS, EXT_KEY, LIST_FIELDS,
  normalizeState, newSource, nextSourceId, normalizeZoneEntry, normalizeSubstance, sourceWarnings, sortedZones, suggestZone,
  estimateJetExtent, parseExMarking, partText, exListCsv,
} from '../atex.js';
import {
  zoneEntities, readZoneTag, auditDrawing, zoneLayer, zoneColor, SOURCE_LAYER, SOURCE_COLOR, isEquipment,
} from '../atex-zones.js';
import { registerAtexPack, setAtexCatalogLookup, ATEX_PACK } from '../rules/atex.js';
import { lookup as catalogLookup } from './catalog.js';
import { sheetEntities } from '../netgraph.js';
import { findBoundary } from '../boundary.js';
import { calcInputChanged } from './findings.js';
import SAMPLE_SUBSTANCES from '../../data/atex/ornek-maddeler.json' with { type: 'json' };

setAtexCatalogLookup((id) => { try { return catalogLookup(id); } catch { return null; } });
registerAtexPack();
export { ATEX_PACK };

// =====================================================================================
// Kalıcılık: XDATA alanları
// =====================================================================================
registerXdataField({
  key: 'exzone', label: 'Tehlikeli bölge',
  get: (e) => (e?._exz && typeof e._exz === 'object' ? JSON.stringify(e._exz) : ''),
  set: (e, v) => { const tv = readZoneTag(v); if (tv) e._exz = tv; },
});
registerXdataField({
  key: 'exmark', label: 'Ex işareti',
  get: (e) => (e?.type === 'INSERT' && typeof e.exMark === 'string' ? e.exMark.slice(0, 240) : ''),
  set: (e, v) => { if (typeof v === 'string' && v.trim()) e.exMark = v.trim(); },
});

// =====================================================================================
// Proje durumu
// =====================================================================================
let fallback = null, saveTimer = null;
const clone = (o) => structuredClone(o);
const H = () => getHost();
const say = (m, bad = false) => H()?.app?.message?.(m, bad);
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { H()?.saveProject?.(); } catch { /* yok say */ } calcInputChanged(); }, 250); };
const toMOf = () => { const u = +H()?.unitMm?.(); return u > 0 ? u / 1000 : 0.001; };
const num = (v) => (v === '' || v == null ? null : Number.isFinite(+String(v).replace(',', '.')) ? +String(v).replace(',', '.') : null);
const fmt = (v, d = 2) => (v == null || !Number.isFinite(+v) ? '—' : (+(+v).toFixed(d)).toLocaleString('tr-TR', { maximumFractionDigits: d }));

/**
 * ext.atex. create = false: salt okunur (projede yoksa null; pencereyi açıp kapatmak projeyi değiştirmez).
 * create = true: kullanıcı bir değişiklik yaptığında oluşturulur.
 */
export function atexState(create = false) {
  const p = H()?.project?.();
  if (!p) return (fallback ||= normalizeState({}));
  const has = p.ext?.[EXT_KEY] && typeof p.ext[EXT_KEY] === 'object';
  if (!has && !create) return null;
  const x = extData(EXT_KEY, normalizeState({}));
  return normalizeState(x);
}
const viewState = () => atexState() || normalizeState({});

let seq = 0;
/** Belgede kullanılmayan nesne kimliği (başka eklentilerin aralıklarından ayrı) */
function allocId(doc) { let id; do id = 7.7e9 + ++seq; while (doc.items.has(id)); return id; }
function ensureLayers(doc, zones) {
  for (const z of zones) if (!doc.layers.has(zoneLayer(z))) doc.addLayer(zoneLayer(z), zoneColor(z));
  if (!doc.layers.has(SOURCE_LAYER)) doc.addLayer(SOURCE_LAYER, SOURCE_COLOR);
}
const modelDoc = () => H()?.modelDoc || H()?.doc;

/**
 * Bölgeleri çizer / günceller (TEK geri alma adımı). sourceIds verilmezse tüm kaynaklar; önceki EXBOLGE nesneleri
 * (e._exz.s eşleşen ya da kaynağı silinmiş olanlar) aynı adımda silinir. Elle çizilen EX-BOLGE-n sınırlarına dokunulmaz.
 * @returns {{added: number, removed: number, warnings: string[]}}
 */
export function drawZones(doc = modelDoc(), sourceIds = null, st = atexState(true)) {
  const srcIds = new Set(st.sources.map((s) => s.id));
  const target = new Set(sourceIds || srcIds);
  const changes = [], warnings = [];
  let removed = 0, added = 0;
  for (const id of doc.order) {
    const e = doc.items.get(id)?.e;
    const tv = e && readZoneTag(e._exz);
    if (tv?.s && (target.has(tv.s) || !srcIds.has(tv.s))) { changes.push({ id, before: clone(e), after: null }); removed++; }
  }
  const toM = toMOf();
  const zonesUsed = new Set();
  for (const s of st.sources) {
    if (!target.has(s.id)) continue;
    const r = zoneEntities(s, { toM, spacing_m: st.hatch.spacing_m });
    warnings.push(...r.warnings.map((w) => `${s.id}: ${w}`));
    for (const z of r.zones) zonesUsed.add(z.zone);
    for (const e of r.ents) { changes.push({ id: allocId(doc), before: null, after: e }); added++; }
  }
  ensureLayers(doc, zonesUsed);
  if (changes.length) doc.commit(`EXBOLGE: tehlikeli bölgeler (${added} nesne)`, changes);
  H()?.renderLayers?.();
  calcInputChanged();
  return { added, removed, warnings };
}

// =====================================================================================
// EXBOLGE — kaynaklar ve bölgeler
// =====================================================================================
registerCommand(['EXBOLGE', 'EXBÖLGE', 'EXZONE', 'TEHLIKELIBOLGE', 'TEHLİKELİBÖLGE', 'ATEXBOLGE'], 'atex_zone');
registerAction('atex_zone', (ed, app) => {
  if (app?.inLayout) { say('EXBOLGE model alanında kullanılır — Model sekmesine geçin', true); return; }
  return zoneDialog(ed);
});
registerCommand(['EXLISTE', 'EXLIST', 'EXEKIPMAN', 'ATEXLISTE'], 'atex_list');
registerAction('atex_list', () => listDialog());
registerCommand(['EXISARET', 'EXİŞARET', 'EXMARK'], 'atex_mark');
registerAction('atex_mark', (ed) => markDialog(ed), { needsSel: true });
registerCommand(['EXTAHMIN', 'EXTAHMİN', 'EXESTIMATE'], 'atex_est');
registerAction('atex_est', () => estimateDialog(null));
registerMenuItem({ label: 'Tehlikeli bölgeler (ATEX) — salım kaynakları ve bölge çizimi…', kbd: 'EXBOLGE', run: () => H().editor.run('EXBOLGE') });
registerMenuItem({ label: 'Ex ekipman listesi ve uygunluk denetimi…', kbd: 'EXLISTE', run: () => H().editor.run('EXLISTE') });
registerMenuItem({ label: 'Seçili bloklara Ex işareti ata…', kbd: 'EXISARET', run: () => H().editor.run('EXISARET') });

const SAMPLES = (SAMPLE_SUBSTANCES.items || []).map(normalizeSubstance).filter(Boolean);

/** Seçili nesneden kaynak: CIRCLE → nokta, kapalı polyline → alan, açık polyline / LINE → çizgi */
export function sourceFromEntity(e) {
  if (!e) return null;
  if (e.type === 'CIRCLE' && e.center) return { kind: 'point', pts: [[e.center.x, e.center.y]] };
  if (e.type === 'POINT' && e.position) return { kind: 'point', pts: [[e.position.x, e.position.y]] };
  if (e.type === 'LINE' && e.startPoint && e.endPoint) return { kind: 'line', pts: [[e.startPoint.x, e.startPoint.y], [e.endPoint.x, e.endPoint.y]] };
  if ((e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') && (e.vertices || []).length >= 2) {
    if (e.extrusionDirection?.z < -0.5) return null;
    const v = e.vertices.filter((q) => !(q.flag & 16));
    const closed = (e.flag & 1) && v.length >= 3;
    return { kind: closed ? 'area' : 'line', pts: v.map((q) => [q.x, q.y, q.bulge || 0]) };
  }
  return null;
}
/** Kaynak ekler (salt durum; çizim ayrı) */
export function addSource(o, st = atexState(true)) {
  const s = newSource({ ...o, id: nextSourceId(st) });
  if (!s.zones.length) s.zones = o.kind === 'area' ? [{ zone: '2', r_m: 0 }] : [{ zone: '2', r_m: 1.5 }];
  st.sources.push(s);
  persist();
  return s;
}

async function askPointThen(ed, prompt, fn) {
  let p;
  try { p = await ed.ask('point', prompt); } catch { p = null; }
  if (p) { try { fn(p); } catch (err) { say(err.message, true); } }
  return zoneDialog(ed);
}

function zoneDialog(ed) {
  const { h, openDlg } = H();
  return openDlg((f, resolve, close) => {
    const body = h('div');
    const out = h('div', { class: 'muted', style: 'font-size:12px;margin-top:4px', 'data-ex': 'out' });
    const done = (v) => { resolve(v); close(); };
    const edit = () => atexState(true);
    const build = () => {
      const st = viewState();
      const kids = [];
      // ortam ve çizim ayarları
      const ambIn = (k) => h('input', { type: 'number', step: 'any', style: 'width:6em', 'data-ex': `amb-${k}`, value: st.ambient[k] ?? '', onchange: (e) => { edit().ambient[k] = num(e.target.value); persist(); } });
      kids.push(h('div', { class: 'prop-grid', style: 'grid-template-columns:230px 1fr' },
        h('label', {}, 'Proje ortam sıcaklığı [°C] (en düşük / en yüksek)'), h('div', { class: 'row', style: 'gap:6px' }, ambIn('min'), ambIn('max')),
        h('label', {}, 'Tarama çizgi aralığı [m]'), h('input', { type: 'number', step: 'any', min: 0.01, style: 'width:6em', 'data-ex': 'spacing', value: st.hatch.spacing_m, onchange: (e) => { const v = num(e.target.value); if (v > 0) { edit().hatch.spacing_m = v; persist(); } } })));
      if (!st.sources.length) kids.push(h('p', { class: 'note' }, 'Henüz salım kaynağı yok. Aşağıdaki düğmelerle nokta, çizgi ya da alan kaynağı ekleyin; bölge türünü ve yayılım mesafesini (proje girdisi) girip "Bölgeleri çiz" deyin.'));
      for (const s of st.sources) kids.push(sourceCard(s, build));
      body.replaceChildren(...kids);
    };
    const toolbar = h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;margin-top:8px' },
      h('button', { class: 'btn small', type: 'button', 'data-ex': 'add-point', onclick: () => { done(null); askPointThen(ed, 'EXBOLGE — Salım kaynağı noktasını seçin:', (p) => addSource({ kind: 'point', pts: [[p[0], p[1]]], sheet: 'Model' })); } }, '+ Nokta kaynak'),
      h('button', { class: 'btn small', type: 'button', 'data-ex': 'add-sel', title: 'Seçili daire → nokta, açık polyline / çizgi → çizgi kaynak, kapalı polyline → alan', onclick: () => {
        const ids = [...(ed?.sel || [])];
        let n = 0;
        for (const id of ids) { const o = sourceFromEntity(ed.doc.items.get(id)?.e); if (o) { addSource(o); n++; } }
        out.textContent = n ? `${n} kaynak eklendi` : 'Seçimde uygun nesne yok (daire, çizgi, polyline seçin)';
        build();
      } }, '+ Seçili nesnelerden'),
      h('button', { class: 'btn small', type: 'button', 'data-ex': 'add-boundary', title: 'Kapalı bir bölgenin içine tıklayın (BOUNDARY): sınır alan kaynağı olur, yayılım 0 → bölge sınırın kendisi', onclick: () => {
        done(null);
        askPointThen(ed, 'EXBOLGE — Bölge olacak kapalı alanın içine tıklayın:', (p) => {
          // editor.js HATCH ile aynı: HPGAPTOL'lu halka bulucu (gaptol) varsa o, yoksa görünür alanda boundary.js
          const ring = registry.ringFinder ? registry.ringFinder(ed, p, 'area') : findBoundary(ed.doc, p[0], p[1], ed.r?.viewRect?.() || ed.doc.extents(false));
          if (!ring) throw new Error('Kapalı sınır bulunamadı');
          const pts = [];
          for (let i = 0; i < ring.length; i += 2) pts.push([ring[i], ring[i + 1]]);
          addSource({ kind: 'area', pts, zones: [{ zone: '2', r_m: 0 }] });
          say(`Alan kaynağı eklendi (${pts.length} köşe)`);
        });
      } }, '+ İç noktadan alan'),
      h('button', { class: 'btn small', type: 'button', 'data-ex': 'draw', onclick: () => {
        const r = drawZones(modelDoc());
        out.textContent = `${r.added} nesne çizildi, ${r.removed} eski nesne kaldırıldı${r.warnings.length ? ' — ' + r.warnings.join('; ') : ''}`;
      } }, 'Bölgeleri çiz / güncelle'),
      h('button', { class: 'btn small', type: 'button', onclick: () => { done(null); H().editor.run('EXLISTE'); } }, 'Ex ekipman listesi…'));
    build();
    f.append(h('h2', {}, 'Tehlikeli bölgeler (ATEX) — salım kaynakları'), body, toolbar, out,
      h('p', { class: 'note' }, 'Bölge türü ve yayılım mesafesi proje girdisidir (IEC 60079-10-1 / -10-2 değerlendirmesi). VoltCAD yalnız bölge içindeki ekipmanın uygunluğunu denetler (EPL, grup, sıcaklık sınıfı). '
        + '"Tahmin" düğmesi basitleştirilmiş bir serbest jet tahminidir ve "doğrulanmalı" etiketlidir. Örnek maddeler kurgusaldır; gerçek değerleri SDS / IEC 60079-20-1 verisinden girin. '
        + `Katmanlar: ${ZONE_KEYS.map((z) => zoneLayer(z)).join(', ')}, ${SOURCE_LAYER}. Tarama desenleri VoltCAD özgündür (data/atex/patterns.json).`),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => done(true) }, 'Kapat')));
  });
}

function sourceCard(s0, rebuild) {
  const { h } = H();
  const sid = s0.id;
  const live = () => atexState(true).sources.find((x) => x.id === sid) || s0;
  const ch = (fn, re = false) => { fn(live()); persist(); if (re) rebuild(); };
  const sub = s0.substance || {};
  const subIn = (k, w = '5.5em', title = null) => h('input', { type: 'number', step: 'any', style: `width:${w}`, title, 'data-ex': `${sid}-${k}`, value: sub[k] ?? '', onchange: (e) => ch((s) => { const v = num(e.target.value); s.substance = normalizeSubstance({ ...s.substance, [k]: v }) || {}; }, true) });
  const grpSel = h('select', { 'data-ex': `${sid}-group`, onchange: (e) => ch((s) => { s.substance = normalizeSubstance({ ...s.substance, group: e.target.value || null }) || {}; }, true) },
    h('option', { value: '' }, '— grup —'), ...[...GAS_GROUPS, ...DUST_GROUPS].map((g) => h('option', { value: g, selected: sub.group === g }, g)));
  const tcSel = h('select', { 'data-ex': `${sid}-tclass`, title: 'Gazın sıcaklık sınıfı (tutuşma sıcaklığı bilinmiyorsa)', onchange: (e) => ch((s) => { s.substance = normalizeSubstance({ ...s.substance, tclass: e.target.value || null }) || {}; }, true) },
    h('option', { value: '' }, '— T —'), ...T_KEYS.map((tv) => h('option', { value: tv, selected: sub.tclass === tv }, tv)));
  const sampleSel = h('select', { title: 'Kurgusal örnek madde ile doldur', onchange: (e) => { const m = SAMPLES[+e.target.value]; if (m) ch((s) => { s.substance = clone(m); }, true); } },
    h('option', { value: '' }, 'Örnek madde (kurgusal)…'), ...SAMPLES.map((m, i) => h('option', { value: String(i) }, m.name)));
  const zoneRows = sortedZones(s0).map((z) => {
    const idx = s0.zones.indexOf(z);
    const zSel = h('select', { 'data-ex': `${sid}-z${idx}`, onchange: (e) => ch((s) => { s.zones[idx].zone = e.target.value; }, true) }, ...ZONE_KEYS.map((k) => h('option', { value: k, selected: z.zone === k }, ZONES[k].label)));
    const rIn = h('input', { type: 'number', step: 'any', min: 0, style: 'width:6em', 'data-ex': `${sid}-r${idx}`, value: z.r_m, onchange: (e) => ch((s) => { const v = num(e.target.value); s.zones[idx].r_m = v != null && v >= 0 ? v : 0; delete s.zones[idx].est; }, true) });
    const est = z.est ? h('label', { class: 'chk', title: z.est.method || '' }, h('input', { type: 'checkbox', 'data-ex': `${sid}-v${idx}`, checked: !!z.est.verified, onchange: (e) => ch((s) => { s.zones[idx].est.verified = e.target.checked; s.zones[idx].est.verifiedAt = e.target.checked ? new Date().toISOString().slice(0, 10) : null; }, true) }),
      z.est.verified ? 'tahmin doğrulandı' : h('span', { class: 'bad' }, 'tahmin — doğrulanmalı')) : null;
    return h('div', { class: 'row', style: 'gap:6px;align-items:center;margin-top:2px' }, zSel, h('span', {}, 'yayılım r [m]'), rIn, est,
      h('button', { class: 'btn small', type: 'button', title: 'Basitleştirilmiş serbest jet tahmini (doğrulanmalı)', onclick: () => estimateDialog({ sid, idx }).then(() => rebuild()) }, 'Tahmin…'),
      h('button', { class: 'btn small', type: 'button', title: 'Bölge satırını sil', onclick: () => ch((s) => { s.zones.splice(idx, 1); }, true) }, '×'));
  });
  const warns = sourceWarnings(s0);
  const sug = suggestZone(s0.grade, (s0.zones[0] && ZONES[s0.zones[0].zone].atm) || (DUST_GROUPS.includes(sub.group) ? 'D' : 'G'));
  return h('fieldset', { style: 'margin-top:8px', 'data-ex': `src-${sid}` },
    h('legend', {}, `${sid} — ${SOURCE_KINDS[s0.kind]} (${s0.pts.length} nokta)`),
    h('div', { class: 'prop-grid', style: 'grid-template-columns:150px 1fr' },
      h('label', {}, 'Ad'), h('input', { type: 'text', value: s0.name, 'data-ex': `${sid}-name`, onchange: (e) => ch((s) => { s.name = e.target.value.trim(); }) }),
      h('label', {}, 'Salım derecesi'), h('div', { class: 'row', style: 'gap:6px;align-items:center' },
        h('select', { 'data-ex': `${sid}-grade`, onchange: (e) => ch((s) => { s.grade = e.target.value; }, true) }, ...Object.entries(GRADES).map(([k, l]) => h('option', { value: k, selected: s0.grade === k }, l))),
        sug ? h('span', { class: 'muted', style: 'font-size:11px', title: sug.note }, `başlangıç önerisi: ${ZONES[sug.zone].label} (doğrulanmalı)`) : null),
      h('label', {}, 'Madde'), h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;align-items:center' },
        h('input', { type: 'text', placeholder: 'madde adı', style: 'width:12em', value: sub.name || '', 'data-ex': `${sid}-sname`, onchange: (e) => ch((s) => { s.substance = normalizeSubstance({ ...s.substance, name: e.target.value }) || {}; }) }),
        grpSel, sampleSel),
      h('label', { title: 'Gaz: tutuşma sıcaklığı (AIT) ya da gazın T sınıfı' }, 'Gaz: tutuşma [°C] / T'), h('div', { class: 'row', style: 'gap:6px' }, subIn('ait_C'), tcSel, h('span', { class: 'muted' }, 'LFL [%]'), subIn('lfl_pct', '4.5em'), h('span', { class: 'muted' }, 'bağıl yoğ.'), subIn('rd', '4.5em')),
      h('label', { title: 'Toz: bulut tutuşma sıcaklığı TCL, 5 mm tabaka tutuşma sıcaklığı T5mm, tabaka kalınlığı' }, 'Toz: TCL / T5mm [°C] / tabaka [mm]'), h('div', { class: 'row', style: 'gap:6px' }, subIn('tcl_C'), subIn('t5_C'), subIn('layer_mm', '4.5em')),
      h('label', {}, 'Bölgeler'), h('div', {}, ...zoneRows,
        h('button', { class: 'btn small', type: 'button', 'data-ex': `${sid}-addzone`, style: 'margin-top:2px', onclick: () => ch((s) => {
          // önce dışa doğru daha hafif bölge (1 → 2, yarıçap 2 katı); hepsi varsa içe doğru daha ağır bölge (yarıçap yarısı)
          const dust = s.zones.length ? ZONES[s.zones[0].zone].atm === 'D' : DUST_GROUPS.includes(s.substance?.group);
          const keys = dust ? ['20', '21', '22'] : ['0', '1', '2'];
          const used = s.zones.filter((z) => keys.includes(z.zone));
          const rs = used.map((z) => +z.r_m || 0);
          const hi = Math.max(-1, ...used.map((z) => keys.indexOf(z.zone))), lo = Math.min(3, ...used.map((z) => keys.indexOf(z.zone)));
          let k = keys.slice(hi + 1).find(Boolean), r = rs.length && Math.max(...rs) > 0 ? +(Math.max(...rs) * 2).toFixed(2) : 1.5;
          if (!used.length) { k = keys[2]; r = 1.5; }
          else if (!k) { k = keys.slice(0, lo).pop(); r = +(Math.min(...rs) / 2).toFixed(2); }
          if (!k) return;
          s.zones.push(normalizeZoneEntry({ zone: k, r_m: r }));
        }, true) }, '+ bölge'))),
    warns.length ? h('div', {}, ...warns.map((w) => h('div', { style: 'color:#c98a00;font-size:12px' }, '⚠ ' + w))) : null,
    h('div', { class: 'row', style: 'gap:6px;margin-top:4px' },
      h('button', { class: 'btn small', type: 'button', onclick: () => { const r = drawZones(modelDoc(), [sid]); say(`${sid}: ${r.added} nesne çizildi`); } }, 'Bu kaynağı çiz'),
      h('button', { class: 'btn small', type: 'button', 'data-ex': `${sid}-del`, onclick: () => {
        const st = atexState(true);
        const i = st.sources.findIndex((x) => x.id === sid);
        if (i >= 0) st.sources.splice(i, 1);
        persist();
        drawZones(modelDoc(), [], st); // kaynağı silinen nesneleri kaldırır
        rebuild();
      } }, 'Kaynağı sil')));
}

// =====================================================================================
// EXTAHMIN — basitleştirilmiş serbest jet tahmini (doğrulanmalı)
// =====================================================================================
function estimateDialog(target) {
  const { h, openDlg } = H();
  const st = viewState();
  const src = target ? st.sources.find((x) => x.id === target.sid) : null;
  const sub = src?.substance || {};
  const inp = { d_mm: 1, p_barg: 5, lfl_pct: sub.lfl_pct ?? '', rd: sub.rd ?? 1, k: 0.5, C0: 1, gamma: 1.4, ...(src?.zones?.[target.idx]?.est?.inputs || {}) };
  return openDlg((f, resolve, close) => {
    const res = h('div', { class: 'result', 'data-ex': 'est-result' });
    let last = null;
    const run = () => {
      last = estimateJetExtent(inp);
      if (!last.ok) { res.replaceChildren(h('div', { class: 'bad' }, last.errors.join('; '))); return; }
      res.replaceChildren(
        h('div', {}, `x = ${fmt(last.x_m, 3)} m → önerilen yayılım r = ${fmt(last.r_m, 1)} m`),
        h('div', { class: 'muted', style: 'font-size:11px' }, `${last.choked ? 'Kısılmış akış' : 'Kısılmamış akış'} (p/pa = ${fmt(last.ratio, 2)}, sınır ${fmt(last.crit, 2)}); eşdeğer çap ${fmt(last.d_eff_mm, 2)} mm`),
        h('div', { class: 'bad', style: 'font-size:12px' }, `${last.method}`),
        ...last.warnings.map((w) => h('div', { style: 'color:#c98a00;font-size:12px' }, '⚠ ' + w)),
        h('ul', { style: 'font-size:11px;margin:4px 0 0 16px' }, ...last.assumptions.map((a) => h('li', {}, a))));
    };
    const field = (k, label, title = null) => [h('label', { title }, label), h('input', { type: 'number', step: 'any', value: inp[k], 'data-ex': `est-${k}`, oninput: (e) => { inp[k] = e.target.value; run(); } })];
    run();
    f.append(h('h2', {}, 'Basitleştirilmiş yayılım tahmini — doğrulanmalı'),
      h('div', { class: 'prop-grid', style: 'grid-template-columns:240px 1fr' },
        ...field('d_mm', 'Delik / sızıntı çapı d [mm]'), ...field('p_barg', 'İşletme basıncı [bar(g)]'), ...field('lfl_pct', 'Alt patlama sınırı LFL [% hacim]'),
        ...field('rd', 'Bağıl yoğunluk (gaz / hava)'), ...field('k', 'Güvenlik çarpanı k (0…1)', 'C(x) = k·LFL alınır'), ...field('C0', 'Kaynakta hacim oranı C0 (saf gaz 1)'), ...field('gamma', 'Özgül ısı oranı γ')),
      res,
      h('p', { class: 'note' }, 'Bu tahmin IEC 60079-10-1 hesap yöntemi değildir; havalandırma derecesi ve kullanılabilirliği, engeller, sıvı havuzları ve ağır gaz yayılımı dikkate alınmaz. Uygulanan değer "doğrulanmalı" etiketiyle saklanır ve doğrulanana kadar EX.TAHMIN uyarısı üretir.'),
      h('div', { class: 'actions' },
        target ? h('button', { class: 'btn', type: 'button', 'data-ex': 'est-apply', onclick: () => {
          if (!last?.ok) return;
          const s = atexState(true).sources.find((x) => x.id === target.sid);
          const z = s?.zones?.[target.idx];
          if (z) { z.r_m = last.r_m; z.est = { method: last.method, x_m: last.x_m, r_m: last.r_m, inputs: last.inputs, dogrulanmali: true, verified: false, at: new Date().toISOString().slice(0, 10) }; persist(); }
          resolve(true); close();
        } }, 'Yayılıma uygula (doğrulanmalı)') : null,
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(false); close(); } }, 'Kapat')));
  });
}

// =====================================================================================
// EXLISTE — Ex ekipman listesi
// =====================================================================================
/** Model + pafta nesneleri üzerinde denetim (kural paketiyle aynı veri) */
export function runAudit(doc = modelDoc(), project = H()?.project?.()) {
  const raw = project?.ext?.[EXT_KEY];
  const st = raw && typeof raw === 'object' ? normalizeState(clone(raw)) : null;
  return auditDrawing({ entities: doc ? sheetEntities(doc) : [], state: st, lookup: (id) => { try { return catalogLookup(id); } catch { return null; } }, ambient: st?.ambient });
}

function listDialog() {
  const { h, openDlg } = H();
  return openDlg((f, resolve, close) => {
    const body = h('div');
    const build = () => {
      const a = runAudit();
      if (!a.zones.length) { body.replaceChildren(h('p', { class: 'note' }, 'Çizimde tehlikeli bölge yok (EX-BOLGE-0/1/2/20/21/22 katmanında kapalı sınır). EXBOLGE ile bölgeleri çizin.')); return; }
      const bad = a.rows.filter((r) => r.status !== 'ok').length;
      const cls = (r) => (r.status === 'ok' ? 'ok' : r.status === 'partial' ? 'warn' : 'bad');
      const head = h('tr', {}, ...LIST_FIELDS.filter((x) => x.key !== 'codes').map((x) => h('th', {}, x.label)), h('th', {}, ''));
      const rows = a.rows.map((r) => h('tr', { 'data-ex': 'row', class: r.status === 'ok' ? '' : r.status === 'partial' ? 'warn-row' : 'bad-row', title: r.issues.map((q) => `${q.code}: ${q.message}`).join('\n') },
        ...LIST_FIELDS.filter((x) => x.key !== 'codes').map((x) => h('td', { class: x.key === 'result' ? cls(r) : '' }, String(r[x.key] ?? ''))),
        h('td', {}, h('button', { class: 'btn small', type: 'button', onclick: () => goToRow(r) }, 'Git'))));
      body.replaceChildren(
        h('div', {}, `${a.zones.length} bölge, ${a.rows.length} ekipman; ${bad ? `${bad} uygun değil / denetlenemedi` : 'tümü uygun'}${a.zoneNotes.length ? ` — ${a.zoneNotes.length} bölgede madde verisi eksik` : ''}`),
        a.rows.length ? h('div', { style: 'max-height:55vh;overflow:auto;margin-top:6px' }, h('table', { class: 'count-table', 'data-ex': 'list' }, head, ...rows))
          : h('p', { class: 'note' }, 'Bölgelerin içinde ekipman (VoltCAD sembolü, katalog bağlantılı ya da Ex işaretli blok) yok.'),
        ...a.zoneNotes.map((z) => h('div', { style: 'color:#c98a00;font-size:12px' }, `⚠ ${ZONES[z.zone].label}${z.sid ? ` (${z.sid})` : ''}: madde verisi eksik (${z.missing.join(', ')})`)));
      body._audit = a;
    };
    build();
    f.append(h('h2', {}, 'Ex ekipman listesi'), body,
      h('p', { class: 'note' }, 'Denetim: ekipmanın ekleme noktası bölge sınırının içindeyse en ağır bölgenin gerektirdiği EPL, en zorlu madde grubu ve en düşük tutuşma sıcaklığı uygulanır. Ex verisi önceliği: EXISARET > blok özniteliği (EX) > katalog kaydı. '
        + 'Bulgular MESAJLAR panelinde "atex" paketiyle de görünür.'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => build() }, 'Yenile'),
        h('button', { class: 'btn', type: 'button', 'data-ex': 'csv', onclick: () => { const a = body._audit || runAudit(); H().saveBlob(`ex_ekipman_listesi_${new Date().toISOString().slice(0, 10)}.csv`, exListCsv(a.rows, { date: new Date().toLocaleDateString('tr-TR') }), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]); } }, 'CSV'),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(true); close(); } }, 'Kapat')));
  });
}

async function goToRow(r) {
  try {
    const m = await import('./messages.js');
    m.goTo({ id: `exliste-${r.ref.id}`, code: 'EXLISTE', refs: { uids: r.ref.uid ? [r.ref.uid] : [], panel: null, circuit: null, ents: [r.ref] } });
  } catch (err) { say(err.message, true); }
}

// =====================================================================================
// EXISARET — seçili bloklara Ex işareti
// =====================================================================================
function markDialog(ed) {
  const { h, openDlg } = H();
  const ids = [...(ed?.sel || [])].filter((id) => ed.doc.items.get(id)?.e?.type === 'INSERT');
  if (!ids.length) { say('Önce blok eklemelerini (INSERT) seçin', true); return null; }
  const first = ed.doc.items.get(ids[0]).e;
  return openDlg((f, resolve, close) => {
    const inp = h('input', { type: 'text', style: 'width:100%', 'data-ex': 'mark', value: first.exMark || '', placeholder: 'ör. II 2G Ex db eb IIC T4 Gb  ya da  Ex tb IIIC T85°C Db', oninput: () => show() });
    const prev = h('div', { class: 'result', 'data-ex': 'mark-preview' });
    const show = () => {
      const v = inp.value.trim();
      if (!v) { prev.replaceChildren(h('div', { class: 'muted' }, 'Boş bırakılırsa atanmış işaret kaldırılır (blok özniteliği / katalog verisi kullanılır).')); return; }
      const p = parseExMarking(v);
      prev.replaceChildren(
        p.gas ? h('div', {}, `Gaz: ${partText(p.gas)}${p.gas.eplFrom && p.gas.eplFrom !== 'işaret' ? ` (EPL ${p.gas.eplFrom} üzerinden)` : ''}`) : null,
        p.dust ? h('div', {}, `Toz: ${partText(p.dust, true)}`) : null,
        p.ta ? h('div', {}, `Ta: ${p.ta[0]} … ${p.ta[1]} °C`) : null,
        p.cert ? h('div', {}, `Sertifika: ${p.cert}`) : null,
        ...p.errors.map((x) => h('div', { class: 'bad' }, x)), ...p.warnings.map((x) => h('div', { style: 'color:#c98a00' }, '⚠ ' + x)));
    };
    show();
    const nonEq = ids.filter((id) => !isEquipment(ed.doc.items.get(id).e)).length;
    f.append(h('h2', {}, `Ex işareti — ${ids.length} blok`), inp, prev,
      nonEq ? h('p', { class: 'note' }, `${nonEq} blok VoltCAD sembolü değil; Ex işareti atanınca bölge denetimine girer.`) : null,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', 'data-ex': 'mark-apply', onclick: () => {
          const v = inp.value.trim();
          ed.doc.modifyIds(v ? 'EXISARET: Ex işareti' : 'EXISARET: Ex işareti kaldır', ids, (e) => { if (v) e.exMark = v; else delete e.exMark; });
          calcInputChanged();
          say(`${ids.length} bloğa Ex işareti ${v ? 'atandı' : 'kaldırıldı'}`);
          resolve(true); close();
        } }, 'Uygula'),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(false); close(); } }, 'İptal')));
  });
}

// =====================================================================================
// Rapor kaynağı
// =====================================================================================
registerReportSource('exliste', {
  label: 'Ex ekipman listesi (tehlikeli bölgeler)',
  fields: LIST_FIELDS,
  rows: (ctx = {}) => {
    const project = ctx.project || H()?.project?.();
    const raw = project?.ext?.[EXT_KEY];
    const st = raw && typeof raw === 'object' ? normalizeState(clone(raw)) : null;
    const lookup = typeof ctx.catalog === 'function' ? ctx.catalog : (id) => { try { return catalogLookup(id); } catch { return null; } };
    const doc = ctx.doc || modelDoc();
    const a = auditDrawing({ entities: doc ? sheetEntities(doc) : [], state: st, lookup, ambient: st?.ambient });
    return a.rows.map((r) => Object.fromEntries(LIST_FIELDS.map((x) => [x.key, r[x.key] ?? ''])));
  },
  note: 'Bölge türü ve yayılımı proje girdisidir; liste yalnız ekipman uygunluğunu gösterir (IEC 60079-14 Md. 5).',
});
