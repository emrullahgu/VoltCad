// FOTOMETRİ: EULUMDAT (.ldt) / IES LM-63 (.ies) ışık dağılımıyla yatay çalışma düzleminde noktasal aydınlık düzeyi
// ızgarası (YALNIZ doğrudan bileşen), Emin / Eort / Emax / U0, çizime ızgara değerleri ve eş aydınlık eğrileri,
// Hesap sekmesinde tek nokta kontrolü, elektrik hesap raporunda "Ek hesaplar" bölümü. Hesap kodu: src/photometry.js
import { registerCommand, registerAction, registerTool, registerMenuItem, registerCalc, registerReportSection, getHost, extData, mfAssist } from '../ext-api.js';
import { parsePhotometry, computeGrid, gridField, evalField, isolines, niceLevels, parseLevels, photometryEntities, luminairesFromInserts, pointIlluminance, intensity, luminousFlux, ringArea, SYMMETRY_LABELS, fmtLux } from '../photometry.js';
import { symbolInfo } from '../electrical.js';
import { bulgePts, rotate } from '../geometry.js';
import { linePath } from '../editor.js';
import { transformEntity } from '../document.js';
import { ARRAY_BLOCK_RE } from '../arrays.js';

const LAYER = 'E-AYD-HESAP';
const KEY = 'photometry';
/** Başlangıç değerleri — PROJE KABULÜDÜR (standart değeri değildir), kullanıcı projeye göre değiştirir */
const DEFAULTS = { Hm: 2.8, wp: 0.85, MF: 0.8, spacing: 0.5, c0: 0, phi: '', values: true, textH: 0.1, contours: false, levels: '', name: '' };
const CALC_DEFAULTS = { src: 'file', I: 1000, h: 2, dx: 0, dy: 0, MF: 0.8, phi: '' };
const MAX_STORE = 300000; // proje verisinde saklanacak en büyük dosya metni (karakter)
const ASSUME = 'Yalnız doğrudan bileşen hesaplanır; tavan/duvar/zemin yansımaları (dolaylı bileşen) dahil değildir — engel/gölge yoksa sonuç gerçek aydınlık düzeyinin altında kalır. '
  + 'Armatür nokta kaynak kabul edilir (boyutları, hesap noktasına uzaklığa göre küçük olmalı). Engeller/gölgelenme dikkate alınmaz. '
  + 'C0 yönü armatür bloğunun yerel +X ekseninin çizimdeki yönüdür (eklemenin dönüş açısı); C açısı planda saat yönünün tersine artar (aynalı eklemede saat yönünde). Asimetrik armatürde C0 ve dönüş yönü üreticinin fotometri belgesiyle doğrulanmalıdır. '
  + 'Varsayılan değerler (montaj yüksekliği 2,8 m, çalışma düzlemi 0,85 m, MF 0,80, ızgara 0,5 m) proje kabulüdür. MF (CIE 97:2005: MF = LLMF·LSF·LMF·RSMF) proje koşullarına göre girilmelidir.';

let lum = null, lumSrc = null; // { ph, name } ve kaynağı olan proje kaydı (proje değişince yeniden okunur)
let pending = null; // { ids: seçilen armatür/blok eklemeleri, ring, nLum, breakdown }

/** Proje verisi (aynı nesneler korunur; eksik alanlar başlangıç değerleriyle doldurulur) */
function store() {
  const s = extData(KEY, { params: {}, runs: [], calc: {} });
  s.params = s.params || {}; s.calc = s.calc || {}; s.runs = s.runs || [];
  for (const [k, v] of Object.entries(DEFAULTS)) if (!(k in s.params)) s.params[k] = v;
  for (const [k, v] of Object.entries(CALC_DEFAULTS)) if (!(k in s.calc)) s.calc[k] = v;
  return s;
}
const save = () => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } };

/** Yüklü fotometri (bellekte yoksa ya da proje değiştiyse proje verisinden) */
function current() {
  const s = store();
  if (lum && (lumSrc === s.lum || !getHost()?.project?.())) return lum;
  lum = null; lumSrc = s.lum || null;
  if (s.lum?.text) { try { lum = { ph: parsePhotometry(s.lum.text, s.lum.name), name: s.lum.name }; } catch { lum = null; } }
  return lum;
}
function decode(buf) {
  const u8 = new Uint8Array(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch { return new TextDecoder('windows-1252').decode(u8); }
}
/** Dosya metnini ayrıştırıp etkin fotometri yapar (hata: istisna) */
function useText(name, text) {
  const ph = parsePhotometry(text, name);
  const s = store();
  s.lum = { name, text: text.length <= MAX_STORE ? text : '' };
  lum = { ph, name }; lumSrc = s.lum;
  s.params.phi = ''; s.calc.phi = '';
  save();
  return lum;
}
/** Dosya seçici: masaüstünde desktop.openFile, tarayıcıda gizli <input type=file> */
function fileButton(id, onLoaded) {
  const H = getHost();
  const input = H.h('input', { type: 'file', id, accept: '.ldt,.LDT,.ies,.IES', style: 'display:none', onchange: async () => {
    const f = input.files?.[0];
    if (!f) return;
    try { useText(f.name, decode(await f.arrayBuffer())); onLoaded(); } catch (err) { H.toast(`${f.name}: ${err.message}`, true); }
    input.value = '';
  } });
  const btn = H.h('button', { class: 'btn small', type: 'button', onclick: async () => {
    const desk = window.desktop;
    if (desk?.openFile) {
      const f = await desk.openFile([{ name: 'Fotometri (EULUMDAT / IES)', extensions: ['ldt', 'ies'] }]);
      if (!f) return;
      try { useText(f.name, decode(f.data)); onLoaded(); } catch (err) { H.toast(`${f.name}: ${err.message}`, true); }
      return;
    }
    input.click();
  } }, 'Fotometri dosyası yükle (.ldt / .ies)…');
  return H.h('span', {}, btn, input);
}

function lumInfo() {
  const H = getHost(), { h, fmt } = H;
  const L = current();
  if (!L) return h('div', { class: 'muted' }, 'Fotometri dosyası yüklenmedi.');
  const ph = L.ph, i = ph.info;
  const rows = [
    h('div', {}, h('b', {}, `${ph.format}: ${i.lumName || '—'}`), ` (${L.name})`),
    h('div', {}, `${SYMMETRY_LABELS[ph.sym]} · ${ph.planes.length} C düzlemi × ${ph.gAngles.length} γ açısı (${fmt(ph.gAngles[0], 1)}…${fmt(ph.gAngles[ph.gAngles.length - 1], 1)}°) · Imax ${fmt(ph.Imax, 0)} cd`),
    h('div', {}, ph.absolute ? 'Mutlak fotometri (IES lamba akısı −1): ışık şiddetleri dosyadaki gibi kullanılır.'
      : `Dosyadaki lamba akısı Φ = ${fmt(ph.phiLamp, 0)} lm${ph.format === 'EULUMDAT' ? ` · LORL %${fmt(i.LORL, 1)} · çevirme katsayısı ${fmt(i.CFLI, 3)}` : ''}`),
    ph.format === 'IES' ? h('div', {}, `${i.version} · çarpan ${fmt(i.mult, 4)} · BF ${fmt(i.BF, 3)}${i.year < 2002 ? ` · balast-lamba faktörü ${fmt(i.BLPF, 3)}` : ''}${i.fileGenType != null ? ` · dosya üretim türü ${i.fileGenType.toFixed(5)} (çarpan değildir)` : ''}`) : null,
    h('div', {}, `Dağılımdan hesaplanan armatür akısı ∫∫I·sinγ dγ dC ≈ ${fmt(L.flux ??= luminousFlux(ph), 0)} lm${i.watt ? ` · güç ${fmt(i.watt, 1)} W` : ''}`),
  ];
  for (const w of ph.warnings) rows.push(h('div', { class: 'bad' }, '⚠ ' + w));
  return h('div', { class: 'result' }, ...rows);
}

/** Φ_kullanıcı / Φ_dosya */
function fluxScaleOf(ph, phi) {
  const v = +String(phi ?? '').replace(',', '.');
  if (ph.absolute || !(v > 0) || !(ph.phiLamp > 0)) return 1;
  return v / ph.phiLamp;
}

const isClosedPoly = (e) => (e?.type === 'LWPOLYLINE' || e?.type === 'POLYLINE2D') && (e.flag & 1) && (e.vertices?.length || 0) >= 3;
/** Kapalı polyline köşeleri (dünya); OCS Z = −1 (aynalı) polyline'da x işareti çevrilir */
function ringOf(e) {
  const r = bulgePts(e.vertices, true);
  if (e.extrusionDirection?.z < -0.5) for (let i = 0; i < r.length; i += 2) r[i] = -r[i];
  return r;
}
const isLumSymbol = (name) => symbolInfo(name)?.cat === 'aydinlatma';
/** Blok (iç içe) VoltCAD aydınlatma sembolü içeriyor mu */
function hasLumSymbol(blocks, name, depth = 0, seen = new Set()) {
  if (depth > 8 || seen.has(name)) return false;
  seen.add(name);
  return !!blocks?.get(name)?.entities?.some((e) => e?.type === 'INSERT' && e.name && (isLumSymbol(e.name) || hasLumSymbol(blocks, e.name, depth + 1, seen)));
}
/**
 * Ekleme türü: 'leaf' armatür, 'container' içi açılacak blok, null armatür değil.
 * VoltCAD aydınlatma sembolü → armatür; diğer VoltCAD sembolleri ve VoltCAD'in kendi blokları (VC_*, ör. antet) → değil;
 * ilişkili dizi (VC_ARRAY_n) ve içinde VoltCAD aydınlatma sembolü bulunan bloklar → içi açılır; diğer (VoltCAD dışı) bloklar → armatür.
 */
function lumKind(e, blocks) {
  if (e?.type !== 'INSERT' || !e.name || e.name.startsWith('*')) return null;
  const cat = symbolInfo(e.name)?.cat;
  if (cat) return cat === 'aydinlatma' ? 'leaf' : null;
  if (ARRAY_BLOCK_RE.test(e.name)) return 'container';
  if (/^VC_/i.test(e.name)) return null;
  return hasLumSymbol(blocks, e.name) ? 'container' : 'leaf';
}
const lumsOf = (ents, blocks, c0 = 0) => luminairesFromInserts(ents, c0, { blocks, classify: (e) => lumKind(e, blocks) });
/** "LED panel armatür ×4, ARM60 ×2" */
function lumBreakdown(lums) {
  const by = new Map();
  for (const l of lums) by.set(l.name, (by.get(l.name) || 0) + 1);
  return [...by].map(([n, k]) => `${symbolInfo(n)?.label || n} ×${k}`).join(', ');
}

// ---------- Komut ----------
registerCommand(['FOTOMETRI', 'FOTOMETRİ', 'PHOTOMETRY'], 'photometry');
registerAction('photometry', (ed, app) => {
  if (app.inLayout) { app.message('Bu komut paftada kullanılamaz — Model sekmesine geçin', true); return; }
  const items = [...ed.sel].map((id) => [id, ed.doc.items.get(id)?.e]).filter(([, e]) => e);
  const ids = items.filter(([, e]) => lumKind(e, ed.doc.blocks)).map(([id]) => id);
  const lums = lumsOf(ids.map((id) => ed.doc.items.get(id).e), ed.doc.blocks);
  if (!lums.length) { app.message('Seçimde armatür yok — aydınlatma sembollerini/bloklarını (isteğe bağlı olarak alanı veren kapalı polyline ile) seçip FOTOMETRİ yazın', true); return; }
  // seçimde birden çok kapalı polyline varsa en büyük alanlısı hesap alanıdır
  const ring = items.filter(([, e]) => isClosedPoly(e)).map(([, e]) => ringOf(e)).sort((a, b) => ringArea(b) - ringArea(a))[0] || null;
  pending = { ids, ring, nLum: lums.length, breakdown: lumBreakdown(lums) };
  if (pending.ring) openDialog();
  else ed.run('photometry_area');
}, { needsSel: true });

registerTool('photometry_area', (ed) => {
  const t = {
    prompt: 'FOTOMETRİ — Hesap alanı: kapalı polyline’a tıklayın veya dikdörtgenin ilk köşesini seçin (Enter: iptal)',
    pts: [],
    base: () => t.pts[0],
    onPoint(p) {
      if (!pending) { ed.finishTool('Önce armatürleri seçip FOTOMETRİ komutunu çalıştırın'); return; }
      if (!t.pts.length) {
        const id = ed.hitTest(p[0], p[1], ed.tol(4), (it) => isClosedPoly(it.e));
        if (id != null) { pending.ring = ringOf(ed.doc.items.get(id).e); ed.finishTool(); openDialog(); return; }
        t.pts.push(p); ed.setPrompt('FOTOMETRİ — Dikdörtgen alanın karşı köşesi');
        return;
      }
      const [a] = t.pts;
      const ua = ed.toU(a), up = ed.toU(p);
      if (Math.abs(up[0] - ua[0]) < 1e-9 || Math.abs(up[1] - ua[1]) < 1e-9) { ed.app.message('Alan sıfır — karşı köşeyi farklı seçin', true); return; }
      pending.ring = t.corners(a, p).flat();
      ed.finishTool(); openDialog();
    },
    /** UCS eksenlerine hizalı köşeler (DİKDÖRTGEN komutu gibi) */
    corners(a, p) { const ua = ed.toU(a), up = ed.toU(p); return [[ua[0], ua[1]], [up[0], ua[1]], [up[0], up[1]], [ua[0], up[1]]].map((u) => ed.toW(u)); },
    finish() { ed.finishTool('Fotometri iptal edildi'); },
    preview(ctx, r, c) { if (t.pts.length) { const q = t.corners(t.pts[0], c); linePath(ctx, r, [...q, q[0]]); } },
  };
  return t;
});

registerMenuItem({ label: 'Fotometrik hesap — EULUMDAT / IES (noktasal E)…', kbd: 'FOTOMETRI', run: () => getHost().editor.run('photometry') });

// ---------- Hesap ----------
function compute(P, ring, ids) {
  const H = getHost();
  const L = current();
  if (!L) throw new Error('Önce fotometri dosyası (.ldt / .ies) yükleyin');
  const toM = H.unitMm() / 1000;
  if (!(toM > 0)) throw new Error('Çizim birimi tanımsız');
  const blocks = H.doc.blocks;
  const ents = ids.map((id) => H.doc.items.get(id)?.e).filter((e) => lumKind(e, blocks));
  let lums = lumsOf(ents, blocks, +P.c0 || 0);
  if (!lums.length) throw new Error('Seçilen armatürler çizimde bulunamadı');
  const Hm = +P.Hm, wp = +P.wp, MF = +P.MF, sp = +P.spacing;
  const h = Hm - wp;
  if (!(h > 0)) throw new Error('Montaj yüksekliği çalışma düzleminden büyük olmalı');
  if (!(MF > 0 && MF <= 1)) throw new Error('Bakım faktörü 0 < MF ≤ 1 olmalı');
  if (!(sp > 0)) throw new Error('Izgara aralığı > 0 olmalı');
  // UCS döndürülmüşse ızgara UCS eksenlerine hizalanır: hesap −a döndürülmüş çerçevede yapılır, çizim nesneleri +a ile geri döndürülür
  const ua = H.editor?.ucs?.a || 0;
  let ringL = ring;
  if (ua) {
    const c = Math.cos(-ua), s = Math.sin(-ua);
    const rp = (x, y) => [x * c - y * s, x * s + y * c];
    ringL = [];
    for (let i = 0; i < ring.length; i += 2) ringL.push(...rp(ring[i], ring[i + 1]));
    lums = lums.map((l) => { const [x, y] = rp(l.x, l.y); return { ...l, x, y, a0: l.a0 - ua }; });
  }
  const fluxScale = fluxScaleOf(L.ph, P.phi);
  const opts = { ring: ringL, lums, ph: L.ph, h, MF, fluxScale, toM, spacing: sp / toM, maxNodes: 100000 };
  const res = computeGrid(opts);
  return { res, opts, L, h, toM, ua, phi: L.ph.absolute ? null : L.ph.phiLamp * fluxScale };
}

function openDialog() {
  const H = getHost(), { h, fmt } = H;
  const S = store(), P = S.params;
  const ring = pending.ring, ids = pending.ids, nLum = pending.nLum, breakdown = pending.breakdown;
  if (!P.name) P.name = `Alan ${S.runs.length + 1}`;
  let last = null;
  H.openDlg((f, resolve, close) => {
    const info = h('div', {}, lumInfo());
    const out = h('div', { class: 'result' }, `${nLum} armatür seçildi (${breakdown}). Fotometri dosyasını yükleyip “Hesapla”ya basın.`);
    const phiIn = h('input', { type: 'number', step: 'any', min: '0', value: String(P.phi ?? ''), oninput: (e) => { P.phi = e.target.value; last = null; } });
    const refreshLum = () => {
      info.replaceChildren(lumInfo());
      const L = current();
      phiIn.value = ''; phiIn.placeholder = L ? (L.ph.absolute ? 'mutlak fotometri' : `dosyadan: ${fmt(L.ph.phiLamp, 0)}`) : '';
      phiIn.disabled = !!L?.ph.absolute;
      last = null;
    };
    const num = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(P[k]), ...a, oninput: (e) => { P[k] = e.target.value === '' ? '' : +e.target.value; last = null; } });
    const chk = (k) => h('input', { type: 'checkbox', checked: !!P[k], onchange: (e) => { P[k] = e.target.checked; } });
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 230px 1fr' });
    const add = (l, el) => g.append(h('label', {}, l), el);
    add('Mahal / alan adı (rapor)', h('input', { value: P.name, oninput: (e) => { P.name = e.target.value; } }));
    add('Lamba akısı Φ [lm] (boş: dosyadaki)', phiIn);
    add('C0 açı ofseti [°]', num('c0'));
    add('Montaj yüksekliği (döşemeden) [m] — proje kabulü', num('Hm', { min: '0' }));
    add('Çalışma düzlemi yüksekliği [m] — proje kabulü', num('wp', { min: '0' }));
    add('Bakım faktörü MF — proje kabulü', mfAssist(num('MF', { min: '0', max: '1', step: '0.01' }), { source: 'FOTOMETRI', ring, toM: H.unitMm() / 1000, hm: () => +P.Hm - +P.wp }, (v) => { P.MF = v; last = null; }));
    add('Izgara aralığı [m] — proje kabulü', num('spacing', { min: '0', step: '0.05' }));
    add('Izgara değerlerini çizime yaz', chk('values'));
    add('Yazı yüksekliği [m]', num('textH', { min: '0', step: '0.01' }));
    add('Eş aydınlık eğrileri çiz', chk('contours'));
    add('Eğri düzeyleri [lx] (boş: otomatik)', h('input', { value: P.levels, placeholder: 'ör. 100; 200; 300; 500', oninput: (e) => { P.levels = e.target.value; } }));
    const calc = () => {
      try {
        last = compute(P, ring, ids);
        const r = last.res;
        const fs = last.opts.fluxScale;
        out.replaceChildren(
          h('div', {}, `${last.opts.lums.length} armatür · ${r.n} nokta (${fmt(r.field.sx * last.toM, 3)} × ${fmt(r.field.sy * last.toM, 3)} m) · alan ${fmt(r.areaM2, 2)} m²`),
          h('div', {}, `h = ${fmt(+P.Hm, 3)} − ${fmt(+P.wp, 3)} = ${fmt(last.h, 3)} m · MF = ${fmt(+P.MF, 3)}${last.phi ? ` · Φ = ${fmt(last.phi, 0)} lm${fs !== 1 ? ` (ölçek ${fmt(fs, 4)})` : ''}` : ''}`),
          h('div', {}, 'Emin = ', h('b', {}, `${fmt(r.Emin, 1)} lx`), '   Eort = ', h('b', {}, `${fmt(r.Eavg, 1)} lx`), '   Emax = ', h('b', {}, `${fmt(r.Emax, 1)} lx`)),
          h('div', {}, 'U0 = Emin / Eort = ', h('b', {}, fmt(r.U0, 3))),
          h('div', { class: 'muted' }, 'E = MF · Σ I(C,γ)·cos³γ / h²  — yalnız doğrudan bileşen'));
        return true;
      } catch (err) { last = null; out.replaceChildren(h('div', { class: 'bad' }, err.message)); return false; }
    };
    const write = () => {
      if (!last && !calc()) return;
      const doc = H.doc;
      const { res, opts, L, toM } = last;
      const ringL = opts.ring; // hesap çerçevesinde (UCS döndürülmüşse yerel)
      let contours = [];
      try {
        if (P.contours) {
          let levels = parseLevels(P.levels);
          if (!levels.length && String(P.levels || '').trim()) H.toast('Eğri düzeyleri okunamadı (ör. 100; 200; 300) — otomatik düzeyler kullanıldı', true);
          if (!levels.length) levels = niceLevels(res.Emin, res.Emax, 5);
          // eğriler, ızgara aralığının yarısı aralıklı ayrı bir ağda hesaplanır (çok sıksa ızgara aralığında)
          let mesh;
          try { mesh = gridField(ringL, opts.spacing / 2, { maxNodes: 120000 }); } catch { mesh = res.field; }
          contours = isolines(mesh === res.field ? mesh : evalField(mesh, opts.lums, L.ph, opts), levels);
        }
      } catch (err) { H.toast('Eş aydınlık eğrileri çizilemedi: ' + err.message, true); }
      const th = (+P.textH > 0 ? +P.textH : 0.1) / toM;
      let y1 = -Infinity, x0 = Infinity;
      for (let i = 0; i < ringL.length; i += 2) { x0 = Math.min(x0, ringL[i]); y1 = Math.max(y1, ringL[i + 1]); }
      const clean = (s) => String(s || '').replace(/[\\{}]/g, '');
      const lumName = clean(L.ph.info.lumName || L.name);
      const summary = [
        `${clean(P.name)} — fotometri (yalnız doğrudan bileşen): Emin ${fmtLux(res.Emin)} lx, Eort ${fmtLux(res.Eavg)} lx, Emax ${fmtLux(res.Emax)} lx, U0 ${res.U0.toFixed(2).replace('.', ',')}`,
        `${opts.lums.length} × ${lumName}${last.phi ? `, Φ ${Math.round(last.phi)} lm` : ''}; h ${fmt(last.h, 2)} m; MF ${fmt(+P.MF, 2)}; ızgara ${fmt(res.field.sx * toM, 2)} × ${fmt(res.field.sy * toM, 2)} m, ${res.n} nokta`,
      ];
      const ents = photometryEntities(res, { layer: LAYER, textHeight: th, values: !!P.values, contours, summary, summaryAt: [x0, y1 + th * 0.8] });
      if (last.ua) { const m = rotate(last.ua); for (const e of ents) transformEntity(e, m); }
      if (!doc.layers.has(LAYER)) doc.addLayer(LAYER, '#ffaa00');
      doc.addEntities(`Fotometri: ${clean(P.name)}`, ents);
      H.renderLayers();
      const run = {
        name: P.name || 'Alan', date: new Date().toISOString().slice(0, 10), file: L.name, lum: L.ph.info.lumName || '', format: L.ph.format,
        phi: last.phi, nLum: opts.lums.length, Hm: +P.Hm, wp: +P.wp, h: last.h, MF: +P.MF, sx: res.field.sx * toM, sy: res.field.sy * toM, n: res.n, area: res.areaM2,
        Emin: res.Emin, Eavg: res.Eavg, Emax: res.Emax, U0: res.U0, contours: contours.reduce((s, c) => s + c.lines.length, 0),
      };
      S.runs = S.runs.filter((x) => x.name !== run.name).concat(run);
      P.name = '';
      save();
      H.toast(`Fotometri: Eort ${fmtLux(res.Eavg)} lx, U0 ${res.U0.toFixed(2)} — ${ents.length} nesne ${LAYER} katmanına yazıldı; sonuç rapora kaydedildi`);
      resolve(run); close();
    };
    refreshLum();
    if (P.phi !== '' && P.phi != null) phiIn.value = String(P.phi);
    f.append(h('h2', {}, 'Fotometrik hesap — noktasal aydınlık düzeyi'),
      h('div', { class: 'row', style: 'flex-wrap:wrap' }, fileButton('phFile', refreshLum)), info, g, out,
      h('p', { class: 'note' }, ASSUME),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { save(); resolve(null); close(); } }, 'Kapat'),
        h('button', { class: 'btn', type: 'button', onclick: calc }, 'Hesapla'),
        h('button', { class: 'btn primary', type: 'button', onclick: write }, 'Çizime yaz ve rapora kaydet')));
  });
}

// ---------- Hesap sekmesi: tek nokta kontrolü ----------
function renderCalc() {
  const H = getHost(), { h, fmt } = H;
  const S = store(), c = S.calc;
  const box = h('div', {});
  const res = h('div', { class: 'result' });
  const info = h('div', {});
  const num = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(c[k]), ...a, oninput: (e) => { c[k] = e.target.value === '' ? '' : +e.target.value; upd(); } });
  const srcSel = h('select', { onchange: (e) => { c.src = e.target.value; upd(); } },
    h('option', { value: 'file', selected: c.src === 'file' }, 'Yüklü fotometri dosyası I(C, γ)'), h('option', { value: 'manual', selected: c.src === 'manual' }, 'Elle girilen ışık şiddeti I'));
  const g = h('div', { class: 'prop-grid' });
  const add = (l, el) => g.append(h('label', {}, l), el);
  add('Kaynak', srcSel);
  add('I [cd] (elle)', num('I', { min: '0' }));
  const phiCalcIn = num('phi', { min: '0' });
  add('Φ [lm] (boş: dosya)', phiCalcIn);
  add('h [m] armatür–çalışma düzlemi', num('h', { min: '0' }));
  add('dx [m] (C0 yönü)', num('dx'));
  add('dy [m] (C90 yönü)', num('dy'));
  add('MF', mfAssist(num('MF', { min: '0', max: '1', step: '0.01' }), { source: 'FOTOMETRI tek nokta' }, (v) => { c.MF = v; upd(); }));
  const runsBox = h('div', {});
  function upd() {
    save();
    info.replaceChildren(lumInfo());
    try {
      const hh = +c.h, MF = +c.MF, dx = +c.dx || 0, dy = +c.dy || 0;
      if (!(hh > 0)) throw new Error('h > 0 olmalı');
      if (!(MF > 0 && MF <= 1)) throw new Error('0 < MF ≤ 1 olmalı');
      let d, gamma, C, I, src;
      if (c.src === 'file') {
        const L = current();
        if (!L) throw new Error('Fotometri dosyası yüklenmedi (ya da “Elle girilen ışık şiddeti” seçin)');
        const k = fluxScaleOf(L.ph, c.phi);
        // armatür orijinde, C0 = +x: (dx, dy) noktası
        ({ d, gamma, C, I } = pointIlluminance(dx, dy, [{ x: 0, y: 0, a0: 0, s: 1 }], L.ph, { h: hh, MF, fluxScale: k, detail: true }).parts[0]);
        src = `I(C, γ) = ${fmt(I, 1)} cd (dosyadan, C ve γ'da çift doğrusal enterpolasyon${k !== 1 ? `, akı ölçeği ${fmt(k, 4)}` : ''})`;
      } else {
        I = +c.I;
        if (!(I >= 0)) throw new Error('I ≥ 0 olmalı');
        d = Math.hypot(dx, dy); gamma = (Math.atan2(d, hh) * 180) / Math.PI; C = d > 0 ? (((Math.atan2(dy, dx) * 180) / Math.PI) + 360) % 360 : 0;
        src = `I = ${fmt(I, 1)} cd (elle)`;
      }
      const cg = Math.cos((gamma * Math.PI) / 180);
      const E = (I * cg ** 3 * MF) / (hh * hh);
      res.replaceChildren(
        h('div', {}, `d = √(dx² + dy²) = ${fmt(d, 3)} m`),
        h('div', {}, `γ = arctan(d / h) = ${fmt(gamma, 2)}°   C = ${fmt(C, 2)}°`),
        h('div', {}, src),
        h('div', {}, `E = I · cos³γ / h² · MF = ${fmt(I, 1)} · ${fmt(cg ** 3, 4)} / ${fmt(hh, 3)}² · ${fmt(MF, 2)} = `, h('b', {}, `${fmt(E, 2)} lx`)));
    } catch (err) { res.replaceChildren(h('div', { class: 'bad' }, err.message)); }
  }
  function renderRuns() {
    const runs = store().runs;
    runsBox.replaceChildren(h('h4', {}, 'Rapora aktarılacak alan sonuçları (FOTOMETRİ komutu)'),
      runs.length ? h('div', {}, ...runs.map((r, i) => h('div', { class: 'row' },
        h('span', {}, `${r.name}: Eort ${fmt(r.Eavg, 0)} lx, Emin ${fmt(r.Emin, 0)} lx, U0 ${fmt(r.U0, 2)}`),
        h('button', { class: 'btn small', type: 'button', style: 'flex:0 0 auto', onclick: () => { const s = store(); s.runs.splice(i, 1); save(); renderRuns(); } }, 'Sil'))))
        : h('div', { class: 'muted' }, 'Henüz kayıtlı sonuç yok.'));
  }
  box.append(h('div', { class: 'row', style: 'margin:6px 0' }, fileButton('phFileCalc', () => { phiCalcIn.value = ''; upd(); })), info, g, res,
    h('p', { class: 'note' }, 'Tek nokta, yatay çalışma düzleminde, tek armatür: E = I(C,γ)·cos³γ/h²·MF (yalnız doğrudan bileşen; yansımalar dahil değil). dx, dy armatür eksenlerine göredir (dx: C0, dy: C90 yönü). Başlangıç değerleri örnek/proje kabulüdür.'),
    runsBox);
  upd(); renderRuns();
  return box;
}
registerCalc({ key: 'photometry', label: 'Noktasal aydınlık düzeyi (fotometri)', render: renderCalc });

// ---------- Rapor bölümü ----------
registerReportSection((D, ctx) => {
  const runs = store().runs;
  if (!runs.length) return;
  const f = ctx?.f || ((v, d = 2) => (v == null || !Number.isFinite(+v) ? '—' : (+v).toLocaleString('tr-TR', { maximumFractionDigits: d })));
  D.heading('Fotometrik hesap — noktasal aydınlık düzeyi (doğrudan bileşen)', 2);
  D.para('Bağıntı: E = MF · Σ I(C, γ) · cos³γ / h²  (nokta kaynak; ters kare ve kosinüs kanunları, yatay çalışma düzlemi). I(C, γ): armatürün EULUMDAT / IES LM-63 ışık dağılımından C ve γ açılarında çift doğrusal enterpolasyonla, simetri açılımıyla; h: armatür ışık merkezi ile çalışma düzlemi arası düşey mesafe. Eort: ızgara noktalarının aritmetik ortalaması, U0 = Emin / Eort (TS EN 12464-1 tanımı). Izgara noktaları hücre merkezleridir.', 9);
  D.table([{ t: 'Alan', w: 14 }, { t: 'Armatür (dosya)', w: 24 }, { t: 'Adet', w: 6, align: 'right' }, { t: 'Φ lm', w: 8, align: 'right' }, { t: 'h m', w: 7, align: 'right' }, { t: 'MF', w: 6, align: 'right' },
    { t: 'Izgara m', w: 11, align: 'right' }, { t: 'Nokta', w: 7, align: 'right' }, { t: 'Emin lx', w: 9, align: 'right' }, { t: 'Eort lx', w: 9, align: 'right' }, { t: 'Emax lx', w: 9, align: 'right' }, { t: 'U0', w: 6, align: 'right' }],
  runs.map((r) => [r.name, `${r.lum || '—'} (${r.file})`, f(r.nLum, 0), r.phi ? f(r.phi, 0) : 'mutlak', f(r.h, 2), f(r.MF, 2), `${f(r.sx, 2)}×${f(r.sy, 2)}`, f(r.n, 0), f(r.Emin, 1), f(r.Eavg, 1), f(r.Emax, 1), f(r.U0, 2)]), { pt: 7.5 });
  D.para('Kabuller: ' + ASSUME, 8.5, { color: '0.3 0.3 0.35' });
});
