// Çizim ve sürüm karşılaştırma (KARŞILAŞTIR / DWGCOMPARE) — kayıtlar, renkli kaplama, "Karşılaştır" sekmesi.
// Saf mantık: src/compare.js (eşleme, sınıflandırma, bulut, "al" işlemleri, CSV), src/comparereport.js (PDF).
//   COMPARE, DWGCOMPARE, KARSILASTIR, KARŞILAŞTIR              karşılaştırma diyaloğu (dosya ya da adlandırılmış sürüm)
//   -COMPARE, -KARSILASTIR, -KARŞILAŞTIR                       komut satırı: [Dosya(F)/Sürüm(V)/Sonraki(N)/Önceki(P)/Al(A)/Bulut(B)/CSV(C)/PDF/Kapat(K)]
//   COMPARECLOSE, KARSKAPAT                                    kaplamayı kapat
//   COMPAREREVCLOUD, KARSBULUT                                 değişiklik kümelerine revizyon bulutu (tek geri alma adımı)
//   COMPAREEXPORT, KARSRAPOR                                   rapor (CSV / PDF)
//   COMPAREACCEPT, KARSAL                                      seçili nesnelerin (ya da odaktaki) değişikliğini karşı çizimden al
// Sistem değişkenleri: VCCOMPARETOL (sayısal tolerans, 0 = otomatik), VCCOMPAREDIM (1: değişmeyenler soluk).
// .vcad: belge kapsamlı "compare" verisi (ayarlar, son karşılaştırma özeti, eklenen bulutların UID'leri).
// DOM'a yalnız çalışma anında (getHost() hazırken) dokunulur.
import { CAD_SANS } from '../fontstack.js';
import { t, tn, numLocale, tc, numIn } from '../i18n.js';
import { fieldLabel as panelField } from '../panelfields.js';
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerTab, registerInit, registerSysvar, registerNativeHook,
  registerCommitHook, getSysvar, setSysvar, registry, getHost, onActiveDoc, registerDocState,
} from '../ext-api.js';
import {
  compareDocs, acceptOps, revcloudEntities, compareCsv, summaryText, describeChange, entityLabel, fmtValue, docFromNative, panelsOfNative,
  KINDS, KIND_LABEL, KIND_COLOR, MATCH_LABEL, PROP_GROUPS, COMPARE_DEFAULTS,
} from '../compare.js';
import { extrasOfNative } from '../boqcost.js';
import { buildComparePdf } from '../comparereport.js';
import { CadDocument } from '../document.js';
import { applyOps, makeVarAdapter, describe } from '../ops.js';
import { decodeVcad, vcadInput } from '../vcadfile.js';
import { idbStore, memoryStore } from '../histstore.js';
import { listVersionsFor, loadVersion } from '../versions.js';
import { ensureUid } from '../uid.js';
import { contentLoadSteps, loadQuiet } from '../quietload.js';
import { fileLoss, noticeLoss } from './openguard.js';
import { forView, isInf } from '../infline.js'; // XLINE / RAY

const H = () => getHost();
const model = () => H()?.modelDoc || H()?.doc;
const msg = (s, err = false) => { const h = H(); if (h?.app?.message) h.app.message(s, err); else h?.toast?.(s, err); };
const up = (s) => String(s ?? '').trim().toUpperCase().replace(/^[_.]+/, '').replace(/İ/g, 'I').replace(/Ş/g, 'S').replace(/Ğ/g, 'G').replace(/Ü/g, 'U').replace(/Ö/g, 'O').replace(/Ç/g, 'C');

// ---------------- Durum ----------------
const S = {
  other: null,        // karşı belge (CadDocument, salt okunur)
  otherPanels: null,  // karşı pano projesi
  otherNet: null,     // karşı ağ modeli
  take: new Set(),    // alınmak üzere işaretlenen pano adları
  takeNotes: [],      // son pano almada söylenen eksik başvurular
  src: null,          // {kind: 'file'|'version', name, path?, id?, t?}
  res: null,          // compareDocs sonucu
  opts: { reverse: false, ignore: [], proximity: true, handles: true },
  filter: new Set(KINDS),
  focus: 0,           // odaktaki değişiklik no (it.n)
  ghost: true,        // değişen nesnelerin karşı hâli kesikli
  stale: false,
  clouds: new Set(),  // bu karşılaştırmanın eklediği revizyon bulutlarının UID'leri (karşılaştırmaya girmez)
  saved: null,        // .vcad'den okunan son karşılaştırma özeti
};

registerSysvar('VCCOMPARETOL', {
  init: 0, type: 'real', desc: t('Karşılaştırma sayısal toleransı (çizim birimi; 0 = otomatik)'),
  normalize: (v) => { const n = Number(v); if (!(Number.isFinite(n) && n >= 0)) throw new Error(t('VCCOMPARETOL sıfır ya da pozitif olmalı')); return n; },
  onChange: () => { if (S.res) schedule(0); },
});
registerSysvar('VCCOMPAREDIM', {
  init: 1, type: 'int', desc: t('Karşılaştırma kaplamasında değişmeyen nesneler soluk (1) / normal (0)'),
  normalize: (v) => { const n = Number(v); if (n !== 0 && n !== 1) throw new Error(t('VCCOMPAREDIM 0 ya da 1 olmalı')); return n; },
  onChange: () => H()?.renderer?.request?.(),
});

// ---------------- .vcad kalıcılığı ----------------
const parked = new WeakMap(); // arka plandaki çizim → saklanan özet (kurtarma kaydı)
const compareHook = {
  key: 'compare',
  save: (doc) => {
    if (doc && model() && doc !== model()) return parked.get(doc); // Ü5.9: S yalnız etkin sekmenindir
    const last = S.res ? { source: S.src?.name || '', kind: S.src?.kind || '', t: Date.now(), stats: S.res.stats, summary: summaryText(S.res) } : S.saved?.last;
    const clouds = [...S.clouds];
    const def = !S.opts.reverse && !S.opts.ignore.length && S.opts.proximity && S.opts.handles;
    if (!last && !clouds.length && def) return undefined;
    return { v: 1, opts: { ...S.opts, ignore: [...S.opts.ignore] }, last: last || null, clouds };
  },
  load: (doc, data) => {
    S.loadedNative = true; // 'load' olayında ayarlar sıfırlanmasın
    if (!data || typeof data !== 'object') { S.saved = null; S.clouds = new Set(); return; }
    S.saved = data;
    if (data.opts && typeof data.opts === 'object') {
      S.opts = { reverse: !!data.opts.reverse, proximity: data.opts.proximity !== false, handles: data.opts.handles !== false, ignore: Array.isArray(data.opts.ignore) ? data.opts.ignore.filter((x) => typeof x === 'string') : [] };
    }
    S.clouds = new Set(Array.isArray(data.clouds) ? data.clouds.filter((x) => typeof x === 'string') : []);
  },
};
registerNativeHook(compareHook);
// Ü5.9: sekmeden çıkarken karşılaştırma kapanır; özet, seçenekler ve bulut listesi sekmeyle saklanır
registerDocState({
  key: 'compare',
  save: (doc) => { const saved = compareHook.save() || null; if (doc && saved) parked.set(doc, saved); closeCompare(true); return saved; },
  restore: (doc, st) => {
    parked.delete(doc); closeCompare(true); S.opts = { reverse: false, ignore: [], proximity: true, handles: true };
    compareHook.load(doc, st); S.loadedNative = false;
  },
});

// ---------------- Karşılaştırma ----------------
/** DWG / DXF pano verisi taşımaz: geçerli projenin panoları "eklendi" sayılmaz */
const noPanelData = () => S.src?.kind === 'file' && /\.(dwg|dxf)$/i.test(S.src.name || '');
function runCompare() {
  const m = model();
  if (!m || !S.other) return null;
  const clouds = S.clouds;
  S.res = compareDocs(m, S.other, {
    ...COMPARE_DEFAULTS, ...S.opts, tol: Number(getSysvar('VCCOMPARETOL', 0)) || 0,
    panels: !noPanelData(), panelsA: H()?.project?.() ?? null, panelsB: S.otherPanels,
    filterA: clouds.size ? (e) => !clouds.has(e?.uid) : null,
  });
  S.stale = false;
  if (S.focus && !S.res.items.some((it) => it.n === S.focus)) S.focus = 0;
  H()?.renderer?.request?.();
  refreshPalette();
  return S.res;
}
let timer = 0;
function schedule(ms = 250) {
  clearTimeout(timer);
  S.stale = true;
  timer = setTimeout(() => { try { runCompare(); } catch (err) { console.warn('Karşılaştırma', err); } }, ms);
}
function closeCompare(silent = false) {
  clearTimeout(timer);
  const had = !!S.res;
  S.other = null; S.otherPanels = null; S.otherNet = null; S.take.clear(); S.takeNotes = []; S.res = null; S.src = null; S.focus = 0; S.stale = false;
  H()?.renderer?.request?.();
  refreshPalette();
  if (had && !silent) msg(t('Karşılaştırma kapatıldı'));
}

/** Karşı belgeyi kurar ve karşılaştırır */
async function startWith(src, other, panels, net = null) {
  const m = model();
  if (!m) return;
  S.other = other; S.otherPanels = panels; S.otherNet = net; S.take.clear(); S.takeNotes = []; S.src = src; S.focus = 0;
  const t0 = Date.now();
  runCompare();
  openPalette();
  const r = S.res;
  msg(t('Karşılaştırma ({name}): {summary} — {sec} sn. Yeşil: eklendi, kırmızı: silindi, sarı: değişti, mavi: taşındı, mor: yalnız özellik.{extra}', { name: src.name, summary: summaryText(r), sec: numIn(t, (Date.now() - t0) / 1000, 1), extra: (r.handlesUnrelated ? t(' Tanıtıcılar ilişkisiz: tanıtıcı eşlemesi kullanılmadı.') : '')
    + (noPanelData() && H()?.project?.()?.list?.length ? t(' Pano cetvelleri karşılaştırılmadı: DWG / DXF pano verisi taşımaz.') : '') }));
}

// ---------------- Dosya / sürüm okuma ----------------
function busy(on, text = t('Yükleniyor…')) {
  if (typeof document === 'undefined') return;
  document.querySelector('#busy')?.classList.toggle('on', on);
  const tv = document.querySelector('#busyText'); if (tv && on) tv.textContent = text;
}
function decodeText(buffer) {
  const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch { return new TextDecoder('windows-1254').decode(u8); }
}
async function pickFile() {
  const dk = typeof window !== 'undefined' ? window.desktop : null;
  if (dk?.openFile) { const r = await dk.openFile([{ name: t('Çizim / VoltCAD projesi'), extensions: ['dwg', 'dxf', 'vcad'] }]); return r ? { name: r.name, path: r.path || null, data: r.data } : null; }
  if (typeof document === 'undefined') return null;
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = '.dwg,.dxf,.vcad';
    i.onchange = async () => { const f = i.files?.[0]; res(f ? { name: f.name, path: null, data: await f.arrayBuffer() } : null); };
    i.click();
  });
}
async function readPath(p) {
  const dk = typeof window !== 'undefined' ? window.desktop : null;
  if (!dk?.openPath) throw new Error(t('Dosya yolu yalnız masaüstü sürümünde okunabilir — boş bırakıp dosya seçin'));
  const r = await dk.openPath(p);
  if (!r?.data) throw new Error(t('Dosya okunamadı: {p}', { p }));
  return { name: r.name || String(p).split(/[\\/]/).pop(), path: r.path || p, data: r.data };
}
/** Dosyadan karşı belge: DWG/DXF (ayrıştırıcı işçi) ya da .vcad */
async function otherFromFile(f) {
  const ext = (f.name.match(/\.([^.]+)$/)?.[1] || '').toLowerCase();
  const buf = f.data instanceof ArrayBuffer ? f.data : f.data?.buffer ? f.data.buffer.slice(f.data.byteOffset, f.data.byteOffset + f.data.byteLength) : f.data;
  if (ext === 'vcad') {
    const u8 = new Uint8Array(buf);
    const pack = decodeVcad(vcadInput(u8, decodeText));
    const o = pack.obj;
    if (o?.format !== 'voltcad') throw new Error(t('VoltCAD proje dosyası değil'));
    return { doc: docFromNative(o, f.name), panels: panelsOfNative(o), extra: extrasOfNative(o), net: o.docExt?.net ?? null };
  }
  if (ext !== 'dwg' && ext !== 'dxf') throw new Error(t('Yalnız .dwg, .dxf ve .vcad dosyaları karşılaştırılabilir'));
  const app = H()?.app;
  if (!app?.parseCad) throw new Error(t('DWG / DXF okuyucu hazır değil; programı yeniden başlatın'));
  const res = await app.parseCad(f.name, buf.slice(0));
  const d = new CadDocument();
  loadQuiet(d, res.db, f.name, await contentLoadSteps()); // genel yükleme kancaları çalışmaz (src/quietload.js)
  return { doc: d, panels: null, loss: fileLoss(f.name, res.db) };
}
async function compareFile(f) {
  if (!f) return;
  if (H()?.app?.inLayout) { msg(t('Karşılaştırma model alanında yapılır — Model sekmesine geçin'), true); return; }
  busy(true, t('{name} karşılaştırma için okunuyor…', { name: f.name }));
  let loss = null;
  try {
    const o = await otherFromFile(f), { doc, panels } = o;
    loss = o.loss;
    busy(true, t('Karşılaştırılıyor…'));
    await new Promise((r) => setTimeout(r, 16));
    await startWith({ kind: 'file', name: f.name, path: f.path || null }, doc, panels, o.net);
  } catch (err) { console.error(err); msg(t('Karşılaştırılamadı: {msg}', { msg: err.message }), true); } finally { busy(false); }
  await noticeLoss(loss); // yarım dosyada eksik nesneler "silinmiş" görünür
}

let storeP = null;
function versionStore() {
  if (storeP) return storeP;
  storeP = (async () => {
    if (typeof globalThis.indexedDB === 'undefined') return memoryStore();
    const s = idbStore();
    try { await s.keys('versions', 'm/'); return s; } catch { return memoryStore(); }
  })();
  return storeP;
}
const docKey = () => { const d = model(); return d ? ensureUid(d) : ''; };
const docName = () => H()?.app?.fileName || model()?.name || '';
async function listMyVersions() { return listVersionsFor(await versionStore(), docKey(), docName()); }
async function compareVersion(meta) {
  if (!meta) return;
  if (H()?.app?.inLayout) { msg(t('Karşılaştırma model alanında yapılır — Model sekmesine geçin'), true); return; }
  busy(true, t('"{name}" sürümü okunuyor…', { name: meta.name }));
  try {
    const native = await loadVersion(await versionStore(), meta.id);
    await startWith({ kind: 'version', name: t('Sürüm: {name}', { name: meta.name }), id: meta.id, t: meta.t }, docFromNative(native, meta.name), panelsOfNative(native), native.docExt?.net ?? null);
  } catch (err) { console.error(err); msg(t('Sürüm karşılaştırılamadı: {msg}', { msg: err.message }), true); } finally { busy(false); }
}
async function findVersion(q) {
  const list = await listMyVersions();
  const s = String(q ?? '').trim();
  return list.find((m) => m.id === s) || list.find((m) => m.name === s) || list.find((m) => m.name.toLocaleLowerCase('tr') === s.toLocaleLowerCase('tr')) || null;
}

// ---------------- Diyalog ----------------
async function compareDialog() {
  const h0 = H();
  if (!h0 || !model()) return;
  if (h0.app?.inLayout) { msg(t('Karşılaştırma model alanında yapılır — Model sekmesine geçin'), true); return; }
  const { h } = h0;
  const versions = await listMyVersions().catch(() => []);
  const r = await h0.openDlg((f, resolve, close) => {
    const srcFile = h('input', { type: 'radio', name: 'cmpsrc', value: 'file', checked: true });
    const srcVer = h('input', { type: 'radio', name: 'cmpsrc', value: 'version', checked: false, disabled: !versions.length });
    const sel = h('select', { disabled: !versions.length, onchange: () => { srcVer.checked = true; } },
      ...versions.slice().reverse().map((m) => h('option', { value: m.id }, `${m.name} — ${new Date(m.t).toLocaleString(numLocale())}${m.user ? ' · ' + m.user : ''}`)));
    const dir = h('select', {},
      h('option', { value: '0', selected: !S.opts.reverse }, t('Karşı çizim ESKİ (referans): yalnız geçerli çizimde olan = eklendi')),
      h('option', { value: '1', selected: !!S.opts.reverse }, t('Karşı çizim YENİ: yalnız karşı çizimde olan = eklendi')));
    const tol = h('input', { type: 'number', min: '0', step: 'any', value: String(getSysvar('VCCOMPARETOL', 0) || 0) });
    const prox = h('input', { type: 'checkbox', checked: S.opts.proximity !== false });
    const hand = h('input', { type: 'checkbox', checked: S.opts.handles !== false });
    const ig = PROP_GROUPS.map((g) => ({ g, el: h('input', { type: 'checkbox', checked: S.opts.ignore.includes(g.key) }) }));
    const ok = () => {
      const o = {
        src: srcVer.checked ? 'version' : 'file', vid: sel.value,
        opts: { reverse: dir.value === '1', proximity: prox.checked, handles: hand.checked, ignore: ig.filter((x) => x.el.checked).map((x) => x.g.key) },
        tol: Math.max(0, Number(tol.value) || 0),
      };
      resolve(o); close();
    };
    f.append(h('h2', {}, t('Çizim karşılaştır (DWGCOMPARE)')),
      h('p', { class: 'muted' }, t('Geçerli çizimin model alanı başka bir DWG/DXF/.vcad dosyası ya da bu çizimin adlandırılmış bir sürümüyle karşılaştırılır. Eşleme sırası: UID → tanıtıcı → içerik özeti → geometri / konum. Çizim değişmez; "Al" ile tek tek ya da toplu alınır (U ile geri alınır).')),
      h('label', { class: 'chk' }, srcFile, t('Dosya (DWG / DXF / .vcad) — tamam deyince seçilir')),
      h('label', { class: 'chk' }, srcVer, versions.length ? t('Adlandırılmış sürüm') : t('Adlandırılmış sürüm (bu çizimin kayıtlı sürümü yok — SURUM)')),
      versions.length ? sel : '',
      h('label', {}, tc('doğrultu', 'Yön'), dir),
      h('div', { class: 'row' }, h('label', {}, t('Tolerans (0 = otomatik)'), tol)),
      h('label', { class: 'chk', title: t('Kimliği eşleşmeyen nesneleri aynı şekil (taşınmış) ya da yakın konum ile eşle') }, prox, t('Geometrik yakınlıkla eşle (taşındı / değişti)')),
      h('label', { class: 'chk', title: t('DWG/DXF tanıtıcılarıyla eşle (aynı kökten gelen dosyalar)') }, hand, t('Tanıtıcıyla (handle) eşle')),
      h('div', { class: 'muted' }, t('Yok sayılan özellikler:')),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' }, ...ig.map((x) => h('label', { class: 'chk' }, x.el, x.g.label))),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Karşılaştır'))));
  });
  if (!r) return;
  S.opts = r.opts;
  try { setSysvar('VCCOMPARETOL', r.tol); } catch { /* yok say */ }
  if (r.src === 'version') { await compareVersion(versions.find((m) => m.id === r.vid)); return; }
  await compareFile(await pickFile());
}

// ---------------- Kaplama ----------------
const MAX_DRAW = 20000;
function strokePrims(ctx, r, prims) {
  const path = new Path2D();
  const texts = [];
  for (const p of forView(prims, r)) {
    const rings = p.t === 'pl' ? [p.pts] : p.t === 'fill' ? p.rings : [];
    for (const g of rings) {
      if (!g || g.length < 2) continue;
      const [a, b] = r.toScreen(g[0], g[1]); path.moveTo(a, b);
      for (let i = 2; i < g.length; i += 2) { const [x, y] = r.toScreen(g[i], g[i + 1]); path.lineTo(x, y); }
      if (p.closed) path.closePath();
    }
    if (p.t === 'text' && p.str) texts.push(p);
  }
  ctx.stroke(path);
  for (const p of texts) {
    const [x, y] = r.toScreen(p.x, p.y);
    const px = (p.h / 0.716) * r.view.s;
    if (px < 2 || px > 2000) continue;
    ctx.save(); ctx.translate(x, y); ctx.rotate(-(p.rot || 0)); ctx.font = `${px}px ${CAD_SANS}`; ctx.fillText(p.str, 0, 0); ctx.restore();
  }
}
function drawOverlay(ctx, r) {
  const res = S.res;
  const h0 = H();
  if (!res || r.layout || h0?.app?.inLayout) return;
  const m = model();
  if (!m) return;
  const [vx0, vy1] = r.toWorld(0, 0), [vx1, vy0] = r.toWorld(r.W, r.H);
  const inView = (b) => b && b[2] >= vx0 && b[0] <= vx1 && b[3] >= vy0 && b[1] <= vy1;
  ctx.save();
  if (Number(getSysvar('VCCOMPAREDIM', 1)) === 1) { ctx.fillStyle = r.darkBg ? 'rgba(18,20,24,.6)' : 'rgba(255,255,255,.65)'; ctx.fillRect(0, 0, r.W, r.H); }
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  let n = 0;
  for (const it of res.items) {
    if (!S.filter.has(it.kind) || !(inView(it.bbox) || isInf(it.a?.e || it.b?.e))) continue;
    if (++n > MAX_DRAW) break;
    const col = KIND_COLOR[it.kind];
    ctx.strokeStyle = col; ctx.fillStyle = col;
    if (it.b && S.other && (!it.a || S.ghost)) {
      const ib = S.other.items.get(it.b.id);
      if (ib) { ctx.globalAlpha = it.a ? 0.55 : 0.95; ctx.lineWidth = it.a ? 1.2 : 2; ctx.setLineDash([6, 4]); strokePrims(ctx, r, ib.prims); }
    }
    if (it.a) {
      const ia = m.items.get(it.a.id);
      if (ia) { ctx.globalAlpha = 1; ctx.lineWidth = 2.2; ctx.setLineDash([]); strokePrims(ctx, r, ia.prims); }
    }
    if (it.kind === 'moved' && it.a?.bbox && it.b?.bbox) {
      const pa = r.toScreen((it.a.bbox[0] + it.a.bbox[2]) / 2, (it.a.bbox[1] + it.a.bbox[3]) / 2), pb = r.toScreen((it.b.bbox[0] + it.b.bbox[2]) / 2, (it.b.bbox[1] + it.b.bbox[3]) / 2);
      const L = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
      if (L > 8) {
        ctx.globalAlpha = 0.9; ctx.lineWidth = 1.2; ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(pb[0], pb[1]); ctx.lineTo(pa[0], pa[1]); ctx.stroke();
        const ux = (pa[0] - pb[0]) / L, uy = (pa[1] - pb[1]) / L;
        ctx.setLineDash([]); ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pa[0] - 9 * ux + 4 * uy, pa[1] - 9 * uy - 4 * ux); ctx.lineTo(pa[0] - 9 * ux - 4 * uy, pa[1] - 9 * uy + 4 * ux); ctx.closePath(); ctx.fill();
      }
    }
  }
  const f = S.focus ? res.items.find((it) => it.n === S.focus) : null;
  if (f?.bbox) {
    const [a, b] = r.toScreen(f.bbox[0], f.bbox[3]), [c, d] = r.toScreen(f.bbox[2], f.bbox[1]);
    ctx.globalAlpha = 1; ctx.setLineDash([]); ctx.lineWidth = 2; ctx.strokeStyle = r.darkBg ? '#ffffff' : '#000000';
    ctx.strokeRect(Math.min(a, c) - 6, Math.min(b, d) - 6, Math.abs(c - a) + 12, Math.abs(d - b) + 12);
  }
  // gösterge
  ctx.globalAlpha = 0.92; ctx.setLineDash([]); ctx.font = '12px system-ui, sans-serif';
  const s = res.stats;
  const parts = KINDS.filter((k) => s[k]).map((k) => [k, `${KIND_LABEL[k]} ${s[k]}`]);
  let x = 10;
  const y = r.H - 12;
  ctx.fillStyle = r.darkBg ? 'rgba(0,0,0,.55)' : 'rgba(255,255,255,.8)';
  const w = 24 + parts.reduce((tv, [, txt]) => tv + ctx.measureText(txt).width + 22, 0) + ctx.measureText(t('KARŞILAŞTIR')).width;
  ctx.fillRect(4, y - 14, Math.min(w, r.W - 8), 20);
  ctx.fillStyle = r.darkBg ? '#fff' : '#000'; ctx.fillText(S.stale ? t('KARŞILAŞTIR…') : t('KARŞILAŞTIR'), x, y); x += ctx.measureText(t('KARŞILAŞTIR')).width + 14;
  for (const [k, txt] of parts) { ctx.fillStyle = KIND_COLOR[k]; ctx.fillRect(x, y - 9, 10, 10); ctx.fillStyle = r.darkBg ? '#fff' : '#000'; ctx.fillText(txt, x + 14, y); x += ctx.measureText(txt).width + 22; }
  ctx.restore();
}

// ---------------- Gezinme, al, bulut, rapor ----------------
function visibleItems() { return S.res ? S.res.items.filter((it) => S.filter.has(it.kind)) : []; }
function focusItem(it, { zoom = true } = {}) {
  const h0 = H();
  if (!it || !h0) return;
  S.focus = it.n;
  const m = model();
  if (zoom && it.bbox && !h0.app?.inLayout) {
    const b = it.bbox, d = Math.max(b[2] - b[0], b[3] - b[1]);
    const pad = Math.max(d * 0.6, (S.res?.diag || 1) * 0.01, 1e-6);
    h0.renderer.zoomBox([b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad], 0.05);
  }
  const ed = h0.editor;
  if (ed && ed.doc === m) {
    ed.sel.clear();
    if (it.a?.id != null && m.items.has(it.a.id)) ed.sel.add(it.a.id);
    ed.selectionChanged?.();
  }
  h0.renderer?.request?.();
  refreshPalette();
  msg(`${it.n}/${S.res.items.length} · ${KIND_LABEL[it.kind]} · ${entityLabel(it)} (${it.layer})${it.by ? t(' · eşleme: {by}', { by: MATCH_LABEL[it.by] }) : ''}${describeChange(it) ? ' — ' + describeChange(it) : ''}`);
}
function step(dir) {
  const list = visibleItems();
  if (!list.length) { msg(t('Gösterilecek fark yok'), true); return; }
  let i = list.findIndex((it) => it.n === S.focus);
  i = i < 0 ? (dir > 0 ? 0 : list.length - 1) : (i + dir + list.length) % list.length;
  focusItem(list[i]);
}
/** "Al" yalnız nesneleri alır: alınmayan katman, blok tanımı ve pano farkları söylenir */
function leftNote() {
  const s = S.res?.stats || {};
  const L = [s.layers && tn('{n} katman', s.layers), s.blocks && tn('{n} blok tanımı', s.blocks), s.panels && tn('{n} pano', s.panels)].filter(Boolean);
  return L.length ? t('. Alınmayan farklar: {list} — "Al" yalnız çizim nesnelerini alır', { list: L.join(', ') }) + (s.panels && S.otherPanels && registry.panelPicker ? t('; panolar aşağıdaki Panolar listesinden alınır') : '') : '';
}
/** Değişiklikleri karşı çizimden alır (tek geri alma adımı) */
function acceptItems(items) {
  const h0 = H(), m = model();
  if (!S.res || !S.other || !m) { msg(t('Önce karşılaştırma yapın (KARSILASTIR)'), true); return false; }
  if (h0.app?.inLayout) { msg(t('Model sekmesine geçin'), true); return false; }
  const list = items.filter(Boolean);
  if (!list.length) { msg(t('Alınacak değişiklik yok'), true); return false; }
  const ops = acceptOps(list, m, S.other);
  const r = applyOps(m, ops, { label: list.length === 1 ? t('Karşılaştır: değişikliği al') : t('Karşılaştır: {n} değişikliği al', { n: list.length }), cmd: 'COMPARE', vars: makeVarAdapter(m, registry.sysvars, setSysvar), currentLayer: h0.editor?.currentLayer });
  if (!r.ok) { msg(t('Alınamadı: {err}', { err: r.errors.slice(0, 3).map((e) => e.message).join(' · ') }), true); return false; }
  h0.editor?.sel?.clear?.(); h0.editor?.selectionChanged?.();
  h0.renderLayers?.();
  runCompare(); // değişiklik kancası da tetikler; liste hemen güncellensin
  msg(r.noop ? t('Değişiklik zaten aynı') : t('Karşı çizimden alındı ({summary}) — geri almak için U', { summary: describe(r.summary) }) + leftNote());
  return true;
}
function acceptSelection() {
  const h0 = H(), ed = h0?.editor;
  if (!S.res) { msg(t('Önce karşılaştırma yapın (KARSILASTIR)'), true); return; }
  const sel = new Set(ed?.doc === model() ? ed.sel : []);
  let list = sel.size ? S.res.items.filter((it) => it.a?.id != null && sel.has(it.a.id)) : [];
  if (!list.length && S.focus) list = S.res.items.filter((it) => it.n === S.focus);
  if (!list.length) { msg(t('Seçili nesnelerde fark yok — listeden bir değişiklik seçin ya da farkı olan nesneleri seçin'), true); return; }
  acceptItems(list);
}
async function acceptAllVisible() {
  const list = visibleItems();
  if (!list.length) { msg(t('Alınacak değişiklik yok'), true); return; }
  const ok = await H().confirm(t('Tümünü al'), t('Filtredeki {n} değişiklik karşı çizimdeki hâline getirilecek (eklenenler silinir, silinenler eklenir, değişenler değiştirilir). Tek geri alma adımıdır.', { n: list.length }), t('Tümünü al'));
  if (ok) acceptItems(list);
}
function addClouds() {
  const h0 = H(), m = model();
  if (!S.res) { msg(t('Önce karşılaştırma yapın (KARSILASTIR)'), true); return; }
  if (h0.app?.inLayout) { msg(t('Model sekmesine geçin'), true); return; }
  const items = visibleItems().filter((it) => it.bbox);
  if (!items.length) { msg(t('Bulut eklenecek fark yok'), true); return; }
  const layer = h0.app?.markupLayer || 'REVİZYON';
  const ents = revcloudEntities(items, { layer });
  const ops = [];
  if (!m.layers.has(layer)) ops.push({ op: 'layer', name: layer, props: { color: '#ff0000' } });
  for (const e of ents) ops.push({ op: 'add', entity: e });
  const r = applyOps(m, ops, { label: t('Karşılaştırma revizyon bulutları'), cmd: 'COMPAREREVCLOUD', vars: makeVarAdapter(m, registry.sysvars, setSysvar), currentLayer: h0.editor?.currentLayer });
  if (!r.ok) { msg(t('Bulut eklenemedi: {err}', { err: r.errors.slice(0, 2).map((e) => e.message).join(' · ') }), true); return; }
  for (const u of r.summary.added) S.clouds.add(u);
  h0.renderLayers?.();
  runCompare();
  msg(t('{n} revizyon bulutu eklendi (katman: {layer}; {count} değişiklik) — geri almak için U', { n: ents.length, layer, count: items.length }));
}
const baseName = (s) => String(s || 'cizim').replace(/\.(dwg|dxf|vcad)$/i, '').replace(/[<>\\/":;?*|=,`]/g, '_');
async function exportCsv() {
  if (!S.res) { msg(t('Önce karşılaştırma yapın (KARSILASTIR)'), true); return; }
  const text = compareCsv(S.res, { meta: { a: docName(), b: S.src?.name || '' } });
  await H().saveBlob(`${baseName(docName())}_karsilastirma.csv`, text, 'text/csv;charset=utf-8', [{ name: 'CSV', extensions: ['csv'] }]);
}
async function exportPdf() {
  if (!S.res) { msg(t('Önce karşılaştırma yapın (KARSILASTIR)'), true); return; }
  try {
    const bytes = await buildComparePdf(S.res, { a: docName(), b: S.src?.name || '', user: getSysvar('LOGINNAME', '') || '' });
    await H().saveBlob(`${baseName(docName())}_karsilastirma.pdf`, bytes, 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
  } catch (err) { console.error(err); msg(t('PDF raporu oluşturulamadı: {msg}', { msg: err.message }), true); }
}

// ---------------- Palet ("Karşılaştır" sekmesi) ----------------
let tabEl = null, refreshTimer = 0;
const visible = () => tabEl && tabEl.isConnected && !tabEl.classList.contains('hidden');
function refreshPalette() {
  if (!visible()) return;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => { if (visible()) renderPalette(tabEl); }, 60);
}
function openPalette() {
  if (typeof document === 'undefined') return;
  const b = document.querySelector('.tab[data-tab="x-compare"]');
  if (b) b.click(); else refreshPalette();
}
const MAX_ROWS = 1500;
function renderPalette(el) {
  tabEl = el;
  const h0 = H();
  if (!h0) return;
  const { h } = h0;
  const btn = (label, title, onclick, cls = 'btn small') => h('button', { class: cls, type: 'button', title, onclick }, label);
  el.replaceChildren();
  const res = S.res;
  if (!res) {
    el.append(
      h('p', { class: 'muted' }, t('Geçerli çizimi başka bir DWG/DXF/.vcad dosyası ya da adlandırılmış sürümüyle karşılaştırın. Farklar renkli kaplamayla gösterilir; her fark tek tıkla karşı çizimden alınabilir.')),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px' }, btn(t('Karşılaştır…'), 'KARSILASTIR / DWGCOMPARE', () => h0.editor.run('COMPARE'), 'btn small primary')),
      S.saved?.last ? h('p', { class: 'muted' }, t('Son karşılaştırma: {source} ({time}) — {summary}', { source: S.saved.last.source || '—', time: S.saved.last.t ? new Date(S.saved.last.t).toLocaleString(numLocale()) : '', summary: S.saved.last.summary || '' })) : '');
    return;
  }
  const s = res.stats;
  el.append(
    h('div', { class: 'muted' }, t('Karşı: {name} · {dir} · tolerans {tol}{stale}', { name: S.src?.name || '—', dir: res.reverse ? t('karşı yeni') : t('karşı eski'), tol: fmtValue(res.tol), stale: S.stale ? t(' · güncelleniyor…') : '' })),
    h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin:4px 0' },
      ...KINDS.map((k) => h('button', {
        class: S.filter.has(k) ? 'btn small primary' : 'btn small', type: 'button', title: t('{kind}: göster / gizle', { kind: KIND_LABEL[k] }),
        style: `border-left:4px solid ${KIND_COLOR[k]}`,
        onclick: () => { if (S.filter.has(k)) S.filter.delete(k); else S.filter.add(k); h0.renderer.request(); renderPalette(el); },
      }, `${KIND_LABEL[k]} ${s[k]}`))),
    h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px' },
      btn('◀', t('Önceki fark'), () => step(-1)), btn('▶', t('Sonraki fark'), () => step(1)),
      btn(t('Yenile'), t('Yeniden karşılaştır'), () => runCompare()),
      btn(tc('karşılaştırma', 'Bulut'), t('Görünen farkların kümelerine revizyon bulutu ekle (COMPAREREVCLOUD)'), () => addClouds()),
      btn(t('Tümünü al'), t('Filtredeki tüm farkları karşı çizimden al (tek geri alma adımı)'), () => acceptAllVisible()),
      btn('CSV', t('CSV raporu'), () => exportCsv()), btn('PDF', t('PDF raporu'), () => exportPdf()),
      btn(t('Kapat'), t('Karşılaştırmayı kapat (COMPARECLOSE)'), () => closeCompare())),
    h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px;margin:4px 0' },
      h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: Number(getSysvar('VCCOMPAREDIM', 1)) === 1, onchange: (e) => { setSysvar('VCCOMPAREDIM', e.target.checked ? 1 : 0); } }), t('Değişmeyenleri soluklaştır')),
      h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: S.ghost, onchange: (e) => { S.ghost = e.target.checked; h0.renderer.request(); } }), t('Değişenlerin karşı hâli (kesikli)'))),
    h('div', { class: 'muted' }, summaryText(res)));
  const list = visibleItems();
  const box = h('div', { style: 'overflow:auto;max-height:52vh;border-top:1px solid rgba(128,128,128,.3);margin-top:4px' });
  for (const it of list.slice(0, MAX_ROWS)) {
    const focused = it.n === S.focus;
    const row = h('div', {
      style: `display:flex;gap:6px;align-items:flex-start;padding:3px 4px;border-left:4px solid ${KIND_COLOR[it.kind]};cursor:pointer;${focused ? 'background:rgba(77,163,255,.18)' : ''}`,
      title: t('Yakınlaştır ve seç'), onclick: () => focusItem(it),
    },
    h('div', { style: 'flex:1;min-width:0' },
      h('div', {}, `${it.n}. ${KIND_LABEL[it.kind]} · ${entityLabel(it)} · ${it.layer}`),
      describeChange(it) ? h('div', { class: 'muted', style: 'font-size:11px;overflow-wrap:anywhere' }, describeChange(it)) : null),
    h('button', { class: 'btn small', type: 'button', title: t('Bu değişikliği karşı çizimden al (U ile geri alınır)'), onclick: (e) => { e.stopPropagation(); acceptItems([it]); } }, t('Al')));
    box.append(row);
  }
  if (list.length > MAX_ROWS) box.append(h('div', { class: 'muted' }, t('… {n} fark daha (CSV raporunda tam liste)', { n: list.length - MAX_ROWS })));
  if (!list.length) box.append(h('div', { class: 'muted' }, res.items.length ? t('Filtrede gösterilecek fark yok') : t('Model alanında fark yok')));
  el.append(box);
  // katman / blok / pano
  const sec = (title, rows) => { if (rows.length) el.append(h('h4', { style: 'margin:8px 0 2px' }, title), ...rows); };
  sec(t('Katman farkları ({n})', { n: res.layers.length }), res.layers.slice(0, 200).map((L) => h('div', { style: `border-left:4px solid ${KIND_COLOR[L.kind]};padding-left:4px` }, `${L.name} — ${KIND_LABEL[L.kind]}${L.fields.length ? ': ' + L.fields.map((f) => `${f.label} ${fmtValue(f.from)} → ${fmtValue(f.to)}`).join(', ') : ''}`)));
  sec(t('Blok tanımı farkları ({n})', { n: res.blocks.length }), res.blocks.slice(0, 200).map((b) => h('div', { style: `border-left:4px solid ${KIND_COLOR[b.kind]};padding-left:4px` }, `${b.name} — ${KIND_LABEL[b.kind]}`)));
  if (registry.panelPicker && S.otherPanels && h0.project?.()?.list) { el.append(...registry.panelPicker(h, btn)); return; } // src/ext/panelpick.js (görüntüleyicide yok)
  sec(t('Pano cetveli farkları ({n})', { n: res.panels.length }), res.panels.map((p) => h('div', { style: `border-left:4px solid ${KIND_COLOR[p.kind]};padding-left:4px` },
    h('div', {}, `${p.name} — ${KIND_LABEL[p.kind]}`),
    ...p.rows.added.slice(0, 50).map((r) => h('div', { class: 'muted' }, `+ ${r.no} ${r.desc ?? ''}`)),
    ...p.rows.deleted.slice(0, 50).map((r) => h('div', { class: 'muted' }, `− ${r.no} ${r.desc ?? ''}`)),
    ...p.rows.changed.slice(0, 100).map((c) => h('div', { class: 'muted' }, `~ ${c.no} ${panelField(c.field)}: ${fmtValue(c.from)} → ${fmtValue(c.to)}`)),
    ...p.props.slice(0, 30).map((f) => h('div', { class: 'muted' }, `~ ${panelField(f.key)}: ${fmtValue(f.from)} → ${fmtValue(f.to)}`)))));
}

// ---------------- Komut satırı aracı ----------------
const OPT = {
  file: /^(F|FILE|DOSYA|D)$/, ver: /^(V|VERSION|SURUM|S)$/, next: /^(N|NEXT|SONRAKI|\+)$/, prev: /^(P|PREV|PREVIOUS|ONCEKI|-)$/,
  accept: /^(A|ACCEPT|AL)$/, cloud: /^(B|BULUT|CLOUD|REVCLOUD)$/, csv: /^(C|CSV)$/, pdf: /^(PDF|R|RAPOR)$/, close: /^(K|X|KAPAT|CLOSE|EXIT)$/, list: /^(\?|L|LISTE|LIST)$/,
};
function compareTool(ed) {
  const MAIN = () => t('-KARSILASTIR{n} — [Dosya(F)/Sürüm(V)/Sonraki(N)/Önceki(P)/Al(A)/Bulut(B)/CSV(C)/PDF/Liste(?)/Kapat(K)] <{def}>:', { n: S.res ? t(' ({n} fark)', { n: S.res.items.length }) : '', def: S.res ? t('Sonraki') : t('Dosya') });
  const tv = {
    step: 'main', prompt: MAIN(),
    get spaces() { return tv.step === 'path' || tv.step === 'ver'; }, // Ü1.1: yol / sürüm adında Boşluk = metin
    onPoint() { /* nokta beklenmiyor */ },
    onValue(s) {
      const v = up(s), raw = String(s ?? '').trim();
      if (tv.step === 'path') {
        ed.finishTool();
        (raw ? readPath(raw.replace(/^"|"$/g, '')) : pickFile()).then(compareFile).catch((err) => msg(err.message, true));
        return true;
      }
      if (tv.step === 'ver') {
        ed.finishTool();
        findVersion(raw).then((m) => { if (!m) { msg(t('"{name}" adlı sürüm yok', { name: raw }), true); return; } return compareVersion(m); }).catch((err) => msg(err.message, true));
        return true;
      }
      if (OPT.file.test(v)) { tv.step = 'path'; ed.setPrompt(t('Karşılaştırılacak dosyanın yolu <seç>:')); return true; }
      if (OPT.ver.test(v)) { tv.step = 'ver'; ed.setPrompt(t('Karşılaştırılacak sürümün adı:')); return true; }
      if (OPT.list.test(v)) { listVersionsText(); return true; }
      if (OPT.next.test(v)) { step(1); ed.setPrompt(MAIN()); return true; }
      if (OPT.prev.test(v)) { step(-1); ed.setPrompt(MAIN()); return true; }
      if (OPT.accept.test(v)) { acceptSelection(); ed.setPrompt(MAIN()); return true; }
      if (OPT.cloud.test(v)) { ed.finishTool(); addClouds(); return true; }
      if (OPT.csv.test(v)) { ed.finishTool(); exportCsv(); return true; }
      if (OPT.pdf.test(v)) { ed.finishTool(); exportPdf(); return true; }
      if (OPT.close.test(v)) { ed.finishTool(); closeCompare(); return true; }
      return false;
    },
    finish() {
      if (tv.step === 'path') { ed.finishTool(); pickFile().then(compareFile).catch((err) => msg(err.message, true)); return; }
      if (tv.step === 'main' && S.res) { step(1); ed.setPrompt(MAIN()); return; }
      ed.finishTool();
      if (tv.step === 'main') pickFile().then(compareFile).catch((err) => msg(err.message, true));
    },
  };
  ed.setPrompt(MAIN());
  return tv;
}
async function listVersionsText() {
  const l = await listMyVersions().catch(() => []);
  msg(l.length ? t('Sürümler ({n}): {list}', { n: l.length, list: l.map((m) => `${m.name} [${new Date(m.t).toLocaleString(numLocale())}]`).join(', ') }) : t('Bu çizimin kayıtlı sürümü yok (SURUM ile kaydedin)'));
}

// ---------------- Kayıtlar ----------------
registerTab({ key: 'compare', label: t('Karşılaştır'), render: (el) => { try { renderPalette(el); } catch (err) { console.warn('Karşılaştır paleti', err); } } });

registerCommand(['COMPARE', 'DWGCOMPARE', 'KARSILASTIR', 'KARŞILAŞTIR'], 'compare');
registerAction('compare', () => { compareDialog().catch((err) => msg(err.message, true)); });
registerCommand(['-COMPARE', '-DWGCOMPARE', '-KARSILASTIR', '-KARŞILAŞTIR'], 'comparecl');
registerTool('comparecl', (ed) => compareTool(ed));
registerCommand(['COMPARECLOSE', 'KARSKAPAT', 'KARŞKAPAT'], 'compareclose');
registerAction('compareclose', () => closeCompare());
registerCommand(['COMPAREREVCLOUD', 'KARSBULUT', 'KARŞBULUT'], 'comparecloud');
registerAction('comparecloud', () => addClouds());
registerCommand(['COMPAREEXPORT', 'KARSRAPOR', 'KARŞRAPOR'], 'compareexport');
registerAction('compareexport', async () => {
  if (!S.res) { msg(t('Önce karşılaştırma yapın (KARSILASTIR)'), true); return; }
  const h0 = H(), { h } = h0;
  const r = await h0.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, t('Karşılaştırma raporu')), h('p', { class: 'muted' }, summaryText(S.res)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve('csv'); close(); } }, 'CSV'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve('pdf'); close(); } }, 'PDF')));
  });
  if (r === 'csv') await exportCsv(); else if (r === 'pdf') await exportPdf();
});
registerCommand(['COMPAREACCEPT', 'KARSAL', 'KARŞAL'], 'compareaccept');
registerAction('compareaccept', () => acceptSelection());
registerMenuItem({ label: t('Çizim / sürüm karşılaştır…'), kbd: 'KARSILASTIR', run: () => getHost()?.editor.run('COMPARE') });

// değişiklik sonrası (al, geri al, düzenleme) karşılaştırma gecikmeli yenilenir; karşı belge aynı kalır
registerCommitHook(({ doc }) => {
  if (!S.res || !H() || doc !== model()) return;
  schedule(S.res.counts.a > 50000 ? 1500 : 250);
});

registerInit((h) => {
  if (typeof document === 'undefined') return;
  const tryOverlay = (n = 0) => {
    const r = h.renderer;
    if (!r) { if (n < 400) setTimeout(() => tryOverlay(n + 1), 25); return; }
    const prev = r.overlay;
    // önce karşılaştırma (soluklaştırma + renkler), sonra önceki kaplamalar: imleç, tutamaç ve seçim üstte kalır
    r.overlay = (ctx, rr) => { try { ctx.save(); drawOverlay(ctx, rr); } catch (err) { console.warn('Karşılaştırma kaplaması', err); } finally { ctx.restore(); } prev?.(ctx, rr); };
  };
  tryOverlay();
  const attach = (n = 0) => {
    const d = h.modelDoc;
    if (!d?.on) { if (n < 400) setTimeout(() => attach(n + 1), 25); return; }
    onActiveDoc((k, info) => {
      if (k !== 'load') return;
      if (info?.switch) { refreshPalette(); return; }
      if (!S.loadedNative) { S.saved = null; S.clouds = new Set(); } // DWG/DXF açıldı: önceki projenin verisi taşınmaz
      S.loadedNative = false;
      closeCompare(true); refreshPalette();
    }, h);
  };
  attach();
});

/** Testler / LISP köprüsü için durum (iç kullanım) */
export const _compareState = S;
export {
  runCompare as _runCompare, acceptItems as _acceptItems, closeCompare as _closeCompare, startWith as _startWith, drawOverlay as _drawOverlay,
  versionStore as _versionStore, otherFromFile as _otherFromFile, renderPalette as _renderPalette, msg as _msg,
};
