// Yıldırımdan korunma (IEC 62305-3:2010, dış YKS): YK komut grubu, Hesap sekmesi, elektrik raporu bölümü ve metraj.
// Hesap/geometri: src/lightning.js (DOM'suz, tests/lightning*.test.js). Belgeleme: docs/features/lightning.md
//   YK / YILDIRIM   merkez pencere (LPS sınıfı, tablo, komutlar)
//   YKCUBUK         planda yakalama çubuğu yerleştir (yükseklik girdisi, koruma dairesi önizlemesi)
//   YKPLAN          çatı + çubuklar: yuvarlanan küre plan analizi (koruma daireleri, sehim, korunmayan alan taraması)
//   YKUC            kesitte yakalama ucu (düşey çizgi, YK-CUBUK)
//   YKKESIT         kesit profili: küre yuvarlama, merkez izi, köprü yayları, değen noktalar
//   YKAG            ağ (göz) denetimi
//   YKINIS          iniş iletkenleri: gerekli adet ve çevre üzerinde yerleştirme
//   YKAYIRMA        ayırma mesafesi s = ki·(kc/km)·l
//   YKMETRAJ        yıldırımdan korunma metrajı
import { registerCommand, registerTool, registerAction, registerMenuItem, registerCalc, registerReportSection, registerBoqSection, extData, getHost } from '../ext-api.js';
import {
  LPS, LPS_CLASSES, KM_TABLE, LAYERS, LAYER_COLORS, ROD_BLOCK, DOWN_BLOCK, lpsClass, protectedRadius, sphereSag, maxSpacing, kcSimple,
  separationDistance, downConductorCount, planAnalysis, sectionAnalysis, meshAnalysis, equalPositions, cornerPositions, normRing, signedArea, perimeter,
  pointInRing, distToRing, planEntities, sectionEntities, meshEntities, ensureLpsBlock, makeInsert, getAttrText, parseNum, insertXY, lpsBoq, fmtN,
} from '../lightning.js';
import { pathOf } from '../modify2.js';
import { boqCsv } from '../boq.js';
import { lpsFindings, reportFinding } from '../rules/calcfind.js';
import { calcInputChanged } from './findings.js';
import { linePath, newId } from '../editor.js';
import { riskOutcome, fmtE } from '../lightning/risk.js';

const KEY = 'lightning';
/** Başlangıç değerleri: LPS sınıfı ve çubuk yüksekliği yalnız ÖRNEKTİR (proje girdisi); diğerleri boş başlar */
export const DEFAULTS = {
  cls: 'III', hRod: 2, refZ: '', Hb: '', downMode: 'equal', kmKey: 'solid', km: '', kcMode: 'table', nDown: '', kc: '', l: '', dist: '',
  hCalc: 2, dCalc: '', Pcalc: '', report: false, last: {},
};
let fallback = null;
function state() {
  const H = getHost();
  if (!H?.project?.()) return (fallback ||= structuredClone(DEFAULTS));
  const s = extData(KEY, structuredClone(DEFAULTS));
  for (const [k, v] of Object.entries(DEFAULTS)) if (!(k in s)) s[k] = structuredClone(v);
  s.last = s.last || {};
  return s;
}
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } calcInputChanged(); }, 250); };

const toM = () => getHost().unitMm() / 1000;
const num = (v) => (v === '' || v == null ? NaN : +String(v).replace(',', '.'));
const LPS_INPUT = new Set([LAYERS.rod, LAYERS.cond, LAYERS.down]);
const layerU = (e) => String(e?.layer || '').toUpperCase();
const isOutputLayer = (e) => /^YK-/.test(layerU(e)) && !LPS_INPUT.has(layerU(e));
const PATHS = new Set(['LINE', 'LWPOLYLINE', 'POLYLINE2D', 'ARC', 'CIRCLE', 'ELLIPSE', 'SPLINE']);
const drawingOpen = () => { const em = globalThis.document?.getElementById?.('empty'); return !em || em.classList.contains('hidden'); };
function guard(app) {
  if (app.inLayout) { app.message('Yıldırımdan korunma komutları paftada kullanılamaz — Model sekmesine geçin', true); return false; }
  if (!drawingOpen()) { app.message('Önce bir çizim açın ya da "Boş çizim" oluşturun', true); return false; }
  return true;
}
function ensureLayers(doc, names) { for (const n of names) if (!doc.layers.has(n)) doc.addLayer(n, LAYER_COLORS[n] || '#ffffff'); }
/** Kapalı sınır (çatı/çevre) halkası: kapalı polyline, daire, elips (YK çıktı katmanları hariç) */
function ringOfEnt(e, blocks) {
  if (!e || !PATHS.has(e.type) || e.type === 'LINE' || e.type === 'ARC' || isOutputLayer(e)) return null;
  const P = pathOf(e, blocks);
  if (!P?.closed) return null;
  const r = normRing(P.pts);
  return r.length >= 3 ? r : null;
}
/** Çubuk eklemesi → [{id, x, y, hM}] (hM: YK_H özniteliği, m); MINSERT (satır/sütun) her öğe için ayrı uç */
export function rodsOf(id, e) {
  if (e?.type !== 'INSERT' || e.name !== ROD_BLOCK) return [];
  const [x, y] = insertXY(e), hM = parseNum(getAttrText(e, 'YK_H'));
  const nc = Math.max(1, e.columnCount || 1), nr = Math.max(1, e.rowCount || 1);
  const fl = e.extrusionDirection?.z < -0.5 ? -1 : 1, a = (e.rotation || 0) * fl, c = Math.cos(a), s = Math.sin(a);
  const out = [];
  for (let j = 0; j < nr; j++) for (let i = 0; i < nc; i++) {
    const dx = fl * i * (e.columnSpacing || 0), dy = j * (e.rowSpacing || 0);
    out.push({ id, x: x + c * dx - s * dy, y: y + s * dx + c * dy, hM });
  }
  return out;
}
const clsLabel = (c) => `LPS ${c} (R = ${LPS[c].R} m, göz ${LPS[c].w} × ${LPS[c].w} m)`;
function clsSelect(st, onChange) {
  const { h } = getHost();
  return h('select', { 'data-yk': 'cls', onchange: (e) => { st.cls = e.target.value; persist(); onChange?.(); } },
    ...LPS_CLASSES.map((c) => h('option', { value: c, selected: st.cls === c }, clsLabel(c))));
}
/** Tablo 2 / Tablo 4 / Tablo 10 özeti */
function classTable(cur) {
  const { h } = getHost();
  return h('table', { class: 'count-table', style: 'margin-top:6px' },
    h('tr', {}, ...['Sınıf', 'R [m]', 'Göz w [m]', 'İniş aralığı [m]', 'ki'].map((t) => h('th', {}, t))),
    ...LPS_CLASSES.map((c) => h('tr', { style: c === cur ? 'font-weight:700' : '' }, h('td', {}, c), h('td', { class: 'n' }, String(LPS[c].R)), h('td', { class: 'n' }, `${LPS[c].w} × ${LPS[c].w}`), h('td', { class: 'n' }, String(LPS[c].d)), h('td', { class: 'n' }, fmtN(LPS[c].ki, 2)))));
}
const SRC_NOTE = 'Değerler: IEC 62305-3:2010 Tablo 2 (küre yarıçapı, göz), Tablo 4 (iniş iletkenleri arası tipik uzaklık), Tablo 10 (ki). LPS sınıfı IEC 62305-2 risk değerlendirmesiyle belirlenir — YILDIRIMRISK komutuyla R1 hesaplanıp önerilen sınıf buraya uygulanabilir (proje girdisi).';
/** IEC 62305-2 risk analizi (YILDIRIMRISK, ext.lightning.risk) özeti ya da null */
const riskOf = (st) => { try { return riskOutcome(st?.risk); } catch { return null; } };
/** Tek geri al adımında: eski çıktıları sil + yenilerini ekle (+ isteğe bağlı nesne değişiklikleri) */
function commitAll(doc, label, delIds, ents, mods = []) {
  const changes = [
    ...delIds.filter((id) => doc.items.has(id)).map((id) => ({ id, before: structuredClone(doc.items.get(id).e), after: null })),
    ...mods,
    ...ents.map((e) => ({ id: newId(), before: null, after: e })),
  ];
  doc.commit(label, changes);
}
/** Önceki analiz çıktıları: verilen katmanlarda, merkezi kutunun içinde kalan nesneler (+ başlığı eşleşen notlar) */
function previousOutputs(doc, layers, box, notePrefix) {
  const ids = [];
  for (const id of doc.order) {
    const it = doc.items.get(id);
    const b = it?.bbox;
    if (!b) continue;
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    if (cx < box[0] || cx > box[2] || cy < box[1] || cy > box[3]) continue;
    const L = layerU(it.e);
    if (layers.has(L) || (L === LAYERS.note && it.e.type === 'MTEXT' && String(it.e.text || '').startsWith(notePrefix))) ids.push(id);
  }
  return ids;
}
const boxOf = (pts, pad = 0) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
};
const checkbox = (checked, label, onChange, attrs = {}) => {
  const { h } = getHost();
  const c = h('input', { type: 'checkbox', checked, onchange: (e) => onChange(e.target.checked), ...attrs });
  return h('label', { class: 'chk' }, c, label);
};
const numInput = (st, k, attrs = {}, onChange) => getHost().h('input', { type: 'number', step: 'any', value: st[k] === '' || st[k] == null ? '' : String(st[k]), 'data-yk': k, ...attrs,
  oninput: (e) => { st[k] = e.target.value === '' ? '' : +e.target.value; persist(); onChange?.(); } });
/** Not yazı yüksekliği: kullanıcının yazı yüksekliği, yoksa geometri boyutunun 1/60'ı (yakınlaştırmadan bağımsız, notlar üst üste binmez) */
function noteH(pts) {
  const t = getHost()?.app?.textHeight;
  if (t > 0) return t;
  const b = boxOf(pts);
  return Math.max(1e-9, Math.hypot(b[2] - b[0], b[3] - b[1]) / 60);
}
/** Yuvarlamada "−0" yazılmasın */
const nz = (v, d) => (Math.abs(v) < 0.5 * 10 ** -d ? 0 : v);
/** Hesap sekmesi (dar yan panel) form sütunları */
const NARROW = 'minmax(0,1.4fr) minmax(84px,1fr)';
const okSpan = (ok, yes = 'UYGUN', no = 'UYGUN DEĞİL') => getHost().h('span', { class: ok ? 'ok' : 'bad' }, ok ? yes : no);
function openWide(build) {
  const H = getHost();
  const dlg = H.$?.('#dlg');
  dlg?.classList.add('wide');
  return H.openDlg(build).then((v) => { dlg?.classList.remove('wide'); return v; });
}

// =====================================================================================
// YK — merkez pencere
// =====================================================================================
registerCommand(['YK', 'YILDIRIM', 'LPS'], 'lps_hub');
registerAction('lps_hub', (ed, app) => { if (guard(app)) hubDialog(); });
registerMenuItem({ label: 'Yıldırımdan korunma (IEC 62305-3)…', kbd: 'YK', run: () => getHost().editor.run('YK') });

function hubDialog() {
  const H = getHost(), { h } = H;
  const st = state();
  return openWide((f, resolve, close) => {
    const tbl = h('div', {}, classTable(st.cls));
    const run = (cmd) => { resolve(true); close(); setTimeout(() => H.editor.run(cmd), 0); };
    const btn = (cmd, label, title) => h('button', { class: 'btn', type: 'button', title, 'data-yk-cmd': cmd, onclick: () => run(cmd) }, label);
    f.append(h('h2', {}, 'Yıldırımdan korunma — dış YKS (IEC 62305-3)'),
      h('div', { class: 'prop-grid', style: 'grid-template-columns:220px 1fr' }, h('label', {}, 'LPS sınıfı (proje girdisi)'), clsSelect(st, () => tbl.replaceChildren(classTable(st.cls)))),
      tbl,
      (() => { const ro = riskOf(st); return ro ? h('div', { 'data-yk': 'risk', style: 'margin-top:4px' }, `IEC 62305-2 risk analizi: R1 = ${fmtE(ro.R1)} — ${ro.required ? `önerilen LPS ${ro.cls}${ro.cls && ro.cls !== st.cls ? ` (seçili ${st.cls})` : ''}` : 'YKS gerekmez'}`) : null; })(),
      h('p', { class: 'note' }, SRC_NOTE),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px;margin-top:8px' },
        btn('YKCUBUK', 'Çubuk yerleştir (YKCUBUK)', 'Planda yakalama çubuğu; yükseklik çatı referans düzleminden'),
        btn('YKPLAN', 'Plan analizi (YKPLAN)', 'Çatı sınırı ve çubukları seçin: koruma daireleri, sehim, korunmayan alan'),
        btn('YKUC', 'Kesitte uç (YKUC)', 'Kesit profiline düşey yakalama ucu çiz'),
        btn('YKKESIT', 'Kesit analizi (YKKESIT)', 'Kesit profilini seçin: küre yuvarlama'),
        btn('YKAG', 'Ağ denetimi (YKAG)', 'Çatı sınırı ve iletkenleri seçin: göz boyutu'),
        btn('YKINIS', 'İniş iletkenleri (YKINIS)', 'Çevre üzerinde gerekli iniş sayısı ve yerleşim'),
        btn('YKAYIRMA', 'Ayırma mesafesi (YKAYIRMA)', 's = ki·(kc/km)·l'),
        btn('YKMETRAJ', 'Metraj (YKMETRAJ)', 'Çubuk, iletken ve iniş metrajı'),
        btn('YILDIRIMRISK', 'Risk analizi (YILDIRIMRISK)', 'IEC 62305-2: R1 ve gerekli LPS sınıfı')),
      checkbox(!!st.report, 'Elektrik hesap raporuna ekle (3A. Ek hesaplar)', (v) => { st.report = v; persist(); }),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Kapat')));
  });
}

// =====================================================================================
// YKCUBUK — planda yakalama çubuğu
// =====================================================================================
registerCommand(['YKCUBUK', 'YKÇUBUK', 'LPSROD'], 'lps_rod');
registerAction('lps_rod', (ed, app) => { if (guard(app)) ed.run('lps_rodplace'); });
/** Yükseklik girdisi: "3", "2.5" ya da "H=2,5" / "Y=2,5" (virgüllü ondalık yalnız önekle — "x,y" koordinatıyla karışmasın) */
export const parseH = (s) => {
  const m = String(s).trim().match(/^(?:[YyHh]\s*=?\s*(\d+(?:[.,]\d+)?)|(\d+(?:\.\d+)?))$/);
  return m ? +(m[1] ?? m[2]).replace(',', '.') : NaN;
};
registerTool('lps_rodplace', (ed) => {
  const st = state();
  const prompt = () => `YKÇUBUK — Çubuk noktası tıklayın; yükseklik h = ${fmtN(+st.hRod, 2)} m (değiştirmek için 3 / 2.5 / H=2,5 yazın), LPS ${st.cls} — Enter: bitir`;
  let n = 0;
  const t = {
    prompt: prompt(),
    onValue(s) {
      const v = parseH(s);
      if (!(v > 0)) return false;
      st.hRod = v; persist(); ed.setPrompt(prompt()); return true;
    },
    onPoint(p) {
      const hM = +st.hRod;
      if (!(hM > 0)) { ed.app.message('Çubuk yüksekliği > 0 olmalı', true); return; }
      const doc = ed.doc, s = ed.defaultTextHeight() * 2;
      ensureLpsBlock(doc, ROD_BLOCK); ensureLayers(doc, [LAYERS.rod]);
      doc.addEntities('Yakalama çubuğu', [makeInsert(ROD_BLOCK, p[0], p[1], s, LAYERS.rod, { YK_H: `h=${fmtN(hM, 2)} m` })]);
      getHost().renderLayers?.();
      n++;
      const c = lpsClass(st.cls);
      ed.app.message(`${n}. çubuk: h = ${fmtN(hM, 2)} m, referans düzleminde koruma yarıçapı r = √(2Rh − h²) = ${fmtN(protectedRadius(c.R, hM), 2)} m (R = ${c.R} m)`);
    },
    finish() { ed.finishTool(n ? `${n} yakalama çubuğu yerleştirildi (${LAYERS.rod})` : null); },
    preview(ctx, r, cur) {
      const c = lpsClass(st.cls), tm = toM();
      if (!c || !(tm > 0)) return;
      const rad = protectedRadius(c.R, +st.hRod) / tm;
      if (!(rad > 0)) return;
      const pts = [];
      for (let k = 0; k <= 72; k++) { const a = (k / 72) * Math.PI * 2; pts.push([cur[0] + rad * Math.cos(a), cur[1] + rad * Math.sin(a)]); }
      ctx.save(); ctx.setLineDash([6, 4]); linePath(ctx, r, pts); ctx.restore();
    },
  };
  return t;
});

// =====================================================================================
// YKPLAN — yuvarlanan küre, plan (referans düzlemi)
// =====================================================================================
registerCommand(['YKPLAN', 'YKKURE', 'YKKÜRE', 'LPSPLAN'], 'lps_plan');
registerAction('lps_plan', (ed, app) => {
  if (!guard(app)) return;
  const doc = ed.doc;
  const ents = [...ed.sel].map((id) => [id, doc.items.get(id)?.e]).filter(([, e]) => e);
  const rings = ents.map(([, e]) => ringOfEnt(e, doc.blocks)).filter(Boolean).sort((a, b) => signedArea(b) - signedArea(a));
  if (!rings.length) { app.message('YKPLAN: çatı sınırını (kapalı polyline) ve isteğe bağlı olarak çubukları seçip komutu çalıştırın', true); return; }
  const ring = rings[0];
  let rods = ents.flatMap(([id, e]) => rodsOf(id, e));
  let auto = false;
  if (!rods.length) { // seçimde çubuk yoksa: çatı içindeki (ya da sınırındaki) tüm çubuklar
    const bx = boxOf(ring), tol = Math.hypot(bx[2] - bx[0], bx[3] - bx[1]) * 1e-6;
    rods = doc.order.flatMap((id) => rodsOf(id, doc.items.get(id)?.e)).filter((r) => (pointInRing(r.x, r.y, ring) || distToRing(r.x, r.y, ring) <= tol));
    auto = true;
  }
  planDialog(ring, rods, auto);
}, { needsSel: true });

const PLAN_NOTE = 'YILDIRIMDAN KORUNMA — YUVARLANAN KÜRE (PLAN)';
function planDialog(ring, rods, auto) {
  const H = getHost(), { h, fmt } = H;
  const st = state(), tm = toM();
  const A = signedArea(ring) * tm * tm, P = perimeter(ring) * tm;
  let res = null, delOld = true;
  const hs = new Map();
  for (const r of rods) { const k = r.hM > 0 ? fmtN(r.hM, 2) : '?'; hs.set(k, (hs.get(k) || 0) + 1); }
  return openWide((f, resolve, close) => {
    const out = h('div', { class: 'result', 'data-yk': 'plan-result', style: 'max-height:40vh;overflow:auto' });
    const calc = () => {
      const c = lpsClass(st.cls);
      res = planAnalysis(ring, rods.map((r) => ({ x: r.x, y: r.y, h: r.hM > 0 ? r.hM / tm : 0 })), c.R / tm);
      if (!res.ok) { out.replaceChildren(...res.errors.map((e) => h('div', { class: 'bad' }, e))); return; }
      const rows = [h('div', {}, `R = ${c.R} m (Tablo 2, LPS ${st.cls}) · ${rods.length} çubuk${auto ? ' (çatı içindekiler otomatik alındı)' : ''}`)];
      for (const [k, n] of hs) {
        const hM = num(k);
        rows.push(h('div', {}, `h = ${k} m (${n} adet): r = √(2·${c.R}·${k} − ${k}²) = `, h('b', {}, `${hM > 0 ? fmt(protectedRadius(c.R, hM), 2) : '—'} m`), hM > 0 ? `, en büyük uç aralığı 2r = ${fmt(maxSpacing(c.R, hM), 2)} m` : ''));
      }
      const bad = res.pairs.filter((p) => !p.ok);
      rows.push(h('div', { style: 'margin-top:6px;font-weight:700' }, `Komşu uç çiftleri: ${res.pairs.length}, p ≤ h sağlanmayan: ${bad.length}`));
      for (const p of bad.slice(0, 12)) rows.push(h('div', { class: 'bad' }, `Uç ${p.i + 1}–${p.j + 1}: d = ${fmt(p.d * tm, 2)} m, p = R − √(R² − (d/2)²) = ${isFinite(p.p) ? fmt(p.p * tm, 3) : '∞ (d/2 > R)'} m > h = ${fmt(p.h * tm, 2)} m`));
      if (bad.length > 12) rows.push(h('div', { class: 'muted' }, `… ve ${bad.length - 12} çift daha`));
      const dmax = res.pairs.reduce((m, p) => Math.max(m, p.d), 0) * tm;
      if (dmax > 0) rows.push(h('div', { class: 'muted' }, `En büyük komşu aralık d = ${fmt(dmax, 2)} m → bu aralık için gereken uç yüksekliği h ≥ p = ${isFinite(sphereSag(c.R, dmax)) ? fmt(sphereSag(c.R, dmax), 3) + ' m' : '— (d/2 > R)'}`));
      rows.push(h('div', { style: 'margin-top:6px' }, `Çatı alanı ${fmt(res.roofArea * tm * tm, 2)} m², korunmayan alan `, h('b', {}, `${fmt(res.area * tm * tm, 2)} m² (%${fmt(res.ratio * 100, 2)})`), '  ', okSpan(res.protected, 'ÇATI KORUNUYOR', 'KORUNMAYAN ALAN VAR')));
      for (const w of res.warnings) rows.push(h('div', { style: 'color:#c98a00' }, '⚠ ' + w));
      out.replaceChildren(...rows);
    };
    const place = () => {
      calc();
      if (!res?.ok) return;
      const doc = H.doc, c = lpsClass(st.cls);
      ensureLayers(doc, [LAYERS.prot, LAYERS.unprot, LAYERS.note]);
      const th = noteH(ring);
      const ents = planEntities(res, { toM: tm, cls: st.cls, th, refZ: num(st.refZ) });
      const del = delOld ? previousOutputs(doc, new Set([LAYERS.prot, LAYERS.unprot]), boxOf(ring, c.R / tm), PLAN_NOTE) : [];
      commitAll(doc, `Yıldırım plan analizi (LPS ${st.cls})`, del, ents);
      st.last.plan = { cls: st.cls, R: c.R, nRods: rods.length, heights: [...hs].map(([k, n]) => `${k} m × ${n}`).join(', '), roofArea: res.roofArea * tm * tm, area: res.area * tm * tm,
        ratio: res.ratio, pairs: res.pairs.length, pairsBad: res.pairsBad, refZ: num(st.refZ) >= 0 ? num(st.refZ) : null, protected: res.protected };
      st.report = true; persist();
      H.renderLayers?.();
      H.toast(`Plan analizi: korunmayan ${fmt(res.area * tm * tm, 2)} m² (%${fmt(res.ratio * 100, 2)}), ${res.pairsBad} çiftte p > h`, !res.protected);
      resolve(true); close();
    };
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns:240px 1fr' });
    g.append(h('label', {}, 'LPS sınıfı (proje girdisi)'), clsSelect(st, calc));
    g.append(h('label', { title: 'Çatının (referans düzleminin) kotu; nota ve iniş boyu önerisine yazılır' }, 'Çatı referans düzlemi kotu [m]'), numInput(st, 'refZ', { placeholder: 'ör. 12' }));
    f.append(h('h2', {}, 'Yuvarlanan küre — plan (YKPLAN)'),
      h('div', { class: 'muted', style: 'font-size:12px' }, `Çatı: ${fmt(A, 2)} m², çevre ${fmt(P, 2)} m · çubuklar: ${[...hs].map(([k, n]) => `h = ${k} m × ${n}`).join(', ') || 'yok'} (yükseklikler çatı referans düzleminden, YK_H özniteliği)`),
      g, out,
      checkbox(true, 'Bu çatıdaki önceki plan analizi çıktılarını sil', (v) => { delOld = v; }),
      h('p', { class: 'note' }, 'Her çubuğun referans düzleminde koruduğu daire r = √(2Rh − h²) (h ≥ R ise r = R); korunmayan alan = çatı − dairelerin birleşimi (kesin, Green teoremi). '
        + 'Komşu uç çiftlerinde (Gabriel komşuluğu; kare düzende köşegenler dahil) sehim p = R − √(R² − (d/2)²) ≤ min(h1, h2) aranır. Tüm uçlar aynı düz çatı referans düzlemi üzerinde kabul edilir; '
        + 'çatı üstü yapılar, çatı kenarından yan darbeler ve farklı kotlar ayrıca (kesit) değerlendirilmelidir.'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Vazgeç'),
        h('button', { class: 'btn primary', type: 'button', 'data-yk': 'plan-place', onclick: place }, 'Çizime işle')));
    calc();
  });
}

// =====================================================================================
// YKUC — kesitte yakalama ucu (düşey çizgi)
// =====================================================================================
registerCommand(['YKUC', 'YKUÇ', 'LPSTIP'], 'lps_secrod');
registerAction('lps_secrod', (ed, app) => { if (guard(app)) ed.run('lps_secrodplace'); });
registerTool('lps_secrodplace', (ed) => {
  const st = state();
  const prompt = () => `YKUÇ — Kesitte ucun taban noktasını tıklayın; uç boyu ${fmtN(+st.hRod, 2)} m (değiştirmek için 3 / 2.5 / H=2,5 yazın) — Enter: bitir`;
  let n = 0;
  return {
    prompt: prompt(),
    onValue(s) { const v = parseH(s); if (!(v > 0)) return false; st.hRod = v; persist(); ed.setPrompt(prompt()); return true; },
    onPoint(p) {
      const tm = toM(), hM = +st.hRod;
      if (!(hM > 0) || !(tm > 0)) { ed.app.message('Uç boyu > 0 olmalı', true); return; }
      ensureLayers(ed.doc, [LAYERS.rod]);
      ed.doc.addEntities('Kesit yakalama ucu', [{ type: 'LINE', layer: LAYERS.rod, colorIndex: 256, startPoint: { x: p[0], y: p[1], z: 0 }, endPoint: { x: p[0], y: p[1] + hM / tm, z: 0 } }]);
      getHost().renderLayers?.();
      n++;
    },
    finish() { ed.finishTool(n ? `${n} kesit yakalama ucu çizildi (${LAYERS.rod})` : null); },
    preview(ctx, r, cur) { const tm = toM(); if (tm > 0 && +st.hRod > 0) linePath(ctx, r, [cur, [cur[0], cur[1] + +st.hRod / tm]]); },
  };
});

// =====================================================================================
// YKKESIT — kesitte küre yuvarlama
// =====================================================================================
registerCommand(['YKKESIT', 'YKKESİT', 'LPSSECTION'], 'lps_section');
registerAction('lps_section', (ed, app) => {
  if (!guard(app)) return;
  const doc = ed.doc;
  const segs = [];
  let nEnt = 0, nLps = 0;
  for (const id of ed.sel) {
    const e = doc.items.get(id)?.e;
    if (!e || !PATHS.has(e.type) || isOutputLayer(e)) continue;
    const P = pathOf(e, doc.blocks);
    if (!P || P.pts.length < 2) continue;
    const lps = LPS_INPUT.has(layerU(e));
    nEnt++; if (lps) nLps++;
    for (let i = 1; i < P.pts.length; i++) segs.push({ a: P.pts[i - 1], b: P.pts[i], lps });
  }
  if (!segs.length) { app.message('YKKESIT: kesit profilini (çizgi/polyline) ve yakalama uçlarını (YK-CUBUK katmanı) seçip komutu çalıştırın', true); return; }
  sectionDialog(segs, nEnt, nLps);
}, { needsSel: true });

const SECT_NOTE = 'YILDIRIMDAN KORUNMA — YUVARLANAN KÜRE (KESİT)';
function sectionDialog(segs, nEnt, nLps) {
  const H = getHost(), { h, fmt } = H;
  const st = state(), tm = toM();
  let res = null, ground = true, delOld = true;
  return openWide((f, resolve, close) => {
    const out = h('div', { class: 'result', 'data-yk': 'section-result', style: 'max-height:40vh;overflow:auto' });
    const calc = () => {
      const c = lpsClass(st.cls);
      res = sectionAnalysis(segs, c.R / tm, { ground });
      if (!res.ok) { out.replaceChildren(...res.errors.map((e) => h('div', { class: 'bad' }, e))); return; }
      const z = (y) => fmt(nz((y - res.groundY) * tm, 2), 2);
      const rows = [h('div', {}, `R = ${c.R} m (Tablo 2, LPS ${st.cls}) · ${nEnt} nesne (${nLps} yakalama ucu/iletkeni) · zemin kotu: profilin en alt noktası`)];
      rows.push(h('div', {}, `Köprü yayları (kürenin iki noktaya birden değdiği konumlar): ${res.bridges.length}`));
      for (const b of res.bridges.slice(0, 10)) rows.push(h('div', { class: 'muted' }, `merkez x = ${fmt(nz((b.c[0] - res.xmin) * tm, 2), 2)} m, kot ${z(b.c[1])} m; değme noktaları kot ${z(b.t1[1])} m ve ${z(b.t2[1])} m; yay altı en düşük kot ${z(b.c[1] - b.r)} m`));
      rows.push(h('div', { style: 'margin-top:6px' }, `Yakalama ucu/iletkenine değme: ${res.lpsTouches.length} · yapıya değme: `, h('b', {}, String(res.structTouches.length)), '  ', okSpan(res.protected, 'YAPI KORUNUYOR', 'KORUNMASIZ NOKTA VAR')));
      for (const t of res.structTouches.slice(0, 12)) {
        rows.push(h('div', { class: 'bad' }, t.k === 'pt' ? `nokta: x = ${fmt(nz((t.p[0] - res.xmin) * tm, 2), 2)} m, kot ${z(t.p[1])} m`
          : `yüzey: x = ${fmt(nz((t.a[0] - res.xmin) * tm, 2), 2)} … ${fmt(nz((t.b[0] - res.xmin) * tm, 2), 2)} m, kot ${z(t.a[1])} … ${z(t.b[1])} m`));
      }
      for (const w of res.warnings) rows.push(h('div', { style: 'color:#c98a00' }, '⚠ ' + w));
      out.replaceChildren(...rows);
    };
    const place = () => {
      calc();
      if (!res?.ok) return;
      const doc = H.doc, c = lpsClass(st.cls);
      ensureLayers(doc, [LAYERS.sect, LAYERS.trace, LAYERS.touch, LAYERS.note]);
      const th = noteH(segs.flatMap((q) => [q.a, q.b]));
      const ents = sectionEntities(res, { toM: tm, cls: st.cls, th });
      const pts = segs.flatMap((s) => [s.a, s.b]);
      const del = delOld ? previousOutputs(doc, new Set([LAYERS.sect, LAYERS.trace, LAYERS.touch]), boxOf(pts, c.R / tm), SECT_NOTE) : [];
      commitAll(doc, `Yıldırım kesit analizi (LPS ${st.cls})`, del, ents);
      st.last.section = { cls: st.cls, R: c.R, bridges: res.bridges.length, nStruct: res.structTouches.length, nLps: res.lpsTouches.length, protected: res.protected, height: (Math.max(...pts.map((p) => p[1])) - res.groundY) * tm };
      st.report = true; persist();
      H.renderLayers?.();
      H.toast(res.protected ? 'Kesit: küre yapıya değmiyor — yapı korunan bölgede' : `Kesit: küre yapıya ${res.structTouches.length} yerde değiyor (kırmızı)`, !res.protected);
      resolve(true); close();
    };
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns:240px 1fr' });
    g.append(h('label', {}, 'LPS sınıfı (proje girdisi)'), clsSelect(st, calc));
    f.append(h('h2', {}, 'Yuvarlanan küre — kesit (YKKESIT)'),
      h('div', { class: 'muted', style: 'font-size:12px' }, `Kesitte x yatay, y kot (çizim birimi → m: ${fmt(tm, 4)}). ${LAYERS.rod} / ${LAYERS.cond} / ${LAYERS.down} katmanındaki nesneler yakalama düzeni, diğerleri yapı sayılır.`),
      g,
      checkbox(true, 'Profilin en alt kotunda yatay zemin ekle', (v) => { ground = v; calc(); }),
      out,
      checkbox(true, 'Bu kesitteki önceki analiz çıktılarını sil', (v) => { delOld = v; }),
      h('p', { class: 'note' }, 'Küre merkezinin izi: her x konumunda engellerden R uzaklıktaki en yüksek merkez (parçaların R ötelemesi ile köşe noktalarının R yarıçaplı yaylarının üst zarfı). '
        + 'Zarfın kırık noktalarında küre iki engele birden değer: aradaki yay korunan bölgenin sınırıdır. Düşey yüzey boyunca kayan küre o yüzeye değer (R\'den yüksek yapılarda yan darbe bölgesi). '
        + 'Küre yalnız yukarıdan erişebildiği konumlarda değerlendirilir; çıkma/saçak altı gibi yandan erişilen boşluklar hesaba katılmaz. Kesit 2B\'dir: planda başka yöndeki uçların etkisi yoktur.'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Vazgeç'),
        h('button', { class: 'btn primary', type: 'button', 'data-yk': 'section-place', onclick: place }, 'Çizime işle')));
    calc();
  });
}

// =====================================================================================
// YKAG — ağ (göz) denetimi
// =====================================================================================
registerCommand(['YKAG', 'YKAĞ', 'LPSMESH'], 'lps_mesh');
registerAction('lps_mesh', (ed, app) => {
  if (!guard(app)) return;
  const doc = ed.doc;
  const ents = [...ed.sel].map((id) => [id, doc.items.get(id)?.e]).filter(([, e]) => e && PATHS.has(e.type) && !isOutputLayer(e));
  // çatı: YK-ILETKEN dışındaki en büyük kapalı sınır; yoksa (yalnız iletken halkası seçildiyse) iletken halkasının kendisi
  const cand = ents.map(([id, e]) => ({ id, e, ring: ringOfEnt(e, doc.blocks) })).filter((o) => o.ring);
  const roofC = cand.filter((o) => layerU(o.e) !== LAYERS.cond).sort((a, b) => signedArea(b.ring) - signedArea(a.ring))[0]
    || cand.sort((a, b) => signedArea(b.ring) - signedArea(a.ring))[0];
  if (!roofC) { app.message('YKAG: çatı sınırını (kapalı polyline) ve yakalama iletkenlerini seçip komutu çalıştırın', true); return; }
  let condIds = ents.filter(([id, e]) => id !== roofC.id || layerU(e) === LAYERS.cond).map(([id]) => id);
  let auto = false;
  if (!condIds.length) { // yalnız çatı seçildi: çatı kutusundaki YK-ILETKEN nesneleri
    const bx = boxOf(roofC.ring, 0);
    condIds = doc.order.filter((id) => { const it = doc.items.get(id); const b = it?.bbox; return b && layerU(it.e) === LAYERS.cond && PATHS.has(it.e.type) && b[2] >= bx[0] && b[0] <= bx[2] && b[3] >= bx[1] && b[1] <= bx[3]; });
    auto = true;
  }
  meshDialog(roofC.ring, condIds, auto);
}, { needsSel: true });

const MESH_NOTE = 'YILDIRIMDAN KORUNMA — AĞ (GÖZ)';
function meshDialog(ring, condIds, auto) {
  const H = getHost(), { h, fmt } = H;
  const st = state(), tm = toM(), doc = H.doc;
  const segs = [];
  for (const id of condIds) {
    const P = pathOf(doc.items.get(id)?.e, doc.blocks);
    if (!P) continue;
    for (let i = 1; i < P.pts.length; i++) segs.push([P.pts[i - 1][0], P.pts[i - 1][1], P.pts[i][0], P.pts[i][1]]);
  }
  const notOnLayer = condIds.filter((id) => layerU(doc.items.get(id)?.e) !== LAYERS.cond);
  const edgeSegs = ring.map((p, i) => [p[0], p[1], ring[(i + 1) % ring.length][0], ring[(i + 1) % ring.length][1]]);
  let res = null, delOld = true, moveLayer = notOnLayer.length > 0, edgeAsCond = false;
  return openWide((f, resolve, close) => {
    const out = h('div', { class: 'result', 'data-yk': 'mesh-result', style: 'max-height:40vh;overflow:auto' });
    const calc = () => {
      const c = lpsClass(st.cls);
      res = meshAnalysis(ring, edgeAsCond ? [...edgeSegs, ...segs] : segs, c.w / tm);
      if (!res.ok) { out.replaceChildren(...res.errors.map((e) => h('div', { class: 'bad' }, e))); return; }
      const rows = [h('div', {}, `İzin verilen göz w × w = ${c.w} × ${c.w} m (Tablo 2, LPS ${st.cls}) · ${condIds.length} iletken nesnesi${auto ? ` (${LAYERS.cond} katmanından otomatik)` : ''}`)];
      if (!res.cells.length) rows.push(h('div', { class: 'bad' }, 'İletkenler kapalı göz oluşturmuyor (uçlar birleşmiyor ya da çevre iletkeni yok)'));
      else {
        rows.push(h('div', {}, `${res.cells.length} göz · en büyük göz (en küçük çevreleyen dikdörtgen) `, h('b', {}, `${fmt(res.maxA * tm, 2)} × ${fmt(res.maxB * tm, 2)} m`), `  `, okSpan(!res.badCells.length)));
        for (const cl of res.badCells.slice(0, 10)) rows.push(h('div', { class: 'bad' }, `göz ${fmt(cl.a * tm, 2)} × ${fmt(cl.b * tm, 2)} m (alan ${fmt(cl.area * tm * tm, 1)} m²) > ${c.w} m`));
      }
      rows.push(h('div', {}, `Ağ dışında kalan çatı: ${fmt(res.uncoveredArea * tm * tm, 2)} m² (%${fmt(res.uncoveredRatio * 100, 2)}) · çatı kenarının iletkenle örtülen kısmı %${fmt(res.edgeRatio * 100, 1)}`));
      rows.push(h('div', { style: 'margin-top:4px' }, okSpan(res.pass, 'AĞ YÖNTEMİ KOŞULU SAĞLANIYOR', 'AĞ YÖNTEMİ KOŞULU SAĞLANMIYOR')));
      out.replaceChildren(...rows);
    };
    const place = () => {
      calc();
      if (!res?.ok) return;
      ensureLayers(doc, [LAYERS.meshBad, LAYERS.note, LAYERS.cond]);
      const th = noteH(ring);
      const ents = meshEntities(res, { toM: tm, cls: st.cls, th });
      const del = delOld ? previousOutputs(doc, new Set([LAYERS.meshBad]), boxOf(ring, Math.max(lpsClass(st.cls).w / tm, th * 12)), MESH_NOTE) : [];
      const mods = moveLayer ? notOnLayer.map((id) => { const before = structuredClone(doc.items.get(id).e); return { id, before, after: { ...structuredClone(before), layer: LAYERS.cond } }; }) : [];
      commitAll(doc, `Yıldırım ağ denetimi (LPS ${st.cls})`, del, ents, mods);
      st.last.mesh = { cls: st.cls, w: lpsClass(st.cls).w, cells: res.cells.length, maxA: res.maxA != null ? res.maxA * tm : null, maxB: res.maxB != null ? res.maxB * tm : null,
        bad: res.badCells.length, uncovered: res.uncoveredArea * tm * tm, roofArea: res.roofArea * tm * tm, edgeRatio: res.edgeRatio, pass: res.pass, edgeAsCond };
      st.report = true; persist();
      H.renderLayers?.();
      H.toast(res.pass ? 'Ağ denetimi: uygun' : `Ağ denetimi: ${res.badCells.length} göz sınırı aşıyor, ağ dışı ${fmt(res.uncoveredArea * tm * tm, 1)} m²`, !res.pass);
      resolve(true); close();
    };
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns:240px 1fr' });
    g.append(h('label', {}, 'LPS sınıfı (proje girdisi)'), clsSelect(st, calc));
    f.append(h('h2', {}, 'Ağ (göz) denetimi (YKAG)'),
      h('div', { class: 'muted', style: 'font-size:12px' }, `Çatı ${fmt(signedArea(ring) * tm * tm, 2)} m². Gözler yalnız iletkenlerin kapattığı yüzlerdir; göz boyutu, gözü çevreleyen en küçük alanlı dikdörtgenin kenarlarıdır (dikdörtgen gözde gerçek boyut).`),
      g,
      checkbox(false, 'Çatı kenarı çevre iletkeni sayılsın (ör. doğal bileşen olarak metal parapet örtüsü; boyut koşulları ayrıca sağlanmalı)', (v) => { edgeAsCond = v; calc(); }, { 'data-yk': 'edgeAsCond' }),
      out,
      notOnLayer.length ? checkbox(true, `${notOnLayer.length} iletkeni ${LAYERS.cond} katmanına taşı (metraj bu katmandan toplanır)`, (v) => { moveLayer = v; }) : null,
      checkbox(true, 'Bu çatıdaki önceki ağ denetimi çıktılarını sil', (v) => { delOld = v; }),
      h('p', { class: 'note' }, 'Ağ yöntemi koşulu burada: her göz w × w içine sığmalı (Tablo 2) ve çatının tamamı gözlerle örtülmeli. Kenar iletkenleri çatı kenarına olabildiğince yakın döşenmelidir (DEHN kılavuzu). '
        + 'Eğimli çatıda göz boyutu plan izdüşümünde değil eğim yüzeyinde ölçülmelidir — bu denetim plan izdüşümünü kullanır. Çatı üstü yapılar ve iletkenlerin yere/ inişlere en az iki yoldan bağlanması ayrıca kontrol edilmelidir.'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Vazgeç'),
        h('button', { class: 'btn primary', type: 'button', 'data-yk': 'mesh-place', onclick: place }, 'Çizime işle')));
    calc();
  });
}

// =====================================================================================
// YKINIS — iniş iletkenleri
// =====================================================================================
registerCommand(['YKINIS', 'YKİNİŞ', 'YKINIŞ', 'YKİNIS', 'LPSDOWN'], 'lps_down');
registerAction('lps_down', (ed, app) => {
  if (!guard(app)) return;
  const doc = ed.doc;
  const rings = [...ed.sel].map((id) => ringOfEnt(doc.items.get(id)?.e, doc.blocks)).filter(Boolean).sort((a, b) => signedArea(b) - signedArea(a));
  if (rings.length) { downDialog(rings[0], 0); return; }
  ed.run('lps_downpick');
});
registerTool('lps_downpick', (ed) => ({
  prompt: 'YKİNİŞ — Yapı çevresini (kapalı polyline) başlangıç köşesine yakın tıklayın',
  onPoint(p) {
    const id = ed.hitTest(p[0], p[1], ed.tol(6), (it) => !!ringOfEnt(it.e, ed.doc.blocks));
    if (id == null) { ed.app.message('Kapalı polyline bulunamadı — çevre çizgisine tıklayın', true); return; }
    const ring = ringOfEnt(ed.doc.items.get(id).e, ed.doc.blocks);
    let k = 0, best = Infinity;
    ring.forEach(([x, y], i) => { const d = Math.hypot(x - p[0], y - p[1]); if (d < best) { best = d; k = i; } });
    ed.finishTool();
    downDialog(ring, k);
  },
  finish() { ed.finishTool(); },
}));

function downDialog(ring0, start) {
  const H = getHost(), { h, fmt } = H;
  const st = state(), tm = toM(), doc = H.doc;
  const ring = [...ring0.slice(start), ...ring0.slice(0, start)]; // başlangıç köşesi ilk sırada (CCW korunur)
  const P = perimeter(ring) * tm;
  if (st.Hb === '' && num(st.refZ) > 0) st.Hb = num(st.refZ);
  let plan = null;
  return openWide((f, resolve, close) => {
    const out = h('div', { class: 'result', 'data-yk': 'down-result' });
    const calc = () => {
      const c = lpsClass(st.cls);
      const req = downConductorCount(P, c.d);
      const pos = st.downMode === 'corner' ? cornerPositions(ring, c.d / tm) : equalPositions(ring, req.n);
      plan = { req, pos };
      const rows = [
        h('div', {}, `Çevre P = ${fmt(P, 2)} m · tipik aralık d = ${c.d} m (Tablo 4, LPS ${st.cls})`),
        h('div', {}, `Gerekli iniş sayısı n = max(2, ⌈P/d⌉) = max(2, ⌈${fmt(req.raw, 3)}⌉) = `, h('b', {}, String(req.n)), req.minRule ? ' (yalıtılmamış YKS\'de en az 2 iniş — 5.3.3)' : ''),
        h('div', {}, `Yerleşim: ${pos.pts.length} iniş, çevre boyunca en büyük aralık ${fmt(pos.spacing * tm, 2)} m`, st.downMode === 'corner' ? ` (${pos.corners} dışbükey köşe)` : ''),
      ];
      if (pos.pts.length < req.n) rows.push(h('div', { class: 'bad' }, `Yerleşim gerekli sayının altında (${pos.pts.length} < ${req.n})`));
      if (!(num(st.Hb) > 0)) rows.push(h('div', { style: 'color:#c98a00' }, '⚠ İniş boyu girilmedi: metrajda iniş iletkeni boyu hesaplanmaz'));
      out.replaceChildren(...rows);
    };
    const place = () => {
      calc();
      const s = H.editor.defaultTextHeight() * 2;
      ensureLpsBlock(doc, DOWN_BLOCK); ensureLayers(doc, [LAYERS.down]);
      const Hb = num(st.Hb);
      const ents = plan.pos.pts.map((p, i) => makeInsert(DOWN_BLOCK, p.x, p.y, s, LAYERS.down, Hb > 0 ? { YK_NO: `İ${i + 1}`, YK_L: `L=${fmtN(Hb, 2)} m` } : { YK_NO: `İ${i + 1}` }));
      commitAll(doc, `İniş iletkenleri (${ents.length})`, [], ents);
      st.last.down = { cls: st.cls, P, d: lpsClass(st.cls).d, nReq: plan.req.n, n: ents.length, mode: st.downMode, maxGap: plan.pos.spacing * tm, Hb: Hb > 0 ? Hb : null };
      st.report = true; persist();
      H.renderLayers?.();
      H.toast(`${ents.length} iniş iletkeni yerleştirildi (gerekli en az ${plan.req.n})`);
      resolve(true); close();
    };
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns:240px 1fr' });
    g.append(h('label', {}, 'LPS sınıfı (proje girdisi)'), clsSelect(st, calc));
    g.append(h('label', {}, 'Yerleşim'), h('select', { 'data-yk': 'downMode', onchange: (e) => { st.downMode = e.target.value; persist(); calc(); } },
      h('option', { value: 'equal', selected: st.downMode !== 'corner' }, 'Eşit aralık (başlangıç: seçilen köşe)'),
      h('option', { value: 'corner', selected: st.downMode === 'corner' }, 'Dışbükey köşeler + ara inişler (aralık ≤ d)')));
    g.append(h('label', { title: 'Her iniş iletkeninin boyu (çatıdan test klemensine/topraklamaya); metrajda kullanılır' }, 'İniş boyu (yapı yüksekliği) [m]'), numInput(st, 'Hb', { placeholder: 'proje girdisi' }, calc));
    f.append(h('h2', {}, 'İniş iletkenleri (YKINIS)'), g, out,
      h('p', { class: 'note' }, 'Tablo 4 aralıkları "tipik tercih edilen" değerlerdir; iniş iletkenleri çevre boyunca olabildiğince eşit aralıklı ve mümkünse her açık köşede bulunmalıdır. '
        + 'Gerçek iniş sayısı ayırma mesafesi (YKAYIRMA) ile birlikte değerlendirilir. Yalıtılmış YKS (5.3.2) kuralları bu hesapta yoktur. Köşe: yön değişimi ≥ 20° olan dışbükey köşe (geometrik ölçüt).'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Vazgeç'),
        h('button', { class: 'btn primary', type: 'button', 'data-yk': 'down-place', onclick: place }, 'İnişleri yerleştir')));
    calc();
  });
}

// =====================================================================================
// YKAYIRMA — ayırma mesafesi (form Hesap sekmesiyle ortak)
// =====================================================================================
function sepInputs(st) {
  const km = st.kmKey === 'user' ? num(st.km) : KM_TABLE.find((k) => k.key === st.kmKey)?.km;
  const kc = st.kcMode === 'user' ? num(st.kc) : kcSimple(st.nDown);
  return { cls: st.cls, kc, km, l: st.l, dist: st.dist };
}
function sepForm(st, onChange, { withClass = true, cols = '250px 1fr' } = {}) {
  const { h } = getHost();
  const wrap = h('div');
  const build = () => {
    const g = h('div', { class: 'prop-grid', style: `grid-template-columns:${cols};margin-top:6px` });
    const add = (l, el, title = null) => g.append(h('label', { title }, l), el);
    if (withClass) add('LPS sınıfı → ki (Tablo 10)', clsSelect(st, onChange));
    add('Yalıtım malzemesi km (Tablo 11)', h('select', { 'data-yk': 'kmKey', onchange: (e) => { st.kmKey = e.target.value; persist(); build(); onChange(); } },
      ...KM_TABLE.map((k) => h('option', { value: k.key, selected: st.kmKey === k.key }, `${k.label} — km = ${fmtN(k.km, 2)}`)),
      h('option', { value: 'user', selected: st.kmKey === 'user' }, 'Diğer — üretici değeri (kullanıcı girdisi)')));
    if (st.kmKey === 'user') add('km (üretici verisi)', numInput(st, 'km', { step: '0.01', min: '0', max: '1' }, onChange));
    add('kc', h('select', { 'data-yk': 'kcMode', onchange: (e) => { st.kcMode = e.target.value; persist(); build(); onChange(); } },
      h('option', { value: 'table', selected: st.kcMode !== 'user' }, 'Basit yaklaşım — iniş sayısına göre (Tablo 12)'),
      h('option', { value: 'user', selected: st.kcMode === 'user' }, 'Kullanıcı girdisi (ör. Ek C ayrıntılı hesap)')));
    if (st.kcMode === 'user') add('kc (kullanıcı girdisi)', numInput(st, 'kc', { step: '0.01', min: '0', max: '1' }, onChange));
    else add('İniş iletkeni sayısı n', numInput(st, 'nDown', { step: '1', min: '1' }, onChange), '1: yalnız yalıtılmış YKS; 2: 0,66; ≥ 3: 0,44');
    add('l — iletken boyunca en yakın eş potansiyel bağlantı noktasına uzunluk [m]', numInput(st, 'l', { min: '0' }, onChange), 'Basit yaklaşımda iniş iletkeni boyunca düşey uzunluk (6.3.2)');
    add('Mevcut uzaklık d [m] (isteğe bağlı)', numInput(st, 'dist', { min: '0' }, onChange));
    wrap.replaceChildren(g);
  };
  build();
  return wrap;
}
function sepResultNodes(st) {
  const { h, fmt } = getHost();
  const I = sepInputs(st);
  const r = separationDistance(I);
  if (!r.ok) return r.errors.map((e) => h('div', { class: 'muted' }, e));
  const out = [
    h('div', {}, `s = ki · (kc / km) · l = ${fmt(r.ki, 2)} · (${fmt(r.kc, 2)} / ${fmt(r.km, 2)}) · ${fmt(r.l, 2)} = `, h('b', {}, `${fmt(r.s, 3)} m`), h('span', { style: 'color:var(--muted)' }, '   [6.3, Denk. 4]')),
  ];
  if (r.pass != null) out.push(h('div', {}, `d = ${fmt(r.dist, 3)} m ${r.pass ? '≥' : '<'} s = ${fmt(r.s, 3)} m  `, okSpan(r.pass)));
  if (st.kcMode !== 'user' && Math.round(num(st.nDown)) === 1) out.push(h('div', { style: 'color:#c98a00' }, '⚠ kc = 1 (tek iniş) Tablo 12\'de yalnız yalıtılmış YKS için verilmiştir'));
  if (st.kcMode !== 'user') out.push(h('div', { class: 'muted' }, 'Tablo 12 notu: değerler B tipi topraklama düzenlerinde; A tipinde yalnız komşu elektrot dirençleri en çok 2 kat farklıysa geçerlidir, aksi halde kc = 1 alınır.'));
  return out;
}
registerCommand(['YKAYIRMA', 'YKAYIRMAMESAFESI', 'LPSSEP'], 'lps_sep');
registerAction('lps_sep', () => sepDialog());
function sepDialog() {
  const H = getHost(), { h } = H;
  const st = state();
  return openWide((f, resolve, close) => {
    const out = h('div', { class: 'result', 'data-yk': 'sep-result' });
    const upd = () => out.replaceChildren(...sepResultNodes(st));
    f.append(h('h2', {}, 'Ayırma mesafesi (YKAYIRMA) — IEC 62305-3 6.3'), sepForm(st, upd), out,
      h('p', { class: 'note' }, SEP_NOTE),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Kapat')));
    upd();
  });
}
const SEP_NOTE = 'Ayırma mesafesi, yakalama ucu/iletkeni veya iniş iletkeni ile yapıdaki metal tesisat ve elektrik/iletişim hatları arasında tehlikeli atlamayı önlemek için korunması gereken en küçük uzaklıktır. '
  + 'ki Tablo 10, km Tablo 11 (hava 1; beton, tuğla, ahşap 0,5; seri farklı malzemelerde küçük değer), kc basit yaklaşımda Tablo 12; diğer düzenlerde (Ek C) kc kullanıcı girdisidir. '
  + 'Metal çerçeveli veya donatısı sürekli betonarme yapılarda ayırma mesafesi gerekmez (6.3.1).';

// =====================================================================================
// YKMETRAJ ve genel metraja katkı
// =====================================================================================
// (proje verisine dokunmadan okur: yıldırım hesabı hiç açılmamış projede ext.lightning oluşturulmaz)
registerBoqSection((doc) => { const H = getHost(); return lpsBoq(doc, { toM: H?.unitMm ? H.unitMm() / 1000 : 1, defaultL: H?.project?.()?.ext?.[KEY]?.Hb ?? '' }); });
registerCommand(['YKMETRAJ', 'LPSBOQ'], 'lps_boq');
registerAction('lps_boq', () => boqDialog());
function boqDialog() {
  const H = getHost(), { h } = H;
  const st = state();
  const b = lpsBoq(H.modelDoc || H.doc, { toM: toM(), defaultL: st.Hb });
  return openWide((f, resolve, close) => {
    const body = h('tbody');
    for (const r of b.rows) body.append(h('tr', {}, h('td', {}, r.item), h('td', { class: 'n' }, r.qty.toLocaleString('tr-TR', { maximumFractionDigits: 1 })), h('td', {}, r.unit), h('td', { class: 'muted' }, r.note || '')));
    if (!b.rows.length) body.append(h('tr', {}, h('td', { colspan: '4', class: 'muted' }, 'Çizimde yakalama çubuğu, iniş iletkeni veya YK-ILETKEN katmanında iletken yok')));
    f.append(h('h2', {}, 'Yıldırımdan korunma metrajı (YKMETRAJ)'),
      h('table', { class: 'count-table', 'data-yk': 'boq' }, h('thead', {}, h('tr', {}, ...['Kalem', 'Miktar', 'Birim', 'Not'].map((t) => h('th', {}, t)))), body),
      ...b.notes.map((n) => h('p', { class: 'note' }, n)),
      h('p', { class: 'note' }, 'Bu satırlar genel "Metraj / keşif özeti" penceresinde de yer alır.'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => H.saveBlob('yildirim_metraj.csv', boqCsv(b), 'text/csv', [{ name: 'CSV', extensions: ['csv'] }]) }, 'CSV (Excel)'),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Kapat')));
  });
}

// =====================================================================================
// Hesap sekmesi
// =====================================================================================
registerCalc({
  key: 'lightning',
  label: 'Yıldırımdan korunma (IEC 62305-3)',
  render() {
    const H = getHost(), { h, fmt } = H;
    const st = state();
    const tbl = h('div', {}, classTable(st.cls));
    const rodOut = h('div', { class: 'result', 'data-yk': 'calc-rod' });
    const downOut = h('div', { class: 'result', 'data-yk': 'calc-down' });
    const sepOut = h('div', { class: 'result', 'data-yk': 'calc-sep' });
    const upd = () => {
      persist();
      tbl.replaceChildren(classTable(st.cls));
      const c = lpsClass(st.cls), hh = num(st.hCalc), d = num(st.dCalc), P = num(st.Pcalc);
      const rr = [];
      if (hh > 0) {
        rr.push(h('div', {}, `r = √(2·R·h − h²) = √(2·${c.R}·${fmt(hh, 3)} − ${fmt(hh, 3)}²) = `, h('b', {}, `${fmt(protectedRadius(c.R, hh), 3)} m`), hh >= c.R ? ' (h ≥ R → r = R)' : ''));
        rr.push(h('div', {}, `Eşit yükseklikte iki uç için en büyük aralık d = 2r = ${fmt(maxSpacing(c.R, hh), 3)} m`));
      }
      if (d > 0) {
        const p = sphereSag(c.R, d);
        rr.push(h('div', {}, `p = R − √(R² − (d/2)²) = ${c.R} − √(${c.R}² − ${fmt(d / 2, 3)}²) = `, h('b', {}, isFinite(p) ? `${fmt(p, 3)} m` : '∞ (d/2 > R)'),
          hh > 0 ? h('span', {}, `  → h = ${fmt(hh, 2)} m `, okSpan(p <= hh, 'p ≤ h UYGUN', 'p > h UYGUN DEĞİL')) : ''));
      }
      if (!rr.length) rr.push(h('div', { class: 'muted' }, 'Çubuk yüksekliği h ve/veya uç aralığı d girin'));
      rodOut.replaceChildren(...rr);
      const req = downConductorCount(P, c.d);
      downOut.replaceChildren(req ? h('div', {}, `n = max(2, ⌈P/d⌉) = max(2, ⌈${fmt(P, 2)} / ${c.d}⌉) = `, h('b', {}, String(req.n)), ` · gerçek aralık ${fmt(req.spacing, 2)} m`) : h('div', { class: 'muted' }, 'Çevre P girin'));
      sepOut.replaceChildren(...sepResultNodes(st));
    };
    const g1 = h('div', { class: 'prop-grid', style: 'grid-template-columns:' + NARROW + ';margin-top:6px' },
      h('label', {}, 'LPS sınıfı (proje girdisi)'), clsSelect(st, upd));
    const sec = (t) => h('div', { style: 'margin-top:10px;font-weight:700;font-size:12px' }, t);
    const g2 = h('div', { class: 'prop-grid', style: 'grid-template-columns:' + NARROW },
      h('label', {}, 'Uç yüksekliği h [m] (referans düzleminden)'), numInput(st, 'hCalc', { min: '0' }, upd),
      h('label', {}, 'Uç aralığı d [m]'), numInput(st, 'dCalc', { min: '0', placeholder: 'isteğe bağlı' }, upd));
    const g3 = h('div', { class: 'prop-grid', style: 'grid-template-columns:' + NARROW },
      h('label', {}, 'Yapı çevresi P [m]'), numInput(st, 'Pcalc', { min: '0', placeholder: 'proje girdisi' }, upd));
    const btns = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px;margin-top:8px' },
      ...[['YK', 'Yıldırım komutları (YK)'], ['YKPLAN', 'Plan analizi'], ['YKKESIT', 'Kesit'], ['YKAG', 'Ağ denetimi'], ['YKINIS', 'İnişler'], ['YKMETRAJ', 'Metraj']]
        .map(([cmd, l]) => h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run(cmd) }, l)));
    const wrap = h('div', {}, g1, tbl, h('p', { class: 'note' }, SRC_NOTE),
      sec('Yuvarlanan küre — çubuk koruma yarıçapı ve sehim'), g2, rodOut,
      sec('İniş iletkenleri (Tablo 4, 5.3.3)'), g3, downOut,
      sec('Ayırma mesafesi (6.3) — ki yukarıdaki LPS sınıfından (Tablo 10)'), sepForm(st, upd, { withClass: false, cols: NARROW }), sepOut,
      checkbox(!!st.report, 'Elektrik hesap raporuna ekle (3A. Ek hesaplar)', (v) => { st.report = v; persist(); }),
      btns,
      h('p', { class: 'note' }, LIMITS));
    upd();
    return wrap;
  },
});
const LIMITS = 'Kapsam dışı: koruma açısı yöntemi (Şekil 1 grafiği sayısallaştırılmadı — yuvarlanan küre ve ağ yöntemi kullanın), yalıtılmış YKS iniş kuralları (IEC 62305-2 risk analizi: YILDIRIMRISK), '
  + 'Ek C ayrıntılı kc hesabı (kc kullanıcı girdisi), topraklama düzeni (A/B tipi) boyutlandırması, malzeme kesitleri (Tablo 6) ve iç YKS (eş potansiyel bağlama, SPD).';

// =====================================================================================
// Elektrik hesap raporu
// =====================================================================================
const OKC = '0.05 0.5 0.2', BADC = '0.78 0.1 0.1';
registerReportSection((D, ctx = {}) => {
  const H = getHost();
  const st = H?.project?.()?.ext?.[KEY];
  if (!st?.report) return;
  const f = ctx.f || ((v, d = 2) => (v == null || !isFinite(v) ? '—' : (+v).toLocaleString('tr-TR', { maximumFractionDigits: d })));
  const c = lpsClass(st.cls) || LPS.III;
  D.heading('Yıldırımdan korunma — dış YKS (IEC 62305-3:2010)', 2);
  D.kv([
    ['LPS sınıfı', `${st.cls} (proje girdisi; IEC 62305-2 risk değerlendirmesine göre)`],
    ['Yuvarlanan küre yarıçapı R', `${c.R} m (Tablo 2)`],
    ['En büyük göz boyutu', `${c.w} × ${c.w} m (Tablo 2)`],
    ['İniş iletkenleri arası tipik uzaklık', `${c.d} m (Tablo 4); yalıtılmamış YKS'de en az 2 iniş (5.3.3)`],
    ...(() => { const ro = riskOf(st); return ro ? [['IEC 62305-2 risk analizi', `R1 = ${fmtE(ro.R1, 2, true)} 1/yıl; ${ro.required ? `önerilen LPS ${ro.cls}` : 'YKS gerekmez'} (YILDIRIMRISK)`]] : []; })(),
  ], 8.5, 52);
  const L = st.last || {};
  if (L.plan) {
    const p = L.plan;
    D.para(`Yuvarlanan küre — plan (LPS ${p.cls}, R = ${p.R} m)`, 9, { bold: true, gap: 0.6 });
    D.para(`${p.nRods} yakalama çubuğu (${p.heights || '—'}), ${p.refZ != null ? `çatı referans düzlemi +${f(p.refZ, 2)} m, ` : ''}r = √(2Rh − h²). Komşu uç çifti ${p.pairs}, p = R − √(R² − (d/2)²) > h olan ${p.pairsBad}. `
      + `Çatı ${f(p.roofArea, 1)} m², korunmayan ${f(p.area, 2)} m² (%${f(p.ratio * 100, 2)}).`, 8.5, { gap: 0.6 });
    D.para(p.protected ? 'Çatı referans düzlemi yuvarlanan küreye karşı korunuyor.' : 'Çatıda korunmayan alan var.', 8.5, { bold: true, color: p.protected ? OKC : BADC, gap: 1 });
  }
  if (L.section) {
    const s = L.section;
    D.para(`Yuvarlanan küre — kesit (LPS ${s.cls}, R = ${s.R} m)`, 9, { bold: true, gap: 0.6 });
    D.para(`Profil yüksekliği ${f(s.height, 2)} m; köprü yayı ${s.bridges}, yakalama düzenine değme ${s.nLps}, yapıya değme ${s.nStruct}.`, 8.5, { gap: 0.6 });
    D.para(s.protected ? 'Kesitte küre yapıya değmiyor.' : `Kesitte küre yapıya ${s.nStruct} yerde değiyor.`, 8.5, { bold: true, color: s.protected ? OKC : BADC, gap: 1 });
  }
  if (L.mesh) {
    const m = L.mesh;
    D.para(`Ağ (göz) yöntemi (LPS ${m.cls}, w = ${m.w} × ${m.w} m)`, 9, { bold: true, gap: 0.6 });
    D.para(`${m.cells} göz, en büyük ${f(m.maxA, 2)} × ${f(m.maxB, 2)} m; sınırı aşan ${m.bad}; ağ dışı çatı ${f(m.uncovered, 2)} m² / ${f(m.roofArea, 1)} m²; kenar örtüsü %${f(m.edgeRatio * 100, 1)}${m.edgeAsCond ? " (çatı kenarı çevre iletkeni sayıldı)" : ""}.`, 8.5, { gap: 0.6 });
    D.para(m.pass ? 'Ağ yöntemi koşulu sağlanıyor.' : 'Ağ yöntemi koşulu sağlanmıyor.', 8.5, { bold: true, color: m.pass ? OKC : BADC, gap: 1 });
  }
  if (L.down) {
    const d = L.down;
    D.para(`İniş iletkenleri (LPS ${d.cls})`, 9, { bold: true, gap: 0.6 });
    D.para(`Çevre P = ${f(d.P, 2)} m, d = ${d.d} m → n = max(2; P/d yukarı yuvarlanır) = ${d.nReq}; yerleştirilen ${d.n} (${d.mode === 'corner' ? 'köşeler + ara inişler' : 'eşit aralık'}), en büyük aralık ${f(d.maxGap, 2)} m${d.Hb ? `, iniş boyu ${f(d.Hb, 2)} m` : ''}.`, 8.5, { gap: 1 });
  }
  const r = separationDistance(sepInputs(st));
  if (r.ok) {
    D.para('Ayırma mesafesi (6.3, Denk. 4)', 9, { bold: true, gap: 0.6 });
    D.para(`s = ki·(kc/km)·l = ${f(r.ki, 2)}·(${f(r.kc, 2)}/${f(r.km, 2)})·${f(r.l, 2)} = ${f(r.s, 3)} m (ki Tablo 10, km ${st.kmKey === 'user' ? 'üretici verisi' : 'Tablo 11'}, kc ${st.kcMode === 'user' ? 'kullanıcı girdisi' : `Tablo 12, n = ${Math.round(num(st.nDown))}`})`
      + (r.pass != null ? `; mevcut d = ${f(r.dist, 3)} m — ${r.pass ? 'uygun' : 'UYGUN DEĞİL'}` : ''), 8.5, { gap: 1, color: r.pass === false ? BADC : null });
  }
  // uygunsuzluklar (plan, kesit, ağ, iniş, ayırma — eski sıra ve metin): bulgu şemasıyla (src/rules/calcfind.js)
  for (const x of lpsFindings(st, r, { f, report: true })) reportFinding(ctx, x);
  const b = lpsBoq(H.modelDoc || H.doc, { toM: toM(), defaultL: st.Hb });
  if (b.rows.length) D.table([{ t: 'Metraj kalemi', w: 60 }, { t: 'Miktar', w: 15, align: 'right' }, { t: 'Birim', w: 10 }, { t: 'Not', w: 15 }], b.rows.map((x) => [x.item, f(x.qty, 1), x.unit, x.note || '']), { pt: 7.5 });
  D.para('Kabuller: tüm uçlar düz çatı referans düzleminde; yükseklikler bu düzlemden. ' + LIMITS, 7.6, { color: '0.3 0.3 0.35' });
});
