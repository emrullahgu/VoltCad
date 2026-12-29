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
import { ocsMatrix, ocsApply } from '../ocs.js';
import { registerCommand, registerTool, registerAction, registerMenuItem, registerCalc, registerReportSection, registerBoqSection, registerXdataField, extData, getHost } from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import {
  LPS, LPS_CLASSES, KM_TABLE, LAYERS, LAYER_COLORS, ROD_BLOCK, DOWN_BLOCK, lpsClass, protectedRadius, sphereSag, maxSpacing, kcSimple,
  separationDistance, downConductorCount, planAnalysis, sectionAnalysis, meshAnalysis, equalPositions, cornerPositions, normRing, signedArea, perimeter,
  pointInRing, distToRing, planEntities, sectionEntities, meshEntities, ensureLpsBlock, makeInsert, getAttrText, parseNum, insertXY, lpsBoq, fmtN,
} from '../lightning.js';
import { pathOf } from '../modify2.js';
import { boqCsv } from '../boq.js';
import { lpsFindings, reportFinding, lpsStaleText } from '../rules/calcfind.js';
import { lpsSource, lpsStale } from '../lightning/fresh.js';
import { calcInputChanged } from './findings.js';
import { linePath, newId } from '../editor.js';
import { toOut } from '../i18nout.js';
import { riskOutcome, fmtE } from '../lightning/risk.js';
import { t, tnOut, tn, tOut, N_, numLocale, getOutLang, parseNum as parseNumUI, tc } from '../i18n.js';
import { pctUi } from '../i18nout.js';
import { noteHeight, planTextHeight } from '../schemsize.js';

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
registerExtBlank(KEY, state);
/**
 * Pencere taslağı: Vazgeç hiçbir şeyi değiştirmez; girilenler "Çizime işle" ile commitDraft'ta projeye geçer.
 * Taslak düzenlenirken proje kaydedilmez.
 */
const drafts = new WeakSet();
const draftOf = (s) => { const d = { ...s, last: { ...s.last } }; drafts.add(d); return d; };
const commitDraft = (d) => { const { risk, ...own } = d; Object.assign(state(), own); persist(); }; // risk: YILDIRIMRISK verisi, bu pencerelerde değişmez
let saveTimer = null;
const touch = (st) => { if (!drafts.has(st)) persist(); };
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } calcInputChanged(); }, 250); };

const toM = () => getHost().unitMm() / 1000;
const num = (v) => (v === '' || v == null ? NaN : parseNumUI(v));
const LPS_INPUT = new Set([LAYERS.rod, LAYERS.cond, LAYERS.down]);
const layerU = (e) => String(e?.layer || '').toUpperCase();
const isOutputLayer = (e) => /^YK-/.test(layerU(e)) && !LPS_INPUT.has(layerU(e));
const PATHS = new Set(['LINE', 'LWPOLYLINE', 'POLYLINE2D', 'ARC', 'CIRCLE', 'ELLIPSE', 'SPLINE']);
const drawingOpen = () => { const em = globalThis.document?.getElementById?.('empty'); return !em || em.classList.contains('hidden'); };
function guard(app) {
  if (app.inLayout) { app.message(t('Yıldırımdan korunma komutları paftada kullanılamaz — Model sekmesine geçin'), true); return false; }
  if (!drawingOpen()) { app.message(t('Önce bir çizim açın ya da "Boş çizim" oluşturun'), true); return false; }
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
  const { x, y } = e.insertionPoint, M = ocsMatrix(e), hM = parseNum(getAttrText(e, 'YK_H'));
  const nc = Math.max(1, e.columnCount || 1), nr = Math.max(1, e.rowCount || 1);
  const a = e.rotation || 0, c = Math.cos(a), s = Math.sin(a);
  const out = [];
  for (let j = 0; j < nr; j++) for (let i = 0; i < nc; i++) {
    const dx = i * (e.columnSpacing || 0), dy = j * (e.rowSpacing || 0);
    const [px, py] = ocsApply(M, [x + c * dx - s * dy, y + s * dx + c * dy]);
    out.push({ id, x: px, y: py, hM });
  }
  return out;
}
/** Çevrilmiş cümlede \u0001 işaretinin yerine kalın değer koyar (cümleyi bölmeden satır içi biçim) */
const boldIn = (h, s, val) => { const i = s.indexOf('\u0001'); return i < 0 ? [s, ' ', h('b', {}, val)] : [s.slice(0, i), h('b', {}, val), s.slice(i + 1)]; };
const clsLabel = (c) => t('YKS {c} (R = {R} m, göz {w} × {w} m)', { c, R: LPS[c].R, w: LPS[c].w });
function clsSelect(st, onChange) {
  const { h } = getHost();
  return h('select', { 'data-yk': 'cls', onchange: (e) => { st.cls = e.target.value; touch(st); onChange?.(); } },
    ...LPS_CLASSES.map((c) => h('option', { value: c, selected: st.cls === c }, clsLabel(c))));
}
/** Tablo 2 / Tablo 4 / Tablo 10 özeti */
function classTable(cur) {
  const { h } = getHost();
  return h('table', { class: 'count-table', style: 'margin-top:6px' },
    h('tr', {}, ...[t('Sınıf'), 'R [m]', t('Göz w [m]'), t('İniş aralığı [m]'), 'ki'].map((t) => h('th', {}, t))),
    ...LPS_CLASSES.map((c) => h('tr', { style: c === cur ? 'font-weight:700' : '' }, h('td', {}, c), h('td', { class: 'n' }, String(LPS[c].R)), h('td', { class: 'n' }, `${LPS[c].w} × ${LPS[c].w}`), h('td', { class: 'n' }, String(LPS[c].d)), h('td', { class: 'n' }, fmtN(LPS[c].ki, 2)))));
}
const SRC_NOTE = N_('Değerler: IEC 62305-3:2010 Tablo 2 (küre yarıçapı, göz), Tablo 4 (iniş iletkenleri arası tipik uzaklık), Tablo 10 (ki). YKS sınıfı IEC 62305-2 risk değerlendirmesiyle belirlenir — YILDIRIMRISK komutuyla R1 hesaplanıp önerilen sınıf buraya uygulanabilir (proje girdisi).');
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
// Analiz çıktısının sahibi (e._yko): {k: 'plan'|'section'|'mesh', o: [çatı / profil UID'leri], c: girdi kutusunun köşesine göre konumu}
const MARK_MAX = 6; // 240 karakterlik XDATA alanı: profilin ilk 6 UID'si
export function readOwner(v) {
  let o = v;
  if (typeof v === 'string') { try { o = JSON.parse(v); } catch { return null; } }
  if (!o || typeof o !== 'object' || !['plan', 'section', 'mesh'].includes(o.k) || !Array.isArray(o.o) || !o.o.length) return null;
  const out = { k: o.k, o: o.o.slice(0, MARK_MAX).map((x) => String(x).slice(0, 40)) };
  if (Array.isArray(o.c) && o.c.length === 2 && o.c.every(Number.isFinite)) out.c = [o.c[0], o.c[1]];
  return out;
}
registerXdataField({
  key: 'ykout', label: t('Yıldırım analizi çıktısı'),
  get: (e) => (e?._yko ? JSON.stringify(e._yko) : ''),
  set: (e, v) => { const o = readOwner(v); if (o) e._yko = o; },
});
/** Çıktı nesnesinin başvuru noktası */
const anchorOf = (e) => { const p = e.center || e.startPoint || e.insertionPoint || e.vertices?.[0] || e.boundaryPaths?.[0]?.vertices?.[0]; return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? [p.x, p.y] : null; };
/** Yeni çıktılara sahibini yazar. uids: çatının / profilin UID'leri, box: girdinin kutusu */
function markOutputs(ents, kind, uids, box) {
  const o = [...new Set(uids.filter(Boolean))].sort().slice(0, MARK_MAX);
  if (!o.length) return ents;
  for (const e of ents) {
    const m = anchorOf(e);
    e._yko = { k: kind, o, ...(m ? { c: [+(m[0] - box[0]).toPrecision(9), +(m[1] - box[1]).toPrecision(9)] } : {}) };
  }
  return ents;
}
/** Kayıtlı sahip (o) ile seçilen nesneler aynı girdi mi: birinin tamamı ötekinde ya da sahibin yarıdan çoğu seçimde. Ortak zemin çizgisi tek başına yetmez */
const sameOwner = (o, set) => { const n = o.filter((u) => set.has(u)).length; return n > 0 && (n === o.length || n === set.size || 2 * n > o.length); };
/**
 * Önceki analiz çıktıları: own — sahibi bu çatı / profil olanlar (silinebilir); unknown — kutunun içinde kalan sahipsiz çıktılar: eski
 * sürümün işaretsiz bıraktıkları ve sahibi çizimden silinmiş olanlar (yalnız kullanıcı isterse silinir). Çizimdeki başka çatının çıktısı hiç dönmez.
 * Çatı çıktılarıyla birlikte kopyalanmışsa kopyanın çıktısı da aynı sahibi taşır: girdiye göre yerinde duranlar varsa yalnız onlar alınır.
 */
export function previousOutputs(doc, kind, uids, layers, box, notePrefix, inBox) {
  let live = null; // çizimdeki nesnelerin UID'leri
  const own = [], placed = [], unknown = [], set = new Set(uids.filter(Boolean)), tol = Math.max(inBox[2] - inBox[0], inBox[3] - inBox[1], 1e-9) * 1e-3;
  for (const id of doc.order) {
    const it = doc.items.get(id), L = layerU(it?.e);
    if (!layers.has(L) && L !== LAYERS.note) continue;
    const k = readOwner(it.e._yko), a = anchorOf(it.e);
    if (k) {
      if (k.k !== kind) continue;
      if (sameOwner(k.o, set)) {
        own.push(id);
        if (a && k.c && Math.hypot(a[0] - inBox[0] - k.c[0], a[1] - inBox[1] - k.c[1]) <= tol) placed.push(id);
        continue;
      }
      live ||= new Set([...doc.items.values()].map((q) => q.e?.uid).filter(Boolean));
      if (k.o.every((u) => live.has(u))) continue; // bir parçası silinip yeniden çizilen profil de sorulur
    }
    const b = it.bbox, m = b && [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
    if (!m || m[0] < box[0] || m[0] > box[2] || m[1] < box[1] || m[1] > box[3]) continue;
    if (k || layers.has(L) || (it.e.type === 'MTEXT' && String(it.e.text || '').startsWith(notePrefix))) unknown.push(id);
  }
  return { own: placed.length ? placed : own, unknown };
}
/** Sahibi bilinmeyen eski çıktılar için ayrı soru (işaretsiz başlar); yoksa null */
const unknownBox = (n, onChange) => (n ? checkbox(false, t('Hangi çatıya / kesite ait olduğu bilinmeyen eski çıktıları da sil ({n})', { n }), onChange, { 'data-yk': 'del-unknown' }) : null);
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
  oninput: (e) => { st[k] = e.target.value === '' ? '' : +e.target.value; touch(st); onChange?.(); } });
/** Not yazı yüksekliği: kullanıcının yazı yüksekliği, yoksa öteki notlar gibi çizim ölçeğine göre (kâğıtta 2,5 mm); çizimde plan yoksa geometri boyutunun 1/60'ı */
function noteH(pts) {
  const t = getHost()?.app?.textHeight;
  if (t > 0) return t;
  const plan = getHost()?.doc && planTextHeight(getHost().doc);
  if (plan > 0) return plan;
  const b = boxOf(pts);
  return Math.max(1e-9, Math.hypot(b[2] - b[0], b[3] - b[1]) / 60);
}
/** Yuvarlamada "−0" yazılmasın */
const nz = (v, d) => (Math.abs(v) < 0.5 * 10 ** -d ? 0 : v);
/** Hesap sekmesi (dar yan panel) form sütunları */
const NARROW = 'minmax(0,1.4fr) minmax(84px,1fr)';
const okSpan = (ok, yes = t('UYGUN'), no = t('UYGUN DEĞİL')) => getHost().h('span', { class: ok ? 'ok' : 'bad' }, ok ? yes : no);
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
registerMenuItem({ label: t('Yıldırımdan korunma (IEC 62305-3)…'), kbd: 'YK', run: () => getHost().editor.run('YK') });

function hubDialog() {
  const H = getHost(), { h } = H;
  const st = state();
  return openWide((f, resolve, close) => {
    const tbl = h('div', {}, classTable(st.cls));
    const run = (cmd) => { resolve(true); close(); setTimeout(() => H.editor.run(cmd), 0); };
    const btn = (cmd, label, title) => h('button', { class: 'btn', type: 'button', title, 'data-yk-cmd': cmd, onclick: () => run(cmd) }, label);
    f.append(h('h2', {}, t('Yıldırımdan korunma — dış YKS (IEC 62305-3)')),
      h('div', { class: 'prop-grid', style: 'grid-template-columns:220px 1fr' }, h('label', {}, t('YKS sınıfı (proje girdisi)')), clsSelect(st, () => tbl.replaceChildren(classTable(st.cls)))),
      tbl,
      (() => { const ro = riskOf(st); return ro ? h('div', { 'data-yk': 'risk', style: 'margin-top:4px' }, t('IEC 62305-2 risk analizi: R1 = {R1} — {result}', { R1: fmtE(ro.R1), result: !ro.achieved ? t('YKS {cls} ile bile R1 > RT: ek önlem gerekir (YILDIRIMRISK)', { cls: ro.cls }) : ro.required ? t('önerilen YKS {cls}{selected}', { cls: ro.cls, selected: ro.cls && ro.cls !== st.cls ? t(' (seçili {cls})', { cls: st.cls }) : '' }) : t('YKS gerekmez') })) : ''; })(),
      h('p', { class: 'note' }, t(SRC_NOTE)),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px;margin-top:8px' },
        btn('YKCUBUK', t('Çubuk yerleştir (YKCUBUK)'), t('Planda yakalama çubuğu; yükseklik çatı referans düzleminden')),
        btn('YKPLAN', t('Plan analizi (YKPLAN)'), t('Çatı sınırı ve çubukları seçin: koruma daireleri, sehim, korunmayan alan')),
        btn('YKUC', t('Kesitte uç (YKUC)'), t('Kesit profiline düşey yakalama ucu çiz')),
        btn('YKKESIT', t('Kesit analizi (YKKESIT)'), t('Kesit profilini seçin: küre yuvarlama')),
        btn('YKAG', t('Ağ denetimi (YKAG)'), t('Çatı sınırı ve iletkenleri seçin: göz boyutu')),
        btn('YKINIS', t('İniş iletkenleri (YKINIS)'), t('Çevre üzerinde gerekli iniş sayısı ve yerleşim')),
        btn('YKAYIRMA', t('Ayırma mesafesi (YKAYIRMA)'), 's = ki·(kc/km)·l'),
        btn('YKMETRAJ', t('Metraj (YKMETRAJ)'), t('Çubuk, iletken ve iniş metrajı')),
        btn('YILDIRIMRISK', t('Risk analizi (YILDIRIMRISK)'), t('IEC 62305-2: R1 ve gerekli YKS sınıfı'))),
      checkbox(!!st.report, t('Elektrik hesap raporuna ekle (3A. Ek hesaplar)'), (v) => { st.report = v; persist(); }),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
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
  return m ? parseNumUI(m[1] ?? m[2]) : NaN;
};
registerTool('lps_rodplace', (ed) => {
  const st = state();
  const prompt = () => t('YKÇUBUK — Çubuk noktası tıklayın; yükseklik h = {hRod} m (değiştirmek için 3 / 2.5 / H=2,5 yazın), YKS {cls} — Enter: bitir', { hRod: fmtN(+st.hRod, 2), cls: st.cls });
  let n = 0, auto = 0; // boy araç başına bir kez bulunur: her çubukta bütün çizim taranmaz
  const tool = {
    prompt: prompt(),
    onValue(s) {
      const v = parseH(s);
      if (!(v > 0)) return false;
      st.hRod = v; persist(); ed.setPrompt(prompt()); return true;
    },
    onPoint(p) {
      const hM = +st.hRod;
      if (!(hM > 0)) { ed.app.message(t('Çubuk yüksekliği > 0 olmalı'), true); return; }
      const doc = ed.doc, s = (ed.app.textHeight || (auto ||= noteHeight(ed))) * 2;
      ensureLpsBlock(doc, ROD_BLOCK); ensureLayers(doc, [LAYERS.rod]);
      doc.addEntities(t('Yakalama çubuğu'), [makeInsert(ROD_BLOCK, p[0], p[1], s, LAYERS.rod, { YK_H: `h=${fmtN(hM, 2)} m` })]);
      getHost().renderLayers?.();
      n++;
      const c = lpsClass(st.cls);
      ed.app.message(t('{n}. çubuk: h = {hM} m, referans düzleminde koruma yarıçapı r = √(2Rh − h²) = {r} m (R = {R} m)', { n, hM: fmtN(hM, 2), r: fmtN(protectedRadius(c.R, hM), 2), R: c.R }));
    },
    finish() { ed.finishTool(n ? tn('{n} yakalama çubuğu yerleştirildi ({rod})', n, { rod: LAYERS.rod }) : null); },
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
  return tool;
});

// =====================================================================================
// YKPLAN — yuvarlanan küre, plan (referans düzlemi)
// =====================================================================================
registerCommand(['YKPLAN', 'YKKURE', 'YKKÜRE', 'LPSPLAN'], 'lps_plan');
registerAction('lps_plan', (ed, app) => {
  if (!guard(app)) return;
  const doc = ed.doc;
  const ents = [...ed.sel].map((id) => [id, doc.items.get(id)?.e]).filter(([, e]) => e);
  const rings = ents.map(([, e]) => ({ e, ring: ringOfEnt(e, doc.blocks) })).filter((o) => o.ring).sort((a, b) => signedArea(b.ring) - signedArea(a.ring));
  if (!rings.length) { app.message(t('YKPLAN: çatı sınırını (kapalı polyline) ve isteğe bağlı olarak çubukları seçip komutu çalıştırın'), true); return; }
  const { ring } = rings[0];
  let rods = ents.flatMap(([id, e]) => rodsOf(id, e));
  let auto = false;
  if (!rods.length) { // seçimde çubuk yoksa: çatı içindeki (ya da sınırındaki) tüm çubuklar
    const bx = boxOf(ring), tol = Math.hypot(bx[2] - bx[0], bx[3] - bx[1]) * 1e-6;
    rods = doc.order.flatMap((id) => rodsOf(id, doc.items.get(id)?.e)).filter((r) => (pointInRing(r.x, r.y, ring) || distToRing(r.x, r.y, ring) <= tol));
    auto = true;
  }
  planDialog(ring, rods, auto, [rings[0].e.uid]);
}, { needsSel: true });

const PLAN_NOTE = 'YILDIRIMDAN KORUNMA — YUVARLANAN KÜRE (PLAN)';
function planDialog(ring, rods, auto, uids) {
  const H = getHost(), { h, fmt } = H;
  const st = draftOf(state()), tm = toM();
  const A = signedArea(ring) * tm * tm, P = perimeter(ring) * tm;
  let res = null, delOld = true, delUnknown = false;
  const inBox = boxOf(ring), prev = () => previousOutputs(H.doc, 'plan', uids, new Set([LAYERS.prot, LAYERS.unprot]), boxOf(ring, lpsClass(st.cls).R / tm), PLAN_NOTE, inBox);
  const { unknown } = prev(); // soruda sayılanlar; sınıf değişse de yalnız bunlar silinir
  const hs = new Map();
  for (const r of rods) { const k = r.hM > 0 ? fmtN(r.hM, 2) : '?'; hs.set(k, (hs.get(k) || 0) + 1); }
  return openWide((f, resolve, close) => {
    const out = h('div', { class: 'result', 'data-yk': 'plan-result', style: 'max-height:40vh;overflow:auto' });
    const calc = () => {
      const c = lpsClass(st.cls);
      res = planAnalysis(ring, rods.map((r) => ({ x: r.x, y: r.y, h: r.hM > 0 ? r.hM / tm : 0 })), c.R / tm);
      if (!res.ok) { out.replaceChildren(...res.errors.map((e) => h('div', { class: 'bad' }, e))); return; }
      const rows = [h('div', {}, tn('R = {R} m (Tablo 2, YKS {cls}) · {n} çubuk{auto}', rods.length, { R: c.R, cls: st.cls, auto: auto ? t(' (çatı içindekiler otomatik alındı)') : '' }))];
      for (const [k, n] of hs) {
        const hM = num(k);
        rows.push(h('div', {}, ...boldIn(h, tn('h = {k} m ({n} adet): r = √(2·{R}·{k} − {k}²) = {r}', n, { k, R: c.R, r: '\u0001' }), `${hM > 0 ? fmt(protectedRadius(c.R, hM), 2) : '—'} m`), hM > 0 ? t(', en büyük uç aralığı 2r = {spacing} m', { spacing: fmt(maxSpacing(c.R, hM), 2) }) : ''));
      }
      const bad = res.pairs.filter((p) => !p.ok);
      rows.push(h('div', { style: 'margin-top:6px;font-weight:700' }, t('Komşu uç çiftleri: {length}, p ≤ h sağlanmayan: {length2}', { length: res.pairs.length, length2: bad.length })));
      for (const p of bad.slice(0, 12)) rows.push(h('div', { class: 'bad' }, t('Uç {i}–{j}: d = {d} m, p = R − √(R² − (d/2)²) = {p} m > h = {h} m', { i: p.i + 1, j: p.j + 1, d: fmt(p.d * tm, 2), p: isFinite(p.p) ? fmt(p.p * tm, 3) : '∞ (d/2 > R)', h: fmt(p.h * tm, 2) })));
      if (bad.length > 12) rows.push(h('div', { class: 'muted' }, tn('… ve {n} çift daha', bad.length - 12)));
      const dmax = res.pairs.reduce((m, p) => Math.max(m, p.d), 0) * tm;
      if (dmax > 0) rows.push(h('div', { class: 'muted' }, t('En büyük komşu aralık d = {dmax} m → bu aralık için gereken uç yüksekliği h ≥ p = {p}', { dmax: fmt(dmax, 2), p: isFinite(sphereSag(c.R, dmax)) ? fmt(sphereSag(c.R, dmax), 3) + ' m' : '— (d/2 > R)' })));
      rows.push(h('div', { style: 'margin-top:6px' }, ...boldIn(h, t('Çatı alanı {roof} m², korunmayan alan {unprotected}', { roof: fmt(res.roofArea * tm * tm, 2), unprotected: '\u0001' }), `${fmt(res.area * tm * tm, 2)} m² (${pctUi(fmt(res.ratio * 100, 2))})`), '  ', okSpan(res.protected, t('ÇATI KORUNUYOR'), t('KORUNMAYAN ALAN VAR'))));
      for (const w of res.warnings) rows.push(h('div', { style: 'color:var(--warn)' }, '⚠ ' + w));
      out.replaceChildren(...rows);
    };
    const place = () => {
      calc();
      if (!res?.ok) return;
      const doc = H.doc, c = lpsClass(st.cls);
      ensureLayers(doc, [LAYERS.prot, LAYERS.unprot, LAYERS.note]);
      const th = noteH(ring);
      const ents = markOutputs(planEntities(res, { toM: tm, cls: st.cls, th, refZ: num(st.refZ) }), 'plan', uids, inBox);
      const old = prev(), del = [...(delOld ? old.own : []), ...(delUnknown ? unknown : [])];
      commitAll(doc, t('Yıldırım plan analizi (YKS {cls})', { cls: st.cls }), del, ents);
      st.last.plan = { cls: st.cls, R: c.R, nRods: rods.length, heights: [...hs].map(([k, n]) => `${k} m × ${n}`).join(', '), roofArea: res.roofArea * tm * tm, area: res.area * tm * tm,
        ratio: res.ratio, pairs: res.pairs.length, pairsBad: res.pairsBad, refZ: num(st.refZ) >= 0 ? num(st.refZ) : null, protected: res.protected, src: lpsSource(doc, { ring, rods }) };
      st.report = true; commitDraft(st);
      H.renderLayers?.();
      H.toast(tn('Plan analizi: korunmayan {area} m² (%{pct}), {n} çiftte p > h', res.pairsBad, { area: fmt(res.area * tm * tm, 2), pct: fmt(res.ratio * 100, 2) }), !res.protected);
      resolve(true); close();
    };
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns:240px 1fr' });
    g.append(h('label', {}, t('YKS sınıfı (proje girdisi)')), clsSelect(st, calc));
    g.append(h('label', { title: t('Çatının (referans düzleminin) kotu; nota ve iniş boyu önerisine yazılır') }, t('Çatı referans düzlemi kotu [m]')), numInput(st, 'refZ', { placeholder: t('ör. 12') }));
    f.append(h('h2', {}, t('Yuvarlanan küre — plan (YKPLAN)')),
      h('div', { class: 'muted', style: 'font-size:12px' }, t('Çatı: {A} m², çevre {P} m · çubuklar: {rods} (yükseklikler çatı referans düzleminden, YK_H özniteliği)', { A: fmt(A, 2), P: fmt(P, 2), rods: [...hs].map(([k, n]) => `h = ${k} m × ${n}`).join(', ') || t('yok') })),
      g, out,
      checkbox(true, t('Bu çatıdaki önceki plan analizi çıktılarını sil'), (v) => { delOld = v; }),
      unknownBox(unknown.length, (v) => { delUnknown = v; }) || '',
      h('p', { class: 'note' }, t('Her çubuğun referans düzleminde koruduğu daire r = √(2Rh − h²) (h ≥ R ise r = R); korunmayan alan = çatı − dairelerin birleşimi (kesin, Green teoremi). ')
        + t('Komşu uç çiftlerinde (Gabriel komşuluğu; kare düzende köşegenler dahil) sehim p = R − √(R² − (d/2)²) ≤ min(h1, h2) aranır. Tüm uçlar aynı düz çatı referans düzlemi üzerinde kabul edilir; çatı üstü yapılar, çatı kenarından yan darbeler ve farklı kotlar ayrıca (kesit) değerlendirilmelidir.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', 'data-yk': 'plan-place', onclick: place }, t('Çizime işle'))));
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
  const prompt = () => t('YKUÇ — Kesitte ucun taban noktasını tıklayın; uç boyu {hRod} m (değiştirmek için 3 / 2.5 / H=2,5 yazın) — Enter: bitir', { hRod: fmtN(+st.hRod, 2) });
  let n = 0;
  return {
    prompt: prompt(),
    onValue(s) { const v = parseH(s); if (!(v > 0)) return false; st.hRod = v; persist(); ed.setPrompt(prompt()); return true; },
    onPoint(p) {
      const tm = toM(), hM = +st.hRod;
      if (!(hM > 0) || !(tm > 0)) { ed.app.message(t('Uç boyu > 0 olmalı'), true); return; }
      ensureLayers(ed.doc, [LAYERS.rod]);
      ed.doc.addEntities(t('Kesit yakalama ucu'), [{ type: 'LINE', layer: LAYERS.rod, colorIndex: 256, startPoint: { x: p[0], y: p[1], z: 0 }, endPoint: { x: p[0], y: p[1] + hM / tm, z: 0 } }]);
      getHost().renderLayers?.();
      n++;
    },
    finish() { ed.finishTool(n ? tn('{n} kesit yakalama ucu çizildi ({rod})', n, { rod: LAYERS.rod }) : null); },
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
  const segs = [], paths = [], uids = [];
  let nEnt = 0, nLps = 0;
  for (const id of ed.sel) {
    const e = doc.items.get(id)?.e;
    if (!e || !PATHS.has(e.type) || isOutputLayer(e)) continue;
    const P = pathOf(e, doc.blocks);
    if (!P || P.pts.length < 2) continue;
    const lps = LPS_INPUT.has(layerU(e));
    nEnt++; if (lps) nLps++; else uids.push(e.uid);
    paths.push({ pts: P.pts, lps });
    for (let i = 1; i < P.pts.length; i++) segs.push({ a: P.pts[i - 1], b: P.pts[i], lps });
  }
  if (!segs.length) { app.message(t('YKKESIT: kesit profilini (çizgi/polyline) ve yakalama uçlarını (YK-CUBUK katmanı) seçip komutu çalıştırın'), true); return; }
  sectionDialog(segs, nEnt, nLps, paths, uids);
}, { needsSel: true });

const SECT_NOTE = 'YILDIRIMDAN KORUNMA — YUVARLANAN KÜRE (KESİT)';
function sectionDialog(segs, nEnt, nLps, paths, uids) {
  const H = getHost(), { h, fmt } = H;
  const st = draftOf(state()), tm = toM();
  let res = null, ground = true, delOld = true, delUnknown = false;
  const allPts = segs.flatMap((s) => [s.a, s.b]), inBox = boxOf(segs.filter((s) => !s.lps).flatMap((s) => [s.a, s.b]));
  const prev = () => previousOutputs(H.doc, 'section', uids, new Set([LAYERS.sect, LAYERS.trace, LAYERS.touch]), boxOf(allPts, lpsClass(st.cls).R / tm), SECT_NOTE, inBox);
  const { unknown } = prev(); // soruda sayılanlar; sınıf değişse de yalnız bunlar silinir
  return openWide((f, resolve, close) => {
    const out = h('div', { class: 'result', 'data-yk': 'section-result', style: 'max-height:40vh;overflow:auto' });
    const calc = () => {
      const c = lpsClass(st.cls);
      res = sectionAnalysis(segs, c.R / tm, { ground });
      if (!res.ok) { out.replaceChildren(...res.errors.map((e) => h('div', { class: 'bad' }, e))); return; }
      const z = (y) => fmt(nz((y - res.groundY) * tm, 2), 2);
      const rows = [h('div', {}, t('R = {R} m (Tablo 2, YKS {cls}) · {objects} ({lps}) · zemin kotu: profilin en alt noktası', { R: c.R, cls: st.cls, objects: tn('{n} nesne', nEnt), lps: tn('{n} yakalama ucu/iletkeni', nLps) }))];
      if (res.nLow) rows.push(h('div', { class: 'muted', 'data-yk': 'low' }, res.lowIs === 'ground' ? t('En alt kottaki yatay parçalar ({n}) zemin sayıldı; çatıysa zemin seçeneğini kaldırın', { n: res.nLow }) : t('En alt kottaki yatay parçalar ({n}) yapı (çatı) sayıldı, zemin eklenmedi', { n: res.nLow })));
      rows.push(h('div', {}, t('Köprü yayları (kürenin iki noktaya birden değdiği konumlar): {length}', { length: res.bridges.length })));
      for (const b of res.bridges.slice(0, 10)) rows.push(h('div', { class: 'muted' }, t('merkez x = {x} m, kot {z} m; değme noktaları kot {z1} m ve {z2} m; yay altı en düşük kot {zmin} m', { x: fmt(nz((b.c[0] - res.xmin) * tm, 2), 2), z: z(b.c[1]), z1: z(b.t1[1]), z2: z(b.t2[1]), zmin: z(b.c[1] - b.r) })));
      rows.push(h('div', { style: 'margin-top:6px' }, ...boldIn(h, t('Yakalama ucu/iletkenine değme: {lps} · yapıya değme: {struct}', { lps: res.lpsTouches.length, struct: '\u0001' }), String(res.structTouches.length)), '  ', okSpan(res.protected, t('YAPI KORUNUYOR'), t('KORUNMASIZ NOKTA VAR'))));
      for (const tc of res.structTouches.slice(0, 12)) {
        rows.push(h('div', { class: 'bad' }, tc.k === 'pt' ? t('nokta: x = {x} m, kot {z} m', { x: fmt(nz((tc.p[0] - res.xmin) * tm, 2), 2), z: z(tc.p[1]) })
          : t('yüzey: x = {x1} … {x2} m, kot {z1} … {z2} m', { x1: fmt(nz((tc.a[0] - res.xmin) * tm, 2), 2), x2: fmt(nz((tc.b[0] - res.xmin) * tm, 2), 2), z1: z(tc.a[1]), z2: z(tc.b[1]) })));
      }
      for (const w of res.warnings) rows.push(h('div', { style: 'color:var(--warn)' }, '⚠ ' + w));
      out.replaceChildren(...rows);
    };
    const place = () => {
      calc();
      if (!res?.ok) return;
      const doc = H.doc, c = lpsClass(st.cls);
      ensureLayers(doc, [LAYERS.sect, LAYERS.trace, LAYERS.touch, LAYERS.note]);
      const th = noteH(segs.flatMap((q) => [q.a, q.b]));
      const ents = markOutputs(sectionEntities(res, { toM: tm, cls: st.cls, th }), 'section', uids, inBox);
      const old = prev(), del = [...(delOld ? old.own : []), ...(delUnknown ? unknown : [])];
      commitAll(doc, t('Yıldırım kesit analizi (YKS {cls})', { cls: st.cls }), del, ents);
      st.last.section = { cls: st.cls, R: c.R, bridges: res.bridges.length, nStruct: res.structTouches.length, nLps: res.lpsTouches.length, protected: res.protected, height: (Math.max(...allPts.map((p) => p[1])) - res.groundY) * tm, src: lpsSource(doc, { paths, env: true }) };
      st.report = true; commitDraft(st);
      H.renderLayers?.();
      H.toast(res.protected ? t('Kesit: küre yapıya değmiyor — yapı korunan bölgede') : tn('Kesit: küre yapıya {n} yerde değiyor (kırmızı)', res.structTouches.length), !res.protected);
      resolve(true); close();
    };
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns:240px 1fr' });
    g.append(h('label', {}, t('YKS sınıfı (proje girdisi)')), clsSelect(st, calc));
    f.append(h('h2', {}, t('Yuvarlanan küre — kesit (YKKESIT)')),
      h('div', { class: 'muted', style: 'font-size:12px' }, t('Kesitte x yatay, y kot (çizim birimi → m: {tm}). {rod} / {cond} / {down} katmanındaki nesneler yakalama düzeni, diğerleri yapı sayılır.', { tm: fmt(tm, 4), rod: LAYERS.rod, cond: LAYERS.cond, down: LAYERS.down })),
      g,
      checkbox(true, t('Profilin en alt kotunda yatay zemin ekle'), (v) => { ground = v; calc(); }),
      out,
      checkbox(true, t('Bu kesitteki önceki analiz çıktılarını sil'), (v) => { delOld = v; }),
      unknownBox(unknown.length, (v) => { delUnknown = v; }) || '',
      h('p', { class: 'note' }, t('Küre merkezinin izi: her x konumunda engellerden R uzaklıktaki en yüksek merkez (parçaların R ötelemesi ile köşe noktalarının R yarıçaplı yaylarının üst zarfı). ')
        + t('Zarfın kırık noktalarında küre iki engele birden değer: aradaki yay korunan bölgenin sınırıdır. Düşey yüzey boyunca kayan küre o yüzeye değer (R\'den yüksek yapılarda yan darbe bölgesi). ')
        + t('Küre yalnız yukarıdan erişebildiği konumlarda değerlendirilir; çıkma/saçak altı gibi yandan erişilen boşluklar hesaba katılmaz. Kesit 2B\'dir: planda başka yöndeki uçların etkisi yoktur.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', 'data-yk': 'section-place', onclick: place }, t('Çizime işle'))));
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
  if (!roofC) { app.message(t('YKAG: çatı sınırını (kapalı polyline) ve yakalama iletkenlerini seçip komutu çalıştırın'), true); return; }
  let condIds = ents.filter(([id, e]) => id !== roofC.id || layerU(e) === LAYERS.cond).map(([id]) => id);
  let auto = false;
  if (!condIds.length) { // yalnız çatı seçildi: çatı kutusundaki YK-ILETKEN nesneleri
    const bx = boxOf(roofC.ring, 0);
    condIds = doc.order.filter((id) => { const it = doc.items.get(id); const b = it?.bbox; return b && layerU(it.e) === LAYERS.cond && PATHS.has(it.e.type) && b[2] >= bx[0] && b[0] <= bx[2] && b[3] >= bx[1] && b[1] <= bx[3]; });
    auto = true;
  }
  meshDialog(roofC.ring, condIds, auto, [roofC.e.uid]);
}, { needsSel: true });

const MESH_NOTE = 'YILDIRIMDAN KORUNMA — AĞ (GÖZ)';
function meshDialog(ring, condIds, auto, uids) {
  const H = getHost(), { h, fmt } = H;
  const st = draftOf(state()), tm = toM(), doc = H.doc;
  const segs = [], paths = [];
  for (const id of condIds) {
    const P = pathOf(doc.items.get(id)?.e, doc.blocks);
    if (!P) continue;
    paths.push({ id, pts: P.pts });
    for (let i = 1; i < P.pts.length; i++) segs.push([P.pts[i - 1][0], P.pts[i - 1][1], P.pts[i][0], P.pts[i][1]]);
  }
  const notOnLayer = condIds.filter((id) => layerU(doc.items.get(id)?.e) !== LAYERS.cond);
  const edgeSegs = ring.map((p, i) => [p[0], p[1], ring[(i + 1) % ring.length][0], ring[(i + 1) % ring.length][1]]);
  const inBox = boxOf(ring), prev = () => previousOutputs(doc, 'mesh', uids, new Set([LAYERS.meshBad]), boxOf(ring, Math.max(lpsClass(st.cls).w / tm, noteH(ring) * 12)), MESH_NOTE, inBox);
  const { unknown } = prev(); // soruda sayılanlar; sınıf değişse de yalnız bunlar silinir
  let res = null, delOld = true, delUnknown = false, moveLayer = notOnLayer.length > 0, edgeAsCond = false;
  return openWide((f, resolve, close) => {
    const out = h('div', { class: 'result', 'data-yk': 'mesh-result', style: 'max-height:40vh;overflow:auto' });
    const calc = () => {
      const c = lpsClass(st.cls);
      res = meshAnalysis(ring, edgeAsCond ? [...edgeSegs, ...segs] : segs, c.w / tm);
      if (!res.ok) { out.replaceChildren(...res.errors.map((e) => h('div', { class: 'bad' }, e))); return; }
      const rows = [h('div', {}, tn('İzin verilen göz w × w = {w} × {w} m (Tablo 2, YKS {cls}) · {n} iletken nesnesi{auto}', condIds.length, { w: c.w, cls: st.cls, auto: auto ? t(' ({cond} katmanından otomatik)', { cond: LAYERS.cond }) : '' }))];
      if (!res.cells.length) rows.push(h('div', { class: 'bad' }, t('İletkenler kapalı göz oluşturmuyor (uçlar birleşmiyor ya da çevre iletkeni yok)')));
      else {
        rows.push(h('div', {}, ...boldIn(h, tn('{n} göz · en büyük göz (en küçük çevreleyen dikdörtgen) {size}', res.cells.length, { size: '\u0001' }), `${fmt(res.maxA * tm, 2)} × ${fmt(res.maxB * tm, 2)} m`), `  `, okSpan(!res.badCells.length)));
        for (const cl of res.badCells.slice(0, 10)) rows.push(h('div', { class: 'bad' }, t('göz {a} × {b} m (alan {area} m²) > {w} m', { a: fmt(cl.a * tm, 2), b: fmt(cl.b * tm, 2), area: fmt(cl.area * tm * tm, 1), w: c.w })));
      }
      rows.push(h('div', {}, t('Ağ dışında kalan çatı: {area} m² (%{pct}) · çatı kenarının iletkenle örtülen kısmı %{edge}', { area: fmt(res.uncoveredArea * tm * tm, 2), pct: fmt(res.uncoveredRatio * 100, 2), edge: fmt(res.edgeRatio * 100, 1) })));
      rows.push(h('div', { style: 'margin-top:4px' }, okSpan(res.pass, t('AĞ YÖNTEMİ KOŞULU SAĞLANIYOR'), t('AĞ YÖNTEMİ KOŞULU SAĞLANMIYOR'))));
      out.replaceChildren(...rows);
    };
    const place = () => {
      calc();
      if (!res?.ok) return;
      ensureLayers(doc, [LAYERS.meshBad, LAYERS.note, LAYERS.cond]);
      const th = noteH(ring);
      const ents = markOutputs(meshEntities(res, { toM: tm, cls: st.cls, th }), 'mesh', uids, inBox);
      const old = prev(), del = [...(delOld ? old.own : []), ...(delUnknown ? unknown : [])];
      const mods = moveLayer ? notOnLayer.map((id) => { const before = structuredClone(doc.items.get(id).e); return { id, before, after: { ...structuredClone(before), layer: LAYERS.cond } }; }) : [];
      commitAll(doc, t('Yıldırım ağ denetimi (YKS {cls})', { cls: st.cls }), del, ents, mods);
      st.last.mesh = { cls: st.cls, w: lpsClass(st.cls).w, cells: res.cells.length, maxA: res.maxA != null ? res.maxA * tm : null, maxB: res.maxB != null ? res.maxB * tm : null,
        bad: res.badCells.length, uncovered: res.uncoveredArea * tm * tm, roofArea: res.roofArea * tm * tm, edgeRatio: res.edgeRatio, pass: res.pass, edgeAsCond,
        src: lpsSource(doc, { ring, paths: paths.map((p) => ({ pts: p.pts, lps: LPS_INPUT.has(layerU(doc.items.get(p.id)?.e)) })) }) };
      st.report = true; commitDraft(st);
      H.renderLayers?.();
      H.toast(res.pass ? t('Ağ denetimi: uygun') : tn('Ağ denetimi: {n} göz sınırı aşıyor, ağ dışı {area} m²', res.badCells.length, { area: fmt(res.uncoveredArea * tm * tm, 1) }), !res.pass);
      resolve(true); close();
    };
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns:240px 1fr' });
    g.append(h('label', {}, t('YKS sınıfı (proje girdisi)')), clsSelect(st, calc));
    f.append(h('h2', {}, t('Ağ (göz) denetimi (YKAG)')),
      h('div', { class: 'muted', style: 'font-size:12px' }, t('Çatı {area} m². Gözler yalnız iletkenlerin kapattığı yüzlerdir; göz boyutu, gözü çevreleyen en küçük alanlı dikdörtgenin kenarlarıdır (dikdörtgen gözde gerçek boyut).', { area: fmt(signedArea(ring) * tm * tm, 2) })),
      g,
      checkbox(false, t('Çatı kenarı çevre iletkeni sayılsın (ör. doğal bileşen olarak metal parapet örtüsü; boyut koşulları ayrıca sağlanmalı)'), (v) => { edgeAsCond = v; calc(); }, { 'data-yk': 'edgeAsCond' }),
      out,
      notOnLayer.length ? checkbox(true, tn('{n} iletkeni {cond} katmanına taşı (metraj bu katmandan toplanır)', notOnLayer.length, { cond: LAYERS.cond }), (v) => { moveLayer = v; }) : '',
      checkbox(true, t('Bu çatıdaki önceki ağ denetimi çıktılarını sil'), (v) => { delOld = v; }),
      unknownBox(unknown.length, (v) => { delUnknown = v; }) || '',
      h('p', { class: 'note' }, t('Ağ yöntemi koşulu burada: her göz w × w içine sığmalı (Tablo 2) ve çatının tamamı gözlerle örtülmeli. Kenar iletkenleri çatı kenarına olabildiğince yakın döşenmelidir (DEHN kılavuzu). ')
        + t('Eğimli çatıda göz boyutu plan izdüşümünde değil eğim yüzeyinde ölçülmelidir — bu denetim plan izdüşümünü kullanır. Çatı üstü yapılar ve iletkenlerin yere / inişlere en az iki yoldan bağlanması ayrıca kontrol edilmelidir.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', 'data-yk': 'mesh-place', onclick: place }, t('Çizime işle'))));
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
  picking: true,
  prompt: t('YKİNİŞ — Yapı çevresini (kapalı polyline) başlangıç köşesine yakın tıklayın'),
  onPoint(p) {
    const id = ed.hitTest(p[0], p[1], ed.tol(6), (it) => !!ringOfEnt(it.e, ed.doc.blocks));
    if (id == null) { ed.app.message(t('Kapalı polyline bulunamadı — çevre çizgisine tıklayın'), true); return; }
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
  const st = draftOf(state()), tm = toM(), doc = H.doc;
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
        h('div', {}, t('Çevre P = {P} m · tipik aralık d = {d} m (Tablo 4, YKS {cls})', { P: fmt(P, 2), d: c.d, cls: st.cls })),
        h('div', {}, t('Gerekli iniş sayısı n = max(2, ⌈P/d⌉) = max(2, ⌈{raw}⌉) = ', { raw: fmt(req.raw, 3) }), h('b', {}, String(req.n)), req.minRule ? t(' (yalıtılmamış YKS\'de en az 2 iniş — 5.3.3)') : ''),
        h('div', {}, tn('Yerleşim: {n} iniş, çevre boyunca en büyük aralık {spacing} m', pos.pts.length, { spacing: fmt(pos.spacing * tm, 2) }), st.downMode === 'corner' ? tn(' ({n} dışbükey köşe)', pos.corners) : ''),
      ];
      if (pos.pts.length < req.n) rows.push(h('div', { class: 'bad' }, t('Yerleşim gerekli sayının altında ({length} < {n})', { length: pos.pts.length, n: req.n })));
      if (!(num(st.Hb) > 0)) rows.push(h('div', { style: 'color:var(--warn)' }, t('⚠ İniş boyu girilmedi: metrajda iniş iletkeni boyu hesaplanmaz')));
      out.replaceChildren(...rows);
    };
    const place = () => {
      calc();
      const s = noteHeight(H.editor, doc) * 2;
      ensureLpsBlock(doc, DOWN_BLOCK); ensureLayers(doc, [LAYERS.down]);
      const Hb = num(st.Hb);
      const ents = plan.pos.pts.map((p, i) => makeInsert(DOWN_BLOCK, p.x, p.y, s, LAYERS.down, Hb > 0 ? { YK_NO: tOut('İ{n}', { n: i + 1 }), YK_L: `L=${fmtN(Hb, 2)} m` } : { YK_NO: tOut('İ{n}', { n: i + 1 }) }));
      commitAll(doc, t('İniş iletkenleri ({length})', { length: ents.length }), [], ents);
      st.last.down = { cls: st.cls, P, d: lpsClass(st.cls).d, nReq: plan.req.n, n: ents.length, mode: st.downMode, maxGap: plan.pos.spacing * tm, Hb: Hb > 0 ? Hb : null, src: lpsSource(doc, { ring, downs: plan.pos.pts }) };
      st.report = true; commitDraft(st);
      H.renderLayers?.();
      H.toast(tn('{n} iniş iletkeni yerleştirildi (gerekli en az {req})', ents.length, { req: plan.req.n }));
      resolve(true); close();
    };
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns:240px 1fr' });
    g.append(h('label', {}, t('YKS sınıfı (proje girdisi)')), clsSelect(st, calc));
    g.append(h('label', {}, t('Yerleşim')), h('select', { 'data-yk': 'downMode', onchange: (e) => { st.downMode = e.target.value; touch(st); calc(); } },
      h('option', { value: 'equal', selected: st.downMode !== 'corner' }, t('Eşit aralık (başlangıç: seçilen köşe)')),
      h('option', { value: 'corner', selected: st.downMode === 'corner' }, t('Dışbükey köşeler + ara inişler (aralık ≤ d)'))));
    g.append(h('label', { title: t('Her iniş iletkeninin boyu (çatıdan test klemensine/topraklamaya); metrajda kullanılır') }, t('İniş boyu (yapı yüksekliği) [m]')), numInput(st, 'Hb', { placeholder: t('proje girdisi') }, calc));
    f.append(h('h2', {}, t('İniş iletkenleri (YKINIS)')), g, out,
      h('p', { class: 'note' }, t('Tablo 4 aralıkları "tipik tercih edilen" değerlerdir; iniş iletkenleri çevre boyunca olabildiğince eşit aralıklı ve mümkünse her açık köşede bulunmalıdır. ')
        + t('Gerçek iniş sayısı ayırma mesafesi (YKAYIRMA) ile birlikte değerlendirilir. Yalıtılmış YKS (5.3.2) kuralları bu hesapta yoktur. Köşe: yön değişimi ≥ 20° olan dışbükey köşe (geometrik ölçüt).')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', 'data-yk': 'down-place', onclick: place }, t('İnişleri yerleştir'))));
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
    if (withClass) add(t('YKS sınıfı → ki (Tablo 10)'), clsSelect(st, onChange));
    add(t('Yalıtım malzemesi km (Tablo 11)'), h('select', { 'data-yk': 'kmKey', onchange: (e) => { st.kmKey = e.target.value; persist(); build(); onChange(); } },
      ...KM_TABLE.map((k) => h('option', { value: k.key, selected: st.kmKey === k.key }, `${k.label} — km = ${fmtN(k.km, 2)}`)),
      h('option', { value: 'user', selected: st.kmKey === 'user' }, t('Diğer — üretici değeri (kullanıcı girdisi)'))));
    if (st.kmKey === 'user') add(t('km (üretici verisi)'), numInput(st, 'km', { step: '0.01', min: '0', max: '1' }, onChange));
    add('kc', h('select', { 'data-yk': 'kcMode', onchange: (e) => { st.kcMode = e.target.value; persist(); build(); onChange(); } },
      h('option', { value: 'table', selected: st.kcMode !== 'user' }, t('Basit yaklaşım — iniş sayısına göre (Tablo 12)')),
      h('option', { value: 'user', selected: st.kcMode === 'user' }, t('Kullanıcı girdisi (ör. Ek C ayrıntılı hesap)'))));
    if (st.kcMode === 'user') add(t('kc (kullanıcı girdisi)'), numInput(st, 'kc', { step: '0.01', min: '0', max: '1' }, onChange));
    else add(t('İniş iletkeni sayısı n'), numInput(st, 'nDown', { step: '1', min: '1' }, onChange), t('1: yalnız yalıtılmış YKS; 2: 0,66; ≥ 3: 0,44'));
    add(t('l — iletken boyunca en yakın eşpotansiyel bağlantı noktasına uzunluk [m]'), numInput(st, 'l', { min: '0' }, onChange), t('Basit yaklaşımda iniş iletkeni boyunca düşey uzunluk (6.3.2)'));
    add(t('Mevcut uzaklık d [m] (isteğe bağlı)'), numInput(st, 'dist', { min: '0' }, onChange));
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
  if (st.kcMode !== 'user' && Math.round(num(st.nDown)) === 1) out.push(h('div', { style: 'color:var(--warn)' }, t('⚠ kc = 1 (tek iniş) Tablo 12\'de yalnız yalıtılmış YKS için verilmiştir')));
  if (st.kcMode !== 'user') out.push(h('div', { class: 'muted' }, t('Tablo 12 notu: değerler B tipi topraklama düzenlerinde; A tipinde yalnız komşu elektrot dirençleri en çok 2 kat farklıysa geçerlidir, aksi halde kc = 1 alınır.')));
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
    f.append(h('h2', {}, t('Ayırma mesafesi (YKAYIRMA) — IEC 62305-3 6.3')), sepForm(st, upd), out,
      h('p', { class: 'note' }, SEP_NOTE),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
    upd();
  });
}
const SEP_NOTE = t('Ayırma mesafesi, yakalama ucu/iletkeni veya iniş iletkeni ile yapıdaki metal tesisat ve elektrik/iletişim hatları arasında tehlikeli atlamayı önlemek için korunması gereken en küçük uzaklıktır. ')
  + t('ki Tablo 10, km Tablo 11 (hava 1; beton, tuğla, ahşap 0,5; seri farklı malzemelerde küçük değer), kc basit yaklaşımda Tablo 12; diğer düzenlerde (Ek C) kc kullanıcı girdisidir. ')
  + t('Metal çerçeveli veya donatısı sürekli betonarme yapılarda ayırma mesafesi gerekmez (6.3.1).');

// =====================================================================================
// YKMETRAJ ve genel metraja katkı
// =====================================================================================
// (proje verisine dokunmadan okur: yıldırım hesabı hiç açılmamış projede ext.lightning oluşturulmaz)
registerBoqSection((doc, ctx) => { const H = getHost(), P = ctx?.project || H?.project?.(); return lpsBoq(doc, { toM: H?.unitMm ? H.unitMm() / 1000 : 1, defaultL: P?.ext?.[KEY]?.Hb ?? '' }); });
registerCommand(['YKMETRAJ', 'LPSBOQ'], 'lps_boq');
registerAction('lps_boq', () => boqDialog());
function boqDialog() {
  const H = getHost(), { h } = H;
  const st = state();
  const b = lpsBoq(H.modelDoc || H.doc, { toM: toM(), defaultL: st.Hb });
  return openWide((f, resolve, close) => {
    const body = h('tbody');
    for (const r of b.rows) body.append(h('tr', {}, h('td', {}, r.item), h('td', { class: 'n' }, r.qty.toLocaleString(numLocale(), { maximumFractionDigits: 1 })), h('td', {}, r.unit), h('td', { class: 'muted' }, r.note || '')));
    if (!b.rows.length) body.append(h('tr', {}, h('td', { colspan: '4', class: 'muted' }, t('Çizimde yakalama çubuğu, iniş iletkeni veya YK-ILETKEN katmanında iletken yok'))));
    f.append(h('h2', {}, t('Yıldırımdan korunma metrajı (YKMETRAJ)')),
      h('table', { class: 'count-table', 'data-yk': 'boq' }, h('thead', {}, h('tr', {}, ...[t('Kalem'), t('Miktar'), t('Birim'), t('Not')].map((t) => h('th', {}, t)))), body),
      ...b.notes.map((n) => h('p', { class: 'note' }, n)),
      h('p', { class: 'note' }, t('Bu satırlar genel "Metraj / keşif özeti" penceresinde de yer alır.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => H.saveBlob('yildirim_metraj.csv', boqCsv(b), 'text/csv', [{ name: 'CSV', extensions: ['csv'] }]) }, 'CSV (Excel)'),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  });
}

// =====================================================================================
// Hesap sekmesi
// =====================================================================================
registerCalc({
  key: 'lightning',
  label: t('Yıldırımdan korunma (IEC 62305-3)'),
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
        rr.push(h('div', {}, t('Eşit yükseklikte iki uç için en büyük aralık d = 2r = {spacing} m', { spacing: fmt(maxSpacing(c.R, hh), 3) })));
      }
      if (d > 0) {
        const p = sphereSag(c.R, d);
        rr.push(h('div', {}, `p = R − √(R² − (d/2)²) = ${c.R} − √(${c.R}² − ${fmt(d / 2, 3)}²) = `, h('b', {}, isFinite(p) ? `${fmt(p, 3)} m` : '∞ (d/2 > R)'),
          hh > 0 ? h('span', {}, `  → h = ${fmt(hh, 2)} m `, okSpan(p <= hh, t('p ≤ h UYGUN'), t('p > h UYGUN DEĞİL'))) : ''));
      }
      if (!rr.length) rr.push(h('div', { class: 'muted' }, t('Çubuk yüksekliği h ve/veya uç aralığı d girin')));
      rodOut.replaceChildren(...rr);
      const req = downConductorCount(P, c.d);
      downOut.replaceChildren(req ? h('div', {}, `n = max(2, ⌈P/d⌉) = max(2, ⌈${fmt(P, 2)} / ${c.d}⌉) = `, h('b', {}, String(req.n)), t(' · gerçek aralık {spacing} m', { spacing: fmt(req.spacing, 2) })) : h('div', { class: 'muted' }, t('Çevre P girin')));
      sepOut.replaceChildren(...sepResultNodes(st));
    };
    const g1 = h('div', { class: 'prop-grid', style: 'grid-template-columns:' + NARROW + ';margin-top:6px' },
      h('label', {}, t('YKS sınıfı (proje girdisi)')), clsSelect(st, upd));
    const sec = (t) => h('div', { style: 'margin-top:10px;font-weight:700;font-size:12px' }, t);
    const g2 = h('div', { class: 'prop-grid', style: 'grid-template-columns:' + NARROW },
      h('label', {}, t('Uç yüksekliği h [m] (referans düzleminden)')), numInput(st, 'hCalc', { min: '0' }, upd),
      h('label', {}, t('Uç aralığı d [m]')), numInput(st, 'dCalc', { min: '0', placeholder: t('isteğe bağlı') }, upd));
    const g3 = h('div', { class: 'prop-grid', style: 'grid-template-columns:' + NARROW },
      h('label', {}, t('Yapı çevresi P [m]')), numInput(st, 'Pcalc', { min: '0', placeholder: t('proje girdisi') }, upd));
    const btns = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px;margin-top:8px' },
      ...[['YK', t('Yıldırım komutları (YK)')], ['YKPLAN', t('Plan analizi')], ['YKKESIT', tc('görünüş', 'Kesit')], ['YKAG', t('Ağ denetimi')], ['YKINIS', t('İnişler')], ['YKMETRAJ', t('Metraj')]]
        .map(([cmd, l]) => h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run(cmd) }, l)));
    const wrap = h('div', {}, g1, tbl, h('p', { class: 'note' }, t(SRC_NOTE)),
      sec(t('Yuvarlanan küre — çubuk koruma yarıçapı ve sehim')), g2, rodOut,
      sec(t('İniş iletkenleri (Tablo 4, 5.3.3)')), g3, downOut,
      sec(t('Ayırma mesafesi (6.3) — ki yukarıdaki YKS sınıfından (Tablo 10)')), sepForm(st, upd, { withClass: false, cols: NARROW }), sepOut,
      checkbox(!!st.report, t('Elektrik hesap raporuna ekle (3A. Ek hesaplar)'), (v) => { st.report = v; persist(); }),
      btns,
      h('p', { class: 'note' }, t(LIMITS)));
    upd();
    return wrap;
  },
});
const LIMITS = N_('Kapsam dışı: koruma açısı yöntemi (Şekil 1 grafiği sayısallaştırılmadı — yuvarlanan küre ve ağ yöntemi kullanın), yalıtılmış YKS iniş kuralları (IEC 62305-2 risk analizi: YILDIRIMRISK), Ek C ayrıntılı kc hesabı (kc kullanıcı girdisi), topraklama düzeni (A/B tipi) boyutlandırması, malzeme kesitleri (Tablo 6) ve iç YKS (eşpotansiyel bağlama, SPD).');

// =====================================================================================
// Elektrik hesap raporu
// =====================================================================================
const OKC = '0.05 0.5 0.2', BADC = '0.78 0.1 0.1', UNKC = '0.55 0.4 0.05';
registerReportSection((D, ctx = {}) => {
  const H = getHost();
  const st = H?.project?.()?.ext?.[KEY];
  if (!st?.report) return;
  const f = ctx.f || ((v, d = 2) => (v == null || v === '' || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d })));
  const c = lpsClass(st.cls) || LPS.III;
  D.heading(tOut('Yıldırımdan korunma — dış YKS (IEC 62305-3:2010)'), 2);
  D.kv([
    [tOut('YKS sınıfı'), tOut('{cls} (proje girdisi; IEC 62305-2 risk değerlendirmesine göre)', { cls: st.cls })],
    [tOut('Yuvarlanan küre yarıçapı R'), tOut('{R} m (Tablo 2)', { R: c.R })],
    [tOut('En büyük göz boyutu'), tOut('{w} × {w} m (Tablo 2)', { w: c.w })],
    [tOut('İniş iletkenleri arası tipik uzaklık'), tOut('{d} m (Tablo 4); yalıtılmamış YKS\'de en az 2 iniş (5.3.3)', { d: c.d })],
    ...(() => { const ro = riskOf(st); return ro ? [[tOut('IEC 62305-2 risk analizi'), tOut('R1 = {R1} 1/yıl; {result} (YILDIRIMRISK)', { R1: fmtE(ro.R1, 2, true), result: !ro.achieved ? tOut('YKS {cls} ile bile R1 > RT: ek önlem gerekir (YILDIRIMRISK)', { cls: ro.cls }) : ro.required ? tOut('önerilen YKS {cls}', { cls: ro.cls }) : tOut('YKS gerekmez') })]] : []; })(),
  ], 8.5, 52);
  const L = st.last || {}, stale = lpsStale(st, H.modelDoc || H.doc);
  const unk = (k) => D.para(lpsStaleText(stale[k], tOut), 8.5, { bold: true, color: UNKC, gap: 1 }); // girdisi değişmiş olumlu sonuç yazılmaz
  if (L.plan) {
    const p = L.plan;
    D.para(tOut('Yuvarlanan küre — plan (YKS {cls}, R = {R} m)', { cls: p.cls, R: p.R }), 9, { bold: true, gap: 0.6 });
    D.para(tnOut('{n} yakalama çubuğu ({heights}), {ref}r = √(2Rh − h²). Komşu uç çifti {pairs}, p = R − √(R² − (d/2)²) > h olan {pairsBad}. ', p.nRods, { heights: p.heights || '—', ref: p.refZ != null ? tOut('çatı referans düzlemi +{refZ} m, ', { refZ: f(p.refZ, 2) }) : '', pairs: p.pairs, pairsBad: p.pairsBad })
      + tOut('Çatı {roofArea} m², korunmayan {area} m² (%{pct}).', { roofArea: f(p.roofArea, 1), area: f(p.area, 2), pct: f(p.ratio * 100, 2) }), 8.5, { gap: 0.6 });
    if (stale.plan) unk('plan'); else D.para(p.protected ? tOut('Çatı referans düzlemi yuvarlanan küreye karşı korunuyor.') : tOut('Çatıda korunmayan alan var.'), 8.5, { bold: true, color: p.protected ? OKC : BADC, gap: 1 });
  }
  if (L.section) {
    const s = L.section;
    D.para(tOut('Yuvarlanan küre — kesit (YKS {cls}, R = {R} m)', { cls: s.cls, R: s.R }), 9, { bold: true, gap: 0.6 });
    D.para(tOut('Profil yüksekliği {height} m; köprü yayı {bridges}, yakalama düzenine değme {nLps}, yapıya değme {nStruct}.', { height: f(s.height, 2), bridges: s.bridges, nLps: s.nLps, nStruct: s.nStruct }), 8.5, { gap: 0.6 });
    if (stale.section) unk('section'); else D.para(s.protected ? tOut('Kesitte küre yapıya değmiyor.') : tnOut('Kesitte küre yapıya {n} yerde değiyor.', s.nStruct), 8.5, { bold: true, color: s.protected ? OKC : BADC, gap: 1 });
  }
  if (L.mesh) {
    const m = L.mesh;
    D.para(tOut('Ağ (göz) yöntemi (YKS {cls}, w = {w} × {w} m)', { cls: m.cls, w: m.w }), 9, { bold: true, gap: 0.6 });
    D.para(tnOut('{n} göz, en büyük {maxA} × {maxB} m; sınırı aşan {bad}; ağ dışı çatı {uncovered} m² / {roofArea} m²; kenar örtüsü %{edge}{edgeNote}.', m.cells, { maxA: f(m.maxA, 2), maxB: f(m.maxB, 2), bad: m.bad, uncovered: f(m.uncovered, 2), roofArea: f(m.roofArea, 1), edge: f(m.edgeRatio * 100, 1), edgeNote: m.edgeAsCond ? tOut(" (çatı kenarı çevre iletkeni sayıldı)") : "" }), 8.5, { gap: 0.6 });
    if (stale.mesh) unk('mesh'); else D.para(m.pass ? tOut('Ağ yöntemi koşulu sağlanıyor.') : tOut('Ağ yöntemi koşulu sağlanmıyor.'), 8.5, { bold: true, color: m.pass ? OKC : BADC, gap: 1 });
  }
  if (L.down) {
    const d = L.down;
    D.para(tOut('İniş iletkenleri (YKS {cls})', { cls: d.cls }), 9, { bold: true, gap: 0.6 });
    D.para(tOut('Çevre P = {P} m, d = {d} m → n = max(2; P/d yukarı yuvarlanır) = {nReq}; yerleştirilen {n} ({mode}), en büyük aralık {maxGap} m{height}.', { P: f(d.P, 2), d: d.d, nReq: d.nReq, n: d.n, mode: d.mode === 'corner' ? tOut('köşeler + ara inişler') : tOut('eşit aralık'), maxGap: f(d.maxGap, 2), height: d.Hb ? tOut(', iniş boyu {Hb} m', { Hb: f(d.Hb, 2) }) : '' }), 8.5, { gap: 1 });
    if (stale.down) unk('down');
  }
  const r = separationDistance(sepInputs(st));
  if (r.ok) {
    D.para(tOut('Ayırma mesafesi (6.3, Denk. 4)'), 9, { bold: true, gap: 0.6 });
    D.para(tOut('s = ki·(kc/km)·l = {ki}·({kc}/{km})·{l} = {s} m (ki Tablo 10, km {kmSrc}, kc {kcSrc})', { ki: f(r.ki, 2), kc: f(r.kc, 2), km: f(r.km, 2), l: f(r.l, 2), s: f(r.s, 3), kmSrc: st.kmKey === 'user' ? tOut('üretici verisi') : tOut('Tablo 11'), kcSrc: st.kcMode === 'user' ? tOut('kullanıcı girdisi') : tOut('Tablo 12, n = {n}', { n: Math.round(num(st.nDown)) }) })
      + (r.pass != null ? tOut('; mevcut d = {dist} m — {result}', { dist: f(r.dist, 3), result: r.pass ? tOut('uygun') : tOut('UYGUN DEĞİL') }) : ''), 8.5, { gap: 1, color: r.pass === false ? BADC : null });
  }
  if (!r.ok && !(st.dist === '' || st.dist == null)) D.para(tOut('Yıldırımdan korunma: ayırma mesafesi hesaplanamadı — {v}', { v: r.errors.map((e) => toOut(e)).join('; ') }), 8.5, { gap: 1, color: BADC });
  // uygunsuzluklar (plan, kesit, ağ, iniş, ayırma — eski sıra ve metin): bulgu şemasıyla (src/rules/calcfind.js)
  for (const x of lpsFindings(st, r, { f, report: true, stale })) reportFinding(ctx, x); // izsiz eski kayıt da denetlenemeyen koşuldur
  const b = lpsBoq(H.modelDoc || H.doc, { toM: toM(), defaultL: st.Hb });
  if (b.rows.length) D.table([{ t: tOut('Metraj kalemi'), w: 60 }, { t: tOut('Miktar'), w: 15, align: 'right' }, { t: tOut('Birim'), w: 10 }, { t: tOut('Not'), w: 15 }], b.rows.map((x) => [x.item, f(x.qty, 1), x.unit, x.note || '']), { pt: 7.5 });
  D.para(tOut('Kabuller: tüm uçlar düz çatı referans düzleminde; yükseklikler bu düzlemden. ') + tOut(LIMITS), 7.6, { color: '0.3 0.3 0.35' });
});
