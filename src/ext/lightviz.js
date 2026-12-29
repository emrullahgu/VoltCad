// Aydınlatma görselleştirme (Dalga 2d-L6): LVK polar / kartezyen ışık dağılım eğrisi ve koni diyagramı (SVG + çizim),
// hesap ızgarasının sahte renk gösterimi (2B: gerçek renkli SOLID hücreleri ya da IMAGE; 3B: çalışma düzlemi ve duvarlar,
// köşe renkli ağ) ve lejant, 3B görünümde fotometrik katı, iyileştirilmiş eş aydınlık eğrileri (yumuşatma, eğri üstü
// etiket, Ē ve 0,6·Ē düzeyleri). Hesap kodu: src/light/falsecolor.js, src/light/photometry-plot.js, src/light/isolux.js.
// Izgara sonucu FOTOMETRİ "Hesapla" ile yayınlanır (ext-api registerLightResultHook); son sonuç proje verisinde
// (extData 'lightviz', sıkıştırılmış) saklanır. Ayrıntı: docs/features/lightviz.md
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerView3DAddon, registerLightResultHook, getHost, extData,
} from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import { typesFromLibrary, parsePhotometryEx } from '../light/phfile.js';
import { prepareScene, illuminanceAt, measureSpec, evalGrid } from '../light/illum.js';
import { gridField, isolines, parseLevels } from '../photometry.js';
import {
  PALETTES, PALETTE_LABELS, makeScale, rangeOf, legendSvg, legendEntities, falseColorSolids, falseColorImage, rasterRGBA, encodePng, toBase64,
  fieldMesh, wallSurfaces, evalSurface, surfaceMesh, packField, unpackField, fmtVal,
} from '../light/falsecolor.js';
import {
  polarData, cartesianData, polarSvg, cartesianSvg, polarEntities, cartesianEntities, coneDiagram, coneSvg, unitFactor,
  photometricSolid, solidColors, placeSolid, parsePairs, pairLabel,
} from '../light/photometry-plot.js';
import { autoLevels, contourEntities } from '../light/isolux.js';
import { rotate } from '../geometry.js';
import { transformEntity } from '../document.js';
import { replacedNote, resultKey, writeResults } from '../written.js';
import { linePath } from '../editor.js';
import { t, tn, tc, tOut, parseNum } from '../i18n.js';
import { todayIso, pctUi } from '../i18nout.js';
/** fmtVal arayüz metninde: arayüz dilinin ondalık ayırıcısı (lejant / çizim etiketleri çıktı dilinde kalır) */
const UI = Object.freeze({ ui: true });

const KEY = 'lightviz';
const L_LVK = 'E-AYD-LVK', L_RENK = 'E-AYD-RENK', L_ISO = 'E-AYD-IZOLUKS';
/** Başlangıç değerleri (gösterim tercihleri; hesap kabulü değildir) */
const DEFAULTS = {
  palette: 'viridis', mode: 'linear', steps: 0, min: '', max: '', out2d: 'solid', legend: true, k: 4, opacity: 0.75,
  show3d: true, walls: false, wallH: '', solids: false, solidSize: 0.5,
  lvkUnit: 'cdklm', lvkKind: 'polar', lvkPairs: '0-180; 90-270', lvkSize: 2, lvkType: '', coneH: '1; 2; 3; 4; 5',
  isoLevels: '', isoAuto: true, isoRatio: 0.6, isoSmooth: 2, isoLabels: true, isoColor: true, isoTextH: 0.1, isoSpacing: '', isoFine: true,
};

function store() {
  const s = extData(KEY, { settings: {}, last: null });
  s.settings = s.settings || {};
  for (const [k, v] of Object.entries(DEFAULTS)) if (!(k in s.settings)) s.settings[k] = v;
  return s;
}
registerExtBlank(KEY, store);
const save = () => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } };
const num = (v, d) => { const x = parseNum(String(v ?? '')); return String(v ?? '').trim() !== '' && Number.isFinite(x) ? x : d; };

// ---------------------------------------------------------------- son hesap sonucu

let current = null; // {res, packed}
/** Fotometri tipleri (FOTOMETRİ proje verisi; yoksa boş) */
function phLibrary() { const p = getHost()?.project?.(); return typesFromLibrary(p?.ext?.photometry || {}); }

registerLightResultHook((res) => {
  if (!res?.field) return;
  const s = store();
  let packed = null;
  try {
    packed = {
      source: res.source || '', name: res.name || '', measure: res.measure || 'Eh', mSpec: res.mSpec || null, date: todayIso(),
      stats: { Emin: res.stats.Emin, Eavg: res.stats.Eavg, Emax: res.stats.Emax, U0: res.stats.U0, g2: res.stats.g2 },
      toM: res.toM, wp: res.wp, ua: res.ua || 0, MF: res.MF, ring: [...(res.ring || [])], spacing: res.spacing,
      field: packField(res.field),
      insts: (res.instances || []).map((i) => ({ x: i.x, y: i.y, z: i.z, rotZ: i.rotZ || 0, tilt: i.tilt || 0, roll: i.roll || 0, s: i.s || 1, fluxScale: i.fluxScale ?? 1, typeId: i.typeId })),
    };
    s.last = packed;
  } catch (err) { console.warn('lightviz: sonuç saklanamadı', err); }
  current = { res: { ...res, stats: { ...res.stats } }, packed };
  save();
  refresh3D();
});

/** Geçerli sonuç: bellekteki (aynı proje kaydıysa) ya da proje verisinden yeniden kurulan */
function result() {
  const s = store();
  if (!s.last) return null;
  if (current && current.packed === s.last) return current.res;
  const L = s.last;
  const field = unpackField(L.field);
  let scene = null;
  try {
    const { types } = phLibrary();
    const insts = (L.insts || []).filter((i) => types.some((t) => t.id === i.typeId));
    if (insts.length) scene = prepareScene(insts, types, { MF: L.MF || 1 });
  } catch (err) { console.warn('lightviz: sahne kurulamadı', err); }
  current = { res: { ...L, field, scene, instances: L.insts }, packed: L };
  return current.res;
}

function needResult(app) {
  let r = null;
  try { r = result(); } catch (err) { app?.message?.(t('Saklanan hesap sonucu okunamadı: {message}', { message: err.message }), true); return null; }
  if (!r) app?.message?.(t('Önce FOTOMETRİ ile bir aydınlık düzeyi ızgarası hesaplayın (“Hesapla”) — görselleştirme son sonucu kullanır'), true);
  return r;
}

function scaleOf(res, st, extra = {}) {
  const vals = res.field.values;
  const auto = rangeOf(Array.from(vals).filter((v, i) => res.field.mask[i]), { mode: st.mode });
  return makeScale({ min: num(st.min, auto.min), max: num(st.max, auto.max), mode: st.mode, steps: Math.round(num(st.steps, 0)), palette: st.palette, ...extra });
}
/** Hesap çerçevesi → çizim: rotate(ua) */
const toDrawing = (ents, ua) => { if (ua) { const m = rotate(ua); for (const e of ents) transformEntity(e, m); } return ents; };
const bbox = (field) => [field.ox - field.sx / 2, field.oy - field.sy / 2, field.ox + field.sx * (field.nx - 0.5), field.oy + field.sy * (field.ny - 0.5)];
const unitLabel = (res) => `${res.mSpec?.label || res.measure || 'E'} [lx]`;

// ---------------------------------------------------------------- SAHTERENK

registerCommand(['SAHTERENK', 'SAHTE_RENK', 'FALSECOLOR', 'RENKHARITA', 'RENKHARİTA'], 'falsecolor');
registerAction('falsecolor', (ed, app) => {
  if (app.inLayout) { app.message(t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  const res = needResult(app);
  if (!res) return;
  falseColorDialog(res);
});
registerMenuItem({ label: t('Sahte renk (aydınlık düzeyi) — 2B / 3B + lejant…'), kbd: 'SAHTERENK', run: () => getHost().editor.run('falsecolor') });

function falseColorDialog(res) {
  const H = getHost(), { h, fmt } = H;
  const S = store(), st = S.settings;
  H.openDlg((f, resolve, close) => {
    const prev = h('div', { class: 'row', style: 'align-items:flex-start;gap:12px;flex-wrap:wrap' });
    const info = h('div', { class: 'result' });
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 240px 1fr' });
    const add = (l, el) => g.append(h('label', {}, l), el);
    const sel = (k, opts) => h('select', { onchange: (e) => { st[k] = e.target.value; upd(); } }, ...opts.map(([v, l]) => h('option', { value: v, selected: String(st[k]) === String(v) }, l)));
    const inp = (k, a = {}) => h('input', { value: String(st[k] ?? ''), style: 'width:110px', ...a, oninput: (e) => { st[k] = e.target.value; upd(); } });
    const chk = (k) => h('input', { type: 'checkbox', checked: !!st[k], onchange: (e) => { st[k] = e.target.checked; upd(); } });
    add(tc('renk', 'Palet'), sel('palette', Object.keys(PALETTES).map((k) => [k, PALETTE_LABELS[k] || k])));
    add(t('Ölçek'), sel('mode', [['linear', t('Doğrusal')], ['log', t('Logaritmik')]]));
    add(t('Kademe sayısı (0: sürekli)'), inp('steps', { type: 'number', min: '0', max: '40', step: '1' }));
    add(t('Ölçek alt / üst [lx] (boş: otomatik)'), h('span', {}, inp('min', { placeholder: t('otomatik') }), ' … ', inp('max', { placeholder: t('otomatik') })));
    add(t('2B çıktı'), sel('out2d', [['solid', t('SOLID hücreleri (gerçek renk, DXF’e yazılır)')], ['image', t('Raster resim (IMAGE, yalnız .vcad)')], ['none', t('Yok')]]));
    add(t('Raster çözünürlüğü (hücre başına piksel)'), inp('k', { type: 'number', min: '1', max: '16', step: '1' }));
    add(t('Raster saydamlığı (0…1 örtücülük)'), inp('opacity', { type: 'number', min: '0.05', max: '1', step: '0.05' }));
    add(t('Lejant (değer ölçeği) çiz'), chk('legend'));
    add(t('3B görünümde çalışma düzlemi'), chk('show3d'));
    add(t('3B görünümde duvarlar (En, içe bakan)'), chk('walls'));
    add(t('Duvar yüksekliği [m] (boş: en yüksek armatür)'), inp('wallH', { placeholder: t('otomatik') }));
    function upd() {
      try {
        const Sc = scaleOf(res, st);
        const r = rasterRGBA(res.field, Sc, { k: Math.max(1, Math.min(4, Math.round(400 / Math.max(res.field.nx, res.field.ny)))) });
        const url = 'data:image/png;base64,' + toBase64(encodePng(r.w, r.h, r.data));
        const wPx = Math.round(Math.min(360, 300 * (r.w / r.h), Math.max(160, r.w)));
        prev.replaceChildren(
          h('img', { src: url, alt: t('sahte renk önizleme'), style: `width:${wPx}px;height:auto;border:1px solid #888;background:#fff` }),
          h('div', { html: legendSvg(Sc, { title: unitLabel(res) }) }));
        const s = res.stats;
        info.replaceChildren(
          h('div', {}, tn('{name} — {source} · {nx}×{n} düğüm · {unit}', res.field.ny, { name: res.name || t('Alan'), source: res.source || '', nx: res.field.nx, unit: unitLabel(res) })),
          h('div', {}, t('Emin {Emin} · Eort {Eavg} · Emax {Emax} lx · Uo {U0} · ölçek {min}…{max} ({mode}{steps})', { Emin: fmt(s.Emin, 1), Eavg: fmt(s.Eavg, 1), Emax: fmt(s.Emax, 1), U0: fmt(s.U0, 2), min: fmtVal(Sc.min, UI), max: fmtVal(Sc.max, UI), mode: Sc.mode === 'log' ? 'log' : t('doğrusal'), steps: Sc.steps ? tn(', {n} kademe', Sc.steps) : '' })));
        if (Sc.note) info.append(h('div', { class: 'bad' }, Sc.note));
      } catch (err) { info.replaceChildren(h('div', { class: 'bad' }, err.message)); }
    }
    const write = () => {
      try {
        const Sc = scaleOf(res, st);
        const doc = H.doc, th = 0.12 / res.toM;
        let ents = [];
        if (st.out2d === 'solid') ents = falseColorSolids(res.field, Sc, { layer: L_RENK });
        else if (st.out2d === 'image') ents = [falseColorImage(res.field, Sc, { layer: L_RENK, k: Math.max(1, Math.min(16, Math.round(num(st.k, 4)))), opacity: Math.min(1, Math.max(0.05, num(st.opacity, 0.75))), name: tOut('sahte renk {name}', { name: res.name || '' }) })];
        if (st.legend) {
          const [, y0, x1, y1] = bbox(res.field);
          const hgt = Math.max(y1 - y0, 2 / res.toM) * 0.8;
          ents.push(...legendEntities(Sc, { at: [x1 + 0.4 / res.toM, y0], width: 0.3 / res.toM, height: hgt, textHeight: th, title: unitLabel(res), layer: L_RENK }));
        }
        if (!ents.length) { H.toast(t('Yazılacak 2B nesne yok (2B çıktı: Yok, lejant kapalı)')); save(); refresh3D(); return; }
        toDrawing(ents, res.ua);
        if (!doc.layers.has(L_RENK)) doc.addLayer(L_RENK, '#808080');
        const { ids, removed } = writeResults(doc, t('Sahte renk: {name}', { name: res.name || '' }), [{ keys: vizKeys('renk', res), ents }]);
        // dolgu hücreleri altta kalsın (değer yazıları ve eğriler okunur)
        const back = ids.filter((id) => { const e = doc.items.get(id)?.e; return e?.type === 'SOLID' || e?.type === 'IMAGE'; });
        if (back.length) doc.reorder(back, 'back');
        H.renderLayers();
        save(); refresh3D();
        H.toast(tn('Sahte renk: {n} nesne {L_RENK} katmanına yazıldı{note}', ents.length, { L_RENK, note: Sc.note ? ` (${Sc.note})` : '' }) + replacedNote(removed));
        resolve(true); close();
      } catch (err) { H.toast(err.message, true); }
    };
    f.append(h('h2', {}, t('Sahte renk — aydınlık düzeyi dağılımı')), info, prev, g,
      h('p', { class: 'note' }, t('Renkler son FOTOMETRİ ızgarasından (hesap noktası değerleri) üretilir; SOLID hücreleri hücre merkezli ızgara hücreleridir, aynı renkli komşu hücreler birleştirilir (sürekli ölçekte 64 renk kademesi). Raster resim değerleri düğümler arasında çift doğrusal enterpole eder ve DXF’e yazılmaz. 3B gösterim (çalışma düzlemi, duvarlar) 3B görünüm açıkken güncellenir; duvarlar yalnız doğrudan bileşen ve içe bakan yüzey normaliyle hesaplanır.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { save(); refresh3D(); resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn', type: 'button', onclick: () => { save(); refresh3D(); H.toast(t('3B gösterim güncellendi (3B görünüm açıksa)')); } }, t('3B’yi güncelle')),
        h('button', { class: 'btn primary', type: 'button', onclick: write }, t('Çizime yaz'))));
    upd();
  });
}

// ---------------------------------------------------------------- IZOLUKS

registerCommand(['IZOLUKS', 'İZOLÜKS', 'ISOLUX', 'ESAYDINLIK', 'EŞAYDINLIK'], 'isolux');
registerAction('isolux', (ed, app) => {
  if (app.inLayout) { app.message(t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  const res = needResult(app);
  if (!res) return;
  isoluxDialog(res);
});
registerMenuItem({ label: t('Eş aydınlık eğrileri (yumuşatılmış, etiketli)…'), kbd: 'IZOLUKS', run: () => getHost().editor.run('isolux') });

/** Çizimdeki eski çıktıyı bulan anahtar: aynı alan + ölçü + çalışma düzlemi; alanı bilinmiyorsa ad (iki oda aynı adı taşıyabilir) */
const vizKeys = (kind, res) => (res.ring?.length ? [resultKey(kind, [...res.ring].map((v) => +(v * res.toM).toFixed(4)), res.measure || 'Eh', res.wp)] : res.name ? [resultKey(kind, res.name)] : []);

/** Eğri ağı: sahne varsa yarım aralıklı ayrı ağ, yoksa ızgaranın kendisi */
function contourMesh(res, fine) {
  if (fine && res.scene && res.ring?.length >= 6 && res.spacing > 0) {
    try { return evalGrid(gridField(res.ring, res.spacing / 2, { maxNodes: 120000 }), res.scene, { toM: res.toM, z: res.wp, measure: res.mSpec || res.measure || 'Eh' }); } catch { /* ızgaraya dön */ }
  }
  return res.field;
}

function isoluxDialog(res) {
  const H = getHost(), { h } = H;
  const S = store(), st = S.settings;
  H.openDlg((f, resolve, close) => {
    const out = h('div', { class: 'result' });
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 260px 1fr' });
    const add = (l, el) => g.append(h('label', {}, l), el);
    const inp = (k, a = {}) => h('input', { value: String(st[k] ?? ''), style: 'width:140px', ...a, oninput: (e) => { st[k] = e.target.value; upd(); } });
    const chk = (k) => h('input', { type: 'checkbox', checked: !!st[k], onchange: (e) => { st[k] = e.target.checked; upd(); } });
    add(t('Düzeyler [lx] (boş: otomatik)'), inp('isoLevels', { placeholder: t('ör. 100; 200; 300; 500'), style: 'width:220px' }));
    add(t('Otomatik düzeylere Ē ve oran·Ē ekle'), chk('isoAuto'));
    add(t('Düzgünlük oranı (oran·Ē çizgisi)'), inp('isoRatio', { type: 'number', min: '0', max: '1', step: '0.05' }));
    add(t('Yumuşatma (Chaikin tekrar sayısı 0…4)'), inp('isoSmooth', { type: 'number', min: '0', max: '4', step: '1' }));
    add(t('Eğri üstü etiketler'), chk('isoLabels'));
    add(t('Etiket aralığı [m] (boş: 40 × yazı yüksekliği)'), inp('isoSpacing', { placeholder: t('otomatik') }));
    add(t('Yazı yüksekliği [m]'), inp('isoTextH', { type: 'number', min: '0', step: '0.01' }));
    add(t('Düzeye göre renk (sahte renk paleti)'), chk('isoColor'));
    add(t('İnce ağda yeniden değerlendir (yarım aralık)'), chk('isoFine'));
    let levels = [];
    function upd() {
      try {
        const s = res.stats;
        const user = parseLevels(st.isoLevels);
        if (!user.length && String(st.isoLevels || '').trim()) throw new Error(t('Düzeyler okunamadı (ör. 100; 200; 300)'));
        levels = user.length ? user.map((level) => ({ level, kind: Math.abs(level - s.Eavg) < 1e-9 ? 'avg' : 'nice' }))
          : autoLevels(s, { withAvg: !!st.isoAuto, ratio: num(st.isoRatio, 0.6) });
        out.replaceChildren(h('div', {}, `Emin ${fmtVal(s.Emin, UI)} · Eort ${fmtVal(s.Eavg, UI)} · Emax ${fmtVal(s.Emax, UI)} lx`),
          h('div', {}, levels.length ? t('Düzeyler: {levels} lx', { levels: levels.map((l) => `${fmtVal(l.level, UI)}${l.kind === 'avg' ? ' (Ē)' : l.kind === 'uni' ? ` (${fmtVal(num(st.isoRatio, 0.6), UI)}·Ē)` : ''}`).join(', ') }) : t('Aralıkta düzey yok (Emin = Emax?)')),
          res.scene ? '' : h('div', { class: 'muted' }, t('Armatür sahnesi yeniden kurulamadı — eğriler hesap ızgarasından çizilir.')));
      } catch (err) { levels = []; out.replaceChildren(h('div', { class: 'bad' }, err.message)); }
    }
    const write = () => {
      try {
        if (!levels.length) throw new Error(t('Çizilecek düzey yok'));
        const mesh = contourMesh(res, !!st.isoFine);
        const raw = isolines(mesh, levels.map((l) => l.level));
        const contours = raw.map((c, i) => ({ ...c, kind: levels[i].kind }));
        const Sc = st.isoColor ? scaleOf(res, st) : null;
        const th = Math.max(1e-6, num(st.isoTextH, 0.1)) / res.toM;
        const spc = num(st.isoSpacing, NaN);
        const ents = contourEntities(contours, {
          layer: L_ISO, textHeight: th, smooth: Math.max(0, Math.min(4, Math.round(num(st.isoSmooth, 2)))), labels: !!st.isoLabels,
          spacing: spc > 0 ? spc / res.toM : null, colorOf: Sc ? (v) => Sc.color(v) : null,
        });
        if (!ents.length) throw new Error(t('Eğri bulunamadı'));
        toDrawing(ents, res.ua);
        const doc = H.doc;
        if (!doc.layers.has(L_ISO)) doc.addLayer(L_ISO, '#ffaa00');
        const { removed } = writeResults(doc, t('Eş aydınlık eğrileri: {name}', { name: res.name || '' }), [{ keys: vizKeys('izo', res), ents }]);
        H.renderLayers(); save();
        H.toast(t('{curves}, {objects} {L_ISO} katmanına yazıldı', { curves: tn('{n} eğri', contours.reduce((s, c) => s + c.lines.length, 0)), objects: tn('{n} nesne', ents.length), L_ISO }) + replacedNote(removed));
        resolve(true); close();
      } catch (err) { H.toast(err.message, true); }
    };
    f.append(h('h2', {}, t('Eş aydınlık eğrileri — iyileştirilmiş')), out, g,
      h('p', { class: 'note' }, t('Eğriler marching squares ile bulunur, Chaikin köşe kesmesiyle yumuşatılır (uçlar korunur; görünüm iyileştirmesidir, eğri en çok yarım ağ aralığı mertebesinde kayar). Ē çizgisi 0,50 mm, oran·Ē çizgisi 0,35 mm kalınlıkta çizilir. 0,6 oranı EN 12464-1 tablolarında sık görülen Uo sınırıdır — mahal için geçerli değer standarttan doğrulanmalıdır.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { save(); resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn primary', type: 'button', onclick: write }, t('Çizime yaz'))));
    upd();
  });
}

// ---------------------------------------------------------------- LVK

registerCommand(['LVK', 'POLARLVK', 'ISIKDAGILIMI', 'IŞIKDAĞILIMI', 'LDC'], 'lvk');
registerAction('lvk', () => lvkDialog());
registerMenuItem({ label: t('Işık dağılım eğrisi (LVK: polar / kartezyen / koni)…'), kbd: 'LVK', run: () => getHost().editor.run('lvk') });

let placing = null; // {build(p) → ents, outline(p) → pts[][], label}
function decode(buf) {
  const u8 = new Uint8Array(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch { return new TextDecoder('windows-1252').decode(u8); }
}

function lvkDialog() {
  const H = getHost(), { h, fmt } = H;
  const S = store(), st = S.settings;
  let adhoc = null; // projeye eklenmeyen, yalnız önizleme için yüklenen dosya
  H.openDlg((f, resolve, close) => {
    const view = h('div', { style: 'background:#fff;border:1px solid #999;display:inline-block;max-width:100%;overflow:auto' });
    const info = h('div', { class: 'result' });
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 220px 1fr' });
    const add = (l, el) => g.append(h('label', {}, l), el);
    const typeSel = h('select', { onchange: (e) => { st.lvkType = e.target.value; upd(); } });
    const fillTypes = () => {
      const { types } = phLibrary();
      const opts = types.map((t) => h('option', { value: t.id, selected: st.lvkType === t.id }, `${t.id} — ${t.ph.info?.lumName || t.file}`));
      if (adhoc) opts.unshift(h('option', { value: '\u0000', selected: st.lvkType === '\u0000' }, t('(dosya) {file}', { file: adhoc.file })));
      typeSel.replaceChildren(...opts);
      if (!opts.length) typeSel.append(h('option', { value: '' }, t('(armatür tipi yok)')));
    };
    const fileIn = h('input', { type: 'file', accept: '.ldt,.LDT,.ies,.IES', style: 'display:none', onchange: async () => {
      const fl = fileIn.files?.[0]; if (!fl) return;
      loadAdhoc(fl.name, decode(await fl.arrayBuffer())); fileIn.value = '';
    } });
    const loadAdhoc = (name, text) => {
      try { adhoc = { id: '(dosya)', file: name, ph: parsePhotometryEx(text, name), fluxScale: 1, lampSet: 0 }; st.lvkType = '\u0000'; fillTypes(); upd(); }
      catch (err) { H.toast(`${name}: ${err.message}`, true); }
    };
    const fileBtn = h('button', { class: 'btn small', type: 'button', onclick: async () => {
      const desk = window.desktop;
      if (desk?.openFile) { const fl = await desk.openFile([{ name: t('Fotometri (EULUMDAT / IES)'), extensions: ['ldt', 'ies'] }]); if (fl) loadAdhoc(fl.name, decode(fl.data)); return; }
      fileIn.click();
    } }, t('Dosyadan önizle (.ldt / .ies)…'));
    const sel = (k, opts) => h('select', { onchange: (e) => { st[k] = e.target.value; upd(); } }, ...opts.map(([v, l]) => h('option', { value: v, selected: String(st[k]) === v }, l)));
    const inp = (k, a = {}) => h('input', { value: String(st[k] ?? ''), style: 'width:160px', ...a, oninput: (e) => { st[k] = e.target.value; upd(); } });
    add(t('Armatür tipi'), h('span', {}, typeSel, ' ', fileBtn, fileIn));
    add(t('Diyagram'), sel('lvkKind', [['polar', t('Polar (LVK)')], ['cart90', t('Kartezyen (γ ±90°)')], ['cart180', t('Kartezyen (γ ±180°)')], ['cone', t('Koni diyagramı')]]));
    add(t('Birim'), sel('lvkUnit', [['cdklm', 'cd/klm'], ['cd', t('cd (tip akısıyla)')]]));
    add(t('C düzlem çiftleri'), inp('lvkPairs', { placeholder: '0-180; 90-270' }));
    add(t('Koni yükseklikleri [m]'), inp('coneH', { placeholder: '1; 2; 3; 4; 5' }));
    add(t('Çizimdeki boyut [m] (yarıçap / genişlik)'), inp('lvkSize', { type: 'number', min: '0.01', step: 'any' }));
    let svg = '', cur = null;
    const pick = () => {
      if (st.lvkType === '\u0000' && adhoc) return adhoc;
      const { types } = phLibrary();
      return types.find((t) => t.id === st.lvkType) || types[0] || adhoc || null;
    };
    function upd() {
      try {
        const T = pick();
        if (!T) throw new Error(t('Armatür tipi yok — FOTOMETRİ diyaloğunda fotometri dosyası yükleyin ya da “Dosyadan önizle” ile bir dosya seçin'));
        const ph = T.ph, pairs = parsePairs(st.lvkPairs);
        const title = `${T.id === '(dosya)' ? '' : `${T.id} — `}${ph.info?.lumName || T.file || ''}`;
        const sub = [ph.format, T.file, ph.format === 'EULUMDAT' && Number.isFinite(ph.info?.LORL) ? `η (LORL) ${pctUi(fmt(ph.info.LORL, 1))}` : ''].filter(Boolean).join(' · ');
        if (st.lvkKind === 'cone') {
          const U = unitFactor(ph, { unit: 'cd', type: T });
          const hs = parseLevels(st.coneH); const cd = coneDiagram(ph, { heights: hs.length ? hs : [1, 2, 3, 4, 5], pairs, f: U.f });
          svg = coneSvg(cd, { title });
          cur = { T, kind: 'cone', cd, title };
          info.replaceChildren(h('div', {}, `I(0) = ${fmt(cd.I0, 0)} cd (${U.basis}) · γ½: ${cd.half.map((x) => `${x.label} ${x.gHalf == null ? '—' : fmt(x.gHalf, 1) + '°'}`).join(', ')}`), h('div', { class: 'muted' }, sub));
        } else {
          const P = st.lvkKind === 'polar' ? polarData(ph, { pairs, unit: st.lvkUnit, type: T }) : cartesianData(ph, { pairs, unit: st.lvkUnit, type: T, gMax: st.lvkKind === 'cart180' ? 180 : 90 });
          const subtitle = `${sub} · ${P.unit} (${P.basis})`;
          svg = st.lvkKind === 'polar' ? polarSvg(P, { title, subtitle }) : cartesianSvg(P, { title, subtitle });
          cur = { T, kind: st.lvkKind, P, title, lines: [`${P.unit} — ${P.basis}`, `Imax ${fmtVal(P.Imax)} ${P.unit}`, sub] };
          info.replaceChildren(h('div', {}, tn('En büyük değer {Imax} {unit} · eksen {max} ({n} halka) · {basis}', P.axis.rings.length, { Imax: fmt(P.Imax, 0), unit: P.unit, max: fmtVal(P.axis.max, UI), basis: P.basis })), h('div', { class: 'muted' }, sub));
        }
        if (pairs.ignored?.length) info.append(h('div', { class: 'bad' }, t('Okunamayan C düzlemi girdisi yok sayıldı: {ignored}{fallback}', { ignored: pairs.ignored.join('; '), fallback: pairs.fallback ? t(' — varsayılan çiftler ({pairs}) kullanılıyor', { pairs: pairs.map(pairLabel).join(', ') }) : '' })));
        view.innerHTML = svg; // SVG yalnız bu modülce üretilir; dosyadan gelen metinler xml() ile kaçışlıdır
      } catch (err) { cur = null; svg = ''; view.replaceChildren(); info.replaceChildren(h('div', { class: 'bad' }, err.message)); }
    }
    const saveSvg = async () => {
      if (!svg) return;
      const name = `LVK_${String(cur?.T?.id || 'armatur').replace(/[^\w.-]+/g, '_')}_${cur?.kind || ''}.svg`;
      try { await H.saveBlob(name, svg, 'image/svg+xml', [{ name: 'SVG', extensions: ['svg'] }]); } catch (err) { H.toast(err.message, true); }
    };
    const place = () => {
      if (!cur || cur.kind === 'cone') { H.toast(cur ? t('Koni diyagramı yalnız SVG olarak kaydedilir') : t('Önizleme yok'), true); return; }
      const toM = H.unitMm() / 1000;
      const size = Math.max(1e-6, num(st.lvkSize, 2)) / toM;
      const c = cur;
      placing = c.kind === 'polar'
        ? { label: 'LVK', build: (p) => polarEntities(c.P, { center: p, radius: size, layer: L_LVK, title: c.title, lines: c.lines }), outline: (p) => [c.P.curves[0].pts.map(([x, y]) => [p[0] + x * size, p[1] + y * size]), ...circle(p, size)] }
        : { label: 'LVK', build: (p) => cartesianEntities(c.P, { origin: p, width: size * 2, height: size * 1.2, layer: L_LVK, title: c.title, lines: c.lines }), outline: (p) => [[[p[0], p[1]], [p[0] + size * 2, p[1]], [p[0] + size * 2, p[1] + size * 1.2], [p[0], p[1] + size * 1.2], [p[0], p[1]]]] };
      save(); resolve(true); close();
      H.editor.run('lvk_place');
    };
    f.append(h('h2', {}, t('Işık dağılım eğrisi (LVK)')), g, info, view,
      h('p', { class: 'note' }, t('Polar diyagramda γ = 0° aşağıdır; çiftin ilk C düzlemi (C0, C90) sağ, ikincisi (C180, C270) sol yarıdadır. cd/klm: I·1000/Φ_lamba (mutlak IES’te dağılımdan bulunan armatür akısı). “cd”: tipin akı ölçeği ve lamba seti uygulanır, MF uygulanmaz. Koni: D = 2·h·tan γ½, E(0) = I(0)/h² (γ½: I’nın I(0)/2’ye düştüğü açı). Çizime yerleştirme E-AYD-LVK katmanına yazar (DXF ile taşınır).')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { save(); resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn', type: 'button', onclick: saveSvg }, t('SVG kaydet…')),
        h('button', { class: 'btn primary', type: 'button', onclick: place }, t('Çizime yerleştir'))));
    fillTypes(); upd();
  });
}
function circle(p, r, n = 48) { const pts = []; for (let i = 0; i <= n; i++) { const a = (2 * Math.PI * i) / n; pts.push([p[0] + r * Math.cos(a), p[1] + r * Math.sin(a)]); } return [pts]; }

registerTool('lvk_place', (ed) => ({
  prompt: t('LVK — diyagramın yerini seçin (polar: merkez, kartezyen: sol alt köşe; Enter: iptal)'),
  onPoint(p) {
    if (!placing) { ed.finishTool(t('Önce LVK komutuyla bir diyagram hazırlayın')); return; }
    const H = getHost(), doc = H.doc;
    const ents = placing.build([p[0], p[1]]);
    if (!doc.layers.has(L_LVK)) doc.addLayer(L_LVK, '#ffffff');
    doc.addEntities(t('Işık dağılım eğrisi (LVK)'), ents);
    H.renderLayers();
    placing = null;
    ed.finishTool(tn('LVK: {n} nesne {L_LVK} katmanına yazıldı', ents.length, { L_LVK }));
  },
  finish() { placing = null; ed.finishTool(t('LVK yerleştirme iptal edildi')); },
  preview(ctx, r, c) { if (placing) for (const pts of placing.outline(c)) linePath(ctx, r, pts); },
}));

// ---------------------------------------------------------------- FOTOKATI (3B fotometrik katı)

registerCommand(['FOTOKATI', 'FOTOMETRIKKATI', 'FOTOMETRİKKATI', 'PHOTOSOLID'], 'photosolid');
registerAction('photosolid', (ed, app) => {
  if (app.inLayout) { app.message(t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  const S = store(), st = S.settings;
  const res = needResult(app);
  if (!res) return;
  if (!res.scene?.length) { app.message(t('Armatür sahnesi kurulamadı (fotometri tipleri projede yok?) — FOTOMETRİ ile yeniden hesaplayın'), true); return; }
  st.solids = !st.solids; save(); refresh3D();
  app.message(tn('Fotometrik katı {state} ({n} armatür, ölçek {size} m = Imax) — 3B görünümde gösterilir', res.scene.length, { state: st.solids ? tc('etkin', 'açık') : tc('etkin', 'kapalı'), size: fmtVal(num(st.solidSize, 0.5), UI) }));
});
registerMenuItem({ label: t('Fotometrik katı (3B) aç / kapat'), kbd: 'FOTOKATI', run: () => getHost().editor.run('photosolid') });

// ---------------------------------------------------------------- 3B eklentisi

const addons = new Set();
function refresh3D() { for (const a of addons) { try { a.rebuild(); } catch (err) { console.warn('lightviz 3B', err); } } }

/** Hesap çerçevesindeki (m) nokta → 3B görünüm (çizim birimi) */
function worldXf(res) {
  const c = Math.cos(res.ua || 0), s = Math.sin(res.ua || 0), k = 1 / res.toM;
  return (x, y, z) => [(x * c - y * s) * k, (x * s + y * c) * k, z * k];
}

registerView3DAddon((v) => {
  let THREE = null, group = null, disposed = false;
  const solidCache = new Map();
  const clear = () => {
    if (!group) return;
    for (const o of group.children) { o.geometry?.dispose(); o.material?.dispose?.(); }
    group.clear();
  };
  const meshOf = (m, opacity = 1) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
    g.setAttribute('color', new THREE.BufferAttribute(m.colors, 3));
    g.setIndex(new THREE.BufferAttribute(m.indices, 1));
    return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: opacity < 1, opacity, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
  };
  const build = () => {
    if (!THREE || disposed) return;
    clear();
    const st = store().settings;
    let res = null;
    try { res = result(); } catch { res = null; }
    if (!res) { v.render(); return; }
    const W = worldXf(res);
    const Sc = scaleOf(res, st);
    if (st.show3d) {
      const k = 1 / res.toM, c = Math.cos(res.ua || 0), s = Math.sin(res.ua || 0);
      group.add(meshOf(fieldMesh(res.field, Sc, { z: res.wp * k, xf: (x, y) => [x * c - y * s, x * s + y * c] }), 0.9));
    }
    if (st.walls && res.scene?.length && res.ring?.length >= 6) {
      const zTop = num(st.wallH, Math.max(...res.scene.map((l) => l.z), 0.5));
      const ringM = res.ring.map((q) => q * res.toM);
      const sp = Math.max(0.1, (res.spacing || 0.5 / res.toM) * res.toM);
      for (const surf of wallSurfaces(ringM, { z0: 0, z1: zTop, spacing: sp })) {
        if ((surf.nu + 1) * (surf.nv + 1) > 20000) continue;
        const vals = evalSurface(surf, (p, n) => illuminanceAt(res.scene, p, measureSpec('En', { n })));
        group.add(meshOf(surfaceMesh(surf, vals, Sc, { xf: (p) => W(p[0], p[1], p[2]) }), 0.85));
      }
    }
    if (st.solids && res.scene?.length) {
      const size = Math.max(1e-3, num(st.solidSize, 0.5));
      const c = Math.cos(res.ua || 0), s = Math.sin(res.ua || 0);
      for (const L of res.scene) {
        const key = L.type?.hash || L.type?.id || L.ph;
        let sol = solidCache.get(key);
        if (!sol) { sol = photometricSolid(L.ph); sol.colors = solidColors(sol); solidCache.set(key, sol); }
        // dünya dönüşü: Rz(ua) · R
        const R = L.R, Rw = [c * R[0] - s * R[3], c * R[1] - s * R[4], c * R[2] - s * R[5], s * R[0] + c * R[3], s * R[1] + c * R[4], s * R[2] + c * R[5], R[6], R[7], R[8]];
        const pos = placeSolid(sol.positions, { R: Rw, at: W(L.x, L.y, L.z), scale: size / res.toM, s: L.s });
        group.add(meshOf({ positions: pos, colors: sol.colors, indices: sol.indices }, 0.8));
      }
    }
    v.render();
  };
  const addon = {
    rebuild: build,
    onBuild: build,
    dispose() { disposed = true; clear(); group?.removeFromParent(); addons.delete(addon); },
  };
  addons.add(addon);
  import('three').then((m) => {
    if (disposed) return;
    THREE = m; group = new THREE.Group(); group.name = 'lightviz'; v.scene.add(group);
    build();
  }).catch((err) => console.warn('lightviz: three yüklenemedi', err));
  return addon;
});
